'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

import { buttonVariants } from '@/components/ui/button';

// The back arrow of a detail screen lives in the top bar, before the section title. The bar offers a slot; the screen
// renders <HeaderBack> wherever it likes and the arrow appears there, for as long as the screen is mounted.

const HeaderBackContext = createContext<{ slot: HTMLElement | null; setSlot: (el: HTMLElement | null) => void }>({
  slot: null,
  setSlot: () => {},
});

export function HeaderBackProvider({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return <HeaderBackContext.Provider value={{ slot, setSlot }}>{children}</HeaderBackContext.Provider>;
}

/** Where the arrow lands, in the top bar. Takes no room while there is none. */
export function HeaderBackSlot() {
  const { setSlot } = useContext(HeaderBackContext);
  return <div ref={setSlot} className="contents" />;
}

type Props = { /** Read out by screen readers and shown on hover. */ label: string } & ({ href: string; onClick?: never } | { onClick: () => void; href?: never });

export function BackArrow({ label, href, onClick }: Props) {
  const className = buttonVariants({ variant: 'ghost', size: 'icon', className: 'text-muted-foreground shrink-0' });
  const icon = <ArrowLeft className="size-5 rtl:rotate-180" aria-hidden />;
  return href !== undefined ? (
    <Link href={href} aria-label={label} title={label} className={className}>
      {icon}
    </Link>
  ) : (
    <button type="button" onClick={onClick} aria-label={label} title={label} className={className}>
      {icon}
    </button>
  );
}

export function HeaderBack(props: Props) {
  const { slot } = useContext(HeaderBackContext);
  return slot ? createPortal(<BackArrow {...props} />, slot) : null;
}
