/** Phase 106 plans 106-06 and 106-07: alerts on the phone, without the phone. */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ALERT_CHANNEL_IDS, alertSeenSchema, registerDeviceSchema, type AlertSeen, type TripResponse } from '@/shared/driver-api'
import {
  REGISTER_AGAIN_MS, REGISTER_RETRY_MS, SEEN_AGAIN_MS, TAP_WAIT_MS, TOKEN_WAIT_MS,
  alertTarget, createRegistration, createSeen, readAlert, type AlertTarget, type Permission,
} from '@/apps/driver/src/core/alerts'
import { createDriverApp } from '@/apps/driver/src/core/driver-app'
import { phoneHelp } from '@/apps/driver/src/core/phone-help'
import type { FetchPort } from '@/apps/driver/src/core/ports'
import type { ApiResult } from '@/apps/driver/src/core/result'

import { OTHER_RIDE_ID, RIDE_ID, activeTrip, fakeStore, tripAnswer } from './fixtures/driver-app/core'

const NOW = Date.parse('2027-01-10T08:00:00Z')
const TOKEN = 'ExponentPushToken[example]'
const ALERT_ID = '44444444-4444-4444-8444-444444444444'
const OK: ApiResult<unknown> = { kind: 'ok', data: { ok: true } }
const OFFLINE: ApiResult<unknown> = { kind: 'offline' }

beforeEach(() => void vi.useFakeTimers({ now: NOW }))
afterEach(() => void vi.useRealTimers())
const settle = () => vi.advanceTimersByTimeAsync(1)

describe('registering the phone', () => {
  function setup(permission: Permission = 'on') {
    const world = { permission, token: TOKEN, signedIn: true }
    const phone = {
      permission: vi.fn(async () => world.permission),
      request: vi.fn(async () => void (world.permission = 'on')),
      token: vi.fn(async () => world.token),
    }
    const send = vi.fn(async (_token: string | null) => OK)
    const registration = createRegistration({ phone, send, signedIn: () => world.signedIn, now: Date.now })
    return { world, phone, send, registration }
  }

  it('sends the token once, and says that alerts are on only after the server has it', async () => {
    const { registration, send, phone } = setup()
    const states: string[] = []
    registration.subscribe(() => states.push(registration.get()))
    await registration.sync(true)
    await registration.sync()
    expect(states).toEqual(['waiting', 'on'])
    expect(send.mock.calls).toEqual([[TOKEN]])
    expect(phone.token).toHaveBeenCalledTimes(1)
  })

  it.each(['ask', 'off'] as const)('without the permission (%s) it sends null once and reads no token', async permission => {
    const { registration, send, phone } = setup(permission)
    await registration.sync(true)
    await registration.sync()
    expect(registration.get()).toBe(permission)
    expect(send.mock.calls).toEqual([[null]])
    expect(phone.token).not.toHaveBeenCalled()
  })

  it('the driver turns alerts on, and later off in the settings of the phone', async () => {
    const { registration, send, world } = setup('ask')
    await registration.sync(true)
    await registration.turnOn()
    expect(registration.get()).toBe('on')
    world.permission = 'off'
    await registration.sync()
    expect(registration.get()).toBe('off')
    expect(send.mock.calls).toEqual([[null], [TOKEN], [null]])
  })

  it('tells the server again after an hour, because it may have dropped the token', async () => {
    const { registration, send } = setup()
    await registration.sync(true)
    await vi.advanceTimersByTimeAsync(REGISTER_AGAIN_MS)
    await registration.sync()
    expect(send.mock.calls).toEqual([[TOKEN], [TOKEN]])
    expect(registration.get()).toBe('on')
  })

  it('says it when one kind of alert is silenced, and stays registered', async () => {
    const { registration, send, world } = setup('some')
    await registration.sync(true)
    expect(registration.get()).toBe('some')
    world.permission = 'on'
    await registration.sync()
    expect(registration.get()).toBe('on')
    expect(send.mock.calls).toEqual([[TOKEN]])
  })

  it('sends a new token of the phone', async () => {
    const { registration, send, world } = setup()
    await registration.sync(true)
    world.token = 'ExponentPushToken[next]'
    await registration.sync(true)
    expect(send).toHaveBeenLastCalledWith('ExponentPushToken[next]')
  })

  it('tries again after a failure, not more often than once a minute, and not after it worked', async () => {
    const { registration, send } = setup()
    send.mockResolvedValueOnce(OFFLINE)
    await registration.sync(true)
    expect(registration.get()).toBe('waiting')
    registration.retry()
    await settle()
    expect(send).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(REGISTER_RETRY_MS)
    registration.retry()
    await settle()
    expect(registration.get()).toBe('on')
    await vi.advanceTimersByTimeAsync(REGISTER_RETRY_MS)
    registration.retry()
    await settle()
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('a phone that never gives a token does not block the next try', async () => {
    const { registration, phone, send } = setup()
    phone.token.mockImplementationOnce(() => new Promise(() => undefined))
    const first = registration.sync(true)
    await vi.advanceTimersByTimeAsync(TOKEN_WAIT_MS)
    await first
    expect(registration.get()).toBe('waiting')
    // Not null: the server would take it for "alerts are off".
    expect(send).not.toHaveBeenCalled()
    await registration.sync(true)
    expect(registration.get()).toBe('on')
  })

  it('a token that comes after the sign-out goes nowhere', async () => {
    const { registration, phone, send, world } = setup()
    let give = (_token: string) => undefined as void
    phone.token.mockImplementationOnce(() => new Promise(resolve => (give = resolve)))
    const done = registration.sync(true)
    await settle()
    world.signedIn = false
    registration.reset()
    give(TOKEN)
    await done
    expect(send).not.toHaveBeenCalled()
    expect(registration.get()).toBe('unknown')
  })

  it('the next driver on the phone is registered again', async () => {
    const { registration, send } = setup()
    await registration.sync(true)
    registration.reset()
    await registration.sync(true)
    expect(send).toHaveBeenCalledTimes(2)
  })
})

describe('what the driver has seen', () => {
  function setup() {
    const time = { clock: 0 }
    const send = vi.fn(async (_body: AlertSeen) => OK)
    const seen = createSeen({ send, clock: () => time.clock, now: Date.now })
    const pass = async (ms: number) => {
      time.clock += ms
      await vi.advanceTimersByTimeAsync(ms)
    }
    const load = async <T extends object>(data: T, ms = 0) => {
      const answer = await seen.timed<T>(async () => {
        await pass(ms)
        return { kind: 'ok', data }
      })()
      if (answer.kind !== 'ok') throw new Error('not loaded')
      return answer.data
    }
    return { seen, send, time, pass, load }
  }

  it('counts the age from the moment the request was sent, and adds the way to the server', async () => {
    const { seen, send, pass, load } = setup()
    const data = await load([{ a: 1 }], 700)
    await pass(300)
    seen.shown('offers', data, [RIDE_ID])
    await settle()
    expect(send.mock.calls).toEqual([[{ via: 'seen', assignmentIds: [RIDE_ID], loadedAgeMs: 1_700 }]])
    expect(alertSeenSchema.safeParse(send.mock.calls[0][0]).success).toBe(true)
  })

  it('takes the larger age when the clock stood still in sleep, or the time was set back', async () => {
    const { seen, send, time, load } = setup()
    const first = await load({ a: 1 })
    vi.setSystemTime(NOW + 60_000)
    seen.shown('one', first, [RIDE_ID])
    await settle()
    expect(send.mock.calls[0][0]).toMatchObject({ loadedAgeMs: 60_000 })
    const second = await load({ a: 2 })
    vi.setSystemTime(NOW - 3_600_000)
    time.clock += 5_000
    seen.shown('two', second, [RIDE_ID])
    await settle()
    expect(send.mock.calls[1][0]).toMatchObject({ loadedAgeMs: 5_000 })
  })

  it('never tells of a saved copy, and never without an offer', async () => {
    const { seen, send, load } = setup()
    seen.shown('trip', { saved: true }, [RIDE_ID])
    seen.shown('offers', await load([]), [])
    await settle()
    expect(send).not.toHaveBeenCalled()
  })

  it('tells the same data again only after a minute, and changed data at once', async () => {
    const { seen, send, pass, load } = setup()
    seen.shown('trip', await load({ v: 1 }), [RIDE_ID])
    seen.shown('trip', await load({ v: 1 }), [RIDE_ID])
    await settle()
    expect(send).toHaveBeenCalledTimes(1)
    seen.shown('trip', await load({ v: 2 }), [RIDE_ID])
    await settle()
    expect(send).toHaveBeenCalledTimes(2)
    await pass(SEEN_AGAIN_MS)
    seen.shown('trip', await load({ v: 2 }), [RIDE_ID])
    await settle()
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('old data on the screen does not hold back the fresh answer with the same content', async () => {
    const { seen, send, pass, load } = setup()
    const old = await load({ v: 1 })
    await pass(10 * 60_000)
    seen.shown('trip', old, [RIDE_ID])
    seen.shown('trip', await load({ v: 1 }), [RIDE_ID])
    await settle()
    expect(send.mock.lastCall?.[0]).toMatchObject({ loadedAgeMs: 0 })
  })

  it('sends again what did not go out, with the grown age, and drops what was refused', async () => {
    const { seen, send, pass, load } = setup()
    send.mockResolvedValueOnce(OFFLINE)
    seen.shown('trip', await load({ v: 1 }), [RIDE_ID])
    await settle()
    await pass(30_000)
    await seen.flush()
    await seen.flush()
    expect(send).toHaveBeenCalledTimes(2)
    expect((send.mock.calls[1][0] as { loadedAgeMs: number }).loadedAgeMs).toBeGreaterThanOrEqual(30_000)
    send.mockResolvedValueOnce({ kind: 'refused', status: 400, code: 'invalid_payload', body: null })
    seen.opened(ALERT_ID)
    await settle()
    await seen.flush()
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('what is noted while another word is on its way goes out too', async () => {
    const { seen, send, load } = setup()
    let finish = (_answer: ApiResult<unknown>) => undefined as void
    send.mockImplementationOnce(() => new Promise(resolve => (finish = resolve)))
    seen.opened(ALERT_ID)
    seen.shown('trip', await load({ v: 1 }), [RIDE_ID])
    finish(OK)
    await settle()
    expect(send.mock.calls.map(([body]) => body.via)).toEqual(['opened', 'seen'])
  })

  it('a sign-out forgets what was not sent', async () => {
    const { seen, send } = setup()
    send.mockResolvedValueOnce(OFFLINE)
    seen.opened(ALERT_ID)
    await settle()
    seen.reset()
    await seen.flush()
    expect(send).toHaveBeenCalledTimes(1)
  })
})

describe('where a tap leads', () => {
  const alert = (kind: string, assignmentId: string | null = RIDE_ID) => ({ alertId: ALERT_ID, kind, assignmentId })
  const state = (data: TripResponse | null, change = {}) => ({ data, loadedAt: null, failed: false, gone: false, ...change })
  const ride: AlertTarget = { to: 'ride', assignmentId: RIDE_ID }

  it.each<[string, ReturnType<typeof alert>, ReturnType<typeof state>, boolean, AlertTarget]>([
    ['an open offer', alert('offer'), state({ kind: 'offer' }), false, { to: 'offers' }],
    ['an offer he has accepted since', alert('offer'), state(tripAnswer()), false, ride],
    ['an offer that is gone', alert('offer'), state(null, { gone: true }), false, ride],
    ['a cancelled trip', alert('trip_cancelled'), state({ kind: 'closed' }), false, ride],
    ['a cancelled trip without an id', alert('trip_cancelled', null), state(null), false, { to: 'rides' }],
    ['a kind of a later version', alert('something_new'), state(tripAnswer()), false, ride],
    ['an offer without a connection', alert('offer'), state(null, { failed: true }), false, { to: 'offers' }],
    ['a trip without a connection', alert('trip_changed'), state(null, { failed: true }), false, ride],
    ['a trip that is not of the driver who signed in later', alert('trip_changed'), state(null, { gone: true }), true, { to: 'rides' }],
  ])('%s', (_name, given, now, late, target) => {
    expect(alertTarget(given, now, late)).toEqual(target)
  })

  it('reads the data of an alert, and takes strange data for none', () => {
    expect(readAlert({ ...alert('offer'), more: 1 })).toEqual(alert('offer'))
    for (const raw of [undefined, null, 'x', {}, { kind: 1 }]) expect(readAlert(raw)).toBeNull()
  })
})

describe('the app', () => {
  function setup() {
    const server = { online: true, slowTrips: false, ended: false, trip: { kind: 'offer' } as TripResponse | null, log: [] as string[], bodies: [] as unknown[] }
    const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) })
    const fetch: FetchPort = async (url, init) => {
      if (!server.online) throw new Error('no network')
      const route = `${init.method} ${url.replace('https://site.example/api/driver/v1', '')}`
      server.log.push(route)
      if (route.endsWith('/meta')) return reply(200, { apiVersion: 'v1', minAppVersion: { ios: '1.0.0', android: '1.0.0' } })
      if (route === 'GET /offers') return reply(200, { offers: [] })
      if (route === 'GET /rides') return reply(200, { groups: [] })
      if (server.ended) return reply(401, { error: 'unauthorized' })
      if (route.startsWith('GET /trips/')) {
        if (server.slowTrips) await new Promise(resolve => setTimeout(resolve, 10_000))
        return server.trip ? reply(200, server.trip) : reply(404, { error: 'not_available' })
      }
      if (init.body) server.bodies.push([route, JSON.parse(init.body)])
      return reply(200, { ok: true })
    }
    const phone = { permission: vi.fn(async (): Promise<Permission> => 'on'), request: vi.fn(async () => undefined), token: vi.fn(async () => TOKEN) }
    const app = createDriverApp({
      fetch, baseUrl: 'https://site.example', client: { platform: 'android', appVersion: '1.0.0', buildNumber: '5' },
      secure: fakeStore(), plain: fakeStore(), rides: fakeStore(), alerts: phone,
      newId: () => ALERT_ID, now: Date.now, clock: Date.now,
    })
    return { app, server, phone, go: vi.fn() }
  }
  const DATA = { alertId: ALERT_ID, kind: 'offer', assignmentId: RIDE_ID }
  const count = (log: string[], line: string) => log.filter(entry => entry === line).length

  it('registers after the sign-in, not before, and again on the next start of the app', async () => {
    const { app, server, phone } = setup()
    await app.start()
    await settle()
    expect(phone.permission).not.toHaveBeenCalled()
    await app.session.signIn('example-token', 'driver@example.com')
    await settle()
    expect(server.bodies).toEqual([['PUT /device', { platform: 'android', appVersion: '1.0.0', buildNumber: '5', pushToken: TOKEN }]])
    expect(registerDeviceSchema.safeParse((server.bodies[0] as unknown[])[1]).success).toBe(true)
    expect(app.alerts.state.get()).toBe('on')
    await app.returned()
    await settle()
    expect(count(server.log, 'PUT /device')).toBe(1)
  })

  it('a tap opens what the server says, once, and is told as opened', async () => {
    const { app, server, go } = setup()
    await app.start()
    await app.session.signIn('example-token', 'driver@example.com')
    await app.alerts.tapped(DATA, 'b')
    await app.alerts.openTapped(go)
    await app.alerts.openTapped(go)
    await settle()
    expect(go.mock.calls).toEqual([[{ to: 'offers' }]])
    expect(server.bodies).toContainEqual(['POST /alerts/seen', { via: 'opened', alertId: ALERT_ID }])
  })

  it('a tap while signed out waits for the sign-in; a trip of another driver is not opened', async () => {
    const { app, server, go } = setup()
    await app.start()
    await app.alerts.tapped(DATA, 'b')
    await app.alerts.openTapped(go)
    expect(go).not.toHaveBeenCalled()
    server.trip = null
    await app.session.signIn('example-token', 'other@example.com')
    await app.alerts.openTapped(go)
    expect(go.mock.calls).toEqual([[{ to: 'rides' }]])
  })

  it('a tap that starts the app without a session waits too', async () => {
    const { app, server, go } = setup()
    await app.alerts.tapped(DATA, 'b')
    await app.start()
    server.trip = tripAnswer()
    await app.session.signIn('example-token', 'driver@example.com')
    expect(app.alerts.tap.get()).toMatchObject({ late: true })
    await app.alerts.openTapped(go)
    expect(go.mock.calls).toEqual([[{ to: 'ride', assignmentId: RIDE_ID }]])
  })

  it('a tap is kept when the server has just ended the session', async () => {
    const { app, server, go } = setup()
    await app.start()
    await app.session.signIn('example-token', 'driver@example.com')
    await settle()
    server.ended = true
    await app.alerts.tapped(DATA, 'b')
    await app.alerts.openTapped(go)
    await settle()
    expect(go).not.toHaveBeenCalled()
    expect(app.session.get().phase).toBe('signed_out')
    server.ended = false
    await app.session.signIn('next-token', 'driver@example.com')
    await app.alerts.openTapped(go)
    expect(go.mock.calls).toEqual([[{ to: 'offers' }]])
  })

  it('an old tap that Android hands over again opens nothing; the next alert of the same trip does', async () => {
    const { app, go } = setup()
    await app.start()
    await app.session.signIn('example-token', 'driver@example.com')
    await app.alerts.tapped(DATA, 'trip 1')
    await app.alerts.openTapped(go)
    await app.alerts.tapped(DATA, 'trip 1')
    await app.alerts.openTapped(go)
    expect(go).toHaveBeenCalledTimes(1)
    await app.alerts.tapped(DATA, 'trip 2')
    await app.alerts.openTapped(go)
    expect(go).toHaveBeenCalledTimes(2)
  })

  it('a slow connection does not hold the driver up', async () => {
    const { app, server, go } = setup()
    await app.start()
    await app.session.signIn('example-token', 'driver@example.com')
    server.slowTrips = true
    await app.alerts.tapped({ ...DATA, kind: 'trip_changed' }, 'a')
    void app.alerts.openTapped(go)
    await vi.advanceTimersByTimeAsync(TAP_WAIT_MS + 1)
    expect(go.mock.calls).toEqual([[{ to: 'ride', assignmentId: RIDE_ID }]])
  })

  it('of two taps the later one wins', async () => {
    const { app, go } = setup()
    await app.start()
    await app.session.signIn('example-token', 'driver@example.com')
    await app.alerts.tapped({ ...DATA, assignmentId: OTHER_RIDE_ID, kind: 'trip_changed' }, 'a')
    const first = app.alerts.openTapped(go)
    await app.alerts.tapped(DATA, 'b')
    await first
    expect(go).not.toHaveBeenCalled()
    await app.alerts.openTapped(go)
    expect(go).toHaveBeenCalledTimes(1)
  })

  it('an alert that comes while the app is open makes it read again', async () => {
    const { app, server } = setup()
    server.trip = { kind: 'active', trip: activeTrip() }
    await app.start()
    await app.session.signIn('example-token', 'driver@example.com')
    await app.trip(RIDE_ID).refresh()
    await settle()
    server.log.length = 0
    app.alerts.arrived({ ...DATA, kind: 'trip_changed' })
    await settle()
    expect([...server.log].sort()).toEqual(['GET /offers', 'GET /rides', `GET /trips/${RIDE_ID}`])
  })

  it('tells the office what is on the screen', async () => {
    const { app, server } = setup()
    server.trip = tripAnswer()
    await app.start()
    await app.session.signIn('example-token', 'driver@example.com')
    await app.trip(RIDE_ID).refresh()
    const data = app.trip(RIDE_ID).get().data
    if (data === null) throw new Error('no trip')
    app.alerts.shown(RIDE_ID, data, [RIDE_ID])
    await settle()
    expect(server.bodies).toContainEqual(['POST /alerts/seen', { via: 'seen', assignmentIds: [RIDE_ID], loadedAgeMs: expect.any(Number) }])
  })
})

describe('help for the phones that stop apps', () => {
  it.each([
    ['Xiaomi Redmi', /Autostart/], ['HUAWEI HONOR', /App launch/], ['samsung samsung', /Unrestricted/],
    ['OnePlus OnePlus', /Sleep standby/], ['OPPO realme', /Auto launch/], ['vivo iQOO', /high background/],
  ])('%s', (maker, words) => {
    expect(phoneHelp(maker)?.join(' ')).toMatch(words)
  })
  it.each([null, 'Google google', ''])('none for %s', maker => expect(phoneHelp(maker)).toBeNull())
})

describe('the channels of an Android phone', () => {
  const code = readFileSync(path.resolve(__dirname, '../apps/driver/src/platform/alerts.ts'), 'utf8')

  it('are the three of the contract', () => {
    const made = [...code.matchAll(/\[ALERT_CHANNEL_IDS\.(\w+), \{ name: S\.alerts\.channels\.(\w+)/g)].map(match => [match[1], match[2]])
    expect(made).toEqual(Object.keys(ALERT_CHANNEL_IDS).map(name => [name, name]))
  })

  it('are there before the phone is asked, before its question and before the token', () => {
    const phone = code.slice(code.indexOf('export const alertsPhone'))
    const parts = phone.split(/async (?:permission|request|token)\(\) \{/).slice(1)
    expect(parts).toHaveLength(3)
    for (const part of parts) expect(part.trim().split('\n')[0]).toBe('await makeChannels()')
  })
})
