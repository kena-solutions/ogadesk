"use client";

import { use } from "react";

import { AdminGate } from "@/components/integrations/admin-gate";
import { IntegrationDetail } from "@/components/integrations/integration-detail";

function DetailShell() {
  return (
    <div className="space-y-6" aria-busy="true">
      <div className="flex items-start gap-4">
        <div className="bg-muted/40 size-16 animate-pulse rounded-2xl" />
        <div className="bg-muted/40 mt-2 h-8 w-56 animate-pulse rounded-lg" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="bg-muted/40 h-48 animate-pulse rounded-2xl border" />
        <div className="bg-muted/40 h-48 animate-pulse rounded-2xl border" />
      </div>
    </div>
  );
}

export default function IntegrationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <AdminGate shell={<DetailShell />}>
      <IntegrationDetail id={id} />
    </AdminGate>
  );
}
