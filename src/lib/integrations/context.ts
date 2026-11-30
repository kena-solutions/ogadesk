// Server-side context an integration tool runs in, and the structured result a few tools hand back besides their text.
// The context is NEVER a tool argument: the model cannot set it, so "who booked this" cannot be spoofed.

export interface ExecContext {
  accountId: string
  /** 'staff' = a teammate pressed a button in the inbox; 'ai' = the AI assistant called the tool (possibly approved by a teammate). */
  source: 'ai' | 'staff'
  actorName?: string | null
  actorId?: string | null
  approvedByName?: string | null
  conversationId?: string | null
  contactId?: string | null
}

export interface BookingData {
  kind: 'booking'
  title: string
  startIso: string
  endIso: string
  timezone: string
  minutes: number
  /** Wall-clock date/time in `timezone`. */
  localDate: string
  localTime: string
  meetLink: string | null
  htmlLink: string | null
  inviteEmail: string | null
  customerName: string | null
}

export interface PaymentData {
  kind: 'payment'
  link: string
  reference: string | null
  amount: number
  currency: string
  description: string
}

export type ToolData = BookingData | PaymentData

export interface ToolResult {
  text: string
  isError: boolean
  data?: ToolData
}

/** Who made a booking / payment link: the teammate's or AI agent's name, else a generic label. */
export function byLabel(ctx: Pick<ExecContext, 'source' | 'actorName'>): string {
  return ctx.actorName?.trim() || (ctx.source === 'ai' ? 'AI assistant' : 'Teammate')
}
