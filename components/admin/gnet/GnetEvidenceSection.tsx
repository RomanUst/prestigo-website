'use client'
import React, { useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { BadgeShell } from '../StatusBadge'
import { STATUS_LABELS, gnetDisplay, type AdminBooking, type AdminLocationParts } from '../bookingTypes'
import {
  GnetAddressParts,
  GnetAirportLine,
  GnetPassengersBlock,
  GnetVehicleLine,
  hasGnetNotes,
} from './GnetBookingBits'
import { GnetExchangeList } from './GnetExchangeList'
import { formatExchangeTime } from './pushTime'
import { vehicleLabel } from '@/lib/fleet'
import { isExchangeRow } from '@/lib/gnet-exchange-log'
import type { BookingEvidence, EvidencePartnerEvent, EvidencePartnerValue } from '@/lib/gnet-exchange-read'
import { officeFieldLabel } from '@/lib/gnet-partner-change'
import {
  DISPLAY_NOTE_SCOPES,
  clientNameDisplay,
  effectivePassengerCount,
  noteCaption,
  passengerCountLabel,
  sortNotesForDisplay,
  type DisplayNoteScope,
} from '@/lib/reservation-display'

// Phase 100 plan 29 (CERT-02, D-26, D-27, A-07, A-08): everything GNet asks to see for one reservation, in a fixed order,
// in the booking view of a GNet booking. Closed by default; while closed there is no body and no request. Read only: no
// control here changes data. Items 1 to 5 read the booking already on screen; items 6 to 8 come from one request made on
// opening. Every failure stays inside the section. Partner text is React text and wraps, never markup (T-100-115).

const TITLE = 'GNet evidence'
const HELPER = "The reservation as GNet's reviewer asks to see it, the partner's changes and the exchange. Read only."
const LOADING = 'Loading...'
const PICKUP_HELPER = 'Stored exactly as the partner sent it: local time at the pickup place, not converted.'
const NO_STOPS = 'No stops in this reservation.'
const NO_ADDRESS = 'Address not stored.'
const NO_PASSENGER_LIST = 'No passenger list stored.'
const NOT_READ = 'Could not read this part. Reload the bookings list.'
const PARTS_NOT_READ =
  'Could not read the structured address parts of the pickup and drop-off. Reload the bookings list.'
const ASSIGNED_NOT_READ = 'Could not read the assigned vehicle. Reload the bookings list.'
const VEHICLE_NOT_READ = "Could not read the partner's vehicle request. Reload the bookings list."
const OLD_NOTES_LABEL = 'Notes (stored before per-field notes)'
const NO_REQUESTED_TYPE = 'The requested type was not recorded for this reservation.'
const ASSIGNED_VEHICLE = 'Assigned vehicle:'
const NOT_CHOSEN = 'not chosen.'
const SHOWN = 'Shown to the driver'
const HIDDEN = 'Hidden from the driver'
const OFFICE_ONLY = 'Office only'
const NEVER_SHOWN = 'Never shown to the driver.'
const NOTES_FOOTER = 'To change what the driver sees, use Partner notes above.'
const NO_NOTES = 'The partner sent no notes.'
const CHANGED_HELPER =
  'The partner has changed this reservation since the first request. Earlier values are under Partner changes below.'
const RELOAD = 'Reload evidence'
const loadedAtLine = (time: string) =>
  `Partner changes, partner cancel and the exchange were loaded at ${time}. The fields above follow the booking.`
const reloadFailedLine = (time: string) => `Could not reload. The answer below is from ${time}.`
const LOAD_ERROR = 'Could not load the partner requests and the exchange.'
const FIELDS_ABOVE = 'The fields above come from the booking.'
const TRY_AGAIN = 'Try again'
const REASON_SENT = 'Reason sent to the partner:'
const VALUES_UNREADABLE = 'Old and new values could not be read. See Change history above.'
const NO_CHANGE = 'The partner has not sent a change for this reservation.'
const EVENTS_UNREADABLE = 'Could not read the partner requests.'
const ANSWERED_CANCELLED = 'We answered: cancelled.'
const STATUS_BEFORE = 'Status before the cancel:'
const EXACT_ANSWER = 'The exact answer is in the exchange below.'
const NO_CANCEL = 'The partner has not asked to cancel this reservation.'
// The history field names of a partner request (migrations 116 and 117).
const ASKED_PREFIX = 'partner_request:'
const CANCEL_FIELD = 'partner_cancel'

const HEADINGS = {
  1: ['Pickup date and time', 'FI-3'],
  2: ['Route', 'FI-4'],
  3: ['Passengers', 'FI-5'],
  4: ['Vehicle', 'FI-6'],
  5: ['Notes', 'FI-7'],
  6: ['Partner changes', 'FI-20'],
  7: ['Partner cancel', 'FI-23'],
  8: ['Exchange', null],
} as const

type ItemNumber = keyof typeof HEADINGS

const textStyle: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  color: 'var(--admin-text)',
  lineHeight: 1.5,
  overflowWrap: 'anywhere',
  margin: 0,
}
const mutedText: React.CSSProperties = { ...textStyle, color: 'var(--admin-text-muted)' }
const mutedLabel: React.CSSProperties = { ...mutedText, fontSize: 'var(--admin-fs-label)' }
const strongLabel: React.CSSProperties = { ...mutedLabel, fontWeight: 'var(--admin-fw-strong)' }
const preWrap: React.CSSProperties = { ...textStyle, whiteSpace: 'pre-wrap' }
const column: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: '8px' }
const plainList: React.CSSProperties = { ...column, gap: '16px', listStyle: 'none', margin: 0, padding: 0 }

// The chevron turns with the open state; the transition is dropped under prefers-reduced-motion.
const CHEVRON_CSS = `
.gnet-evidence-chevron { transition: transform 150ms ease; }
@media (prefers-reduced-motion: reduce) {
  .gnet-evidence-chevron { transition: none; }
}
`

function Item({ n, id, children }: { n: ItemNumber; id: string; children: React.ReactNode }) {
  const [title, check] = HEADINGS[n]
  return (
    <div
      data-testid={`gnet-evidence-item-${n}-${id}`}
      style={{ ...column, borderTop: '1px solid var(--admin-border)', padding: '16px 0' }}
    >
      <h4 style={strongLabel}>
        {title}
        {check && <span style={{ fontWeight: 400 }}> {check}</span>}
      </h4>
      {children}
    </div>
  )
}

function RouteLeg({
  bookingId,
  caption,
  leg,
  address,
  parts,
}: {
  bookingId: string
  caption: string
  leg: string
  address: string | null | undefined
  parts: AdminLocationParts | null | undefined
}) {
  return (
    <li style={{ ...column, gap: '4px' }}>
      <span style={mutedLabel}>{caption}</span>
      {address ? <span style={textStyle}>{address}</span> : <span style={mutedText}>{NO_ADDRESS}</span>}
      <GnetAirportLine bookingId={bookingId} leg={leg} parts={parts} />
      <GnetAddressParts bookingId={bookingId} leg={leg} parts={parts} />
    </li>
  )
}

function Route({ booking }: { booking: AdminBooking }) {
  const stops = [...(booking.stops ?? [])].sort((a, b) => a.position - b.position)
  const legs = booking.reservation?.locationParts
  return (
    <>
      <ol style={plainList}>
        <RouteLeg
          bookingId={booking.id}
          caption="Pickup"
          leg="evidence-pickup"
          address={booking.origin_address}
          parts={legs?.pickup}
        />
        {stops.map((s) => (
          <RouteLeg
            key={s.position}
            bookingId={booking.id}
            caption={`Stop ${s.position}`}
            leg={`evidence-stop-${s.position}`}
            address={s.address}
            parts={s.parts}
          />
        ))}
        <RouteLeg
          bookingId={booking.id}
          caption="Drop-off"
          leg="evidence-dropoff"
          address={booking.destination_address}
          parts={legs?.dropoff}
        />
      </ol>
      {stops.length === 0 && <p style={mutedText}>{NO_STOPS}</p>}
      {/* The parts of the pickup and drop-off come with the content; the stops carry their own. */}
      {!booking.reservation && <p style={mutedText}>{PARTS_NOT_READ}</p>}
    </>
  )
}

function Passengers({ booking }: { booking: AdminBooking }) {
  const reservation = booking.reservation
  if (reservation && reservation.passengers.length > 0) return <GnetPassengersBlock booking={booking} />
  const lead = clientNameDisplay({
    firstName: booking.client_first_name,
    lastName: booking.client_last_name,
    bookingSource: booking.booking_source,
  })
  const count = `${passengerCountLabel(effectivePassengerCount(booking.passengers, 0))}.`
  return (
    <>
      {/* The loader puts a reservation object on every partner row it could read, so none means the read failed. */}
      {reservation ? (
        <p style={textStyle}>{`${NO_PASSENGER_LIST} ${count}`}</p>
      ) : (
        <>
          <p style={mutedText}>{NOT_READ}</p>
          <p style={textStyle}>{count}</p>
        </>
      )}
      <p style={lead.missing ? mutedText : textStyle}>{lead.text}</p>
    </>
  )
}

function Vehicle({ booking }: { booking: AdminBooking }) {
  return (
    <>
      <GnetVehicleLine booking={booking} />
      {!booking.gnet ? (
        <p style={mutedText}>{VEHICLE_NOT_READ}</p>
      ) : (
        gnetDisplay(booking).requestedType === null && <p style={mutedText}>{NO_REQUESTED_TYPE}</p>
      )}
      {booking.trip_vehicle_unread && !booking.trip_vehicle ? (
        <p style={mutedText}>{ASSIGNED_NOT_READ}</p>
      ) : (
        <p style={textStyle}>
          {`${ASSIGNED_VEHICLE} ${booking.trip_vehicle ? vehicleLabel(booking.trip_vehicle) : NOT_CHOSEN}`}
        </p>
      )}
    </>
  )
}

type EvidenceNote = { scope: DisplayNoteScope; stopPosition: number | null; body: string; context: string | null; visible: boolean }

/** Every note of the reservation in display order. The name sign is kept apart from the notes and is always shown to the driver. */
function evidenceNotes(booking: AdminBooking): EvidenceNote[] {
  const reservation = booking.reservation
  if (!reservation) return []
  const notes: EvidenceNote[] = reservation.notes
    .filter((n) => (DISPLAY_NOTE_SCOPES as ReadonlyArray<string>).includes(n.scope))
    .map((n) => ({
      scope: n.scope as DisplayNoteScope,
      stopPosition: n.stopPosition,
      body: n.body,
      context: n.context,
      visible: n.visibleToDriver,
    }))
  if (reservation.nameSign && !notes.some((n) => n.scope === 'name_sign')) {
    notes.push({ scope: 'name_sign', stopPosition: null, body: reservation.nameSign, context: null, visible: true })
  }
  return sortNotesForDisplay(notes)
}

function Notes({ booking }: { booking: AdminBooking }) {
  if (!booking.reservation) return <p style={mutedText}>{NOT_READ}</p>
  const notes = evidenceNotes(booking)
  // A reservation from before Phase 96 has its partner text in the old field only, under the same rule as the Notes
  // cell of the booking view. The old field has no per-note switch, so no visibility line.
  const oldText = !hasGnetNotes(booking) && booking.special_requests?.trim() ? booking.special_requests : null
  if (notes.length === 0 && !oldText) return <p style={mutedText}>{NO_NOTES}</p>
  return (
    <>
      {oldText && (
        <>
          <span style={strongLabel}>{OLD_NOTES_LABEL}</span>
          <span style={preWrap}>{oldText}</span>
        </>
      )}
      {notes.length > 0 && (
        <ul style={plainList}>
          {notes.map((n, i) => (
            <li key={`${n.scope}-${n.stopPosition ?? i}`} style={{ ...column, gap: '4px' }}>
              <span style={strongLabel}>{noteCaption(n.scope, n.stopPosition, 'office', n.context)}</span>
              <span style={preWrap}>{n.body}</span>
              {n.scope === 'affiliate' ? (
                <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                  <BadgeShell family="neutral" label={OFFICE_ONLY} />
                  <span style={mutedLabel}>{NEVER_SHOWN}</span>
                </span>
              ) : (
                <span style={mutedLabel}>{n.visible ? SHOWN : HIDDEN}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {/* The block above exists only for notes it can switch or list; a name sign alone has none. */}
      {hasGnetNotes(booking) && <p style={mutedLabel}>{NOTES_FOOTER}</p>}
    </>
  )
}

function EventHeader({ family, label, at }: { family: 'ok' | 'danger'; label: string; at: string }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
      <BadgeShell family={family} label={label} />
      <time dateTime={at} style={{ ...mutedLabel, fontVariantNumeric: 'tabular-nums' }}>
        {formatExchangeTime(at)}
      </time>
    </div>
  )
}

function Reason({ text }: { text: string | null }) {
  if (!text) return null
  return (
    <>
      <p style={mutedLabel}>{REASON_SENT}</p>
      <p style={textStyle}>{text}</p>
    </>
  )
}

/** A value belongs to the event written at the same instant: the two strings are compared, never parsed dates. */
function valueOf(values: EvidencePartnerValue[] | null, at: string, field: string): EvidencePartnerValue | null {
  return values?.find((v) => v.at === at && v.field === field) ?? null
}

function PartnerChanges({
  events,
  values,
}: {
  events: EvidencePartnerEvent[] | null
  values: EvidencePartnerValue[] | null
}) {
  if (events === null) return <p style={mutedText}>{EVENTS_UNREADABLE}</p>
  const updates = events
    .filter((e) => e.kind === 'update')
    .map((event) => {
      const prefix = event.outcome === 'refused' ? ASKED_PREFIX : ''
      return { event, lines: event.fields.map((field) => ({ field, value: valueOf(values, event.at, prefix + field) })) }
    })
  if (updates.length === 0) return <p style={mutedText}>{NO_CHANGE}</p>
  const incomplete = updates.some((u) => u.lines.some((l) => l.value === null))
  return (
    <>
      <ol style={plainList}>
        {updates.map(({ event, lines }) => (
          <li key={event.id} style={{ ...column, gap: '4px' }}>
            {event.outcome === 'refused' ? (
              <EventHeader family="danger" label="Refused" at={event.at} />
            ) : (
              <EventHeader family="ok" label="Applied" at={event.at} />
            )}
            <Reason text={event.reasonText} />
            {lines.map(({ field, value }) => (
              <p key={field} style={preWrap}>
                {value
                  ? `${officeFieldLabel(field)}: ${value.oldValue || '-'} → ${value.newValue || '-'}`
                  : officeFieldLabel(field)}
              </p>
            ))}
          </li>
        ))}
      </ol>
      {incomplete && <p style={mutedLabel}>{VALUES_UNREADABLE}</p>}
    </>
  )
}

function PartnerCancel({ data }: { data: BookingEvidence }) {
  if (data.partnerEvents === null) return <p style={mutedText}>{EVENTS_UNREADABLE}</p>
  const cancels = data.partnerEvents.filter((e) => e.kind === 'cancel')
  if (cancels.length === 0) return <p style={mutedText}>{NO_CANCEL}</p>
  // Only an inbound cancel holds our answer: status pushes and other requests do not (a cancel older than the log).
  const answerLogged = data.exchanges?.some((row) => row.direction === 'in' && row.kind === 'cancel') ?? false
  return (
    <>
      <ol style={plainList}>
        {cancels.map((event) => {
          const before = valueOf(data.partnerValues, event.at, CANCEL_FIELD)?.oldValue
          return (
            <li key={event.id} style={{ ...column, gap: '4px' }}>
              {event.outcome === 'refused' ? (
                <>
                  <EventHeader family="danger" label="Refused" at={event.at} />
                  <Reason text={event.reasonText} />
                </>
              ) : (
                <>
                  <EventHeader family="danger" label="Cancelled" at={event.at} />
                  <p style={textStyle}>{ANSWERED_CANCELLED}</p>
                  {before && <p style={textStyle}>{`${STATUS_BEFORE} ${STATUS_LABELS[before] ?? before}.`}</p>}
                </>
              )}
            </li>
          )
        })}
      </ol>
      {answerLogged && <p style={mutedLabel}>{EXACT_ANSWER}</p>}
    </>
  )
}

/** The last good answer of the request and the moment it arrived. It stays on screen while a new one loads. */
type Answer = { data: BookingEvidence; loadedAt: string }
type EvidenceState = { answer: Answer | null; running: boolean; failed: boolean }

const isText = (value: unknown): value is string => typeof value === 'string'
const isTextOrNull = (value: unknown): boolean => value === null || isText(value)

// Every value an item prints or compares is checked: one wrong element would otherwise throw during render.
function isPartnerEvent(value: unknown): value is EvidencePartnerEvent {
  if (!value || typeof value !== 'object') return false
  const event = value as Record<keyof EvidencePartnerEvent, unknown>
  return (
    isText(event.id) &&
    isText(event.at) &&
    isText(event.kind) &&
    isText(event.outcome) &&
    isTextOrNull(event.reasonText) &&
    Array.isArray(event.fields) &&
    event.fields.every(isText)
  )
}

function isPartnerValue(value: unknown): value is EvidencePartnerValue {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<keyof EvidencePartnerValue, unknown>
  return isText(row.at) && isText(row.field) && isTextOrNull(row.oldValue) && isTextOrNull(row.newValue)
}

/** null means "could not be read": also a list with one element of the wrong shape. */
function checkedList<T>(part: unknown, ok: (value: unknown) => value is T): T[] | null {
  return Array.isArray(part) && part.every(ok) ? part : null
}

/** A part that is not a checked list reads as "could not be read", so a wrong answer never breaks the booking view. */
function toEvidence(body: unknown): BookingEvidence {
  if (!body || typeof body !== 'object') throw new Error('gnet_evidence_shape')
  const answer = body as Partial<Record<keyof BookingEvidence, unknown>>
  return {
    logStartsOn: typeof answer.logStartsOn === 'string' ? answer.logStartsOn : null,
    exchanges: checkedList(answer.exchanges, isExchangeRow),
    partnerEvents: checkedList(answer.partnerEvents, isPartnerEvent),
    partnerValues: checkedList(answer.partnerValues, isPartnerValue),
  }
}

const textButton: React.CSSProperties = {
  ...textStyle,
  minHeight: '44px',
  minWidth: '44px',
  padding: 0,
  background: 'none',
  border: 'none',
  textDecoration: 'underline',
  cursor: 'pointer',
}
const disabledButton: React.CSSProperties = { color: 'var(--admin-text-muted)', cursor: 'default' }

export function GnetEvidenceSection({ booking }: { booking: AdminBooking }) {
  const id = booking.id
  const [open, setOpen] = useState(false)
  const [{ answer, running, failed }, setEvidence] = useState<EvidenceState>({ answer: null, running: false, failed: false })
  // A second press before the answer must not send a second request.
  const inFlight = useRef(false)
  const buttonId = `gnet-evidence-button-${id}`
  const bodyId = `gnet-evidence-body-${id}`
  // Items 6 to 8 do not follow the list poll (no refetch on every change): they are dated, and the office reloads.
  const data = answer?.data ?? null
  const loadedAt = answer ? formatExchangeTime(answer.loadedAt) : null
  const changed = data?.partnerEvents?.some((e) => e.kind === 'update' && e.outcome === 'applied') ?? false

  async function load() {
    if (inFlight.current) return
    inFlight.current = true
    setEvidence((previous) => ({ answer: previous.answer, running: true, failed: false }))
    try {
      const res = await fetch(`/api/admin/bookings/${id}/gnet-evidence`)
      if (!res.ok) throw new Error('gnet_evidence_fetch_failed')
      const next = { data: toEvidence(await res.json()), loadedAt: new Date().toISOString() }
      setEvidence({ answer: next, running: false, failed: false })
    } catch {
      setEvidence((previous) => ({ answer: previous.answer, running: false, failed: true }))
    } finally {
      inFlight.current = false
    }
  }

  return (
    <section data-testid={`gnet-evidence-${id}`} style={{ ...column, gap: '4px' }}>
      <style>{CHEVRON_CSS}</style>
      <h3 style={{ margin: 0 }}>
        <button
          type="button"
          id={buttonId}
          data-testid={`gnet-evidence-toggle-${id}`}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={(e) => {
            e.stopPropagation()
            // Every opening asks again.
            if (!open) void load()
            setOpen(!open)
          }}
          style={{
            ...textStyle,
            fontWeight: 'var(--admin-fw-strong)',
            width: '100%',
            minHeight: '44px',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: 0,
            textAlign: 'left',
            background: 'transparent',
            border: 'none',
            cursor: 'pointer',
          }}
        >
          <ChevronRight
            size={16}
            aria-hidden="true"
            className="gnet-evidence-chevron"
            style={{ transform: open ? 'rotate(90deg)' : 'none' }}
          />
          <span>{TITLE}</span>
        </button>
      </h3>
      <p style={mutedLabel}>{HELPER}</p>
      {open && (
        <div id={bodyId} role="region" aria-labelledby={buttonId} style={{ display: 'flex', flexDirection: 'column' }}>
          <button
            type="button"
            disabled={running}
            onClick={(e) => {
              e.stopPropagation()
              void load()
            }}
            style={{ ...textButton, alignSelf: 'flex-end', ...(running ? disabledButton : null) }}
          >
            {RELOAD}
          </button>
          {failed && loadedAt && <p style={{ ...mutedLabel, textAlign: 'right' }}>{reloadFailedLine(loadedAt)}</p>}
          <Item n={1} id={id}>
            <p style={{ ...textStyle, fontVariantNumeric: 'tabular-nums' }}>
              {`${booking.pickup_date} · ${booking.pickup_time}`}
            </p>
            <p style={mutedLabel}>{PICKUP_HELPER}</p>
            {changed && <p style={mutedLabel}>{CHANGED_HELPER}</p>}
          </Item>
          <Item n={2} id={id}>
            <Route booking={booking} />
          </Item>
          <Item n={3} id={id}>
            <Passengers booking={booking} />
          </Item>
          <Item n={4} id={id}>
            <Vehicle booking={booking} />
          </Item>
          <Item n={5} id={id}>
            <Notes booking={booking} />
          </Item>
          {/* After item 5, where "the fields above" is true and a picture of items 6 to 8 carries its date. */}
          {loadedAt && (
            <p style={{ ...mutedLabel, borderTop: '1px solid var(--admin-border)', padding: '16px 0' }}>
              {loadedAtLine(loadedAt)}
            </p>
          )}
          {!answer &&
            running &&
            ([6, 7, 8] as const).map((n) => (
              <Item key={n} n={n} id={id}>
                <p style={mutedText}>{LOADING}</p>
              </Item>
            ))}
          {!answer && !running && failed && (
            <div
              role="alert"
              style={{ ...column, alignItems: 'flex-start', borderTop: '1px solid var(--admin-border)', padding: '16px 0' }}
            >
              <p style={{ ...textStyle, color: 'var(--status-danger-fg)' }}>
                {booking.reservation && booking.gnet ? `${LOAD_ERROR} ${FIELDS_ABOVE}` : LOAD_ERROR}
              </p>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  void load()
                }}
                style={textButton}
              >
                {TRY_AGAIN}
              </button>
            </div>
          )}
          {data && (
            <>
              <Item n={6} id={id}>
                <PartnerChanges events={data.partnerEvents} values={data.partnerValues} />
              </Item>
              <Item n={7} id={id}>
                <PartnerCancel data={data} />
              </Item>
              <Item n={8} id={id}>
                <GnetExchangeList
                  rows={data.exchanges}
                  logStartsOn={data.logStartsOn}
                  idSuffix={id}
                  bookingCreatedAt={booking.created_at}
                />
              </Item>
            </>
          )}
        </div>
      )}
    </section>
  )
}
