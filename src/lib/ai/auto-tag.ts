// ============================================================
// Auto-tagging: read a chat and suggest (or apply) tags that fit the customer.
//
// Uses the workspace's AI credits like any other platform AI call (or its own key, if it has one), so it stays cheap:
//   - a daily cap per workspace, a short transcript, a short JSON-only answer
//   - no plan AI or no credits left: nothing is scanned and nothing is shown; the chat is looked at again after the next customer message
//   - the model may only pick from the workspace's own tags; a new name is only ever a suggestion for a person to approve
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
import type { AiConfig } from './types';

export type AutoTagMode = 'off' | 'suggest' | 'auto' | 'hybrid';

export const DAILY_SCANS_PER_ACCOUNT = 300;
const TRANSCRIPT_MESSAGES = 15;
const MAX_TAGS_LISTED = 60;
const MAX_SUGGESTIONS = 3;
const MAX_NEW_NAME = 40;

export const AUTO_TAG_RULE = `You read a short chat between a business and a customer and pick tags that describe the customer or what they want.
Choose ONLY from the tag list you are given, using the exact tag name. Pick a tag only when the customer's own words clearly support it.
Pick at most three. If nothing clearly fits, pick none.
Reply with a JSON array and nothing else, for example:
[{"tag":"Pricing","confidence":0.9,"reason":"Asked how much the premium plan costs"}]
"confidence" is a number from 0 to 1. "reason" is under 12 words, plain language. An empty array [] means no tag fits.`;

export const AUTO_TAG_NEW_RULE = `You may also propose ONE new short tag (1-3 words) that is not in the list, when the chat clearly shows something the list cannot express. Use the same format.`;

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
  const byName = new Map(
    opts.tags.map((t) => [t.name.trim().toLowerCase(), t])
  );
  const seen = new Set<string>();
  const out: Resolved[] = [];
  for (const r of [...raw].sort((a, b) => b.confidence - a.confidence)) {
    const key = r.tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const tag = byName.get(key);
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
      r.tag.length <= MAX_NEW_NAME &&
      !opts.skipNames.has(key)
    ) {
      out.push({
        tagId: null,
        newName: r.tag,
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
  const sure = (r: Resolved) =>
    r.tagId !== null && r.confidence >= minConfidence;
  if (mode === 'suggest') return { apply: [], suggest: items };
  if (mode === 'auto')
    return {
      apply: items.filter(sure),
      suggest: items.filter((r) => r.newName !== null),
    };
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

export type ScanResult = {
  status: 'done' | 'skipped' | 'later' | 'no_credits';
  applied: number;
  suggested: number;
};
const result = (
  status: ScanResult['status'],
  applied = 0,
  suggested = 0
): ScanResult => ({ status, applied, suggested });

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
      .select('auto_tag_mode, auto_tag_min_confidence, auto_tag_allow_new')
      .eq('id', c.account_id)
      .maybeSingle();
    const a = acct as {
      auto_tag_mode: AutoTagMode;
      auto_tag_min_confidence: number | string;
      auto_tag_allow_new: boolean;
    } | null;
    if (!a) return result('skipped');
    const mode: AutoTagMode =
      a.auto_tag_mode === 'off' && opts.manual ? 'suggest' : a.auto_tag_mode;
    if (mode === 'off') return result('skipped');
    if (!(await checkAiAdminGate(db, c.account_id)).allowed)
      return result('skipped');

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
      buildConversationContext(db, c.id, TRANSCRIPT_MESSAGES),
    ]);
    const allowNew = a.auto_tag_allow_new === true;
    const tags = (tagRows ?? []) as TagRef[];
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
    const candidates = tags.filter((t) => !skipTagIds.has(t.id));
    if ((candidates.length === 0 && !allowNew) || transcript.length === 0) {
      await markScanned();
      return result('skipped');
    }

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
    let text: string;
    try {
      ({ text } = await runGeneration(db, {
        config,
        systemPrompt: allowNew
          ? `${AUTO_TAG_RULE}\n${AUTO_TAG_NEW_RULE}`
          : AUTO_TAG_RULE,
        messages: [
          {
            role: 'user',
            content: `Tags you may choose from:\n${list}\n\nChat:\n${lines}`,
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
        return result('no_credits');
      }
      throw e;
    }

    const items = resolveSuggestions(parseSuggestions(text), {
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
      if (!r.tagId) continue;
      const res = await addContactTagAndDispatch({
        db,
        accountId: c.account_id,
        contactId: c.contact_id,
        tagId: r.tagId,
      });
      if (res.added && (await save(r, 'auto_applied'))) applied++;
    }
    for (const r of plan.suggest) if (await save(r, 'pending')) suggested++;

    await markScanned();
    return result('done', applied, suggested);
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
