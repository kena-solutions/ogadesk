// The one look of every OgaDesk email (the welcome email's). No imports, so the admin API can keep a
// byte-identical copy (its drift test compares the two). Every send goes through `themed()`, so an email
// written as plain text or bare HTML still goes out in this design.

export interface EmailLayout {
  heading: string
  paragraphs: string[]
  /** Short lines shown as a list, e.g. the latest leads. */
  list?: string[]
  /** Titled tables of figures or links (performance reports). */
  sections?: { title: string; rows: { label: string; value?: string; note?: string; url?: string }[] }[]
  /** A link under the footer, e.g. to stop these emails. */
  unsubscribe?: { label: string; url: string }
  /** A big one-time code. */
  code?: string
  cta?: { label: string; url: string }
  footer: string
  brand?: string
  company?: string
  /** Absolute URL of the small logo shown beside the name. */
  logoUrl?: string
}

/** A 96px PNG (about 2 KB): mail apps do not draw SVG. Shown at 28px. */
export const LOGO_URL = 'https://ogadesk.com/brand/email-logo.png'

export const DEFAULT_FOOTER = "You're receiving this service email because you have an OgaDesk account."

const MARK = 'data-ogadesk-email'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Escaped text with its line breaks kept and web addresses made clickable. */
const rich = (s: string) =>
  esc(s)
    .replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" style="color:#11875D">${u}</a>`)
    .replace(/\n/g, '<br>')

export function layout(opts: EmailLayout): string {
  const green = '#11875D'
  const brand = opts.brand ?? 'OgaDesk'
  const company = opts.company ?? 'OgaDesk Ltd'
  const row = (html: string, style: string) => `<tr><td style="${style}">${html}</td></tr>`
  return [
    `<!doctype html><html><body ${MARK} style="margin:0;padding:24px;background:#f4f7f6;font-family:Inter,Arial,sans-serif;color:#172A25">`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">',
    '<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;padding:32px">',
    row(
      `<img src="${esc(opts.logoUrl ?? LOGO_URL)}" width="28" height="28" alt="" style="display:inline-block;vertical-align:middle;border:0;margin-right:8px"><span style="vertical-align:middle">${esc(brand)}</span>`,
      'font-size:20px;font-weight:700;color:#104D3C;padding-bottom:16px',
    ),
    row(esc(opts.heading), 'font-size:22px;font-weight:700;padding-bottom:12px'),
    ...opts.paragraphs.map((p) => row(rich(p), 'font-size:15px;line-height:1.6;padding-bottom:12px')),
    ...(opts.list?.length
      ? [row(opts.list.map((l) => `<div style="padding:8px 12px;margin-bottom:6px;background:#f1f7f4;border-radius:8px">${esc(l)}</div>`).join(''), 'font-size:14px;line-height:1.5;padding-bottom:8px')]
      : []),
    ...(opts.sections ?? []).map((s) =>
      row(
        `<div style="font-size:15px;font-weight:700;color:#104D3C;padding-bottom:4px">${esc(s.title)}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0">` +
          s.rows
            .map((r) => {
              const label = r.url ? `<a href="${esc(r.url)}" style="color:${green}">${esc(r.label)}</a>` : esc(r.label)
              const note = r.note ? ` <span style="font-weight:400;font-size:12px;color:#6b7a76">${esc(r.note)}</span>` : ''
              const value = r.value === undefined ? '' : `<td align="right" style="padding:6px 0;border-bottom:1px solid #eef3f1;font-weight:600;white-space:nowrap">${esc(r.value)}${note}</td>`
              return `<tr><td style="padding:6px 8px 6px 0;border-bottom:1px solid #eef3f1">${label}</td>${value}</tr>`
            })
            .join('') +
          '</table>',
        'font-size:14px;line-height:1.5;padding-bottom:16px',
      ),
    ),
    ...(opts.code
      ? [row(`<div style="display:inline-block;font:700 30px/1 'SFMono-Regular',Menlo,Consolas,monospace;letter-spacing:6px;color:#104D3C;background:#f1f7f4;border-radius:10px;padding:14px 20px">${esc(opts.code)}</div>`, 'padding:4px 0 16px')]
      : []),
    ...(opts.cta
      ? [row(`<a href="${esc(opts.cta.url)}" style="display:inline-block;background:${green};color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px">${esc(opts.cta.label)}</a>`, 'padding:8px 0 20px')]
      : []),
    row(`${esc(opts.footer)}<br>${esc(company)}${opts.unsubscribe ? `<br><a href="${esc(opts.unsubscribe.url)}" style="color:#6b7a76">${esc(opts.unsubscribe.label)}</a>` : ''}`, 'font-size:12px;line-height:1.5;color:#6b7a76;border-top:1px solid #e3ebe8;padding-top:16px'),
    '</table></td></tr></table></body></html>',
  ].join('\n')
}

/** The HTML to send: ours as it is; anything else is rebuilt from the subject and plain text. */
export function themed(subject: string, text: string, html?: string | null): string {
  if (html && html.includes(MARK)) return html
  const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  return layout({ heading: subject, paragraphs, footer: DEFAULT_FOOTER })
}
