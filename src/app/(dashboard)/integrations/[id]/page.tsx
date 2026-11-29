"use client";

import { use } from "react";
import { useTranslations } from "next-intl";

import { RequireRole } from "@/components/auth/require-role";
import { IntegrationDetail } from "@/components/integrations/integration-detail";

export default function IntegrationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations("Integrations");
  return (
    <RequireRole min="admin" fallback={<p className="text-muted-foreground text-sm">{t("adminOnly")}</p>}>
      <IntegrationDetail id={id} />
    </RequireRole>
  );
}
