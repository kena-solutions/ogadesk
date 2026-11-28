"use client"

import * as React from "react"
import { ChevronDown } from "lucide-react"

import { Input } from "@/components/ui/input"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { suggestTlds } from "@/lib/url/tld-suggest"
import { joinUrl, splitUrl, type UrlScheme } from "@/lib/url/url-parts"
import { cn } from "@/lib/utils"

interface UrlInputProps {
  /** The full URL ("https://example.com/x") or ''. */
  value: string
  /** Called with the full URL, or '' when the box is empty. */
  onChange: (value: string) => void
  id?: string
  placeholder?: string
  disabled?: boolean
  autoFocus?: boolean
  required?: boolean
  className?: string
  inputClassName?: string
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>
  "aria-label"?: string
}

/**
 * https/http dropdown (https by default) + the rest of the address, with
 * domain-ending suggestions while the host is typed. Existing values that
 * have no scheme, another scheme or a {{template}} are shown and saved as-is.
 */
export function UrlInput({ value, onChange, id, placeholder = "example.com", disabled, autoFocus, required, className, inputClassName, onKeyDown, ...aria }: UrlInputProps) {
  const parsed = splitUrl(value)
  // The stored value wins; the local choice only matters while the box is empty.
  const [picked, setPicked] = React.useState<UrlScheme>("https")
  const scheme = parsed.scheme ?? picked
  const setScheme = setPicked
  const [focused, setFocused] = React.useState(false)
  const [active, setActive] = React.useState(0)
  // Enter only picks a suggestion after the arrow keys moved onto one; otherwise it submits as usual.
  const [navigated, setNavigated] = React.useState(false)

  const suggestions = focused && !disabled ? suggestTlds(parsed.rest) : []
  const open = suggestions.length > 0

  function emit(text: string, nextScheme = scheme) {
    const typed = splitUrl(text.trim())
    if (typed.scheme) setScheme(typed.scheme)
    onChange(joinUrl(nextScheme, text))
  }

  function accept(s: string) {
    emit(s)
    setActive(0)
  }

  return (
    <div className={cn("relative flex w-full items-stretch", className)}>
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={disabled}
          aria-label="Protocol"
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-l-lg border border-r-0 border-input bg-muted px-2.5 text-sm text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"
        >
          {scheme}://
          <ChevronDown className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {(["https", "http"] as const).map((s) => (
            <DropdownMenuItem key={s} onClick={() => { setScheme(s); if (parsed.rest) emit(parsed.rest, s) }}>
              {s}://
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Input
        id={id}
        type="text"
        inputMode="url"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        autoFocus={autoFocus}
        required={required}
        disabled={disabled}
        value={parsed.rest}
        placeholder={placeholder.replace(/^https?:\/\//i, "")}
        className={cn("rounded-l-none", inputClassName)}
        onChange={(e) => { setActive(0); setNavigated(false); emit(e.target.value) }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          if (open) {
            if (e.key === "ArrowDown") { e.preventDefault(); setNavigated(true); setActive((a) => (a + 1) % suggestions.length); return }
            if (e.key === "ArrowUp") { e.preventDefault(); setNavigated(true); setActive((a) => (a - 1 + suggestions.length) % suggestions.length); return }
            if (e.key === "Tab" || (e.key === "Enter" && navigated)) { e.preventDefault(); accept(suggestions[Math.min(active, suggestions.length - 1)]); setNavigated(false); return }
            if (e.key === "Escape") { e.stopPropagation(); setFocused(false); return }
          }
          onKeyDown?.(e)
        }}
        {...aria}
      />
      {open ? (
        <ul role="listbox" className="absolute top-full right-0 left-0 z-50 mt-1 max-h-48 overflow-auto rounded-lg border border-border bg-popover p-1 text-sm shadow-md">
          {suggestions.map((s, i) => (
            <li
              key={s}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => { e.preventDefault(); accept(s) }}
              onMouseEnter={() => setActive(i)}
              className={cn("cursor-pointer rounded-md px-2 py-1.5 text-popover-foreground", i === active && "bg-muted")}
            >
              {s}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
