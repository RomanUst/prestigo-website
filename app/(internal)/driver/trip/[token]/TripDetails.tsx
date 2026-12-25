'use client'

import { useId, useState } from 'react'
import type { CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { Banknote } from 'lucide-react'
import { BadgeShell } from '@/components/admin/StatusBadge'
import { DRIVER_SCREEN_TEXT } from '@/lib/gnet-test-flag'
import type { DriverNoteScope } from '@/lib/reservation-content'
import { noteCaption } from '@/lib/reservation-display'
import { NoteText } from '@/components/NoteText'

/** The fleet vehicle as the driver sheet shows it (colour is null when the office left it empty). */
export interface DriverVehicle {
  make: string
  model: string
  colour: string | null
  plate: string
}

function vehicleName(v: DriverVehicle): string {
  return [v.make, v.model].map((s) => s.trim()).filter(Boolean).join(' ')
}

/** Collapsed sheet line: '{Make} {Model} · {PLATE}'; a missing part drops together with its separator. */
export function vehicleCollapsedLine(v: DriverVehicle): string {
  return [vehicleName(v), v.plate.trim()].filter(Boolean).join(' \u00b7 ')
}

const NOTE_MAX = 2000
const NOTE_ERROR = 'Could not send the note. Try again.'

type NoteState = 'idle' | 'sending' | 'saved' | 'error'

export interface TripDetailsProps {
  token: string
  bookingReference: string
  /** Phase 100 (D-10): the Booking row of a test trip reads '{reference} \u00b7 TEST'. Absent = false. */
  isTest?: boolean
  driverName: string | null
  vehicleLabel: string
  /** Phase 98 (D-02, D-11): the trip's fleet vehicle, display only; null shows 'Not chosen yet. Ask the office.' */
  vehicle: DriverVehicle | null
  flight: string | null
  /**
   * Phase 96 (NOTE-02): the driver-visible notes of the gated loader, in display order; [] when there are none or the
   * loader failed. The only text of the booking the driver reads here: never the combined office text.
   */
  partnerNotes: ReadonlyArray<{ scope: DriverNoteScope; stopPosition: number | null; body: string }>
  /** Phase 91: pickup wall clock 'HH:MM' (Prague). */
  pickupTime: string
  /** Phase 91 (STOP-05): the flight's landing; null when the booking has none. */
  landing: { date: string; time: string; offsetMin: number } | null
  /** Phase 91 (STOP-05): 'HH:MM' Prague, counted from the pickup. */
  freeWaitUntil: string | null
  /** Phase 91 (STOP-04): stops in order; waiting time only, never a fee. */
  stops: ReadonlyArray<{ position: number; address: string; waitMinutes: number; airport?: string | null }>
  /** Phase 96 (D-13): a partner booking never shows the waiting line of a stop (the stop time is charged on actual time later). */
  isPartner?: boolean
  /** Phase 89 (UI-SPEC 6.1): a cash_guarantee booking shows the neutral chip, never the amount. */
  isCash?: boolean
  /** Phase 94 (D-11): the driver's own fee label (cabinet only); the row shows only when it is a non-empty string. */
  driverFee?: string | null
  /** The draft lives in the screen so collapsing the sheet or a router.refresh() never loses it. */
  draft: string
  onDraftChange: (value: string) => void
}

const captionStyle: CSSProperties = {
  fontSize: 'var(--driver-fs-label)',
  fontWeight: 500,
  lineHeight: 1.4,
  color: 'var(--admin-text-muted)',
}

const valueStyle: CSSProperties = {
  margin: 0,
  fontSize: 'var(--driver-fs-body)',
  fontWeight: 400,
  lineHeight: 1.5,
  color: 'var(--admin-text)',
  overflowWrap: 'anywhere',
}

/** Phase 96 (D-15): 'Airport' caption and the airport line ('PRG · LH 1234'), one short line that wraps; never clamped. */
export function AirportLine({ line, testId }: { line: string; testId: string }) {
  return (
    <div data-testid={testId} style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
      <span style={captionStyle}>Airport</span>
      <p style={valueStyle}>{line}</p>
    </div>
  )
}

function DetailRow({ caption, children }: { caption: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
      <span style={captionStyle}>{caption}</span>
      {children}
    </div>
  )
}

/**
 * Expanded sheet content (UI-SPEC "TripSheet content", amendment C): the booking reference, the
 * driver, the vehicle class and vehicle (plate), flight and the partner notes
 * when present, and the driver note for the office (D-21). The note is posted on its own as
 * { note }; it never moves a step.
 */
export default function TripDetails({
  token,
  bookingReference,
  isTest = false,
  driverName,
  vehicleLabel,
  vehicle,
  flight,
  partnerNotes,
  pickupTime,
  landing,
  freeWaitUntil,
  stops,
  isPartner = false,
  isCash = false,
  driverFee,
  draft,
  onDraftChange,
}: TripDetailsProps) {
  const router = useRouter()
  const noteId = useId()
  const [state, setState] = useState<NoteState>('idle')

  const sending = state === 'sending'
  const canSend = draft.trim() !== '' && !sending

  function edit(value: string) {
    onDraftChange(value)
    // "Note sent" clears on the next edit; an error stays until the next attempt.
    if (state === 'saved') setState('idle')
  }

  async function send() {
    if (!canSend) return
    setState('sending')
    try {
      const res = await fetch(`/api/driver/trip/${token}/progress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: draft.trim() }),
      })
      let body: { ok?: boolean; error?: string } | null = null
      try {
        body = (await res.json()) as { ok?: boolean; error?: string }
      } catch {
        body = null
      }
      if (res.status === 200 && body?.ok) {
        setState('saved')
        return
      }
      setState('error')
      // The link died while the screen was open: the refreshed page renders the ended view.
      if (res.status === 400 && body?.error === 'invalid_token') router.refresh()
    } catch {
      setState('error')
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <DetailRow caption="Booking">
        <p style={{ ...valueStyle, fontVariantNumeric: 'tabular-nums' }}>
          {isTest ? `${bookingReference}${DRIVER_SCREEN_TEXT.bookingSuffix}` : bookingReference}
        </p>
      </DetailRow>
      {typeof driverFee === 'string' && driverFee !== '' ? (
        <DetailRow caption="Your fee">
          <p style={{ ...valueStyle, fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{driverFee}</p>
        </DetailRow>
      ) : null}
      {isCash ? (
        <DetailRow caption="Payment">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Banknote size={16} aria-hidden="true" style={{ color: 'var(--status-neutral-fg)', flexShrink: 0 }} />
            <BadgeShell family="neutral" label="Cash payment" />
          </span>
        </DetailRow>
      ) : null}
      {driverName ? (
        <DetailRow caption="Driver">
          <p style={valueStyle}>{driverName}</p>
        </DetailRow>
      ) : null}
      <DetailRow caption="Vehicle class">
        <p style={valueStyle}>{vehicleLabel}</p>
      </DetailRow>
      <DetailRow caption="Vehicle">
        {vehicle ? (
          <div data-testid="driver-vehicle-row" style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
            <p style={valueStyle}>{[vehicleName(vehicle), vehicle.colour?.trim() ?? ''].filter(Boolean).join(', ')}</p>
            {vehicle.plate.trim() ? (
              <p style={{ ...valueStyle, fontWeight: 500, fontVariantNumeric: 'tabular-nums' }}>{vehicle.plate.trim()}</p>
            ) : null}
          </div>
        ) : (
          <p style={{ ...valueStyle, color: 'var(--admin-text-muted)' }}>Not chosen yet. Ask the office.</p>
        )}
      </DetailRow>
      {flight ? (
        <DetailRow caption="Flight">
          <p style={valueStyle}>{flight}</p>
        </DetailRow>
      ) : null}
      {landing ? (
        <DetailRow caption="Arrival">
          <p style={{ ...valueStyle, fontVariantNumeric: 'tabular-nums' }}>{`Landing ${landing.time}`}</p>
          <p style={{ ...valueStyle, fontVariantNumeric: 'tabular-nums' }}>{`Pickup ${pickupTime}`}</p>
        </DetailRow>
      ) : null}
      {freeWaitUntil ? (
        <DetailRow caption="Waiting">
          <p style={{ ...valueStyle, fontVariantNumeric: 'tabular-nums' }}>{`Free waiting until ${freeWaitUntil}`}</p>
        </DetailRow>
      ) : null}
      {stops.map((stop) => (
        <DetailRow key={stop.position} caption={`Stop ${stop.position}`}>
          <p style={valueStyle}>{stop.address}</p>
          {stop.airport ? <AirportLine line={stop.airport} testId={`driver-airport-line-stop-${stop.position}`} /> : null}
          {isPartner ? null : (
            <p style={{ ...valueStyle, color: 'var(--admin-text-muted)' }}>
              {stop.waitMinutes > 0 ? `wait ${stop.waitMinutes} min` : 'no waiting'}
            </p>
          )}
        </DetailRow>
      ))}
      {partnerNotes.map((note, index) => (
        <DetailRow key={`${note.scope}-${note.stopPosition ?? 'x'}-${index}`} caption={noteCaption(note.scope, note.stopPosition, 'driver')}>
          <p style={{ ...valueStyle, whiteSpace: 'pre-wrap' }}><NoteText body={note.body} /></p>
        </DetailRow>
      ))}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <label htmlFor={noteId} style={captionStyle}>
          Note for the office
        </label>
        <textarea
          id={noteId}
          data-driver-focus=""
          rows={3}
          maxLength={NOTE_MAX}
          value={draft}
          disabled={sending}
          aria-busy={sending}
          placeholder="Optional, for example: passenger running late"
          onChange={(e) => edit(e.target.value)}
          style={{
            boxSizing: 'border-box',
            width: '100%',
            padding: 16,
            background: 'var(--admin-input-bg)',
            border: '1px solid var(--admin-border-strong)',
            borderRadius: 'var(--admin-radius-md)',
            color: 'var(--admin-text)',
            // 16px so iOS does not zoom into the field.
            fontFamily: 'inherit',
            fontSize: 'var(--driver-fs-body)',
            fontWeight: 400,
            lineHeight: 1.5,
            overflowWrap: 'anywhere',
            resize: 'vertical',
          }}
        />
        <button
          type="button"
          data-driver-focus=""
          disabled={!canSend}
          onClick={send}
          style={{
            boxSizing: 'border-box',
            width: '100%',
            minHeight: 48,
            padding: '0 16px',
            background: 'transparent',
            border: '1px solid var(--admin-border-strong)',
            borderRadius: 'var(--admin-radius-md)',
            color: 'var(--admin-text)',
            fontFamily: 'inherit',
            fontSize: 'var(--driver-fs-body)',
            fontWeight: 500,
            lineHeight: 1.5,
            cursor: canSend ? 'pointer' : 'default',
            opacity: canSend ? 1 : 0.6,
          }}
        >
          {sending ? 'Sending…' : 'Send note'}
        </button>
        {state === 'saved' ? (
          <p
            role="status"
            style={{
              margin: 0,
              color: 'var(--status-ok-fg)',
              fontSize: 'var(--driver-fs-body)',
              fontWeight: 400,
              lineHeight: 1.5,
            }}
          >
            Note sent
          </p>
        ) : null}
        {state === 'error' ? (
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
            {NOTE_ERROR}
          </p>
        ) : null}
      </div>
    </div>
  )
}
