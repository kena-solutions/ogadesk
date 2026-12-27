import { checkAddresses, isRoleAddress, suggestedDomain, type AddressProblem } from './address-check'

export interface AddressReport {
  total: number
  problems: Record<AddressProblem, number>
  /** Shared inboxes such as info@ among the rest. They are still sent to. */
  roles: number
  examples: { email: string; problem: AddressProblem; suggestion: string | null }[]
}

const MAX_EXAMPLES = 20

export async function audienceReport(emails: string[], fetchImpl: typeof fetch = fetch): Promise<AddressReport> {
  const found = await checkAddresses(emails, fetchImpl)
  const report: AddressReport = { total: emails.length, problems: { format: 0, typo: 0, no_mail: 0, disposable: 0 }, roles: 0, examples: [] }
  for (const email of emails) {
    const problem = found.get(email)
    if (!problem) {
      if (isRoleAddress(email)) report.roles += 1
      continue
    }
    report.problems[problem] += 1
    if (report.examples.length < MAX_EXAMPLES) report.examples.push({ email, problem, suggestion: suggestedDomain(email) })
  }
  return report
}
