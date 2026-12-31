import type { NextConfig } from "next";
import createMDX from '@next/mdx';
import createNextIntlPlugin from 'next-intl/plugin';

// Turbopack requires serializable MDX options — remark plugins must be
// referenced by package name string, not by imported function.
const withMDX = createMDX({
  options: {
    remarkPlugins: [['remark-frontmatter', ['yaml']]],
  },
});

// Composes next-intl's request-config resolution into the Next.js build.
// See i18n/request.ts (Phase 68 stub — messages: {} until Phase 69).
const withNextIntl = createNextIntlPlugin('./i18n/request.ts');

// Phase 93 (plan 93-08; D-15): tour photos are served from the public tour-photos bucket of the Supabase project.
// The host comes from NEXT_PUBLIC_SUPABASE_URL (https only); nothing is added when the env is absent or not a URL.
function tourPhotoRemotePatterns(): NonNullable<NonNullable<NextConfig['images']>['remotePatterns']> {
  try {
    const url = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
    if (url.protocol !== 'https:') return [];
    return [{ protocol: 'https', hostname: url.hostname, pathname: '/storage/v1/object/public/tour-photos/**' }];
  } catch {
    return [];
  }
}

const nextConfig: NextConfig = {
  pageExtensions: ['js', 'jsx', 'ts', 'tsx', 'md', 'mdx'],
  // PageSpeed 2026-11-30: three render-blocking CSS chunks (~53 KiB, est. 800 ms on mobile) and the fonts they chain.
  // Inlining puts the CSS in the HTML, so first paint and font discovery no longer wait for extra requests.
  // CSP already allows inline styles (style-src 'unsafe-inline', middleware.ts).
  experimental: { inlineCss: true },
  // Phase 92 (QUOTE-07, D-14): the PDF engine packages stay outside the server bundle (they start a browser and unpack
  // a Chromium pack at runtime), and the embedded OFL fonts (31 MB, read from disk by lib/quotes/pdf-fonts.ts through
  // process.cwd()) are traced into only the routes that render a PDF.
  serverExternalPackages: ['puppeteer-core', '@sparticuz/chromium-min'],
  outputFileTracingIncludes: {
    '/api/quote/pdf': ['./lib/quotes/pdf-fonts/**'],
    '/api/admin/quotes/[id]/send': ['./lib/quotes/pdf-fonts/**'],
    '/api/admin/quotes/pdf-check': ['./lib/quotes/pdf-fonts/**'],
    '/api/admin/invoices/[id]/pdf': ['./lib/quotes/pdf-fonts/**'],
    '/api/admin/invoices/[id]/send': ['./lib/quotes/pdf-fonts/**'],
  },
  async redirects() {
    // 20 long-distance route pages removed 2026-04-09 per SEO strategy
    // — see /Users/romanustyugov/Desktop/founder prestigo/routes/03-noindex-rules-20-red-routes.md
    // Permanent redirects preserve any accumulated link equity to the /routes hub.
    const removedRedRoutes = [
      'prague-erfurt',
      'prague-augsburg',
      'prague-frankfurt',
      'prague-stuttgart',
      'prague-cologne',
      'prague-dusseldorf',
      'prague-hamburg',
      'prague-innsbruck',
      'prague-kosice',
      'prague-basel',
      'prague-zurich',
      'prague-bern',
      'prague-geneva',
      'prague-venice',
      'prague-verona',
      'prague-milan',
      'prague-strasbourg',
      'prague-paris',
      'prague-brussels',
      'prague-amsterdam',
    ]

    // Same 20 routes but in the prague-to-* URL format used by the noindex
    // page directories (app/routes/prague-to-*/). Both URL variants must
    // redirect so Googlebot never crawls the noindex pages.
    const removedRedRoutesTo = removedRedRoutes.map((s) => s.replace('prague-', 'prague-to-'))

    return [
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'www.rideprestigo.com' }],
        destination: 'https://rideprestigo.com/:path*',
        permanent: true,
      },
      // Short-form URL used in Google Ads, social links, and external references.
      // The canonical page lives at /services/airport-transfer.
      {
        source: '/airport-transfer',
        destination: '/services/airport-transfer',
        permanent: true,
      },
      ...removedRedRoutes.map((slug) => ({
        source: `/routes/${slug}`,
        destination: '/routes',
        permanent: true,
      })),
      ...removedRedRoutesTo.map((slug) => ({
        source: `/routes/${slug}`,
        destination: '/routes',
        permanent: true,
      })),
      // Czech locale was never implemented. Any /cs or /cs/* request was
      // hitting Next.js trailing-slash strip (308) → 404. Redirect cleanly
      // to the homepage so crawlers see a single stable 301 and any
      // accumulated link equity is preserved. Remove these rules if a
      // real CS locale is added later.
      {
        source: '/cs',
        destination: '/',
        permanent: true,
      },
      {
        source: '/cs/:path*',
        destination: '/',
        permanent: true,
      },
      // MIG-03: Migrate /guides and /compare to /blog
      { source: '/guides', destination: '/blog', permanent: true },
      { source: '/guides/prague-airport-to-city-center', destination: '/blog/prague-airport-to-city-center', permanent: true },
      { source: '/compare', destination: '/blog', permanent: true },
      { source: '/compare/prague-airport-taxi-vs-chauffeur', destination: '/blog/prague-airport-taxi-vs-chauffeur', permanent: true },
      { source: '/compare/prague-vienna-transfer-vs-train', destination: '/blog/prague-vienna-transfer-vs-train', permanent: true },
      // Hero images re-encoded from 5–7 MB PNG to ~0.3 MB JPEG; keep old URLs (shared links, cached og:image) working.
      ...[
        'multi-day-hero', 'multi-day-itineraries-bg', 'hero-group-transfers', 'vienna', 'hero-corporate-accounts',
        'hero-intercity-routes', 'hero-vip-events', 'hero-city-rides', 'hero-about',
      ].map((name) => ({ source: `/${name}.png`, destination: `/${name}.jpg`, permanent: true })),
    ]
  },
  images: {
    // Serve AVIF first, then WebP. Every modern browser (Chrome 85+, Safari 16+,
    // Firefox 93+, Edge 85+) supports AVIF — combined coverage is ~96% of
    // global traffic in 2026. next/image negotiates per request via the
    // Accept header and falls back to WebP/JPEG for the few clients that
    // don't accept AVIF.
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
      ...tourPhotoRemotePatterns(),
    ],
  },
  async headers() {
    // Security headers shared by every path. Content-Security-Policy is set
    // dynamically per-request in middleware.ts using a cryptographic nonce. A
    // static CSP here would share the same nonce across all requests, negating
    // the protection. See middleware.ts buildCsp() for the full directive list.
    const sharedSecurityHeaders = [
      {
        key: "X-Content-Type-Options",
        value: "nosniff",
      },
      {
        // Modern browsers ignore this header (CSP is the replacement),
        // but legacy Internet Explorer and some older Safari/Android
        // versions shipped a buggy XSS auditor that could be abused to
        // create its own XSS via side-channel. Explicitly disabling it
        // is the OWASP-recommended value for modern applications.
        key: "X-XSS-Protection",
        value: "0",
      },
      {
        key: "Permissions-Policy",
        value: "camera=(), microphone=(), geolocation=()",
      },
      {
        key: "Strict-Transport-Security",
        value: "max-age=63072000; includeSubDomains; preload",
      },
    ];

    // Phase 84 (PANEL-02): /embed is the Chatwoot Dashboard App page and is
    // rendered inside an iframe on the Chatwoot origin. Its only framing rule
    // is the CSP frame-ancestors directive that middleware.ts sets; an
    // X-Frame-Options: DENY here would block Chatwoot from framing it, so the
    // global entry below excludes /embed and /embed/* with a negative
    // lookahead (no reliance on header merge order). The page also sends no
    // Referer, so a conversation URL never leaks to the panel's requests.
    const embedHeaders = [
      ...sharedSecurityHeaders,
      {
        key: "Referrer-Policy",
        value: "no-referrer",
      },
    ];

    return [
      {
        source: "/((?!embed(?:/|$)).*)",
        headers: [
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          ...sharedSecurityHeaders,
        ],
      },
      { source: "/embed", headers: embedHeaders },
      { source: "/embed/:path*", headers: embedHeaders },
      // Phase 87 review WR-01: the driver trip URL carries the bearer trip token, so no
      // driver page sends a Referer (the Help page, Chatwoot and analytics never see it).
      // Listed after the global entry, so this Referrer-Policy wins for /driver/*.
      // Phase 98 (D-16): stop marks store the phone position; same origin only. Listed after the
      // global entry, so the Permissions-Policy below wins for /driver/* and no other path changes.
      {
        source: "/driver/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
        ],
      },
      // Phase 94 (D-09, DCAB-12, T-94-38/40): the cabinet service worker is never served stale (a fix ships on the
      // next load) and has the JavaScript content type. No Service-Worker-Allowed header: the scope stays /driver/.
      {
        source: "/driver/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
      {
        source: "/driver/manifest.webmanifest",
        headers: [{ key: "Content-Type", value: "application/manifest+json" }],
      },
      // Phase 89 (T-89-05): the manage URL carries the guest's bearer token, so no manage page
      // sends a Referer and none is cached. Unprefixed (EN) plus each of the six locale prefixes.
      // Listed after the global entry so these values win; X-Frame-Options stays DENY.
      {
        source: "/manage/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
      {
        source: "/:locale(ru|es|fr|ar|hi|zh|zh-hant)/manage/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
      // Phase 92 (QUOTE-02, T-92-11/12): the quote URL carries the client's bearer token. Same
      // locale alternation as the manage rule (zh-hant included). Not cached, no Referer, and
      // noindex via header; robots.txt gets no /quote rule, because a blocked page cannot be
      // fetched and so its noindex could never be read.
      {
        source: "/quote/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: "/:locale(ru|es|fr|ar|hi|zh|zh-hant)/quote/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // Phase 104 (plan 104-12, T-104-47): SITE_NOINDEX is set only in the staging project
      // prestigo-staging, never in prestigo-site. robots.txt is not used for this, because a page
      // that may not be fetched cannot show its noindex. Only the exact value 1 counts.
      ...(process.env.SITE_NOINDEX === "1"
        ? [{ source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }]
        : []),
    ];
  },
};

export default withNextIntl(withMDX(nextConfig));
