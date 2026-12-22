'use client'
import React, { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { BadgeShell } from '../StatusBadge'
import { gnetDisplay, type AdminBooking, type AdminLocationParts } from '../bookingTypes'
import {
  GnetAddressParts,
  GnetAirportLine,
  GnetPassengersBlock,
  GnetVehicleLine,
  hasGnetNotes,
} from './GnetBookingBits'
import { vehicleLabel } from '@/lib/fleet'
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
// control here changes data. Items 1 to 5 read the booking already on screen. Partner text is React text and wraps,
// never markup (T-100-115).

const TITLE = 'GNet evidence'
const HELPER = "The reservation as GNet's reviewer asks to see it, the partner's changes and the exchange. Read only."
const LOADING = 'Loading...'
const PICKUP_HELPER = 'Stored exactly as the partner sent it: local time at the pickup place, not converted.'
const NO_STOPS = 'No stops in this reservation.'
const NO_ADDRESS = 'Address not stored.'
const NO_PASSENGER_LIST = 'No passenger list stored.'
const NO_REQUESTED_TYPE = 'The requested type was not recorded for this reservation.'
const ASSIGNED_VEHICLE = 'Assigned vehicle:'
const NOT_CHOSEN = 'not chosen.'
const SHOWN = 'Shown to the driver'
const HIDDEN = 'Hidden from the driver'
const OFFICE_ONLY = 'Office only'
const NEVER_SHOWN = 'Never shown to the driver.'
const NOTES_FOOTER = 'To change what the driver sees, use Partner notes above.'
const NO_NOTES = 'The partner sent no notes.'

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
    </>
  )
}

function Passengers({ booking }: { booking: AdminBooking }) {
  if ((booking.reservation?.passengers.length ?? 0) > 0) return <GnetPassengersBlock booking={booking} />
  const lead = clientNameDisplay({
    firstName: booking.client_first_name,
    lastName: booking.client_last_name,
    bookingSource: booking.booking_source,
  })
  return (
    <>
      <p style={textStyle}>
        {`${NO_PASSENGER_LIST} ${passengerCountLabel(effectivePassengerCount(booking.passengers, 0))}.`}
      </p>
      <p style={lead.missing ? mutedText : textStyle}>{lead.text}</p>
    </>
  )
}

function Vehicle({ booking }: { booking: AdminBooking }) {
  return (
    <>
      <GnetVehicleLine booking={booking} />
      {gnetDisplay(booking).requestedType === null && <p style={mutedText}>{NO_REQUESTED_TYPE}</p>}
      <p style={textStyle}>
        {`${ASSIGNED_VEHICLE} ${booking.trip_vehicle ? vehicleLabel(booking.trip_vehicle) : NOT_CHOSEN}`}
      </p>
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
  const notes = evidenceNotes(booking)
  if (notes.length === 0) return <p style={mutedText}>{NO_NOTES}</p>
  return (
    <>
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
      {/* The block above exists only for notes it can switch or list; a name sign alone has none. */}
      {hasGnetNotes(booking) && <p style={mutedLabel}>{NOTES_FOOTER}</p>}
    </>
  )
}

export function GnetEvidenceSection({ booking }: { booking: AdminBooking }) {
  const id = booking.id
  const [open, setOpen] = useState(false)
  const buttonId = `gnet-evidence-button-${id}`
  const bodyId = `gnet-evidence-body-${id}`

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
            setOpen((v) => !v)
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
          <Item n={1} id={id}>
            <p style={{ ...textStyle, fontVariantNumeric: 'tabular-nums' }}>
              {`${booking.pickup_date} · ${booking.pickup_time}`}
            </p>
            <p style={mutedLabel}>{PICKUP_HELPER}</p>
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
          {([6, 7, 8] as const).map((n) => (
            <Item key={n} n={n} id={id}>
              <p style={mutedText}>{LOADING}</p>
            </Item>
          ))}
        </div>
      )}
    </section>
  )
}
