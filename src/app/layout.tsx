import type { Metadata, Viewport } from "next";
import { IntlProvider } from '@/components/intl-provider';
import { getLocale, getMessages, getTranslations } from 'next-intl/server';
import { headers } from "next/headers";
import { Inter } from "next/font/google";
import Script from "next/script";
import "./globals.css";
import { ThemeProvider } from "@/hooks/use-theme";
import { BRAND_NAME } from "@/lib/brand";
import { SITE_URL } from "@/lib/seo";
import { PUBLIC_PAGE_HEADER, publicPageMessages } from "@/lib/public-page";
import { isRtl } from "@/i18n/locales";
import { ThemedToaster } from "@/components/themed-toaster";
import { ReferralClickBeacon } from "@/components/partner/referral-click-beacon";
import { AnalyticsLoader } from "@/components/analytics/analytics-loader";
import { SiteChat } from "@/components/support/site-chat";
import { getAnalyticsConfig } from "@/lib/analytics/config";
import {
  DEFAULT_MODE,
  DEFAULT_MODE_PREFERENCE,
  DEFAULT_THEME,
  MODE_PREFERENCES,
  MODE_STORAGE_KEY,
  STORAGE_KEY,
  THEME_IDS,
} from "@/lib/themes";

const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Metadata");
  return {
    ...metadata,
    description: t("description"),
  };
}

const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: BRAND_NAME,
    template: `%s - ${BRAND_NAME}`,
  },
  robots: {
    index: false,
    follow: false,
  },
  icons: {
    icon: [
      // Google wants a favicon that is a multiple of 48px square (or an SVG): 48, 96 and 192 are
      // declared so its crawler finds one; the smaller sizes stay for browsers.
      { url: "/favicon-48x48.png", sizes: "48x48", type: "image/png" },
      { url: "/favicon-96x96.png", sizes: "96x96", type: "image/png" },
      { url: "/android-chrome-192x192.png", sizes: "192x192", type: "image/png" },
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon.ico", sizes: "any" },
    ],
    apple: "/apple-touch-icon-180.png",
  },
  manifest: "/site.webmanifest",
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
};

export const viewport: Viewport = {
  themeColor: "#020617",
  colorScheme: "dark light",
};

// Inline boot script - runs before React hydrates so the user's
// chosen accent (data-theme) AND mode (data-mode) are on the <html>
// element before first paint. Without this every page load flashes
// the server-rendered defaults for a frame before the React tree
// mounts and applies the picked values.
//
// Kept dependency-free (no imports, no JSX) - must be a string the
// browser can run as a single <script>. Knowledge of valid ids is
// sourced from the THEME_IDS / MODES constants so adding one doesn't
// silently break the boot path.
const THEME_BOOT_SCRIPT = `
(function(){
  var d = document.documentElement;
  try {
    var THEME_KEY = ${JSON.stringify(STORAGE_KEY)};
    var THEME_DEFAULT = ${JSON.stringify(DEFAULT_THEME)};
    var THEMES = ${JSON.stringify(THEME_IDS)};
    var savedTheme = localStorage.getItem(THEME_KEY);
    d.dataset.theme = THEMES.indexOf(savedTheme) !== -1 ? savedTheme : THEME_DEFAULT;

    var MODE_KEY = ${JSON.stringify(MODE_STORAGE_KEY)};
    var PREFS = ${JSON.stringify(MODE_PREFERENCES)};
    var savedMode = localStorage.getItem(MODE_KEY);
    var pref = PREFS.indexOf(savedMode) !== -1 ? savedMode : ${JSON.stringify(DEFAULT_MODE_PREFERENCE)};
    var dark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    d.dataset.mode = pref === "system" ? (dark ? "dark" : "light") : pref;
  } catch (_e) {
    d.dataset.theme = ${JSON.stringify(DEFAULT_THEME)};
    d.dataset.mode = ${JSON.stringify(DEFAULT_MODE)};
  }
})();
`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  const allMessages = await getMessages();
  const publicPage = !!(await headers()).get(PUBLIC_PAGE_HEADER);
  const messages = publicPage ? publicPageMessages(allMessages) : allMessages;
  // Which analytics tools the platform admin switched on (cached for a minute; null = none).
  const analytics = await getAnalyticsConfig();

  return (
    <html
      lang={locale}
      dir={isRtl(locale) ? 'rtl' : 'ltr'}
      data-theme={DEFAULT_THEME}
      data-mode={DEFAULT_MODE}
      className={`${inter.variable} h-full antialiased`}
      // The `theme-boot` script below rewrites `data-theme` and
      // `data-mode` on <html> from localStorage before React hydrates,
      // so for any non-default choice the client DOM intentionally
      // differs from the server-rendered defaults. suppressHydration-
      // Warning silences the expected mismatch - it only applies to
      // this element's own attributes, so genuine mismatches in
      // children still surface.
      suppressHydrationWarning
    >
      <head>
        <Script
          id="theme-boot"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }}
        />
      </head>
      <body className="min-h-full bg-background text-foreground font-sans">
        <IntlProvider messages={messages} locale={locale}>
          <ThemeProvider>
            {children}
            <ThemedToaster />
            {/* Never on a public form, including the front page of a customer's domain, whose address is just "/". */}
            {publicPage ? null : (
              <>
                <ReferralClickBeacon />
                <AnalyticsLoader config={analytics} />
                <SiteChat />
              </>
            )}
          </ThemeProvider>
        </IntlProvider>
      </body>
    </html>
  );
}
