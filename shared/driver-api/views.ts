// Phase 104 (API-03): what the driver reads over the API.
// Rules for everything under shared/: imports are relative or from 'zod' only.
//
// Answers are tolerant (unknown keys are dropped): an installed app has to survive a new field.
import { z } from 'zod'

// One live offer. The fields are those of the web cabinet: first name, route, day, class and the driver's own fee.
export const offerSchema = z.object({
  assignmentId: z.string(),
  pickupDate: z.string(),
  dayLabel: z.string(),
  time: z.string(),
  pickup: z.string(),
  dropoff: z.string(),
  firstName: z.string(),
  vehicleLabel: z.string(),
  feeLabel: z.string().nullable(),
  isTest: z.boolean(),
})
export type Offer = z.infer<typeof offerSchema>

export const offersResponseSchema = z.object({
  offers: z.array(offerSchema),
})
export type OffersResponse = z.infer<typeof offersResponseSchema>

// One ride of the Upcoming or Past list. The badge and the booking status are plain strings: a status added later must
// not make an installed app refuse the whole list.
export const rideRowSchema = z.object({
  assignmentId: z.string(),
  pickupDate: z.string(),
  time: z.string(),
  pickup: z.string(),
  dropoff: z.string(),
  firstName: z.string(),
  plate: z.string().nullable(),
  vehicleLabel: z.string(),
  badge: z.string().nullable(),
  accessibleName: z.string(),
  bookingStatus: z.string(),
  isTest: z.boolean(),
})
export type RideRow = z.infer<typeof rideRowSchema>

export const rideDayGroupSchema = z.object({
  dateIso: z.string(),
  label: z.string(),
  rows: z.array(rideRowSchema),
})
export type RideDayGroup = z.infer<typeof rideDayGroupSchema>

export const ridesUpcomingResponseSchema = z.object({
  groups: z.array(rideDayGroupSchema),
})
export type RidesUpcomingResponse = z.infer<typeof ridesUpcomingResponseSchema>

// One Prague month of past rides. The fee total is the label the cabinet prints, never a number.
export const ridesPastResponseSchema = z.object({
  month: z.string(),
  monthLabel: z.string(),
  groups: z.array(rideDayGroupSchema),
  feeTotalLabel: z.string().nullable(),
  hasEarlier: z.boolean(),
  hasLater: z.boolean(),
})
export type RidesPastResponse = z.infer<typeof ridesPastResponseSchema>

// An address and, when it is known, the point of it: the numbers as stored, not rounded.
export const tripPlaceSchema = z.object({
  address: z.string(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
})
export type TripPlace = z.infer<typeof tripPlaceSchema>

// The cash a driver collects: a formatted label and a state ('due' or 'settled'). Never a number.
export const tripCashSchema = z.object({
  amountLabel: z.string(),
  state: z.string(),
})
export type TripCash = z.infer<typeof tripCashSchema>

// A trip that is being driven. Status, next step, lock reason and note scope are plain strings, so that a value added
// later does not make an installed app refuse the trip.
export const activeTripSchema = z.object({
  assignmentId: z.string(),
  reference: z.string(),
  isTest: z.boolean(),
  status: z.string(),
  nextStep: z.string().nullable(),
  lockReason: z.string().nullable(),
  unlocksAt: z.string().nullable(),
  // YYYY-MM-DD and HH:MM, the wall clock of the pickup
  pickupDate: z.string(),
  pickupTime: z.string(),
  pickup: tripPlaceSchema,
  dropoff: tripPlaceSchema,
  // Lead passenger and ' +N'
  passengerLabel: z.string(),
  passengerCount: z.number(),
  // The phones key of a passenger does not exist until one hour before pickup.
  passengers: z.array(z.object({ name: z.string().nullable(), phones: z.array(z.string()).optional() })),
  hasPhones: z.boolean(),
  phonesUnlockAt: z.string().nullable(),
  // True when the passengers and notes could not be loaded; the rest of the trip is still there.
  contentFailed: z.boolean(),
  // The text of the board to hold up, so that it can be shown without a connection
  nameSign: z.string().nullable(),
  // The page of the site that shows this sign and nothing else, to open on a tablet. A server from before Phase 105
  // does not send it.
  signPath: z.string().nullable().default(null),
  notes: z.array(z.object({ scope: z.string(), stopPosition: z.number().nullable(), body: z.string() })),
  airport: z.object({ pickup: z.string().nullable(), dropoff: z.string().nullable() }),
  bookedMinutes: z.number().nullable(),
  vehicleLabel: z.string(),
  vehicle: z
    .object({ make: z.string(), model: z.string(), colour: z.string().nullable(), plate: z.string() })
    .nullable(),
  driverName: z.string().nullable(),
  flight: z.string().nullable(),
  distanceKm: z.number().nullable(),
  landing: z.object({ date: z.string(), time: z.string(), offsetMin: z.number() }).nullable(),
  freeWaitUntil: z.string().nullable(),
  // waitMinutes is null when no waiting text is to be shown at the stop.
  stops: z.array(
    z.object({
      position: z.number(),
      address: z.string(),
      waitMinutes: z.number().nullable(),
      lat: z.number().nullable(),
      lng: z.number().nullable(),
      airport: z.string().nullable(),
    }),
  ),
  hourly: z.object({ duration: z.string().nullable() }).nullable(),
  tour: z
    .object({ title: z.string(), hoursText: z.string().nullable(), description: z.string().nullable() })
    .nullable(),
  // The driver's own note for the office
  note: z.string().nullable(),
  stopMarks: z.array(
    z.object({
      position: z.number(),
      arrivedAt: z.string(),
      leftAt: z.string().nullable(),
      hasArrivalPosition: z.boolean(),
      hasLeavePosition: z.boolean(),
    }),
  ),
  // A change of the trip that the driver has not confirmed yet: labels only, never values.
  tripChange: z.object({ labels: z.array(z.string()), at: z.string() }).nullable(),
  // Whether the app asks the phone for its position while the trip is being driven
  positionSharing: z.boolean(),
  noShow: z.object({ availableAt: z.string().nullable(), requestedAt: z.string().nullable() }),
  cash: tripCashSchema.nullable(),
  // The driver's own fee as a label
  driverFee: z.string().nullable(),
})
export type ActiveTrip = z.infer<typeof activeTripSchema>

// A finished trip: no passenger, phone or note. state is 'completed', 'cancelled' or 'no_show'.
export const closedRideSchema = z.object({
  state: z.string(),
  reference: z.string(),
  dateLabel: z.string(),
  pickupTime: z.string(),
  pickup: z.string(),
  dropoff: z.string(),
  vehicleLabel: z.string(),
  feeLabel: z.string().nullable(),
  isTest: z.boolean(),
  // Set for a completed ride with cash to collect or just collected, so that the app can still confirm it
  cash: tripCashSchema.nullable(),
})
export type ClosedRide = z.infer<typeof closedRideSchema>

// What one ride id opens. kind is 'active' (trip), 'closed' (closed) or 'offer'; it stays a plain string so that a
// kind added later still parses.
export const tripResponseSchema = z.object({
  kind: z.string(),
  trip: activeTripSchema.optional(),
  closed: closedRideSchema.optional(),
})
export type TripResponse = z.infer<typeof tripResponseSchema>

// The driver's own details and two counts of his own work.
export const meResponseSchema = z.object({
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string(),
  vehicle: z.string().nullable(),
  plate: z.string().nullable(),
  ridesCompleted: z.number(),
  offersAcceptedPercent: z.number().nullable(),
})
export type MeResponse = z.infer<typeof meResponseSchema>
