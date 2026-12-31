import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { CalendarClock, Check, Gift, MessageSquareText, MousePointerClick, Repeat, Send, ShieldCheck, Wallet, X } from 'lucide-react'
import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { buttonVariants } from '@/components/ui/button'
import { BrandLogo } from '@/components/brand-logo'
import { LanguageSwitcher } from '@/components/language-switcher'
import { HREFLANG, isLocale } from '@/i18n/locales'
import { faqJsonLd, graph, jsonLd, localizedAlternates, localizedPath, localizedUrl, organizationJsonLd } from '@/lib/seo'
import { cn } from '@/lib/utils'
import { BRAND_NAME } from '@/lib/brand'
import { getPublicPlans } from '@/lib/billing/public-plans'
import { countryNames, smsPublicOffer } from '@/lib/channels/sms/public-offer'
import { createClient } from '@/lib/supabase/server'
import { CurrencySwitcher } from '@/components/currency-switcher'
import { PlanPrice, PricingPeriod } from '@/components/pricing-controls'
import { SiteFooter } from '@/components/site-footer'
import { SalesSection } from '@/components/marketing/sales-section'
import { availablePeriods, bestPromo, bestSavings, perMonth, periodTotal, type Period } from '@/lib/billing/period-price'
import { getDisplayCurrency, toDisplay, type DisplayCurrency } from '@/lib/currency/server'
import { FEATURE_DEFS, UNRELEASED_FEATURES, UPCOMING_LIMITS, type FeatureKey, type LimitKey, type PlanRow } from '@/lib/billing/plans'

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>
}): Promise<Metadata> {
  const { locale } = await params
  if (!isLocale(locale)) return {}
  const t = await getTranslations({ locale, namespace: 'Landing' })
  return {
    title: { absolute: `${BRAND_NAME} — ${t('metaTitle')}` },
    description: t('metaDescription'),
    robots: { index: true, follow: true },
    alternates: localizedAlternates(locale),
    openGraph: {
      type: 'website',
      siteName: BRAND_NAME,
      title: `${BRAND_NAME} — ${t('metaTitle')}`,
      description: t('metaDescription'),
      url: localizedUrl(locale),
      locale: HREFLANG[locale].replace('-', '_'),
      images: [{ url: '/android-chrome-512x512.png', width: 512, height: 512, alt: BRAND_NAME }],
    },
    twitter: { card: 'summary', title: `${BRAND_NAME} — ${t('metaTitle')}`, description: t('metaDescription') },
  }
}

// Pricing comes from the DB; never cache an empty fallback.
export const dynamic = 'force-dynamic'

// Limits worth showing on a card, in order.
const HEADLINE_LIMITS: LimitKey[] = [
  'whatsapp_connections',
  'seats',
  'contacts',
  'messages_per_month',
  'emails_per_day',
  'emails_per_month',
  'email_domains',
  'email_mailboxes',
  'broadcast_recipients_per_month',
  'ai_replies_per_month',
]

type Translate = (key: string, values?: Record<string, string | number>) => string

function money(amount: number, currency: string, locale: string, free: string, fx: DisplayCurrency) {
  if (amount === 0) return free
  const shown = toDisplay(fx, amount, currency)
  const text = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: shown.currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(shown.amount)
  return shown.converted ? `≈ ${text}` : text
}

// One text can cost a fraction of the currency's unit, so more decimals than a plan price.
function textPrice(price: { amount: number; currency: string; converted: boolean }, locale: string) {
  const text = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: price.currency,
    minimumFractionDigits: Number.isInteger(price.amount) ? 0 : 2,
    maximumFractionDigits: 3,
  }).format(price.amount)
  return price.converted ? `≈ ${text}` : text
}

function limitText(v: number | null | undefined, locale: string, unlimited: string) {
  if (v === null) return unlimited
  if (v === undefined) return '-'
  return v.toLocaleString(locale)
}

function PlanCard({
  plan,
  locale,
  t,
  tb,
  signedIn,
  fx,
}: {
  plan: PlanRow
  fx: DisplayCurrency
  locale: string
  t: Translate
  tb: Translate
  signedIn: boolean
}) {
  const price = (amount: number) => money(amount, plan.currency, locale, t('pricing.free'), fx)
  const trialDays = plan.price_monthly > 0 ? (plan.trial_days ?? 0) : 0
  const monthText = Object.fromEntries(
    (['monthly', 'quarterly', 'annual'] as Period[]).map((p) => [p, price(perMonth(plan, p) || plan.price_monthly)]),
  ) as Record<Period, string>
  const billed: Record<Period, string | null> = {
    monthly: null,
    quarterly: periodTotal(plan, 'quarterly') > 0 ? t('pricing.billedQuarterly', { price: price(periodTotal(plan, 'quarterly')) }) : null,
    annual: periodTotal(plan, 'annual') > 0 ? t('pricing.billedYearly', { price: price(periodTotal(plan, 'annual')) }) : null,
  }
  return (
    <div
      className={cn(
        'flex flex-col rounded-2xl border bg-card p-6',
        plan.is_featured && 'border-primary shadow-lg ring-1 ring-primary',
      )}
    >
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold">{plan.name}</h3>
        {plan.is_featured && (
          <span className="rounded-full bg-primary px-2.5 py-0.5 text-xs font-medium text-primary-foreground">
            {t('pricing.mostPopular')}
          </span>
        )}
      </div>
      <p className="mt-1 min-h-10 text-sm text-muted-foreground">{plan.description}</p>
      <PlanPrice
        free={plan.price_monthly === 0}
        perMonthLabel={t('pricing.perMonth')}
        monthText={monthText}
        billed={billed}
      />
      <Link
        href={signedIn ? '/settings?tab=billing' : `/signup?plan=${encodeURIComponent(plan.id)}`}
        className={cn(
          buttonVariants({ variant: plan.is_featured ? 'default' : 'outline' }),
          'mt-5 w-full',
        )}
      >
        {plan.price_monthly === 0
          ? t('pricing.startFree')
          : trialDays > 0 && !signedIn
            ? t('pricing.startTrial', { days: trialDays })
            : t('pricing.getPlan', { plan: plan.name })}
      </Link>
      {trialDays > 0 && !signedIn && (
        <p className="mt-2 text-center text-xs text-muted-foreground">{t('pricing.trialNote', { days: trialDays })}</p>
      )}
      <ul className="mt-6 space-y-2 text-sm">
        {HEADLINE_LIMITS.map((k) => (
          <li key={k} className="flex justify-between gap-2">
            <span className="text-muted-foreground">
              {tb(`limits.${k}`)}
              {UPCOMING_LIMITS.includes(k) && ` ${t('pricing.comingSoon')}`}
            </span>
            <span className="font-medium">
              {limitText(plan.limits[k], locale, t('pricing.unlimited'))}
            </span>
          </li>
        ))}
      </ul>
      <ul className="mt-5 space-y-2 border-t pt-5 text-sm">
        {(Object.keys(FEATURE_DEFS) as FeatureKey[]).filter((f) => !UNRELEASED_FEATURES.includes(f)).map((f) => {
          const on = plan.features[f] === true
          return (
            <li key={f} className={cn('flex items-start gap-2', !on && 'text-muted-foreground/60')}>
              {on ? (
                <Check className="mt-0.5 size-4 shrink-0 text-primary" />
              ) : (
                <X className="mt-0.5 size-4 shrink-0" />
              )}
              {tb(`features.${f}`)}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export default async function LandingPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  // `[locale]` also matches any unknown single-segment URL (/foo): only the
  // languages we ship are valid.
  if (!isLocale((await params).locale)) notFound()

  // Safety net: if Supabase falls back to the Site URL (redirect not on
  // its allow-list) the email link lands here with ?code=… - hand it to
  // the auth callback instead of showing the landing page.
  const sp = await searchParams
  const code = typeof sp.code === 'string' ? sp.code : null
  if (code) redirect(`/auth/callback?code=${encodeURIComponent(code)}`)

  // Already signed in: send people to their dashboard instead of offering login / sign-up.
  const signedIn = await createClient()
    .then((c) => c.auth.getUser())
    .then(({ data }) => !!data.user)
    .catch(() => false)

  const fxLoad = getDisplayCurrency()
  const [plans, rawLocale, t, tSales, tb, fx, sms] = await Promise.all([
    getPublicPlans(),
    getLocale(),
    getTranslations('Landing'),
    getTranslations('TalkToSales'),
    getTranslations('Settings.billing'),
    fxLoad,
    fxLoad.then((c) => smsPublicOffer(c.current)),
  ])
  const locale = isLocale(rawLocale) ? rawLocale : 'en'
  const periodLabel: Record<Period, string> = { monthly: t('pricing.monthly'), quarterly: t('pricing.quarterly'), annual: t('pricing.annually') }
  const periodOptions = availablePeriods(plans).map((period) => ({ period, label: periodLabel[period], save: bestSavings(plans, period), promo: bestPromo(plans, period) }))
  // The plan whose free trial everyone who signs up without choosing a plan gets (set in the admin console).
  const signupTrial = plans.find((p) => p.trial_on_signup && (p.trial_days ?? 0) > 0) ?? null

  const faq = Array.from({ length: 8 }, (_, i) => ({ question: t(`faq.q${i + 1}`), answer: t(`faq.a${i + 1}`) }))
  const pricingGuide = locale === 'fr' ? '/fr/solutions/tarifs-api-whatsapp-business' : '/solutions/whatsapp-business-api-pricing'

  return (
    <div className="min-h-screen bg-background text-foreground">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: organizationJsonLd(BRAND_NAME) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(graph(faqJsonLd(faq))) }} />
      <header className="border-b">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-4 sm:px-6">
          <Link href={localizedPath(locale, '/')} aria-label={BRAND_NAME} className="shrink-0">
            <BrandLogo className="text-lg" markClassName="h-8 w-8" />
          </Link>
          <nav className="flex items-center gap-1 sm:gap-2" aria-label="Main">
            <a href="#pricing" className={cn(buttonVariants({ variant: 'ghost' }), 'hidden sm:inline-flex')}>
              {t('nav.pricing')}
            </a>
            <a href="#faq" className={cn(buttonVariants({ variant: 'ghost' }), 'hidden md:inline-flex')}>
              {t('faq.navLabel')}
            </a>
            <Link href={localizedPath(locale, '/blog')} className={cn(buttonVariants({ variant: 'ghost' }), 'hidden sm:inline-flex')}>
              {t('footer.blog')}
            </Link>
            <Link href={localizedPath(locale, '/help')} className={cn(buttonVariants({ variant: 'ghost' }), 'hidden sm:inline-flex')}>
              {t('footer.help')}
            </Link>
            <a href="#sales" className={cn(buttonVariants({ variant: 'ghost' }), 'hidden lg:inline-flex')}>
              {t('nav.talkToSales')}
            </a>
            <LanguageSwitcher mode="path" iconOnly />
            {signedIn ? (
              <Link href="/dashboard" className={buttonVariants()}>
                {t('nav.dashboard')}
              </Link>
            ) : (
              <>
                <Link href="/login" className={cn(buttonVariants({ variant: 'ghost' }), 'hidden sm:inline-flex')}>
                  {t('nav.login')}
                </Link>
                <Link href="/signup" className={buttonVariants()}>
                  {t('nav.getStarted')}
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main>
        <section className="mx-auto max-w-4xl px-4 py-16 text-center sm:px-6 sm:py-24">
          <h1 className="text-4xl font-bold tracking-tight sm:text-6xl">
            {t('hero.title')}
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg text-muted-foreground">
            {t('hero.subtitle')}
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link href={signedIn ? '/dashboard' : '/signup'} className={cn(buttonVariants({ size: 'lg' }))}>
              {signedIn ? t('hero.openDashboard') : signupTrial ? t('hero.startTrial', { days: signupTrial.trial_days ?? 0 }) : t('hero.startFree')}
            </Link>
            <a href="#pricing" className={cn(buttonVariants({ size: 'lg', variant: 'outline' }))}>
              {t('hero.seePricing')}
            </a>
          </div>
        </section>

        <section className="mx-auto grid max-w-6xl gap-4 px-4 pb-16 sm:grid-cols-3 sm:px-6">
          {(['f1', 'f2', 'f3'] as const).map((f) => (
            <div key={f} className="rounded-2xl border bg-card p-6">
              <h3 className="font-semibold">{t(`features.${f}Title`)}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{t(`features.${f}Body`)}</p>
            </div>
          ))}
        </section>

        <section id="scheduling" className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <h2 className="text-center text-3xl font-bold">{t('scheduling.title')}</h2>
          <p className="mx-auto mt-2 max-w-2xl text-center text-muted-foreground">{t('scheduling.subtitle')}</p>
          <div className="mt-8 grid gap-4 sm:grid-cols-3">
            {([['now', Send], ['later', CalendarClock], ['repeat', Repeat]] as const).map(([key, Icon]) => (
              <div key={key} className="rounded-2xl border bg-card p-6">
                <Icon className="size-5 text-primary" aria-hidden />
                <h3 className="mt-3 font-semibold">{t(`scheduling.${key}Title`)}</h3>
                <p className="mt-2 text-sm text-muted-foreground">{t(`scheduling.${key}Body`)}</p>
              </div>
            ))}
          </div>
        </section>

        {sms && (
          <section id="sms" className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
            <h2 className="text-center text-3xl font-bold">{t('sms.title')}</h2>
            <p className="mx-auto mt-2 max-w-2xl text-center text-muted-foreground">{t('sms.subtitle')}</p>
            <div className="mt-8 grid gap-4 sm:grid-cols-3">
              {([['pay', Wallet], ['campaigns', MousePointerClick], ['optout', ShieldCheck]] as const).map(([key, Icon]) => (
                <div key={key} className="rounded-2xl border bg-card p-6">
                  <Icon className="size-5 text-primary" aria-hidden />
                  <h3 className="mt-3 font-semibold">{t(`sms.${key}Title`)}</h3>
                  <p className="mt-2 text-sm text-muted-foreground">{t(`sms.${key}Body`)}</p>
                </div>
              ))}
            </div>
            <div className="mt-4 flex flex-col items-center gap-5 rounded-2xl border bg-card p-6 text-center sm:flex-row sm:justify-between sm:text-left">
              <div>
                <p className="text-2xl font-bold">{t('sms.price', { price: textPrice(sms.price, locale) })}</p>
                <ul className="mt-2 flex flex-col items-center gap-x-5 gap-y-1 text-sm text-muted-foreground sm:flex-row sm:flex-wrap">
                  <li className="flex items-center gap-2"><MessageSquareText className="size-4 shrink-0 text-primary" aria-hidden />{t('sms.countries', { countries: countryNames(sms.countries, locale) })}</li>
                  {sms.freeOnSignup > 0 && (
                    <li className="flex items-center gap-2"><Gift className="size-4 shrink-0 text-primary" aria-hidden />{t('sms.free', { count: sms.freeOnSignup.toLocaleString(locale) })}</li>
                  )}
                </ul>
              </div>
              <Link href={signedIn ? '/broadcasts?channel=sms' : '/signup'} className={cn(buttonVariants({ size: 'lg' }), 'shrink-0')}>
                {signedIn ? t('sms.open') : t('sms.cta')}
              </Link>
            </div>
          </section>
        )}

        <section id="pricing" className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
          <h2 className="text-center text-3xl font-bold">{t('pricing.title')}</h2>
          <p className="mt-2 text-center text-muted-foreground">{t('pricing.subtitle')}</p>
          {sms && (
            <p className="mt-1 text-center text-sm text-muted-foreground">
              {t('pricing.smsNote')} <a href="#sms" className="font-medium text-primary underline">{t('pricing.smsLink')}</a>
            </p>
          )}
          <PricingPeriod
            options={periodOptions}
            saveLabel={t('pricing.save', { percent: '{percent}' })}
            promoLabel={t('pricing.savePromo', { promo: '{promo}', percent: '{percent}' })}
            ariaLabel={t('pricing.billingPeriod')}
            leading={
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <span>{t('pricing.showPricesIn')}</span>
                <CurrencySwitcher current={fx.current} options={fx.options} />
              </div>
            }
          >
          {plans.length === 0 ? (
            <p className="mt-10 text-center text-muted-foreground">
              {t('pricing.unavailable')}
            </p>
          ) : (
            <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {plans.map((p) => (
                <PlanCard key={p.id} plan={p} locale={locale} t={t} tb={tb} signedIn={signedIn} fx={fx} />
              ))}
            </div>
          )}
          </PricingPeriod>
          <p className="mt-8 text-center text-sm text-muted-foreground">
            {t('pricing.salesQuestion')} <a href="#sales" className="font-medium text-primary underline">{t('pricing.salesLink')}</a>
          </p>
        </section>

        {/* Our own "talk to sales" form, embedded with the code any customer would paste (the script comes from SiteChat). */}
        <SalesSection
          title={tSales('title')}
          subtitle={tSales('subtitle', { brand: BRAND_NAME })}
          points={[tSales('pointDemo'), tSales('pointPlan'), tSales('pointReply')]}
        />

        <section id="faq" className="mx-auto max-w-3xl px-4 pb-24 sm:px-6">
          <h2 className="text-center text-3xl font-bold">{t('faq.title')}</h2>
          <div className="mt-8 divide-y rounded-2xl border bg-card">
            {faq.map((f, i) => (
              <details key={i} className="group p-5" open={i === 0}>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium marker:hidden">
                  {f.question}
                  <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-45">+</span>
                </summary>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{f.answer}</p>
                {i === 5 && (
                  <Link href={pricingGuide} className="mt-2 inline-block text-sm font-medium text-primary underline">{t('faq.pricingLink')}</Link>
                )}
              </details>
            ))}
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  )
}
