import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import { withSentryConfig } from "@sentry/nextjs/config";

// Exposes Cloudflare bindings (R2 cache, Images, service binding, ...)
// to `next dev`, mirroring what the Worker sees in production. No-op
// in builds that don't target Cloudflare.
initOpenNextCloudflareForDev();

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

/**
 * Baseline security headers applied to every response.
 *
 * CSP ships as `Content-Security-Policy-Report-Only` so the browser
 * surfaces violations in the console without blocking anything — once
 * we have confidence nothing legit trips it (two deploys, a pass on
 * every route), flip the key to `Content-Security-Policy` to enforce.
 *
 * The rest of the headers are straight blocks, safe to enforce today:
 *   - HSTS: only meaningful on HTTPS (no-op on http://localhost).
 *   - X-Content-Type-Options / X-Frame-Options / Referrer-Policy:
 *     baseline OWASP hardening, no behavioural cost.
 *   - Permissions-Policy: we don't use camera / microphone / etc, so
 *     deny them. A supply-chain compromise or a forgotten plugin
 *     can't silently opt back in.
 */
/**
 * Content-Security-Policy (report-only, see above). `docsExtras` is the one
 * exception: the API reference at /docs loads the Scalar bundle from jsDelivr,
 * so only that route (never the app) is allowed to.
 */
// Analytics the platform admin can switch on (Platform settings → Analytics): Google Tag Manager / Analytics, Microsoft
// Clarity, PostHog cloud. A PostHog host outside these needs adding here.
const ANALYTICS_SCRIPT_HOSTS = "https://www.googletagmanager.com https://www.clarity.ms https://scripts.clarity.ms https://us-assets.i.posthog.com https://eu-assets.i.posthog.com";
const ANALYTICS_CONNECT_HOSTS = "https://www.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com https://*.clarity.ms https://c.bing.com https://us.i.posthog.com https://eu.i.posthog.com https://us-assets.i.posthog.com https://eu-assets.i.posthog.com";

function cspHeader(docs = false, embeddable = false) {
  return {
    key: "Content-Security-Policy-Report-Only",
    value: [
      "default-src 'self'",
      // Next.js needs 'unsafe-inline' for its inline hydration script
      // and 'unsafe-eval' in dev + some production optimisations.
      // Nonce-based CSP is a later project.
      `script-src 'self' 'unsafe-inline' 'unsafe-eval'${embeddable ? "" : " " + ANALYTICS_SCRIPT_HOSTS}${docs ? " https://cdn.jsdelivr.net" : ""}`,
      // Tailwind + inline style attributes on lots of components.
      `style-src 'self' 'unsafe-inline'${docs ? " https://cdn.jsdelivr.net https://fonts.googleapis.com" : ""}`,
      // Supabase public-bucket avatars, contact avatars (arbitrary
      // https URLs paste-able from the UI), OG images, data URLs for
      // tiny inline assets.
      "img-src 'self' data: blob: https:",
      // Outbound media previews (blob: from MediaRecorder + file picker)
      // and Supabase public-bucket audio/video the inbox renders.
      "media-src 'self' blob: https://*.supabase.co",
      `font-src 'self' data:${docs ? " https://cdn.jsdelivr.net https://fonts.scalar.com https://fonts.gstatic.com" : ""}`,
      // Supabase REST + realtime (WSS). All Meta API calls happen
      // server-side, so graph.facebook.com does not belong here.
      `connect-src 'self' https://*.supabase.co wss://*.supabase.co${embeddable ? "" : " " + ANALYTICS_CONNECT_HOSTS}`,
      // PostHog session replay compresses in a blob: worker.
      "worker-src 'self' blob:",
      // Public lead forms (/f, /embed) are meant to be iframed on customer sites.
      embeddable ? "frame-ancestors *" : "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  };
}

/** Everything except framing rules, shared by the app and the embeddable pages. */
const SECURITY_HEADERS_BASE = [
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    // Microphone is allowed for same-origin (`self`) so the inbox
    // composer can record voice notes via MediaRecorder. Everything
    // else stays denied — a compromised dependency can't silently grab
    // the camera / geolocation / etc.
    key: "Permissions-Policy",
    value: "camera=(), microphone=(self), geolocation=(), payment=(), usb=()",
  },
] as const;

const SECURITY_HEADERS = [...SECURITY_HEADERS_BASE, { key: "X-Frame-Options", value: "DENY" }] as const;

const APP_LOCALE = ["en", "pt", "es", "ko", "fr"].includes(process.env.NEXT_PUBLIC_APP_LOCALE ?? "")
  ? (process.env.NEXT_PUBLIC_APP_LOCALE as string)
  : "en";

const nextConfig: NextConfig = {
  turbopack: {
    resolveAlias: {
      "@app-messages": `./messages/${APP_LOCALE}.json`,
    },
  },
  // Emit a self-contained server bundle (.next/standalone) so the
  // Docker image can run without node_modules or the Next CLI.
  // Harmless outside Docker: `next start` keeps working as before.
  output: "standalone",
  experimental: {
    turbopackPluginRuntimeStrategy: "workerThreads",
    cpus: 4,
    // Keep a visited page for a few minutes, so going back to it asks the server nothing. What is kept is the
    // page's frame: pages load their data in the browser, so it is read again on each visit.
    staleTimes: { dynamic: 180, static: 300 },
  },
  // Stop `next dev` from overwriting the repo's hand-written AGENTS.md.
  agentRules: false,

  /**
   * Cross-origin dev access (Next.js 16).
   *
   * Next 16 blocks requests to dev-only resources (`/_next/*` internals,
   * the HMR websocket, the dev overlay) unless the browser's Origin is
   * the host the dev server booted on — `localhost` by default. Tunnels
   * like ngrok serve the app from a public HTTPS host, so without
   * allow-listing that host those dev requests come back 403: HMR stops
   * working and the dev session degrades over the tunnel (issue #365).
   *
   * Wildcards match subdomains only (Next's CSRF matcher), so the
   * randomised tunnel subdomain is covered. Add any other host via
   * `ALLOWED_DEV_ORIGINS` (comma-separated). This key is dev-only and
   * has no effect on a production build.
   */
  allowedDevOrigins: [
    "*.ngrok-free.app",
    "*.ngrok.app",
    "*.ngrok.io",
    "*.trycloudflare.com",
    "*.loca.lt",
    ...(process.env.ALLOWED_DEV_ORIGINS
      ? process.env.ALLOWED_DEV_ORIGINS.split(",")
          .map((origin) => origin.trim())
          .filter(Boolean)
      : []),
  ],

  async redirects() {
    // The sales form moved from its own page onto the landing page.
    return [{ source: "/talk-to-sales", destination: "/#sales", permanent: true }];
  },
  /**
   * Cache-Control policy.
   *
   * Why this exists:
   *   Hostinger's CDN was applying `s-maxage=31536000` (1 year) to
   *   prerendered HTML pages by default. When a new deploy shipped
   *   fresh Turbopack chunk hashes, the edge kept serving year-old
   *   HTML referencing chunk filenames that no longer existed on
   *   disk — result: HTML 200, every /_next/static/*.js and .css
   *   came back 404, the page rendered unstyled. Private/incognito
   *   did nothing because the cache is server-side.
   *
   * Strategy:
   *   - /_next/static/* — leave to Next. Turbopack dev chunks can go
   *     stale if we force immutable caching here; Next already emits
   *     the correct production headers for hashed assets.
   *   - /api/*          — no-store. API responses are per-user and
   *     must never be shared across requests at the edge.
   *
   * Security headers are appended via a separate catch-all rule
   * below — Next.js merges headers from every matching rule, so
   * they apply to every response regardless of which cache rule
   * matched.
   */
  async headers() {
    return [
      {
        source: "/api/:path*",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
      {
        source: "/:path((?!_next/static|_next/image|api|f/|embed/|embed\\.js|blog(?:/|$)|sitemap\\.xml).*)",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store",
          },
        ],
      },
      {
        // CSP for everything except the API reference page...
        source: "/:path((?!docs|f/|embed/).*)",
        headers: [cspHeader(false)],
      },
      {
        // Public form pages: embeddable anywhere.
        source: "/f/:path*",
        headers: [cspHeader(false, true), { key: "Cache-Control", value: "public, max-age=0, s-maxage=30, stale-while-revalidate=60" }],
      },
      {
        source: "/embed/:path*",
        headers: [cspHeader(false, true), { key: "Cache-Control", value: "public, max-age=0, s-maxage=30, stale-while-revalidate=60" }],
      },
      {
        // Public blog + sitemap: same content for everyone, so shared caches may keep it briefly.
        source: "/blog",
        headers: [{ key: "Cache-Control", value: "public, max-age=0, s-maxage=300, stale-while-revalidate=600" }],
      },
      {
        source: "/blog/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=0, s-maxage=300, stale-while-revalidate=600" }],
      },
      {
        source: "/sitemap.xml",
        headers: [{ key: "Cache-Control", value: "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400" }],
      },
      {
        // The embed script itself: cached, loadable from any site.
        source: "/embed.js",
        headers: [
          { key: "Cache-Control", value: "public, max-age=300, s-maxage=300" },
          { key: "Access-Control-Allow-Origin", value: "*" },
        ],
      },
      {
        // ...which may load the Scalar bundle from jsDelivr.
        source: "/docs",
        headers: [cspHeader(true)],
      },
      {
        // Security headers on every response, including /_next/static
        // assets (nosniff matters there) and /api/* (HSTS + referrer-
        // policy don't hurt).
        source: "/:path((?!f/|embed/).*)",
        headers: [...SECURITY_HEADERS],
      },
      {
        // Embeddable pages get the same headers minus X-Frame-Options.
        source: "/f/:path*",
        headers: [...SECURITY_HEADERS_BASE],
      },
      {
        source: "/embed/:path*",
        headers: [...SECURITY_HEADERS_BASE],
      },
    ];
  },
};

// Uploads source maps so crash reports show real code. Only active when
// SENTRY_AUTH_TOKEN (plus org and project) is set at build time; otherwise a no-op.
const sentryBuild = Boolean(process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT);

export default withSentryConfig(withNextIntl(nextConfig), {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  silent: !process.env.CI,
  widenClientFileUpload: true,
  // Browser reports go through our own domain, so ad blockers and the CSP do not drop them.
  tunnelRoute: "/monitoring",
  sourcemaps: { disable: !sentryBuild },
  telemetry: false,
});
