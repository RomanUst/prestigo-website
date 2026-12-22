import { Fraunces, Inter } from 'next/font/google'
import { NextIntlClientProvider } from 'next-intl'
import { getLocale, getMessages, getTranslations } from 'next-intl/server'
import '../app/globals.css'
import GoogleAnalytics from '@/components/GoogleAnalytics'
import AnalyticsPageView from '@/components/AnalyticsPageView'
import Clarity from '@/components/Clarity'
import MetaPixel from '@/components/MetaPixel'
import OpenAiAdsPixel from '@/components/OpenAiAdsPixel'
import CookieBanner from '@/components/CookieBanner'
import EngagementTracker from '@/components/EngagementTracker'

// Display serif — Fraunces. High-contrast "old-style" cut with soft terminals,
// closest freely-hostable match to the Canela/Ogg look in the design references.
// Keeps the CSS var name --font-cormorant so the 500+ existing var() references
// need no changes. Optical-size axis exposed so display headings can request the
// delicate display cut (opsz 144) while body-sized serif stays readable.
const fraunces = Fraunces({
  variable: '--font-cormorant',
  subsets: ['latin'],
  style: ['normal', 'italic'],
  axes: ['opsz', 'SOFT'],
  display: 'swap',
})

// Body / UI grotesque — Inter (free stand-in for PP Neue Montreal until a
// licensed .woff2 is self-hosted via next/font/local). Keeps var --font-montserrat.
const inter = Inter({
  variable: '--font-montserrat',
  subsets: ['latin'],
  weight: ['300', '400', '500', '600'],
  display: 'swap',
})

// Non-Latin scripts (ar, hi, zh, zh-hant) render through the browser's system fonts as fallbacks of Inter and
// Fraunces. The Phase 73 Noto loaders were removed on 2026-11-30: their CSS variables were never referenced by any
// font-family, so no Noto face ever loaded on any locale (checked on /zh and /ar in production), while their
// @font-face rules (309 KB, 303 of them for Noto Sans SC) shipped in the CSS of every page.

// The site-wide English default metadata lives in lib/site-metadata.ts
// (Phase 75, Plan 31) so generateMetadata functions and unit tests can import
// it without this module's next/font + globals.css graph. Re-exported here so
// app/(internal)/layout.tsx keeps its existing import unchanged.
export { siteMetadata } from '@/lib/site-metadata'

// No headers()/cookies() read here on purpose: any dynamic API in the root
// layout opts the ENTIRE route tree into dynamic rendering, defeating the
// revalidate/force-static directives on the marketing pages below. The CSP
// nonce for dynamic routes is propagated automatically by Next.js from the
// Content-Security-Policy request header set in middleware — it reaches the
// analytics <Script> components without any manual prop wiring.
//
// Shared chrome for BOTH root layouts (app/[locale]/layout.tsx and
// app/(internal)/layout.tsx) so /admin and /driver chrome stays provably
// byte-for-byte identical to the localized public chrome (RESEARCH.md
// Pitfall 3 — extract once, don't hand-copy).
export default async function SiteChrome({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const locale = await getLocale()
  const messages = await getMessages()
  const t = await getTranslations('Common')

  return (
    <>
      <head>
        {/* Hero image LCP preload is handled by <Image priority fetchPriority="high">
            in Hero.tsx — Next.js auto-generates a preload with the correct
            /_next/image srcset that the browser actually requests.
            A manual preload here would target /photohero.avif (raw) while
            <Image> loads /_next/image?url=... causing a wasted preload. */}
        {/* Fonts are self-hosted via next/font — no Google Fonts connections needed. */}
        <link rel="preconnect" href="https://www.googletagmanager.com" />
        <link rel="dns-prefetch" href="https://www.googletagmanager.com" />
        <link rel="dns-prefetch" href="https://www.google-analytics.com" />
        <link rel="preconnect" href="https://connect.facebook.net" />
        <link rel="dns-prefetch" href="https://connect.facebook.net" />
        <link rel="dns-prefetch" href="https://www.facebook.com" />
        <link rel="dns-prefetch" href="https://www.clarity.ms" />
      </head>
      <body className={`${fraunces.variable} ${inter.variable}`}>
        <NextIntlClientProvider locale={locale} messages={messages}>
          <a href="#main-content" className="skip-link btn-primary">
            {t('skipToContent')}
          </a>
          {children}
          <GoogleAnalytics />
          <AnalyticsPageView />
          <Clarity />
          <MetaPixel />
          <OpenAiAdsPixel />
          <CookieBanner />
          <EngagementTracker />
        </NextIntlClientProvider>
      </body>
    </>
  )
}
