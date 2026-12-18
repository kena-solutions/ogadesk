"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Hourglass } from "lucide-react";

import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Covers the workspace when the free trial has ended and the admin chose "block until they pay". The billing page
 * stays reachable so they can pick a plan; nothing is deleted. Server routes refuse the same account independently
 * (see lib/auth/paywall.ts); this is the part the customer sees.
 *
 * Fails open: any error leaves the app usable. Re-checks every 2 minutes and on focus, so paying clears it without a reload.
 */
export function TrialPaywallGate() {
  const { accountId, signOut } = useAuth();
  const t = useTranslations("TrialPaywall");
  const ts = useTranslations("Sidebar");
  const pathname = usePathname();
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    const supabase = createClient();
    const check = async () => {
      try {
        const { data, error } = await supabase.rpc("account_paywall_gate", { p_account: accountId });
        if (cancelled || error || !data || typeof data !== "object") return;
        setLocked((data as { locked?: unknown }).locked === true);
      } catch {
        /* fail open */
      }
    };
    void check();
    const timer = window.setInterval(check, 120_000);
    const onFocus = () => void check();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [accountId]);

  const onBilling = pathname === "/settings" && typeof window !== "undefined" && new URLSearchParams(window.location.search).get("tab") === "billing";
  if (!locked || onBilling) return null;
  return (
    <div role="alertdialog" aria-modal="true" aria-live="assertive" className="fixed inset-0 z-[100] flex items-center justify-center bg-background p-6">
      <div className="max-w-md text-center">
        <Hourglass className="mx-auto mb-4 size-12 text-muted-foreground" aria-hidden />
        <p className="text-lg font-medium">{t("title")}</p>
        <p className="text-muted-foreground mt-2 text-sm">{t("body")}</p>
        <div className="mt-6 flex items-center justify-center gap-2">
          <Link href="/settings?tab=billing" className={cn(buttonVariants())}>
            {t("cta")}
          </Link>
          <Button variant="outline" onClick={() => void signOut()}>
            {ts("menuSignOut")}
          </Button>
        </div>
      </div>
    </div>
  );
}
