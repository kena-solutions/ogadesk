"use client";

import { useTranslations } from "next-intl";

import { AssistantChat } from "@/components/assistant/assistant-chat";
import { useAssistant } from "@/components/assistant/assistant-provider";

// The assistant as a full page (same component as the floating drawer/modal). The name comes from the platform admin
// settings via the shell, so nothing here hardcodes it.
export default function AssistantPage() {
  const t = useTranslations("Assistant");
  const assistant = useAssistant();
  return (
    <div className="mx-auto h-[calc(100vh-9rem)] min-h-[480px] max-w-6xl overflow-hidden rounded-2xl border bg-background shadow-sm" aria-label={t("title")}>
      <AssistantChat layout="page" name={assistant?.name ?? t("title")} />
    </div>
  );
}
