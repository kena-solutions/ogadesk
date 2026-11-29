// The assistant must never say an action happened, was sent, or is waiting for approval unless a tool really did it this
// turn. A model sometimes writes such a sentence anyway (it saw one in the history, or could not find the tool). This
// detects the sentence, and settleReply() corrects it: one retry with a firm note, then an honest message. Pure, no I/O.

const CLAIMS: RegExp[] = [
  /waiting\s+(?:on|for)\s+(?:your|the)\s+\*{0,2}\s*approv/i,
  /\(\s*waiting for approval/i,
  /\(\s*(?:done|failed)\s*:/i,
  /\b(?:request|approval|prompt)\s+(?:has been |was |is )?sent\b/i,
  /\b(?:has|have)\s+been\s+(?:published|created|deleted|archived|sent|invited|removed|updated|activated)\b/i,
  /\bI(?:'|’)?ve\s+(?:just\s+)?(?:sent|published|created|deleted|archived|invited|removed|updated|activated)\b/i,
  /\bI\s+(?:just\s+)?(?:sent|published|created|deleted|archived|invited|removed|updated|activated)\b/i,
  /\b(?:press|click|tap|hit)\s+(?:the\s+)?\*{0,2}approve/i,
  /\bapprove\s+(?:button|card|prompt)\b/i,
]

export function claimsAction(text: string): boolean {
  return CLAIMS.some((re) => re.test(text))
}

export const CORRECTION_NOTE =
  'Correction: your last reply described an action (sent, created, published or "waiting for approval") but you did not call any tool, so nothing happened. ' +
  'Call the tool now. If you do not have the right tool, call find_tools for that area first. If you truly cannot do it, say so plainly. Do not write status lines.'

export const COULD_NOT_START =
  'I couldn’t start that, so nothing has been changed. Tell me exactly what you want (for example the name of the form) and I’ll try again.'

export interface Settled { text: string; retried: boolean; fabricated: boolean }

/**
 * `first` is the model's first reply; `retry` runs one corrective attempt. A reply that claims an action is only believed
 * when a tool ran or an approval card was shown this turn.
 */
export async function settleReply(
  first: { text: string; toolsRan: number; approvals: number },
  retry: () => Promise<{ text: string; toolsRan: number; approvals: number }>,
): Promise<Settled> {
  const believable = (r: { text: string; toolsRan: number; approvals: number }) => !claimsAction(r.text) || r.toolsRan > 0 || r.approvals > 0
  if (believable(first)) return { text: first.text, retried: false, fabricated: false }
  const second = await retry()
  if (believable(second)) return { text: second.text, retried: true, fabricated: false }
  return { text: COULD_NOT_START, retried: true, fabricated: true }
}
