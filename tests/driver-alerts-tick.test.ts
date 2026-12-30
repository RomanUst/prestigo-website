// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb, type Row } from './helpers/fake-driver-cabinet-db'

// Phase 106 plan 106-04 (PUSH-02, PUSH-04, PUSH-05): the job of every 5 minutes. The sender and the database code are real;
// Expo, the mail and the signature are stand-ins.

const h = vi.hoisted(() => ({ client: null as unknown, fetch: vi.fn(), mail: vi.fn(), verify: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.client }))
vi.mock('@/lib/email', () => ({ sendAlertNotSeenEmail: h.mail }))
vi.mock('@upstash/qstash', () => ({ Receiver: vi.fn().mockImplementation(function () { return { verify: h.verify } }) }))

import { runDriverAlertsTick } from '@/lib/driver-alerts/tick'
import { tokenHash } from '@/lib/driver-alerts/expo'
import { POST } from '@/app/api/cron/driver-alerts/route'

const ANA = 'd0000000-0000-4000-8000-000000000001'
const BORIS = 'd0000000-0000-4000-8000-000000000002'
const BOOKING = 'b0000000-0000-4000-8000-000000000001'
const RIDE = 'a0000000-0000-4000-8000-000000000001'
const TOKEN = 'ExponentPushToken[ana]'
const MIN = 60_000
const HOUR = 60 * MIN
// Pickup on 16 January 2027 at 09:30 in Prague (UTC+1).
const PICKUP = Date.parse('2027-01-16T08:30:00Z')
const EVENING = Date.parse('2027-01-15T17:00:00Z')
const iso = (ms: number) => new Date(ms).toISOString()

let db: FakeDriverCabinetDb
let receipts: Record<string, unknown>
let logged: string[]

function seed(over: { booking?: Row; assignment?: Row; flags?: Row; driver?: Row } = {}) {
  db = createFakeDriverCabinetDb({
    drivers: [ANA, BORIS].map((id) => ({ id, name: id === ANA ? 'Ana' : 'Boris', cabinet_enabled: true, is_test: false, ...over.driver })),
    driver_sessions: [{ id: 's-1', driver_id: ANA, client: 'app', expires_at: '2027-06-01T00:00:00.000Z' }],
    driver_devices: [{ id: 'dev-1', driver_id: ANA, session_id: 's-1', platform: 'ios', push_token: TOKEN }],
    bookings: [
      {
        id: BOOKING, status: 'assigned', driver_id: ANA, booking_reference: 'PRG-1', pickup_date: '2027-01-16', pickup_time: '09:30:00',
        pickup_utc: iso(PICKUP), origin_address: 'Airport', destination_address: 'Hotel Aria', is_demo: false, is_test: false,
        client_first_name: 'Jane', ...over.booking,
      },
    ],
    driver_assignments: [
      {
        id: RIDE, booking_id: BOOKING, driver_id: ANA, status: 'accepted', released_at: null, created_at: '2027-01-10T08:00:00.000Z',
        token_used_at: '2027-01-10T09:00:00.000Z', trip_progress_updated_at: null, ...over.assignment,
      },
    ],
    pricing_globals: [{ id: 1, notification_flags: over.flags ?? null }],
  })
  h.client = db.client
}
const run = (at: number) => {
  vi.setSystemTime(at)
  return runDriverAlertsTick(at)
}
const sentBodies = () =>
  h.fetch.mock.calls.filter(([url]) => String(url).endsWith('/send')).map(([, init]) => JSON.parse(init.body)[0])
const alert = (over: Row = {}): Row => ({
  id: 'al-1', driver_id: ANA, booking_id: BOOKING, assignment_id: RIDE, kind: 'offer', event_key: `offer:${RIDE}`, channel: 'app',
  created_at: iso(EVENING - 31 * MIN), claimed_at: iso(EVENING - 31 * MIN), sent_at: iso(EVENING - 31 * MIN), accepted_at: null,
  failed_at: null, fail_code: null, seen_at: null, seen_via: null, warn_due_at: iso(EVENING - MIN), warned_at: null, ...over,
})
const row = () => db.tables.driver_alerts[0]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: EVENING })
  vi.stubGlobal('fetch', h.fetch)
  vi.stubEnv('VAPID_PUBLIC_KEY', '')
  receipts = {}
  h.fetch.mockReset().mockImplementation(async (url: string) =>
    new Response(JSON.stringify({ data: String(url).endsWith('/send') ? [{ status: 'ok', id: 't-1' }] : receipts }), { status: 200 }),
  )
  h.mail.mockReset().mockResolvedValue(true)
  h.verify.mockReset().mockResolvedValue(true)
  logged = []
  vi.spyOn(console, 'error').mockImplementation((...a) => void logged.push(a.map(String).join(' ')))
  vi.spyOn(console, 'log').mockImplementation(() => {})
  seed()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('reminders', () => {
  it('sends the evening one once, from 18:00 in Prague, without the passenger', async () => {
    expect((await run(EVENING - MIN)).reminders).toBe(0)
    expect(await run(EVENING)).toEqual({ ok: true, reminders: 1, accepted: 0, failed: 0, warned: 0, errors: [] })
    expect((await run(EVENING + 5 * MIN)).reminders).toBe(0)
    expect(sentBodies()).toHaveLength(1)
    expect(sentBodies()[0]).toMatchObject({
      title: 'Trip tomorrow', body: 'Tomorrow 09:30. Airport to Hotel Aria.', channelId: 'reminders-v1',
    })
    expect(JSON.stringify(sentBodies())).not.toContain('Jane')
  })

  it('catches up until 21:00 and not later', async () => {
    expect((await run(EVENING + 3 * HOUR)).reminders).toBe(0)
    expect((await run(EVENING + 3 * HOUR - MIN)).reminders).toBe(1)
  })

  it('sends the 2 hour one between 2 hours and 1 hour before the pickup, once', async () => {
    expect((await run(PICKUP - 2 * HOUR - MIN)).reminders).toBe(0)
    expect((await run(PICKUP - 2 * HOUR)).reminders).toBe(1)
    expect((await run(PICKUP - 90 * MIN)).reminders).toBe(0)
    expect(sentBodies()[0]).toMatchObject({ title: 'Trip soon', body: 'Pickup at 09:30. Airport to Hotel Aria.' })
    seed()
    expect((await run(PICKUP - HOUR)).reminders).toBe(0)
  })

  it('reminds again when the pickup was moved', async () => {
    await run(PICKUP - 2 * HOUR)
    Object.assign(db.tables.bookings[0], { pickup_utc: iso(PICKUP + HOUR), pickup_time: '10:30:00' })
    expect((await run(PICKUP - HOUR)).reminders).toBe(1)
  })

  it('does not remind a driver who has just accepted', async () => {
    seed({ assignment: { token_used_at: iso(EVENING + MIN) } })
    expect((await run(EVENING + 5 * MIN)).reminders).toBe(0)
    seed({ assignment: { token_used_at: iso(PICKUP - 2 * HOUR) } })
    expect((await run(PICKUP - 100 * MIN)).reminders).toBe(0)
  })

  it.each<[string, Parameters<typeof seed>[0]]>([
    ['the office switch is off', { flags: { reminder_24h: false } }],
    ['the offer is not accepted', { assignment: { status: 'pending' } }],
    ['the driver was released', { assignment: { released_at: iso(EVENING - HOUR) } }],
    ['the trip has started', { booking: { status: 'en_route' } }],
    ['the trip was cancelled', { booking: { status: 'cancelled' } }],
    ['it is a demo trip', { booking: { is_demo: true, is_test: true }, driver: { is_test: true } }],
    ['it is a test trip of a real driver', { booking: { is_test: true } }],
    ['the driver is disabled', { driver: { cabinet_enabled: false } }],
  ])('sends nothing when %s', async (_name, over) => {
    seed(over)
    expect((await run(EVENING)).reminders).toBe(0)
    expect(sentBodies()).toHaveLength(0)
  })

  it('keeps the two switches apart', async () => {
    seed({ flags: { reminder_24h: false } })
    expect((await run(PICKUP - 2 * HOUR)).reminders).toBe(1)
  })
})

describe('receipts', () => {
  const delivery = (over: Row = {}): Row => ({
    id: 'del-1', alert_id: 'al-1', device_id: 'dev-1', token_hash: tokenHash(TOKEN), ticket_id: 't-1', state: 'sent',
    error_code: null, created_at: iso(EVENING - 16 * MIN), checked_at: null, ...over,
  })
  beforeEach(() => {
    seed({ assignment: { status: 'pending' } })
    db.tables.driver_alerts.push(alert({ warn_due_at: null }))
  })
  const gone = { 't-1': { status: 'error', message: TOKEN, details: { error: 'DeviceNotRegistered' } } }

  it('records that Apple or Google took the alert', async () => {
    db.tables.driver_alert_deliveries.push(delivery())
    receipts = { 't-1': { status: 'ok' } }
    expect((await run(EVENING)).accepted).toBe(1)
    expect(row().accepted_at).toBe(iso(EVENING))
    expect(db.tables.driver_alert_deliveries[0].state).toBe('accepted')
  })

  it('waits 15 minutes, keeps asking while there is no receipt, and gives up after a day', async () => {
    db.tables.driver_alert_deliveries.push(delivery({ created_at: iso(EVENING - 14 * MIN) }))
    await run(EVENING)
    expect(h.fetch).not.toHaveBeenCalled()
    await run(EVENING + 2 * MIN)
    expect(h.fetch).toHaveBeenCalledTimes(1)
    expect(db.tables.driver_alert_deliveries[0].state).toBe('sent')
    await run(EVENING + 24 * HOUR)
    expect(db.tables.driver_alert_deliveries[0].state).toBe('unknown')
  })

  it('forgets a phone without the app and logs no token', async () => {
    db.tables.driver_alert_deliveries.push(delivery())
    receipts = gone
    expect((await run(EVENING)).failed).toBe(1)
    expect(db.tables.driver_devices[0].push_token).toBeNull()
    expect(row()).toMatchObject({ failed_at: iso(EVENING), fail_code: 'DeviceNotRegistered' })
    expect(logged.join('\n')).not.toContain('Exponent')
  })

  it('keeps a token the phone got meanwhile, and an alert another phone took', async () => {
    db.tables.driver_devices[0].push_token = 'ExponentPushToken[new]'
    db.tables.driver_alert_deliveries.push(delivery(), delivery({ id: 'del-2', ticket_id: 't-2', state: 'accepted' }))
    receipts = gone
    await run(EVENING)
    expect(db.tables.driver_devices[0].push_token).toBe('ExponentPushToken[new]')
    expect(row().failed_at).toBeNull()
  })

  it('names the step when Expo does not answer, and still warns', async () => {
    db.tables.driver_alert_deliveries.push(delivery())
    row().warn_due_at = iso(EVENING - MIN)
    h.fetch.mockRejectedValue(new Error('down'))
    expect(await run(EVENING)).toMatchObject({ errors: ['receipts'], warned: 1 })
  })
})

describe('warnings', () => {
  beforeEach(() => {
    seed({ assignment: { status: 'pending', token_used_at: null } })
    db.tables.driver_alerts.push(alert())
  })

  it('mails the office once about an offer nobody has seen', async () => {
    expect((await run(EVENING)).warned).toBe(1)
    expect((await run(EVENING + 5 * MIN)).warned).toBe(0)
    expect(h.mail.mock.calls).toEqual([
      [{
        kind: 'offer', driverName: 'Ana', bookingReference: 'PRG-1', pickupDate: '2027-01-16', pickupTime: '09:30',
        minutesAgo: 31, state: 'sent', channel: 'app', isTest: false,
      }],
    ])
    expect(row().warned_at).toBe(iso(EVENING))
  })

  it('tries again when the mail failed', async () => {
    h.mail.mockResolvedValueOnce(false)
    expect(await run(EVENING)).toMatchObject({ warned: 0, errors: ['warnings'] })
    expect(row().warned_at).toBeNull()
    expect((await run(EVENING + 5 * MIN)).warned).toBe(1)
  })

  it('tries again after a run that died before its mail, and not while one is at work', async () => {
    h.mail.mockRejectedValueOnce(new Error('killed'))
    expect((await run(EVENING)).errors).toEqual(['warnings'])
    expect(row().warned_at).toBeNull()
    expect((await run(EVENING + MIN)).warned).toBe(0)
    expect((await run(EVENING + 5 * MIN)).warned).toBe(1)
  })

  it('says that a refused alert was not sent', async () => {
    Object.assign(row(), { failed_at: iso(EVENING - 10 * MIN) })
    await run(EVENING)
    expect(h.mail.mock.calls[0][0].state).toBe('not_sent')
  })

  it('does not call an offer the office took back seen', async () => {
    Object.assign(db.tables.driver_assignments[0], { status: 'declined', released_at: iso(EVENING - 10 * MIN) })
    expect((await run(EVENING)).warned).toBe(0)
    expect(row()).toMatchObject({ seen_at: null, warn_due_at: null })
  })

  it('counts an answered offer as seen', async () => {
    Object.assign(db.tables.driver_assignments[0], { status: 'declined', token_used_at: iso(EVENING - 10 * MIN) })
    expect((await run(EVENING)).warned).toBe(0)
    expect(row()).toMatchObject({ seen_via: 'answered', seen_at: iso(EVENING - 10 * MIN) })
  })

  it('counts a step made after a change as seen, and not one made before it', async () => {
    Object.assign(row(), { kind: 'trip_changed' })
    Object.assign(db.tables.driver_assignments[0], { status: 'accepted', trip_progress_updated_at: iso(EVENING - 40 * MIN) })
    expect((await run(EVENING)).warned).toBe(1)
    Object.assign(row(), { warned_at: null, warn_due_at: iso(EVENING) })
    db.tables.driver_assignments[0].trip_progress_updated_at = iso(EVENING - 20 * MIN)
    expect((await run(EVENING + MIN)).warned).toBe(0)
    expect(row().seen_via).toBe('seen')
  })

  it.each<[string, Row, Row]>([
    ['cancelled', { status: 'cancelled' }, {}],
    ['over an hour ago', { pickup_utc: iso(EVENING - 61 * MIN) }, {}],
    ['taken from the driver', { driver_id: BORIS }, { released_at: iso(EVENING - MIN) }],
  ])('does not warn about a trip that is %s', async (_name, booking, assignment) => {
    Object.assign(db.tables.bookings[0], booking)
    Object.assign(db.tables.driver_assignments[0], assignment)
    if (booking.driver_id) {
      db.tables.driver_assignments.push({ ...db.tables.driver_assignments[0], id: 'a-2', driver_id: BORIS, released_at: null })
    }
    expect((await run(EVENING)).warned).toBe(0)
    expect(row()).toMatchObject({ warn_due_at: null, warned_at: null })
  })

  it('still warns when the pickup was a moment ago', async () => {
    db.tables.bookings[0].pickup_utc = iso(EVENING - 20 * MIN)
    expect((await run(EVENING)).warned).toBe(1)
  })

  it('leaves seen, early and day-old alerts alone', async () => {
    Object.assign(row(), { seen_at: iso(EVENING - 5 * MIN), seen_via: 'opened' })
    db.tables.driver_alerts.push(
      alert({ id: 'al-2', event_key: 'x2', warn_due_at: iso(EVENING + MIN) }),
      alert({ id: 'al-3', event_key: 'x3', created_at: iso(EVENING - 25 * HOUR) }),
    )
    expect((await run(EVENING)).warned).toBe(0)
    expect(h.mail).not.toHaveBeenCalled()
  })
})

describe('the route', () => {
  const post = (body = '') => POST(new Request('https://rideprestigo.com/api/cron/driver-alerts', { method: 'POST', body, headers: { 'Upstash-Signature': 'sig' } }))
  it('runs only with a good signature over the raw body', async () => {
    h.verify.mockResolvedValue(false)
    expect((await post()).status).toBe(401)
    h.verify.mockRejectedValue(new Error('bad'))
    expect((await post()).status).toBe(401)
    expect(h.fetch).not.toHaveBeenCalled()
    h.verify.mockResolvedValue(true)
    const res = await post('{"a":1}')
    expect(res.status).toBe(200)
    expect(h.verify).toHaveBeenLastCalledWith({ signature: 'sig', body: '{"a":1}' })
    expect(await res.json()).toMatchObject({ ok: true, reminders: 1 })
  })
  it('refuses a large body', async () => {
    expect((await POST(new Request('https://rideprestigo.com/x', { method: 'POST', body: 'x'.repeat(2000), headers: { 'content-length': '2000' } }))).status).toBe(413)
  })
})
