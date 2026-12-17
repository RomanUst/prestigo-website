import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { BadgeShell } from '../StatusBadge'
import { gnetDisplay, type AdminBooking } from '../bookingTypes'
import { NAME_NOT_GIVEN, PHONE_NOT_GIVEN, passengerDisplayName } from '@/lib/reservation-display'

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

/**
 * Phase 96 (RECV-04, D-01, FI-5 evidence): every passenger of a partner reservation, with first, middle and last name and
 * every phone number on its own line. Plain text on purpose, no tel: link: the office reads and copies numbers, the call
 * actions belong to the driver. Partner text is rendered as React text and wraps (T-96-29). Renders nothing without
 * passenger rows (the panel then keeps its single count cell).
 */
export function GnetPassengersBlock({ booking }: { booking: Pick<AdminBooking, 'id' | 'reservation'> }) {
  const passengers = booking.reservation?.passengers ?? []
  if (passengers.length === 0) return null
  return (
    <div data-testid={`gnet-passengers-${booking.id}`} style={{ display: 'flex', flexDirection: 'column', gap: '16px', ...wrapText }}>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {passengers.map((p) => {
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
