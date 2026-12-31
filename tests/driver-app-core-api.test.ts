/** Phase 105 plan 02: every answer of the driver API has one meaning in the app. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REQUEST_TIMEOUT_MS, createApi, type Api } from '@/apps/driver/src/core/api'
import type { FetchPort } from '@/apps/driver/src/core/ports'
import type { ApiResult } from '@/apps/driver/src/core/result'
import { RIDE_ID, tripAnswer } from './fixtures/driver-app/core'

const ACTION_ID = '33333333-3333-4333-8333-333333333333'
const envelope = { actionId: ACTION_ID, tapAgeMs: 0 }

function setup(status = 200, body: unknown = {}, headers: Record<string, string> = {}) {
  const fetch = vi.fn<FetchPort>(async () => ({
    status,
    headers: new Headers(headers),
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  }))
  const onUnauthorized = vi.fn()
  const onMinimumVersion = vi.fn()
  const api = createApi({
    fetch,
    baseUrl: 'https://site.example/',
    client: { platform: 'android', appVersion: '1.2.3', buildNumber: '7' },
    token: () => 'token-now',
    onUnauthorized,
    onMinimumVersion,
  })
  return { api, fetch, onUnauthorized, onMinimumVersion }
}

const me = {
  name: 'Example Driver', phone: null, email: 'driver@example.com', vehicle: null, plate: null,
  ridesCompleted: 0, offersAcceptedPercent: null,
}
const past = { month: '2027-01', monthLabel: 'January 2027', groups: [], feeTotalLabel: null, hasEarlier: false, hasLater: false }

type Route = [name: string, run: (api: Api) => Promise<ApiResult<unknown>>, method: string, path: string, good: unknown, signedIn: boolean]
const ROUTES: Route[] = [
  ['requestCode', api => api.requestCode('a@example.com'), 'POST', '/auth/request-code', { ok: true }, false],
  ['verifyCode', api => api.verifyCode('a@example.com', '123456'), 'POST', '/auth/verify', { token: 't', expiresAt: 'x' }, false],
  ['signOut', api => api.signOut('token-now'), 'POST', '/auth/sign-out', { ok: true }, true],
  ['meta', api => api.meta(), 'GET', '/meta', { apiVersion: 'v1', minAppVersion: { ios: '1.0.0', android: '1.0.0' } }, false],
  ['me', api => api.me(), 'GET', '/me', me, true],
  ['help', api => api.help(null), 'GET', '/help', { enabled: false }, true],
  ['help about a ride', api => api.help(RIDE_ID), 'GET', `/help?assignmentId=${RIDE_ID}`, { enabled: false }, true],
  ['offers', api => api.offers(), 'GET', '/offers', { offers: [] }, true],
  ['ridesUpcoming', api => api.ridesUpcoming(), 'GET', '/rides', { groups: [] }, true],
  ['ridesPast', api => api.ridesPast('2027-01'), 'GET', '/rides?view=past&month=2027-01', past, true],
  ['trip', api => api.trip(RIDE_ID), 'GET', `/trips/${RIDE_ID}`, tripAnswer(), true],
  ['tripAction', api => api.tripAction(RIDE_ID, { type: 'confirm_cash', ...envelope }), 'POST', `/trips/${RIDE_ID}/actions`, { ok: true }, true],
  ['respond', api => api.respond(RIDE_ID, { action: 'accepted', ...envelope }), 'POST', `/offers/${RIDE_ID}/respond`, { ok: true }, true],
  ['position', api => api.position(RIDE_ID, { state: 'denied' }), 'POST', `/trips/${RIDE_ID}/position`, { status: 'wait' }, true],
  ['registerDevice', api => api.registerDevice({ platform: 'ios', appVersion: '1.0.0', buildNumber: '5', pushToken: null }), 'PUT', '/device', { ok: true }, true],
  ['alertSeen', api => api.alertSeen({ via: 'opened', alertId: ACTION_ID }), 'POST', '/alerts/seen', { ok: true }, true],
]

describe('the routes', () => {
  it.each(ROUTES)('%s: a good answer', async (_name, run, method, path, good, signedIn) => {
    const { api, fetch } = setup(200, good)
    expect(await run(api)).toEqual({ kind: 'ok', data: good })
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe(`https://site.example/api/driver/v1${path}`)
    expect(init.method).toBe(method)
    expect(init.redirect).toBe('error')
    expect(init.headers.Authorization).toBe(signedIn ? 'Bearer token-now' : undefined)
    expect(init.headers).toMatchObject({
      'x-prestigo-app-platform': 'android', 'x-prestigo-app-version': '1.2.3', 'x-prestigo-app-build': '7',
    })
  })

  it.each(ROUTES)('%s: a refusal keeps its word and its body', async (_name, run) => {
    const { api } = setup(400, { error: 'some_word', status: 'x' })
    expect(await run(api)).toEqual({ kind: 'refused', status: 400, code: 'some_word', body: { error: 'some_word', status: 'x' } })
  })

  it('asks for the current month of past rides without a month', async () => {
    const { api, fetch } = setup(200, past)
    await api.ridesPast(null)
    expect(fetch.mock.calls[0][0]).toBe('https://site.example/api/driver/v1/rides?view=past')
  })
})

describe('busy: ask again', () => {
  it.each([
    ['a limit', 429, { error: 'rate_limited' }, true],
    ['a fault', 503, { error: 'unavailable' }, false],
    ['an action in progress', 409, { error: 'in_progress' }, false],
    ['a page instead of JSON', 200, '<html></html>', false],
    ['a good status with another form', 200, { groups: 'none' }, false],
    ['a page of a proxy with 404', 404, '<html></html>', false],
    ['a page of a proxy with 401', 401, '<html></html>', false],
    ['a redirect that got through', 302, '', false],
  ])('%s', async (_name, status, body, limited) => {
    const { api, onUnauthorized } = setup(status, body)
    expect(await api.ridesUpcoming()).toEqual({ kind: 'busy', limited, retryAfterMs: null })
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('reads Retry-After in seconds, and no other form', async () => {
    expect(await setup(429, { error: 'x' }, { 'Retry-After': '2' }).api.me()).toMatchObject({ retryAfterMs: 2000 })
    expect(await setup(429, { error: 'x' }, { 'Retry-After': 'Wed, 01 Jan 2027' }).api.me()).toMatchObject({ retryAfterMs: null })
  })
})

describe('no answer', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('a failed request is offline', async () => {
    const { api, fetch } = setup()
    fetch.mockRejectedValue(new Error('network'))
    expect(await api.me()).toEqual({ kind: 'offline' })
  })

  it('gives up after 15 seconds, even when the network ignores the abort', async () => {
    const { api, fetch } = setup()
    fetch.mockImplementation(() => new Promise(() => undefined))
    const answer = api.me()
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)
    expect(await answer).toEqual({ kind: 'offline' })
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a body that never ends is offline too', async () => {
    const { api, fetch } = setup()
    fetch.mockResolvedValue({ status: 200, headers: new Headers(), text: () => new Promise(() => undefined) })
    const answer = api.me()
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)
    expect(await answer).toEqual({ kind: 'offline' })
  })
})

describe('session and version', () => {
  it('reports the token that was refused', async () => {
    const { api, onUnauthorized } = setup(401, { error: 'unauthorized' })
    expect(await api.me()).toMatchObject({ kind: 'refused', status: 401 })
    expect(onUnauthorized).toHaveBeenCalledExactlyOnceWith('token-now')
  })

  it('a 401 for a request without a token ends nothing', async () => {
    const { api, onUnauthorized } = setup(401, { error: 'unauthorized' })
    await api.requestCode('a@example.com')
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('reads the oldest supported version from good answers and refusals', async () => {
    const headers = { 'x-prestigo-min-app-ios': '9.0.0', 'x-prestigo-min-app-android': '1.4.0' }
    for (const status of [200, 401, 503]) {
      const { api, onMinimumVersion } = setup(status, { error: 'x' }, headers)
      await api.me()
      expect(onMinimumVersion).toHaveBeenCalledExactlyOnceWith('1.4.0')
    }
  })
})

describe('the address', () => {
  it.each(['http://site.example', 'https://site.example/path', 'https://user@site.example', '', 'site.example'])(
    'refuses %s without repeating it',
    baseUrl => {
      const make = () =>
        createApi({ fetch: vi.fn(), baseUrl, client: null, token: () => null, onUnauthorized: vi.fn(), onMinimumVersion: vi.fn() })
      expect(make).toThrow(/^PD-API-ADDRESS$/)
    },
  )
})
