'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocale, useTranslations } from 'next-intl'
import { Link, usePathname } from '@/i18n/routing'

/**
 * Seasonal gift: a champagne-gold box with a red satin bow, hanging on a ribbon
 * from the header's gift ribbon (.holiday-ribbon in Nav.tsx). It swings like a
 * pendulum when the page scrolls (damped spring; static for
 * prefers-reduced-motion). Clicking the box opens a dialog with the promo code
 * the admin flagged "Site gift" (promo_codes.show_in_gift, /api/holiday-gift).
 *
 * Hidden when: no gift code is set / it expired (API returns null), on the
 * booking flow (/book), and for good once the visitor has copied that code
 * (localStorage, per code — a new code shows the gift again).
 *
 * The svg's top-centre is the hanging point; the parent places it on the
 * header's bottom edge.
 */

interface GiftCode {
  code: string
  discountPct: number
  expiryDate: string | null
}

const CLAIMED_PREFIX = 'prestigo_gift_claimed:'

function isClaimed(code: string) {
  try {
    return localStorage.getItem(CLAIMED_PREFIX + code) === '1'
  } catch {
    return false
  }
}

function markClaimed(code: string) {
  try {
    localStorage.setItem(CLAIMED_PREFIX + code, '1')
  } catch {
    // storage blocked: the gift just hides for this page view
  }
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Fallback for browsers without async clipboard permission.
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    document.body.removeChild(ta)
    return ok
  }
}

const BOW = { cx: 60, cy: 88 }

export default function HolidayGift({ className = '' }: { className?: string }) {
  const pathname = usePathname()
  const path = pathname ?? ''
  const onBookingPage = path === '/book' || path.startsWith('/book/')
  const [gift, setGift] = useState<GiftCode | null>(null)
  const [hidden, setHidden] = useState(false)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch('/api/holiday-gift')
      .then(r => (r.ok ? r.json() : null))
      .then((json: { gift: GiftCode | null } | null) => {
        if (cancelled || !json?.gift) return
        if (isClaimed(json.gift.code)) setHidden(true)
        setGift(json.gift)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const close = useCallback(
    (claimed: boolean) => {
      setOpen(false)
      if (claimed) setHidden(true)
    },
    [],
  )

  if (!gift || hidden || onBookingPage) return null

  return (
    <>
      <HangingGift className={className} onOpen={() => setOpen(true)} />
      {open && <GiftDialog gift={gift} onClose={close} />}
    </>
  )
}

function HangingGift({ className, onOpen }: { className: string; onOpen: () => void }) {
  const t = useTranslations('HolidayGift')
  const swingRef = useRef<HTMLDivElement>(null)
  // Unique SVG ids: Nav renders two gifts (mobile + desktop) and one is display:none,
  // so shared ids would point the visible gift at hidden gradients (renders blank).
  const uid = useId().replace(/:/g, '')

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const el = swingRef.current
    if (!el) return

    let angle = 0 // degrees
    let velocity = 0
    let lastY = window.scrollY
    let raf = 0

    const step = () => {
      // damped spring back to hanging straight down
      velocity += -0.035 * angle
      velocity *= 0.95
      angle = Math.max(-28, Math.min(28, angle + velocity))
      el.style.transform = `rotate(${angle.toFixed(2)}deg)`
      if (Math.abs(angle) < 0.05 && Math.abs(velocity) < 0.02) {
        angle = 0
        velocity = 0
        el.style.transform = 'rotate(0deg)'
        raf = 0
        return
      }
      raf = requestAnimationFrame(step)
    }

    const onScroll = () => {
      const y = window.scrollY
      const dy = y - lastY
      lastY = y
      // Scrolling down drags the content up, so the gift lags and kicks sideways.
      velocity += Math.max(-3, Math.min(3, dy * 0.04))
      if (!raf) raf = requestAnimationFrame(step)
    }

    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(raf)
    }
  }, [])

  return (
    <div
      ref={swingRef}
      className={`pointer-events-none select-none origin-top will-change-transform ${className}`}
    >
      {/* Click target covers the box + bow only (the hanging ribbon stays click-through). */}
      <button
        type="button"
        onClick={onOpen}
        aria-label={t('openAria')}
        className="pointer-events-auto absolute start-0 end-0 bottom-0 top-[36%] cursor-pointer rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--copper)]"
      >
        {/* Visible call to action next to the box; part of the same button (clicking it opens the gift too). */}
        <span
          aria-hidden="true"
          className="holiday-gift-label absolute left-1/2 top-full mt-1.5 inline-flex items-center gap-1 whitespace-nowrap border border-copper/70 bg-anthracite/90 px-2 py-1 font-body text-[9px] md:text-[10px] uppercase tracking-[0.18em] text-copper-light shadow-lg"
        >
          <span>↑</span>
          {t('tapLabel')}
        </span>
      </button>
      <svg viewBox="0 0 120 190" aria-hidden="true" focusable="false" className="block w-full h-auto">
        <defs>
          <linearGradient id={`hg-satin-dark-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#5E0815" />
            <stop offset="0.42" stopColor="#A3162B" />
            <stop offset="0.55" stopColor="#D23A50" />
            <stop offset="1" stopColor="#6E0A19" />
          </linearGradient>
          <linearGradient id={`hg-satin-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#7A0D1F" />
            <stop offset="0.45" stopColor="#C02239" />
            <stop offset="0.58" stopColor="#E8596C" />
            <stop offset="1" stopColor="#85111F" />
          </linearGradient>
          <linearGradient id={`hg-satin-light-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#8E1226" />
            <stop offset="0.45" stopColor="#D52E46" />
            <stop offset="0.6" stopColor="#F58A98" />
            <stop offset="1" stopColor="#9A1529" />
          </linearGradient>
          <linearGradient id={`hg-ribbon-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#7A0D1F" />
            <stop offset="0.5" stopColor="#C42940" />
            <stop offset="1" stopColor="#7A0D1F" />
          </linearGradient>
          <linearGradient id={`hg-box-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#F1E4C3" />
            <stop offset="0.45" stopColor="#D6BC86" />
            <stop offset="1" stopColor="#9C7F4C" />
          </linearGradient>
          <linearGradient id={`hg-lid-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#F4E9CE" />
            <stop offset="1" stopColor="#C9AD76" />
          </linearGradient>
          {/* silk: deep red with a lit upper edge, loops lie horizontally */}
          <linearGradient id={`hg-silk-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#E85A6E" />
            <stop offset="0.3" stopColor="#C42940" />
            <stop offset="0.7" stopColor="#8E1226" />
            <stop offset="1" stopColor="#5E0815" />
          </linearGradient>
          {/* moving sheen band (animated by .holiday-bow-sheen) */}
          <linearGradient id={`hg-sheen-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#FFFFFF" stopOpacity="0" />
            <stop offset="0.5" stopColor="#FFE9EC" stopOpacity="0.75" />
            <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
          </linearGradient>
          <clipPath id={`hg-bow-clip-${uid}`}>
            <path d="M60 88 C44 70 8 60 4 78 C1 95 30 103 60 88 Z" />
            <path d="M60 88 C76 70 112 60 116 78 C119 95 90 103 60 88 Z" />
            <rect x="53" y="80" width="14" height="16" rx="5" />
          </clipPath>
          <radialGradient id={`hg-knot-${uid}`} cx="0.4" cy="0.35" r="0.7">
            <stop offset="0" stopColor="#F27D8E" />
            <stop offset="0.5" stopColor="#C42940" />
            <stop offset="1" stopColor="#7A0D1F" />
          </radialGradient>
          <filter id={`hg-shadow-${uid}`} x="-30%" y="-10%" width="160%" height="130%">
            <feDropShadow dx="0" dy="5" stdDeviation="4" floodColor="#000" floodOpacity="0.5" />
          </filter>
        </defs>

        <g filter={`url(#hg-shadow-${uid})`}>
          {/* hanging ribbon from the header down to the bow */}
          <rect x="56" y="0" width="8" height={BOW.cy} fill={`url(#hg-ribbon-${uid})`} />
          <path d="M56 0 V86 M64 0 V86" stroke="#BFA06A" strokeWidth="0.8" />

          {/* box body */}
          <rect x="18" y="104" width="84" height="80" rx="3" fill={`url(#hg-box-${uid})`} stroke="#8A6E3E" strokeWidth="0.8" />
          {/* lid */}
          <rect x="12" y="92" width="96" height="18" rx="3" fill={`url(#hg-lid-${uid})`} stroke="#8A6E3E" strokeWidth="0.8" />
          <rect x="12" y="108" width="96" height="3" fill="#000" fillOpacity="0.12" />

          {/* red ribbon around the box */}
          <rect x="53" y="92" width="14" height="92" fill={`url(#hg-ribbon-${uid})`} />
          <rect x="18" y="136" width="84" height="12" fill={`url(#hg-ribbon-${uid})`} />
          <path d="M53 92 V184 M67 92 V184 M18 136 H102 M18 148 H102" stroke="#BFA06A" strokeWidth="0.7" />

          {/* wide silk bow across the lid: two long loops, notched tails, knot */}
          <g className="holiday-bow-tails" stroke="#BFA06A" strokeWidth="0.6" strokeLinejoin="round">
            <path d="M57 93 C48 106 42 120 30 138 L39 135 L42 145 C50 126 58 110 63 95 Z" fill={`url(#hg-satin-${uid})`} />
            <path d="M63 93 C72 106 78 120 90 138 L81 135 L78 145 C70 126 62 110 57 95 Z" fill={`url(#hg-satin-${uid})`} />
          </g>
          <g className="holiday-bow-loop-l">
            <path d="M60 88 C44 70 8 60 4 78 C1 95 30 103 60 88 Z" fill={`url(#hg-silk-${uid})`} stroke="#BFA06A" strokeWidth="0.6" />
            <path d="M58 87 C46 78 22 72 15 80 C12 88 34 94 58 87 Z" fill="#4A0610" fillOpacity="0.45" />
            <path d="M10 73 C24 65 42 71 54 82" fill="none" stroke="#FFC9D1" strokeOpacity="0.55" strokeWidth="1.3" strokeLinecap="round" />
          </g>
          <g className="holiday-bow-loop-r">
            <path d="M60 88 C76 70 112 60 116 78 C119 95 90 103 60 88 Z" fill={`url(#hg-silk-${uid})`} stroke="#BFA06A" strokeWidth="0.6" />
            <path d="M62 87 C74 78 98 72 105 80 C108 88 86 94 62 87 Z" fill="#4A0610" fillOpacity="0.45" />
            <path d="M110 73 C96 65 78 71 66 82" fill="none" stroke="#FFC9D1" strokeOpacity="0.45" strokeWidth="1.3" strokeLinecap="round" />
          </g>
          <rect x="53" y="80" width="14" height="16" rx="5" fill={`url(#hg-knot-${uid})`} stroke="#BFA06A" strokeOpacity="0.8" strokeWidth="0.7" />
          <path d="M56 84 C59 86 61 86 64 84 M56 92 C59 90 61 90 64 92" fill="none" stroke="#5E0815" strokeOpacity="0.5" strokeWidth="0.8" />
          {/* silk sheen sweeping across loops + knot */}
          <g clipPath={`url(#hg-bow-clip-${uid})`}>
            <rect className="holiday-bow-sheen" x="-30" y="56" width="26" height="50" fill={`url(#hg-sheen-${uid})`} transform="skewX(-20)" />
          </g>
        </g>
      </svg>
    </div>
  )
}

function GiftDialog({ gift, onClose }: { gift: GiftCode; onClose: (claimed: boolean) => void }) {
  const t = useTranslations('HolidayGift')
  const locale = useLocale()
  const [copied, setCopied] = useState(false)
  const copiedRef = useRef(false)
  const copyRef = useRef<HTMLButtonElement>(null)

  const date = gift.expiryDate
    ? new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
        new Date(`${gift.expiryDate}T00:00:00Z`),
      )
    : null
  const pct = Number.isInteger(gift.discountPct) ? String(gift.discountPct) : gift.discountPct.toFixed(1)

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null
    copyRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose(copiedRef.current)
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      previouslyFocused?.focus?.()
    }
  }, [onClose])

  const onCopy = async () => {
    // Even if the clipboard is blocked the code is on screen, so count it as taken.
    await copyText(gift.code)
    markClaimed(gift.code)
    copiedRef.current = true
    setCopied(true)
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={e => {
        if (e.target === e.currentTarget) onClose(copied)
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="holiday-gift-title"
        className="relative w-full max-w-sm bg-anthracite border border-copper/60 px-7 pt-9 pb-7 text-center shadow-2xl"
      >
        <button
          type="button"
          onClick={() => onClose(copied)}
          aria-label={t('close')}
          className="absolute top-2 end-2 w-10 h-10 flex items-center justify-center text-warmgrey hover:text-offwhite text-xl leading-none"
        >
          ×
        </button>
        <p className="font-body text-[10px] tracking-[0.35em] uppercase text-copper mb-3" aria-hidden="true">
          ✦ ✦ ✦
        </p>
        <h2 id="holiday-gift-title" className="font-display text-3xl text-offwhite mb-4">
          {t('title')}
        </h2>
        <p className="font-body font-light text-sm leading-relaxed text-offwhite/90 mb-6">
          {date ? t('bodyUntil', { pct, date }) : t('bodyNoDate', { pct })}
        </p>
        <p className="font-body text-[10px] tracking-[0.3em] uppercase text-warmgrey mb-2">{t('codeLabel')}</p>
        <div className="border border-dashed border-copper/70 py-3 mb-4 font-body text-xl tracking-[0.3em] text-copper select-all">
          {gift.code}
        </div>
        <button
          ref={copyRef}
          type="button"
          onClick={onCopy}
          className="w-full min-h-[44px] bg-copper text-anthracite font-body text-[11px] tracking-[0.25em] uppercase hover:opacity-90 transition-opacity"
          aria-live="polite"
        >
          {copied ? `✓ ${t('copied')}` : t('copy')}
        </button>
        <p className="font-body font-light text-xs text-warmgrey mt-4">{t('hint')}</p>
        {copied && (
          <Link
            href="/book"
            onClick={() => onClose(true)}
            className="inline-block mt-4 font-body text-[11px] tracking-[0.25em] uppercase text-offwhite underline underline-offset-4 decoration-copper hover:text-copper"
          >
            {t('book')}
          </Link>
        )}
      </div>
    </div>,
    document.body,
  )
}
