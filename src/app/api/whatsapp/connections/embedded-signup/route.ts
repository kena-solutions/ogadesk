import { NextResponse } from 'next/server';
import { metaValue } from '@/lib/platform-config';
import { assertCanConnectChannel, ChannelUnavailableError } from '@/lib/channels/access';
import { PlanLimitError, assertCanAddWhatsAppConnection } from '@/lib/billing/entitlements';
import { onWhatsAppConnected, onWhatsAppReconnected } from '@/lib/onboarding/hooks';
import { createClient as createAdminClient } from '@supabase/supabase-js';
import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import {
  exchangeEmbeddedSignupCode,
  registerPhoneNumber,
  subscribeWabaToApp,
  verifyPhoneNumber,
} from '@/lib/whatsapp/meta-api';
import {
  explainMetaError,
  metaErrorPayload,
  type MetaConnectStep,
  type MetaErrorContext,
} from '@/lib/whatsapp/meta-error-explain';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { assertEncryptionKey, encrypt } from '@/lib/whatsapp/encryption';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _adminClient: any = null;
function supabaseAdmin() {
  if (!_adminClient) {
    _adminClient = createAdminClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );
  }
  return _adminClient;
}

function metaFailure(
  err: unknown,
  step: MetaConnectStep,
  ctx: MetaErrorContext
) {
  const explained = explainMetaError(err, step, ctx);
  console.error(
    `[whatsapp/embedded-signup] Meta ${step} failed:`,
    explained.metaMessage,
    {
      code: explained.code,
      subcode: explained.subcode,
      fbtrace_id: explained.fbtraceId,
    }
  );
  return NextResponse.json(
    { error: explained.summary, meta: metaErrorPayload(explained) },
    { status: explained.httpStatus }
  );
}

/**
 * POST /api/whatsapp/connections/embedded-signup
 *
 * Completes a Tech Provider Embedded Signup - ported from the user's
 * own working implementation of this exact flow in a sister product.
 * Body: `{ code, wabaId, phoneNumberId, isCoexistence }`, matching what
 * the frontend's FB.login callback + WA_EMBEDDED_SIGNUP postMessage
 * listener captures.
 *
 * The token from the code exchange is stored
 * (encrypted, `waba_access_token`) and used for calls on the customer's
 * WhatsApp account (templates, webhook subscription); Meta refuses the
 * platform system-user token there. Sending and phone lookups still use
 * the platform's META_SYSTEM_USER_ACCESS_TOKEN.
 */
export async function POST(request: Request) {
  // Named in the error log, so a failure says how far the connection got.
  let step = 'authorize';
  try {
    const { supabase, accountId, userId } = await requireRole('admin');

    const limit = checkRateLimit(
      `whatsapp-admin:${userId}`,
      RATE_LIMITS.whatsappAdmin
    );
    if (!limit.success) return rateLimitResponse(limit);

    step = 'read request';
    const body = await request.json();
    const { code, wabaId, phoneNumberId, isCoexistence } = body as {
      code?: string;
      wabaId?: string;
      phoneNumberId?: string;
      isCoexistence?: boolean;
    };

    if (!code || !wabaId || !phoneNumberId) {
      return NextResponse.json(
        { error: 'code, wabaId and phoneNumberId are required.' },
        { status: 400 }
      );
    }

    step = 'check plan';
    // Connecting a number this workspace already has is a reconnect (it refreshes access), not a new connection.
    const { data: existing } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('id')
      .eq('phone_number_id', phoneNumberId)
      .eq('account_id', accountId)
      .maybeSingle();
    // Plan gate - before any Meta side effects.
    if (!existing) {
      await assertCanConnectChannel(supabaseAdmin(), accountId, 'whatsapp');
      await assertCanAddWhatsAppConnection(supabase, accountId);
    }

    step = 'load platform settings';
    const appId = await metaValue('META_APP_ID');
    const appSecret = await metaValue('META_APP_SECRET');
    const systemUserToken = await metaValue('META_SYSTEM_USER_ACCESS_TOKEN');
    if (!appId || !appSecret || !systemUserToken) {
      const missing = Object.entries({
        META_APP_ID: appId,
        META_APP_SECRET: appSecret,
        META_SYSTEM_USER_ACCESS_TOKEN: systemUserToken,
      })
        .filter(([, value]) => !value)
        .map(([name]) => name);
      console.error(
        `[whatsapp/embedded-signup] Missing platform settings: ${missing.join(', ')}`
      );
      return NextResponse.json(
        { error: t('common.internalServerError') },
        { status: 500 }
      );
    }

    // The token is encrypted at the end: fail here, before anything changes on Meta's side.
    step = 'check encryption key';
    assertEncryptionKey();

    const metaCtx: MetaErrorContext = { phoneNumberId, wabaId };

    step = 'check number ownership';
    // A phone_number_id still maps to exactly one account at a time -
    // reject if a different account already claimed it (same check
    // custom connections get).
    const { data: claimed, error: claimedError } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('account_id')
      .eq('phone_number_id', phoneNumberId)
      .neq('account_id', accountId)
      .maybeSingle();
    if (claimedError) {
      console.error('Error checking phone_number_id ownership:', claimedError);
      return NextResponse.json(
        { error: t('whatsappConfig.validateFailed') },
        { status: 500 }
      );
    }
    if (claimed) {
      return NextResponse.json(
        { error: t('whatsappConfig.numberLinkedElsewhere') },
        { status: 409 }
      );
    }

    step = 'exchange code';
    // Step 1 - finalize the Tech Provider grant; the token is stored below.
    let exchangedToken: string;
    let tokenExpiresInSeconds: number | null = null;
    try {
      const exchanged = await exchangeEmbeddedSignupCode({ code, appId, appSecret });
      exchangedToken = exchanged.accessToken;
      tokenExpiresInSeconds = exchanged.expiresInSeconds;
    } catch (err) {
      return metaFailure(err, 'verify_number', metaCtx);
    }

    step = 'register number';
    // Step 2 - register the number, UNLESS this is a coexistence
    // connection: the number is already live in the WhatsApp Business
    // app, and Cloud API's /register + PIN flow doesn't apply to it.
    if (!isCoexistence) {
      const pin = String(Math.floor(100000 + Math.random() * 900000));
      try {
        await registerPhoneNumber({
          phoneNumberId,
          accessToken: systemUserToken,
          pin,
        });
      } catch (err) {
        return metaFailure(err, 'register', metaCtx);
      }
    }

    step = 'subscribe account';
    // Step 3 - subscribe the WABA to our app. Must use the just-
    // exchanged token, not the system token - the system token lacks
    // subscribe-rights on a WABA it wasn't itself party to granting
    // access to at this moment.
    try {
      await subscribeWabaToApp({ wabaId, accessToken: exchangedToken });
    } catch (err) {
      return metaFailure(err, 'subscribe_waba', metaCtx);
    }

    step = 'read phone details';
    // Step 4 - phone details, for display in the connections list.
    let phoneInfo;
    try {
      phoneInfo = await verifyPhoneNumber({
        phoneNumberId,
        accessToken: systemUserToken,
      });
    } catch (err) {
      return metaFailure(err, 'verify_number', metaCtx);
    }

    step = 'save connection';
    const row = {
      mode: 'shared',
      signup_type: isCoexistence ? 'existing_number' : 'new_number',
      phone_number_id: phoneNumberId,
      waba_id: wabaId,
      display_phone_number: phoneInfo.display_phone_number ?? null,
      verified_name: phoneInfo.verified_name ?? null,
      access_token: null,
      // Kept: Meta only lets this grant's token manage templates on the customer's account.
      waba_access_token: encrypt(exchangedToken),
      verify_token: null,
      status: 'connected',
      connected_at: new Date().toISOString(),
      registered_at: isCoexistence ? null : new Date().toISOString(),
      subscribed_apps_at: new Date().toISOString(),
    };
    const { data: inserted, error: insertError } = existing
      ? await supabaseAdmin().from('whatsapp_config').update(row).eq('id', existing.id).eq('account_id', accountId).select('id').single()
      : await supabase.from('whatsapp_config').insert({ account_id: accountId, user_id: userId, ...row }).select('id').single();

    if (insertError) {
      console.error(
        'Error inserting whatsapp_config (embedded signup):',
        insertError
      );
      return NextResponse.json(
        { error: t('whatsappConfig.saveFailed') },
        { status: 500 }
      );
    }

    step = 'post-connect hooks';
    if (existing) {
      onWhatsAppReconnected(accountId, inserted.id);
    } else {
      await onWhatsAppConnected(accountId, inserted.id, {
        mode: 'shared',
        signup_type: isCoexistence ? 'existing_number' : 'new_number',
      });
    }

    return NextResponse.json({
      success: true,
      id: inserted.id,
      phone_info: phoneInfo,
      reconnected: Boolean(existing),
      // Set when WhatsApp issued a token that runs out; the signup configuration in Meta should be the system-user type.
      token_expires_in_days: tokenExpiresInSeconds ? Math.max(1, Math.round(tokenExpiresInSeconds / 86400)) : null,
    });
  } catch (error) {
    if (error instanceof ChannelUnavailableError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof PlanLimitError) {
      return NextResponse.json(
        { error: error.message, code: 'plan_limit', limit_key: error.limitKey, limit: error.limit, plan: error.planName },
        { status: 402 }
      );
    }
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error);
    }
    console.error(
      `[whatsapp/embedded-signup] Failed at step "${step}": ${error instanceof Error ? error.message : String(error)}`,
      error
    );
    return NextResponse.json(
      { error: t('common.internalServerError') },
      { status: 500 }
    );
  }
}
