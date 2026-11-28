import type { Metadata } from 'next'
import Link from 'next/link'
import { BlogShell } from '@/components/blog/blog-shell'
import { Breadcrumbs } from '@/components/blog/parts'
import { buttonVariants } from '@/components/ui/button'
import { BRAND_NAME } from '@/lib/brand'
import { FORM_TYPES } from '@/lib/marketing/form-types'
import { breadcrumbJsonLd, graph, jsonLd, SITE_URL } from '@/lib/seo'
import { cn } from '@/lib/utils'

const TITLE = 'WhatsApp form templates'
const DESCRIPTION = 'Ready-made forms for contact requests, sign-ups, quotes, feedback, waitlists and sales enquiries. Every answer becomes a contact in your WhatsApp inbox.'

export const metadata: Metadata = {
  title: { absolute: `${TITLE} | ${BRAND_NAME}` },
  description: DESCRIPTION,
  robots: { index: true, follow: true },
  alternates: { canonical: `${SITE_URL}/form-templates` },
  openGraph: { type: 'website', siteName: BRAND_NAME, title: TITLE, description: DESCRIPTION, url: `${SITE_URL}/form-templates` },
}

export default function FormTemplatesPage() {
  const ld = graph(breadcrumbJsonLd([{ name: 'Home', path: '/' }, { name: 'Form templates', path: '/form-templates' }]))
  return (
    <BlogShell>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(ld) }} />
      <Breadcrumbs items={[{ name: 'Home', href: '/' }, { name: 'Form templates' }]} />
      <header className="mx-auto max-w-3xl py-10 text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">{TITLE}</h1>
        <p className="mt-4 text-lg text-muted-foreground">{DESCRIPTION}</p>
        <p className="mt-3 text-sm text-muted-foreground">
          Pick a starting point, change the questions, and share it as a link, a QR code or an embed on your site. Each answer is saved as a contact with its source, and your team can reply on WhatsApp.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link href="/signup" className={cn(buttonVariants({ size: 'lg' }))}>Create your first form free</Link>
          <Link href="/solutions/whatsapp-contact-forms" className={cn(buttonVariants({ size: 'lg', variant: 'outline' }))}>How lead forms work</Link>
        </div>
      </header>

      <section className="mx-auto mb-12 max-w-5xl" aria-label="Form templates">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FORM_TYPES.map((f) => (
            <Link key={f.id} href={`/solutions/${f.solutionSlug}`} className="flex flex-col rounded-xl border bg-card p-5 transition-colors hover:border-primary">
              <h2 className="font-semibold">{f.name}</h2>
              <p className="mt-2 text-sm text-muted-foreground">{f.tagline}</p>
              <p className="mt-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">Asks for</p>
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {f.collects.map((c) => (
                  <li key={c} className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{c}</li>
                ))}
              </ul>
              <p className="mt-3 flex-1 text-sm">Good for: {f.bestFor}</p>
              <span className="mt-3 text-sm font-medium text-primary">See how it works</span>
            </Link>
          ))}
        </div>
      </section>

      <aside className="mx-auto max-w-3xl rounded-xl border bg-muted/30 p-5 text-sm text-muted-foreground">
        Every starter can be edited: add, remove and reorder questions, add custom fields, and set a thank-you message. Only message people who agreed to hear from you.
      </aside>
    </BlogShell>
  )
}
