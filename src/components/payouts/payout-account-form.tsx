'use client'

// Where someone gets paid. Fields follow the country; where a payout provider serves it, the bank comes
// from its list and the name on the account is looked up before saving. Reusable: give it the current
// details, a save function and the API that answers `options` and `resolve`.

import { useEffect, useMemo, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { BadgeCheck, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { COUNTRIES } from '@/lib/forms/countries'
import { accountFormat, parsePayoutDetails, type ExtraField, type PayoutDetails } from '@/lib/payouts/fields'
import type { Bank } from '@/lib/payouts/provider'
import { SearchSelect } from './search-select'

type Options = { country: string | null; banks: Bank[] | null; verify: boolean }
type Lookup = { state: 'idle' } | { state: 'checking' } | { state: 'found'; name: string } | { state: 'error'; error: string }

export function PayoutAccountForm({
  initial,
  onSave,
  onSaved,
  endpoint = '/api/partner/payout',
}: {
  initial: Partial<PayoutDetails>
  onSave: (details: PayoutDetails) => Promise<boolean>
  onSaved?: () => void
  endpoint?: string
}) {
  const t = useTranslations('Partner.payout')
  const locale = useLocale()
  const [country, setCountry] = useState(initial.country ?? '')
  const [options, setOptions] = useState<Options | null>(null)
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [bankCode, setBankCode] = useState(initial.bank_code ?? '')
  const [bankName, setBankName] = useState(initial.bank_name ?? '')
  const [accountName, setAccountName] = useState(initial.account_name ?? '')
  const [number, setNumber] = useState(initial.account_number ?? '')
  const [extra, setExtra] = useState<Partial<Record<ExtraField, string>>>({
    swift: initial.swift, routing_number: initial.routing_number, sort_code: initial.sort_code, ifsc: initial.ifsc,
  })
  const [answer, setAnswer] = useState<{ key: string; lookup: Lookup } | null>(null)
  const [busy, setBusy] = useState(false)

  const countries = useMemo(() => {
    let names: Intl.DisplayNames | null = null
    try {
      names = new Intl.DisplayNames([locale], { type: 'region' })
    } catch {
      /* the English name below */
    }
    return COUNTRIES.map((c) => ({ value: c.iso, label: names?.of(c.iso) ?? c.name })).sort((a, b) => a.label.localeCompare(b.label, locale))
  }, [locale])

  useEffect(() => {
    // The first answer names the country we detected; don't ask again for it.
    if (country && options?.country === country) return
    let stale = false
    void (async () => {
      setFailed(false)
      try {
        const res = await fetch(`${endpoint}/options${country ? `?country=${country}` : ''}`, { cache: 'no-store' })
        if (!res.ok) throw new Error(String(res.status))
        const body = (await res.json()) as Options
        if (stale) return
        setOptions(body)
        if (!country && body.country) setCountry(body.country)
      } catch {
        if (!stale) setFailed(true)
      }
    })()
    return () => {
      stale = true
    }
    // `options` is what this fetches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint, country, reload])

  // An answer for another country is not this country's answer.
  const current = options && options.country === country ? options : null
  const banks = current?.banks ?? null
  const verify = !!current?.verify
  const format = accountFormat(country)
  const cleanNumber = number.replace(/\s+/g, '')
  const numberReady = verify && !!bankCode && (country === 'NG' ? /^\d{10}$/ : /^\d{8,20}$/).test(cleanNumber)

  // An answer belongs to the account it was asked about; anything else is still being checked.
  const asked = `${country}:${bankCode}:${cleanNumber}`
  const lookup: Lookup = !numberReady ? { state: 'idle' } : answer?.key === asked ? answer.lookup : { state: 'checking' }

  useEffect(() => {
    if (!numberReady) return
    const key = `${country}:${bankCode}:${cleanNumber}`
    const setLookup = (lookup: Lookup) => setAnswer({ key, lookup })
    let stale = false
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`${endpoint}/resolve`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ country, bankCode, accountNumber: cleanNumber }),
        })
        const body = (await res.json().catch(() => ({}))) as { accountName?: string; error?: string }
        if (stale) return
        if (res.ok && body.accountName) setLookup({ state: 'found', name: body.accountName })
        else setLookup({ state: 'error', error: res.status === 429 ? 'tooMany' : body.error?.replace('payout:', '') || 'unavailable' })
      } catch {
        if (!stale) setLookup({ state: 'error', error: 'unavailable' })
      }
    }, 700)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [numberReady, endpoint, country, bankCode, cleanNumber])

  function changeCountry(next: string) {
    if (next === country) return
    setCountry(next)
    setBankCode('')
    setBankName('')
    setAccountName('')
    setNumber('')
    setExtra({})
  }

  const draft: PayoutDetails = {
    country,
    bank_code: banks ? bankCode : undefined,
    bank_name: banks ? (banks.find((b) => b.code === bankCode)?.name ?? '') : bankName,
    account_name: verify ? (lookup.state === 'found' ? lookup.name : '') : accountName,
    account_number: cleanNumber,
    ...extra,
  }
  const parsed = parsePayoutDetails(draft)
  const ready = !!country && !!current && parsed.ok && !!draft.account_number && (!banks || !!bankCode)
  // Say what is wrong with what they typed, once they typed something.
  const invalid = !parsed.ok && cleanNumber && draft.account_name && draft.bank_name ? parsed.error : null

  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!ready || busy) return
        setBusy(true)
        const ok = await onSave(draft)
        setBusy(false)
        if (ok) onSaved?.()
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="po-country">{t('country')}</Label>
        <SearchSelect id="po-country" value={country} options={countries} onChange={changeCountry} placeholder={t('chooseCountry')} searchLabel={t('search')} emptyLabel={t('noResults')} />
      </div>

      {failed && (
        <div className="flex items-center justify-between gap-2 text-sm text-destructive">
          <span>{t('errors.unavailable')}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => setReload((n) => n + 1)}>{t('retry')}</Button>
        </div>
      )}
      {!failed && !current && country && <Loader2 className="size-4 animate-spin text-muted-foreground" />}

      {current && country && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="po-bank">{t('bank')}</Label>
            {banks ? (
              <SearchSelect id="po-bank" value={bankCode} options={banks.map((b) => ({ value: b.code, label: b.name }))} onChange={setBankCode} placeholder={t('chooseBank')} searchLabel={t('search')} emptyLabel={t('noResults')} />
            ) : (
              <Input id="po-bank" value={bankName} onChange={(e) => setBankName(e.target.value)} maxLength={80} />
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="po-num">{t(banks ? 'accountNumber' : format.numberLabel)}</Label>
            <Input id="po-num" value={number} onChange={(e) => setNumber(e.target.value)} maxLength={42} inputMode={country === 'NG' || country === 'GH' ? 'numeric' : 'text'} autoComplete="off" />
          </div>

          {!banks &&
            format.extra.map((f) => (
              <div key={f.key} className="space-y-1.5">
                <Label htmlFor={`po-${f.key}`}>
                  {t(f.key)}
                  {!f.required && <span className="ml-1 font-normal text-muted-foreground">({t('optional')})</span>}
                </Label>
                <Input id={`po-${f.key}`} value={extra[f.key] ?? ''} onChange={(e) => setExtra((x) => ({ ...x, [f.key]: e.target.value }))} maxLength={20} autoComplete="off" />
              </div>
            ))}

          {verify ? (
            <div aria-live="polite" className="min-h-6 text-sm">
              {lookup.state === 'checking' && <span className="flex items-center gap-1.5 text-muted-foreground"><Loader2 className="size-4 animate-spin" /> {t('checking')}</span>}
              {lookup.state === 'found' && <span className="flex items-center gap-1.5 font-medium"><BadgeCheck className="size-4 shrink-0 text-primary" /> {lookup.name}</span>}
              {lookup.state === 'error' && <span className="text-destructive">{t(`errors.${lookup.error}`)}</span>}
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="po-name">{t('accountName')}</Label>
              <Input id="po-name" value={accountName} onChange={(e) => setAccountName(e.target.value)} maxLength={80} autoComplete="off" />
              <p className="text-xs text-muted-foreground">{t('notVerified')}</p>
            </div>
          )}
          {invalid && <p className="text-sm text-destructive">{t(`errors.${invalid}`)}</p>}
        </>
      )}

      <div className="flex justify-end pt-1">
        <Button type="submit" disabled={busy || !ready}>
          {busy && <Loader2 className="size-4 animate-spin" />} {t('save')}
        </Button>
      </div>
    </form>
  )
}
