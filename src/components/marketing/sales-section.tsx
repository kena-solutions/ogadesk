import { CreditCard, MessageCircle, Presentation } from 'lucide-react'

import { PLATFORM_FORMS } from '@/lib/platform-forms'

import { EagerForm } from './eager-form'
import styles from './sales-section.module.css'

/** A customer's message travelling to the team and the answer coming back. Decorative, so hidden from readers. */
function SalesIllustration() {
  return (
    <svg viewBox="0 0 420 260" aria-hidden className="h-auto w-full max-w-md text-primary">
      {/* the path between the two people */}
      <path d="M92 190 C 150 250, 270 250, 328 150" fill="none" stroke="currentColor" strokeOpacity="0.5" strokeWidth="2" strokeLinecap="round" className={styles.flow} />

      {/* customer */}
      <circle cx="62" cy="180" r="30" fill="currentColor" fillOpacity="0.2" className={styles.pulse} />
      <circle cx="62" cy="180" r="30" className="fill-card stroke-border" strokeWidth="1.5" />
      <circle cx="62" cy="172" r="9" className="fill-muted-foreground" />
      <path d="M45 196c3-11 31-11 34 0" fill="none" className="stroke-muted-foreground" strokeWidth="5" strokeLinecap="round" />

      {/* their message, being typed */}
      <g className={styles.float}>
        <path d="M46 62h112a18 18 0 0 1 18 18v26a18 18 0 0 1-18 18H70l-22 18v-19a18 18 0 0 1-20-17V80a18 18 0 0 1 18-18z" className="fill-card stroke-border" strokeWidth="1.5" />
        {[78, 102, 126].map((x, i) => (
          <circle key={x} cx={x} cy="93" r="6" fill="currentColor" className={styles.dot} style={{ animationDelay: `${i * 0.2}s` }} />
        ))}
      </g>

      {/* our team */}
      <circle cx="354" cy="128" r="34" fill="currentColor" />
      <circle cx="354" cy="120" r="10" className="fill-primary-foreground" />
      <path d="M335 147c3-13 35-13 38 0" fill="none" className="stroke-primary-foreground" strokeWidth="6" strokeLinecap="round" />
      <path d="M332 124v-4a22 22 0 0 1 44 0v4" fill="none" className="stroke-primary-foreground" strokeWidth="3.5" strokeLinecap="round" />

      {/* the reply */}
      <g className={styles.reply}>
        <path d="M208 20h126a16 16 0 0 1 16 16v30a16 16 0 0 1-9 14l3 16-22-14h-114a16 16 0 0 1-16-16V36a16 16 0 0 1 16-16z" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.5" />
        <rect x="212" y="36" width="88" height="7" rx="3.5" fill="currentColor" />
        <rect x="212" y="52" width="62" height="7" rx="3.5" fill="currentColor" fillOpacity="0.55" />
        <path d="M304 58l6 6 12-13" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </g>

      {/* results */}
      <g className={styles.floatLate}>
        <rect x="166" y="142" width="92" height="66" rx="14" className="fill-card stroke-border" strokeWidth="1.5" />
        {[
          [182, 20],
          [201, 30],
          [220, 26],
          [239, 40],
        ].map(([x, h], i) => (
          <rect key={x} x={x - 2} y={196 - h} width="10" height={h} rx="3" fill="currentColor" fillOpacity={0.45 + i * 0.18} className={styles.bar} style={{ animationDelay: `${i * 0.3}s` }} />
        ))}
      </g>
    </svg>
  )
}

/** "Talk to sales" on the landing page: what you get on the left, our own OgaDesk form on the right. */
export function SalesSection({ title, subtitle, points }: { title: string; subtitle: string; points: [string, string, string] }) {
  const icons = [Presentation, CreditCard, MessageCircle]
  return (
    <section id="sales" className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
      <div className="relative overflow-hidden rounded-3xl border bg-card/40 p-5 sm:p-10">
        <div aria-hidden className="pointer-events-none absolute -top-32 -left-24 size-96 rounded-full bg-primary/15 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -right-24 -bottom-32 size-96 rounded-full bg-primary/10 blur-3xl" />
        <div className="relative grid items-center gap-10 lg:grid-cols-2 lg:gap-14">
          <div className="text-center lg:text-start">
            <h2 className="text-3xl font-bold text-balance sm:text-4xl">{title}</h2>
            <p className="mt-3 text-muted-foreground text-pretty">{subtitle}</p>
            <ul className="mx-auto mt-6 inline-block space-y-3 text-start lg:mx-0 lg:block">
              {points.map((point, i) => {
                const Icon = icons[i]
                return (
                  <li key={point} className="flex items-center gap-3 text-sm">
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                      <Icon className="size-4" aria-hidden />
                    </span>
                    {point}
                  </li>
                )
              })}
            </ul>
            <div className="mt-8 flex justify-center lg:justify-start">
              <SalesIllustration />
            </div>
          </div>
          {/* The card takes the form's own background (it follows the visitor's light or dark setting). */}
          <div className="mx-auto w-full max-w-xl overflow-hidden rounded-2xl border bg-[light-dark(#ffffff,#111827)] p-2 shadow-2xl shadow-primary/10 [color-scheme:light_dark] sm:p-4">
            <EagerForm formId={PLATFORM_FORMS.sales} />
          </div>
        </div>
      </div>
    </section>
  )
}
