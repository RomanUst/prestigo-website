import { Fragment } from 'react'
import type { Metadata } from 'next'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { czkToEur, formatCZK, formatEUR } from '@/lib/currency'
import { TERMINAL_STATUSES } from '@/lib/trip-token'
import { DRIVER_SCREEN_TEXT, isTestBooking } from '@/lib/gnet-test-flag'
import { loadDriverReservationContent } from '@/lib/reservation-content'
import {
  LOAD_FAILED_TEXT,
  NAME_NOT_GIVEN,
  NO_PHONE_TEXT,
  PHONE_NOT_GIVEN,
  noteCaption,
  phoneHintText,
} from '@/lib/reservation-display'
import { NoteText } from '@/components/NoteText'
import DriverResponseClient from './DriverResponseClient'

export const metadata: Metadata = {
  robots: { index: false, follow: false },
}

interface PageProps {
  searchParams: Promise<{ token?: string; action?: string }>
}

// Request time for the phone gate. A named helper keeps the impure clock read out of the render body.
function currentTimeMs(): number {
  return Date.now()
}

function InvalidTokenView() {
  return (
    <main
      style={{
        background: 'var(--anthracite)',
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        fontFamily: 'var(--font-montserrat)',
      }}
    >
      <div
        style={{
          background: 'var(--anthracite-mid)',
          border: '1px solid var(--anthracite-light)',
          borderRadius: '2px',
          maxWidth: '480px',
          width: '100%',
          padding: '32px 48px',
        }}
      >
        {/* Wordmark */}
        <div
          className="wordmark"
          style={{ marginBottom: '32px', display: 'block', textAlign: 'center' }}
        >
          <span className="wordmark-presti">PRESTI</span>
          <span className="wordmark-go">GO</span>
        </div>

        {/* Error message */}
        <p
          style={{
            color: 'var(--warmgrey)',
            fontSize: '14px',
            fontWeight: 300,
            lineHeight: 1.75,
            textAlign: 'center',
            letterSpacing: '0.03em',
          }}
        >
          This link has expired or has already been used.
        </p>
      </div>
    </main>
  )
}

export default async function DriverResponsePage({ searchParams }: PageProps) {
  const { token } = await searchParams

  if (!token) {
    return <InvalidTokenView />
  }

  const supabase = createSupabaseServiceClient()

  // Fetch assignment by token — validate before rendering trip details
  const { data: assignment, error: assignmentError } = await supabase
    .from('driver_assignments')
    .select('id, status, token_used_at, token_expires_at, booking_id, driver_id')
    .eq('token', token)
    .single()

  // Token not found or DB error
  if (assignmentError || !assignment) {
    return <InvalidTokenView />
  }

  // Token already used or expired
  const isValid =
    !assignment.token_used_at && new Date(assignment.token_expires_at) > new Date()

  if (!isValid) {
    return <InvalidTokenView />
  }

  // Already responded (not pending)
  if (assignment.status !== 'pending') {
    return (
      <main
        style={{
          background: 'var(--anthracite)',
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '16px',
          fontFamily: 'var(--font-montserrat)',
        }}
      >
        <div
          style={{
            background: 'var(--anthracite-mid)',
            border: '1px solid var(--anthracite-light)',
            borderRadius: '2px',
            maxWidth: '480px',
            width: '100%',
            padding: '32px 48px',
          }}
        >
          <div
            className="wordmark"
            style={{ marginBottom: '32px', display: 'block', textAlign: 'center' }}
          >
            <span className="wordmark-presti">PRESTI</span>
            <span className="wordmark-go">GO</span>
          </div>
          <p
            style={{
              color: 'var(--warmgrey)',
              fontSize: '14px',
              fontWeight: 300,
              lineHeight: 1.75,
              textAlign: 'center',
              letterSpacing: '0.03em',
            }}
          >
            {assignment.status === 'accepted'
              ? 'Thank you. Booking accepted.'
              : 'Understood. The booking has been declined.'}
          </p>
        </div>
      </main>
    )
  }

  // Fetch booking details. Phase 96 (D-05, NOTE-02): no client contact or free-text request column here; passengers,
  // phones and notes come only from loadDriverReservationContent, which owns the one-hour phone gate and the note filter.
  const { data: booking } = await supabase
    .from('bookings')
    .select('pickup_date, pickup_time, origin_address, destination_address, amount_czk, status, driver_id, is_test')
    .eq('id', assignment.booking_id)
    .single()

  // The phone window ends when the trip ends (D-05): a missing or terminal (completed, cancelled, no_show) booking shows
  // the same uniform view as an expired link, before any passenger data is loaded. So does a booking whose driver is
  // no longer the assignment's driver (WR-03): a replaced driver must not read passengers, notes or numbers through an
  // old link. A booking whose driver is still empty stays valid (an assignment made on a not yet confirmed booking
  // leaves it empty).
  const bookingDriverId = booking?.driver_id ?? null
  const replaced = bookingDriverId !== null && bookingDriverId !== assignment.driver_id
  if (!booking || TERMINAL_STATUSES.has(booking.status) || replaced) {
    return <InvalidTokenView />
  }

  const reservation = await loadDriverReservationContent({
    bookingId: assignment.booking_id,
    nowMs: currentTimeMs(),
  })

  // Fetch driver name
  const { data: driver } = await supabase
    .from('drivers')
    .select('name')
    .eq('id', assignment.driver_id)
    .single()

  // Responsive card padding helper (inline for SSR compatibility)
  const cardStyle = {
    background: 'var(--anthracite-mid)',
    border: '1px solid var(--anthracite-light)',
    borderRadius: '2px',
    maxWidth: '480px',
    width: '100%',
    padding: '32px 48px',
  } as React.CSSProperties

  const labelStyle = {
    fontSize: '13px',
    fontWeight: 300,
    letterSpacing: '0.25em',
    textTransform: 'uppercase' as const,
    color: 'var(--copper-light)',
  }

  const valueStyle = {
    fontSize: '13px',
    fontWeight: 300,
    color: 'var(--offwhite)',
    letterSpacing: '0.03em',
  }

  return (
    <main
      style={{
        background: 'var(--anthracite)',
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        fontFamily: 'var(--font-montserrat)',
      }}
    >
      <div style={cardStyle}>
        {/* Wordmark */}
        <div
          className="wordmark"
          style={{ marginBottom: '32px', display: 'block', textAlign: 'center' }}
        >
          <span className="wordmark-presti">PRESTI</span>
          <span className="wordmark-go">GO</span>
        </div>

        {/* Heading */}
        <h1
          style={{
            fontFamily: 'var(--font-cormorant)',
            fontSize: '28px',
            fontWeight: 300,
            lineHeight: 1.2,
            color: 'var(--offwhite)',
            letterSpacing: '0.05em',
            marginBottom: '8px',
          }}
        >
          Your ride assignment
        </h1>

        {driver?.name && (
          <p
            style={{
              fontSize: '13px',
              fontWeight: 300,
              color: 'var(--warmgrey)',
              letterSpacing: '0.03em',
              marginBottom: '24px',
            }}
          >
            Hello, {driver.name}
          </p>
        )}

        {/* Trip detail grid */}
        {booking && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '8px 16px',
              marginBottom: '32px',
            }}
          >
            {/* Phase 100 (D-10): a test trip says so first; any other trip has no such row. */}
            {isTestBooking(booking) ? (
              <>
                <span style={labelStyle}>{DRIVER_SCREEN_TEXT.responseLabel}</span>
                <span style={valueStyle}>{DRIVER_SCREEN_TEXT.responseValue}</span>
              </>
            ) : null}

            <span style={labelStyle}>Date</span>
            <span style={valueStyle}>{booking.pickup_date}</span>

            <span style={labelStyle}>Time</span>
            <span style={valueStyle}>{booking.pickup_time}</span>

            <span style={labelStyle}>From</span>
            <span style={valueStyle}>{booking.origin_address}</span>

            <span style={labelStyle}>To</span>
            <span style={valueStyle}>{booking.destination_address}</span>

            {reservation.ok ? (
              <>
                {reservation.passengers.map((passenger, index) => {
                  const unlocked = Object.prototype.hasOwnProperty.call(passenger, 'phones')
                  return (
                    <Fragment key={`passenger-${index}`}>
                      <span style={labelStyle}>Passenger</span>
                      <span style={valueStyle}>{passenger.name ?? NAME_NOT_GIVEN}</span>
                      {unlocked && reservation.hasPhones
                        ? (passenger.phones && passenger.phones.length > 0
                            ? passenger.phones.map((phone, phoneIndex) => (
                                <Fragment key={`phone-${index}-${phoneIndex}`}>
                                  <span style={labelStyle}>Phone</span>
                                  <span style={valueStyle}>{phone}</span>
                                </Fragment>
                              ))
                            : (
                                <>
                                  <span style={labelStyle}>Phone</span>
                                  <span style={valueStyle}>{PHONE_NOT_GIVEN}</span>
                                </>
                              ))
                        : null}
                    </Fragment>
                  )
                })}

                {!reservation.hasPhones ? (
                  <>
                    <span style={labelStyle}>Phone</span>
                    <span style={valueStyle}>{NO_PHONE_TEXT}</span>
                  </>
                ) : reservation.phonesUnlockAt ? (
                  <>
                    <span style={labelStyle}>Phone</span>
                    <span style={valueStyle}>{phoneHintText(reservation.phonesUnlockAt)}</span>
                  </>
                ) : null}
              </>
            ) : (
              <>
                <span style={labelStyle}>Passenger</span>
                <span style={valueStyle}>{LOAD_FAILED_TEXT}</span>
              </>
            )}

            <span style={labelStyle}>Price</span>
            <span style={valueStyle}>
              {formatCZK(booking.amount_czk)} ({formatEUR(czkToEur(booking.amount_czk))})
            </span>

            {reservation.ok
              ? reservation.notes.map((note, index) => (
                  <Fragment key={`note-${index}`}>
                    <span style={labelStyle}>{noteCaption(note.scope, note.stopPosition, 'driver')}</span>
                    <span style={{ ...valueStyle, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><NoteText body={note.body} /></span>
                  </Fragment>
                ))
              : null}
          </div>
        )}

        {/* Accept / Decline client island */}
        <DriverResponseClient token={token} />
      </div>
    </main>
  )
}
