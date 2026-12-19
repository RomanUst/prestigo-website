'use client'
import React, { useState } from 'react'
import { WAIT_BLOCK_MIN, waitingTotalEur } from '@/lib/stops'
import { formatEUR } from '@/lib/currency'
import { DetailField } from './DetailField'
import { MovePickupDialog } from './MovePickupDialog'
import { GnetAddressParts, GnetAirportLine } from './gnet/GnetBookingBits'
import type { AdminBooking, AdminBookingStop } from './bookingTypes'
import { formatPragueTime } from '@/lib/prague-calendar'
import { minutesBetween } from '@/lib/gnet-close-lines'

// Phase 91 (STOP-04, STOP-05): the route of a booking in the one admin panel shared by the list, the board and the
// calendar. For an airport pickup it shows the landing time next to the pickup time and the minutes between them;
// for a booking with stops it shows every stop in order with its waiting time, the paid 15-minute blocks and the
// "Waiting at stops" total read from the stored snapshot (booking_stops), never recomputed from today's rate.
//
// Renders nothing for a booking without stops and without a landing. A booking with a landing that is not final
// (completed, cancelled, no-show) also gets "Move pickup…" (plan 91-15, D-11): the operator's button for a late flight.
// `children` is rendered at the end of the section.

const rowStyle: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: '13px',
  color: 'var(--admin-text)',
}

const mutedStyle: React.CSSProperties = {
  color: 'var(--admin-text-muted)',
}

const FINAL_STATUSES: readonly string[] = ['completed', 'cancelled', 'no_show']

function clock(value: string | null | undefined): string {
  return typeof value === 'string' ? value.slice(0, 5) : ''
}

/**
 * Phase 98 (D-15, UI-SPEC S15): what the driver recorded at a stop, in Prague wall-clock time. Null when the stop has no
 * mark. Plain text only: no position is shown here and none reaches the list.
 */
export function actualStopText(stop: Pick<AdminBookingStop, 'actualArrivedAt' | 'actualLeftAt'>): string | null {
  const arrivedMs = stop.actualArrivedAt ? Date.parse(stop.actualArrivedAt) : NaN
  if (!Number.isFinite(arrivedMs)) return null
  const arrived = formatPragueTime(arrivedMs)
  const leftMs = stop.actualLeftAt ? Date.parse(stop.actualLeftAt) : NaN
  if (!Number.isFinite(leftMs)) return `Actual: at the stop ${arrived}, not marked leaving`
  const minutes = minutesBetween(stop.actualArrivedAt, stop.actualLeftAt) ?? 0
  return `Actual: at the stop ${arrived}, left ${formatPragueTime(leftMs)} (${minutes} min)`
}

function ActualStopLine({ stop }: { stop: AdminBookingStop }) {
  const text = actualStopText(stop)
  if (!text) return null
  return (
    <span
      data-testid={`trip-route-stop-actual-${stop.position}`}
      style={{ ...mutedStyle, flexBasis: '100%', fontSize: 'var(--admin-fs-label)' }}
    >
      {text}
    </span>
  )
}

export function TripRouteSection({
  booking,
  onBookingPatched,
  children,
}: {
  booking: AdminBooking
  /** The panel's patch sink: called with the new landing and pickup after a confirmed move. */
  onBookingPatched?: (patch: Partial<AdminBooking>) => void
  children?: React.ReactNode
}) {
  const [moveOpen, setMoveOpen] = useState(false)
  const stops = booking.stops ?? []
  const landingTime = clock(booking.landing_time)
  const hasLanding = Boolean(booking.landing_date) && landingTime !== ''
  if (stops.length === 0 && !hasLanding) return null
  const canMove = hasLanding && typeof booking.pickup_offset_min === 'number' && !FINAL_STATUSES.includes(booking.status)

  // Phase 96 (RECV-06, D-12, D-13): a partner booking lists its stops by stored position with their address parts and
  // airport line, and none of the waiting text: no fee exists at intake, so no minutes, no paid blocks, no total.
  const isGnet = booking.booking_source === 'gnet'
  const orderedStops = isGnet ? [...stops].sort((a, b) => a.position - b.position) : stops

  const offset = booking.pickup_offset_min
  const offsetText = typeof offset === 'number' ? (offset === 0 ? ' (at landing)' : ` (+${offset} min)`) : ''

  return (
    <div
      data-testid="trip-route-section"
      style={{
        marginTop: '16px',
        paddingTop: '12px',
        borderTop: '1px solid var(--admin-border)',
      }}
    >
      <div
        style={{
          fontFamily: 'var(--font-montserrat)',
          fontSize: '11px',
          textTransform: 'uppercase',
          letterSpacing: '0.3em',
          color: 'var(--admin-text-muted)',
          marginBottom: '8px',
        }}
      >
        Route
      </div>

      {hasLanding && (
        <div data-testid="trip-route-landing" style={{ display: 'flex', gap: '24px', flexWrap: 'wrap', marginBottom: '8px' }}>
          <div style={rowStyle}>
            <span>{`Landing ${landingTime}`}</span>
            {booking.landing_date && booking.landing_date !== booking.pickup_date && (
              <span style={{ ...mutedStyle, marginLeft: '6px' }}>{booking.landing_date}</span>
            )}
          </div>
          <div style={rowStyle}>
            <span style={{ color: 'var(--admin-accent-text)' }}>{`Pickup ${clock(booking.pickup_time)}${offsetText}`}</span>
          </div>
        </div>
      )}

      {stops.length > 0 && isGnet && (
        <>
          <ol
            data-testid="trip-route-stops"
            style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}
          >
            {orderedStops.map((stop) => (
              <li
                key={stop.position}
                data-testid={`trip-route-stop-${stop.position}`}
                style={{ ...rowStyle, display: 'flex', flexDirection: 'column', gap: '4px', overflowWrap: 'anywhere' }}
              >
                {stop.address ? (
                  <span>{`${stop.position}. ${stop.address}`}</span>
                ) : (
                  <span style={{ ...mutedStyle, fontStyle: 'italic' }}>{`${stop.position}. `}<span>Address removed</span></span>
                )}
                <GnetAirportLine bookingId={booking.id} leg={`stop-${stop.position}`} parts={stop.parts} />
                <GnetAddressParts bookingId={booking.id} leg={`stop-${stop.position}`} parts={stop.parts} />
                <ActualStopLine stop={stop} />
              </li>
            ))}
          </ol>
          <div
            data-testid="trip-route-stops-order"
            style={{ ...rowStyle, ...mutedStyle, marginTop: '8px', fontSize: 'var(--admin-fs-label)' }}
          >
            Stops are in the order the partner sent.
          </div>
        </>
      )}

      {stops.length > 0 && !isGnet && (
        <>
          <ol data-testid="trip-route-stops" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {stops.map((stop) => (
              <li
                key={stop.position}
                data-testid={`trip-route-stop-${stop.position}`}
                style={{ ...rowStyle, display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'baseline' }}
              >
                {stop.address ? (
                  <span>{`${stop.position}. ${stop.address}`}</span>
                ) : (
                  <span style={{ ...mutedStyle, fontStyle: 'italic' }}>{`${stop.position}. `}<span>Address removed</span></span>
                )}
                <span style={mutedStyle}>{`${stop.waitMinutes} min`}</span>
                {stop.blocks > 0 ? (
                  <>
                    <span style={{ color: 'var(--admin-accent-text)' }}>{`${stop.blocks} × ${WAIT_BLOCK_MIN} min paid`}</span>
                    <span data-testid={`trip-route-stop-fee-${stop.position}`} style={mutedStyle}>{formatEUR(stop.feeEur)}</span>
                  </>
                ) : (
                  <span style={mutedStyle}>Free waiting</span>
                )}
                <ActualStopLine stop={stop} />
              </li>
            ))}
          </ol>
          <div style={{ marginTop: '10px' }} data-testid="trip-route-waiting-total">
            <DetailField label="Waiting at stops" value={formatEUR(waitingTotalEur(stops))} />
          </div>
        </>
      )}

      {canMove && (
        <div style={{ marginTop: '12px' }}>
          <button
            type="button"
            onClick={() => setMoveOpen(true)}
            style={{
              minHeight: '44px',
              padding: '0 16px',
              borderRadius: 'var(--admin-radius-md)',
              background: 'transparent',
              border: '1px solid var(--admin-border-strong)',
              color: 'var(--admin-text)',
              fontFamily: 'var(--font-montserrat)',
              fontSize: 'var(--admin-fs-body)',
              cursor: 'pointer',
            }}
          >
            Move pickup…
          </button>
          <MovePickupDialog
            isOpen={moveOpen}
            booking={booking}
            onClose={() => setMoveOpen(false)}
            onMoved={(patch) => {
              setMoveOpen(false)
              onBookingPatched?.(patch)
            }}
          />
        </div>
      )}

      {children}
    </div>
  )
}
