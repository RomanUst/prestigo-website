// Phase 104 plan 104-03 (API-03; O-5): from the views of lib/ to the answers of the driver API.
//
// Every field is named. An answer is never built by copying an object whole, so a field added to a view or a row does
// not reach an installed app by itself.

import type { OfferView } from '@/lib/driver-cabinet/offers'
import type { DayGroup, RideRowView } from '@/lib/driver-cabinet/rides'
import type { DriverProfile, DriverStats } from '@/lib/driver-cabinet/profile'
import type { MeResponse, Offer, RideDayGroup, RideRow } from '@/shared/driver-api'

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
