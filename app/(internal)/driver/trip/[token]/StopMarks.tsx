'use client'

import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { Check, MapPin, Navigation, TriangleAlert } from 'lucide-react'
import { formatPragueTime } from '@/lib/driver-trip-format'
import type { DriverStopMarkView, StopEvent, StopGeo } from '@/lib/stop-marks'

/**
 * Phase 98 (D-15, D-16, STAT-06, UI-SPEC S11): the driver's "At the stop" and "Left the stop" taps, one button per stop at
 * a time, shown only while the booking is on board. The phone position is asked with each tap and sent along when the
 * phone gives it; a refused, timed-out or missing position never blocks the mark. The time shown is the server's: the
 * request carries no time at all. The block shows times only: no minutes, no amounts, no coordinates.
 */

// The browser clock for the 8 s `timeout` starts only after the permission prompt is answered; this cap keeps a forgotten prompt
// from holding the button forever. The mark is then sent without a position.
const POSITION_HARD_CAP_MS = 12_000

const HINT = "Tap when you arrive and when you leave. Your phone's position is saved with each tap."
const HINT_ASK = 'Your phone will ask to share your position. Choose Allow so the office can see where you were.'
const LOCATION_OFF =
  'Location is off for this app, so taps are saved without a position. To turn it on, open your phone settings, find this app or your browser, and allow Location.'
const SAVE_ERROR = 'Could not save. Check your connection and try again.'
const RATE_LIMITED = 'Too many taps. Wait a moment and try again.'
const NO_POSITION = 'Saved without position.'
const MISTAKE_LINE = 'Pressed by mistake? Add a note for the office below.'

type PermissionKind = 'granted' | 'denied' | 'prompt' | 'unknown'
type RowError = 'save' | 'rate'

interface Mark {
  arrivedAt: string | null
  leftAt: string | null
  arrivalPosition: boolean
  leavePosition: boolean
}

interface SaveBody {
  ok?: boolean
  error?: string
  arrivedAt?: string | null
  leftAt?: string | null
  arrivalPosition?: boolean
  leavePosition?: boolean
}

export interface StopMarksProps {
  token: string
  stops: ReadonlyArray<{ position: number; address: string }>
  initialMarks: ReadonlyArray<DriverStopMarkView>
}

const visuallyHidden: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
}

const captionStyle: CSSProperties = {
  fontSize: 'var(--driver-fs-label)',
  fontWeight: 500,
  lineHeight: 1.4,
  color: 'var(--admin-text-muted)',
}

const bodyStyle: CSSProperties = {
  margin: 0,
  fontSize: 'var(--driver-fs-body)',
  fontWeight: 400,
  lineHeight: 1.5,
  color: 'var(--admin-text)',
  overflowWrap: 'anywhere',
}

const mutedLabelStyle: CSSProperties = {
  margin: 0,
  fontSize: 'var(--driver-fs-label)',
  fontWeight: 400,
  lineHeight: 1.4,
  color: 'var(--admin-text-muted)',
}

const rowStyle: CSSProperties = {
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  minWidth: 0,
  padding: 16,
  background: 'var(--admin-hover)',
  border: '1px solid var(--admin-border-strong)',
  borderRadius: 'var(--admin-radius-md)',
}

function buttonStyle(disabled: boolean): CSSProperties {
  return {
    boxSizing: 'border-box',
    width: '100%',
    minHeight: 48,
    padding: '0 16px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    background: 'transparent',
    border: '1px solid var(--admin-border-strong)',
    borderRadius: 'var(--admin-radius-md)',
    color: 'var(--admin-text)',
    fontFamily: 'inherit',
    fontSize: 'var(--driver-fs-body)',
    fontWeight: 500,
    lineHeight: 1.5,
    cursor: disabled ? 'default' : 'pointer',
    opacity: disabled ? 0.6 : 1,
  }
}

/** Resolves the phone position, or null on a refusal, timeout, error or a browser without geolocation. Never rejects. */
function currentPosition(): Promise<StopGeo | null> {
  return new Promise((resolve) => {
    let settled = false
    const done = (value: StopGeo | null) => {
      if (settled) return
      settled = true
      clearTimeout(cap)
      resolve(value)
    }
    const cap = setTimeout(() => done(null), POSITION_HARD_CAP_MS)
    try {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        done(null)
        return
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => done({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
        () => done(null),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
      )
    } catch {
      done(null)
    }
  })
}

function progressOf(mark: Mark | undefined): number {
  if (!mark) return 0
  return mark.leftAt ? 2 : mark.arrivedAt ? 1 : 0
}

export default function StopMarks({ token, stops, initialMarks }: StopMarksProps) {
  const router = useRouter()
  // What this session's server answers confirmed. The refreshed server props (initialMarks) and these merge by progress.
  const [saved, setSaved] = useState<Record<number, Mark>>({})
  const [pending, setPending] = useState<Record<number, boolean>>({})
  const [errors, setErrors] = useState<Record<number, RowError | undefined>>({})
  const [permission, setPermission] = useState<PermissionKind>('unknown')
  const [announcement, setAnnouncement] = useState('')
  const inFlight = useRef<Set<number>>(new Set())

  // Permission probe: guarded, because Safari and older browsers lack the query or reject the name.
  useEffect(() => {
    let status: PermissionStatus | null = null
    let cancelled = false
    const apply = () => {
      if (status && !cancelled) setPermission(status.state as PermissionKind)
    }
    try {
      const query = navigator.permissions?.query
      if (typeof query === 'function') {
        void Promise.resolve(navigator.permissions.query({ name: 'geolocation' as PermissionName }))
          .then((result) => {
            if (cancelled || !result) return
            status = result
            apply()
            result.onchange = apply
          })
          .catch(() => {})
      }
    } catch {
      // unsupported: the 'never asked' hint stays
    }
    return () => {
      cancelled = true
      if (status) status.onchange = null
    }
  }, [])

  const fromServer = new Map<number, Mark>()
  for (const m of initialMarks) {
    fromServer.set(m.position, {
      arrivedAt: m.arrivedAt,
      leftAt: m.leftAt,
      arrivalPosition: m.hasArrivalPosition,
      leavePosition: m.hasLeavePosition,
    })
  }

  function markOf(position: number): Mark | undefined {
    const a = fromServer.get(position)
    const b = saved[position]
    if (!a) return b
    if (!b) return a
    return progressOf(b) >= progressOf(a) ? b : a
  }

  async function tap(position: number, event: StopEvent) {
    if (inFlight.current.has(position)) return
    inFlight.current.add(position)
    setPending((p) => ({ ...p, [position]: true }))
    setErrors((e) => ({ ...e, [position]: undefined }))
    try {
      const geo = await currentPosition()
      if (geo) setPermission('granted')
      const payload: { action: 'stop_mark'; stop: number; event: StopEvent; geo?: StopGeo } = {
        action: 'stop_mark',
        stop: position,
        event,
      }
      if (geo) payload.geo = geo
      let res: Response
      try {
        res = await fetch(`/api/driver/trip/${token}/progress`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
      } catch {
        setErrors((e) => ({ ...e, [position]: 'save' }))
        return
      }
      let body: SaveBody | null = null
      try {
        body = (await res.json()) as SaveBody
      } catch {
        body = null
      }
      if (res.status === 200 && body?.ok) {
        const answer = body
        setSaved((s) => ({
          ...s,
          [position]: {
            arrivedAt: answer.arrivedAt ?? null,
            leftAt: answer.leftAt ?? null,
            arrivalPosition: answer.arrivalPosition === true,
            leavePosition: answer.leavePosition === true,
          },
        }))
        setAnnouncement(`Stop ${position}: ${event === 'arrive' ? 'arrival' : 'leaving'} saved.`)
        return
      }
      if (res.status === 429) {
        setErrors((e) => ({ ...e, [position]: 'rate' }))
        return
      }
      setErrors((e) => ({ ...e, [position]: 'save' }))
      // The link died or the trip moved on while the screen was open: the refreshed page shows the truth.
      if (res.status === 409 || (res.status === 400 && body?.error === 'invalid_token')) router.refresh()
    } finally {
      inFlight.current.delete(position)
      setPending((p) => ({ ...p, [position]: false }))
    }
  }

  return (
    <div data-testid="driver-stop-marks" style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
      <span style={captionStyle}>Stops</span>

      {permission === 'denied' ? (
        <div
          data-testid="stop-marks-location-off"
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 8,
            padding: '8px 16px',
            borderRadius: 'var(--admin-radius-md)',
            background: 'var(--status-amber-bg)',
            color: 'var(--status-amber-fg)',
            fontSize: 'var(--driver-fs-body)',
            fontWeight: 400,
            lineHeight: 1.5,
          }}
        >
          <span style={{ flexShrink: 0, paddingTop: 2 }}>
            <TriangleAlert size={20} aria-hidden="true" />
          </span>
          <span>{LOCATION_OFF}</span>
        </div>
      ) : (
        <p data-testid="stop-marks-hint" style={mutedLabelStyle}>
          {permission === 'granted' ? HINT : HINT_ASK}
        </p>
      )}

      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
        {stops.map((stop) => {
          const n = stop.position
          const mark = markOf(n)
          const busy = pending[n] === true
          const error = errors[n]
          const arrived = mark?.arrivedAt ?? null
          const left = mark?.leftAt ?? null
          const withoutPosition = Boolean(mark && ((arrived && !mark.arrivalPosition) || (left && !mark.leavePosition)))
          return (
            <li key={n} data-testid={`stop-mark-row-${n}`} style={rowStyle}>
              <span style={captionStyle}>{`Stop ${n}`}</span>
              <div className="driver-address-clamp" style={{ ...bodyStyle }}>
                {stop.address}
              </div>

              {left && arrived ? (
                <p style={{ ...bodyStyle, display: 'flex', alignItems: 'center', gap: 8, fontVariantNumeric: 'tabular-nums' }}>
                  <Check size={20} aria-hidden="true" style={{ flexShrink: 0 }} />
                  <span>{`At the stop ${formatPragueTime(arrived)} to ${formatPragueTime(left)}`}</span>
                </p>
              ) : (
                <>
                  {arrived ? (
                    <p style={{ ...bodyStyle, fontVariantNumeric: 'tabular-nums' }}>
                      {`At the stop since ${formatPragueTime(arrived)}`}
                    </p>
                  ) : null}
                  <button
                    type="button"
                    data-driver-focus=""
                    disabled={busy}
                    aria-busy={busy}
                    aria-label={arrived ? `Mark leaving stop ${n}` : `Mark arrival at stop ${n}`}
                    onClick={() => void tap(n, arrived ? 'leave' : 'arrive')}
                    style={buttonStyle(busy)}
                  >
                    {busy ? (
                      'Saving...'
                    ) : arrived ? (
                      <>
                        <Navigation size={20} aria-hidden="true" />
                        Left the stop
                      </>
                    ) : (
                      <>
                        <MapPin size={20} aria-hidden="true" />
                        At the stop
                      </>
                    )}
                  </button>
                </>
              )}

              {withoutPosition ? <p style={mutedLabelStyle}>{NO_POSITION}</p> : null}
              {error ? (
                <p
                  role="alert"
                  style={{
                    margin: 0,
                    color: 'var(--status-danger-fg)',
                    fontSize: 'var(--driver-fs-body)',
                    fontWeight: 400,
                    lineHeight: 1.5,
                  }}
                >
                  {error === 'rate' ? RATE_LIMITED : SAVE_ERROR}
                </p>
              ) : null}
            </li>
          )
        })}
      </ul>

      <p style={mutedLabelStyle}>{MISTAKE_LINE}</p>
      <div aria-live="polite" style={visuallyHidden}>
        {announcement}
      </div>
    </div>
  )
}
