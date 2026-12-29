import type { BlocksDoc } from '@/lib/templates/blocks';
import type { TemplateCategory } from '@/lib/templates/categories';
import type { TemplateParam } from '@/lib/templates/params';

export interface AiEmailReply { name: string; category: TemplateCategory; subject: string; previewText: string; blocks: BlocksDoc; params: TemplateParam[] }
export type AiEmailOutcome = { ok: true; email: AiEmailReply } | { ok: false; error: string };

/** One call to the AI email writer; never throws. `error` is the server's code (or 'network'). */
export async function askAiEmail(body: { mode: 'create'; kind: string | null; prompt: string; category?: TemplateCategory } | { mode: 'refine'; blocks: BlocksDoc; instruction: string; category?: TemplateCategory }): Promise<AiEmailOutcome> {
  try {
    const r = await fetch('/api/templates/email/ai', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const d = (await r.json().catch(() => null)) as (Partial<AiEmailReply> & { error?: string }) | null;
    if (r.ok && d?.blocks) return { ok: true, email: { name: d.name ?? '', category: d.category === 'transactional' ? 'transactional' : 'marketing', subject: d.subject ?? '', previewText: d.previewText ?? '', blocks: d.blocks, params: Array.isArray(d.params) ? d.params : [] } };
    return { ok: false, error: d?.error ?? (r.status === 429 ? 'rate_limited' : 'failed') };
  } catch {
    return { ok: false, error: 'network' };
  }
}

/** One text of the email rewritten by an instruction; never throws. */
export async function askAiText(body: { text: string; instruction: string }, endpoint = '/api/templates/email/ai'): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  try {
    const r = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'rewrite', ...body }) });
    const d = (await r.json().catch(() => null)) as { text?: string; error?: string } | null;
    if (r.ok && typeof d?.text === 'string' && d.text) return { ok: true, text: d.text };
    return { ok: false, error: d?.error ?? (r.status === 429 ? 'rate_limited' : 'failed') };
  } catch {
    return { ok: false, error: 'network' };
  }
}

/** The EmailEditor translation key that explains an error code. */
export const AI_ERROR_KEY: Record<string, 'aiErrPlan' | 'aiErrCredits' | 'aiErrUnavailable' | 'aiErrBad' | 'aiErrRate' | 'aiErrLong' | 'aiErrBig' | 'aiErrGeneric'> = {
  ai_plan_feature: 'aiErrPlan', ai_credits_exhausted: 'aiErrCredits', ai_unavailable: 'aiErrUnavailable', ai_bad_output: 'aiErrBad',
  rate_limited: 'aiErrRate', too_long: 'aiErrLong', ai_too_big: 'aiErrBig',
};
export const aiErrorKey = (code: string) => AI_ERROR_KEY[code] ?? 'aiErrGeneric';

/** One call to an AI template writer (WhatsApp or SMS); never throws. `error` is the server's code (or 'network'). */
export async function askAiTemplate<T>(endpoint: string, body: Record<string, unknown>): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const r = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const d = (await r.json().catch(() => null)) as (T & { error?: string }) | null;
    if (r.ok && d && !d.error) return { ok: true, data: d };
    return { ok: false, error: d?.error ?? (r.status === 429 ? 'rate_limited' : 'failed') };
  } catch {
    return { ok: false, error: 'network' };
  }
}
