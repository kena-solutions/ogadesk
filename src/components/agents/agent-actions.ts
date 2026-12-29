// Calls shared by the agents list and the agent editor.
import type { AgentDraft, AgentDraftCurrent } from '@/lib/ai/agent-draft';
import type { AgentKind } from '@/lib/ai/agents';

/** null when it worked, else the server's message ('' when it gave none). */
export async function makeDefaultAgent(id: string): Promise<string | null> {
  try {
    const res = await fetch(`/api/ai/agents/${id}/default`, { method: 'POST' });
    if (res.ok) return null;
    const data = await res.json().catch(() => ({}));
    return typeof data.error === 'string' ? data.error : '';
  } catch {
    return '';
  }
}

export async function requestAgentDraft(
  instruction: string,
  current: AgentDraftCurrent | null,
  kind: AgentKind,
): Promise<{ ok: true; draft: AgentDraft } | { ok: false; error: string }> {
  try {
    const res = await fetch('/api/ai/agents/draft', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(current ? { instruction, current, kind } : { prompt: instruction, kind }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.draft) return { ok: false, error: typeof data.error === 'string' ? data.error : 'failed' };
    return { ok: true, draft: data.draft as AgentDraft };
  } catch {
    return { ok: false, error: 'failed' };
  }
}
