'use client'

import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, FocusEvent } from 'react'
import { errorStyle, focusRingHandlers, inputBaseStyle } from './adminFieldStyles'

// Phase 98 plan 12 (D-18, D-27): the free minutes at pickup before waiting is charged to a partner, one value for city
// pickups and one for airport meets. Separate from the no-show pair above it. Same optimistic-save pattern as
// NoShowWaitSettings. The server (zod in /api/admin/settings and the migration 113 CHECK) stays authoritative; the
// 0..240 and airport >= city checks here only save a round trip.

interface Props {
  initialCityMin?: number | null
  initialAirportMin?: number | null
}

const DEFAULT_CITY_MIN = 15
const DEFAULT_AIRPORT_MIN = 60
const MIN_WAIT = 0
const MAX_WAIT = 240
const RANGE_ERROR = 'Enter a whole number from 0 to 240.'
const AIRPORT_BELOW_CITY = 'Airport free minutes must be at least the city free minutes.'

type FieldKey = 'city' | 'airport'
type Feedback = { type: 'success' | 'error'; message: string } | null

const SETTINGS_KEY: Record<FieldKey, string> = {
  city: 'pickup_free_wait_city_min',
  airport: 'pickup_free_wait_airport_min',
}

/** Whole number 0..240, written as plain digits (no sign, decimals or exponent). */
function parseWait(raw: string): number | null {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const n = Number(trimmed)
  return n >= MIN_WAIT && n <= MAX_WAIT ? n : null
}

function initialValue(v: number | null | undefined, fallback: number): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= MIN_WAIT && v <= MAX_WAIT ? v : fallback
}

class SaveError extends Error {
  constructor(readonly code: string | null) {
    super('Save failed')
  }
}

const labelTextStyle: CSSProperties = {
  display: 'block',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-label)',
  fontWeight: 'var(--admin-fw-strong)',
  color: 'var(--admin-text-muted)',
  marginBottom: '4px',
}

export function PickupFreeWaitSettings({ initialCityMin, initialAirportMin }: Props) {
  const [saved, setSaved] = useState<Record<FieldKey, number>>({
    city: initialValue(initialCityMin, DEFAULT_CITY_MIN),
    airport: initialValue(initialAirportMin, DEFAULT_AIRPORT_MIN),
  })
  const [inputs, setInputs] = useState<Record<FieldKey, string>>({
    city: String(initialValue(initialCityMin, DEFAULT_CITY_MIN)),
    airport: String(initialValue(initialAirportMin, DEFAULT_AIRPORT_MIN)),
  })
  const [invalid, setInvalid] = useState<Record<FieldKey, boolean>>({ city: false, airport: false })
  const [crossError, setCrossError] = useState(false)
  const [feedback, setFeedback] = useState<Feedback>(null)
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current)
    }
  }, [])

  function showFeedback(fb: NonNullable<Feedback>) {
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current)
    setFeedback(fb)
    feedbackTimer.current = setTimeout(() => setFeedback(null), fb.type === 'error' ? 4000 : 2000)
  }

  async function persist(body: Record<string, unknown>) {
    const res = await fetch('/api/admin/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!res.ok) {
      // the server refuses an airport value below the city value with a 422 and a code
      let code: string | null = null
      if (res.status === 422) {
        try {
          const json = (await res.json()) as { error?: unknown }
          code = typeof json.error === 'string' ? json.error : null
        } catch {
          code = null
        }
      }
      throw new SaveError(code)
    }
  }

  function handleChange(key: FieldKey, value: string) {
    setInputs(prev => ({ ...prev, [key]: value }))
    if (invalid[key]) setInvalid(prev => ({ ...prev, [key]: false }))
    if (crossError) setCrossError(false)
  }

  async function handleBlur(key: FieldKey, raw: string) {
    const parsed = parseWait(raw)
    if (parsed === null) {
      // Not saved; the text stays so the operator can correct it
      setInvalid(prev => ({ ...prev, [key]: true }))
      return
    }
    setInvalid(prev => ({ ...prev, [key]: false }))
    setInputs(prev => ({ ...prev, [key]: String(parsed) }))
    if (parsed === saved[key]) return

    // Airport must be at least the city value: refused here, nothing is sent (the server checks it again).
    const cityValue = key === 'city' ? parsed : saved.city
    const airportValue = key === 'airport' ? parsed : saved.airport
    if (airportValue < cityValue) {
      setCrossError(true)
      return
    }

    const previous = saved[key]
    // Optimistic update
    setSaved(prev => ({ ...prev, [key]: parsed }))
    try {
      await persist({ [SETTINGS_KEY[key]]: parsed })
      setCrossError(false)
      showFeedback({ type: 'success', message: 'Saved' })
    } catch (err) {
      if (err instanceof SaveError && err.code === 'pickup_airport_below_city') {
        // Refused by the server: the typed text stays next to the explanation, nothing was stored
        setSaved(prev => ({ ...prev, [key]: previous }))
        setCrossError(true)
        return
      }
      // Revert on error
      setSaved(prev => ({ ...prev, [key]: previous }))
      setInputs(prev => ({ ...prev, [key]: String(previous) }))
      showFeedback({ type: 'error', message: 'Failed to save — try again' })
    }
  }

  function renderField(key: FieldKey, id: string, label: string) {
    const hasError = invalid[key]
    const hasCross = key === 'airport' && crossError && !hasError
    return (
      <div style={{ flex: '1 1 200px', minWidth: 0 }}>
        <label htmlFor={id} style={labelTextStyle}>
          {label}
        </label>
        <input
          id={id}
          data-testid={id}
          type="number"
          inputMode="numeric"
          min={MIN_WAIT}
          max={MAX_WAIT}
          step={1}
          value={inputs[key]}
          aria-invalid={hasError || hasCross}
          aria-describedby={hasError || hasCross ? `${id}-error` : undefined}
          onChange={e => handleChange(key, e.target.value)}
          onFocus={focusRingHandlers.onFocus}
          onBlur={(e: FocusEvent<HTMLInputElement>) => {
            focusRingHandlers.onBlur(e)
            void handleBlur(key, e.currentTarget.value)
          }}
          style={{ ...inputBaseStyle, fontWeight: 400, letterSpacing: 'normal', maxWidth: '160px' }}
        />
        {hasError && (
          <div id={`${id}-error`} role="alert" style={errorStyle}>
            {RANGE_ERROR}
          </div>
        )}
        {hasCross && (
          <div id={`${id}-error`} role="alert" style={errorStyle}>
            {AIRPORT_BELOW_CITY}
          </div>
        )}
      </div>
    )
  }

  return (
    <div style={{ maxWidth: 560, marginTop: 24 }}>
      <div
        style={{
          background: 'var(--admin-surface)',
          border: '1px solid var(--admin-border)',
          borderRadius: 'var(--admin-radius-md)',
          padding: 24,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            marginBottom: 4,
          }}
        >
          <h2
            style={{
              margin: 0,
              fontFamily: 'var(--admin-font-heading)',
              fontSize: 'var(--admin-fs-heading)',
              fontWeight: 'var(--admin-fw-heading)',
              color: 'var(--admin-text)',
            }}
          >
            Free waiting at pickup (partner trips)
          </h2>
          {feedback && (
            <span
              role="status"
              style={{
                fontSize: 'var(--admin-fs-label)',
                color: feedback.type === 'success' ? 'var(--status-ok-fg)' : 'var(--status-danger-fg)',
                fontFamily: 'var(--font-montserrat)',
              }}
            >
              {feedback.message}
            </span>
          )}
        </div>
        <p
          style={{
            margin: '0 0 16px',
            fontFamily: 'var(--font-montserrat)',
            fontSize: 'var(--admin-fs-label)',
            lineHeight: 1.5,
            color: 'var(--admin-text-muted)',
          }}
        >
          After these free minutes, waiting at pickup is charged to the partner, counted from the scheduled pickup time. Waiting at stops has no free minutes. This is separate from the no-show waiting time above.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
          {renderField('city', 'free-wait-city', 'City pickup (minutes)')}
          {renderField('airport', 'free-wait-airport', 'Airport meet (minutes)')}
        </div>
      </div>
    </div>
  )
}

export default PickupFreeWaitSettings
