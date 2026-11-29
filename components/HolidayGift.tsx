'use client'

import { useEffect, useRef } from 'react'

/**
 * Seasonal decoration: a champagne-gold gift box with a red satin bow, hanging
 * on a ribbon from the header's gift ribbon (.holiday-ribbon in Nav.tsx). It
 * swings like a pendulum when the page scrolls and settles back (damped
 * spring); no motion at all for prefers-reduced-motion.
 * Decorative only: aria-hidden, pointer-events:none. Remove the <HolidayGift />
 * wrapper + .holiday-ribbon in Nav.tsx after the holidays.
 *
 * The svg's top-centre is the hanging point; the parent places it on the
 * header's bottom edge.
 */

const BOW = { cx: 60, cy: 86 }

/** One folded ribbon loop pointing "up" from the centre, before rotation. */
function loopPath(length: number, width: number) {
  const w = width / 2
  return `M0 0 C ${-w} ${-length * 0.28} ${-w * 1.05} ${-length} 0 ${-length} C ${w * 1.05} ${-length} ${w} ${-length * 0.28} 0 0 Z`
}

const RINGS = [
  { angles: [-140, -100, -60, -20, 20, 60, 100, 140], length: 30, width: 21, fill: 'url(#hg-satin-dark)' },
  { angles: [-120, -80, -40, 0, 40, 80, 120], length: 24, width: 18, fill: 'url(#hg-satin)' },
  { angles: [-60, -20, 20, 60], length: 15, width: 14, fill: 'url(#hg-satin-light)' },
]

export default function HolidayGift({ className = '' }: { className?: string }) {
  const swingRef = useRef<HTMLDivElement>(null)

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
      aria-hidden="true"
      className={`pointer-events-none select-none origin-top will-change-transform ${className}`}
    >
      <svg viewBox="0 0 120 190" focusable="false" className="block w-full h-auto">
        <defs>
          <linearGradient id="hg-satin-dark" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#5E0815" />
            <stop offset="0.42" stopColor="#A3162B" />
            <stop offset="0.55" stopColor="#D23A50" />
            <stop offset="1" stopColor="#6E0A19" />
          </linearGradient>
          <linearGradient id="hg-satin" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#7A0D1F" />
            <stop offset="0.45" stopColor="#C02239" />
            <stop offset="0.58" stopColor="#E8596C" />
            <stop offset="1" stopColor="#85111F" />
          </linearGradient>
          <linearGradient id="hg-satin-light" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#8E1226" />
            <stop offset="0.45" stopColor="#D52E46" />
            <stop offset="0.6" stopColor="#F58A98" />
            <stop offset="1" stopColor="#9A1529" />
          </linearGradient>
          <linearGradient id="hg-ribbon" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#7A0D1F" />
            <stop offset="0.5" stopColor="#C42940" />
            <stop offset="1" stopColor="#7A0D1F" />
          </linearGradient>
          <linearGradient id="hg-box" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#F1E4C3" />
            <stop offset="0.45" stopColor="#D6BC86" />
            <stop offset="1" stopColor="#9C7F4C" />
          </linearGradient>
          <linearGradient id="hg-lid" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#F4E9CE" />
            <stop offset="1" stopColor="#C9AD76" />
          </linearGradient>
          <radialGradient id="hg-knot" cx="0.4" cy="0.35" r="0.7">
            <stop offset="0" stopColor="#F27D8E" />
            <stop offset="0.5" stopColor="#C42940" />
            <stop offset="1" stopColor="#7A0D1F" />
          </radialGradient>
          <filter id="hg-shadow" x="-30%" y="-10%" width="160%" height="130%">
            <feDropShadow dx="0" dy="5" stdDeviation="4" floodColor="#000" floodOpacity="0.5" />
          </filter>
        </defs>

        <g filter="url(#hg-shadow)">
          {/* hanging ribbon from the header down to the bow */}
          <rect x="56" y="0" width="8" height={BOW.cy} fill="url(#hg-ribbon)" />
          <path d="M56 0 V86 M64 0 V86" stroke="#BFA06A" strokeWidth="0.8" />

          {/* box body */}
          <rect x="18" y="104" width="84" height="80" rx="3" fill="url(#hg-box)" stroke="#8A6E3E" strokeWidth="0.8" />
          {/* lid */}
          <rect x="12" y="92" width="96" height="18" rx="3" fill="url(#hg-lid)" stroke="#8A6E3E" strokeWidth="0.8" />
          <rect x="12" y="108" width="96" height="3" fill="#000" fillOpacity="0.12" />

          {/* red ribbon around the box */}
          <rect x="53" y="92" width="14" height="92" fill="url(#hg-ribbon)" />
          <rect x="18" y="136" width="84" height="12" fill="url(#hg-ribbon)" />
          <path d="M53 92 V184 M67 92 V184 M18 136 H102 M18 148 H102" stroke="#BFA06A" strokeWidth="0.7" />

          {/* bow tails draping over the lid */}
          <path d="M56 92 C46 100 36 104 28 118 L36 116 L38 124 C44 110 52 104 62 96 Z" fill="url(#hg-satin)" stroke="#BFA06A" strokeWidth="0.6" />
          <path d="M64 92 C74 100 84 104 92 118 L84 116 L82 124 C76 110 68 104 58 96 Z" fill="url(#hg-satin)" stroke="#BFA06A" strokeWidth="0.6" />

          {/* bow loops on top of the lid */}
          {RINGS.map((ring, ri) =>
            ring.angles.map((a) => (
              <g key={`${ri}-${a}`} transform={`translate(${BOW.cx} ${BOW.cy}) rotate(${a})`}>
                <path d={loopPath(ring.length, ring.width)} fill={ring.fill} stroke="#BFA06A" strokeOpacity="0.5" strokeWidth="0.6" />
                <path
                  d={loopPath(ring.length * 0.62, ring.width * 0.5)}
                  transform={`translate(0 ${-ring.length * 0.34})`}
                  fill="#4A0610"
                  fillOpacity="0.4"
                />
              </g>
            )),
          )}
          <circle cx={BOW.cx} cy={BOW.cy} r="7" fill="url(#hg-knot)" stroke="#BFA06A" strokeOpacity="0.7" strokeWidth="0.7" />
        </g>
      </svg>
    </div>
  )
}
