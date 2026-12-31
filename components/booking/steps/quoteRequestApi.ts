import type { BookingStore } from '@/types/booking'
import { tripExtrasForBody } from './cardCheckoutApi'

type QuoteState = Pick<
  BookingStore,
  | 'tripType'
  | 'origin'
  | 'destination'
  | 'hours'
  | 'pickupDate'
  | 'pickupTime'
  | 'returnDate'
  | 'returnTime'
  | 'vehicleClass'
  | 'passengers'
  | 'luggage'
  | 'distanceKm'
  | 'extras'
  | 'passengerDetails'
  | 'stops'
  | 'landingDate'
  | 'landingTime'
  | 'pickupOffsetMin'
>

/**
 * Body of POST /api/submit-quote for a trip without an automatic price. The route's schema is strict, so a field is sent
 * only when the trip type has it; tests/quote-request-form.test.tsx runs this body through the real route.
 */
export function buildQuoteRequestBody(state: QuoteState, locale: string) {
  const { tripType, passengerDetails } = state
  const trip = tripExtrasForBody(state)
  const hasReturn = tripType === 'round_trip' || tripType === 'daily'
  return {
    tripType,
    origin: state.origin?.address,
    destination: tripType === 'hourly' ? undefined : state.destination?.address,
    pickupDate: trip.pickupDate ?? state.pickupDate,
    pickupTime: trip.pickupTime ?? state.pickupTime,
    returnDate: (hasReturn && state.returnDate) || undefined,
    returnTime: (tripType === 'round_trip' && state.returnTime) || undefined,
    hours: tripType === 'hourly' ? state.hours : undefined,
    vehicleClass: state.vehicleClass,
    passengers: state.passengers,
    luggage: state.luggage,
    distanceKm: state.distanceKm ?? undefined,
    extras: state.extras,
    stops: trip.stops,
    landingDate: trip.landingDate,
    landingTime: trip.landingTime,
    pickupOffsetMin: trip.pickupOffsetMin === undefined ? undefined : Number(trip.pickupOffsetMin),
    locale,
    passengerDetails: passengerDetails && {
      ...passengerDetails,
      specialRequests: passengerDetails.specialRequests?.slice(0, 1000),
    },
  }
}
