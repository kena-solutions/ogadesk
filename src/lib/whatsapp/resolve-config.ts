import type { SupabaseClient } from '@supabase/supabase-js';
import { metaValue } from '@/lib/platform-config';
import { decrypt } from './encryption';

export class WabaTokenMissingError extends Error {
  constructor() {
    super('WhatsApp access for this number is missing or expired. Reconnect it in Settings > WhatsApp.');
    this.name = 'WabaTokenMissingError';
  }
}

/**
 * A `whatsapp_config` row, typed loosely (selects `*` at call sites) -
 * narrowed here to the fields the resolver and its callers touch.
 */
export interface WhatsAppConfigRow {
  id: string;
  account_id: string;
  mode: 'shared' | 'custom';
  signup_type: 'new_number' | 'existing_number' | null;
  phone_number_id: string;
  waba_id: string | null;
  access_token: string | null;
  verify_token: string | null;
  status: string;
  [key: string]: unknown;
}

export class AmbiguousConnectionError extends Error {
  constructor() {
    super(
      'This account has more than one WhatsApp number. Pass `from` (the number to send from, e.g. +14155550123) or whatsapp_config_id.'
    );
    this.name = 'AmbiguousConnectionError';
  }
}

export class NoConnectionError extends Error {
  constructor() {
    super('This account has no WhatsApp connection configured.');
    this.name = 'NoConnectionError';
  }
}

/**
 * Resolve a single `whatsapp_config` row for an account.
 *
 * - `configId` given → that row (scoped to `accountId`, so one
 *   account can never resolve another's connection by guessing an id).
 * - `configId` omitted, account has exactly one connection → that one
 *   (keeps every pre-multi-connection call site working unchanged).
 * - `configId` omitted, account has 0 or 2+ connections → throws
 *   `NoConnectionError` / `AmbiguousConnectionError` so the caller can
 *   surface a specific, actionable message instead of a generic 500.
 */
export async function resolveWhatsAppConfig(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  accountId: string,
  configId?: string | null
): Promise<WhatsAppConfigRow> {
  if (configId) {
    const { data, error } = await supabase
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', accountId)
      .eq('id', configId)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new NoConnectionError();
    return data as WhatsAppConfigRow;
  }

  const { data, error } = await supabase
    .from('whatsapp_config')
    .select('*')
    .eq('account_id', accountId);
  if (error) throw error;
  if (!data || data.length === 0) throw new NoConnectionError();
  if (data.length > 1) throw new AmbiguousConnectionError();
  return data[0] as WhatsAppConfigRow;
}

/**
 * Resolve the Graph API credentials for a connection row.
 *
 * - `mode === 'custom'` - decrypt the row's own `access_token`, as
 *   every connection did before multi-connection support existed.
 * - `mode === 'shared'` - the row never stores a token. Every shared
 *   connection's Graph API calls reuse one platform-level system-user
 *   token (`META_SYSTEM_USER_ACCESS_TOKEN`), since Meta's Tech
 *   Provider permission model already grants that token access to
 *   any WABA that completed Embedded Signup with us.
 */
export function resolveWhatsAppCredentials(
  config: WhatsAppConfigRow,
  /** The shared system-user token (admin console, else environment). Defaults to the environment. */
  systemUserToken: string | undefined = process.env.META_SYSTEM_USER_ACCESS_TOKEN,
): {
  accessToken: string;
  phoneNumberId: string;
  wabaId: string | null;
} {
  if (config.mode === 'shared') {
    const accessToken = systemUserToken;
    if (!accessToken) {
      throw new Error(
        'META_SYSTEM_USER_ACCESS_TOKEN is not configured, shared WhatsApp connections cannot send.'
      );
    }
    return {
      accessToken,
      phoneNumberId: config.phone_number_id,
      wabaId: config.waba_id,
    };
  }

  if (!config.access_token) {
    throw new Error(
      'This custom WhatsApp connection has no access token stored.'
    );
  }
  return {
    accessToken: decrypt(config.access_token),
    phoneNumberId: config.phone_number_id,
    wabaId: config.waba_id,
  };
}

/** Same as resolveWhatsAppCredentials, with the system-user token read from the admin console first (see platform-config). */
export async function resolveWhatsAppCredentialsAsync(config: WhatsAppConfigRow) {
  const token = config.mode === 'shared' ? await metaValue('META_SYSTEM_USER_ACCESS_TOKEN') : undefined
  return resolveWhatsAppCredentials(config, token)
}

/**
 * Credentials for calls on the WhatsApp Business Account itself (templates, webhook subscription).
 * Meta refuses the platform system-user token there for accounts it was not granted, so a shared
 * connection uses the token stored from its Embedded Signup. Sending and phone lookups keep using
 * resolveWhatsAppCredentialsAsync. Connections made before the token was stored fall back to the
 * normal credentials (custom ones always worked that way).
 */
export async function resolveWabaCredentialsAsync(config: WhatsAppConfigRow) {
  const stored = config.waba_access_token
  if (config.mode === 'shared' && typeof stored === 'string' && stored) {
    return { accessToken: decrypt(stored), phoneNumberId: config.phone_number_id, wabaId: config.waba_id }
  }
  return resolveWhatsAppCredentialsAsync(config)
}

/**
 * The number an outgoing message leaves from, plus its Graph credentials. Order:
 *   1. `configId` when the caller chose one (a broadcast, an automation step with "Send from" set),
 *   2. the number the conversation is on (a reply goes out from the number the customer wrote to),
 *   3. the account's only number.
 * With several numbers and none of 1 or 2 this throws AmbiguousConnectionError, like resolveWhatsAppConfig.
 */
export async function resolveSendCredentials(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: SupabaseClient<any>,
  accountId: string,
  opts: { configId?: string | null; conversationId?: string | null } = {}
): Promise<{ config: WhatsAppConfigRow; accessToken: string; phoneNumberId: string }> {
  let configId = opts.configId ?? null;
  if (!configId && opts.conversationId) {
    const { data } = await db
      .from('conversations')
      .select('whatsapp_config_id')
      .eq('id', opts.conversationId)
      .eq('account_id', accountId)
      .maybeSingle();
    configId = (data as { whatsapp_config_id?: string | null } | null)?.whatsapp_config_id ?? null;
  }
  const config = await resolveWhatsAppConfig(db, accountId, configId);
  const creds = await resolveWhatsAppCredentialsAsync(config);
  return { config, accessToken: creds.accessToken, phoneNumberId: creds.phoneNumberId };
}
