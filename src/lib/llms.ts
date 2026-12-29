// The text of /llms.txt and /llms-full.txt (https://llmstxt.org): a map of the public documentation for AI tools.
// Built from the same sources as the pages themselves (API spec, help centre, marketing pages), so it cannot drift.
// Public content only. English.

import { buildOpenApiSpec } from '@/lib/api/v1/openapi'
import { BRAND_NAME } from '@/lib/brand'
import { getHelp } from '@/lib/help'
import { CASE_STUDIES, caseStudyPath } from '@/lib/marketing/case-studies'
import { MARKETING_PAGES } from '@/lib/marketing/pages'
import { pagePath } from '@/lib/marketing/route'

const SUMMARY = `${BRAND_NAME} is a WhatsApp CRM for businesses: shared inbox, contacts, pipelines, forms, automations, chatbot flows, AI agents, and WhatsApp, SMS and email messaging, with a REST API and an MCP server.`

const METHODS = ['get', 'post', 'put', 'patch', 'delete']

interface Operation {
  tags?: string[]
  summary?: string
  description?: string
  parameters?: { name?: string; in?: string; required?: boolean; description?: string }[]
  requestBody?: { content?: Record<string, { example?: unknown; examples?: Record<string, { summary?: string; value?: unknown }> }> }
}

const line = (title: string, url: string, note?: string) => `- [${title}](${url})${note ? `: ${note.replace(/\s+/g, ' ').trim()}` : ''}`

export function llmsIndex(baseUrl: string): string {
  const help = getHelp('en').flatMap((c) => c.articles.map((a) => line(a.title, `${baseUrl}/help/${c.id}/${a.slug}`, a.summary)))
  return [
    `# ${BRAND_NAME}`,
    '',
    `> ${SUMMARY}`,
    '',
    `The full text of the API guides, every endpoint and every help article is in one file: ${baseUrl}/llms-full.txt`,
    '',
    '## API and MCP',
    '',
    line('API reference', `${baseUrl}/docs`, 'guides and every endpoint'),
    line('OpenAPI 3.1 document', `${baseUrl}/api/v1/openapi.json`, 'machine-readable description of the REST API'),
    line('MCP server', `${baseUrl}/api/mcp`, 'connect Claude, ChatGPT or Cursor with an API key; see "Connect with MCP" in the API reference'),
    '',
    '## Help centre',
    '',
    ...help,
    '',
    '## Product',
    '',
    line('Home', baseUrl),
    ...MARKETING_PAGES.filter((p) => !p.lang || p.lang === 'en').map((p) => line(p.name, `${baseUrl}${pagePath(p)}`, p.metaDescription)),
    ...CASE_STUDIES.map((c) => line(c.h1, `${baseUrl}${caseStudyPath(c)}`)),
    '',
    '## Optional',
    '',
    line('Changelog', `${baseUrl}/changelog`),
    line('Blog', `${baseUrl}/blog`),
    line('Message templates gallery', `${baseUrl}/templates`),
    line('Form templates', `${baseUrl}/form-templates`),
    line('Partner program', `${baseUrl}/partners`),
    line('Terms', `${baseUrl}/terms`),
    line('Privacy', `${baseUrl}/privacy`),
    line('Anti-spam policy', `${baseUrl}/anti-spam`),
    line('Data deletion', `${baseUrl}/data-deletion`),
    '',
  ].join('\n')
}

/** Puts an article's or a guide's headings under the section they are printed in. */
const demote = (markdown: string, levels: number) => {
  let code = false
  return markdown
    .split('\n')
    .map((l) => {
      if (l.startsWith('```')) code = !code
      return !code && /^#{1,5} /.test(l) ? `${'#'.repeat(levels)}${l}` : l
    })
    .join('\n')
}

/** The help centre's own HTML (headings, paragraphs, lists, bold, links) as Markdown. */
export function htmlToMarkdown(html: string): string {
  return html
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g, '[$2]($1)')
    .replace(/<h([1-6])\b[^>]*>/g, (_, n: string) => `\n${'#'.repeat(Number(n))} `)
    .replace(/<\/?(strong|b)>/g, '**')
    .replace(/<\/?(em|i)>/g, '*')
    .replace(/<\/?code>/g, '`')
    .replace(/<li\b[^>]*>/g, '- ')
    .replace(/<\/(p|h[1-6]|ul|ol)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function endpoints(baseUrl: string, paths: Record<string, Record<string, Operation>>): string[] {
  const byTag = new Map<string, string[]>()
  for (const [path, item] of Object.entries(paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (!METHODS.includes(method)) continue
      const body = op.requestBody?.content?.['application/json']
      const examples = body?.examples ? Object.values(body.examples) : body?.example !== undefined ? [{ value: body.example, summary: undefined }] : []
      const params = (op.parameters ?? []).filter((p) => p.name)
      const block = [
        `### ${method.toUpperCase()} ${path}`,
        '',
        op.summary ?? '',
        ...(op.description ? ['', demote(op.description, 3)] : []),
        ...(params.length ? ['', 'Parameters:', ...params.map((p) => `- \`${p.name}\` (${p.in}${p.required ? ', required' : ''})${p.description ? `: ${p.description}` : ''}`)] : []),
        ...examples.flatMap((e) => ['', `Request body${e.summary ? ` (${e.summary})` : ''}:`, '```json', JSON.stringify(e.value), '```']),
        '',
      ]
      const tag = op.tags?.[0] ?? 'Other'
      byTag.set(tag, [...(byTag.get(tag) ?? []), ...block])
    }
  }
  return [`Base URL: ${baseUrl}/api/v1`, '', ...[...byTag].flatMap(([tag, blocks]) => [`## ${tag}`, '', ...blocks])]
}

export function llmsFull(baseUrl: string): string {
  const spec = buildOpenApiSpec(baseUrl) as unknown as { info: { description: string }; paths: Record<string, Record<string, Operation>> }
  const help = getHelp('en').flatMap((c) =>
    c.articles.flatMap((a) => [`## ${a.title}`, '', `${baseUrl}/help/${c.id}/${a.slug}`, '', demote(htmlToMarkdown(a.html), 1), '']),
  )
  return [
    `# ${BRAND_NAME}: full documentation`,
    '',
    `> ${SUMMARY}`,
    '',
    spec.info.description,
    '# API endpoints',
    '',
    ...endpoints(baseUrl, spec.paths),
    '# Help centre',
    '',
    ...help,
  ].join('\n')
}
