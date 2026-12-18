// ============================================================
// /api/onboarding - the first-login questions.
//
//   GET  → { needsOnboarding, answers }   (any member; only the owner is asked)
//   POST → save the owner's answers once, then queue the CRM sync + welcome
//
// Writes use the service-role client: these are system fields (onboarded_at,
// referral_code, consent time), not something members edit in Settings.
// ============================================================

import { cookies, headers } from 'next/headers'
import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { channelState, defaultChannels, saveChannels } from '@/lib/channels/access'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { crmSyncUser, crmTrack } from '@/lib/crm'
import { isLocale, LOCALE_COOKIE } from '@/i18n/locales'
import { isValidReferralCode, REFERRAL_COOKIE } from '@/lib/referral'
import { normalizeCode } from '@/lib/partner/code'
import { parseOnboardingInput, parseUseCasesOnly } from '@/lib/onboarding/options'
import { queueWelcomeEmail } from '@/lib/email/queue'
import { PLAN_INTENT_COOKIE } from '@/lib/plan-intent'
import { grantTrial, trialOfferFor } from '@/lib/billing/trial'
import { announceTrialStarted } from '@/lib/billing/trial-notices'

export async function GET() {
  try {
    const ctx = await getCurrentAccount()
    const { data } = await ctx.supabase
      .from('accounts')
      .select('name, use_cases, heard_from, onboarded_at, referral_code')
      .eq('id', ctx.accountId)
      .maybeSingle()
    // Came through a partner's link: we already know where they heard of us.
    const jar = await cookies()
    const { data: referral } = await supabaseAdmin().from('referrals').select('id').eq('referred_user_id', ctx.userId).maybeSingle()
    let referred = Boolean(referral)
    const cookieCode = normalizeCode(jar.get(REFERRAL_COOKIE)?.value)
    if (!referred && cookieCode) {
      // Only a real partner's code counts, not any ?ref= value.
      const { data: partner } = await supabaseAdmin().from('partners').select('user_id').eq('code', cookieCode).maybeSingle()
      referred = Boolean(partner)
    }
    // What the first card shows: the workspace's current name (editable) and the free trial they will start, if any.
    const needs = ctx.role === 'owner' && !data?.onboarded_at
    const trialOffer = needs ? await trialOfferFor(supabaseAdmin(), ctx.userId, jar.get(PLAN_INTENT_COOKIE)?.value).catch(() => null) : null
    // Which channels the first card offers, and which are ticked. Never blocks the questions.
    const channelOptions = needs
      ? await Promise.all([channelState(supabaseAdmin(), ctx.accountId), defaultChannels(supabaseAdmin())])
          .then(([state, defaults]) => ({ available: state.pickable, defaults: defaults.filter((c) => state.pickable.includes(c)) }))
          .catch(() => null)
      : null
    return NextResponse.json({
      channelOptions,
      referred,
      workspaceName: (data?.name as string | null) ?? '',
      trialOffer,
      // Only the workspace owner is asked; invited teammates never see the dialog.
      needsOnboarding: ctx.role === 'owner' && !data?.onboarded_at,
      answers: { use_cases: data?.use_cases ?? [], heard_from: data?.heard_from ?? null },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount()
    if (ctx.role !== 'owner') return NextResponse.json({ error: 'Only the workspace owner can do this' }, { status: 403 })

    const parsed = parseOnboardingInput(await request.json().catch(() => null))
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const input = parsed.value

    const jar = await cookies()
    const hdrs = await headers()
    const admin = supabaseAdmin()

    const { data: account } = await admin
      .from('accounts')
      .select('onboarded_at, referral_code')
      .eq('id', ctx.accountId)
      .maybeSingle()
    const firstTime = !account?.onboarded_at

    // Referral: remembered from a ?ref= link; the first code wins.
    const ref = jar.get(REFERRAL_COOKIE)?.value
    const referral = isValidReferralCode(ref) ? ref : null
    const { data: referralRow } = await admin.from('referrals').select('code').eq('referred_user_id', ctx.userId).maybeSingle()
    const referredByPartner = Boolean(referralRow) || Boolean(referral && !account?.referral_code)
    const heardFrom = input.heardFrom ?? (referredByPartner ? 'partner' : null)

    if (input.channels) {
      const saved = await saveChannels(admin, ctx.accountId, input.channels)
      if (!saved.ok) return NextResponse.json({ error: saved.reason, channel: saved.channel }, { status: 400 })
    }

    const { error: accErr } = await admin
      .from('accounts')
      .update({
        use_cases: input.useCases,
        heard_from: heardFrom,
        heard_from_detail: input.heardFromDetail,
        referral_code: account?.referral_code ?? referral ?? (referralRow?.code as string | undefined) ?? null,
        onboarded_at: account?.onboarded_at ?? new Date().toISOString(),
        // Only on the first save: renaming later happens in Settings, not by re-running onboarding.
        ...(firstTime && input.workspaceName ? { name: input.workspaceName } : {}),
      })
      .eq('id', ctx.accountId)
    if (accErr) {
      console.error('[onboarding] account update failed:', accErr.message)
      return NextResponse.json({ error: 'Could not save your answers' }, { status: 500 })
    }

    const cookieLocale = jar.get(LOCALE_COOKIE)?.value
    const country = hdrs.get('cf-ipcountry')
    const { error: profErr } = await admin
      .from('profiles')
      .update({
        locale: isLocale(cookieLocale) ? cookieLocale : null,
        country: country && /^[A-Za-z]{2}$/.test(country) && country.toUpperCase() !== 'XX' ? country.toUpperCase() : null,
        ...(input.phone ? { phone: `+${input.phone}` } : {}),
        marketing_opt_in: input.marketingOptIn,
        marketing_opt_in_at: input.marketingOptIn ? new Date().toISOString() : null,
      })
      .eq('user_id', ctx.userId)
    if (profErr) console.error('[onboarding] profile update failed:', profErr.message)

    // The free trial: the plan they clicked, else the signup-trial plan. Never blocks saving their answers.
    const trial = firstTime
      ? await (async () => {
          const offer = await trialOfferFor(admin, ctx.userId, jar.get(PLAN_INTENT_COOKIE)?.value)
          return offer ? grantTrial(admin, ctx.accountId, ctx.userId, offer) : null
        })().catch((e) => {
          console.error('[onboarding] trial grant failed:', e instanceof Error ? e.message : e)
          return null
        })
      : null

    // Background: never blocks or fails the answer being saved.
    if (firstTime) {
      await crmTrack('onboarding_completed', {
        userId: ctx.userId,
        accountId: ctx.accountId,
        properties: { use_cases: input.useCases.join(','), heard_from: heardFrom ?? 'unknown', marketing_opt_in: input.marketingOptIn, ...(trial ? { trial_plan: trial.planId, trial_days: trial.days } : {}) },
      })
      await queueWelcomeEmail(admin as never, ctx.userId, ctx.accountId).catch((e) =>
        console.error('[onboarding] welcome email failed:', e instanceof Error ? e.message : e),
      )
      // The trial they just started: an email and an in-app notice, saying so when the default plan was applied.
      if (trial) await announceTrialStarted(admin, ctx.accountId, trial)
    } else {
      await crmSyncUser(ctx.userId)
    }

    const res = NextResponse.json({ ok: true, trial })
    if (jar.get(PLAN_INTENT_COOKIE)) res.cookies.delete(PLAN_INTENT_COOKIE)
    return res
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** PATCH { use_cases } - change how the workspace says it uses OgaDesk (Your profile). Owner only. */
export async function PATCH(request: Request) {
  try {
    const ctx = await getCurrentAccount()
    if (ctx.role !== 'owner') return NextResponse.json({ error: 'Only the workspace owner can do this' }, { status: 403 })

    const parsed = parseUseCasesOnly(await request.json().catch(() => null))
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

    const { error } = await supabaseAdmin().from('accounts').update({ use_cases: parsed.useCases }).eq('id', ctx.accountId)
    if (error) {
      console.error('[onboarding] use_cases update failed:', error.message)
      return NextResponse.json({ error: 'Could not save your answers' }, { status: 500 })
    }
    await crmSyncUser(ctx.userId)
    return NextResponse.json({ ok: true, use_cases: parsed.useCases })
  } catch (err) {
    return toErrorResponse(err)
  }
}
