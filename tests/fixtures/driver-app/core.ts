// Example data and simple stand-ins for the phone, used by the tests of apps/driver/src/core.
import type { ActiveTrip, RideRow, TripResponse } from '@/shared/driver-api'

// The shape of ListedTextStore in apps/driver/src/core/ports.ts, written out: the site is built without apps/, and the
// build checks the types of this file (tests/driver-app-isolation.test.ts).
export interface FakeStore {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
  keys(): Promise<string[]>
  data: Map<string, string>
  /** While true every call fails. */
  broken: boolean
}

export function fakeStore(initial: Record<string, string> = {}): FakeStore {
  const data = new Map(Object.entries(initial))
  const store: FakeStore = {
    data,
    broken: false,
    async get(key) {
      check()
      return data.get(key) ?? null
    },
    async set(key, value) {
      check()
      data.set(key, value)
    },
    async remove(key) {
      check()
      data.delete(key)
    },
    async keys() {
      check()
      return [...data.keys()]
    },
  }
  function check() {
    if (store.broken) throw new Error('store is broken')
  }
  return store
}

/** A phone that was not asked for alerts yet, in the shape of AlertsPhone in apps/driver/src/core/alerts.ts. */
export function quietPhone() {
  return {
    permission: async (): Promise<'ask' | 'off' | 'on'> => 'ask',
    request: async () => undefined,
    token: async (): Promise<string> => {
      throw new Error('no token')
    },
  }
}

export const RIDE_ID = '11111111-1111-4111-8111-111111111111'
export const OTHER_RIDE_ID = '22222222-2222-4222-8222-222222222222'

export function row(change: Partial<RideRow> = {}): RideRow {
  return {
    assignmentId: RIDE_ID,
    pickupDate: '2027-01-10',
    time: '10:00',
    pickup: 'Example Street 1',
    dropoff: 'Example Airport',
    firstName: 'Testa',
    plate: null,
    vehicleLabel: 'Business Class',
    badge: null,
    accessibleName: 'Ride at 10:00',
    bookingStatus: 'assigned',
    isTest: true,
    ...change,
  }
}

export function activeTrip(change: Partial<ActiveTrip> = {}): ActiveTrip {
  return {
    assignmentId: RIDE_ID,
    reference: 'TEST-1',
    isTest: true,
    status: 'assigned',
    nextStep: 'en_route',
    lockReason: null,
    unlocksAt: null,
    pickupDate: '2027-01-10',
    pickupTime: '10:00',
    pickup: { address: 'Example Street 1', lat: 50.1, lng: 14.4 },
    dropoff: { address: 'Example Airport', lat: null, lng: null },
    passengerLabel: 'Testa Example',
    passengerCount: 1,
    passengers: [{ name: 'Testa Example' }],
    hasPhones: true,
    phonesUnlockAt: '2027-01-10T08:00:00.000Z',
    contentFailed: false,
    nameSign: 'Testa Example',
    signPath: '/driver/sign/33333333-3333-4333-8333-333333333333',
    notes: [],
    airport: { pickup: null, dropoff: null },
    bookedMinutes: null,
    vehicleLabel: 'Business Class',
    vehicle: { make: 'Mercedes-Benz', model: 'E-Class', colour: 'Black', plate: 'TEST 123' },
    driverName: 'Example Driver',
    flight: null,
    distanceKm: null,
    landing: null,
    freeWaitUntil: null,
    stops: [],
    hourly: null,
    tour: null,
    note: null,
    stopMarks: [],
    tripChange: null,
    positionSharing: false,
    noShow: { availableAt: null, requestedAt: null },
    cash: null,
    driverFee: null,
    ...change,
  }
}

export function tripAnswer(change: Partial<ActiveTrip> = {}): TripResponse {
  return { kind: 'active', trip: activeTrip(change) }
}
