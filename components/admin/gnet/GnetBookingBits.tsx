import React, { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { BadgeShell } from '../StatusBadge'
import { errorStyle } from '../adminFieldStyles'
import { ChevronRight } from 'lucide-react'
import { gnetDisplay, type AdminBooking, type AdminLocationParts, type AdminReservationContent } from '../bookingTypes'
import {
  DISPLAY_NOTE_SCOPES,
  NAME_NOT_GIVEN,
  OVER_CAPACITY_LABEL,
  PHONE_NOT_GIVEN,
  countMismatchLabel,
  effectivePassengerCount,
  isOverCapacity,
  noteCaption,
  overCapacityHelper,
  airportLine,
  passengerCountLabel,
  passengerDisplayName,
  sortNotesForDisplay,
  type DisplayNoteScope,
} from '@/lib/reservation-display'
import { TEST_SENDER_LABEL } from '@/lib/gnet-test-flag'
import { NoteText } from '@/components/NoteText'

// Phase 95 (MAP-01, MAP-02, D-15): the GNet-only pieces of a booking, shared by the detail panel, the list and the
// board. Presentational only. Partner-supplied text (type, account name, account number) is rendered as React text
// and wraps; nothing here injects markup (T-95-20).

const wrapText: React.CSSProperties = { overflowWrap: 'anywhere' }
const mutedLabel: React.CSSProperties = { fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)' }

/** A price still counts as "calculating" for this long after intake (UI-SPEC price marker). */
const CALCULATING_WINDOW_MS = 120_000

/** Open statuses from the confirmation on: the database writes no calculated price any more (Phase 99, D-18). */
const PRICE_LOCKED_STATUSES: ReadonlySet<string> = new Set(['confirmed', 'assigned', 'en_route', 'on_location', 'on_board'])

/** True for a GNet booking with no price yet: amount_eur null and amount_czk 0 (D-15). Strict, so a real 0 never matches. */
export function gnetHasNoPrice(
  booking: Pick<AdminBooking, 'booking_source' | 'amount_eur' | 'amount_czk'>,
): boolean {
  return booking.booking_source === 'gnet' && booking.amount_eur === null && booking.amount_czk === 0
}

/** `Requested: {TYPE} → Dispatched: {Class}` plus the Substitution chip when it applies. GNet bookings only. */
export function GnetVehicleLine({ booking }: { booking: Pick<AdminBooking, 'id' | 'vehicle_class' | 'gnet'> }) {
  const g = gnetDisplay(booking)
  return (
    <div
      data-testid={`gnet-vehicle-line-${booking.id}`}
      style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', ...wrapText }}
    >
      {g.requestedType && (
        <>
          <span style={wrapText}>
            <span style={mutedLabel}>Requested:</span>{' '}
            <span style={{ fontFamily: 'monospace', color: 'var(--admin-text)', ...wrapText }}>{g.requestedType}</span>
          </span>
          <span aria-hidden="true">→</span>
        </>
      )}
      <span>
        <span style={mutedLabel}>Dispatched:</span>{' '}
        <span style={{ color: 'var(--admin-text)' }}>{g.dispatchedLabel}</span>
      </span>
      {g.substitution && (
        <span data-testid={`gnet-substitution-${booking.id}`}>
          <BadgeShell family="amber" label="Substitution" />
        </span>
      )}
    </div>
  )
}

/** More passengers shown than this are collapsed behind a "Show {n} more" button (UI-SPEC A2.4). */
const PASSENGER_COLLAPSE_AFTER = 6

/** The helper sentence of the seat limit marker, or null when the booking is within its seats (D-03). */
function seatLimitHelper(
  booking: Pick<AdminBooking, 'booking_source' | 'vehicle_class' | 'passengers' | 'reservation'>,
): string | null {
  // The larger of the stated count and the listed passenger rows, the figure the driver loader uses too (WR-05, D-03):
  // a partner that omits the count but lists five people still gets the marker.
  const effective = effectivePassengerCount(booking.passengers, booking.reservation?.passengers.length ?? 0)
  const over = isOverCapacity({
    bookingSource: booking.booking_source,
    vehicleClass: booking.vehicle_class,
    passengerCount: effective,
  })
  return over ? overCapacityHelper(effective, booking.vehicle_class) : null
}

/**
 * The amber "Over seat limit" chip (D-03). Derived at render from the live vehicle_class and the passenger count the
 * partner sent, so an office class change sets or clears it at once; no stored flag. Renders nothing when within seats.
 * The helper sentence sits in the chip's title; `withHelper` also prints it under the chip.
 */
export function GnetOverCapacityChip({
  booking,
  withHelper = false,
}: {
  booking: Pick<AdminBooking, 'id' | 'booking_source' | 'vehicle_class' | 'passengers' | 'reservation'>
  withHelper?: boolean
}) {
  const helper = seatLimitHelper(booking)
  if (!helper) return null
  return (
    <>
      <span data-testid={`gnet-over-capacity-${booking.id}`} title={helper} style={{ display: 'inline-flex', maxWidth: '100%' }}>
        <BadgeShell family="amber" label={OVER_CAPACITY_LABEL} />
      </span>
      {withHelper && (
        <span data-testid={`gnet-over-capacity-helper-${booking.id}`} style={{ ...mutedLabel, flexBasis: '100%', ...wrapText }}>
          {helper}
        </span>
      )}
    </>
  )
}

/**
 * Phase 96 (RECV-04, D-01..D-03, FI-5 evidence): the passengers of a partner reservation. Top to bottom: the count line
 * with the seat limit chip and its helper, the name sign in its own box (exactly as sent), then every passenger with
 * first, middle and last name and every phone number on its own line. Plain text on purpose, no tel: link: the office
 * reads and copies numbers, the call actions belong to the driver. Partner text is React text and wraps, never markup
 * (T-96-29). Renders nothing without passenger rows (the panel then keeps its single count cell).
 */
export function GnetPassengersBlock({
  booking,
}: {
  booking: Pick<AdminBooking, 'id' | 'reservation' | 'passengers' | 'vehicle_class' | 'booking_source'>
}) {
  const [expanded, setExpanded] = useState(false)
  const passengers = booking.reservation?.passengers ?? []
  if (passengers.length === 0) return null

  const nameSign = booking.reservation?.nameSign ?? null
  const named = passengers.filter((p) => passengerDisplayName(p) !== null).length
  const effective = effectivePassengerCount(booking.passengers, passengers.length)
  const mismatch = countMismatchLabel(effective, named)
  const collapsible = passengers.length > PASSENGER_COLLAPSE_AFTER
  const shown = collapsible && !expanded ? passengers.slice(0, PASSENGER_COLLAPSE_AFTER) : passengers
  const hidden = passengers.length - PASSENGER_COLLAPSE_AFTER

  return (
    <div data-testid={`gnet-passengers-${booking.id}`} style={{ display: 'flex', flexDirection: 'column', gap: '16px', ...wrapText }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
          <span style={{ color: 'var(--admin-text)' }}>{passengerCountLabel(effective)}</span>
          <GnetOverCapacityChip booking={booking} withHelper />
        </div>
        {mismatch && (
          <span data-testid={`gnet-passenger-mismatch-${booking.id}`} style={{ ...mutedLabel, ...wrapText }}>
            {mismatch}
          </span>
        )}
      </div>

      {nameSign && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <span style={{ fontSize: 'var(--admin-fs-label)', fontWeight: 'var(--admin-fw-strong)', color: 'var(--admin-text-muted)' }}>
            Name sign
          </span>
          <div
            data-testid={`gnet-name-sign-${booking.id}`}
            style={{
              background: 'var(--admin-hover)',
              border: '1px solid var(--admin-border-strong)',
              borderRadius: 'var(--admin-radius-md)',
              padding: '16px',
              color: 'var(--admin-text)',
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
            }}
          >
            {nameSign}
          </div>
        </div>
      )}

      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {shown.map((p) => {
          const name = passengerDisplayName(p)
          return (
            <li
              key={p.position}
              data-testid={`gnet-passenger-${booking.id}-${p.position}`}
              style={{ display: 'flex', flexDirection: 'column', gap: '4px', ...wrapText }}
            >
              {name ? (
                <span style={{ color: 'var(--admin-text)', ...wrapText }}>{name}</span>
              ) : (
                <span style={{ color: 'var(--admin-text-muted)' }}>{NAME_NOT_GIVEN}</span>
              )}
              {p.phones.length > 0 ? (
                p.phones.map((phone, i) => (
                  <span key={`${i}-${phone}`} style={{ color: 'var(--admin-text)', fontVariantNumeric: 'tabular-nums', ...wrapText }}>
                    {phone}
                  </span>
                ))
              ) : (
                <span style={{ color: 'var(--admin-text-muted)' }}>{PHONE_NOT_GIVEN}</span>
              )}
            </li>
          )
        })}
      </ol>

      {collapsible && (
        <button
          type="button"
          data-testid={`gnet-passengers-toggle-${booking.id}`}
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          style={{
            alignSelf: 'flex-start',
            minHeight: '44px',
            padding: '0',
            background: 'none',
            border: 'none',
            color: 'var(--admin-text)',
            fontFamily: 'var(--font-montserrat)',
            fontSize: 'var(--admin-fs-body)',
            textDecoration: 'underline',
            cursor: 'pointer',
          }}
        >
          {expanded ? 'Show fewer' : `Show ${hidden} more`}
        </button>
      )}
    </div>
  )
}

// ─── Address parts (Phase 96, RECV-05, D-15, FI-4 evidence) ──────────────────────────────────────

/** The single parts the disclosure lists, in order. Landmark is added only when the partner sent one. */
const PART_ROWS: ReadonlyArray<{ key: 'line' | 'city' | 'state' | 'postcode' | 'country'; label: string }> = [
  { key: 'line', label: 'Line' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'postcode', label: 'Postcode' },
  { key: 'country', label: 'Country' },
]

function partText(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** True when at least one of the five parts or the landmark carries text (airport data has its own line). */
function hasAddressParts(parts: AdminLocationParts | null | undefined): parts is AdminLocationParts {
  if (!parts) return false
  return [parts.line, parts.city, parts.state, parts.postcode, parts.country, parts.landmark].some((v) => partText(v) !== '')
}

// The chevron turns with the native open state; the transition is dropped under prefers-reduced-motion (UI-SPEC A3).
const ADDRESS_PARTS_CSS = `
.gnet-address-parts > summary { list-style: none; }
.gnet-address-parts > summary::-webkit-details-marker { display: none; }
.gnet-address-parts .gnet-address-parts-chevron { transition: transform 150ms ease; }
.gnet-address-parts[open] .gnet-address-parts-chevron { transform: rotate(90deg); }
@media (prefers-reduced-motion: reduce) {
  .gnet-address-parts .gnet-address-parts-chevron { transition: none; }
}
`

/**
 * The address of one leg (pickup, drop-off or a stop) in parts: a closed native details element titled "Address parts"
 * with Line, City, State, Postcode, Country and Landmark when present. A missing part reads "-" muted. Renders nothing
 * without parts. Partner text is React text and wraps, never markup (T-96-50). Leg ids: 'pickup', 'dropoff', 'stop-{n}'.
 */
export function GnetAddressParts({
  bookingId,
  leg,
  parts,
}: {
  bookingId: string
  leg: string
  parts: AdminLocationParts | null | undefined
}) {
  if (!hasAddressParts(parts)) return null
  const rows = PART_ROWS.map((r) => ({ label: r.label, value: partText(parts[r.key]) }))
  const landmark = partText(parts.landmark)
  if (landmark) rows.push({ label: 'Landmark', value: landmark })
  return (
    <details data-testid={`gnet-address-parts-${bookingId}-${leg}`} className="gnet-address-parts" style={{ ...wrapText }}>
      <style>{ADDRESS_PARTS_CSS}</style>
      <summary
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '4px',
          minHeight: '44px',
          cursor: 'pointer',
          fontSize: 'var(--admin-fs-label)',
          color: 'var(--admin-text-muted)',
        }}
      >
        <ChevronRight size={16} aria-hidden="true" className="gnet-address-parts-chevron" />
        <span>Address parts</span>
      </summary>
      <dl
        style={{
          display: 'grid',
          gridTemplateColumns: 'auto 1fr',
          gap: '4px 16px',
          margin: 0,
          paddingLeft: '8px',
          paddingBottom: '8px',
        }}
      >
        {rows.map((r) => (
          <React.Fragment key={r.label}>
            <dt style={{ ...mutedLabel, ...wrapText }}>{r.label}</dt>
            <dd style={{ margin: 0, color: r.value ? 'var(--admin-text)' : 'var(--admin-text-muted)', ...wrapText }}>
              {r.value || '-'}
            </dd>
          </React.Fragment>
        ))}
      </dl>
    </details>
  )
}

/**
 * The airport of an airport leg, always visible under the address line (outside the disclosure): the caption "Airport"
 * and "PRG · LH 1234" (airline code 00 reads FBO). Renders nothing for a leg without airport data (D-15).
 */
export function GnetAirportLine({
  bookingId,
  leg,
  parts,
}: {
  bookingId: string
  leg: string
  parts: AdminLocationParts | null | undefined
}) {
  const line = parts ? airportLine(parts) : null
  if (!line) return null
  return (
    <div data-testid={`gnet-airport-line-${bookingId}-${leg}`} style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 8px', alignItems: 'baseline', ...wrapText }}>
      <span style={mutedLabel}>Airport</span>
      <span style={{ color: 'var(--admin-text)', ...wrapText }}>{line}</span>
    </div>
  )
}

// ─── Partner notes (Phase 96, NOTE-01, D-08..D-10) ───────────────────────────────────────────────

type NoteRow = {
  scope: DisplayNoteScope
  stopPosition: number | null
  body: string
  context: string | null
  visible: boolean
  pending: boolean
  failed: boolean
  /** The last try was refused because the partner changed the text meanwhile (HTTP 409 note_changed). */
  changed: boolean
}

const SWITCH_ERROR = 'Could not change visibility. Try again.'
const NOTE_CHANGED_ERROR = 'The partner changed this note. Close and reopen the booking to read the new text.'

const visuallyHidden: React.CSSProperties = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  margin: '-1px',
  padding: 0,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
}

function noteKey(scope: string, stopPosition: number | null): string {
  return scope === 'stop' ? `stop-${stopPosition}` : scope
}

/** The notes the Partner notes block shows: every note except the name sign (it sits in the passengers block). */
function blockNotes(booking: Pick<AdminBooking, 'reservation'>) {
  return (booking.reservation?.notes ?? []).filter(
    (n) => n.scope !== 'name_sign' && (DISPLAY_NOTE_SCOPES as ReadonlyArray<string>).includes(n.scope),
  )
}

/**
 * A short stable digest of the note TEXT of a reservation: scope, stop position, context and body of every note, in
 * order (32-bit FNV-1a, hex). The visibility flag is left out on purpose: the panel keys the notes block with it, so the
 * office's own switch must not remount the block (its announcement stays), while a partner change of text or position
 * does (WR-04). A partner UPDATE only changes a note's visibility together with its text or position (plan 96-19).
 */
export function notesTextDigest(notes: ReadonlyArray<Pick<AdminReservationContent['notes'][number], 'scope' | 'stopPosition' | 'context' | 'body'>>): string {
  let h = 0x811c9dc5
  const feed = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i)
      h = Math.imul(h, 0x01000193)
    }
  }
  for (const n of notes) {
    // unit and record separators keep text from sliding across a field boundary
    feed(`${n.scope}\u001f${n.stopPosition ?? ''}\u001f${n.context ?? ''}\u001f${n.body}\u001e`)
  }
  return (h >>> 0).toString(16)
}

/** True when the booking has at least one partner note row for the Partner notes block (a legacy booking has none). */
export function hasGnetNotes(booking: Pick<AdminBooking, 'booking_source' | 'reservation'>): boolean {
  return booking.booking_source === 'gnet' && blockNotes(booking).length > 0
}

/**
 * The partner notes of a GNet reservation, one row per note in the fixed order (trip, pickup, drop-off, stops, driver,
 * other, affiliate), each with its caption, its body as plain text and the office's "Show to driver" switch. The
 * affiliate note has no switch: it is office only and is never shown to the driver (D-09). An unrecognised note arrives
 * with the switch off and is captioned with the GNet context as sent (D-10). The switch saves at once through
 * PATCH /api/admin/bookings/{id}/notes; while it runs the control is disabled, a failure reverts it. Partner text is
 * React text, never markup (T-96-29). Renders nothing without notes.
 */
export function GnetNotesBlock({
  booking,
  onVisibilityChange,
}: {
  booking: Pick<AdminBooking, 'id' | 'reservation'>
  /** Called once after a switch was saved (HTTP 200), never after a failure or a 409, so the list row can follow (WR-04). */
  onVisibilityChange?: (change: { scope: string; stopPosition: number | null; visible: boolean }) => void
}) {
  const [rows, setRows] = useState<NoteRow[]>(() =>
    sortNotesForDisplay(blockNotes(booking)).map((n) => ({
      scope: n.scope as DisplayNoteScope,
      stopPosition: n.stopPosition,
      body: n.body,
      context: n.context,
      visible: n.scope === 'affiliate' ? false : n.visibleToDriver,
      pending: false,
      failed: false,
      changed: false,
    })),
  )
  const [announcement, setAnnouncement] = useState('')
  const inFlight = useRef(new Set<string>())

  if (rows.length === 0) return null

  const patchRow = (key: string, change: Partial<NoteRow>) =>
    setRows((current) => current.map((r) => (noteKey(r.scope, r.stopPosition) === key ? { ...r, ...change } : r)))

  async function toggle(row: NoteRow) {
    const key = noteKey(row.scope, row.stopPosition)
    if (inFlight.current.has(key)) return
    inFlight.current.add(key)
    const next = !row.visible
    patchRow(key, { visible: next, pending: true, failed: false, changed: false })
    try {
      const res = await fetch(`/api/admin/bookings/${booking.id}/notes`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: row.scope,
          ...(row.scope === 'stop' ? { stop_position: row.stopPosition } : {}),
          visible_to_driver: next,
          // The text the office is looking at: the server refuses the switch when the stored text differs (CR-01).
          body: row.body,
        }),
      })
      if (res.status === 409) {
        patchRow(key, { visible: row.visible, pending: false, failed: true, changed: true })
        return
      }
      if (!res.ok) throw new Error('patch failed')
      patchRow(key, { pending: false })
      onVisibilityChange?.({ scope: row.scope, stopPosition: row.scope === 'stop' ? row.stopPosition : null, visible: next })
      const caption = noteCaption(row.scope, row.stopPosition, 'office', row.context)
      setAnnouncement(`${caption} is now ${next ? 'shown to' : 'hidden from'} the driver.`)
    } catch {
      patchRow(key, { visible: row.visible, pending: false, failed: true, changed: false })
    } finally {
      inFlight.current.delete(key)
    }
  }

  return (
    <div data-testid={`gnet-notes-${booking.id}`} style={{ display: 'flex', flexDirection: 'column', ...wrapText }}>
      <div role="status" aria-live="polite" data-testid={`gnet-notes-live-${booking.id}`} style={visuallyHidden}>
        {announcement}
      </div>
      {rows.map((row) => {
        const key = noteKey(row.scope, row.stopPosition)
        const switchId = `gnet-note-switch-${booking.id}-${key}`
        const errorId = `gnet-note-error-${booking.id}-${key}`
        const context = row.context?.trim() ?? ''
        return (
          <div
            key={key}
            data-testid={`gnet-note-${booking.id}-${key}`}
            style={{
              borderTop: '1px solid var(--admin-border)',
              padding: '16px 0',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              ...wrapText,
            }}
          >
            <span style={{ fontSize: 'var(--admin-fs-label)', fontWeight: 'var(--admin-fw-strong)', color: 'var(--admin-text-muted)' }}>
              {row.scope === 'other' && context ? (
                <>
                  Other note (<span style={{ fontFamily: 'monospace' }}>{context}</span>)
                </>
              ) : (
                noteCaption(row.scope, row.stopPosition, 'office', row.context)
              )}
            </span>
            <span style={{ color: 'var(--admin-text)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><NoteText body={row.body} /></span>
            {row.scope === 'affiliate' ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
                <BadgeShell family="neutral" label="Office only" />
                <span style={mutedLabel}>Never shown to the driver.</span>
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
                  <input
                    id={switchId}
                    data-testid={switchId}
                    type="checkbox"
                    role="switch"
                    aria-checked={row.visible}
                    checked={row.visible}
                    disabled={row.pending}
                    aria-describedby={row.failed ? errorId : undefined}
                    onChange={() => void toggle(row)}
                    style={{ accentColor: 'var(--admin-accent)' }}
                  />
                  <label htmlFor={switchId} style={{ color: 'var(--admin-text)', cursor: row.pending ? 'default' : 'pointer' }}>
                    Show to driver
                  </label>
                </div>
                {row.failed && (
                  <span id={errorId} role="alert" data-testid={errorId} style={errorStyle}>
                    {row.changed ? NOTE_CHANGED_ERROR : SWITCH_ERROR}
                  </span>
                )}
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}

/**
 * The partner of a GNet booking: name (account number when the name is empty), the account number beneath in
 * monospace, the Test sender chip for a test sender, the New partner chip and the review link while the partner is in
 * review. Renders nothing without a partner.
 */
export function GnetPartnerValue({ booking }: { booking: Pick<AdminBooking, 'id' | 'gnet'> }) {
  const partner = booking.gnet?.partner
  if (!partner) return null
  const name = partner.name?.trim() ?? ''
  const account = partner.account_number?.trim() ?? ''
  const title = name || account
  const inReview = partner.review_state === 'to_review'
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start', minWidth: 0, maxWidth: '100%' }}>
      <span style={{ color: 'var(--admin-text)', ...wrapText }}>{title}</span>
      {account && account !== title && (
        <span style={{ fontFamily: 'monospace', fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)', ...wrapText }}>
          {account}
        </span>
      )}
      {partner.is_service_record && <BadgeShell family="neutral" label="Service record" />}
      {partner.is_test && (
        <span data-testid={`gnet-test-sender-${booking.id}`}>
          <BadgeShell family="neutral" label={TEST_SENDER_LABEL} />
        </span>
      )}
      {inReview && (
        <>
          <span data-testid={`gnet-new-partner-${booking.id}`}>
            <BadgeShell family="amber" label="New partner" />
          </span>
          <Link
            href="/admin/gnet/partners"
            style={{
              display: 'inline-flex', alignItems: 'center', minHeight: '44px',
              color: 'var(--admin-accent-text)', fontSize: 'var(--admin-fs-label)',
            }}
          >
            Review in GNet partners
          </Link>
        </>
      )}
    </div>
  )
}

/**
 * The marker for a GNet booking that has no price yet (amount_eur null and amount_czk 0): "Calculating..." while the
 * intake calculation is pending and fresh, otherwise "Price not calculated". Renders nothing once a price exists.
 */
export function GnetPriceMarker({
  booking,
  now,
  withHelper = false,
}: {
  booking: Pick<AdminBooking, 'id' | 'booking_source' | 'amount_eur' | 'amount_czk' | 'created_at' | 'gnet' | 'status'>
  now?: number
  withHelper?: boolean
}) {
  // Lazy initialiser: the clock is read once on mount, not on every render. The timer below re-renders the marker the
  // moment the 2-minute window ends so "Calculating..." does not stay stale on a panel left open.
  const [mountedAt] = useState(() => Date.now())
  const [expired, setExpired] = useState(false)
  const hasNoPrice = gnetHasNoPrice(booking)
  const created = Date.parse(booking.created_at)
  const pending = booking.gnet?.price_calc_state === 'pending' && Number.isFinite(created)
  const reference = now ?? mountedAt
  const age = reference - created
  const calculating = hasNoPrice && pending && age >= 0 && age < CALCULATING_WINDOW_MS && !expired

  useEffect(() => {
    if (!calculating || now !== undefined) return
    const timer = setTimeout(() => setExpired(true), CALCULATING_WINDOW_MS - age + 50)
    return () => clearTimeout(timer)
  }, [calculating, now, age])

  if (!hasNoPrice) return null
  const label = calculating ? 'Calculating...' : 'Price not calculated'
  // A calculation that ended after the confirmation is not retried, whatever stopped it.
  const locked = booking.gnet?.price_calc_state === 'failed' && PRICE_LOCKED_STATUSES.has(booking.status)
  return (
    <div style={{ marginBottom: '8px' }}>
      <span data-testid={`gnet-price-marker-${booking.id}`} title={label}>
        <BadgeShell family={calculating ? 'neutral' : 'warn'} label={label} />
      </span>
      {withHelper && (
        <div style={{ ...mutedLabel, marginTop: '4px', ...wrapText }}>
          {locked
            ? 'No price is calculated automatically once a booking is confirmed. Enter the partner price below.'
            : 'The distance service did not answer. It is retried automatically. You can also enter the partner price below.'}
        </div>
      )}
    </div>
  )
}
