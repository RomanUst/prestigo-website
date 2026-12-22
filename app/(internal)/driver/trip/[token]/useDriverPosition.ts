'use client'

import { useEffect, useRef, useState } from 'react'
import { isPositionWindowStatus, isUsableFix } from '@/lib/gnet-position-rules'

/**
 * The phone side of the position feed (Phase 101): the only code of the app that watches the phone's position. It
 * does nothing at all unless it is enabled and the trip is on its way. It keeps the newest fix only, in memory, and
 * drops it on every stop. No coordinate goes into state or into a console line.
 */

export type DriverPositionState = 'off' | 'starting' | 'sharing'

const WATCH_OPTIONS: PositionOptions = { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 }

interface Sample {
  lat: number
  lng: number
  accuracy: number
  /** The phone's own clock when the fix arrived. Only an age is ever sent. */
  at: number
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

  useEffect(() => {
    if (!active) return
    let stopped = false
    let watchId: number | null = null
    let busy = false
    const abort = new AbortController()

    const halt = () => {
      if (stopped) return
      stopped = true
      try {
        if (watchId !== null) navigator.geolocation.clearWatch(watchId)
      } catch {
        // a browser call must never break the screen
      }
      abort.abort()
      sampleRef.current = null
    }

    const send = async () => {
      const sample = sampleRef.current
      if (stopped || busy || !sample) return
      busy = true
      try {
        const { lat, lng, accuracy, at } = sample
        const response = await fetch(`/api/driver/trip/${token}/position`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lat, lng, accuracy, ageMs: Math.max(0, Date.now() - at) }),
          signal: abort.signal,
        })
        const word = response.status === 200 ? ((await response.json()) as { status?: unknown }).status : null
        if (stopped) return
        if (word === 'accepted') setState('sharing')
        if (word === 'closed') {
          halt()
          setState('off')
        }
      } catch {
        // no usable answer
      } finally {
        busy = false
      }
    }

    const onFix = ({ coords }: GeolocationPosition) => {
      const { latitude: lat, longitude: lng, accuracy } = coords
      if (stopped || !isUsableFix({ lat, lng, accuracy })) return
      const first = sampleRef.current === null
      sampleRef.current = { lat, lng, accuracy, at: Date.now() }
      if (first) void send()
    }

    setState('starting')
    try {
      watchId = navigator.geolocation?.watchPosition(onFix, () => {}, WATCH_OPTIONS) ?? null
    } catch {
      // a browser that refuses the watch must not break the screen
    }

    return () => {
      halt()
      setState('off')
    }
  }, [token, active])

  return { state: active ? state : 'off' }
}
