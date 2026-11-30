"use client";

import { AdminGate } from "@/components/integrations/admin-gate";
import { CatalogPage, CatalogShell } from "@/components/integrations/catalog-page";

// The integrations catalog. It used to be a tab in Settings (/settings?tab=integrations, which now redirects here).
export default function IntegrationsPage() {
  return (
    <AdminGate shell={<CatalogShell />}>
      <CatalogPage />
    </AdminGate>
  );
}
