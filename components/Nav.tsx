'use client'

import HolidayGift from '@/components/HolidayGift'
import { useState, useEffect, useRef } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Link, usePathname } from '@/i18n/routing'
import type { User } from '@supabase/supabase-js'
import { customerSignOut } from '@/app/[locale]/login/actions'
import LocaleSwitcher from '@/components/LocaleSwitcher'

// Static href map for the 6 nav items — hrefs are routes, not translatable
// copy, and stay in code. Labels come from messages/en.json Nav.items
// (Task 1 convention: ordered UI lists are JSON arrays, index-paired here
// with this static href list).
const NAV_LINKS: ReadonlyArray<{ href: string; isNew?: boolean }> = [
  { href: '/services' },
  { href: '/fleet' },
  { href: '/routes' },
  { href: '/book/multi-day', isNew: true },
  { href: '/corporate' },
  { href: '/contact' },
]

// T-77-20: sign-out is a Server Action + soft navigation, so an already-open
// chat widget would survive in memory. Reset it (no-op when never opened —
// nothing third-party is loaded or imported here).
function resetChatWidgetOnSignOut(): void {
  try {
    window.$chatwoot?.reset?.()
  } catch {
    // Never block sign-out on the widget.
  }
}

export default function Nav() {
  const t = useTranslations('Nav')
  const locale = useLocale()
  const navItems = t.raw('items') as string[]
  const [scrolled, setScrolled] = useState(false)
  const [open, setOpen] = useState(false)
  const [user, setUser] = useState<User | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const pathname = usePathname()
  const dropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40)
    window.addEventListener('scroll', onScroll)
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // Auth state subscription — client-side only (D-09: no server auth call)
  // WR-06: eagerly call getUser() to avoid "Sign in" flash for authenticated
  // users — onAuthStateChange fires asynchronously after mount, so without
  // the initial getUser() call an authenticated user sees the guest button
  // for one or more frames before the subscription fires.
  // The browser client is created in the effect, not during render: Nav is
  // prerendered on every static page (see lib/supabase/browser.ts).
  // The Supabase client (~230 KB of JavaScript) is imported on demand after the page has hydrated, not with the page
  // (PageSpeed 2026-11-30: home page JavaScript, Speed Index 6.2 s on mobile). The sign-in state appears a moment
  // later; the guest button is the server-rendered default anyway.
  useEffect(() => {
    let active = true
    let unsubscribe: (() => void) | null = null
    const load = () => {
      import('@/lib/supabase/browser').then(({ createBrowserSupabase }) => {
        if (!active) return
        const supabase = createBrowserSupabase()
        supabase.auth.getUser().then(({ data: { user } }) => {
          if (active) setUser(user)
        })
        const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
          if (!active) return
          setUser(session?.user ?? null)
        })
        unsubscribe = () => sub.subscription.unsubscribe()
      })
    }
    load()
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [])

  // Close dropdown on navigation
  useEffect(() => {
    setMenuOpen(false)
  }, [pathname])

  // Close dropdown on outside click
  useEffect(() => {
    if (!menuOpen) return
    const handler = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [menuOpen])

  // Close dropdown on Escape key
  useEffect(() => {
    if (!menuOpen) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false)
      }
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [menuOpen])

  // WR-02: Arrow-key navigation for the ARIA menu role
  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      dropdownRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []
    )
    if (!items.length) return
    const idx = items.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      items[(idx + 1) % items.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      items[(idx - 1 + items.length) % items.length]?.focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      items[0]?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      items[items.length - 1]?.focus()
    }
  }

  return (
    <nav
      className={`fixed top-0 start-0 end-0 z-50 transition-all duration-500 bg-anthracite/95 backdrop-blur-sm ${
        scrolled ? 'border-b border-anthracite-light' : ''
      }`}
    >
      {/* Seasonal gift ribbon along the header's bottom edge (holds the bow). */}
      <div aria-hidden="true" className="holiday-ribbon pointer-events-none absolute inset-x-0 bottom-0 h-[6px]" />
      <div className="max-w-7xl mx-auto px-6 md:px-12 h-16 flex items-center justify-between">

        {/* Wordmark + seasonal gift (the gift sits outside the home link so
            clicking it opens the gift dialog instead of navigating). */}
        <div className="flex items-center h-16">
          {/* Wordmark */}
          <Link href="/" className="wordmark tracking-[0.6em] inline-flex items-center h-16" aria-label={t('homeAriaLabel')}>
            <span className="wordmark-presti">PRESTI</span>
            <span className="wordmark-go">GO</span>
          </Link>
          {/* Seasonal gift hanging from the header ribbon (.holiday-ribbon);
              swings on scroll. Its top-centre is the hanging point. */}
          <div className="relative self-stretch w-20 md:w-28 ms-8 md:ms-20 shrink-0 xl:hidden">
            <HolidayGift className="absolute start-0 top-[calc(100%-4px)] w-20 md:w-28" />
          </div>
        </div>

        {/* Desktop links */}
        {/* Full header only from xl (1280px): the link row + locale switcher +
            auth + Book CTA needs ~1100px in EN and ~1270px in RU, so below xl
            the burger menu is used (it overflowed on tablets/small laptops). */}
        <div className="hidden xl:flex items-center gap-8 self-stretch">
          {NAV_LINKS.map((link, i) => (
            <Link
              key={link.href}
              href={link.href}
              className={`font-body font-light text-[10px] tracking-[0.2em] uppercase transition-colors flex items-center gap-2 ${
                pathname === link.href ? 'text-offwhite' : 'text-warmgrey hover:text-offwhite'
              }`}
            >
              {navItems[i]}
              {link.isNew && (
                <span className="font-body font-light text-[9px] tracking-[0.14em] uppercase px-1.5 py-0.5 border border-copper/60 text-copper-light leading-none">{t('new')}</span>
              )}
            </Link>
          ))}

          {/* Auth affordance + Book now wrapper */}
          <div className="flex items-center gap-3 self-stretch">
            {/* UX-01: locale switcher — leftmost item, near the Book button (D-01) */}
            <LocaleSwitcher />

            {!user ? (
              /* NAV-01: Guest Sign in button */
              <Link
                href="/login"
                className="btn-ghost"
                style={{ padding: '10px 20px', fontSize: '10px' }}
              >
                {t('signIn')}
              </Link>
            ) : (
              /* NAV-02: Signed-in account trigger + dropdown */
              <div ref={dropdownRef} className="relative">
                <button
                  id="account-menu-trigger"
                  type="button"
                  aria-label={t('accountMenu')}
                  aria-expanded={menuOpen}
                  aria-haspopup="true"
                  aria-controls="account-menu"
                  onClick={() => setMenuOpen(!menuOpen)}
                  className="flex items-center gap-1.5 min-h-[44px]"
                >
                  {/* Initial circle */}
                  <span
                    style={{
                      width: '28px',
                      height: '28px',
                      borderRadius: '9999px',
                      background: 'var(--anthracite-mid)',
                      border: `1px solid var(--anthracite-light)`,
                      color: 'var(--offwhite)',
                      fontSize: '11px',
                      fontFamily: 'var(--font-montserrat)',
                      letterSpacing: '0.1em',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    {user.email?.[0]?.toUpperCase() ?? '?'}
                  </span>
                  {/* Chevron */}
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 12 12"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    aria-hidden="true"
                    style={{
                      color: 'var(--warmgrey)',
                      // CR-01 fix: this chevron path (M2 4l4 4 4-4) is
                      // horizontally symmetric about x=6, so it needs no
                      // RTL mirror — rotation reflects open/closed only.
                      transform: `rotate(${menuOpen ? 180 : 0}deg)`,
                      transition: 'transform 0.2s ease',
                    }}
                  >
                    <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>

                {/* Dropdown panel */}
                <div
                  id="account-menu"
                  role="menu"
                  aria-labelledby="account-menu-trigger"
                  onKeyDown={handleMenuKeyDown}
                  style={{
                    position: 'absolute',
                    insetInlineEnd: 0,
                    top: '100%',
                    marginTop: '8px',
                    minWidth: '160px',
                    background: 'var(--anthracite-mid)',
                    border: '1px solid var(--anthracite-light)',
                    borderRadius: '4px',
                    boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
                    padding: '8px',
                    opacity: menuOpen ? 1 : 0,
                    pointerEvents: menuOpen ? 'auto' : 'none',
                    transition: 'opacity 0.15s ease-out',
                  }}
                >
                  <Link
                    href="/account/trips"
                    role="menuitem"
                    onClick={() => setMenuOpen(false)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      padding: '12px 16px',
                      minHeight: '44px',
                      fontSize: '11px',
                      fontFamily: 'var(--font-montserrat)',
                      letterSpacing: '0.18em',
                      textTransform: 'uppercase',
                      color: 'var(--warmgrey)',
                      textDecoration: 'none',
                      transition: 'background 0.15s, color 0.15s',
                      borderRadius: '2px',
                    }}
                    onMouseEnter={e => {
                      e.currentTarget.style.background = 'rgba(255,255,255,0.04)'
                      e.currentTarget.style.color = 'var(--offwhite)'
                    }}
                    onMouseLeave={e => {
                      e.currentTarget.style.background = 'transparent'
                      e.currentTarget.style.color = 'var(--warmgrey)'
                    }}
                  >
                    {t('myTrips')}
                  </Link>
                  <Link
                    href="/account/profile"
                    role="menuitem"
                    onClick={() => setMenuOpen(false)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      padding: '12px 16px',
                      minHeight: '44px',
                      fontSize: '11px',
                      fontFamily: 'var(--font-montserrat)',
                      letterSpacing: '0.18em',
                      textTransform: 'uppercase',
                      color: 'var(--warmgrey)',
                      textDecoration: 'none',
                      transition: 'background 0.15s, color 0.15s',
                      borderRadius: '2px',
                    }}
                    onMouseEnter={e => {
                      e.currentTarget.style.background = 'rgba(255,255,255,0.04)'
                      e.currentTarget.style.color = 'var(--offwhite)'
                    }}
                    onMouseLeave={e => {
                      e.currentTarget.style.background = 'transparent'
                      e.currentTarget.style.color = 'var(--warmgrey)'
                    }}
                  >
                    {t('profile')}
                  </Link>
                  {/* Divider */}
                  <div style={{ height: '1px', background: 'var(--anthracite-light)', margin: '4px 8px' }} />
                  <form action={customerSignOut} onSubmit={resetChatWidgetOnSignOut}>
                    <button
                      type="submit"
                      role="menuitem"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        width: '100%',
                        padding: '12px 16px',
                        minHeight: '44px',
                        fontSize: '11px',
                        fontFamily: 'var(--font-montserrat)',
                        letterSpacing: '0.18em',
                        textTransform: 'uppercase',
                        color: 'var(--warmgrey)',
                        background: 'transparent',
                        border: 'none',
                        cursor: 'pointer',
                        textAlign: 'left',
                        transition: 'background 0.15s, color 0.15s',
                        borderRadius: '2px',
                      }}
                      onMouseEnter={e => {
                        e.currentTarget.style.background = 'rgba(255,255,255,0.04)'
                        e.currentTarget.style.color = 'var(--offwhite)'
                      }}
                      onMouseLeave={e => {
                        e.currentTarget.style.background = 'transparent'
                        e.currentTarget.style.color = 'var(--warmgrey)'
                      }}
                    >
                      {t('signOut')}
                    </button>
                  </form>
                </div>
              </div>
            )}

            {/* Desktop: the seasonal gift hangs from the ribbon under the Book CTA. */}
            <div className="relative self-stretch flex items-center">
              <Link href="/book" className="btn-primary" style={{ padding: '10px 24px', fontSize: '10px' }}>
                {t('bookNow')}
              </Link>
              <div className="absolute top-[calc(100%-4px)] left-1/2 -ms-14 w-28">
                <HolidayGift className="relative w-28" />
              </div>
            </div>
          </div>
        </div>

        {/* Mobile burger */}
        <button
          className="xl:hidden flex flex-col justify-center gap-[5px] p-3 -me-1 min-h-[44px] min-w-[44px]"
          onClick={() => setOpen(!open)}
          aria-label={t('menu')}
          aria-expanded={open}
        >
          <span className={`w-5 h-px bg-offwhite transition-all ${open ? 'rotate-45 translate-y-[6px]' : ''}`} />
          <span className={`w-5 h-px bg-offwhite transition-all ${open ? 'opacity-0' : ''}`} />
          <span className={`w-5 h-px bg-offwhite transition-all ${open ? '-rotate-45 -translate-y-[6px]' : ''}`} />
        </button>
      </div>

      {/* Mobile menu */}
      <div
        id="mobile-menu"
        aria-hidden={!open}
        className={`xl:hidden bg-anthracite-mid border-anthracite-light px-6 flex flex-col overflow-hidden transition-all duration-300 ease-out ${
          open ? 'max-h-[calc(100dvh-4rem)] overflow-y-auto py-4 border-t opacity-100' : 'max-h-0 py-0 opacity-0 pointer-events-none'
        }`}
      >
        {NAV_LINKS.map((link, i) => (
          <Link
            key={link.href}
            href={link.href}
            onClick={() => setOpen(false)}
            className={`font-body font-light text-[11px] tracking-[0.2em] uppercase transition-colors flex items-center gap-2 min-h-[44px] ${
              pathname === link.href ? 'text-offwhite' : 'text-warmgrey hover:text-offwhite'
            }`}
          >
            {navItems[i]}
            {link.isNew && (
              <span className="font-body font-light text-[9px] tracking-[0.14em] uppercase px-1.5 py-0.5 border border-copper/60 text-copper-light leading-none">{t('new')}</span>
            )}
          </Link>
        ))}

        {/* UX-01: locale switcher — mobile menu equivalent of the desktop mount (D-01) */}
        <div className="mt-2">
          <LocaleSwitcher variant="inline" />
        </div>

        {/* Mobile auth affordance */}
        {!user ? (
          /* NAV-01 mobile: full-width Sign in above Book now */
          <Link
            href="/login"
            className="btn-ghost text-center mt-2 mb-1"
            onClick={() => setOpen(false)}
          >
            {t('signIn')}
          </Link>
        ) : open ? (
          /* NAV-02 mobile: My trips, Profile, Sign out rows — only rendered when menu is open */
          <>
            <Link
              href="/account/trips"
              onClick={() => setOpen(false)}
              className="font-body font-light text-[11px] tracking-[0.2em] uppercase transition-colors text-warmgrey hover:text-offwhite min-h-[44px] flex items-center"
            >
              {t('myTrips')}
            </Link>
            <Link
              href="/account/profile"
              onClick={() => setOpen(false)}
              className="font-body font-light text-[11px] tracking-[0.2em] uppercase transition-colors text-warmgrey hover:text-offwhite min-h-[44px] flex items-center"
            >
              {t('profile')}
            </Link>
            <form action={customerSignOut} onSubmit={resetChatWidgetOnSignOut}>
              <button
                type="submit"
                className="font-body font-light text-[11px] tracking-[0.2em] uppercase transition-colors text-warmgrey hover:text-offwhite min-h-[44px] flex items-center w-full text-start bg-transparent border-none cursor-pointer"
              >
                {t('signOut')}
              </button>
            </form>
          </>
        ) : null}

        <Link href="/book" onClick={() => setOpen(false)} className="btn-primary text-center mt-3">
          {t('bookNow')}
        </Link>
      </div>
    </nav>
  )
}
