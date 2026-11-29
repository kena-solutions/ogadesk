"use client";

import { useTranslations } from "next-intl";

import { RequireRole } from "@/components/auth/require-role";
import { CatalogPage } from "@/components/integrations/catalog-page";

// The integrations catalog. It used to be a tab in Settings (/settings?tab=integrations, which now redirects here).
export default function IntegrationsPage() {
  const t = useTranslations("Integrations");
  return (
    <RequireRole min="admin" fallback={<p className="text-muted-foreground text-sm">{t("adminOnly")}</p>}>
      <CatalogPage />
    </RequireRole>
  );
}
