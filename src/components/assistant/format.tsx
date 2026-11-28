import Link from 'next/link'
import { Fragment, type ReactNode } from 'react'

// A deliberately small, safe renderer for assistant replies: **bold**, `code`, bullet/numbered lists, line breaks and
// links that stay inside the app. No HTML is ever injected, so model output cannot add markup or scripts.

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\((?:\/[^)\s]*)\))/g

function inline(text: string, keyBase: string): ReactNode[] {
  return text.split(INLINE).filter(Boolean).map((chunk, i) => {
    const key = `${keyBase}-${i}`
    if (chunk.startsWith('**') && chunk.endsWith('**')) return <strong key={key}>{chunk.slice(2, -2)}</strong>
    if (chunk.startsWith('`') && chunk.endsWith('`')) return <code key={key} className="rounded bg-muted px-1 py-0.5 text-[0.85em]">{chunk.slice(1, -1)}</code>
    const link = /^\[([^\]]+)\]\((\/[^)\s]*)\)$/.exec(chunk)
    if (link) return <Link key={key} href={link[2]} className="font-medium text-primary underline underline-offset-2">{link[1]}</Link>
    return <Fragment key={key}>{chunk}</Fragment>
  })
}

export function ReplyText({ text }: { text: string }) {
  const lines = text.split('\n')
  const blocks: ReactNode[] = []
  let list: { ordered: boolean; items: string[] } | null = null
  const flush = () => {
    if (!list) return
    const Tag = list.ordered ? 'ol' : 'ul'
    blocks.push(
      <Tag key={`l${blocks.length}`} className={`my-1 space-y-0.5 pl-5 ${list.ordered ? 'list-decimal' : 'list-disc'}`}>
        {list.items.map((it, i) => <li key={i}>{inline(it, `li${blocks.length}-${i}`)}</li>)}
      </Tag>,
    )
    list = null
  }
  lines.forEach((raw, i) => {
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(raw)
    const num = /^\s*\d+[.)]\s+(.*)$/.exec(raw)
    if (bullet || num) {
      const ordered = Boolean(num)
      if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [] } }
      list.items.push((bullet ?? num)![1])
      return
    }
    flush()
    if (!raw.trim()) return
    blocks.push(<p key={`p${i}`} className="my-1">{inline(raw, `p${i}`)}</p>)
  })
  flush()
  return <>{blocks}</>
}
