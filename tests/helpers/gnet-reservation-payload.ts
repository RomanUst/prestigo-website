// Shared fixture for the Phase 96 reservation content tests (mapper, route, backfill).
// A fresh object per call, shaped like a parsed Farm In payload.

import type { GnetPayload } from '@/lib/gnet-farmin-schema'

/** Account block of the fixture: tests assert these never reach a note body (D-09). */
export const FIXTURE_ACCOUNT_NAME = 'ACME Travel Partners'
export const FIXTURE_ACCOUNT_NUMBER = 'ACC-778899'
export const FIXTURE_VEHICLE_TYPE = 'SUV-XL'

export function reservationPayload(): GnetPayload {
  return {
    griddID: 'PRESTIGO-PROVIDER-ID',
    transactionId: 'tx-content-001',
    preferredVehicleType: FIXTURE_VEHICLE_TYPE,
    runType: 'HOURLY',
    totalTripDuration: '150',
    passengerCount: '5',
    passengers: [
      {
        firstName: 'Anna',
        middleName: 'Maria',
        lastName: 'Novak',
        email: 'anna.novak@example.com',
        phoneNumber: '+420 111 111 111',
        phones: [
          { number: '+420 111 111 111', type: 'mobile' },
          { number: '+420 222 222 222', type: 'landline' },
        ],
        commentsForDriver: 'Needs a child seat',
      },
      {
        firstName: 'Boris',
        middleName: '',
        lastName: 'Petrov',
        email: 'boris.petrov@example.com',
        phoneNumber: '+420 333 333 333',
        phones: [
          { number: '+420 333 333 333', type: 'mobile' },
          { number: '+420 444 444 444', type: 'mobile' },
        ],
      },
      {
        firstName: 'Clara',
        lastName: 'Svoboda',
        email: 'clara.svoboda@example.com',
        phoneNumber: '+420 555 555 555',
        phones: [
          { number: '+420 555 555 555', type: 'mobile' },
          // the same number as passenger 1's second phone: it stays on both passengers
          { number: '+420 222 222 222', type: 'landline' },
        ],
      },
    ],
    namesignInstructions: 'Mr  Novak  /  ACME',
    specialInstructions: 'Trip note: two large suitcases',
    locations: {
      pickup: {
        locationType: 'AIRPORT',
        address: 'PRG',
        time: '2099-05-10T14:30:00',
        flightInfo: { airlineCode: 'LH', flightNumber: '1234' },
        specialInstructions: 'Meet at arrivals hall',
      },
      dropOff: {
        locationType: 'ADDRESS',
        address: 'Na Prikope 1, Prague',
        address1: 'Na Prikope 1',
        address2: 'Floor 3',
        city: 'Prague',
        state: 'Praha',
        zipCode: '11000',
        country: 'CZ',
        lat: '50.0875',
        lon: '14.4213',
        specialInstructions: 'Use the side door',
      },
      stops: [
        {
          locationType: 'ADDRESS',
          stopNumber: '1',
          address: 'Vaclavske namesti 10, Prague',
          address1: 'Vaclavske namesti 10',
          city: 'Prague',
          zipCode: '11000',
          country: 'CZ',
          lat: '50.0810',
          lon: '14.4280',
          specialInstructions: 'Wait five minutes',
        },
        {
          locationType: 'ADDRESS',
          stopNumber: '2',
          landmark: 'Charles Bridge',
          city: 'Prague',
          country: 'CZ',
          lat: '50.0865',
          lon: '14.4114',
          specialInstructions: 'Photo stop',
        },
      ],
    },
    notes: [
      { context: 'DRIVER', message: 'Call on arrival' },
      { context: 'driver ', message: 'Bring a sign' },
      { context: 'AFFILIATE', message: 'Billing code 123' },
      { context: 'DISPATCH', message: 'Office only remark' },
      { message: 'Message without a context' },
    ],
    account: { accountName: FIXTURE_ACCOUNT_NAME, accountNumber: FIXTURE_ACCOUNT_NUMBER },
  } as unknown as GnetPayload
}

/** A fixture with a caller edit applied, e.g. payloadWith((p) => { p.passengers = [] }). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>

export function payloadWith(edit: (payload: Loose) => void): GnetPayload {
  const payload = reservationPayload() as unknown as Loose
  edit(payload)
  return payload as unknown as GnetPayload
}
