// Connects the model to the workspace through the SAME tools external AI clients get (src/lib/mcp): an in-process MCP
// client talking to createWacrmMcpServer over a linked in-memory pair, authenticated as the person's managed key. No HTTP
// hop, and every scope check, plan gate and rate limit is the existing one.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'

import { createWacrmMcpServer } from '@/lib/mcp/server'
import type { ToolCall, ToolOutcome, ToolRuntime, ToolSpec } from '@/lib/ai/tools/types'
import { classifyTool, describeCall } from './risk'
import { verifyCall, type Reader, type Verification } from './verify'
import { ALL_DOMAINS, CORE_TOOLS, domainOf, linkFor, type ToolDomain } from './tool-groups'

export interface Connection {
  tools: Tool[]
  call: (name: string, args: Record<string, unknown>) => Promise<{ text: string; isError: boolean; json: unknown }>
  close: () => Promise<void>
}

export async function connectWorkspaceTools(key: string, scopes: string[], opts: { hasWhatsAppConnection: boolean }): Promise<Connection> {
  const server = createWacrmMcpServer(`Bearer ${key}`, scopes, opts)
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  const client = new Client({ name: 'oga-assistant', version: '1.0.0' })
  await client.connect(clientSide)
  const { tools } = await client.listTools()
  return {
    tools,
    async call(name, args) {
      const res = await client.callTool({ name, arguments: args })
      const content = Array.isArray(res.content) ? res.content : []
      const text = content.map((c) => (c && typeof c === 'object' && 'text' in c ? String((c as { text: unknown }).text) : '')).join('\n')
      let json: unknown = null
      try { json = JSON.parse(text) } catch { /* plain text result */ }
      return { text, isError: res.isError === true, json }
    },
    close: async () => { await client.close().catch(() => {}); await server.close().catch(() => {}) },
  }
}

const toSpec = (t: Tool): ToolSpec => ({
  name: t.name,
  description: (t.description ?? t.name).slice(0, 700),
  inputSchema: (t.inputSchema as Record<string, unknown>) ?? { type: 'object', properties: {} },
})

export type AssistantEvent =
  | { type: 'tool_start'; name: string; label: string }
  | { type: 'tool_result'; name: string; label: string; ok: boolean; summary: string; link: string | null; verified: boolean | null }
  | { type: 'approval'; id: string; tool: string; summary: string }

export interface RuntimeHooks {
  emit: (e: AssistantEvent) => void
  /** Save the call for the person's Approve/Cancel; returns the approval id. */
  requestApproval: (tool: string, args: Record<string, unknown>, summary: string) => Promise<string>
  /** Audit trail for every call that changed or tried to change something. */
  audit: (tool: string, args: Record<string, unknown>, ok: boolean, error: string | null) => Promise<void>
}

const FIND_TOOLS = 'find_tools'

/** Read-back through the same connection, so the check sees exactly what the person's role sees. */
export const readerFor = (conn: Connection): Reader => async (tool, args) => {
  const r = await conn.call(tool, args)
  return { isError: r.isError, json: r.json }
}

/** What the model is told about the check (it must report this, not assume). */
export const verificationNote = (v: Verification | null): string =>
  !v ? '' : v.ok ? `\nVerified by reading it back: ${v.note}.` : `\nVERIFICATION FAILED: ${v.note}. The change did not take effect as asked. Tell the person plainly and try to fix it; do not say it worked.`

/** The tool runtime for one turn: core tools + the domains the message points at, plus find_tools to load more. */
export function createRuntime(conn: Connection, domains: Set<ToolDomain>, hooks: RuntimeHooks): ToolRuntime {
  const byName = new Map(conn.tools.map((t) => [t.name, t]))
  const specs: ToolSpec[] = []
  const loaded = new Set<string>()
  const load = (t: Tool) => { if (!loaded.has(t.name)) { loaded.add(t.name); specs.push(toSpec(t)) } }
  for (const t of conn.tools) if (CORE_TOOLS.has(t.name) || (domainOf(t.name) && domains.has(domainOf(t.name)!))) load(t)

  specs.push({
    name: FIND_TOOLS,
    description: `Load more tools when you need something that is not in your list. Domains: ${ALL_DOMAINS.join(', ')}. Returns the tool names now available.`,
    inputSchema: { type: 'object', properties: { domain: { type: 'string', enum: ALL_DOMAINS } }, required: ['domain'] },
  })

  const execute = async (call: ToolCall): Promise<ToolOutcome> => {
    if (call.name === FIND_TOOLS) {
      const d = String(call.arguments.domain ?? '') as ToolDomain
      const added = conn.tools.filter((t) => domainOf(t.name) === d)
      added.forEach(load)
      return { content: added.length ? `Now available: ${added.map((t) => t.name).join(', ')}` : `No tools for "${d}" (this person's role may not allow it).`, internal: true }
    }
    const tool = byName.get(call.name)
    if (!tool) return { content: `There is no tool called ${call.name}.`, isError: true }
    const label = describeCall(call.name, call.arguments)

    if (classifyTool(call.name, call.arguments) === 'confirm') {
      const id = await hooks.requestApproval(call.name, call.arguments, label)
      hooks.emit({ type: 'approval', id, tool: call.name, summary: label })
      return {
        content: `Not done yet: "${label}" is waiting for the person to press Approve. Tell them plainly what will happen when they approve, and do NOT say it has been done.`,
        pendingApproval: true,
      }
    }

    hooks.emit({ type: 'tool_start', name: call.name, label })
    const isRead = /^(list|get|search|whoami|validate|check|filter|export)/.test(call.name)
    try {
      const r = await conn.call(call.name, call.arguments)
      // After a change, read it back: "done" is what the workspace confirms.
      const v = !isRead && !r.isError ? await verifyCall(call.name, call.arguments, r.json, readerFor(conn)) : null
      if (!isRead) await hooks.audit(call.name, call.arguments, !r.isError, r.isError ? r.text.slice(0, 300) : null)
      hooks.emit({ type: 'tool_result', name: call.name, label, ok: !r.isError && v?.ok !== false, summary: r.isError ? r.text.slice(0, 300) : v && !v.ok ? v.note : '', link: r.isError ? null : linkFor(call.name, r.json), verified: v ? v.ok : null })
      return { content: r.text + verificationNote(v), isError: r.isError }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'failed'
      if (!isRead) await hooks.audit(call.name, call.arguments, false, msg.slice(0, 300))
      hooks.emit({ type: 'tool_result', name: call.name, label, ok: false, summary: msg.slice(0, 300), link: null, verified: null })
      return { content: `The tool failed: ${msg}`, isError: true }
    }
  }

  return { specs, execute, maxRounds: 6 }
}

/** Run an approved call. Destructive tools also take their own `confirm` flag; the person's Approve is that confirmation. */
export async function runApproved(conn: Connection, tool: string, args: Record<string, unknown>) {
  const spec = conn.tools.find((t) => t.name === tool)
  if (!spec) throw new Error(`The tool ${tool} is not available for this person any more.`)
  const props = (spec.inputSchema as { properties?: Record<string, unknown> }).properties ?? {}
  const withConfirm = 'confirm' in props ? { ...args, confirm: true } : args
  const r = await conn.call(tool, withConfirm)
  const verification = r.isError ? null : await verifyCall(tool, args, r.json, readerFor(conn))
  return { ...r, link: r.isError ? null : linkFor(tool, r.json), verification }
}
