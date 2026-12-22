'use client'

import { useEffect, useRef, useState } from 'react'
import {
  POSITION_FRESH_FIX_AGE_MS,
  POSITION_MAX_FIX_AGE_MS,
  POSITION_SEND_INTERVAL_MS,
  POSITION_SEND_JITTER_MS,
  isPositionWindowStatus,
  isUsableFix,
} from '@/lib/gnet-position-rules'

/**
 * The phone side of the position feed (Phase 101): the only code of the app that watches the phone's position. It
 * does nothing at all unless it is enabled and the trip is on its way. It keeps the newest fix only, in memory, and
 * drops it on every stop. No coordinate goes into state or into a console line.
 *
 * Foreground only. While the page is shown it sends the newest fix at once and then every 30 seconds plus a random
 * part, one request at a time. A browser reports a new position only after a significant move, so a car that stands
 * gets one fresh fix whenever the stored one is older than 20 seconds.
 */

export type DriverPositionState = 'off' | 'starting' | 'sharing' | 'paused'

const WATCH_OPTIONS: PositionOptions = { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 }
const FRESH_FIX_OPTIONS: PositionOptions = { enableHighAccuracy: true, timeout: 8_000, maximumAge: 0 }
/** The browser's own timeout starts only after a permission prompt is answered, so the one-shot has its own cap. */
const FRESH_FIX_CAP_MS = 12_000
const REQUEST_CAP_MS = 10_000

interface Sample {
  lat: number
  lng: number
  accuracy: number
  /** The phone's own clock when the fix arrived. Only an age is ever sent. */
  at: number
}

/** A browser call that fails or is missing must never break the screen. */
function quietly(call: () => unknown): void {
  try {
    void Promise.resolve(call()).catch(() => {})
  } catch {
    // nothing to do
  }
}

export function useDriverPosition({
  token,
  enabled,
  status,
}: {
  token: string
  enabled: boolean
  status: string | null | undefined
}): { state: DriverPositionState } {
  const active = enabled && isPositionWindowStatus(status)
  const [state, setState] = useState<DriverPositionState>('off')
  const sampleRef = useRef<Sample | null>(null)

  // One effect owns the whole life of an activation; its cleanup is the stop.
  useEffect(() => {
    if (!active) return
    let stopped = false
    let watchId: number | null = null
    let lock: WakeLockSentinel | null = null
    /** The first fix has started the send loop. */
    let looping = false
    let busy = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let abortRequest: (() => void) | null = null
    let endFreshFix: (() => void) | null = null

    const hidden = () => document.visibilityState === 'hidden'

    const clearTimer = () => {
      if (timer !== null) clearTimeout(timer)
      timer = null
    }

    const releaseLock = () => {
      const held = lock
      lock = null
      if (held) quietly(() => held.release())
    }

    // The browser releases the lock whenever the page is hidden, so it is asked for again on every return.
    const askLock = () => {
      quietly(() =>
        navigator.wakeLock?.request('screen').then((granted) => {
          if (stopped) return granted.release()
          lock = granted
        }),
      )
    }

    const keep = ({ coords }: GeolocationPosition) => {
      const { latitude: lat, longitude: lng, accuracy } = coords
      if (stopped || !isUsableFix({ lat, lng, accuracy })) return false
      sampleRef.current = { lat, lng, accuracy, at: Date.now() }
      return true
    }

    /** One fresh fix. Never rejects; a failed or silent one leaves the stored fix as it was. */
    const freshFix = () =>
      new Promise<void>((resolve) => {
        let settled = false
        const done = () => {
          if (settled) return
          settled = true
          clearTimeout(cap)
          endFreshFix = null
          resolve()
        }
        const cap = setTimeout(done, FRESH_FIX_CAP_MS)
        endFreshFix = done
        try {
          navigator.geolocation.getCurrentPosition(
            (position) => {
              if (!settled) keep(position)
              done()
            },
            done,
            FRESH_FIX_OPTIONS,
          )
        } catch {
          done()
        }
      })

    /** The route's word, or null when there was no usable answer. */
    const post = async (body: unknown): Promise<unknown> => {
      const controller = new AbortController()
      const cap = setTimeout(() => controller.abort(), REQUEST_CAP_MS)
      abortRequest = () => {
        clearTimeout(cap)
        controller.abort()
      }
      try {
        const response = await fetch(`/api/driver/trip/${token}/position`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        })
        return response.status === 200 ? ((await response.json()) as { status?: unknown }).status : null
      } catch {
        return null
      } finally {
        clearTimeout(cap)
        abortRequest = null
      }
    }

    const sendPosition = async () => {
      const stored = sampleRef.current
      if (!stored || Date.now() - stored.at > POSITION_FRESH_FIX_AGE_MS) await freshFix()
      const sample = sampleRef.current
      if (stopped || hidden() || !sample) return
      const { lat, lng, accuracy, at } = sample
      const ageMs = Math.max(0, Date.now() - at)
      if (ageMs > POSITION_MAX_FIX_AGE_MS) return
      const word = await post({ lat, lng, accuracy, ageMs })
      if (stopped) return
      if (word === 'accepted') setState('sharing')
      if (word === 'closed') {
        halt()
        setState('off')
      }
    }

    // A chain of single timers, not an interval: the random part is drawn again every time, so two trips that started
    // in the same second do not keep meeting at the partner.
    const schedule = () => {
      clearTimer()
      if (stopped) return
      timer = setTimeout(() => {
        timer = null
        if (hidden()) schedule()
        else void run()
      }, POSITION_SEND_INTERVAL_MS + Math.random() * POSITION_SEND_JITTER_MS)
    }

    const run = async () => {
      if (stopped || busy || !looping || hidden()) return
      busy = true
      clearTimer()
      try {
        await sendPosition()
      } finally {
        busy = false
        schedule()
      }
    }

    const onFix = (position: GeolocationPosition) => {
      if (!keep(position) || looping) return
      looping = true
      void run()
    }

    const onVisibility = () => {
      if (hidden()) return
      askLock()
      setState('paused')
      void run()
    }
    const onOnline = () => void run()

    const halt = () => {
      if (stopped) return
      stopped = true
      clearTimer()
      quietly(() => {
        if (watchId !== null) navigator.geolocation.clearWatch(watchId)
      })
      releaseLock()
      abortRequest?.()
      endFreshFix?.()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
      sampleRef.current = null
    }

    setState('starting')
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', onOnline)
    askLock()
    quietly(() => {
      watchId = navigator.geolocation?.watchPosition(onFix, () => {}, WATCH_OPTIONS) ?? null
    })

    return () => {
      halt()
      setState('off')
    }
  }, [token, active])

  return { state: active ? state : 'off' }
}
