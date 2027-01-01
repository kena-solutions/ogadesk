"use client";

import Link from "next/link";
import { BrandLogo } from "@/components/brand-logo";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { prefetchTemplates } from "@/components/templates/template-lists";
import { useAuth } from "@/hooks/use-auth";
import { isFeatureEnabled } from "@/lib/features/use-cases";
import { WorkspaceSwitcher } from "@/components/layout/workspace-switcher";
import {
  ChevronRight,
  Crown,
  Shield,
  User,
  UserCog,
  X,
} from "lucide-react";
import type { AccountRole } from "@/lib/auth/roles";
import { bottomNavItems, navItems } from "@/lib/nav";

// Per-role chip metadata used in the sidebar's account strip + the
// Members tab roster. Keeping this near both consumers in a single
// place avoids drift between the two surfaces - when a designer
// wants to recolour "agent" rows, this is the one diff.
const ROLE_CHIP: Record<
  AccountRole,
  { icon: typeof Crown; labelKey: string; className: string }
> = {
  owner: {
    icon: Crown,
    labelKey: "roleOwner",
    // Amber: scarce, immutable, "the boss" - gets visual emphasis.
    className:
      "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  admin: {
    icon: Shield,
    labelKey: "roleAdmin",
    // Primary-tinted: significant but not as scarce as owner.
    className:
      "border-primary/40 bg-primary/10 text-primary",
  },
  agent: {
    icon: UserCog,
    labelKey: "roleAgent",
    // Neutral slate: the operational default.
    className:
      "border-border bg-muted text-foreground",
  },
  viewer: {
    icon: User,
    labelKey: "roleViewer",
    // Muted slate: read-only role; visually quieter than agent.
    className:
      "border-border bg-card text-muted-foreground",
  },
};

// Sub-links under a nav item. Open while the item is active, and on hover / keyboard focus.
function Submenu({ links }: { links: { href: string; label: string; active: boolean; beta?: boolean }[] }) {
  const t = useTranslations("Sidebar");
  return (
    <ul className="ml-5 mt-1 flex flex-col gap-1 border-l border-border pl-2">
      {links.map((l) => (
        <li key={l.href}>
          <Link
            href={l.href}
            className={cn(
              "flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm transition-colors",
              l.active
                ? "bg-primary/10 font-medium text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <span className="flex-1">{l.label}</span>
            {l.beta && (
              <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                {t("beta")}
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

// Pipelines has two flavours (?kind=support); the kind comes from the URL.
function PipelinesSubmenu() {
  const t = useTranslations("Pipelines.page");
  const kind = useSearchParams().get("kind") === "support" ? "support" : "sales";
  return (
    <Submenu
      links={[
        { href: "/pipelines", label: t("kindSales"), active: kind === "sales" },
        { href: "/pipelines?kind=support", label: t("kindSupport"), active: kind === "support" },
      ]}
    />
  );
}

interface SidebarProps {
  /** Controlled on mobile by the Header's hamburger button. Ignored on lg+. */
  open?: boolean;
  onClose?: () => void;
  /** Unread conversations (from the shell's single realtime subscription). */
  totalUnread?: number;
}

import { useTranslations } from "next-intl";

export function Sidebar({ open = false, onClose, totalUnread = 0 }: SidebarProps) {
  const t = useTranslations("Sidebar");
  const pathname = usePathname();
  const { profileLoading, accountRole, useCases, channels, accountId, smsAvailable, adsConnected } = useAuth();
  // Start loading the email and SMS template lists when the Templates link is approached, so the page opens with them.
  const warmTemplates = () => prefetchTemplates(accountId, { email: Boolean(channels?.includes("email")), sms: smsAvailable === true });

  // Sub-links open on hover only after the pointer rests on the row for a moment, so sweeping the mouse down the
  // sidebar doesn't pop menus open by accident. Leaving closes at once; keyboard focus opens at once (CSS).
  const HOVER_OPEN_MS = 250;
  const [hoverOpen, setHoverOpen] = useState<string | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearHover = () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  };
  const startHover = (href: string) => {
    clearHover();
    hoverTimer.current = setTimeout(() => setHoverOpen(href), HOVER_OPEN_MS);
  };
  const endHover = () => {
    clearHover();
    setHoverOpen(null);
  };
  useEffect(() => clearHover, []);

  // Close the drawer when route changes - users opened it to navigate,
  // so once they pick a destination the drawer should get out of the way.
  useEffect(() => {
    onClose?.();
    // Only pathname drives this - onClose identity doesn't need to re-run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Lock body scroll and allow Escape to close while the drawer is open on
  // mobile. No-ops on desktop because the sidebar isn't positioned there.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  return (
    <>
      {/* Backdrop - only exists on mobile and only when open. Clicking
          it closes the drawer. Hidden from lg+ since the sidebar is
          part of the main flex row there. */}
      <button
        type="button"
        aria-label={t("closeMenu")}
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-30 bg-background/70 backdrop-blur-sm transition-opacity lg:hidden",
          open
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0",
        )}
      />

      <aside
        className={cn(
          // Mobile: fixed drawer that slides in from the left.
          "fixed inset-y-0 left-0 z-40 flex h-full w-64 flex-col border-r border-border bg-card",
          "transition-transform duration-200 ease-out will-change-transform",
          open ? "translate-x-0" : "-translate-x-full",
          // Desktop: static, always visible - reset all the mobile framing.
          "lg:static lg:z-0 lg:w-60 lg:translate-x-0 lg:transition-none",
        )}
        aria-label={t("primaryNav")}
      >
        {/* Logo row. On mobile we put a close button here; on desktop the
            close button is hidden since the sidebar is always-visible. */}
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
          <Link href="/dashboard" className="flex items-center gap-2">
            <BrandLogo className="text-sm" markClassName="h-8 w-8" />
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("closeMenu")}
            className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Main navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-4">
          <ul className="flex flex-col gap-1">
            {navItems.filter((item) => !item.parent && isFeatureEnabled(item.feature, useCases, channels) && (item.requires !== "ads" || adsConnected)).map((item) => {
              const children = navItems.filter((c) => c.parent === item.href && isFeatureEnabled(c.feature, useCases, channels));
              const hasSub = item.href === "/pipelines" || children.length > 0;
              const isActive =
                pathname === item.href ||
                (item.href !== "/dashboard" && pathname.startsWith(item.href)) ||
                children.some((c) => pathname.startsWith(c.href));

              const showUnreadDot =
                item.href === "/inbox" && totalUnread > 0 && !isActive;

              return (
                <li
                  key={item.href}
                  className="group/nav"
                  onMouseEnter={hasSub ? () => startHover(item.href) : undefined}
                  onMouseLeave={hasSub ? endHover : undefined}
                >
                  <Link
                    href={item.href}
                    onMouseEnter={item.href === "/message-templates" ? warmTemplates : undefined}
                    onFocus={item.href === "/message-templates" ? warmTemplates : undefined}
                    className={cn(
                      // Taller on mobile so fingers can hit the row reliably (≥44px).
                      "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors lg:py-2",
                      isActive
                        ? "bg-primary/10 text-primary"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <item.icon className="h-4 w-4" />
                    <span className="flex-1">{t(item.labelKey as string)}</span>
                    {item.beta && (
                      <span
                        aria-label={t("beta")}
                        className="rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300"
                      >
                        {t("beta")}
                      </span>
                    )}
                    {hasSub && (
                      <ChevronRight
                        aria-hidden
                        className={cn(
                          "h-4 w-4 shrink-0 transition-transform duration-200 group-focus-within/nav:rotate-90",
                          (isActive || hoverOpen === item.href) && "rotate-90",
                        )}
                      />
                    )}
                    {showUnreadDot && (
                      <span
                        aria-label={t("unreadConversations", { count: totalUnread })}
                        className="relative flex h-2 w-2"
                      >
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
                      </span>
                    )}
                  </Link>
                  {hasSub && (
                    // Open while on the page, and on hover / keyboard focus.
                    <div className={cn(isActive || hoverOpen === item.href ? "block" : "hidden group-focus-within/nav:block")}>
                      {item.href === "/pipelines" ? (
                        <Suspense fallback={null}>
                          <PipelinesSubmenu />
                        </Suspense>
                      ) : (
                        <Submenu
                          links={[
                            { href: item.href, label: t("automationRules"), active: pathname.startsWith(item.href) },
                            ...children.map((c) => ({
                              href: c.href,
                              label: t(c.labelKey as string),
                              active: pathname.startsWith(c.href),
                              beta: c.beta,
                            })),
                          ]}
                        />
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="my-4 border-t border-border" />

          <ul className="flex flex-col gap-1">
            {bottomNavItems.map((item) => {
              const isActive = pathname.startsWith(item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors lg:py-2",
                      isActive
                        ? "bg-primary/10 text-primary"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <item.icon className="h-4 w-4" />
                    {t(item.labelKey as string)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Workspace section. The person's own menu (profile, settings, sign out) lives top right, in the header. */}
        <div className="shrink-0 border-t border-border p-3">
          {/* Workspace switcher: the active workspace, the person's role in it,
              every other workspace they belong to and "New workspace". */}
          {!profileLoading ? (
            <WorkspaceSwitcher
              roleLabel={
                accountRole
                  ? (() => {
                      const meta = ROLE_CHIP[accountRole];
                      const Icon = meta.icon;
                      return (
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider ${meta.className}`}
                        >
                          <Icon className="size-3" />
                          {t(meta.labelKey as string)}
                        </span>
                      );
                    })()
                  : null
              }
            />
          ) : null}
        </div>
      </aside>
    </>
  );
}
