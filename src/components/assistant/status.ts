import type { UiPart } from './use-assistant-chat'

// The status line under an assistant reply is counted from what the tools and approvals REALLY did, never from the
// model's wording, so it is always right even when the text is not.

export interface StatusCounts { done: number; waiting: number; failed: number; verified: number }

export function summarize(parts: readonly UiPart[]): StatusCounts {
  const c: StatusCounts = { done: 0, waiting: 0, failed: 0, verified: 0 }
  for (const p of parts) {
    if (p.type === 'tool') {
      if (p.state === 'done') { c.done++; if (p.verified === true) c.verified++ }
      else if (p.state === 'failed') c.failed++
    } else if (p.type === 'approval') {
      if (p.state === 'done') { c.done++; if (p.verified === true) c.verified++ }
      else if (p.state === 'pending' || p.state === 'running') c.waiting++
      else if (p.state === 'failed') c.failed++
    }
  }
  return c
}

export const hasStatus = (c: StatusCounts) => c.done + c.waiting + c.failed > 0
