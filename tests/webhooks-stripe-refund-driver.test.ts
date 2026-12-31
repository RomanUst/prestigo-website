// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb, type Row } from './helpers/fake-driver-cabinet-db'

// A refund that cancels a trip (charge.refunded) tells the driver who accepted it: the alert on the phone and the email.
// Only the rows the refund really changed count, so a redelivered event tells nobody.

const h = vi.hoisted(() => ({
  event: null as unknown,
  client: null as unknown,
  after: [] as Array<() => unknown>,
  afterThrows: false,
  push: vi.fn(),
  mail: vi.fn(),
}))
vi.mock('next/server', async () => ({
  ...(await vi.importActual<typeof import('next/server')>('next/server')),
  after: (fn: () => unknown) => {
    if (h.afterThrows) throw new Error('no request scope')
    h.after.push(fn)
  },
}))
vi.mock('stripe', () => ({
  default: function MockStripe() {
    return { webhooks: { constructEvent: () => h.event }, refunds: { list: vi.fn() } }
  },
}))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.client }))
vi.mock('@/lib/stripe-webhook/dispatch', () => ({ dispatchPaymentEvent: async () => ({ handled: false }) }))
vi.mock('@/lib/driver-cabinet/push', () => ({ sendDriverPush: h.push }))
vi.mock('resend', () => ({
  Resend: vi.fn().mockImplementation(function () {
    return { emails: { send: h.mail } }
  }),
}))

import { POST } from '@/app/api/webhooks/stripe/route'

const NOW = Date.parse('2027-01-15T10:00:00Z')
const PI = 'pi_1'
const OUT = { booking: 'b-out', ride: 'ride-out', driver: 'driver-ana', mail: 'ana@example.com' }
const RET = { booking: 'b-ret', ride: 'ride-ret', driver: 'driver-boris', mail: 'boris@example.com' }

let db: FakeDriverCabinetDb

const booking = (trip: typeof OUT, leg: string, over: Row): Row => ({
  id: trip.booking, leg, status: 'assigned', payment_intent_id: PI, payment_mode: 'pay_now', driver_id: trip.driver,
  booking_reference: `PRG-${leg}`, pickup_date: '2027-01-16', pickup_time: '09:30', pickup_utc: '2027-01-16T08:30:00.000Z',
  outbound_amount_czk: 3000, return_amount_czk: 2000, is_test: false, ...over,
})
const assignment = (trip: typeof OUT): Row => ({
  id: trip.ride, booking_id: trip.booking, driver_id: trip.driver, status: 'accepted', trip_token: `tok-${trip.ride}`,
})

function seed(legs: { out?: Row; ret?: Row | null } = {}) {
  db = createFakeDriverCabinetDb({
    drivers: [OUT, RET].map((t) => ({ id: t.driver, name: 'Driver', email: t.mail, is_test: false })),
    bookings: [
      booking(OUT, 'outbound', legs.out ?? {}),
      ...(legs.ret === null ? [] : [booking(RET, 'return', legs.ret ?? {})]),
    ],
    driver_assignments: [assignment(OUT), assignment(RET)],
  })
  h.client = db.client
}

/** Amounts in CZK. The whole charge is 5000. */
function refund(id: string, amount: number, leg?: string) {
  h.event = {
    id,
    type: 'charge.refunded',
    data: {
      object: {
        id: 'ch_1', payment_intent: PI, refunded: true, amount: 500_000, amount_refunded: amount * 100,
        refunds: { data: [{ id: 're_1', status: 'succeeded', amount: amount * 100, metadata: leg ? { leg } : {} }] },
      },
    },
  }
}

async function deliver() {
  const res = await POST(new Request('http://localhost/api/webhooks/stripe', {
    method: 'POST', headers: { 'stripe-signature': 'sig' }, body: 'raw',
  }))
  return { status: res.status, body: await res.json() }
}
async function drain() {
  for (const fn of h.after.splice(0)) await fn()
}
const alerted = () => h.push.mock.calls.map((c) => [c[1], c[2].alert.eventKey]).sort()
const mailed = () => h.mail.mock.calls.map((c) => c[0].to[0]).sort()
const statuses = () => db.tables.bookings.map((b) => b.status)

const TOLD_OUT = [OUT.driver, `cancel:${OUT.ride}`]
const TOLD_RET = [RET.driver, `cancel:${RET.ride}`]

beforeEach(() => {
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'test')
  vi.stubEnv('RESEND_API_KEY', 'test')
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  h.push.mockReset().mockResolvedValue({ sent: 1, pruned: 0 })
  h.mail.mockReset().mockResolvedValue({ error: null })
  h.after = []
  h.afterThrows = false
  for (const level of ['error', 'warn', 'log'] as const) vi.spyOn(console, level).mockImplementation(() => {})
  seed()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('who hears about a refund that cancels the trip', () => {
  it('one way: the accepted driver gets one alert and one email, after the answer', async () => {
    seed({ ret: null })
    refund('evt_1', 5000)
    expect(await deliver()).toEqual({ status: 200, body: { received: true } })
    expect(statuses()).toEqual(['cancelled'])
    expect(h.push).not.toHaveBeenCalled()
    expect(h.mail).not.toHaveBeenCalled()

    await drain()
    expect(alerted()).toEqual([TOLD_OUT])
    expect(mailed()).toEqual([OUT.mail])
    const mail = h.mail.mock.calls[0][0]
    expect(mail.subject).toBe('Trip cancelled — PRG-outbound')
    expect(mail.html).toContain('Prestigo cancelled this trip. You do not need to go.')
    expect(mail.html).toContain('at 09:30 (Prague)')
    expect(mail.html).toContain('/driver/trip/tok-ride-out')
    expect(mail.html).not.toMatch(/refund|€|CZK/i)
  })

  it.each([
    ['full refund with no leg', 5000, undefined, {}],
    ["leg 'both'", 4000, 'both', {}],
    ['an amount that fits no leg', 1234, undefined, {}],
    ['no leg amounts to compare with', 1234, undefined, { outbound_amount_czk: null, return_amount_czk: null }],
  ])('round trip, %s: both drivers', async (_name, amount, leg, row) => {
    seed({ out: row, ret: row })
    refund('evt_1', amount, leg)
    expect((await deliver()).status).toBe(200)
    await drain()
    expect(statuses()).toEqual(['cancelled', 'cancelled'])
    expect(alerted()).toEqual([TOLD_OUT, TOLD_RET])
    expect(mailed()).toEqual([OUT.mail, RET.mail])
  })

  it.each([
    ['the leg named by the refund', 2000, 'return', ['assigned', 'cancelled'], TOLD_RET, RET.mail],
    ['the leg found by the amount', 3000, undefined, ['cancelled', 'assigned'], TOLD_OUT, OUT.mail],
  ])('round trip, %s: only the driver of that leg', async (_name, amount, leg, after, told, mail) => {
    refund('evt_1', amount, leg)
    await deliver()
    await drain()
    expect(statuses()).toEqual(after)
    expect(alerted()).toEqual([told])
    expect(mailed()).toEqual([mail])
  })
})

describe('who hears nothing', () => {
  async function tellsNobody() {
    expect((await deliver()).status).toBe(200)
    await drain()
    expect(h.push).not.toHaveBeenCalled()
    expect(h.mail).not.toHaveBeenCalled()
  }

  it('a redelivered event, with the processed mark and without it', async () => {
    refund('evt_1', 5000)
    await deliver()
    await drain()
    h.push.mockClear()
    h.mail.mockClear()

    expect((await deliver()).body).toEqual({ received: true, duplicate: true })
    db.tables.stripe_processed_events = []
    await tellsNobody()
  })

  it('a trip that was already cancelled the normal way', async () => {
    seed({ out: { status: 'cancelled' }, ret: null })
    refund('evt_1', 5000)
    await tellsNobody()
  })

  it.each(['completed', 'no_show'])('a finished trip (%s): the status stays, only the other leg is told', async (status) => {
    seed({ out: { status } })
    refund('evt_1', 5000)
    await deliver()
    await drain()
    expect(statuses()).toEqual([status, 'cancelled'])
    expect(alerted()).toEqual([TOLD_RET])
    expect(mailed()).toEqual([RET.mail])
  })

  it('a trip of last week that nobody marked as completed: cancelled as before, but no message', async () => {
    seed({ out: { pickup_date: '2027-01-08', pickup_utc: '2027-01-08T08:30:00.000Z' }, ret: null })
    refund('evt_1', 5000)
    await tellsNobody()
    expect(statuses()).toEqual(['cancelled'])
  })

  it('a card-flow booking: a refund does not cancel it', async () => {
    seed({ out: { payment_mode: 'card_hold' }, ret: null })
    refund('evt_1', 5000)
    await tellsNobody()
    expect(statuses()).toEqual(['assigned'])
  })

  it('a driver who has not accepted, and a trip with no driver', async () => {
    db.tables.driver_assignments[0].status = 'pending'
    db.tables.driver_assignments.splice(1)
    refund('evt_1', 5000)
    await tellsNobody()
  })

  it('a real driver about a test booking', async () => {
    seed({ out: { is_test: true }, ret: null })
    refund('evt_1', 5000)
    await tellsNobody()
  })

  it('nobody when the update failed', async () => {
    db.failWritesOn.add('bookings')
    refund('evt_1', 5000)
    await tellsNobody()
  })
})

describe('a failed notice changes nothing', () => {
  it('a failed alert does not stop the email, and the other way round', async () => {
    seed({ ret: null })
    refund('evt_1', 5000)
    h.push.mockRejectedValue(new Error('push down'))
    await deliver()
    await expect(drain()).resolves.toBeUndefined()
    expect(mailed()).toEqual([OUT.mail])

    seed({ ret: null })
    h.push.mockReset().mockResolvedValue({ sent: 1, pruned: 0 })
    h.mail.mockRejectedValue(new Error('mail down'))
    await deliver()
    await expect(drain()).resolves.toBeUndefined()
    expect(alerted()).toEqual([TOLD_OUT])
  })

  it('the answer stays the same when the notice can not be scheduled', async () => {
    h.afterThrows = true
    refund('evt_1', 5000)
    expect(await deliver()).toEqual({ status: 200, body: { received: true } })
    expect(statuses()).toEqual(['cancelled', 'cancelled'])
    expect(db.tables.stripe_processed_events).toHaveLength(1)
  })
})
