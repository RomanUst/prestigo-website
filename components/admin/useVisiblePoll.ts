'use client'

import { useEffect, useRef } from 'react'

export const ADMIN_POLL_MS = 30_000

/**
 * Calls `tick` every `intervalMs` (30 s) while the tab is visible and the caller is not paused. A tick that falls
 * while the tab is hidden or the caller is paused is not lost: it runs once as soon as the tab is visible again or
 * the pause ends. Coming back online runs it too. It never calls `tick` on mount: the caller owns its first load.
 * A hidden tab makes no requests at all.
 */
export function useVisiblePoll(
  tick: () => void,
  opts: { enabled?: boolean; paused?: boolean; intervalMs?: number } = {},
): void {
  const { enabled = true, paused = false, intervalMs = ADMIN_POLL_MS } = opts

  const tickRef = useRef(tick)
  useEffect(() => {
    tickRef.current = tick
  })

  const pausedRef = useRef(paused)
  const missedRef = useRef(false)

  // Declared before the timer effect so a pause that ends in the same commit reads the current flag.
  useEffect(() => {
    pausedRef.current = paused
    if (!enabled) return
    if (!paused && missedRef.current && document.visibilityState === 'visible') {
      missedRef.current = false
      tickRef.current()
    }
  }, [paused, enabled])

  useEffect(() => {
    if (!enabled) return

    const canRun = () => document.visibilityState === 'visible' && !pausedRef.current

    const timer = setInterval(() => {
      if (canRun()) {
        missedRef.current = false
        tickRef.current()
      } else {
        missedRef.current = true
      }
    }, intervalMs)

    // Back on the tab: the data may be minutes old, so refresh at once instead of waiting for the next tick.
    const onVisibility = () => {
      if (canRun()) {
        missedRef.current = false
        tickRef.current()
      }
    }
    const onOnline = () => {
      if (canRun()) {
        missedRef.current = false
        tickRef.current()
      } else {
        missedRef.current = true
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', onOnline)

    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
      missedRef.current = false
    }
  }, [enabled, intervalMs])
}
