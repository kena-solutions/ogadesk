import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"

import { cn } from "@/lib/utils"

/** "022" -> "22", "-007" -> "-7"; "0", "0.5" and "10" are left alone. */
export function stripLeadingZeros(v: string): string {
  return v.replace(/^(-?)0+(?=\d)/, "$1")
}

function Input({ className, type, onChange, ...props }: React.ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      // A number box whose state is a number keeps showing "022" after "0" then "22" (React sees 22 == 22).
      // Fix the text here once so every number field in the app behaves.
      onChange={
        type === "number"
          ? (e: React.ChangeEvent<HTMLInputElement>) => {
              const fixed = stripLeadingZeros(e.currentTarget.value)
              if (fixed !== e.currentTarget.value) e.currentTarget.value = fixed
              onChange?.(e)
            }
          : onChange
      }
      data-slot="input"
      className={cn(
        "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
    />
  )
}

export { Input }
