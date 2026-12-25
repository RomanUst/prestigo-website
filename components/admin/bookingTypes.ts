// Pure booking types and helpers shared by the bookings list, the detail panel,
// the move hook and (Phase 90) the board and calendar views. No React import.
import { BOOKING_STATUS_LABELS, TERMINAL_BOOKING_STATUSES, isBookingStatus } from '@/lib/booking-status'
import { VEHICLE_CLASS_LABELS } from '@/lib/panel-dto'
import type { AdminBookingGnet } from '@/lib/gnet-booking-info'

// Phase 91 (STOP-04): one stop of a booking as the admin list and dispatch routes return it (lib/booking-stops.ts),
// ordered by position. address is null when the client's address was erased.
// Phase 96 (RECV-04, RECV-05): the office view of a partner reservation. Field for field identical to
// LocationPartsView / OfficeReservationContent in lib/reservation-content.ts (a server module), so the attach result is
// assignable here without importing server code into the client bundle.
export interface AdminLocationParts {
  line: string | null
  city: string | null
  state: string | null
  postcode: string | null
  country: string | null
  airportIata: string | null
  airlineCode: string | null
  flightNumber: string | null
  landmark: string | null
}

export interface AdminReservationContent {
  passengers: Array<{
    position: number
    firstName: string | null
    middleName: string | null
    lastName: string | null
    email: string | null
    phones: string[]
  }>
  nameSign: string | null
  locationParts: { pickup: AdminLocationParts | null; dropoff: AdminLocationParts | null }
  notes: Array<{
    scope: string
    stopPosition: number | null
    body: string
    visibleToDriver: boolean
    context: string | null
  }>
}

export interface AdminBookingStop {
  position: number
  address: string | null
  lat: number | null
  lng: number | null
  waitMinutes: number
  freeMinutes: number
  blocks: number
  feePerBlockEur: number | null
  feeEur: number
  // Phase 96 (RECV-05): the address parts of a partner stop, null when none was stored. Optional for old fixtures.
  parts?: AdminLocationParts | null
  // Phase 98 (D-15): the instants the driver tapped "at the stop" and "left the stop" (ISO). Present only on a stop with a
  // mark; times only, a position never reaches a list. Optional for old fixtures.
  actualArrivedAt?: string | null
  actualLeftAt?: string | null
}

// Phase 98 (D-02): the fleet vehicle on a trip, field for field the FleetVehicleRow of lib/fleet.ts (kept apart so
// this client-safe module carries no server import). vehicle_class stays a plain string like AdminBooking.vehicle_class.
export interface AdminTripVehicle {
  id: string
  make: string
  model: string
  color: string | null
  plate: string
  year: number | null
  vehicle_class: string
  active: boolean
}

export interface AdminBooking {
  /** Migration 051: the invoice this booking is on, if any. Read only here (Backlog 999.13 writes it when an invoice is issued). */
  invoice_number?: string | null
  id: string
  booking_reference: string
  booking_source: 'online' | 'manual' | 'gnet'
  // Phase 100 (D-12): a test reservation from a partner marked Test sender. Arrives with the row (select b.*) once
  // migration 121 is applied; absent before that.
  is_test?: boolean
  pickup_date: string
  pickup_time: string
  client_first_name: string
  client_last_name: string
  client_email: string
  client_phone: string
  trip_type: string
  vehicle_class: string
  amount_czk: number
  driver_price_czk: number | null
  origin_address: string
  destination_address: string
  origin_lat: number
  origin_lng: number
  destination_lat: number
  destination_lng: number
  passengers: number
  luggage: number
  extra_child_seat: boolean
  extra_meet_greet: boolean
  extra_luggage: boolean
  flight_number: string | null
  terminal: string | null
  hours: number | null
  return_date: string | null
  special_requests: string | null
  payment_intent_id: string | null
  // Phase 64 D-05: persisted Stripe Payment Link (migration 056). Null until
  // an operator generates one via the row-level "Generate Payment Link"
  // action or the ManualBookingForm create-with-payment flow.
  payment_link_url: string | null
  payment_link_id: string | null
  status: string
  operator_notes: string | null
  created_at: string
  leg: 'outbound' | 'return' | null
  linked_booking_id: string | null
  outbound_amount_czk: number | null
  return_amount_czk: number | null
  linked_booking: { booking_reference: string } | null
  // Phase 32: flight status persisted columns (migration 033)
  flight_iata: string | null
  flight_status: string | null
  flight_estimated_arrival: string | null
  flight_delay_minutes: number | null
  flight_departure_airport: string | null
  flight_arrival_airport: string | null
  flight_terminal: string | null
  // Phase 75-17 D-11: site locale at checkout (migration 062). Null for
  // admin-created bookings and any row created before the column existed.
  locale?: string | null
  // Phase 87 D-16(a): when the driver asked for a no-show (migration 084). Arrives through
  // admin_search_bookings to_jsonb; null/absent = no open request.
  no_show_requested_at?: string | null
  // Phase 88 (migration 085): arrive through admin_search_bookings to_jsonb. Old rows and test
  // fixtures may omit them; only 'card_hold' bookings show the payment badge and panel.
  payment_mode?: string | null
  payment_state?: string | null
  // Phase 89 (migrations 087+): arrive through admin_search_bookings to_jsonb (select b.*), so the red badge and the
  // cancel dialog's local outcome line need no extra request. Old rows and fixtures may omit them.
  fee_case_status?: string | null
  cancel_policy?: unknown
  pickup_utc?: string | null
  distance_km?: number | null
  amount_eur?: number | null
  payment_currency?: string | null
  payment_amount_minor?: number | null
  capture_before?: string | null
  stripe_payment_method_id?: string | null
  hold_payment_intent_id?: string | null
  // Phase 90: the assigned driver; arrives through admin_search_bookings select b.* (board card, plan 90-07).
  driver_id?: string | null
  // Phase 91 (migration 089): an airport pickup timed from the flight. All three are set or all three are null; they
  // arrive through admin_search_bookings (select b.*). landing + pickup_offset_min equals the stored pickup.
  landing_date?: string | null
  landing_time?: string | null
  pickup_offset_min?: number | null
  // Phase 91: the stops of the booking, attached by the list and dispatch routes ([] when none).
  stops?: AdminBookingStop[]
  // Phase 98 (D-02): the fleet vehicle of the booking's current assignment, attached by the list and dispatch routes.
  // null when there is no driver, no vehicle was chosen, or the read failed; absent on old fixtures.
  trip_vehicle?: AdminTripVehicle | null
  // Phase 100: set only when the vehicle read failed, so no screen says "not chosen" or "No vehicle" for an unread one.
  trip_vehicle_unread?: boolean
  // Phase 92 (migration 091): set on a booking created from an accepted quote (QUOTE-05). quote_deposit_minor is this
  // trip's share of the quote deposit in the quote's currency (bigint: JSON number, or a string on some paths).
  // All three arrive through admin_search_bookings (select b.*); ordinary bookings and old fixtures omit them.
  quote_id?: string | null
  quote_line_id?: string | null
  quote_deposit_minor?: number | string | null
  // Phase 93 (migration 092): a day-trip booking (trip_type 'tour'). tour_title is the title kept on the booking, hours
  // is the tour's hours at the destination and tour_extra_hours the extra hours the client added. All arrive through
  // admin_search_bookings (select b.*); other bookings and old fixtures omit them.
  tour_id?: string | null
  tour_title?: string | null
  tour_extra_hours?: number | null
  // Migration 096: the client-visible description of a tour that came from a quote line (itinerary, what is included).
  tour_description?: string | null
  // Phase 95 (MAP-01/02): the GNet intake snapshot, attached by the list API to booking_source 'gnet' rows only.
  gnet?: AdminBookingGnet | null
  // Phase 96 (migration 109): the minutes the partner booked for an hourly job, exactly as sent (arrives with select b.*).
  booked_minutes?: number | null
  // Phase 96: the office view of a partner reservation (passengers, name sign, address parts, notes), attached by the
  // list and dispatch routes to booking_source 'gnet' rows only.
  reservation?: AdminReservationContent | null
}

// Phase 93 (TRIP-04): how a day-trip booking reads in the admin list, panel and board. Null for every other trip type.
export function tourDisplay(
  booking: Pick<AdminBooking, 'trip_type' | 'tour_title' | 'hours' | 'tour_extra_hours' | 'tour_description'>,
): {
  title: string
  hoursText: string | null
  /** The quote line's description (migration 096), plain text with its line breaks; absent when there is none. */
  description?: string
} | null {
  if (booking.trip_type !== 'tour') return null
  const title = `Day trip: ${booking.tour_title?.trim() || 'Tour'}`
  const text = booking.tour_description?.trim()
  const description = text ? { description: text } : {}
  if (booking.hours === null || booking.hours === undefined) return { title, hoursText: null, ...description }
  const extra = booking.tour_extra_hours ?? 0
  return {
    title,
    hoursText: extra > 0 ? `${booking.hours} h at destination · ${extra} extra` : `${booking.hours} h at destination`,
    ...description,
  }
}

// One definition lives in bookingMoves.ts (Phase 90 plan 06); re-exported so existing importers keep working.
export { hasCancelMoney, showsPaymentBadge } from './bookingMoves'

/** Phase 98 (D-06): the chip title, also the helper sentence of the list and the panel. */
export const NO_VEHICLE_HELPER = 'Vehicle not chosen. Open the booking and choose one.'

/** Phase 100: what a screen says when the assigned vehicle could not be read. */
export const VEHICLE_UNREAD_TEXT = 'Could not read the assigned vehicle. Reload the bookings list.'

/** A driver is assigned, the row has no vehicle (null, not absent) and the trip is not over. */
function driverWithoutVehicle(b: AdminBooking): boolean {
  if (!b.driver_id || b.trip_vehicle !== null) return false
  return !(isBookingStatus(b.status) && TERMINAL_BOOKING_STATUSES.has(b.status))
}

/**
 * Phase 98 (D-06): a driver is assigned, the read says no vehicle was chosen and the trip is not over. A booking whose
 * list read did not carry trip_vehicle (undefined), or whose vehicle read failed, never shows the mark.
 */
export function lacksVehicle(b: AdminBooking): boolean {
  return !b.trip_vehicle_unread && driverWithoutVehicle(b)
}

/** The same trip when the vehicle read failed: whether a car was chosen is not known. */
export function vehicleUnread(b: AdminBooking): boolean {
  return b.trip_vehicle_unread === true && driverWithoutVehicle(b)
}

export const vehicleClassMap: Record<string, string> = {
  business: 'Business',
  first_class: 'First Class',
  business_van: 'Business Van',
}

// Phase 95 (MAP-01, D-08, D-09): how a GNet booking's vehicle reads. "Requested" is the partner's snapshot and never
// changes; "Dispatched" follows the live vehicle_class, so an operator class change recomputes the chip on the next
// render. A booking with no recorded requested type shows the dispatched class only, never a chip.
export function gnetDisplay(
  booking: Pick<AdminBooking, 'vehicle_class' | 'gnet'>,
): { requestedType: string | null; dispatchedLabel: string; substitution: boolean; partnerInReview: boolean } {
  const gnet = booking.gnet ?? null
  const requestedType = gnet?.requested_vehicle_type?.trim() ? gnet.requested_vehicle_type : null
  const substitution =
    requestedType !== null &&
    !(gnet?.mapping_exact === true && booking.vehicle_class === gnet.mapped_vehicle_class)
  return {
    requestedType,
    dispatchedLabel: VEHICLE_CLASS_LABELS[booking.vehicle_class] ?? booking.vehicle_class,
    substitution,
    partnerInReview: gnet?.partner?.review_state === 'to_review',
  }
}

// D-02: one label source for every admin surface. Indexed by arbitrary row.status strings, so
// the alias is widened to Record<string, string>; unknown values fall back to the raw status.
export const STATUS_LABELS: Record<string, string> = BOOKING_STATUS_LABELS

// ─────────────────────────────────────────────────────────────────────────
// Phase 63 Plan 05 — Trip-edit mode (D-01/D-02), price-review step (D-06),
// terminal/GNet notices, and BookingChangeHistory mount.
// ─────────────────────────────────────────────────────────────────────────

export interface PatchBody {
  id: string
  status?: string
  // D-01: the status the row shows; the server answers 409 status_conflict when the stored status differs
  expected_status?: string
  operator_notes?: string
  driver_price_czk?: number | null
  pickup_date?: string
  pickup_time?: string
  client_first_name?: string
  client_last_name?: string
  client_email?: string
  client_phone?: string
  flight_number?: string
  notify_client?: boolean
  vehicle_class?: string
  origin_address?: string
  destination_address?: string
  origin_lat?: number
  origin_lng?: number
  destination_lat?: number
  destination_lng?: number
  distance_km?: number | null
  amount_czk?: number
  override_price?: boolean
}

// Thrown by patchBooking() on a non-ok response. Carries the 422 price-mismatch
// body (computedCzk/submittedCzk) so the price-review step can surface it
// inline without re-parsing the response a second time.
export class PatchError extends Error {
  status?: number
  computedCzk?: number
  submittedCzk?: number
  // 409 status_conflict body: the status the booking really has now
  currentStatus?: string
  constructor(
    message: string,
    extra?: { status?: number; computedCzk?: number; submittedCzk?: number; currentStatus?: string },
  ) {
    super(message)
    this.name = 'PatchError'
    this.status = extra?.status
    this.computedCzk = extra?.computedCzk
    this.submittedCzk = extra?.submittedCzk
    this.currentStatus = extra?.currentStatus
  }
}

// The one PATCH call every admin booking action goes through. Throws PatchError on a non-ok response.
export async function patchBooking(body: PatchBody): Promise<unknown> {
  const res = await fetch('/api/admin/bookings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({ error: 'Unknown error' }))
    throw new PatchError(data.error ?? 'Update failed', {
      status: res.status,
      computedCzk: data.computedCzk,
      submittedCzk: data.submittedCzk,
      currentStatus: data.error === 'status_conflict' ? data.currentStatus : undefined,
    })
  }
  return res.json()
}
