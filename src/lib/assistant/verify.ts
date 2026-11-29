// Read-back checks. After the assistant changes something, the app reads it back and compares, so "done" is something the
// workspace confirms rather than something the model says. A change with no check here is trusted as the tool reported it.
// The reader is injected (the MCP connection in production, a fake in tests).

export interface Verification { ok: boolean; note: string }
export type Reader = (tool: string, args: Record<string, unknown>) => Promise<{ isError: boolean; json: unknown }>

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {})
const data = (j: unknown): unknown => (j && typeof j === 'object' && 'data' in (j as Rec) ? (j as Rec).data : j)
const str = (v: unknown) => (typeof v === 'string' && v ? v : null)

/** The item a get_* returned: flows nest it under `flow`, automations under `automation`. */
function item(j: unknown): Rec {
  const d = rec(data(j))
  return rec(d.flow ?? d.automation ?? d)
}
const idOf = (j: unknown): string | null => str(item(j).id) ?? str(rec(data(j)).id)

/** Compare the fields the caller asked for against what is stored. */
function mismatches(stored: Rec, wanted: Rec): string[] {
  const out: string[] = []
  for (const [k, v] of Object.entries(wanted)) {
    if (v === undefined) continue
    if (stored[k] !== v) out.push(`${k} is ${JSON.stringify(stored[k] ?? null)}, expected ${JSON.stringify(v)}`)
  }
  return out
}

const pick = (args: Rec, keys: string[]): Rec => Object.fromEntries(keys.filter((k) => args[k] !== undefined).map((k) => [k, args[k]]))

interface Thing { get: string; param: 'form_id' | 'id'; label: string; fields: string[] }
const THINGS: Record<string, Thing> = {
  form: { get: 'get_form', param: 'form_id', label: 'form', fields: ['name', 'status'] },
  flow: { get: 'get_flow', param: 'id', label: 'flow', fields: ['name', 'status'] },
  automation: { get: 'get_automation', param: 'id', label: 'automation', fields: ['name', 'is_active'] },
  agent: { get: 'get_ai_agent', param: 'id', label: 'AI agent', fields: ['name', 'is_active', 'auto_reply_enabled'] },
}

const KIND: Record<string, [keyof typeof THINGS, 'create' | 'update' | 'delete']> = {
  create_form: ['form', 'create'], update_form: ['form', 'update'], archive_form: ['form', 'delete'],
  create_flow: ['flow', 'create'], update_flow: ['flow', 'update'], set_flow_status: ['flow', 'update'], delete_flow: ['flow', 'delete'],
  create_automation: ['automation', 'create'], update_automation: ['automation', 'update'], delete_automation: ['automation', 'delete'],
  create_ai_agent: ['agent', 'create'], update_ai_agent: ['agent', 'update'], delete_ai_agent: ['agent', 'delete'],
}

export const hasVerifier = (tool: string) => tool in KIND || ['create_invitation', 'update_member_role', 'remove_member'].includes(tool)

export async function verifyCall(tool: string, args: Rec, result: unknown, read: Reader): Promise<Verification | null> {
  try {
    const kind = KIND[tool]
    if (kind) {
      const t = THINGS[kind[0]]
      const id = kind[1] === 'create' ? idOf(result) : str(args[t.param])
      if (!id) return null
      const r = await read(t.get, { [t.param]: id })
      if (kind[1] === 'delete') return r.isError ? { ok: true, note: `the ${t.label} is gone` } : { ok: false, note: `the ${t.label} still exists` }
      if (r.isError) return { ok: false, note: `the ${t.label} could not be found after saving` }
      const wanted = pick(args, t.fields)
      const bad = mismatches(item(r.json), kind[1] === 'create' ? pick(args, ['name']) : wanted)
      return bad.length ? { ok: false, note: bad.join('; ') } : { ok: true, note: `${t.label} read back and matches` }
    }
    if (tool === 'create_invitation') {
      const id = idOf(result)
      if (!id) return null
      const r = await read('list_invitations', {})
      const rows = Array.isArray(data(r.json)) ? (data(r.json) as Rec[]) : []
      return rows.some((x) => x.id === id) ? { ok: true, note: 'the invitation is pending' } : { ok: false, note: 'the invitation was not found after creating it' }
    }
    if (tool === 'update_member_role' || tool === 'remove_member') {
      const userId = str(args.user_id)
      if (!userId) return null
      const r = await read('list_team_members', {})
      const rows = Array.isArray(data(r.json)) ? (data(r.json) as Rec[]) : []
      const member = rows.find((x) => x.user_id === userId)
      if (tool === 'remove_member') return member ? { ok: false, note: 'the person is still a member' } : { ok: true, note: 'the person is no longer a member' }
      return member && member.role === args.role ? { ok: true, note: `the role is now ${String(args.role)}` } : { ok: false, note: `the role is ${JSON.stringify(member?.role ?? null)}, expected ${JSON.stringify(args.role)}` }
    }
  } catch {
    return null // a check that cannot run must never turn a real success into a failure
  }
  return null
}
