'use client';

import { useState } from 'react';

import { CountrySelect } from '@/components/country-select';
import { checkFormPhone } from '@/lib/forms/countries';

// Country picker + number box shared by the lead form and the live chat. The
// picker is a fixed-width button and the input flexes; no `w-full` on either, so
// the row never overflows (a w-full select used to push the number off-screen).
const base =
  'rounded-lg border border-[color:var(--og-border)] bg-[var(--og-input)] px-3 py-2.5 text-sm text-[color:var(--og-fg)] placeholder:text-[color:var(--og-muted)] focus:border-[color:var(--og-muted)] focus:outline-none focus:ring-2 focus:ring-[color:var(--og-ring)]';

export function PhoneInput({
  id,
  value,
  onChange,
  country,
  onCountry,
  placeholder,
  invalid,
  describedBy,
  onBlur,
  searchPlaceholder,
  hints,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  country: string;
  onCountry: (iso: string) => void;
  placeholder?: string;
  invalid?: boolean;
  describedBy?: string;
  onBlur?: () => void;
  searchPlaceholder?: string;
  /** Live wording under the box; leave out to show none. */
  hints?: { keepTyping: string; tooShort: string; invalid: string };
}) {
  const [focused, setFocused] = useState(false);
  const check = checkFormPhone(value, country);
  // Real-time: a wrong-looking number is flagged at once; a short one only reads as an error after the visitor leaves the box.
  const hint = !hints || invalid ? null : check.status === 'incomplete' ? (focused ? hints.keepTyping : hints.tooShort) : check.status === 'invalid' ? hints.invalid : null;
  const bad = hint !== null && !(check.status === 'incomplete' && focused);
  return (
    <div className="w-full">
    <div className="flex w-full gap-2">
      <CountrySelect variant="public" value={country} onChange={onCountry} placeholder={searchPlaceholder} />
      <input
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          onBlur?.();
        }}
        maxLength={32}
        aria-invalid={invalid || bad || undefined}
        aria-describedby={describedBy}
        className={`${base} h-10 min-w-0 flex-1`}
      />
    </div>
    {hint ? (
      <p role="status" className={`mt-1 text-xs ${bad ? 'text-red-500' : 'text-[color:var(--og-muted)]'}`}>
        {hint}
      </p>
    ) : null}
    </div>
  );
}
