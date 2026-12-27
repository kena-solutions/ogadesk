// Free checks on an address before a campaign is sent: how it is written, and whether its domain can
// receive mail. They cannot tell whether one particular mailbox exists.

export type AddressProblem = 'format' | 'typo' | 'no_mail' | 'disposable'

const FORMAT = /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/

/** Misspellings of the big providers. Only ones that are never a real mail provider. */
const TYPOS: Record<string, string> = {
  'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gnail.com': 'gmail.com',
  'gmaill.com': 'gmail.com', 'gmail.co': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.cm': 'gmail.com', 'gmail.om': 'gmail.com',
  'yaho.com': 'yahoo.com', 'yahooo.com': 'yahoo.com', 'yhoo.com': 'yahoo.com', 'yahoo.con': 'yahoo.com',
  'hotmial.com': 'hotmail.com', 'hotmal.com': 'hotmail.com', 'hotmai.com': 'hotmail.com', 'hotmail.con': 'hotmail.com',
  'outlok.com': 'outlook.com', 'outloo.com': 'outlook.com', 'outlook.con': 'outlook.com',
  'iclod.com': 'icloud.com', 'icloud.con': 'icloud.com',
}

/** Throwaway services. proton.me and email.com are deliberately not here: contacts really use them. */
const DISPOSABLE = [
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org', 'guerrillamail.biz', 'guerrillamail.de',
  'guerrillamail.info', 'guerrillamailblock.com', 'sharklasers.com', 'grr.la', 'temp-mail.org', 'temp-mail.io',
  'temp-mail.net', 'temp-mail.ru', 'temp-mail.it', '10minutemail.com', 'yopmail.com', 'dispostable.com',
  'tempmail.com', 'tempmail.net', 'tempmail.dev', 'tempmailo.com', 'pokemail.net', 'getairmail.com',
  'maildrop.cc', 'mailexpire.com', 'mintemail.com', 'mytemp.email', 'notsharingmy.info', 'oneminutemail.com',
  'tempcare.com', 'teleworm.us', 'dayrep.com', 'fleckens.hu', 'gustr.com', 'rhyta.com',
  'superrito.com', 'trbvm.com', 'uogm.org', 'mailforspam.com', 'mailnesia.com', 'mail-temp.com',
  'tempmailaddress.com', 'mytrashmail.com', 'tempemail.co', 'tempmailer.net', 'disposablemail.com', 'disposablemail.org',
  'inboxalias.com', 'tempinbox.com', 'spamgourmet.com', 'jetable.org', 'pwned.com', 'anonemail.biz',
  'crazymailing.com', 'getnada.com', 'disposable.com', 'mail.tm', 'mail.gw', 'secmail.org',
  '10mail.org', '20mail.it', 'email-temp.com', 'moakt.com', 'dropmail.me', 'emlpro.com',
  'emlfire.com', 'emltmp.com', 'mktml.com', 'quickmail.it', 'get-mail.org', 'protempmail.com',
  'mailbox.li', 'generator.email', 'throwawaymail.com', 'trashmail.com', 'fakeinbox.com', 'mohmal.com',
  'emailondeck.com',
]

/** Shorter names, such as mail.tm, are one letter away from too many real domains to match loosely. */
const MIN_FUZZY_LENGTH = 8

/** True when one added, removed or changed character turns `a` into `b` (or they are the same). */
function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  const restA = a.length >= b.length ? i + 1 : i
  const restB = b.length >= a.length ? i + 1 : i
  return a.slice(restA) === b.slice(restB)
}

/** A listed service, a subdomain of one, or a near miss such as yopmail.con. */
const isDisposableDomain = (domain: string): boolean =>
  DISPOSABLE.some((d) => domain === d || domain.endsWith(`.${d}`) || (d.length >= MIN_FUZZY_LENGTH && withinOneEdit(domain, d)))

/** Too common to be worth a lookup. */
const KNOWN_GOOD = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'live.com', 'icloud.com', 'aol.com', 'proton.me', 'protonmail.com'])

/** Shared inboxes. They are real, but more likely to report a campaign as spam, so they are only pointed out. */
const ROLES = new Set(['abuse', 'admin', 'billing', 'contact', 'help', 'hostmaster', 'info', 'no-reply', 'noreply', 'postmaster', 'sales', 'support', 'webmaster'])

const MAX_LOOKUPS = 500
const PARALLEL = 10

export const isRoleAddress = (email: string): boolean => ROLES.has(email.trim().toLowerCase().split('@')[0]!)

/** What can be told without asking anyone. */
export function writtenProblem(email: string): Exclude<AddressProblem, 'no_mail'> | null {
  const address = email.trim().toLowerCase()
  const [local, domain] = address.split('@')
  if (address.length > 254 || !FORMAT.test(address) || local!.length > 64 || local!.startsWith('.') || local!.endsWith('.') || local!.includes('..')) return 'format'
  if (TYPOS[domain!]) return 'typo'
  return !KNOWN_GOOD.has(domain!) && isDisposableDomain(domain!) ? 'disposable' : null
}

export const suggestedDomain = (email: string): string | null => TYPOS[email.trim().toLowerCase().split('@')[1] ?? ''] ?? null

type Answer = { Status?: number; Answer?: { type: number; data: string }[] }

async function ask(domain: string, type: 'MX' | 'A' | 'AAAA', fetchImpl: typeof fetch): Promise<Answer> {
  const res = await fetchImpl(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=${type}`, {
    headers: { Accept: 'application/dns-json' },
    signal: AbortSignal.timeout(3_000),
  })
  if (!res.ok) throw new Error(`DNS lookup failed: ${res.status}`)
  return (await res.json()) as Answer
}

/** False only when DNS clearly says mail cannot be delivered; a lookup that fails counts as "can". */
export async function domainTakesMail(domain: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const mx = await ask(domain, 'MX', fetchImpl)
    if (mx.Status === 3) return false // no such domain
    if (mx.Status !== 0) return true
    const records = (mx.Answer ?? []).filter((a) => a.type === 15)
    // "0 ." is how a domain says it accepts no mail.
    if (records.length) return records.some((a) => !/^\d+\s+\.$/.test(a.data.trim()))
    // Without an MX record, mail goes to the domain's own address, if it has one.
    for (const [type, code] of [['A', 1], ['AAAA', 28]] as const) {
      const res = await ask(domain, type, fetchImpl)
      if (res.Status !== 0 || (res.Answer ?? []).some((a) => a.type === code)) return true
    }
    return false
  } catch {
    return true
  }
}

/** The addresses with a problem (keyed as given); the rest are left out. */
export async function checkAddresses(emails: string[], fetchImpl: typeof fetch = fetch): Promise<Map<string, AddressProblem>> {
  const problems = new Map<string, AddressProblem>()
  const byDomain = new Map<string, string[]>()
  for (const email of new Set(emails)) {
    const problem = writtenProblem(email)
    if (problem) {
      problems.set(email, problem)
      continue
    }
    const domain = email.trim().toLowerCase().split('@')[1]!
    if (KNOWN_GOOD.has(domain)) continue
    const list = byDomain.get(domain)
    if (list) list.push(email)
    else byDomain.set(domain, [email])
  }
  // The domains with the most people first, in case there are more than one request may look up.
  const queue = [...byDomain].sort((a, b) => b[1].length - a[1].length).slice(0, MAX_LOOKUPS)
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [domain, list] = next
      if (!(await domainTakesMail(domain, fetchImpl))) for (const email of list) problems.set(email, 'no_mail')
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker))
  return problems
}
