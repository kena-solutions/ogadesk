// ============================================================
// Auto-tagging: read a chat and suggest (or apply) tags that fit the customer.
//
// Uses the workspace's AI credits like any other platform AI call (or its own key, if it has one), so it stays cheap:
//   - a daily cap per workspace, a short transcript, a short JSON-only answer
//   - no plan AI or no credits left: nothing is scanned and nothing is shown; the chat is looked at again after the next customer message
//   - every look names at least one tag: from the workspace's list, or (when allowed) a new one marked "AI: "
//   - in hybrid / auto a sure new tag is created; an unsure one is only a suggestion for a person to approve
//   - a tag someone dismissed is never suggested again for that chat (a unique row per chat and tag)
//   - one look per new customer message (conversation_tag_scans); nothing here ever throws
// ============================================================
import type { SupabaseClient } from '@supabase/supabase-js';

import { addContactTagAndDispatch } from '@/lib/contacts/tag-events';
import { checkAiAdminGate } from './admin-gate';
import { loadAiConfig } from './config';
import { buildConversationContext } from './context';
import { runGeneration } from './run';
import { AiError } from './types';
import { parseActions } from './tools/crm-actions';
import {
  PROMISE_TAG_COLOR,
  PROMISE_TAG_NAME,
  parseScan,
  resolvePromises,
  todayInZone,
} from './promises';
import type { AiConfig } from './types';

export type AutoTagMode = 'off' | 'suggest' | 'auto' | 'hybrid';

export const DAILY_SCANS_PER_ACCOUNT = 300;
const TRANSCRIPT_MESSAGES = 15;
const MAX_TAGS_LISTED = 60;
const MAX_SUGGESTIONS = 3;
const MAX_NEW_NAME = 40;
/** Marks tags the AI invented, so people can tell them from their own. */
export const AI_TAG_PREFIX = 'AI: ';
const AI_TAG_COLOR = '#06b6d4';
const bare = (name: string) => name.trim().toLowerCase().replace(/^ai:\s*/, '');

export const AUTO_TAG_RULE = `You read a short chat between a business and a customer. Do three things and reply with one JSON object and nothing else:
{"tags":[{"tag":"Pricing","confidence":0.9,"reason":"Asked how much the premium plan costs"}],"summary":"...","promises":[{"what":"Pay the deposit","due":"2026-12-21","confidence":0.9}]}
1. "tags": ALWAYS give at least one, at most three. Use the exact names from the tag list you are given. When none clearly fits, still give the closest one with a low confidence. "confidence" is 0 to 1 and must be honest: 0.8 or more only when the customer's own words clearly support it. "reason" is under 12 words. Use [] only when no list is given and you may not propose a new tag.
2. "summary": 1 to 3 plain sentences on who the customer is, what they want and where things stand. No greetings, no guesses.
3. "promises": only when the CUSTOMER clearly commits to do something on a specific day or time (pay, send documents, come in, call back). "what" is under 12 words. "due" is YYYY-MM-DD, or YYYY-MM-DDTHH:mm when a time is said, in the business's time zone, worked out from today's date. Skip vague promises with no date ("soon", "later") and anything the business promised. Use [] when there are none.`;

export const AUTO_TAG_NEW_RULE = `In "tags" you may also propose ONE new short tag (1-3 words, in the customer's topic, e.g. "Delivery", "Bulk order") that is not in the list. Do this whenever no tag in the list fits well or the list is empty. A tag in the list is always better than a new one with the same meaning.`;

export interface RawSuggestion {
  tag: string;
  confidence: number;
  reason: string;
}

/** The JSON array the model returned, tolerating code fences and prose around it. Anything unusable gives []. */
export function parseSuggestions(text: string): RawSuggestion[] {
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: RawSuggestion[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const tag = typeof o.tag === 'string' ? o.tag.trim() : '';
    const confidence =
      typeof o.confidence === 'number' && Number.isFinite(o.confidence)
        ? Math.min(1, Math.max(0, o.confidence))
        : 0;
    const reason =
      typeof o.reason === 'string' ? o.reason.trim().slice(0, 200) : '';
    if (tag) out.push({ tag, confidence, reason });
  }
  return out;
}

export interface TagRef {
  id: string;
  name: string;
}

export interface Resolved {
  tagId: string | null;
  /** A tag the workspace does not have yet (only when allowed); always a suggestion. */
  newName: string | null;
  confidence: number;
  reason: string;
}

/**
 * Match the model's answer to real tags. Unknown names are dropped unless new tags are allowed. Tags the contact
 * already has, tags outside the agent's allow-list and anything already suggested for this chat are dropped.
 */
export function resolveSuggestions(
  raw: RawSuggestion[],
  opts: {
    tags: TagRef[];
    skipTagIds: Set<string>;
    skipNames: Set<string>;
    allowedTagIds?: string[] | null;
    allowNew: boolean;
  }
): Resolved[] {
  // "Delivery" from the model means the "AI: Delivery" tag made earlier, unless the workspace has its own.
  const byName = new Map(opts.tags.map((t) => [bare(t.name), t]));
  for (const t of opts.tags) byName.set(t.name.trim().toLowerCase(), t);
  const skipped = new Set([...opts.skipNames].map(bare));
  let hasNew = false;
  const seen = new Set<string>();
  const out: Resolved[] = [];
  for (const r of [...raw].sort((a, b) => b.confidence - a.confidence)) {
    const key = bare(r.tag);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const tag = byName.get(r.tag.toLowerCase()) ?? byName.get(key);
    if (tag) {
      if (opts.skipTagIds.has(tag.id)) continue;
      if (opts.allowedTagIds?.length && !opts.allowedTagIds.includes(tag.id))
        continue;
      out.push({
        tagId: tag.id,
        newName: null,
        confidence: r.confidence,
        reason: r.reason,
      });
    } else if (
      opts.allowNew &&
      !opts.allowedTagIds?.length &&
      !hasNew &&
      key.length <= MAX_NEW_NAME &&
      !skipped.has(key)
    ) {
      hasNew = true;
      out.push({
        tagId: null,
        newName: AI_TAG_PREFIX + r.tag.replace(/^ai:\s*/i, ''),
        confidence: r.confidence,
        reason: r.reason,
      });
    }
    if (out.length >= MAX_SUGGESTIONS) break;
  }
  return out;
}

/** What each mode does with the answers: tags to add now, and tags to show as suggestions. */
export function decide(
  mode: AutoTagMode,
  minConfidence: number,
  items: Resolved[]
): { apply: Resolved[]; suggest: Resolved[] } {
  if (mode === 'off') return { apply: [], suggest: [] };
  const sure = (r: Resolved) => r.confidence >= minConfidence;
  if (mode === 'suggest') return { apply: [], suggest: items };
  if (mode === 'auto') {
    const apply = items.filter(sure);
    // Never come back empty-handed: with nothing sure, offer the best one.
    return {
      apply,
      suggest: apply.length
        ? items.filter((r) => !sure(r) && r.newName !== null)
        : items.slice(0, 1),
    };
  }
  return { apply: items.filter(sure), suggest: items.filter((r) => !sure(r)) };
}

function platformConfig(): AiConfig {
  return {
    provider: 'openai',
    model: '',
    baseUrl: null,
    apiKey: '',
    source: 'platform',
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: false,
    autoReplyMaxPerConversation: null,
    handoffAgentId: null,
    embeddingsApiKey: null,
  };
}

export type ScanReason =
  | 'no_ai_plan'
  | 'no_credits'
  | 'off'
  | 'admin_paused'
  | 'nothing_to_read';

export type ScanResult = {
  status: 'done' | 'skipped' | 'later' | 'no_credits';
  applied: number;
  suggested: number;
  /** Why nothing was done, so the screen can say what to fix. */
  reason?: ScanReason;
  /** A new summary was saved for the contact. */
  summary?: boolean;
  /** Promises saved from the chat. */
  promises?: number;
};
const result = (
  status: ScanResult['status'],
  applied = 0,
  suggested = 0,
  extra: Partial<Pick<ScanResult, 'reason' | 'summary' | 'promises'>> = {}
): ScanResult => ({ status, applied, suggested, ...extra });

/** The workspace's tag with this name, created the first time it is needed. */
async function ensureTag(
  db: SupabaseClient,
  accountId: string,
  name: string,
  color: string
): Promise<string | null> {
  const { data: found } = await db
    .from('tags')
    .select('id')
    .eq('account_id', accountId)
    .ilike('name', name.replace(/[\\%_]/g, '\\$&'))
    .limit(1)
    .maybeSingle();
  if (found) return (found as { id: string }).id;
  const { data: acct } = await db
    .from('accounts')
    .select('owner_user_id')
    .eq('id', accountId)
    .maybeSingle();
  const owner = (acct as { owner_user_id: string | null } | null)
    ?.owner_user_id;
  if (!owner) return null;
  const { data: made } = await db
    .from('tags')
    .insert({
      account_id: accountId,
      user_id: owner,
      name,
      color,
    })
    .select('id')
    .single();
  return (made as { id: string } | null)?.id ?? null;
}

/** Save new promises (a repeat of one already saved is ignored) and tag the contact. Returns how many were new. */
async function savePromises(
  db: SupabaseClient,
  args: {
    accountId: string;
    contactId: string;
    conversationId: string;
    promises: { what: string; dueAt: string; confidence: number }[];
  }
): Promise<number> {
  let saved = 0;
  for (const p of args.promises) {
    const { error } = await db.from('customer_promises').insert({
      account_id: args.accountId,
      contact_id: args.contactId,
      conversation_id: args.conversationId,
      what: p.what,
      due_at: p.dueAt,
      confidence: p.confidence,
    });
    if (!error) saved++;
    else if (error.code !== '23505')
      console.error('[auto-tag] promise save failed:', error.message);
  }
  if (saved > 0) {
    const tagId = await ensureTag(
      db,
      args.accountId,
      PROMISE_TAG_NAME,
      PROMISE_TAG_COLOR
    ).catch(() => null);
    if (tagId)
      await addContactTagAndDispatch({
        db,
        accountId: args.accountId,
        contactId: args.contactId,
        tagId,
      }).catch(() => undefined);
  }
  return saved;
}

/** Look at one chat. `manual` (a person asked) also works when the workspace has the mode switched off. */
export async function runAutoTag(
  db: SupabaseClient,
  conversationId: string,
  opts: { manual?: boolean } = {}
): Promise<ScanResult> {
  try {
    const { data: conv } = await db
      .from('conversations')
      .select('id, account_id, contact_id, ai_agent_id')
      .eq('id', conversationId)
      .maybeSingle();
    const c = conv as {
      id: string;
      account_id: string;
      contact_id: string;
      ai_agent_id: string | null;
    } | null;
    if (!c?.contact_id) return result('skipped');

    const { data: acct } = await db
      .from('accounts')
      .select('auto_tag_mode, auto_tag_min_confidence, auto_tag_allow_new, timezone')
      .eq('id', c.account_id)
      .maybeSingle();
    const a = acct as {
      auto_tag_mode: AutoTagMode;
      auto_tag_min_confidence: number | string;
      auto_tag_allow_new: boolean;
      timezone: string | null;
    } | null;
    if (!a) return result('skipped');
    const mode: AutoTagMode =
      a.auto_tag_mode === 'off' && opts.manual ? 'suggest' : a.auto_tag_mode;
    if (mode === 'off') return result('skipped', 0, 0, { reason: 'off' });
    if (!(await checkAiAdminGate(db, c.account_id)).allowed)
      return result('skipped', 0, 0, { reason: 'admin_paused' });

    const since = new Date(Date.now() - 86_400_000).toISOString();
    const { count: scansToday } = await db
      .from('ai_usage_log')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', c.account_id)
      .eq('mode', 'auto_tag')
      .gte('created_at', since);
    if ((scansToday ?? 0) >= DAILY_SCANS_PER_ACCOUNT) return result('later');

    const { data: last } = await db
      .from('messages')
      .select('created_at')
      .eq('conversation_id', c.id)
      .eq('sender_type', 'customer')
      .eq('content_type', 'text')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    const lastAt = (last as { created_at: string } | null)?.created_at;
    if (!lastAt) return result('skipped');

    const markScanned = async () => {
      await db
        .from('conversation_tag_scans')
        .upsert({
          conversation_id: c.id,
          account_id: c.account_id,
          last_scanned_message_at: lastAt,
          scanned_at: new Date().toISOString(),
        });
    };

    const [
      { data: tagRows },
      { data: ownRows },
      { data: doneRows },
      { data: contactRow },
      transcript,
    ] = await Promise.all([
      db
        .from('tags')
        .select('id, name')
        .eq('account_id', c.account_id)
        .order('name')
        .limit(MAX_TAGS_LISTED),
      db.from('contact_tags').select('tag_id').eq('contact_id', c.contact_id),
      db
        .from('conversation_tag_suggestions')
        .select('tag_id, proposed_name')
        .eq('conversation_id', c.id),
      db.from('contacts').select('ai_summary').eq('id', c.contact_id).maybeSingle(),
      buildConversationContext(db, c.id, TRANSCRIPT_MESSAGES),
    ]);
    const allowNew = a.auto_tag_allow_new === true;
    // "Customer promise" is added by the promise engine, never picked by the model.
    const tags = ((tagRows ?? []) as TagRef[]).filter(
      (t) => t.name.trim().toLowerCase() !== PROMISE_TAG_NAME.toLowerCase()
    );
    const have = new Set(
      ((ownRows ?? []) as { tag_id: string }[]).map((r) => r.tag_id)
    );
    const done = (doneRows ?? []) as {
      tag_id: string | null;
      proposed_name: string | null;
    }[];
    const skipTagIds = new Set([
      ...have,
      ...done.map((d) => d.tag_id).filter((x): x is string => !!x),
    ]);
    const skipNames = new Set(
      done
        .map((d) => d.proposed_name?.toLowerCase())
        .filter((x): x is string => !!x)
    );
    if (transcript.length === 0) {
      await markScanned();
      return result('skipped', 0, 0, { reason: 'nothing_to_read' });
    }
    const previousSummary =
      (contactRow as { ai_summary: string | null } | null)?.ai_summary ?? '';

    let allowedTagIds: string[] | null = null;
    if (c.ai_agent_id) {
      const { data: ag } = await db
        .from('ai_agents')
        .select('actions')
        .eq('id', c.ai_agent_id)
        .maybeSingle();
      allowedTagIds =
        parseActions((ag as { actions?: unknown } | null)?.actions)?.tag_contact
          ?.tag_ids ?? null;
    }

    // Only offer what could be used: not on the contact, not already suggested, inside the agent's allow-list.
    const candidates = tags.filter(
      (t) =>
        !skipTagIds.has(t.id) &&
        (!allowedTagIds?.length || allowedTagIds.includes(t.id))
    );

    // Use the workspace's own AI key when it has one; otherwise the platform's AI, which uses plan credits.
    const loaded = await loadAiConfig(db, c.account_id).catch(() => null);
    const config = loaded?.source === 'own' ? loaded : platformConfig();

    const lines = transcript
      .map(
        (m) => `${m.role === 'user' ? 'Customer' : 'Business'}: ${m.content}`
      )
      .join('\n')
      .slice(0, 6000);
    const list =
      candidates.map((t) => `- ${t.name}`).join('\n') || '(none yet)';
    const zone = a.timezone || 'UTC';
    const today = todayInZone(zone);
    let text: string;
    try {
      ({ text } = await runGeneration(db, {
        config,
        systemPrompt: allowNew && !allowedTagIds?.length
          ? `${AUTO_TAG_RULE}\n${AUTO_TAG_NEW_RULE}`
          : AUTO_TAG_RULE,
        messages: [
          {
            role: 'user',
            content:
              `Today is ${today.weekday} ${today.date}. The business's time zone is ${zone}.\n\n` +
              `Tags you may choose from:\n${list}\n\n` +
              (previousSummary ? `Earlier summary (update it):\n${previousSummary}\n\n` : '') +
              `Chat:\n${lines}`,
          },
        ],
        accountId: c.account_id,
        conversationId: c.id,
        mode: 'auto_tag',
        tools: null,
      }));
    } catch (e) {
      if (
        e instanceof AiError &&
        (e.code === 'ai_plan_feature' || e.code === 'ai_credits_exhausted')
      ) {
        await markScanned();
        return result('no_credits', 0, 0, {
          reason: e.code === 'ai_plan_feature' ? 'no_ai_plan' : 'no_credits',
        });
      }
      throw e;
    }

    const answer = parseScan(text);
    const items = resolveSuggestions(answer.tags, {
      tags,
      skipTagIds,
      skipNames,
      allowedTagIds,
      allowNew,
    });
    const plan = decide(mode, Number(a.auto_tag_min_confidence) || 0.8, items);

    let applied = 0;
    let suggested = 0;
    const save = async (r: Resolved, status: 'pending' | 'auto_applied') => {
      const { error } = await db.from('conversation_tag_suggestions').insert({
        account_id: c.account_id,
        conversation_id: c.id,
        contact_id: c.contact_id,
        tag_id: r.tagId,
        proposed_name: r.newName,
        confidence: r.confidence,
        reason: r.reason,
        status,
      });
      return !error || error.code === '23505'
        ? !error
        : (console.error('[auto-tag] save failed:', error.message), false);
    };
    for (const r of plan.apply) {
      const tagId =
        r.tagId ??
        (await ensureTag(db, c.account_id, r.newName!, AI_TAG_COLOR));
      if (!tagId) continue;
      const res = await addContactTagAndDispatch({
        db,
        accountId: c.account_id,
        contactId: c.contact_id,
        tagId,
      });
      // A suggestion row holds a tag or a proposed name, never both: once created it is a tag.
      if (res.added && (await save({ ...r, tagId, newName: null }, 'auto_applied')))
        applied++;
    }
    for (const r of plan.suggest) if (await save(r, 'pending')) suggested++;

    let summarySaved = false;
    if (answer.summary) {
      const { error } = await db
        .from('contacts')
        .update({
          ai_summary: answer.summary,
          ai_summary_at: new Date().toISOString(),
        })
        .eq('id', c.contact_id);
      summarySaved = !error;
    }
    const promises = await savePromises(db, {
      accountId: c.account_id,
      contactId: c.contact_id,
      conversationId: c.id,
      promises: resolvePromises(answer.promises, zone).filter(
        (p) => p.confidence >= (Number(a.auto_tag_min_confidence) || 0.8)
      ),
    });

    await markScanned();
    return result('done', applied, suggested, {
      summary: summarySaved,
      promises,
    });
  } catch (err) {
    console.error(
      '[auto-tag] failed:',
      err instanceof Error ? err.message : err
    );
    return result('later');
  }
}

/** Look at the quiet chats that got a new customer message (a few at a time, for the cron's time budget). */
export async function runAutoTagBatch(
  db: SupabaseClient,
  opts: { limit?: number } = {}
): Promise<{ candidates: number; applied: number; suggested: number }> {
  const { data, error } = await db.rpc('auto_tag_candidates', {
    p_limit: opts.limit ?? 8,
  });
  if (error) {
    console.error('[auto-tag] listing chats failed:', error.message);
    return { candidates: 0, applied: 0, suggested: 0 };
  }
  const list = (data ?? []) as { conversation_id: string }[];
  let applied = 0;
  let suggested = 0;
  for (const row of list) {
    const r = await runAutoTag(db, row.conversation_id);
    applied += r.applied;
    suggested += r.suggested;
  }
  return { candidates: list.length, applied, suggested };
}
