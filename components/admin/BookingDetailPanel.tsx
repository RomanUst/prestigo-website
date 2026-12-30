'use client'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { StatusBadge } from './StatusBadge'
import { GnetVehicleLine, GnetPartnerValue, GnetPriceMarker, GnetPassengersBlock, GnetOverCapacityChip, GnetNotesBlock, GnetAddressParts, GnetAirportLine, hasGnetNotes, notesTextDigest } from './gnet/GnetBookingBits'
import { GnetPushBlock } from './gnet/GnetPushBlock'
import { GnetPartnerChangesBlock, hasPartnerChangeContent } from './gnet/GnetPartnerChangesBlock'
import { GnetDeclineDialog } from './gnet/GnetDeclineDialog'
import { GnetEvidenceSection } from './gnet/GnetEvidenceSection'
import { NameSignEditor } from './NameSignEditor'
import AdminSectionBoundary from './AdminSectionBoundary'
import PaymentPanel from './PaymentPanel'
import { NoShowBanner, hasOpenNoShowRequest } from './NoShowBanner'
import { STATUS_CONFLICT_STYLE } from './statusConflict'
import { FlightStatusBlock } from './FlightStatusBlock'
import { BookingChangeHistory } from './BookingChangeHistory'
import { ResendConfirmationSection } from './ResendConfirmationSection'
import { DetailField } from './DetailField'
import { TripEditPanel } from './TripEditPanel'
import { TripRouteSection } from './TripRouteSection'
import { PaymentLinkSection } from './PaymentLinkSection'
import { DriverAssignmentSection } from '@/components/admin/DriverAssignmentSection'
import { DriverAppSteps } from './DriverAppSteps'
import { DriverAlerts } from './DriverAlerts'
import { uiTransitionsFor } from '@/lib/booking-transitions'
import { formatMinor } from '@/lib/payments/money'
import { TERMINAL_BOOKING_STATUSES, type BookingStatus } from '@/lib/booking-status'
import { vehicleLabel } from '@/lib/fleet'
import { isTestBooking, TEST_MARK_TITLE } from '@/lib/gnet-test-flag'
import { STATUS_LABELS, patchBooking, tourDisplay, type AdminBooking, type AdminLocationParts } from './bookingTypes'
import type { BookingMovesApi } from './useBookingMoves'
import {
  clientEmailDisplay,
  clientNameDisplay,
  clientPhoneDisplay,
  formatBookedDuration,
  pricedAsHelper,
  type DisplayValue,
} from '@/lib/reservation-display'

// Phase 90 plan 01: the single booking detail panel (RESEARCH Pattern 1, step A). Everything the expanded
// row of the bookings list showed lives here, so the list, the board and the calendar open the same panel.
// Per-booking edit state (notes, driver price, payment refresh) is local to the panel and seeded from the
// booking on mount; mount it with key={booking.id} so a different booking never inherits it (Pitfall 4).
// Row changes go out through onPatched(id, patch); status moves and their dialogs come from `moves`.

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

// Phase 92 (QUOTE-05, D-12): a booking made from a quote. The deposit belongs to the whole quote, so the panel only
// says so and points at the quote; refunds of the deposit are made there. Money comes from data, never typed here.
function quoteDepositLabel(booking: AdminBooking): string | null {
  const raw = booking.quote_deposit_minor
  const minor = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw
  if (typeof minor !== 'number' || !Number.isFinite(minor) || minor <= 0) return null
  return formatMinor(minor, booking.payment_currency === 'czk' ? 'czk' : 'eur')
}

// Phase 96 (D-04): a missing value reads as honest muted text ("Name not given"), never as a storage placeholder.
function shownValue(display: DisplayValue): React.ReactNode {
  return display.missing ? <span style={{ color: 'var(--admin-text-muted)' }}>{display.text}</span> : display.text
}

// Phase 96 (RECV-05, D-15): a partner leg is the unchanged single address line, the airport line (always visible) and the
// closed "Address parts" disclosure. Without parts it is just the address line.
function GnetLegValue({
  bookingId,
  leg,
  address,
  parts,
}: {
  bookingId: string
  leg: string
  address: string | null
  parts: AdminLocationParts | null | undefined
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', overflowWrap: 'anywhere' }}>
      <span>{address}</span>
      <GnetAirportLine bookingId={bookingId} leg={leg} parts={parts} />
      <GnetAddressParts bookingId={bookingId} leg={leg} parts={parts} />
    </div>
  )
}

function QuoteOrigin({ booking, quoteId }: { booking: AdminBooking; quoteId: string }) {
  const deposit = quoteDepositLabel(booking)
  return (
    <div
      data-testid="quote-origin"
      style={{
        marginTop: '16px',
        padding: '12px 16px',
        background: 'var(--admin-hover)',
        border: '1px solid var(--admin-border-strong)',
        borderRadius: 'var(--admin-radius-md)',
        fontFamily: 'var(--font-montserrat)',
        fontSize: 'var(--admin-fs-body)',
        color: 'var(--admin-text)',
        lineHeight: 1.5,
      }}
    >
      <Link
        href={`/admin/quotes/${quoteId}`}
        style={{
          display: 'inline-block',
          fontSize: 'var(--admin-fs-label)',
          fontWeight: 'var(--admin-fw-strong)',
          letterSpacing: '0.2em',
          textTransform: 'uppercase',
          color: 'var(--admin-accent)',
          textDecoration: 'underline',
        }}
      >
        From quote
      </Link>
      <p style={{ margin: '4px 0 0', color: 'var(--admin-text-muted)' }}>
        {deposit ? `Deposit share ${deposit} belongs to the quote; ` : 'The deposit belongs to the quote; '}
        refunds of the deposit are made on the quote.
      </p>
    </div>
  )
}

interface BookingDetailPanelProps {
  booking: AdminBooking
  moves: BookingMovesApi
  onPatched: (id: string, patch: Partial<AdminBooking>) => void
  /** The paired-outbound chip filters the list by that reference. Without it the reference is plain text. */
  onSearchReference?: (reference: string) => void
  /** Bumped by the host when a fresher row showed a status or payment change: the PaymentPanel refetches. */
  refreshSignal?: number
  /**
   * `dirty`: the panel holds input that is not saved yet (notes, driver price, an open trip-edit form), so the views
   * must not refetch. `discardable`: closing or switching the panel right now would lose input for good (a typed
   * driver price, an open trip-edit form, notes whose save failed); a note still waiting for its debounce is not
   * discardable because the unmount sends it.
   */
  onDirtyChange?: (dirty: boolean, discardable: boolean) => void
}

export function BookingDetailPanel({ booking, moves, onPatched, onSearchReference, refreshSignal = 0, onDirtyChange }: BookingDetailPanelProps) {
  const bookingId = booking.id
  // Phase 97 (D-01): a pending partner reservation is declined with a reason, never cancelled, so the select offers no 'cancelled'.
  const isPendingGnet = booking.booking_source === 'gnet' && booking.status === 'pending'
  const transitions = uiTransitionsFor(booking)
  const [declineOpen, setDeclineOpen] = useState(false)
  const tour = tourDisplay(booking)
  // Phase 96 (D-01): a partner reservation with passenger rows shows every passenger in one full-width block, in place
  // of the single count cell and the single Phone cell. Without rows the existing cells stay.
  // D-14, RECV-07: the duration is exactly the minutes the partner booked; a site hourly booking falls back to hours x 60.
  // The rounded-up billed hours appear only as the muted "Priced as" helper of a partner booking, never as the duration.
  const bookedMinutes = booking.booked_minutes ?? (booking.hours ? booking.hours * 60 : null)
  const bookedDuration = formatBookedDuration(bookedMinutes)
  const pricedAs =
    booking.booking_source === 'gnet' ? pricedAsHelper({ bookedMinutes: booking.booked_minutes, hours: booking.hours }) : null
  const showPassengersBlock = booking.booking_source === 'gnet' && (booking.reservation?.passengers.length ?? 0) > 0
  // Phase 96 (NOTE-01): a partner reservation with note rows shows the Partner notes block in place of the Notes cell;
  // a legacy GNet booking with only special_requests, and every site booking, keep the single Notes cell.
  const showNotesBlock = hasGnetNotes(booking)

  const [notes, setNotes] = useState(booking.operator_notes ?? '')
  // The last value known to be stored: seeds from the booking, moves forward on a successful save.
  const [savedNotes, setSavedNotes] = useState(booking.operator_notes ?? '')
  const [notesSaving, setNotesSaving] = useState<SaveState>('idle')
  const notesTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The value the 800 ms debounce is waiting to send; null when nothing is pending.
  const pendingNotesRef = useRef<string | null>(null)

  const [driverPrice, setDriverPrice] = useState(booking.driver_price_czk != null ? String(booking.driver_price_czk) : '')
  const [savedDriverPrice, setSavedDriverPrice] = useState(booking.driver_price_czk != null ? String(booking.driver_price_czk) : '')
  const [tripEditOpen, setTripEditOpen] = useState(false)
  const [driverPriceSaving, setDriverPriceSaving] = useState<SaveState>('idle')

  // Phase 88-07: a trip edit can change the payment (price, pickup); an open PaymentPanel refetches.
  const [paymentBump, setPaymentBump] = useState(0)
  const [historyBump, setHistoryBump] = useState(0)

  // The latest callback, readable from the unmount flush without re-running the effect.
  const onPatchedRef = useRef(onPatched)
  useEffect(() => {
    onPatchedRef.current = onPatched
  })

  // WR-04: after the office's switch is saved, patch the list row's reservation notes so reopening the booking shows the
  // switch in its true state. Reads the latest booking through a ref: two quick switches on different notes must not
  // overwrite each other with notes from the render they were clicked in.
  const bookingRef = useRef(booking)
  useEffect(() => {
    bookingRef.current = booking
  })
  const onNoteVisibilityChange = useCallback(
    (change: { scope: string; stopPosition: number | null; visible: boolean }) => {
      const current = bookingRef.current
      const reservation = current.reservation
      if (!reservation) return
      const notes = reservation.notes.map((n) =>
        n.scope === change.scope && n.stopPosition === change.stopPosition ? { ...n, visibleToDriver: change.visible } : n,
      )
      onPatchedRef.current(current.id, { reservation: { ...reservation, notes } })
    },
    [],
  )

  const flushNotes = useCallback(async (value: string) => {
    setNotesSaving('saving')
    try {
      await patchBooking({ id: bookingId, operator_notes: value })
      onPatchedRef.current(bookingId, { operator_notes: value })
      setSavedNotes(value)
      setNotesSaving('saved')
      // Reset "saved" indicator after 2 seconds
      setTimeout(() => {
        setNotesSaving(prev => prev === 'saved' ? 'idle' : prev)
      }, 2000)
    } catch {
      setNotesSaving('error')
    }
  }, [bookingId])

  const handleNotesChange = useCallback((value: string) => {
    setNotes(value)
    // Cancel pending debounce
    if (notesTimerRef.current) clearTimeout(notesTimerRef.current)
    pendingNotesRef.current = value
    // Schedule save after 800ms idle
    notesTimerRef.current = setTimeout(() => {
      notesTimerRef.current = null
      pendingNotesRef.current = null
      flushNotes(value)
    }, 800)
  }, [flushNotes])

  const handleNotesBlur = useCallback(() => {
    // Flush immediately on blur
    if (notesTimerRef.current) clearTimeout(notesTimerRef.current)
    notesTimerRef.current = null
    pendingNotesRef.current = null
    flushNotes(notes)
  }, [notes, flushNotes])

  // A note typed in the last 800 ms must not be lost when the panel closes: send it once on unmount.
  useEffect(() => {
    return () => {
      if (notesTimerRef.current) clearTimeout(notesTimerRef.current)
      notesTimerRef.current = null
      const pending = pendingNotesRef.current
      pendingNotesRef.current = null
      if (pending === null) return
      patchBooking({ id: bookingId, operator_notes: pending })
        .then(() => onPatchedRef.current(bookingId, { operator_notes: pending }))
        .catch(() => { /* nothing is mounted to show the error; the next open shows the stored value */ })
    }
  }, [bookingId])

  const saveDriverPrice = useCallback(async (rawValue: string) => {
    const trimmed = rawValue.trim()
    // Empty clears the fee (null); otherwise must be a non-negative integer.
    let value: number | null
    if (trimmed === '') {
      value = null
    } else {
      const n = Number(trimmed)
      if (!Number.isInteger(n) || n < 0) {
        setDriverPriceSaving('error')
        return
      }
      value = n
    }
    setDriverPriceSaving('saving')
    try {
      await patchBooking({ id: bookingId, driver_price_czk: value })
      onPatchedRef.current(bookingId, { driver_price_czk: value })
      setSavedDriverPrice(value === null ? '' : String(value))
      setDriverPriceSaving('saved')
      setTimeout(() => {
        setDriverPriceSaving(prev => prev === 'saved' ? 'idle' : prev)
      }, 2000)
    } catch {
      setDriverPriceSaving('error')
    }
  }, [bookingId])

  // D-16 groundwork: unsaved input pauses any polling refetch of the views around the panel. A field whose save
  // failed (notes error, a driver price the save rejected) does not pause: nothing is in flight for it, so the
  // views would stay frozen with no way for the operator to tell why (90 WR-08).
  const dirty =
    (notes !== savedNotes && notesSaving !== 'error') ||
    (driverPrice.trim() !== savedDriverPrice && driverPriceSaving !== 'error') ||
    tripEditOpen
  // 90 WR-02: input that would be gone after an unmount. The host asks before it closes or switches the panel.
  const discardable =
    (notes !== savedNotes && notesSaving === 'error') ||
    // a price whose PATCH is on its way is not lost by an unmount: the request still completes
    (driverPrice.trim() !== savedDriverPrice && driverPriceSaving !== 'saving') ||
    tripEditOpen
  const onDirtyChangeRef = useRef(onDirtyChange)
  useEffect(() => {
    onDirtyChangeRef.current = onDirtyChange
  })
  useEffect(() => {
    onDirtyChangeRef.current?.(dirty, discardable)
  }, [dirty, discardable])
  useEffect(() => {
    return () => onDirtyChangeRef.current?.(false, false)
  }, [])

  // Phase 63 Plan 05: optimistic-update sink for TripEditPanel — mutates only the fields that were actually saved.
  const handleTripUpdated = useCallback((id: string, patch: Partial<AdminBooking>) => {
    // 90 WR-03: pickupInstantMs prefers pickup_utc over the date and time, so a saved date/time edit must drop the
    // old instant or the board and calendar keep showing the old pickup. Null falls back to the Prague wall clock.
    const changesPickup = 'pickup_date' in patch || 'pickup_time' in patch
    onPatchedRef.current(id, changesPickup ? { ...patch, pickup_utc: null } : patch)
    setPaymentBump(n => n + 1)
  }, [])

  // 90 WR-06: follow the status the assign route reported (it leaves pending/unpaid and en_route/on_location alone) and
  // ask the views to refetch, so the card shows the new driver name instead of "Not assigned".
  const handleAssigned = useCallback((newStatus: string) => {
    if (newStatus && newStatus !== 'unknown' && newStatus !== booking.status) {
      onPatchedRef.current(bookingId, { status: newStatus })
    }
    moves.refreshBooking(bookingId)
  }, [bookingId, booking.status, moves])

  // 88-REVIEW C-WR-04: the open PaymentPanel reports the state after every (re)load, so the row badge follows panel
  // actions and the refetch after a cancel.
  const handlePaymentState = useCallback((state: string) => {
    if (booking.payment_state !== state) onPatchedRef.current(bookingId, { payment_state: state })
  }, [bookingId, booking.payment_state])

  // D-05: the route also flips a 'pending' source booking to 'unpaid' directly (Pitfall 2), so both fields are patched.
  const handlePaymentLinkGenerated = useCallback((id: string, url: string) => {
    onPatchedRef.current(id, { payment_link_url: url, status: 'unpaid' })
  }, [])

  return (
    <div data-testid="booking-detail-panel">
      {/* Phase 100 (D-12): what a test reservation means, in the sentence of the TEST chip. Plain text, no live region. */}
      {isTestBooking(booking) && (
        <div
          data-testid={`booking-test-note-${booking.id}`}
          style={{
            background: 'var(--admin-hover)',
            border: '1px solid var(--admin-border-strong)',
            borderRadius: 'var(--admin-radius-md)',
            padding: '16px',
            marginBottom: '16px',
            fontSize: 'var(--admin-fs-body)',
            color: 'var(--admin-text)',
          }}
        >
          {TEST_MARK_TITLE}
        </div>
      )}
      {hasOpenNoShowRequest(booking) && booking.no_show_requested_at && (
        <NoShowBanner
          bookingId={booking.id}
          requestedAt={booking.no_show_requested_at}
          onConfirmRequest={() => moves.openNoShow(booking)}
          // "Client found": the request is cleared, the status stays on_location.
          onCleared={() => onPatched(booking.id, { no_show_requested_at: null })}
        />
      )}
      {booking.flight_iata && (
        <FlightStatusBlock
          bookingId={booking.id}
          flightIata={booking.flight_iata}
          initialStatus={booking.flight_status}
          initialEstimatedArrival={booking.flight_estimated_arrival}
          initialDelayMinutes={booking.flight_delay_minutes}
        />
      )}
      {/* Phase 91: landing and pickup time, stops and the waiting total (renders nothing without either). */}
      <TripRouteSection booking={booking} onBookingPatched={(patch) => handleTripUpdated(booking.id, patch)} />
      <div style={{
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        gap: '12px',
      }}>
        {booking.booking_source === 'gnet' && (
          <div style={{ gridColumn: '1 / -1' }}>
            <DetailField label="Vehicle" value={<GnetVehicleLine booking={booking} />} />
          </div>
        )}
        {/* Phase 98 (D-02): the assignment section is hidden once a trip has ended, so the car stays readable here. A
            different label from the Phase 95 partner "Vehicle" row above, which names the booked class, not a car. */}
        {TERMINAL_BOOKING_STATUSES.has(booking.status as BookingStatus) && (
          <DetailField
            label="Assigned vehicle"
            value={
              booking.trip_vehicle ? (
                <span data-testid="assigned-vehicle-value">{vehicleLabel(booking.trip_vehicle)}</span>
              ) : (
                <span data-testid="assigned-vehicle-value" style={{ color: 'var(--warmgrey)' }}>-</span>
              )
            }
          />
        )}
        {booking.booking_source === 'gnet' && booking.gnet?.partner && (
          <DetailField label="Partner" value={<GnetPartnerValue booking={booking} />} />
        )}
        {booking.booking_source === 'gnet' && (
          <div style={{ gridColumn: '1 / -1' }}>
            <DetailField label="GNet status delivery" value={<GnetPushBlock booking={booking} onPatched={onPatched} />} />
          </div>
        )}
        {/* Phase 99 (D-16): what the partner changed, asked for or cancelled, with the "Reviewed" press. */}
        {booking.booking_source === 'gnet' && hasPartnerChangeContent(booking.gnet?.partner_changes) && (
          <div style={{ gridColumn: '1 / -1' }}>
            <DetailField
              label="Partner changes"
              value={
                <GnetPartnerChangesBlock
                  booking={booking}
                  onPatched={onPatched}
                  onReviewed={() => setHistoryBump(n => n + 1)}
                />
              }
            />
          </div>
        )}
        {/* Phase 99 (UWR-04): null means the partner events could not be read, which is not "nothing from the partner". */}
        {booking.booking_source === 'gnet' && booking.gnet?.partner_changes === null && (
          <div style={{ gridColumn: '1 / -1' }}>
            <DetailField
              label="Partner changes"
              value={
                <span style={{ fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)' }}>
                  Partner changes unavailable.
                </span>
              }
            />
          </div>
        )}
        {booking.booking_source === 'gnet' && booking.amount_eur === null && booking.amount_czk === 0 && (
          <div style={{ gridColumn: '1 / -1' }}>
            <DetailField label="Price" value={<GnetPriceMarker booking={booking} withHelper />} />
          </div>
        )}
        <DetailField
          label="Origin"
          value={
            booking.booking_source === 'gnet' ? (
              <GnetLegValue bookingId={booking.id} leg="pickup" address={booking.origin_address} parts={booking.reservation?.locationParts.pickup} />
            ) : (
              booking.origin_address
            )
          }
        />
        <DetailField
          label="Destination"
          value={
            booking.booking_source === 'gnet' ? (
              <GnetLegValue bookingId={booking.id} leg="dropoff" address={booking.destination_address} parts={booking.reservation?.locationParts.dropoff} />
            ) : (
              booking.destination_address
            )
          }
        />
        {tour && <DetailField label="Trip" value={tour.title} />}
        {tour && <DetailField label="Return to" value={booking.origin_address} />}
        <DetailField
          label="Email"
          value={shownValue(clientEmailDisplay({ email: booking.client_email, bookingSource: booking.booking_source }))}
        />
        {!showPassengersBlock && (
          <DetailField
            label="Phone"
            value={shownValue(clientPhoneDisplay({ phone: booking.client_phone, bookingSource: booking.booking_source }))}
          />
        )}
        {booking.trip_type === 'hourly' && bookedDuration && (
          <DetailField
            label="Duration"
            value={
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <span>{bookedDuration}</span>
                {pricedAs && (
                  <span data-testid={`booked-duration-priced-as-${booking.id}`} style={{ fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)' }}>
                    {pricedAs}
                  </span>
                )}
              </div>
            }
          />
        )}
        {tour?.hoursText && <DetailField label="Time at destination" value={tour.hoursText} />}
        {tour?.description && (
          <div style={{ gridColumn: '1 / -1' }}>
            <DetailField
              label="Tour description"
              value={<span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{tour.description}</span>}
            />
          </div>
        )}
        {showPassengersBlock ? (
          <div style={{ gridColumn: '1 / -1' }}>
            <DetailField label="Passengers" value={<GnetPassengersBlock booking={booking} />} />
          </div>
        ) : booking.booking_source === 'gnet' ? (
          <DetailField
            label="Passengers"
            value={
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                  <span>{String(booking.passengers)}</span>
                  <GnetOverCapacityChip booking={booking} withHelper />
                </div>
                <span style={{ overflowWrap: 'anywhere' }}>
                  {shownValue(
                    clientNameDisplay({
                      firstName: booking.client_first_name,
                      lastName: booking.client_last_name,
                      bookingSource: booking.booking_source,
                    }),
                  )}
                </span>
              </div>
            }
          />
        ) : (
          <DetailField label="Passengers" value={String(booking.passengers)} />
        )}
        <DetailField label="Luggage" value={String(booking.luggage)} />
        <DetailField
          label="Child seat"
          value={booking.extra_child_seat
            ? <StatusBadge variant="active" label="Yes" />
            : '—'}
        />
        {/* A GNet reservation has no site extra: its meet and greet is the first line of the pickup note. */}
        {booking.booking_source !== 'gnet' && (
          <DetailField
            label="Meet & greet"
            value={booking.extra_meet_greet
              ? <StatusBadge variant="active" label="Yes" />
              : '—'}
          />
        )}
        <DetailField
          label="Extra luggage"
          value={booking.extra_luggage
            ? <StatusBadge variant="active" label="Yes" />
            : '—'}
        />
        <div style={{ gridColumn: '1 / -1' }}>
          <DetailField label="Sign for the driver" value={<NameSignEditor key={booking.id} bookingId={booking.id} />} />
        </div>
        <DetailField label="Flight" value={booking.flight_number ?? '—'} />
        <DetailField label="Terminal" value={booking.terminal ?? '—'} />
        <DetailField label="Return" value={booking.return_date ?? '—'} />
        {showNotesBlock ? (
          <div style={{ gridColumn: '1 / -1' }}>
            <DetailField
              label="Partner notes"
              value={
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <span style={{ fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)' }}>
                    The driver sees only the notes that are switched on.
                  </span>
                  <GnetNotesBlock
                    key={`${booking.id}:${notesTextDigest(booking.reservation?.notes ?? [])}`}
                    booking={booking}
                    onVisibilityChange={onNoteVisibilityChange}
                  />
                </div>
              }
            />
          </div>
        ) : (
          <DetailField label="Notes" value={booking.special_requests ?? '—'} />
        )}
        <DetailField label="Language" value={booking.locale ? booking.locale.toUpperCase() : '—'} />
        <DetailField
          label="Payment ID"
          value={
            booking.payment_intent_id ? (
              <span style={{ fontFamily: 'monospace', fontSize: '13px' }}>
                {booking.payment_intent_id.length > 24
                  ? `${booking.payment_intent_id.slice(0, 24)}...`
                  : booking.payment_intent_id}
              </span>
            ) : '—'
          }
        />
        {booking.leg === 'return' && booking.linked_booking?.booking_reference && (
          <DetailField
            label="Paired outbound"
            value={
              onSearchReference ? (
                <button
                  type="button"
                  data-testid={`linked-ref-chip-${booking.id}`}
                  aria-label={`Search for paired outbound booking ${booking.linked_booking.booking_reference}`}
                  onClick={() => {
                    const ref = booking.linked_booking?.booking_reference
                    if (ref) onSearchReference(ref)
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    border: '1px solid var(--copper)',
                    color: 'var(--copper)',
                    background: 'transparent',
                    borderRadius: '2px',
                    padding: '4px 12px',
                    fontFamily: 'var(--font-montserrat)',
                    fontSize: '11px',
                    fontWeight: 500,
                    letterSpacing: '0.12em',
                    textTransform: 'uppercase',
                    cursor: 'pointer',
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.opacity = '0.8' }}
                  onMouseLeave={(e) => { e.currentTarget.style.opacity = '1' }}
                >
                  {booking.linked_booking.booking_reference}
                </button>
              ) : booking.linked_booking.booking_reference
            }
          />
        )}
      </div>

      {/* Status transition */}
      <div style={{ marginTop: '16px', display: 'flex', alignItems: 'center', gap: '12px' }}>
        <span style={{
          fontFamily: 'var(--font-montserrat)',
          fontSize: '11px',
          textTransform: 'uppercase',
          letterSpacing: '0.3em',
          color: 'var(--warmgrey)',
        }}>
          Status
        </span>
        {transitions.length > 0 ? (
          <select
            value=""
            disabled={moves.isUpdating(booking.id)}
            onChange={(e) => {
              if (e.target.value) moves.requestStatusChange(booking, e.target.value)
            }}
            onClick={(e) => e.stopPropagation()}
            style={{
              height: '32px',
              padding: '0 8px',
              background: 'var(--anthracite)',
              border: '1px solid var(--anthracite-light)',
              borderRadius: '2px',
              fontFamily: 'var(--font-montserrat)',
              fontSize: '13px',
              color: 'var(--offwhite)',
              cursor: moves.isUpdating(booking.id) ? 'not-allowed' : 'pointer',
              opacity: moves.isUpdating(booking.id) ? 0.5 : 1,
            }}
          >
            <option value="" disabled>
              {moves.isUpdating(booking.id) ? 'Updating...' : `Change from ${STATUS_LABELS[booking.status]}...`}
            </option>
            {transitions.map(s => (
              <option key={s} value={s}>{STATUS_LABELS[s]}</option>
            ))}
          </select>
        ) : (
          <StatusBadge
            variant={booking.status as BookingStatus}
            label={`${STATUS_LABELS[booking.status]} (final)`}
          />
        )}
      </div>
      {moves.conflictFor(booking.id) && (
        <div role="alert" style={STATUS_CONFLICT_STYLE}>
          {moves.conflictFor(booking.id)}
        </div>
      )}

      {/* Operator notes */}
      <div style={{ marginTop: '16px' }}>
        <div style={{
          fontFamily: 'var(--font-montserrat)',
          fontSize: '11px',
          textTransform: 'uppercase',
          letterSpacing: '0.3em',
          color: 'var(--warmgrey)',
          marginBottom: '4px',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
        }}>
          Operator Notes
          {notesSaving === 'saving' && (
            <span style={{ color: 'var(--copper)', fontSize: '10px', letterSpacing: '0.1em' }}>Saving...</span>
          )}
          {notesSaving === 'saved' && (
            <span style={{ color: 'var(--status-ok-fg)', fontSize: '10px', letterSpacing: '0.1em' }}>Saved</span>
          )}
          {notesSaving === 'error' && (
            <span style={{ color: 'var(--status-danger-fg)', fontSize: '10px', letterSpacing: '0.1em' }}>Error saving</span>
          )}
        </div>
        <textarea
          value={notes}
          onChange={(e) => handleNotesChange(e.target.value)}
          onBlur={handleNotesBlur}
          onClick={(e) => e.stopPropagation()}
          maxLength={2000}
          placeholder="Add internal notes..."
          rows={3}
          style={{
            width: '100%',
            background: 'var(--anthracite-mid)',
            border: '1px solid var(--anthracite-light)',
            borderRadius: '2px',
            padding: '8px 12px',
            fontFamily: 'var(--font-montserrat)',
            fontSize: '13px',
            color: 'var(--offwhite)',
            resize: 'vertical',
            outline: 'none',
            boxSizing: 'border-box',
          }}
          onFocus={(e) => { e.target.style.borderColor = 'var(--copper)' }}
        />
      </div>

      {/* Driver Price (shown to driver in assignment email) */}
      <div style={{ marginTop: '16px' }} onClick={(e) => e.stopPropagation()}>
        <div style={{
          fontFamily: 'var(--font-montserrat)', fontSize: '11px', textTransform: 'uppercase',
          letterSpacing: '0.3em', color: 'var(--warmgrey)', marginBottom: '4px',
          display: 'flex', alignItems: 'center', gap: '8px',
        }}>
          Driver Price (CZK)
          {driverPriceSaving === 'saving' && <span style={{ color: 'var(--copper)', fontSize: '10px', letterSpacing: '0.1em' }}>Saving...</span>}
          {driverPriceSaving === 'saved' && <span style={{ color: 'var(--status-ok-fg)', fontSize: '10px', letterSpacing: '0.1em' }}>Saved</span>}
          {driverPriceSaving === 'error' && <span style={{ color: 'var(--status-danger-fg)', fontSize: '10px', letterSpacing: '0.1em' }}>Enter a whole number ≥ 0</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <input
            type="number"
            min={0}
            step={1}
            value={driverPrice}
            onChange={(e) => setDriverPrice(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveDriverPrice(driverPrice) } }}
            placeholder="e.g. 1000 — leave empty to hide"
            style={{
              width: '220px', height: '32px', background: 'var(--anthracite-mid)',
              border: '1px solid var(--anthracite-light)', borderRadius: '2px', padding: '0 12px',
              fontFamily: 'var(--font-montserrat)', fontSize: '13px', color: 'var(--offwhite)',
              outline: 'none', boxSizing: 'border-box',
            }}
            onFocus={(e) => { e.target.style.borderColor = 'var(--copper)' }}
            onBlur={(e) => { e.target.style.borderColor = 'var(--anthracite-light)'; saveDriverPrice(driverPrice) }}
          />
          <button
            onClick={() => saveDriverPrice(driverPrice)}
            style={{
              height: '32px', padding: '0 16px', background: 'transparent',
              border: '1px solid var(--copper)', color: 'var(--copper)', borderRadius: '2px',
              fontFamily: 'var(--font-montserrat)', fontSize: '11px', letterSpacing: '0.15em',
              textTransform: 'uppercase', cursor: 'pointer',
            }}
          >Save</button>
        </div>
        <span style={{
          fontFamily: 'var(--font-montserrat)', fontSize: '11px', fontWeight: 300,
          color: 'var(--warmgrey)', marginTop: '4px', display: 'block',
        }}>Shown to the driver in the assignment email. Empty = no price shown.</span>
      </div>

      {/* Driver Assignment */}
      <DriverAssignmentSection
        bookingId={booking.id}
        bookingStatus={booking.status}
        bookingIsTest={isTestBooking(booking)}
        onAssigned={handleAssigned}
      />

      {/* Phase 104 API-06: when each step was tapped in the driver app and when it arrived; for every status */}
      <DriverAppSteps bookingId={booking.id} bookingStatus={booking.status} pickupDate={booking.pickup_date} refreshKey={refreshSignal} />

      {/* Phase 106 PUSH-04, PUSH-05: which alerts went to the driver and whether they were seen */}
      <DriverAlerts bookingId={booking.id} bookingStatus={booking.status} pickupDate={booking.pickup_date} refreshKey={refreshSignal} />

      {/* Phase 92 QUOTE-05: where this booking came from; the deposit is handled on the quote */}
      {booking.quote_id && <QuoteOrigin booking={booking} quoteId={booking.quote_id} />}

      {/* Payment panel (Phase 88 HOLD-07) */}
      <PaymentPanel
        bookingId={booking.id}
        refreshKey={paymentBump + moves.paymentBumpFor(booking.id) + refreshSignal}
        paymentMode={booking.payment_mode ?? null}
        tourVehicleClass={tour ? booking.vehicle_class : null}
        onPaymentState={handlePaymentState}
      />

      {/* Payment Link (D-05). Not for a booking from a quote (92 D-20 / B2): a legacy link charges the full line
          amount, which would take the deposit share a second time. The payment-link route refuses it too (92-10). */}
      {!booking.quote_id && (
        <PaymentLinkSection
          bookingId={booking.id}
          status={booking.status}
          paymentLinkUrl={booking.payment_link_url}
          clientEmail={booking.client_email}
          amountCzk={booking.amount_czk}
          onGenerated={handlePaymentLinkGenerated}
        />
      )}

      {/* Trip-edit mode (Phase 63 Plan 05) */}
      <div onClick={(e) => e.stopPropagation()} style={{ marginTop: 16 }}>
        <a
          href={`/admin/invoices?booking=${encodeURIComponent(booking.booking_reference)}`}
          data-testid="issue-invoice-link"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            minHeight: 44,
            padding: '0 16px',
            border: '1px solid var(--admin-border-strong)',
            borderRadius: 'var(--admin-radius-md)',
            color: 'var(--admin-text)',
            textDecoration: 'none',
            fontSize: 'var(--admin-fs-label)',
          }}
        >
          {booking.invoice_number ? `Invoice ${booking.invoice_number} · issue another` : 'Issue invoice'}
        </a>
      </div>
      <TripEditPanel booking={booking} patchBooking={patchBooking} onUpdated={handleTripUpdated} onEditOpenChange={setTripEditOpen} />

      {/* Send the confirmation again with the current details (after a date/time change at the client's request) */}
      <ResendConfirmationSection
        bookingId={booking.id}
        status={booking.status}
        clientEmail={booking.client_email}
        onSent={() => setHistoryBump(n => n + 1)}
      />

      {/* Change history (D-11, FOLLOW-02) */}
      <div style={{ marginTop: '16px' }} onClick={(e) => e.stopPropagation()}>
        <BookingChangeHistory bookingId={booking.id} refreshKey={historyBump + refreshSignal} />
      </div>

      {/* Phase 100 (D-26): everything GNet asks to see, closed until the office opens it; partner reservations only. */}
      {booking.booking_source === 'gnet' && (
        <div style={{ marginTop: '16px' }} onClick={(e) => e.stopPropagation()}>
          {/* A render fault stays in the section. The key drops a loaded answer when the booking changes. */}
          <AdminSectionBoundary resetKey={booking.id}>
            <GnetEvidenceSection key={booking.id} booking={booking} />
          </AdminSectionBoundary>
        </div>
      )}

      {/* Phase 97 (D-01): a pending partner reservation is declined, with a reason the partner reads, in place of Cancel
          (D-17: not once the exchange with the partner is closed) */}
      {isPendingGnet && !booking.gnet?.push?.exchangeClosed && (
        <div style={{ marginTop: '16px' }}>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setDeclineOpen(true) }}
            style={{
              border: '1px solid var(--anthracite-light)',
              background: 'transparent',
              color: 'var(--warmgrey)',
              fontFamily: 'var(--font-montserrat)',
              fontSize: '11px',
              fontWeight: 500,
              letterSpacing: '3px',
              textTransform: 'uppercase',
              padding: '0 24px',
              minHeight: '44px',
              borderRadius: '2px',
              cursor: 'pointer',
            }}
          >
            Decline reservation
          </button>
          <GnetDeclineDialog
            bookingId={booking.id}
            bookingReference={booking.booking_reference}
            open={declineOpen}
            onClose={() => setDeclineOpen(false)}
            onDeclined={(push) => {
              setDeclineOpen(false)
              onPatched(booking.id, { status: 'cancelled', ...(booking.gnet ? { gnet: { ...booking.gnet, push } } : {}) })
            }}
          />
        </div>
      )}

      {/* Cancel Booking button — only for cancellable statuses */}
      {!isPendingGnet && (booking.status === 'pending' || booking.status === 'confirmed') && (
        <div style={{ marginTop: '16px' }}>
          <button
            onClick={(e) => { e.stopPropagation(); moves.openCancel(booking) }}
            style={{
              border: '1px solid var(--anthracite-light)',
              background: 'transparent',
              color: 'var(--warmgrey)',
              fontFamily: 'var(--font-montserrat)',
              fontSize: '11px',
              fontWeight: 500,
              letterSpacing: '3px',
              textTransform: 'uppercase',
              padding: '0 24px',
              minHeight: '44px',
              borderRadius: '2px',
              cursor: 'pointer',
            }}
          >
            Cancel Booking
          </button>
        </div>
      )}
    </div>
  )
}
