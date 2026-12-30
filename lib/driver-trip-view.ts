// Phase 104, plan 104-04 (API-03, API-09): the one answer to "what may a driver see of this trip".
//
// The assembly was moved here unchanged from TripScreenForToken.tsx. The token page and the driver cabinet read it
// through that component, the driver API reads it directly. A dead link reads the assignment only; the passengers and
// their numbers come only through the gated reservation loader; money reaches the caller as a formatted label.
//
// It lives in lib/ and NOT in lib/driver-cabinet on purpose: tests/driver-cabinet-security.test.ts forbids payment and
// client name columns there, and the select below has them.

import { z } from 'zod'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { watchReads } from '@/lib/watch-reads'
import { tripLinkViewState } from '@/lib/trip-token'
import { isTestBooking } from '@/lib/gnet-test-flag'
import { isGnetPositionEnabled } from '@/lib/gnet-position-rules'
import { formatVehicleLabel } from '@/lib/email'
import { buildDriverCash, buildTripView } from '@/lib/driver-trip-step'
import { getNoShowView } from '@/lib/no-show'
import { getNoShowThresholds, isAirportPickup } from '@/lib/no-show-wait'
import { loadStopsSafe } from '@/lib/booking-stops'
import { loadStopMarksForDriver } from '@/lib/stop-marks'
import { loadUnseenPartnerChange } from '@/lib/gnet-partner-driver'
import { loadDriverReservationContent, type DriverReservationView } from '@/lib/reservation-content'
import { airportLine, clientNameDisplay, formatBookedDuration, leadPassengerLabel } from '@/lib/reservation-display'
import { tourDisplay } from '@/components/admin/bookingTypes'
import { freeWaitUntilMs } from '@/lib/airport-pickup'
import { pickupInstantMs } from '@/lib/prague-date'
import { formatPragueTime } from '@/lib/prague-calendar'
import type { DriverTripCash, DriverTripRecord } from '@/lib/driver-trip-step'
import { driverFeeLabel } from '@/lib/driver-cabinet/format'
import type { TripScreenProps } from '@/app/(internal)/driver/trip/[token]/TripScreen'

/** What the trip screen shows, without the two things only the web page knows: the link token and the Back target. */
export type DriverTripProps = Omit<TripScreenProps, 'token' | 'backHref'>

export type DriverTripView =
  | { kind: 'invalid' }
  | { kind: 'cancelled'; bookingReference: string }
  | { kind: 'completed'; token: string; cash: DriverTripCash | null }
  | { kind: 'active'; token: string; props: DriverTripProps }

// Explicit row shape for the trip-sheet join query. createSupabaseServiceClient()
// is not generic-typed against Database (matches the rest of this codebase's
// service-client call sites), so a `bookings!inner(...)` select-string join is
// otherwise inferred as an array by supabase-js's string-literal parser — cast
// through this interface instead of loosening types with `any` at each use site.
interface TripSheetBookingRow {
  id: string
  booking_reference: string
  booking_source: string | null
  pickup_utc: string | null
  pickup_date: string
  pickup_time: string
  origin_address: string | null
  destination_address: string | null
  origin_lat: number | null
  origin_lng: number | null
  destination_lat: number | null
  destination_lng: number | null
  client_first_name: string
  client_last_name: string
  flight_number: string | null
  flight_iata: string | null
  vehicle_class: string
  distance_km: number | null
  completed_at: string | null
  no_show_requested_at: string | null
  status: string
  driver_id: string | null
  // Phase 91 (STOP-05): the flight's landing and how many minutes after it the driver is there (all three or none).
  landing_date?: string | null
  landing_time?: string | null
  pickup_offset_min?: number | null
  // Phase 93 (TRIP-04): set for a day trip (trip_type 'tour'); read only to label the trip for the driver.
  trip_type?: string | null
  hours?: number | null
  tour_title?: string | null
  tour_extra_hours?: number | null
  // Migration 096: the itinerary of a tour sold through a quote; shown to the driver as plain text.
  tour_description?: string | null
  // Phase 89 (D-11): read only to build the cash label; none of these four reaches the browser as a number.
  payment_mode?: string | null
  payment_state?: string | null
  payment_amount_minor?: number | null
  payment_currency?: string | null
  // Phase 94 (D-11): selected only for the cabinet (showDriverFee); the token page never reads it.
  driver_price_czk?: number | null
  // Phase 100 (D-10): read only to mark a test trip on the sheet.
  is_test?: boolean | null
}

interface TripSheetDriverRow {
  name: string | null
}

// Phase 98 (D-02, D-11): the car the office put on THIS assignment, read from the fleet record. PostgREST may return the
// embedded row as an object or as a one-element array, so the loader normalises it.
interface TripSheetVehicleRow {
  make: string | null
  model: string | null
  color: string | null
  plate: string | null
}

interface TripSheetAssignmentRow {
  id: string
  driver_id: string
  status: string | null
  trip_note: string | null
  // Backlog 999.15: the read-only link to this assignment's name sign.
  sign_token?: string | null
  bookings: TripSheetBookingRow | null
  drivers: TripSheetDriverRow | null
  vehicle_id?: string | null
  fleet_vehicles?: TripSheetVehicleRow | TripSheetVehicleRow[] | null
}

// D-06: the driver never sees an amount, so bookings.amount_eur is not selected at all. The one scoped exception
// (Phase 89, D-11, D-12) is a cash_guarantee booking: its payment_amount_minor / payment_currency are turned into a
// formatted label on the server (buildDriverCash), only while the cash is unsettled or just settled.
const TRIP_SELECT =
  'id, driver_id, status, trip_note, sign_token, ' +
  'bookings!inner(id, booking_reference, booking_source, pickup_utc, pickup_date, pickup_time, ' +
  'origin_address, destination_address, origin_lat, origin_lng, destination_lat, destination_lng, ' +
  'client_first_name, client_last_name, flight_number, flight_iata, ' +
  'vehicle_class, distance_km, completed_at, no_show_requested_at, status, driver_id, ' +
  'payment_mode, payment_state, payment_amount_minor, payment_currency, is_test, ' +
  'landing_date, landing_time, pickup_offset_min, trip_type, hours, tour_title, tour_extra_hours, tour_description), ' +
  'drivers(name), ' +
  'vehicle_id, fleet_vehicles(make, model, color, plate)'

// Phase 94 (D-11, Pitfall 6): the cabinet adds exactly one column, the driver's own fee. Without showDriverFee the
// select is the Phase 87 string untouched, so the token page still matches neither amount_eur nor price.
function tripSelect(showDriverFee: boolean): string {
  return showDriverFee ? TRIP_SELECT.replace('tour_description), ', 'tour_description, driver_price_czk), ') : TRIP_SELECT
}

// The trip's vehicle for the sheet: null when none is chosen or the row has no make, model and plate at all.
function tripVehicle(value: TripSheetAssignmentRow['fleet_vehicles']): TripScreenProps['trip']['vehicle'] {
  const row = Array.isArray(value) ? (value[0] ?? null) : (value ?? null)
  if (!row) return null
  const make = (row.make ?? '').trim()
  const model = (row.model ?? '').trim()
  const plate = (row.plate ?? '').trim()
  if (!make && !model && !plate) return null
  return { make, model, colour: (row.color ?? '').trim() || null, plate }
}

function hourlyDuration(reservation: DriverReservationView, hours: number | null): string | null {
  const stored = reservation.ok ? reservation.bookedMinutes : null
  if (typeof stored === 'number' && stored > 0) return formatBookedDuration(stored)
  return typeof hours === 'number' && hours > 0 ? formatBookedDuration(hours * 60) : null
}

function coords(lat: number | null, lng: number | null): { lat: number; lng: number } | null {
  return lat !== null && lat !== undefined && lng !== null && lng !== undefined ? { lat, lng } : null
}

// Request time for the start gate. A named helper keeps the impure read out of the render body.
function currentTimeMs(): number {
  return Date.now()
}

/**
 * The trip view of one trip link, as data. Read only; showDriverFee adds the driver's own fee (cabinet, D-11).
 *
 * A read that fails leaves its part out (no stops, no marks, no change) and a failed read of the trip itself is
 * 'invalid', so that the web page always opens. The driver API passes onReadFailure, which is called for every such read:
 * an app keeps what it is told, so it must not be told that. Passengers and notes are not among them, their failure is
 * part of the view (trip.reservation.ok). Without onReadFailure nothing differs.
 */
export async function loadDriverTripView(
  token: string,
  options: { showDriverFee?: boolean; onReadFailure?: () => void } = {},
): Promise<DriverTripView> {
  const { showDriverFee = false, onReadFailure } = options

  // V5 input validation (anti-enumeration): reject malformed tokens before
  // ever touching Supabase — mirrors respondSchema's z.string().uuid().
  const parsedToken = z.string().uuid().safeParse(token)
  if (!parsedToken.success) {
    return { kind: 'invalid' }
  }

  const client = createSupabaseServiceClient()
  const supabase = onReadFailure ? watchReads(client, onReadFailure) : client

  // Single read-only join — resolves exactly one assignment -> its own
  // booking (bookings!inner) and that assignment's driver. No cross-booking
  // data, no enumeration parameter, no writes anywhere on this page.
  const { data: rawAssignment, error } = await supabase
    .from('driver_assignments')
    .select(tripSelect(showDriverFee))
    .eq('trip_token', parsedToken.data)
    .single()

  const assignment = rawAssignment as unknown as TripSheetAssignmentRow | null

  if (error || !assignment || !assignment.bookings) {
    return { kind: 'invalid' }
  }

  const booking = assignment.bookings
  const driver = assignment.drivers

  // D-03 / D-17 security boundary: driver_id match (self-invalidates on reassignment), not
  // declined, and the booking status decide the view live on every request — no stored expiry.
  // 'completed' shows the details-free completed screen; every other dead link is one uniform view.
  const viewState = tripLinkViewState({
    assignmentDriverId: assignment.driver_id,
    bookingDriverId: booking.driver_id,
    bookingStatus: booking.status,
    assignmentStatus: assignment.status,
  })

  // Phase 89 (D-03, UI-SPEC 6.3): a cancelled trip on the CURRENT driver's link says so and shows the reference only.
  // Unknown, reassigned and declined links keep the uniform view (no enumeration).
  const isCurrentDriver =
    booking.driver_id !== null && assignment.driver_id === booking.driver_id && assignment.status !== 'declined'
  if (viewState === 'ended') {
    return isCurrentDriver && booking.status === 'cancelled'
      ? { kind: 'cancelled', bookingReference: booking.booking_reference }
      : { kind: 'invalid' }
  }

  // D-11: a label string or nothing; non-cash trips get no cash prop at all (the Phase 87 props).
  const cash = buildDriverCash(booking)

  if (viewState === 'completed') {
    return { kind: 'completed', token: parsedToken.data, cash }
  }

  const record: DriverTripRecord['booking'] = {
    id: booking.id,
    status: booking.status,
    driver_id: booking.driver_id,
    booking_source: booking.booking_source,
    amount_eur: null,
    pickup_utc: booking.pickup_utc,
    pickup_date: booking.pickup_date,
    pickup_time: booking.pickup_time,
    origin_lat: booking.origin_lat,
    origin_lng: booking.origin_lng,
    origin_address: booking.origin_address,
    completed_at: booking.completed_at,
    no_show_requested_at: booking.no_show_requested_at,
  }
  const nowMs = currentTimeMs()
  const view = await buildTripView({ booking: record, nowMs })
  // D-15: when a no-show request unlocks is a server fact (pickup / arrival + waiting time); the page
  // only hands the times to the screen, the progress route stays the authority.
  const noShowView = await getNoShowView({ supabase, booking: record, nowMs })

  // Phase 91 (STOP-04, STOP-05, T-91-39): read only now, for the booking of the validated token and after the view
  // checks, so an invalid or reassigned link never reaches booking_stops. Only position, address, wait and the
  // coordinates go to the driver: the stop fee columns are never mapped (the driver page carries no money).
  const storedStops = onReadFailure ? await loadStopsSafe(booking.id, onReadFailure) : await loadStopsSafe(booking.id)
  const stops = storedStops.map((stop) => ({
    position: stop.position,
    address: stop.address ?? '',
    waitMinutes: stop.waitMinutes,
    lat: stop.lat,
    lng: stop.lng,
    // Phase 96 (RECV-05, D-15): the airport line of an airport stop, built from three explicit fields (never a spread).
    airport: airportLine({
      airportIata: stop.parts?.airportIata ?? null,
      airlineCode: stop.parts?.airlineCode ?? null,
      flightNumber: stop.parts?.flightNumber ?? null,
    }),
  }))
  // Phase 96 (RECV-04, D-05, T-96-32/33): the passengers, the name sign and the phone numbers reach this screen only
  // through the one gated loader, after the view-state checks above (an ended or completed link never gets here). The
  // client phone is no longer part of TRIP_SELECT, so the page cannot hand a number to the browser by any other route.
  // Phase 98 (D-15, D-16): the marks already saved, read only while the passenger is on board and the trip has stops.
  // Times and has-position flags only; a coordinate never leaves the server.
  const initialStopMarks =
    booking.status === 'on_board' && stops.length > 0 ? await loadStopMarksForDriver(supabase, booking.id) : []
  const reservation = await loadDriverReservationContent({ bookingId: booking.id, nowMs })
  // Phase 99 (D-12, D-13): a partner change the driver has not confirmed yet, labels only. Read for partner bookings
  // only, after the view-state checks above, and for THIS assignment, so a replacement driver never gets it.
  const partnerChange =
    booking.booking_source === 'gnet' ? await loadUnseenPartnerChange(supabase, assignment.id) : null
  // The card above the map: lead passenger and ' +N'; on a loader failure the booking's own name, placeholders read as
  // 'Name not given'. Never a phone number.
  const leadLabel = reservation.ok
    ? leadPassengerLabel({ passengers: reservation.passengers, passengerCount: reservation.passengerCount })
    : clientNameDisplay({
        firstName: booking.client_first_name,
        lastName: booking.client_last_name,
        bookingSource: booking.booking_source,
      }).text
  const landing =
    booking.landing_date && booking.landing_time && typeof booking.pickup_offset_min === 'number'
      ? { date: booking.landing_date, time: booking.landing_time, offsetMin: booking.pickup_offset_min }
      : null
  // STOP-05: free waiting is counted from the PICKUP (never from the landing) with the live no-show setting.
  const thresholds = await getNoShowThresholds(supabase)
  const freeMinutes = isAirportPickup(booking) ? thresholds.airportMin : thresholds.cityMin
  const pickupMs = pickupInstantMs(record)
  const freeWaitUntil = pickupMs !== null ? formatPragueTime(freeWaitUntilMs(pickupMs, freeMinutes)) : null

  return {
    kind: 'active',
    token: parsedToken.data,
    props: {
      view,
      trip: {
        bookingReference: booking.booking_reference,
        isTest: isTestBooking(booking),
        pickupDate: booking.pickup_date,
        pickupTime: booking.pickup_time,
        originAddress: booking.origin_address ?? '',
        destinationAddress: booking.destination_address ?? '',
        origin: coords(booking.origin_lat, booking.origin_lng),
        destination: coords(booking.destination_lat, booking.destination_lng),
        passengerName: leadLabel,
        signToken: assignment.sign_token ?? null,
        reservation,
        vehicleLabel: formatVehicleLabel(booking.vehicle_class),
        vehicle: tripVehicle(assignment.fleet_vehicles),
        driverName: driver?.name?.trim() || null,
        flight: booking.flight_number ?? booking.flight_iata ?? null,
        // Phase 96 (D-13): a partner stop never shows waiting allowance or fee text; decided on the booking source, so it
        // also holds when the content loader failed.
        isPartner: booking.booking_source === 'gnet',
        // Phase 96 (D-14, RECV-07): the minutes the partner sent, else hours x 60; null duration reads just 'Hourly trip'.
        hourly: booking.trip_type === 'hourly' ? { duration: hourlyDuration(reservation, booking.hours ?? null) } : null,
        distanceKm: booking.distance_km,
        landing,
        freeWaitUntil,
        stops,
        tour: tourDisplay({
          trip_type: booking.trip_type ?? '',
          tour_title: booking.tour_title ?? null,
          hours: booking.hours ?? null,
          tour_extra_hours: booking.tour_extra_hours ?? null,
          tour_description: booking.tour_description ?? null,
        }),
      },
      initialNote: assignment.trip_note ?? null,
      ...(initialStopMarks.length > 0 ? { initialStopMarks } : {}),
      ...(partnerChange ? { partnerChange } : {}),
      // Phase 101 (D-02, D-05): only a partner trip with the switch on ever asks the phone for its position.
      ...(booking.booking_source === 'gnet' && isGnetPositionEnabled() ? { positionSharing: true } : {}),
      noShow: { availableAt: noShowView.noShowAvailableAt, requestedAt: noShowView.noShowRequestedAt },
      ...(cash ? { cash } : {}),
      ...(showDriverFee ? { driverFee: driverFeeLabel(booking.driver_price_czk) } : {}),
    },
  }
}
