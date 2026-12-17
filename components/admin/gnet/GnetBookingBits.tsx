import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { BadgeShell } from '../StatusBadge'
import { gnetDisplay, type AdminBooking } from '../bookingTypes'
import {
  NAME_NOT_GIVEN,
  OVER_CAPACITY_LABEL,
  PHONE_NOT_GIVEN,
  countMismatchLabel,
  isOverCapacity,
  overCapacityHelper,
  passengerCountLabel,
  passengerDisplayName,
} from '@/lib/reservation-display'

// Phase 95 (MAP-01, MAP-02, D-15): the GNet-only pieces of a booking, shared by the detail panel, the list and the
// board. Presentational only. Partner-supplied text (type, account name, account number) is rendered as React text
// and wraps; nothing here injects markup (T-95-20).

const wrapText: React.CSSProperties = { overflowWrap: 'anywhere' }
const mutedLabel: React.CSSProperties = { fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)' }

/** A price still counts as "calculating" for this long after intake (UI-SPEC price marker). */
const CALCULATING_WINDOW_MS = 120_000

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
  booking: Pick<AdminBooking, 'booking_source' | 'vehicle_class' | 'passengers'>,
): string | null {
  const over = isOverCapacity({
    bookingSource: booking.booking_source,
    vehicleClass: booking.vehicle_class,
    passengerCount: booking.passengers,
  })
  return over ? overCapacityHelper(booking.passengers, booking.vehicle_class) : null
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
  booking: Pick<AdminBooking, 'id' | 'booking_source' | 'vehicle_class' | 'passengers'>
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
  const mismatch = countMismatchLabel(booking.passengers, named)
  const collapsible = passengers.length > PASSENGER_COLLAPSE_AFTER
  const shown = collapsible && !expanded ? passengers.slice(0, PASSENGER_COLLAPSE_AFTER) : passengers
  const hidden = passengers.length - PASSENGER_COLLAPSE_AFTER

  return (
    <div data-testid={`gnet-passengers-${booking.id}`} style={{ display: 'flex', flexDirection: 'column', gap: '16px', ...wrapText }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
          <span style={{ color: 'var(--admin-text)' }}>{passengerCountLabel(booking.passengers)}</span>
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

/**
 * The partner of a GNet booking: name (account number when the name is empty), the account number beneath in
 * monospace, the New partner chip and the review link while the partner is in review. Renders nothing without a partner.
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
  booking: Pick<AdminBooking, 'id' | 'booking_source' | 'amount_eur' | 'amount_czk' | 'created_at' | 'gnet'>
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
  return (
    <div style={{ marginBottom: '8px' }}>
      <span data-testid={`gnet-price-marker-${booking.id}`} title={label}>
        <BadgeShell family={calculating ? 'neutral' : 'warn'} label={label} />
      </span>
      {withHelper && (
        <div style={{ ...mutedLabel, marginTop: '4px', ...wrapText }}>
          The distance service did not answer. It is retried automatically. You can also enter the partner price below.
        </div>
      )}
    </div>
  )
}
