import type { SupabaseClient } from '@supabase/supabase-js'

import { formPath } from './names'
import { DomainError } from './service'

// Which form sits at which path on a connected domain. Service-role client, account already authorised.

export interface FormAddress {
  formId: string
  domainId: string
  path: string
}

export async function listAddresses(db: SupabaseClient, accountId: string): Promise<FormAddress[]> {
  const { data, error } = await db.from('form_addresses').select('form_id, domain_id, path').eq('account_id', accountId)
  if (error) throw new Error(`Could not read the addresses: ${error.message}`)
  return ((data ?? []) as { form_id: string; domain_id: string; path: string }[]).map((r) => ({ formId: r.form_id, domainId: r.domain_id, path: r.path }))
}

/** Puts a form at a path on one of the workspace's live domains, moving it from wherever it was. */
export async function setFormAddress(db: SupabaseClient, accountId: string, formId: string, domainId: string, input: string): Promise<FormAddress> {
  const [{ data: form }, { data: domain }] = await Promise.all([
    db.from('forms').select('public_id, kind').eq('account_id', accountId).eq('id', formId).is('archived_at', null).maybeSingle(),
    db.from('account_domains').select('status').eq('account_id', accountId).eq('id', domainId).maybeSingle(),
  ])
  if (!form || !domain || (form as { kind: string }).kind !== 'lead') throw new DomainError('not_found', 404)
  if ((domain as { status: string }).status !== 'active') throw new DomainError('not_ready', 409)
  const path = formPath(input, (form as { public_id: string }).public_id)
  if (!path) throw new DomainError('invalid')
  const { error } = await db.from('form_addresses').upsert({ form_id: formId, account_id: accountId, domain_id: domainId, path }, { onConflict: 'form_id' })
  if (error?.code === '23505') throw new DomainError('path_taken', 409)
  if (error) throw new Error(`Could not save the address: ${error.message}`)
  return { formId, domainId, path }
}

export async function removeFormAddress(db: SupabaseClient, accountId: string, formId: string): Promise<void> {
  const { error } = await db.from('form_addresses').delete().eq('account_id', accountId).eq('form_id', formId)
  if (error) throw new Error(`Could not remove the address: ${error.message}`)
}

/** The public id of the form at a path on a domain, or null. */
export async function formAtPath(db: SupabaseClient, accountId: string, domainId: string, path: string): Promise<string | null> {
  const { data } = await db.from('form_addresses').select('form_id').eq('account_id', accountId).eq('domain_id', domainId).eq('path', path).maybeSingle()
  if (!data) return null
  const { data: form } = await db.from('forms').select('public_id').eq('account_id', accountId).eq('id', (data as { form_id: string }).form_id).maybeSingle()
  return (form as { public_id: string } | null)?.public_id ?? null
}

/** What a form's links are built from: the workspace's live domains, and where each form sits. */
export interface FormDomains {
  /** Domain id → https origin, live domains only. */
  origins: Map<string, string>
  forms: Map<string, FormAddress>
}

/** Empty when it cannot be read: links then stay on ogadesk.com. */
export async function formDomains(db: SupabaseClient, accountId: string): Promise<FormDomains> {
  try {
    const [{ data }, addresses] = await Promise.all([
      db.from('account_domains').select('id, hostname').eq('account_id', accountId).eq('status', 'active'),
      listAddresses(db, accountId),
    ])
    return {
      origins: new Map(((data ?? []) as { id: string; hostname: string }[]).map((d) => [d.id, `https://${d.hostname}`])),
      forms: new Map(addresses.map((a) => [a.formId, a])),
    }
  } catch {
    return { origins: new Map(), forms: new Map() }
  }
}
