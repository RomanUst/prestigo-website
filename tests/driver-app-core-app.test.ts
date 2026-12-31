// The parts of the app put together, against a small server in memory.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ActiveTrip } from '@/shared/driver-api'
import { createDriverApp } from '@/apps/driver/src/core/driver-app'
import { createFeed } from '@/apps/driver/src/core/feed'
import type { FetchPort } from '@/apps/driver/src/core/ports'
import type { ApiResult } from '@/apps/driver/src/core/result'

import { RIDE_ID, activeTrip, fakeStore, quietPhone, row } from './fixtures/driver-app/core'

const NOW = Date.parse('2027-01-10T08:00:00Z')
beforeEach(() => void vi.useFakeTimers({ now: NOW }))
afterEach(() => void vi.useRealTimers())
const settle = () => vi.advanceTimersByTimeAsync(1)

describe('a feed', () => {
  type Answer = ApiResult<string>
  const ok = (data: string): Answer => ({ kind: 'ok', data })
  const OFFLINE: Answer = { kind: 'offline' }

  it('shows the saved copy first, then the fresh one', async () => {
    let finish = (_answer: Answer) => undefined as void
    const feed = createFeed<string>({
      now: Date.now, saved: async () => ({ savedAt: 5, data: 'saved' }), load: () => new Promise(resolve => (finish = resolve)),
    })
    const done = feed.refresh()
    await settle()
    expect(feed.get()).toEqual({ data: 'saved', loadedAt: 5, failed: false, gone: false })
    finish(ok('fresh'))
    await done
    expect(feed.get()).toMatchObject({ data: 'fresh', loadedAt: Date.now() })
  })

  it('keeps the old data and its time without a connection, and recovers', async () => {
    const load = vi.fn(async () => ok('one'))
    const feed = createFeed<string>({ now: Date.now, load })
    await feed.refresh()
    const { loadedAt } = feed.get()
    vi.advanceTimersByTime(60_000)
    load.mockResolvedValueOnce(OFFLINE)
    await feed.refresh()
    expect(feed.get()).toEqual({ data: 'one', loadedAt, failed: true, gone: false })
    await feed.refresh()
    expect(feed.get().failed).toBe(false)
  })

  it('drops what is no longer the driver\'s', async () => {
    const load = vi.fn(async () => ok('one'))
    const feed = createFeed<string>({ now: Date.now, load })
    await feed.refresh()
    load.mockResolvedValueOnce({ kind: 'refused', status: 404, code: 'not_available', body: null })
    await feed.refresh()
    expect(feed.get()).toEqual({ data: null, loadedAt: null, failed: false, gone: true })
  })

  it('an answer from before a change does not undo it', async () => {
    const answers: ((answer: Answer) => void)[] = []
    const feed = createFeed<string>({ now: Date.now, load: () => new Promise(resolve => void answers.push(resolve)) })
    const first = feed.refresh()
    await settle()
    answers[0](ok('step 1'))
    await first
    const second = feed.refresh()
    await settle()
    feed.update(() => 'step 2')
    answers[1](ok('step 1'))
    await settle()
    expect(feed.get().data).toBe('step 2')
    answers[2](ok('step 2, fresh'))
    await second
    expect(feed.get().data).toBe('step 2, fresh')
  })

  it('a late answer after the sign-out changes nothing', async () => {
    let finish = (_answer: Answer) => undefined as void
    const feed = createFeed<string>({ now: Date.now, load: () => new Promise(resolve => (finish = resolve)) })
    const done = feed.refresh()
    await settle()
    feed.reset()
    finish(ok('late'))
    await done
    expect(feed.get().data).toBeNull()
  })
})

const EMAIL = 'driver@example.com'
const STEPS = ['en_route', 'on_site', 'on_board', 'completed']
const STATUS: Record<string, string> = { en_route: 'en_route', on_site: 'on_location', on_board: 'on_board', completed: 'completed' }

function setup() {
  const server = {
    online: true,
    signedOut: false,
    minimum: '1.0.0',
    trip: activeTrip() as ActiveTrip,
    log: [] as string[],
    seen: new Set<string>(),
  }
  const reply = (status: number, body: unknown) => ({
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'x-prestigo-min-app-ios' ? server.minimum : null) },
    text: async () => JSON.stringify(body),
  })
  const fetch: FetchPort = async (url, init) => {
    if (!server.online) throw new Error('no network')
    const path = url.replace('https://site.example/api/driver/v1', '')
    server.log.push(`${init.method} ${path}`)
    if (path === '/meta') return reply(200, { apiVersion: 'v1', minAppVersion: { ios: '1.0.0', android: '1.0.0' } })
    if (path === '/auth/request-code' || path === '/auth/sign-out') return reply(200, { ok: true })
    if (path === '/auth/verify') return reply(200, { token: 'example-token', expiresAt: '2027-06-01T00:00:00Z' })
    if (server.signedOut || init.headers.Authorization !== 'Bearer example-token') return reply(401, { error: 'unauthorized' })
    const { trip } = server
    if (path === '/account-deletion') return reply(200, { ok: true, requestedAt: '2027-01-09T23:30:00.000Z' })
    if (path === '/offers') return reply(200, { offers: [] })
    if (path === '/rides') {
      return reply(200, { groups: [{ dateIso: '2027-01-10', label: 'Sun 10 Jan', rows: [row({ badge: trip.status })] }] })
    }
    if (path === `/trips/${RIDE_ID}`) {
      if (trip.status !== 'completed') return reply(200, { kind: 'active', trip })
      const closed = {
        state: 'completed', reference: trip.reference, dateLabel: '', pickupTime: '10:00', pickup: 'A', dropoff: 'B',
        vehicleLabel: '', feeLabel: null, isTest: true, cash: null,
      }
      return reply(200, { kind: 'closed', closed })
    }
    const action = JSON.parse(init.body ?? '{}') as { type: string; step: string; actionId: string }
    if (server.seen.has(action.actionId)) return reply(200, { ok: true, replay: true, status: trip.status, nextStep: trip.nextStep })
    if (action.step !== trip.nextStep) return reply(409, { error: 'step_conflict', status: trip.status })
    server.seen.add(action.actionId)
    server.trip = { ...trip, status: STATUS[action.step], nextStep: STEPS[STEPS.indexOf(action.step) + 1] ?? null }
    return reply(200, { ok: true, status: server.trip.status, nextStep: server.trip.nextStep })
  }

  const phone = { secure: fakeStore(), plain: fakeStore(), rides: fakeStore() }
  let ids = 0
  const open = () =>
    createDriverApp({
      ...phone, fetch, baseUrl: 'https://site.example', client: { platform: 'ios', appVersion: '1.0.0', buildNumber: '5' },
      alerts: quietPhone(), clock: Date.now,
      newId: () => `${String(++ids).padStart(8, '0')}-1111-4111-8111-111111111111`, now: Date.now,
    })
  return { server, phone, open }
}

async function signIn(app: ReturnType<typeof createDriverApp>) {
  await app.start()
  const form = app.signInForm()
  form.setEmail(EMAIL)
  await form.send()
  form.setCode('123456')
  await form.verify()
  await settle()
}

const shownTrip = (app: ReturnType<typeof createDriverApp>) => app.trip(RIDE_ID).get().data?.trip

describe('the app', () => {
  it('signs in, loads the lists and the next trip, and opens again signed in', async () => {
    const { open, phone } = setup()
    const app = open()
    await signIn(app)
    expect(app.session.get()).toEqual({ phase: 'signed_in', email: EMAIL })
    expect(app.upcoming.get().data?.groups).toHaveLength(1)
    expect([...phone.rides.data.keys()].sort()).toEqual([`trip:${RIDE_ID}`, 'upcoming'])

    const again = open()
    await again.start()
    expect(again.session.get().phase).toBe('signed_in')
  })

  it('asks the office to delete the account, says from which day, and stays signed in', async () => {
    const { open, server } = setup()
    const app = open()
    await signIn(app)
    expect(await app.askDeletion()).toBe('Sun 10 Jan')
    expect(server.log.filter(line => line.includes('deletion'))).toEqual(['POST /account-deletion'])
    expect(app.session.get().phase).toBe('signed_in')
  })

  it('never says that the office has the request when it was not sent, and does not send it later', async () => {
    const { open, server } = setup()
    const app = open()
    await signIn(app)
    server.online = false
    expect(await app.askDeletion()).toBeNull()
    server.online = true
    await app.returned()
    await settle()
    expect(server.log.some(line => line.includes('deletion'))).toBe(false)
  })

  it('keeps the token in the protected store only', async () => {
    const { open, phone } = setup()
    await signIn(open())
    expect([...phone.secure.data.values()].join()).toContain('example-token')
    expect([...phone.plain.data.values(), ...phone.rides.data.values()].join()).not.toContain('example-token')
  })

  it('opens a trip it has never shown without a connection', async () => {
    const { open, server } = setup()
    await signIn(open())
    server.online = false
    const later = open()
    await later.start()
    await later.trip(RIDE_ID).refresh()
    expect(shownTrip(later)?.reference).toBe('TEST-1')
    expect(later.trip(RIDE_ID).get().failed).toBe(true)
  })

  it('drives a whole trip', async () => {
    const { open, phone } = setup()
    const app = open()
    await signIn(app)
    await app.trip(RIDE_ID).refresh()
    for (const step of ['en_route', 'on_site', 'on_board'] as const) {
      await app.outbox.add(RIDE_ID, { type: 'step', step })
      await settle()
      expect(shownTrip(app)?.status).toBe(STATUS[step])
    }
    await app.outbox.add(RIDE_ID, { type: 'step', step: 'completed' })
    await settle()
    expect(app.trip(RIDE_ID).get().data?.kind).toBe('closed')
    expect(phone.rides.data.has(`trip:${RIDE_ID}`)).toBe(false)
  })

  it('a step without a connection survives a restart, goes out once, and the saved trip follows', async () => {
    const { open, server } = setup()
    const app = open()
    await signIn(app)
    await app.trip(RIDE_ID).refresh()
    server.online = false
    await app.outbox.add(RIDE_ID, { type: 'step', step: 'en_route' })
    await settle()
    // Only an answer of the server moves the trip on.
    expect(shownTrip(app)?.status).toBe('assigned')
    expect(app.outbox.get().entries).toHaveLength(1)
    app.outbox.pause()

    const later = open()
    server.online = true
    await later.start()
    await settle()
    expect(server.log.filter(line => line.endsWith('/actions'))).toHaveLength(1)
    expect(later.outbox.get().entries).toEqual([])

    server.online = false
    const third = open()
    await third.start()
    await third.trip(RIDE_ID).refresh()
    expect(shownTrip(third)?.status).toBe('en_route')
  })

  it('a refused step is told and the trip is read again', async () => {
    const { open, server } = setup()
    const app = open()
    await signIn(app)
    await app.trip(RIDE_ID).refresh()
    server.trip = { ...server.trip, status: 'on_location', nextStep: 'on_board' }
    await app.outbox.add(RIDE_ID, { type: 'step', step: 'en_route' })
    await settle()
    expect(app.outbox.get().notices).toMatchObject([{ code: 'step_conflict' }])
    expect(shownTrip(app)?.status).toBe('on_location')
  })

  it('signing out leaves nothing on the phone but the install mark', async () => {
    const { open, phone, server } = setup()
    const app = open()
    await signIn(app)
    await app.trip(RIDE_ID).refresh()
    server.online = false
    await app.outbox.add(RIDE_ID, { type: 'step', step: 'en_route' })
    await settle()
    await app.session.signOut()
    await settle()
    expect([phone.secure.data.size, phone.rides.data.size]).toEqual([0, 0])
    expect([...phone.plain.data.keys()]).toEqual(['installed'])
    expect(app.trip(RIDE_ID).get().data).toBeNull()
    expect(app.upcoming.get().data).toBeNull()
  })

  it('a session closed by the server takes the rides and keeps the unsent step for the same driver', async () => {
    const { open, phone, server } = setup()
    const app = open()
    await signIn(app)
    server.online = false
    await app.outbox.add(RIDE_ID, { type: 'step', step: 'en_route' })
    await settle()
    server.online = true
    server.signedOut = true
    await app.returned()
    await settle()
    expect(app.session.get()).toEqual({ phase: 'signed_out', ended: true })
    expect(phone.rides.data.size).toBe(0)
    expect(server.trip.status).toBe('assigned')

    server.signedOut = false
    const form = app.signInForm()
    form.setEmail(EMAIL)
    await form.send()
    form.setCode('123456')
    await form.verify()
    await settle()
    expect(server.trip.status).toBe('en_route')
  })

  it('deletes a ride a day after its pickup, before anything is shown', async () => {
    const { open, phone, server } = setup()
    await signIn(open())
    server.online = false
    vi.setSystemTime(NOW + 26 * 3_600_000)
    await open().start()
    expect(phone.rides.data.size).toBe(0)
  })

  it('asks for an update when the server raises the oldest version, and takes it back', async () => {
    const { open, server } = setup()
    const app = open()
    await signIn(app)
    expect(app.outdated.get()).toBe(false)
    server.minimum = '1.0.1'
    await app.refresh()
    expect(app.outdated.get()).toBe(true)
    server.minimum = '1.0.0'
    await app.refresh()
    expect(app.outdated.get()).toBe(false)
  })
})
