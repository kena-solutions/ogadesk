'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { cn } from '@/lib/utils';

// A tab's buttons live on the same row as the tabs. The row offers a slot; whatever renders inside the tab puts its
// buttons in <TabActions> and they appear there, for as long as it is mounted.

const TabActionsContext = createContext<{ slot: HTMLElement | null; setSlot: (el: HTMLElement | null) => void }>({
  slot: null,
  setSlot: () => {},
});

export function TabActionsProvider({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return <TabActionsContext.Provider value={{ slot, setSlot }}>{children}</TabActionsContext.Provider>;
}

/** The tabs on the left, the current tab's buttons on the right; wraps when there is no room. */
export function TabRow({ children, className }: { children: ReactNode; className?: string }) {
  const { setSlot } = useContext(TabActionsContext);
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-x-3 gap-y-2', className)}>
      <div className="max-w-full overflow-x-auto">{children}</div>
      <div ref={setSlot} className="ml-auto flex flex-wrap items-center justify-end gap-2 empty:hidden" />
    </div>
  );
}

export function TabActions({ children }: { children: ReactNode }) {
  const { slot } = useContext(TabActionsContext);
  return slot ? createPortal(children, slot) : null;
}
