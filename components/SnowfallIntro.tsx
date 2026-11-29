'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'

/**
 * Seasonal intro: light snowfall over the page for ~13 s on every page —
 * on the first load and again after each client-side navigation (keyed by
 * pathname). Skipped entirely for visitors with prefers-reduced-motion.
 * Canvas is pointer-events:none, so the page stays fully clickable underneath,
 * and it starts after mount so it never competes with the LCP render.
 */

const SNOW_MS = 10_000 // new flakes spawn during this window
const FADE_MS = 3_000 // then the whole layer fades out
const TOTAL_MS = SNOW_MS + FADE_MS

interface Flake {
  x: number
  y: number
  r: number
  speed: number
  drift: number
  phase: number
  alpha: number
}

export default function SnowfallIntro() {
  const pathname = usePathname()
  // Remount per page so the snowfall restarts on every navigation.
  return <Snowfall key={pathname} />
}

function Snowfall() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [active, setActive] = useState(false)

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    setActive(true)
  }, [])

  useEffect(() => {
    if (!active) return
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    let w = 0
    let h = 0
    const resize = () => {
      w = window.innerWidth
      h = window.innerHeight
      canvas.width = w * dpr
      canvas.height = h * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    // Density scales with screen area; ~60 flakes on a phone, ~160 on desktop.
    const target = Math.round(Math.min(160, Math.max(60, (w * h) / 9000)))
    const makeFlake = (anywhere: boolean): Flake => {
      const r = 1 + Math.random() * 2.6
      return {
        x: Math.random() * w,
        y: anywhere ? Math.random() * h * -1 : -10,
        r,
        speed: 0.5 + r * 0.45 + Math.random() * 0.4,
        drift: 0.3 + Math.random() * 0.7,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.55 + Math.random() * 0.4,
      }
    }
    const flakes: Flake[] = Array.from({ length: target }, () => makeFlake(true))

    const start = performance.now()
    let last = start
    let raf = 0

    const tick = (now: number) => {
      const elapsed = now - start
      const dt = Math.min(48, now - last) / 16.67 // frames at 60 fps, clamped after tab switches
      last = now

      const layerAlpha = elapsed < SNOW_MS ? Math.min(1, elapsed / 800) : Math.max(0, 1 - (elapsed - SNOW_MS) / FADE_MS)

      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = '#ffffff'
      for (let i = flakes.length - 1; i >= 0; i--) {
        const f = flakes[i]
        f.y += f.speed * dt
        f.phase += 0.012 * dt
        f.x += Math.sin(f.phase) * f.drift * dt * 0.6
        if (f.y - f.r > h) {
          if (elapsed < SNOW_MS) flakes[i] = makeFlake(false)
          else flakes.splice(i, 1)
          continue
        }
        ctx.globalAlpha = f.alpha * layerAlpha
        ctx.beginPath()
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2)
        ctx.fill()
      }

      if (elapsed < TOTAL_MS && flakes.length > 0) {
        raf = requestAnimationFrame(tick)
      } else {
        setActive(false)
      }
    }
    raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
    }
  }, [active])

  if (!active) return null
  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        pointerEvents: 'none',
        zIndex: 9998,
      }}
    />
  )
}
