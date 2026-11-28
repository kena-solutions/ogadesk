import type { Metadata } from "next";
import { getAssistantName } from "@/lib/ai/assistant-name";
import { DashboardShell } from "./dashboard-shell";

// Server layout whose only job is to declare "do not index" metadata
// for the authed app. robots.ts already disallows these paths at the
// crawler-level and middleware redirects unauthenticated visitors, so
// this is belt-and-suspenders - but SEO-critical if a URL ever leaks
// via a link shared externally.
export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The assistant's name is set by the platform admin; cached for a minute in-process, so this is not a DB hit per page.
  const assistantName = await getAssistantName();
  return <DashboardShell assistantName={assistantName}>{children}</DashboardShell>;
}
