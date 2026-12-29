'use client';

import { useEffect, useState } from 'react';

import type { Brand } from '@/lib/brand/types';

// The workspace's brand, fetched once and shared by everything that wants it (the editor, the Brand Library page).

let cache: Brand | null | undefined;
let inflight: Promise<Brand | null> | null = null;
const listeners = new Set<(b: Brand | null) => void>();

function load(): Promise<Brand | null> {
  inflight ??= fetch('/api/brand', { cache: 'no-store' })
    .then((r) => (r.ok ? (r.json() as Promise<{ brand: Brand | null }>) : null))
    .then((d) => d?.brand ?? null)
    .catch(() => null)
    .finally(() => void (inflight = null));
  return inflight;
}

/** Tells every user of the brand that it changed (after the Brand Library page saves). */
export function setBrand(next: Brand | null) {
  cache = next;
  listeners.forEach((l) => l(next));
}

/** The brand, `undefined` while loading, `null` when the workspace has none. */
export function useBrand(): Brand | null | undefined {
  const [brand, setLocal] = useState<Brand | null | undefined>(cache);
  useEffect(() => {
    listeners.add(setLocal);
    if (cache === undefined) void load().then((b) => (cache = b, setLocal(b)));
    else setLocal(cache);
    // The Brand Library opens in another tab: pick its changes up when you come back.
    const refresh = () => void load().then((b) => JSON.stringify(b) !== JSON.stringify(cache) && setBrand(b));
    window.addEventListener('focus', refresh);
    return () => {
      listeners.delete(setLocal);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  return brand;
}
