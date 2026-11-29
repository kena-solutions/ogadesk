export type ConversionEventName = 'lead' | 'purchase'

/** Everything a network sender needs about one event; assembled by the flusher. */
export interface ConversionInput {
  eventId: string
  event: ConversionEventName
  /** Unix seconds. */
  eventTime: number
  value: number | null
  currency: string | null
  contact: { ctwaClid: string | null; ttclid: string | null; phone: string | null; email: string | null }
  wabaId: string | null
}

export class ConversionError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly authFailed = false) {
    super(message)
  }
}

/** The sender did not send because the event cannot be matched; not a failure. */
export class ConversionSkip extends Error {}

export type Fetcher = typeof fetch
