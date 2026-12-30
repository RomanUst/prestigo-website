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
