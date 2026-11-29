'use client'

import { useEffect, useRef, useState } from 'react'

/**
 * Seasonal snowfall over the whole site — continuous for as long as the page is
 * open (it keeps falling across client-side navigations). Skipped entirely for
 * visitors with prefers-reduced-motion. Canvas is pointer-events:none, so the
 * page stays fully clickable underneath; it starts after mount so it never
 * competes with the LCP render, and requestAnimationFrame pauses it in
 * background tabs. Remove <SnowfallIntro /> from app/[locale]/layout.tsx after
 * the holidays.
 */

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

      const layerAlpha = Math.min(1, elapsed / 800) // soft fade-in, then it just keeps snowing

      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = '#ffffff'
      for (let i = flakes.length - 1; i >= 0; i--) {
        const f = flakes[i]
        f.y += f.speed * dt
        f.phase += 0.012 * dt
        f.x += Math.sin(f.phase) * f.drift * dt * 0.6
        if (f.y - f.r > h) {
          flakes[i] = makeFlake(false)
          continue
        }
        ctx.globalAlpha = f.alpha * layerAlpha
        ctx.beginPath()
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2)
        ctx.fill()
      }

      raf = requestAnimationFrame(tick)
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
