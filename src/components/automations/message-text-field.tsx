"use client"

// The message of a "Send message" step: tags show as named chips, and Personalize adds them, as in the email editor.

import { useRef, useState } from "react"
import { useTranslations } from "next-intl"

import { ChipTextEditor, type ChipTextHandle } from "@/components/templates/chip-text-editor"
import { VariableDialog, VariablePicker } from "@/components/templates/variable-picker"
import { useFeatureGate } from "@/hooks/use-feature-gate"
import { tagLabel } from "@/lib/templates/variable-chips"

export function MessageTextField({ value, onChange, placeholder }: { value: string; onChange: (text: string) => void; placeholder?: string }) {
  const t = useTranslations("Automations.builder.config")
  const personalize = useFeatureGate()("action.automationPersonalize")
  const box = useRef<ChipTextHandle>(null)
  const [chip, setChip] = useState<{ pos: number; inner: string } | null>(null)

  const label = (inner: string) => {
    const [, ns, key] = inner.trim().match(/^(message|vars)\.(\w+)$/) ?? []
    if (ns === "vars") return t("chipAnswer", { name: key! })
    return ns === "message" ? t("chipMessage") : tagLabel(inner)
  }

  return (
    <div className="space-y-2">
      <ChipTextEditor
        handleRef={box}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        rows={4}
        label={label}
        onChipClick={personalize ? (pos, inner) => setChip({ pos, inner }) : undefined}
        className="bg-muted text-foreground"
      />
      {personalize && <VariablePicker onPick={(tag) => box.current?.insertTag(tag)} />}
      <VariableDialog
        open={!!chip}
        onOpenChange={(open) => !open && setChip(null)}
        initialTag={chip?.inner}
        title={t("editVariable")}
        saveLabel={t("saveVariable")}
        onSave={(tag) => chip && box.current?.setChip(chip.pos, tag)}
      />
    </div>
  )
}
