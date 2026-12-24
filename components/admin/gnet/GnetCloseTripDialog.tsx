'use client'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ExternalLink } from 'lucide-react'
import { Modal } from '../Modal'
import { errorStyle, inputBaseStyle, labelStyle } from '../adminFieldStyles'
import type { AdminBooking } from '../bookingTypes'
import type { GnetPushSummary } from '@/lib/gnet-push-state'
import type { CloseContext, CloseMark, CloseStopView } from '@/lib/gnet-close-data'
import {
  buildCloseLines,
  correctionDropsWaiting,
  formatCloseAmount,
  versionBeingCorrected,
  type CloseLine,
  type CloseLineInput,
} from '@/lib/gnet-close-lines'
import { MAX_EXTRA_WAIT_MIN } from '@/lib/stops'
import { formatClock, formatPushTime } from './pushTime'

// Phase 98 plan 12 (D-15..D-19, D-21, D-24, D-25): the office closes a finished partner trip from evidence, or corrects a
// close that was already sent. The dialog loads the close context (GET), shows the driver's marks beside one minutes
// field per line, and previews the lines with the SAME pure maths the server uses (buildCloseLines). It sends the base
// fare and the minutes only: no amount and no total ever leaves the browser (D-19), the server rebuilds every line.

const MAX_TOTAL = 100000
const BASE_HINT = 'Enter a base fare above 0, up to 100000, with at most two decimals.'
const MINUTES_HINT = `Enter a whole number of minutes from 0 to ${MAX_EXTRA_WAIT_MIN}.`
const TOTAL_TOO_HIGH = `The total cannot be more than ${MAX_TOTAL}.`
const LOAD_ERROR = 'Could not load the trip details. Reload and try again.'
const GENERIC_ERROR = 'Could not close the trip. Reload and try again.'
const GENERIC_CORRECT_ERROR = 'Could not send the correction. Reload and try again.'
export const WINDOW_OVER_TEXT = 'The correction period has ended. The close can no longer be changed.'

const BUTTON_BASE: React.CSSProperties = {
  minHeight: '44px',
  padding: '0 24px',
  borderRadius: 'var(--admin-radius-md)',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 'var(--admin-fw-strong)',
}

/** The parsed base fare, or null when the text is not a valid base fare (above 0, at most 100000, two decimals). */
export function parseBaseFare(raw: string): number | null {
  const text = raw.trim()
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null
  const n = Number(text)
  return n > 0 && n <= MAX_TOTAL ? n : null
}

type Minutes = { state: 'empty' } | { state: 'ok'; value: number } | { state: 'bad' }

function parseMinutes(raw: string): Minutes {
  const text = raw.trim()
  if (text === '') return { state: 'empty' }
  if (!/^\d+$/.test(text)) return { state: 'bad' }
  const n = Number(text)
  return n <= MAX_EXTRA_WAIT_MIN ? { state: 'ok', value: n } : { state: 'bad' }
}

const PICKUP_KEY = 'pickup'
const stopKey = (position: number) => `stop-${position}`

export interface GnetCloseTripDialogProps {
  booking: Pick<AdminBooking, 'id'>
  /** 'close' sends the first CLOSE; 'correct' sends a corrected CLOSE inside the 30-day window (D-21). */
  mode: 'close' | 'correct'
  open: boolean
  onClose: () => void
  /** Called with the fresh push summary the route returned (null when it could not be read). */
  onDone: (push: GnetPushSummary | null) => void
}

/** The text of the two start values: the evidence for a new close, the version in force for a correction. */
function startValues(ctx: CloseContext, mode: 'close' | 'correct'): { base: string; minutes: Record<string, string> } {
  const base = ctx.baseEur !== null && Number.isFinite(ctx.baseEur) ? ctx.baseEur.toFixed(2) : ''
  const minutes: Record<string, string> = {}
  const stops = ctx.stops ?? []
  if (mode === 'correct') {
    const version = versionBeingCorrected(ctx.versions ?? [], ctx.inForceVersion)
    for (const line of version?.lines ?? []) {
      if (line.kind === 'pickup') minutes[PICKUP_KEY] = String(line.minutes)
      else if (line.position !== null) minutes[stopKey(line.position)] = String(line.minutes)
    }
    return { base, minutes }
  }
  if (ctx.pickup?.waitedMinutes !== null && ctx.pickup?.waitedMinutes !== undefined) {
    minutes[PICKUP_KEY] = String(ctx.pickup.waitedMinutes)
  }
  for (const stop of stops) {
    if (stop.markedMinutes !== null) minutes[stopKey(stop.position)] = String(stop.markedMinutes)
  }
  return { base, minutes }
}

function PositionLink({ mark, verb, position }: { mark: CloseMark; verb: 'arrived at' | 'left'; position: number }) {
  if (mark.lat === null || mark.lng === null) return <span style={mutedText}>No position saved</span>
  const text = mark.accuracy !== null ? `View position (±${Math.round(mark.accuracy)} m)` : 'View position'
  return (
    <a
      href={`https://www.google.com/maps?q=${mark.lat},${mark.lng}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`View position where the driver ${verb} stop ${position} (opens in a new tab)`}
      style={linkStyle}
    >
      {text}
      <ExternalLink size={16} aria-hidden="true" />
    </a>
  )
}

function StopMarks({ stop }: { stop: CloseStopView }) {
  const { arrived, left } = stop
  if (!arrived && !left) return <div style={mutedText}>No marks from the driver. Type the minutes.</div>
  return (
    <>
      {arrived && left ? (
        <div style={bodyText}>{`At the stop ${formatClock(arrived.at)} · Left ${formatClock(left.at)}`}</div>
      ) : arrived ? (
        <div style={bodyText}>
          {`At the stop ${formatClock(arrived.at)}. The driver did not mark leaving. Type the minutes.`}
        </div>
      ) : left ? (
        <div style={bodyText}>{`Left ${formatClock(left.at)}. The driver did not mark arriving. Type the minutes.`}</div>
      ) : null}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 16px' }}>
        {arrived && (
          <span style={inlineMark}>
            <span style={mutedText}>At the stop</span>
            <PositionLink mark={arrived} verb="arrived at" position={stop.position} />
          </span>
        )}
        {left && (
          <span style={inlineMark}>
            <span style={mutedText}>Left</span>
            <PositionLink mark={left} verb="left" position={stop.position} />
          </span>
        )}
      </div>
    </>
  )
}

export function GnetCloseTripDialog({ booking, mode, open, onClose, onDone }: GnetCloseTripDialogProps) {
  const bookingId = booking.id
  const [ctx, setCtx] = useState<CloseContext | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [windowOver, setWindowOver] = useState(false)
  const [base, setBase] = useState('')
  const [minutes, setMinutes] = useState<Record<string, string>>({})
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A second click before React re-renders must not send a second request.
  const inFlight = useRef(false)

  // Every opening loads the close context afresh (it carries the driver's positions, never cached) and starts from it.
  useEffect(() => {
    if (!open) {
      setPending(false)
      inFlight.current = false
      return
    }
    let cancelled = false
    setCtx(null)
    setLoadFailed(false)
    setWindowOver(false)
    setError(null)
    void (async () => {
      try {
        const res = await fetch(`/api/admin/bookings/${bookingId}/gnet-close`, { cache: 'no-store' })
        const data = (await res.json().catch(() => null)) as CloseContext | null
        if (cancelled) return
        if (!res.ok || !data || typeof data !== 'object') {
          setLoadFailed(true)
          return
        }
        const start = startValues(data, mode)
        setBase(start.base)
        setMinutes(start.minutes)
        setWindowOver(
          mode === 'correct' && !!data.correctableUntil && Date.parse(data.correctableUntil) < Date.now(),
        )
        setCtx(data)
      } catch {
        if (!cancelled) setLoadFailed(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open, bookingId, mode])

  const rateEur = ctx?.rateEur ?? null
  const baseValue = parseBaseFare(base)

  // The preview: the same pure maths the server runs. The base is a stand-in 1 while it is invalid, only so that the
  // lines still compute; the total is shown only for a valid base.
  const { built, anyBad } = useMemo(() => {
    const inputs: CloseLineInput[] = []
    let bad = false
    if (ctx && rateEur !== null) {
      const pickup = parseMinutes(minutes[PICKUP_KEY] ?? '')
      if (pickup.state === 'bad') bad = true
      if (pickup.state === 'ok') inputs.push({ kind: 'pickup', minutes: pickup.value, freeMinutes: ctx.pickup.freeMinutes })
      for (const stop of ctx.stops ?? []) {
        const parsed = parseMinutes(minutes[stopKey(stop.position)] ?? '')
        if (parsed.state === 'bad') bad = true
        if (parsed.state === 'ok') inputs.push({ kind: 'stop', position: stop.position, minutes: parsed.value })
      }
    }
    return { built: buildCloseLines({ baseEur: baseValue ?? 1, rateEur, inputs }), anyBad: bad }
  }, [ctx, rateEur, minutes, baseValue])

  const lines: CloseLine[] = built.ok ? built.lines : []
  const lineFor = (key: string): CloseLine | undefined =>
    lines.find((line) => (line.kind === 'pickup' ? key === PICKUP_KEY : key === stopKey(line.position ?? -1)))
  const totalTooHigh = !built.ok && built.error === 'total_too_high'
  // IN-04: a correction sent with the rate unset would drop the charged waiting lines of the version it replaces.
  const correctedVersion = mode === 'correct' && ctx ? versionBeingCorrected(ctx.versions ?? [], ctx.inForceVersion) : null
  const dropsWaiting = mode === 'correct' && !!ctx && correctionDropsWaiting(rateEur, correctedVersion)
  const canSend = !!ctx && baseValue !== null && !anyBad && built.ok && !pending && !windowOver && !dropsWaiting

  async function confirm() {
    if (!ctx || baseValue === null || anyBad || !built.ok || windowOver || dropsWaiting || inFlight.current) return
    inFlight.current = true
    setPending(true)
    setError(null)
    // The request carries the base fare and the minutes only (D-19); the server rebuilds every line.
    const entries: Array<{ kind: 'pickup'; minutes: number } | { kind: 'stop'; position: number; minutes: number }> = []
    if (rateEur !== null) {
      const pickup = parseMinutes(minutes[PICKUP_KEY] ?? '')
      if (pickup.state === 'ok') entries.push({ kind: 'pickup', minutes: pickup.value })
      for (const stop of ctx.stops ?? []) {
        const parsed = parseMinutes(minutes[stopKey(stop.position)] ?? '')
        if (parsed.state === 'ok') entries.push({ kind: 'stop', position: stop.position, minutes: parsed.value })
      }
    }
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/${mode === 'correct' ? 'gnet-close-correct' : 'gnet-close'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base_eur: baseValue, minutes: entries }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        onDone((data?.push ?? null) as GnetPushSummary | null)
        return
      }
      const code = typeof data?.error === 'string' && data.error ? data.error : null
      if (mode === 'correct') {
        setError(
          code === 'window_over' ? WINDOW_OVER_TEXT : code ? `Could not send the correction (${code}).` : GENERIC_CORRECT_ERROR,
        )
      } else {
        setError(code ? `Could not close the trip (${code}).` : GENERIC_ERROR)
      }
    } catch {
      setError(mode === 'correct' ? GENERIC_CORRECT_ERROR : GENERIC_ERROR)
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  const disabled = pending || !canSend
  const loading = !ctx && !loadFailed
  const classLabel = ctx?.classLabel ?? 'the booked class'
  const correctingVersion = ctx ? (ctx.inForceVersion ?? (ctx.versions?.length ? ctx.versions[ctx.versions.length - 1].version : null)) : null

  function minutesRow(key: string, accessible: string, marks: number | null, free: number) {
    const parsed = parseMinutes(minutes[key] ?? '')
    const line = lineFor(key)
    const typed = minutes[key] ?? ''
    const differs = marks !== null && typed.trim() !== String(marks)
    const id = `gnet-close-${key}-${bookingId}`
    return (
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '8px 16px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <label htmlFor={id} style={{ ...labelStyle, letterSpacing: 'normal', textTransform: 'none' }}>
            Minutes waited
          </label>
          <input
            id={id}
            data-testid={`gnet-close-minutes-${key}`}
            aria-label={accessible}
            aria-invalid={parsed.state === 'bad'}
            aria-describedby={parsed.state === 'bad' ? `${id}-error` : undefined}
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_EXTRA_WAIT_MIN}
            step={1}
            value={typed}
            onChange={(e) => setMinutes((prev) => ({ ...prev, [key]: e.target.value }))}
            disabled={pending || rateEur === null}
            style={{ ...inputBaseStyle, fontWeight: 400, boxSizing: 'border-box', width: '120px', maxWidth: '100%' }}
            onFocus={(e) => {
              e.currentTarget.style.outline = '2px solid var(--admin-focus)'
              e.currentTarget.style.outlineOffset = '2px'
            }}
            onBlur={(e) => {
              e.currentTarget.style.outline = 'none'
            }}
          />
        </div>
        <span data-testid={`gnet-close-suffix-${key}`} style={{ ...mutedText, fontVariantNumeric: 'tabular-nums' }}>
          {line && line.blocks > 0 ? `${line.blocks} × 15 min · ${formatCloseAmount(line.amountCents)}` : '-'}
        </span>
        {differs && <span style={mutedText}>{`Driver's marks: ${marks} min`}</span>}
        {parsed.state === 'bad' && (
          <div id={`${id}-error`} role="alert" style={{ ...errorStyle, flexBasis: '100%', marginTop: 0 }}>
            {MINUTES_HINT}
          </div>
        )}
        {key === PICKUP_KEY && parsed.state === 'ok' && (
          <span data-testid="gnet-close-pickup-computed" style={{ ...bodyText, flexBasis: '100%' }}>
            {`${parsed.value} min − ${free} free = ${Math.max(0, parsed.value - free)} min`}
          </span>
        )}
      </div>
    )
  }

  const chargedLines = lines.filter((line) => line.amountCents > 0)

  return (
    // While the request is pending the dialog cannot be dismissed.
    <Modal isOpen={open} onClose={pending ? () => {} : onClose} title={mode === 'correct' ? 'Correct close' : 'Close trip'}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }} onClick={(e) => e.stopPropagation()}>
        <p style={bodyText}>GNet receives the base fare and one line for each wait. The total is the sum of the lines.</p>

        {mode === 'correct' && ctx && correctingVersion !== null && (
          <div data-testid="gnet-close-correction-banner" style={insetNeutral}>
            {`You are correcting version ${correctingVersion}. The new version replaces it for the partner.${
              ctx.correctableUntil ? ` You can correct until ${formatPushTime(ctx.correctableUntil)}.` : ''
            }`}
          </div>
        )}

        {loading && (
          <div data-testid="gnet-close-loading" style={mutedText}>
            Loading...
          </div>
        )}
        {loadFailed && (
          <div role="alert" style={errorStyle}>
            {LOAD_ERROR}
          </div>
        )}

        {ctx && (
          <>
            <div>
              <label htmlFor={`gnet-close-base-${bookingId}`} style={labelStyle}>
                Base fare (EUR)
              </label>
              <input
                id={`gnet-close-base-${bookingId}`}
                type="number"
                inputMode="decimal"
                min={0.01}
                max={MAX_TOTAL}
                step={0.01}
                value={base}
                onChange={(e) => setBase(e.target.value)}
                disabled={pending}
                style={{ ...inputBaseStyle, fontWeight: 400, boxSizing: 'border-box' }}
                onFocus={(e) => {
                  e.currentTarget.style.outline = '2px solid var(--admin-focus)'
                  e.currentTarget.style.outlineOffset = '2px'
                }}
                onBlur={(e) => {
                  e.currentTarget.style.outline = 'none'
                }}
              />
              <div style={{ ...mutedText, marginTop: '4px' }}>
                {mode === 'correct'
                  ? 'Starts at the version in force. The agreed price of the booking does not change.'
                  : 'Starts at the agreed price. The agreed price of the booking does not change.'}
              </div>
              {base.trim() !== '' && baseValue === null && (
                <div data-testid="gnet-close-hint" style={errorStyle}>
                  {BASE_HINT}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ ...labelStyle, marginBottom: 0 }}>Waiting</div>
              {rateEur !== null ? (
                <div data-testid="gnet-close-rate" style={bodyText}>
                  {`Waiting rate for ${classLabel}: ${formatCloseAmount(Math.round(rateEur * 100))} per 15 minutes.`}
                </div>
              ) : (
                <div data-testid="gnet-close-rate-missing" style={bodyText}>
                  {`The waiting rate for ${classLabel} is not set. Set it in Pricing to charge waiting.`}{' '}
                  <Link href="/admin/pricing" style={linkStyle}>
                    Open Pricing
                  </Link>
                </div>
              )}
              {dropsWaiting && correctedVersion && (
                <div data-testid="gnet-close-correction-rate-blocked" role="alert" style={errorStyle}>
                  {`This correction would remove the waiting lines of version ${correctedVersion.version}. Set the waiting rate for ${classLabel} in Pricing first.`}
                </div>
              )}

              <div data-testid="gnet-close-row-pickup" style={rowBox}>
                <div style={rowCaption}>Waiting at pickup</div>
                {ctx.pickup.scheduledAt && (
                  <div style={bodyText}>
                    {`Scheduled pickup ${formatClock(ctx.pickup.scheduledAt)}`}
                    {ctx.pickup.onBoardAt ? ` · Passenger on board ${formatClock(ctx.pickup.onBoardAt)}` : ''}
                  </div>
                )}
                <div style={mutedText}>
                  {ctx.pickup.airportMeet
                    ? `${ctx.pickup.freeMinutes} min free (airport meet)`
                    : `${ctx.pickup.freeMinutes} min free`}
                </div>
                {!ctx.pickup.onBoardAt && (
                  <div style={mutedText}>No &quot;passenger on board&quot; time was recorded. Type the minutes.</div>
                )}
                {minutesRow(PICKUP_KEY, 'Minutes waited at pickup', ctx.pickup.waitedMinutes, ctx.pickup.freeMinutes)}
              </div>

              {(ctx.stops ?? []).map((stop) => (
                <div key={stop.position} data-testid={`gnet-close-row-stop-${stop.position}`} style={rowBox}>
                  <div style={rowCaption}>{`Stop ${stop.position}`}</div>
                  {stop.address && (
                    <div title={stop.address} style={addressClamp}>
                      {stop.address}
                    </div>
                  )}
                  <StopMarks stop={stop} />
                  {minutesRow(stopKey(stop.position), `Minutes waited at stop ${stop.position}`, stop.markedMinutes, 0)}
                </div>
              ))}
            </div>

            <div>
              <div style={{ ...labelStyle, marginBottom: '8px' }}>Summary</div>
              <dl data-testid="gnet-close-summary" style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <div style={summaryRow}>
                  <dt>Base fare</dt>
                  <dd style={summaryAmount}>{baseValue !== null ? formatCloseAmount(Math.round(baseValue * 100)) : '-'}</dd>
                </div>
                {chargedLines.map((line) => (
                  <div key={line.kind === 'pickup' ? PICKUP_KEY : stopKey(line.position ?? 0)} style={summaryRow}>
                    <dt>
                      {line.kind === 'pickup'
                        ? `Waiting at pickup, ${line.chargedMinutes} min`
                        : `Waiting at stop ${line.position}, ${line.chargedMinutes} min`}
                    </dt>
                    <dd style={summaryAmount}>{formatCloseAmount(line.amountCents)}</dd>
                  </div>
                ))}
                <div
                  style={{
                    ...summaryRow,
                    borderTop: '1px solid var(--admin-border-strong)',
                    paddingTop: '8px',
                    marginTop: '4px',
                    fontWeight: 'var(--admin-fw-strong)',
                  }}
                >
                  <dt>Total</dt>
                  <dd data-testid="gnet-close-total" style={summaryAmount}>
                    {baseValue !== null && built.ok ? formatCloseAmount(built.totalCents) : '-'}
                  </dd>
                </div>
              </dl>
              {totalTooHigh && (
                <div role="alert" style={errorStyle}>
                  {TOTAL_TOO_HIGH}
                </div>
              )}
            </div>

            <p style={mutedText}>The total is always the sum of the lines. The agreed price stays as it is.</p>
          </>
        )}

        {windowOver && (
          <div role="alert" style={errorStyle}>
            {WINDOW_OVER_TEXT}
          </div>
        )}
        {error && (
          <div role="alert" style={errorStyle}>
            {error}
          </div>
        )}
        <div
          data-testid="gnet-close-buttons"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'flex-end',
            gap: '8px',
            position: 'sticky',
            bottom: 0,
            background: 'var(--admin-surface)',
            paddingTop: '8px',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            style={{
              ...BUTTON_BASE,
              background: 'transparent',
              border: '1px solid var(--admin-border-strong)',
              color: 'var(--admin-text)',
              cursor: pending ? 'not-allowed' : 'pointer',
              opacity: pending ? 0.6 : 1,
            }}
          >
            Not now
          </button>
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={disabled}
            style={{
              ...BUTTON_BASE,
              background: 'var(--admin-accent)',
              border: '1px solid var(--admin-accent)',
              color: 'var(--admin-on-accent)',
              cursor: disabled ? 'not-allowed' : 'pointer',
              opacity: disabled ? 0.6 : 1,
            }}
          >
            {pending ? 'Sending...' : mode === 'correct' ? 'Send corrected CLOSE' : 'Send CLOSE'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

const bodyText: React.CSSProperties = {
  margin: 0,
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  color: 'var(--admin-text)',
  lineHeight: 1.5,
  overflowWrap: 'anywhere',
}

const mutedText: React.CSSProperties = {
  margin: 0,
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-label)',
  color: 'var(--admin-text-muted)',
  lineHeight: 1.5,
  overflowWrap: 'anywhere',
}

const linkStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '4px',
  minHeight: '44px',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  color: 'var(--admin-text)',
  textDecoration: 'underline',
}

const inlineMark: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: '8px' }

const insetNeutral: React.CSSProperties = {
  ...bodyText,
  padding: '12px 16px',
  border: '1px solid var(--admin-border)',
  borderRadius: 'var(--admin-radius-md)',
  background: 'var(--admin-hover)',
}

const rowBox: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '8px',
  padding: '16px',
  border: '1px solid var(--admin-border)',
  borderRadius: 'var(--admin-radius-md)',
  minWidth: 0,
}

const rowCaption: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-label)',
  fontWeight: 'var(--admin-fw-strong)',
  color: 'var(--admin-text-muted)',
}

const addressClamp: React.CSSProperties = {
  ...bodyText,
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
}

const summaryRow: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  gap: '16px',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  color: 'var(--admin-text)',
}

const summaryAmount: React.CSSProperties = { margin: 0, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }
