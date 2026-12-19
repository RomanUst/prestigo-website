// @vitest-environment node
/**
 * next-config-headers.test.ts — Phase 84 Plan 05 (PANEL-02)
 *
 * The Dashboard App page (/embed) must be frameable by Prestigo's Chatwoot
 * only, through CSP frame-ancestors set in middleware. X-Frame-Options: DENY
 * from next.config.ts would block that framing, so the global header entry is
 * restricted to every path EXCEPT /embed and /embed/*, and /embed gets its own
 * entry with every other security header and no X-Frame-Options.
 *
 * Sources are compiled with the same path-to-regexp Next uses for headers().
 * The live `curl -sI` in plan 84-09 is the behavioural proof against the real
 * deployment.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { pathToRegexp } = require('next/dist/compiled/path-to-regexp') as {
  pathToRegexp: (source: string) => RegExp
}

import nextConfig from '../next.config'
import { locales } from '@/i18n/locales'

interface HeaderEntry {
  source: string
  headers: { key: string; value: string }[]
}

async function loadEntries(): Promise<HeaderEntry[]> {
  const fn = (nextConfig as { headers?: () => Promise<HeaderEntry[]> }).headers
  expect(typeof fn).toBe('function')
  return fn!()
}

function matching(entries: HeaderEntry[], pathname: string): HeaderEntry[] {
  return entries.filter((e) => pathToRegexp(e.source).test(pathname))
}

function headerOf(entries: HeaderEntry[], key: string): string | undefined {
  const values = entries.flatMap((e) =>
    e.headers.filter((h) => h.key.toLowerCase() === key.toLowerCase()).map((h) => h.value),
  )
  return values.length ? values[values.length - 1] : undefined
}

describe('next.config.ts headers() — X-Frame-Options excluded for /embed', () => {
  it.each(['/embed', '/embed/chatwoot-dashboard', '/embed/a/b'])(
    '%s: no matching entry sets X-Frame-Options',
    async (pathname) => {
      const hit = matching(await loadEntries(), pathname)
      expect(hit.length).toBeGreaterThan(0)
      expect(headerOf(hit, 'X-Frame-Options')).toBeUndefined()
    },
  )

  it.each(['/', '/admin', '/embeddings', '/embedded-page', '/ru/fleet', '/ru/embed/chatwoot-dashboard', '/book'])(
    '%s: the DENY entry matches',
    async (pathname) => {
      const hit = matching(await loadEntries(), pathname)
      expect(headerOf(hit, 'X-Frame-Options')).toBe('DENY')
    },
  )

  it('keeps the other security headers on /embed with Referrer-Policy no-referrer', async () => {
    const entries = await loadEntries()
    const hit = matching(entries, '/embed/chatwoot-dashboard')
    const global = matching(entries, '/')
    expect(headerOf(hit, 'X-Content-Type-Options')).toBe('nosniff')
    expect(headerOf(hit, 'X-XSS-Protection')).toBe('0')
    expect(headerOf(hit, 'Referrer-Policy')).toBe('no-referrer')
    expect(headerOf(hit, 'Permissions-Policy')).toBe(headerOf(global, 'Permissions-Policy'))
    expect(headerOf(hit, 'Strict-Transport-Security')).toBe(
      headerOf(global, 'Strict-Transport-Security'),
    )
    expect(headerOf(hit, 'Strict-Transport-Security')).toBe(
      'max-age=63072000; includeSubDomains; preload',
    )
  })

  it('the global entry keeps its previous values for ordinary pages', async () => {
    const hit = matching(await loadEntries(), '/ru/fleet')
    expect(headerOf(hit, 'Referrer-Policy')).toBe('strict-origin-when-cross-origin')
    expect(headerOf(hit, 'X-Content-Type-Options')).toBe('nosniff')
  })

  // Phase 87 review WR-01: the trip URL carries the bearer trip token.
  it.each(['/driver/trip/a37b7885-a3bc-49c9-9418-d2d4bd7eeede', '/driver/trip/help'])(
    '%s: Referrer-Policy is no-referrer and X-Frame-Options stays DENY',
    async (pathname) => {
      const hit = matching(await loadEntries(), pathname)
      expect(headerOf(hit, 'Referrer-Policy')).toBe('no-referrer')
      expect(headerOf(hit, 'X-Frame-Options')).toBe('DENY')
    },
  )

  // Phase 89 (T-89-05): the manage URL carries the guest's bearer token.
  it.each([
    '/manage/tok',
    '/ru/manage/tok',
    '/es/manage/tok',
    '/fr/manage/tok',
    '/ar/manage/tok',
    '/hi/manage/tok',
    '/zh/manage/tok',
  ])('%s: Referrer-Policy is no-referrer, no-store, X-Frame-Options stays DENY', async (pathname) => {
    const hit = matching(await loadEntries(), pathname)
    expect(headerOf(hit, 'Referrer-Policy')).toBe('no-referrer')
    expect(headerOf(hit, 'Cache-Control')).toBe('no-store')
    expect(headerOf(hit, 'X-Frame-Options')).toBe('DENY')
  })

  it.each(['/managed', '/ru/book', '/blog/manage-your-booking'])(
    '%s: ordinary pages keep the global Referrer-Policy',
    async (pathname) => {
      const hit = matching(await loadEntries(), pathname)
      expect(headerOf(hit, 'Referrer-Policy')).toBe('strict-origin-when-cross-origin')
    },
  )

  // Phase 92 (QUOTE-02, T-92-11/12): the quote URL carries the bearer token. Paths are built from the
  // locale list so a locale missing from the header alternation fails here (B1).
  const QUOTE_PATHS = locales.map((l) => (l === 'en' ? '/quote/tok' : `/${l}/quote/tok`))

  it.each(QUOTE_PATHS)(
    '%s: no-referrer, no-store, noindex nofollow, X-Frame-Options stays DENY',
    async (pathname) => {
      const hit = matching(await loadEntries(), pathname)
      expect(headerOf(hit, 'Referrer-Policy')).toBe('no-referrer')
      expect(headerOf(hit, 'Cache-Control')).toBe('no-store')
      expect(headerOf(hit, 'X-Robots-Tag')).toBe('noindex, nofollow')
      expect(headerOf(hit, 'X-Frame-Options')).toBe('DENY')
    },
  )

  it('/zh-hant/quote/x is covered explicitly', async () => {
    const hit = matching(await loadEntries(), '/zh-hant/quote/x')
    expect(headerOf(hit, 'Referrer-Policy')).toBe('no-referrer')
    expect(headerOf(hit, 'Cache-Control')).toBe('no-store')
    expect(headerOf(hit, 'X-Robots-Tag')).toBe('noindex, nofollow')
  })

  it.each(['/quotes-info', '/zh-hant/routes/x', '/ru/quotes'])(
    '%s: ordinary pages keep the global Referrer-Policy and no noindex',
    async (pathname) => {
      const hit = matching(await loadEntries(), pathname)
      expect(headerOf(hit, 'Referrer-Policy')).toBe('strict-origin-when-cross-origin')
      expect(headerOf(hit, 'X-Robots-Tag')).toBeUndefined()
    },
  )

  it('public/robots.txt has no /quote rule (a blocked page cannot be read as noindex)', () => {
    const robots = readFileSync(join(process.cwd(), 'public', 'robots.txt'), 'utf8')
    expect(robots).not.toMatch(/\/quote/i)
  })
})

// Phase 98 plan 98-09 (D-16, RESEARCH R7, T-98-28): the driver's browser may read its position on the
// driver pages only (the stop marks). Every other path keeps geolocation denied.
describe('next.config.ts headers(): geolocation on the driver pages only (98-09)', () => {
  const DRIVER_POLICY = 'camera=(), microphone=(), geolocation=(self)'
  const DENIED_POLICY = 'camera=(), microphone=(), geolocation=()'

  it.each(['/driver/trip/abc', '/driver/rides', '/driver/trip/a37b7885-a3bc-49c9-9418-d2d4bd7eeede'])(
    '%s: Permissions-Policy allows geolocation for the same origin',
    async (pathname) => {
      const hit = matching(await loadEntries(), pathname)
      expect(headerOf(hit, 'Permissions-Policy')).toBe(DRIVER_POLICY)
    },
  )

  it.each(['/', '/embed', '/embed/chatwoot-dashboard', '/admin/bookings', '/ru/fleet', '/manage/tok', '/quote/tok', '/drivers', '/driver-guide'])(
    '%s: Permissions-Policy keeps geolocation denied',
    async (pathname) => {
      const hit = matching(await loadEntries(), pathname)
      expect(headerOf(hit, 'Permissions-Policy')).toBe(DENIED_POLICY)
    },
  )

  it('geolocation=(self) appears in exactly one entry and the global value still exists', async () => {
    const entries = await loadEntries()
    const withSelf = entries.filter((e) =>
      e.headers.some((h) => h.key === 'Permissions-Policy' && h.value.includes('geolocation=(self)')),
    )
    expect(withSelf.map((e) => e.source)).toEqual(['/driver/:path*'])
    expect(headerOf(matching(entries, '/'), 'Permissions-Policy')).toBe(DENIED_POLICY)
  })

  it('the /driver Referrer-Policy override is unchanged', async () => {
    const hit = matching(await loadEntries(), '/driver/trip/abc')
    expect(headerOf(hit, 'Referrer-Policy')).toBe('no-referrer')
    expect(headerOf(hit, 'X-Frame-Options')).toBe('DENY')
  })
})

// Phase 94 plan 94-08 (D-09, DCAB-12, T-94-38/40): the cabinet service worker is never served stale, has the
// right content type, and its scope is never widened beyond /driver/.
describe('next.config.ts headers(): driver service worker and manifest (94-08)', () => {
  it('/driver/sw.js is no-store, javascript, no-referrer', async () => {
    const hit = matching(await loadEntries(), '/driver/sw.js')
    expect(headerOf(hit, 'Cache-Control')).toBe('no-cache, no-store, must-revalidate')
    expect(headerOf(hit, 'Content-Type')).toBe('application/javascript; charset=utf-8')
    expect(headerOf(hit, 'Referrer-Policy')).toBe('no-referrer')
  })

  it('/driver/manifest.webmanifest is served as application/manifest+json', async () => {
    const hit = matching(await loadEntries(), '/driver/manifest.webmanifest')
    expect(headerOf(hit, 'Content-Type')).toBe('application/manifest+json')
  })

  it.each(['/driver/rides', '/driver/trip/help', '/admin', '/', '/ru/fleet'])(
    '%s gets neither the worker headers nor a manifest content type',
    async (pathname) => {
      const hit = matching(await loadEntries(), pathname)
      expect(headerOf(hit, 'Content-Type')).toBeUndefined()
    },
  )

  it('no entry sets Service-Worker-Allowed (the worker scope stays /driver/)', async () => {
    const entries = await loadEntries()
    const all = entries.flatMap((e) => e.headers.map((h) => h.key.toLowerCase()))
    expect(all).not.toContain('service-worker-allowed')
  })
})
