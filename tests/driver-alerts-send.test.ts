// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb } from './helpers/fake-driver-cabinet-db'

// Phase 106 (106-02): one sender for the app and the web (PUSH-01, PUSH-04, PUSH-06, PUSH-07).
// Expo and web-push are stand-ins: delivery to a phone is proven in 106-08.

const h = vi.hoisted(() => ({ setVapidDetails: vi.fn(), sendNotification: vi.fn(), fetch: vi.fn() }))
vi.mock('web-push', () => ({ default: { setVapidDetails: h.setVapidDetails, sendNotification: h.sendNotification } }))

import { sendDriverPush } from '@/lib/driver-cabinet/push'
import { fetchReceipts, tokenHash } from '@/lib/driver-alerts/expo'
import { alertKey, warnDueAt } from '@/lib/driver-alerts/store'
import { buildOfferPushPayload } from '@/lib/driver-cabinet/offer-notify'
import type { AlertKind } from '@/shared/driver-api'

const ANA = 'a0000001-0000-4000-8000-000000000001'
const BORIS = 'a0000002-0000-4000-8000-000000000002'
const BOOKING = 'b0000001-0000-4000-8000-000000000001'
const RIDE = 'c0000001-0000-4000-8000-000000000001'
const NOW = new Date('2027-01-15T10:00:00Z')
const MIN = 60_000
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString()

let db: FakeDriverCabinetDb
let errors: ReturnType<typeof vi.spyOn>

const tickets = (...list: unknown[]) => new Response(JSON.stringify({ data: list }), { status: 200 })
const okTicket = (id: string) => ({ status: 'ok', id })
const gone = { status: 'error', message: '"ExponentPushToken[ana]" is not registered', details: { error: 'DeviceNotRegistered' } }

function phone(driverId: string, name: string, session: Record<string, unknown> = {}) {
  const sessionId = `s-${name}`
  db.tables.driver_sessions.push({
    id: sessionId, driver_id: driverId, token_hash: `h-${name}`, client: 'app', expires_at: at(86_400_000), ...session,
  })
  db.tables.driver_devices.push({
    id: `d-${name}`, driver_id: driverId, session_id: sessionId, platform: 'ios', push_token: `ExponentPushToken[${name}]`,
  })
}
function browser(driverId: string, name: string, session: Record<string, unknown> = {}) {
  db.tables.driver_sessions.push({
    id: `w-${name}`, driver_id: driverId, token_hash: `wh-${name}`, client: 'web', expires_at: at(86_400_000), ...session,
  })
  db.tables.driver_push_subscriptions.push({
    id: `sub-${name}`, driver_id: driverId, endpoint: `https://push.example/${name}`, p256dh: 'p', auth: 'a',
  })
}
const payload = (kind: AlertKind = 'offer', eventKey = alertKey.offer(RIDE)) => ({
  title: 'New ride offer',
  body: 'Tomorrow 09:30.',
  url: '/driver/offers',
  tag: `offer-${RIDE}`,
  alert: { kind, bookingId: BOOKING, assignmentId: RIDE, eventKey },
})
const send = (p = payload(), driverId = ANA) => sendDriverPush(db.client as never, driverId, p)
const alerts = () => db.tables.driver_alerts
const messages = (call = 0) => JSON.parse(h.fetch.mock.calls[call][1].body)

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  vi.stubGlobal('fetch', h.fetch)
  vi.stubEnv('VAPID_PUBLIC_KEY', 'pub')
  vi.stubEnv('VAPID_PRIVATE_KEY', 'priv')
  vi.stubEnv('VAPID_SUBJECT', 'mailto:office@example.com')
  vi.stubEnv('EXPO_ACCESS_TOKEN', '')
  h.fetch.mockReset().mockImplementation(async () => tickets(okTicket('t1')))
  h.sendNotification.mockReset().mockResolvedValue({ statusCode: 201 })
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  db = createFakeDriverCabinetDb({
    drivers: [
      { id: ANA, name: 'Ana', cabinet_enabled: true },
      { id: BORIS, name: 'Boris', cabinet_enabled: true },
    ],
    bookings: [{ id: BOOKING, pickup_utc: null, pickup_date: '2027-01-20', pickup_time: '09:30' }],
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  errors.mockRestore()
})

describe('the app', () => {
  it('gets the message with its channel, high priority and the ids for the tap', async () => {
    phone(ANA, 'ana')
    expect(await send()).toEqual({ sent: 1, pruned: 0 })
    expect(h.fetch.mock.calls[0][0]).toBe('https://exp.host/--/api/v2/push/send')
    expect(messages()).toEqual([
      {
        to: 'ExponentPushToken[ana]',
        title: 'New ride offer',
        body: 'Tomorrow 09:30.',
        data: { alertId: alerts()[0].id, kind: 'offer', assignmentId: RIDE },
        sound: 'default',
        priority: 'high',
        channelId: 'offers-v1',
        ttl: 86_400,
        collapseId: `offer-${RIDE}`,
        tag: `offer-${RIDE}`,
      },
    ])
    expect(alerts()).toHaveLength(1)
    expect(alerts()[0]).toMatchObject({
      driver_id: ANA, booking_id: BOOKING, assignment_id: RIDE, kind: 'offer', channel: 'app',
      sent_at: at(0), accepted_at: null, failed_at: null, seen_at: null, warn_due_at: at(30 * MIN),
    })
    expect(db.tables.driver_alert_deliveries).toMatchObject([
      { alert_id: alerts()[0].id, device_id: 'd-ana', ticket_id: 't1', state: 'sent', token_hash: tokenHash('ExponentPushToken[ana]') },
    ])
  })

  it('works without the web keys', async () => {
    vi.stubEnv('VAPID_PUBLIC_KEY', '')
    phone(ANA, 'ana')
    expect((await send()).sent).toBe(1)
  })

  it('sends the access token only when it is set', async () => {
    phone(ANA, 'ana')
    await send()
    expect(h.fetch.mock.calls[0][1].headers.authorization).toBeUndefined()
    vi.stubEnv('EXPO_ACCESS_TOKEN', 'secret-token')
    await send(payload('trip_changed', 'edit:1'))
    expect(h.fetch.mock.calls[1][1].headers.authorization).toBe('Bearer secret-token')
  })

  it('tries once more after a 5xx, a 429 and a refused connection, and not after a 400', async () => {
    phone(ANA, 'ana')
    h.fetch.mockResolvedValueOnce(new Response('', { status: 503 }))
    expect((await send(payload('offer', 'e1'))).sent).toBe(1)
    h.fetch.mockResolvedValueOnce(new Response('', { status: 429 }))
    expect((await send(payload('offer', 'e2'))).sent).toBe(1)
    h.fetch.mockRejectedValueOnce(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }))
    expect((await send(payload('offer', 'e3'))).sent).toBe(1)
    expect(h.fetch).toHaveBeenCalledTimes(6)
    h.fetch.mockResolvedValueOnce(new Response('', { status: 400 }))
    expect((await send(payload('offer', 'e4'))).sent).toBe(0)
    expect(h.fetch).toHaveBeenCalledTimes(7)
    expect(alerts()[3]).toMatchObject({ sent_at: null, failed_at: at(0), fail_code: 'http_400' })
  })

  it.each([
    ['a timeout', async () => { throw new DOMException('late', 'TimeoutError') }],
    ['an answer of another shape', async () => tickets()],
    ['an answer that is cut off', async () => new Response('{"da', { status: 200 })],
  ])('asks once and rings nothing else after %s: the phone may have rung', async (_name, answer) => {
    phone(ANA, 'ana')
    browser(ANA, 'chrome')
    h.fetch.mockImplementation(answer)
    expect((await send()).sent).toBe(0)
    vi.setSystemTime(NOW.getTime() + 5 * MIN)
    await send()
    expect(h.fetch).toHaveBeenCalledTimes(1)
    expect(h.sendNotification).not.toHaveBeenCalled()
    expect(alerts()[0]).toMatchObject({ sent_at: at(0), accepted_at: null, warn_due_at: at(30 * MIN) })
    expect(db.tables.driver_alert_deliveries[0]).toMatchObject({ state: 'unknown', ticket_id: null })
  })

  it('repeats a reminder that could not be sent once, not with every run', async () => {
    phone(ANA, 'ana')
    h.fetch.mockResolvedValue(new Response('', { status: 400 }))
    for (let run = 0; run < 5; run += 1) {
      vi.setSystemTime(NOW.getTime() + run * 5 * MIN)
      await send(payload('reminder_2h', 'r1'))
    }
    expect(h.fetch).toHaveBeenCalledTimes(2)
  })

  it.each(['drivers', 'driver_devices', 'driver_sessions'])('sends nothing when %s can not be read, and has the office warned', async (table) => {
    phone(ANA, 'ana')
    const client = {
      from: (name: string) => {
        if (name !== table) return (db.client as unknown as { from: (t: string) => unknown }).from(name)
        const failed = { data: null, error: { code: 'XX000' } }
        const query: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve(failed).then(ok) }
        for (const step of ['select', 'eq', 'gt', 'limit', 'maybeSingle']) query[step] = () => query
        return query
      },
    }
    if (table === 'driver_sessions') db.tables.driver_devices.length = 0
    expect((await sendDriverPush(client as never, ANA, payload())).sent).toBe(0)
    expect(h.fetch).not.toHaveBeenCalled()
    expect(alerts()[0]).toMatchObject({ channel: 'app', sent_at: null, fail_code: 'read_failed', warn_due_at: at(30 * MIN) })
  })

  it('forgets a dead token and keeps the living phone', async () => {
    phone(ANA, 'ana')
    phone(ANA, 'tablet')
    h.fetch.mockResolvedValue(tickets(gone, okTicket('t2')))
    expect((await send()).sent).toBe(1)
    expect(db.tables.driver_devices.map((d) => d.push_token)).toEqual([null, 'ExponentPushToken[tablet]'])
    expect(alerts()[0].sent_at).toBe(at(0))
  })
})

describe('one alert per event (PUSH-06)', () => {
  it('rings the app only when the web is on as well', async () => {
    phone(ANA, 'ana')
    browser(ANA, 'chrome')
    await send()
    expect(h.fetch).toHaveBeenCalledTimes(1)
    expect(h.sendNotification).not.toHaveBeenCalled()
  })

  it('uses the web when the service took it for no phone', async () => {
    phone(ANA, 'ana')
    browser(ANA, 'chrome')
    h.fetch.mockResolvedValue(tickets(gone))
    expect(await send()).toEqual({ sent: 1, pruned: 0 })
    expect(h.sendNotification).toHaveBeenCalledTimes(1)
    expect(alerts()[0]).toMatchObject({ channel: 'web', sent_at: at(0), accepted_at: at(0) })
  })

  it('uses the web when there is no phone', async () => {
    browser(ANA, 'chrome')
    await send()
    expect(h.fetch).not.toHaveBeenCalled()
    expect(JSON.parse(h.sendNotification.mock.calls[0][1])).toEqual({
      title: 'New ride offer', body: 'Tomorrow 09:30.', url: '/driver/offers', tag: `offer-${RIDE}`,
    })
  })

  it('sends nothing for a repeat of the event, also at the same moment', async () => {
    phone(ANA, 'ana')
    await Promise.all([send(), send()])
    await send()
    expect(h.fetch).toHaveBeenCalledTimes(1)
    expect(alerts()).toHaveLength(1)
  })

  it('takes over an attempt that ended without sending, once and not at once', async () => {
    phone(ANA, 'ana')
    h.fetch.mockResolvedValueOnce(new Response('', { status: 400 }))
    await send()
    await send()
    expect(h.fetch).toHaveBeenCalledTimes(1)
    vi.setSystemTime(NOW.getTime() + 3 * MIN)
    const results = await Promise.all([send(), send()])
    expect(results.map((r) => r.sent).sort()).toEqual([0, 1])
    expect(h.fetch).toHaveBeenCalledTimes(2)
    // The office's clock still runs from the first attempt.
    expect(alerts()).toMatchObject([{ sent_at: at(3 * MIN), failed_at: null, warn_due_at: at(30 * MIN) }])
    vi.setSystemTime(NOW.getTime() + 9 * MIN)
    await send()
    expect(h.fetch).toHaveBeenCalledTimes(2)
  })
})

describe('who may be reached (PUSH-07)', () => {
  it('nobody whose cabinet is not enabled, on any channel', async () => {
    phone(ANA, 'ana')
    browser(ANA, 'chrome')
    db.tables.drivers[0].cabinet_enabled = false
    expect(await send()).toEqual({ sent: 0, pruned: 0 })
    expect(h.fetch).not.toHaveBeenCalled()
    expect(h.sendNotification).not.toHaveBeenCalled()
    expect(alerts()).toHaveLength(0)
  })

  it.each([
    ['ended', { expires_at: at(-1) }],
    ['of the web', { client: 'web' }],
    ['of another driver', { driver_id: BORIS }],
  ])('no phone with a session %s', async (_label, session) => {
    phone(ANA, 'ana', session)
    await send()
    expect(h.fetch).not.toHaveBeenCalled()
    expect(alerts()[0]).toMatchObject({ channel: 'none', sent_at: null, warn_due_at: null })
  })

  it('no browser when every web session ended', async () => {
    browser(ANA, 'chrome', { expires_at: at(-1) })
    await send()
    expect(h.sendNotification).not.toHaveBeenCalled()
  })

  it('no phone of another driver', async () => {
    phone(BORIS, 'boris')
    await send()
    expect(h.fetch).not.toHaveBeenCalled()
  })

  it('nobody after the session is deleted: sign-out and disable', async () => {
    phone(ANA, 'ana')
    const from = db.client.from as (t: string) => { delete: () => { eq: (c: string, v: string) => PromiseLike<unknown> } }
    await from('driver_sessions').delete().eq('driver_id', ANA)
    await send()
    expect(h.fetch).not.toHaveBeenCalled()
  })
})

describe('the record', () => {
  it('does not stop an alert when it can not be written, but stops a reminder', async () => {
    phone(ANA, 'ana')
    db.failWritesOn.add('driver_alerts')
    expect((await send()).sent).toBe(1)
    expect(messages()[0].data.alertId).toBeNull()
    expect((await send(payload('reminder_2h', '2h:x'))).sent).toBe(0)
  })

  it('warns after 30 minutes, or 10 when the pickup is under 4 hours away', () => {
    const t = NOW.getTime()
    expect(warnDueAt(t, t + 4 * 60 * MIN)).toBe(at(30 * MIN))
    expect(warnDueAt(t, t + 4 * 60 * MIN - 1)).toBe(at(10 * MIN))
    expect(warnDueAt(t, null)).toBe(at(30 * MIN))
  })

  it.each(['trip_cancelled', 'trip_removed', 'reminder_evening', 'reminder_2h'] as const)(
    'asks for no warning about %s',
    async (kind) => {
      phone(ANA, 'ana')
      await send(payload(kind, `x:${kind}`))
      expect(alerts()[0].warn_due_at).toBeNull()
    },
  )

  it('asks for no warning about a demo ride', async () => {
    phone(ANA, 'ana')
    db.tables.bookings[0].is_demo = true
    await send()
    expect(alerts()[0].warn_due_at).toBeNull()
  })

  it('never logs a token, a text or a message of a service', async () => {
    phone(ANA, 'ana')
    browser(ANA, 'chrome')
    h.fetch.mockResolvedValue(tickets(gone))
    h.sendNotification.mockRejectedValue(Object.assign(new Error('https://push.example/chrome'), { statusCode: 500 }))
    db.failWritesOn.add('driver_alert_deliveries')
    await send()
    const logged = JSON.stringify(errors.mock.calls)
    expect(logged).toContain('DeviceNotRegistered')
    for (const secret of ['PushToken', 'push.example', 'Tomorrow', 'secret@example.com']) expect(logged).not.toContain(secret)
  })
})

describe('receipts', () => {
  it('reads what exists and ignores what was not asked for', async () => {
    h.fetch.mockResolvedValue(
      new Response(JSON.stringify({
        data: { a: { status: 'ok' }, b: { status: 'error', message: 'x', details: { error: 'DeviceNotRegistered' } }, z: { status: 'ok' } },
      })),
    )
    const got = await fetchReceipts(['a', 'b', 'c'])
    expect([...(got ?? [])]).toEqual([['a', { ok: true }], ['b', { ok: false, code: 'DeviceNotRegistered' }]])
  })

  it('answers null when it can not ask', async () => {
    h.fetch.mockResolvedValue(new Response('', { status: 400 }))
    expect(await fetchReceipts(['a'])).toBeNull()
  })
})

describe('the text of an offer', () => {
  const base = {
    bookingId: BOOKING, assignmentId: RIDE, pickupDate: '2027-01-16', pickupTime: '09:30', vehicleClass: 'business',
    todayIso: '2027-01-15', destinationAddress: 'Vienna',
  }
  it.each(['Hotel A +420 777 123 456', 'Hotel A 777123456', 'Hotel A 00420777123456', 'Hotel A +44 7700 900123'])(
    'drops the phone number of %s',
    (originAddress) => {
      expect(buildOfferPushPayload({ ...base, originAddress }).body).not.toMatch(/\d{3}[ \d]{3,}/)
    },
  )
  it('keeps a house number and a postcode', () => {
    expect(buildOfferPushPayload({ ...base, originAddress: 'Main 685/12' }).body).toContain('Main 685/12')
    expect(buildOfferPushPayload({ ...base, originAddress: '110 00 Praha 1' }).body).toContain('110 00 Praha 1')
  })
})
