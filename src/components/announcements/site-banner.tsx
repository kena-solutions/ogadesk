import { Suspense } from "react";
import { headers } from "next/headers";
import { after } from "next/server";
import { getLocale } from "next-intl/server";
import { forCountry } from "@/lib/announcements";
import { landingAnnouncements } from "@/lib/announcements/landing";
import { PUBLIC_PAGE_HEADER } from "@/lib/public-page";
import { SiteBannerBar } from "./site-banner-bar";

/**
 * The public-site announcement bar(s), written in the admin console. Shown at the top of every public page
 * (landing, blog, help, changelog, marketing, partners, legal) but never on auth or dashboard pages.
 * Cached for 60 s; filtered per visitor by Cloudflare's country header. Any failure renders nothing.
 * It never holds up the page: the rest is sent first.
 */
export function SiteBanner({ locale }: { locale?: string }) {
  return (
    <Suspense fallback={null}>
      <Banner locale={locale} />
    </Suspense>
  );
}

async function Banner({ locale }: { locale?: string }) {
  const request = await headers();
  // Public forms and chats only carry this inside their "page not found" screen.
  if (request.get(PUBLIC_PAGE_HEADER)) return null;
  const items = forCountry(await landingAnnouncements((task) => after(task)), request.get("cf-ipcountry"));
  if (items.length === 0) return null;
  return <SiteBannerBar items={items} locale={locale ?? (await getLocale())} />;
}
