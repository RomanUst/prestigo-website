// Phase 104 plan 104-03 (API-03; O-5): from the views of lib/ to the answers of the driver API.
//
// Every field is named. An answer is never built by copying an object whole, so a field added to a view or a row does
// not reach an installed app by itself.

import type { OfferView } from '@/lib/driver-cabinet/offers'
import type { DayGroup, RideRowView } from '@/lib/driver-cabinet/rides'
import type { DriverProfile, DriverStats } from '@/lib/driver-cabinet/profile'
import type { RideSummary } from '@/lib/driver-cabinet/ride-detail'
import type { DriverTripProps } from '@/lib/driver-trip-view'
import type { DriverTripCash } from '@/lib/driver-trip-step'
import { formatPickupTime } from '@/lib/driver-trip-format'
import type {
  ActiveTrip,
  ClosedRide,
  MeResponse,
  Offer,
  RideDayGroup,
  RideRow,
  TripCash,
  TripPlace,
} from '@/shared/driver-api'

export interface DtoOptions {
  /** The store reviewers' demo driver: no fee and no TEST mark, store screenshots must show neither (O-5). */
  isDemo: boolean
}

export function toOfferDto(offer: OfferView, { isDemo }: DtoOptions): Offer {
  return {
    assignmentId: offer.assignmentId,
    pickupDate: offer.pickupDate,
    dayLabel: offer.dayLabel,
    time: offer.time,
    pickup: offer.pickup,
    dropoff: offer.dropoff,
    firstName: offer.firstName,
    vehicleLabel: offer.vehicleLabel,
    feeLabel: isDemo ? null : offer.feeLabel,
    isTest: isDemo ? false : offer.isTest === true,
  }
}

/** A ride row without the fee number of the cabinet view: the lists never print it. */
export function toRideRowDto(row: RideRowView, { isDemo }: DtoOptions): RideRow {
  return {
    assignmentId: row.assignmentId,
    pickupDate: row.pickupDate,
    time: row.time,
    pickup: row.pickup,
    dropoff: row.dropoff,
    firstName: row.firstName,
    plate: row.plate,
    vehicleLabel: row.vehicleLabel,
    badge: row.badge,
    accessibleName: row.accessibleName,
    bookingStatus: row.bookingStatus,
    isTest: isDemo ? false : row.isTest === true,
  }
}

export function toRideDayGroupDto(group: DayGroup, options: DtoOptions): RideDayGroup {
  return {
    dateIso: group.dateIso,
    label: group.label,
    rows: group.rows.map((row) => toRideRowDto(row, options)),
  }
}

const toCashDto = (cash: DriverTripCash | null | undefined): TripCash | null =>
  cash ? { amountLabel: cash.amountLabel, state: cash.state } : null

const toPlaceDto = (address: string, point: { lat: number; lng: number } | null): TripPlace => ({
  address,
  lat: point ? point.lat : null,
  lng: point ? point.lng : null,
})

type Passenger = ActiveTrip['passengers'][number]

/** The phones key is copied only when it exists: before pickup - 60 min the loader leaves it out (D-05). */
function toPassengerDto(passenger: Passenger): Passenger {
  const out: Passenger = { name: passenger.name }
  if (passenger.phones) out.phones = passenger.phones.slice()
  return out
}

export interface ActiveTripOptions extends DtoOptions {
  /** What the name sign says now; null when there is none. */
  nameSign: string | null
  /** The token of the read-only sign page; goes out only inside signPath, and only with a sign to show. */
  signToken: string | null
}

/**
 * The trip from the props of the web screen (lib/driver-trip-view.ts), which already hold only what a driver may see.
 *
 * Two things differ from the web. The app gets the sign's text, and the path of the read-only
 * sign page to send to a tablet (owner, 2026-12-31). No field names the
 * order's source: what the screen decides by it, no waiting text at the stops, is decided here. The source is not a
 * secret, though: tripChange and positionSharing are set on partner trips only (and positionSharing on a demo ride), so
 * whoever reads the answer can tell such a trip.
 */
export function toActiveTripDto(
  assignmentId: string,
  props: DriverTripProps,
  { isDemo, nameSign, signToken }: ActiveTripOptions,
): ActiveTrip {
  const { view, trip, noShow } = props
  // Null when the passengers and notes could not be loaded.
  const content = trip.reservation.ok ? trip.reservation : null
  const hideWaiting = trip.isPartner === true

  return {
    assignmentId,
    reference: trip.bookingReference,
    isTest: isDemo ? false : trip.isTest === true,
    status: view.status,
    nextStep: view.nextStep,
    lockReason: view.lockReason,
    unlocksAt: view.unlocksAt,
    pickupDate: trip.pickupDate,
    pickupTime: formatPickupTime(trip.pickupTime),
    pickup: toPlaceDto(trip.originAddress, trip.origin),
    dropoff: toPlaceDto(trip.destinationAddress, trip.destination),
    passengerLabel: trip.passengerName,
    passengerCount: content ? content.passengerCount : 0,
    passengers: content ? content.passengers.map(toPassengerDto) : [],
    hasPhones: content ? content.hasPhones : false,
    phonesUnlockAt: content ? content.phonesUnlockAt : null,
    contentFailed: content === null,
    nameSign,
    signPath: nameSign && signToken ? `/driver/sign/${signToken}` : null,
    notes: content
      ? content.notes.map((note) => ({ scope: note.scope, stopPosition: note.stopPosition, body: note.body }))
      : [],
    airport: { pickup: content?.airport.pickup ?? null, dropoff: content?.airport.dropoff ?? null },
    bookedMinutes: content ? content.bookedMinutes : null,
    vehicleLabel: trip.vehicleLabel,
    vehicle: trip.vehicle
      ? { make: trip.vehicle.make, model: trip.vehicle.model, colour: trip.vehicle.colour, plate: trip.vehicle.plate }
      : null,
    driverName: trip.driverName,
    flight: trip.flight,
    distanceKm: trip.distanceKm,
    landing: trip.landing
      ? { date: trip.landing.date, time: trip.landing.time, offsetMin: trip.landing.offsetMin }
      : null,
    freeWaitUntil: trip.freeWaitUntil,
    stops: trip.stops.map((stop) => ({
      position: stop.position,
      address: stop.address,
      waitMinutes: hideWaiting ? null : stop.waitMinutes,
      lat: stop.lat,
      lng: stop.lng,
      airport: stop.airport ?? null,
    })),
    hourly: trip.hourly ? { duration: trip.hourly.duration } : null,
    tour: trip.tour
      ? { title: trip.tour.title, hoursText: trip.tour.hoursText, description: trip.tour.description ?? null }
      : null,
    note: props.initialNote,
    stopMarks: (props.initialStopMarks ?? []).map((mark) => ({
      position: mark.position,
      arrivedAt: mark.arrivedAt,
      leftAt: mark.leftAt,
      hasArrivalPosition: mark.hasArrivalPosition,
      hasLeavePosition: mark.hasLeavePosition,
    })),
    tripChange: props.partnerChange
      ? { labels: props.partnerChange.labels.slice(), at: props.partnerChange.at }
      : null,
    // O-6: a demo ride asks for the position whatever the switch says; the position route throws it away.
    positionSharing: isDemo ? true : props.positionSharing === true,
    noShow: { availableAt: noShow.availableAt, requestedAt: noShow.requestedAt },
    cash: toCashDto(props.cash),
    driverFee: isDemo ? null : (props.driverFee ?? null),
  }
}

/** A finished ride from the cabinet's summary; the Back target of the web page is left behind. */
export function toClosedRideDto(
  state: 'completed' | 'cancelled' | 'no_show',
  summary: RideSummary,
  cash: DriverTripCash | null,
  { isDemo }: DtoOptions,
): ClosedRide {
  return {
    state,
    reference: summary.bookingReference,
    dateLabel: summary.dateLabel,
    pickupTime: summary.pickupTime,
    pickup: summary.pickup,
    dropoff: summary.dropoff,
    vehicleLabel: summary.vehicleLabel,
    feeLabel: isDemo ? null : summary.feeLabel,
    isTest: isDemo ? false : summary.isTest === true,
    cash: toCashDto(cash),
  }
}

export function toMeDto(profile: DriverProfile, stats: DriverStats): MeResponse {
  return {
    name: profile.name,
    phone: profile.phone,
    email: profile.email,
    vehicle: profile.vehicleInfo,
    plate: profile.plate,
    ridesCompleted: stats.ridesCompleted,
    offersAcceptedPercent: stats.offersAcceptedPercent,
  }
}
