// Phase 104 plan 104-03 (API-03; O-5): from the views of lib/ to the answers of the driver API.
//
// Every field is named. An answer is never built by copying an object whole, so a field added to a view or a row does
// not reach an installed app by itself.

import type { OfferView } from '@/lib/driver-cabinet/offers'
import type { Offer } from '@/shared/driver-api'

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
