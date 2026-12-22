// @vitest-environment node
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

/**
 * Phase 101 (101-05): the route that receives positions from the driver's phone.
 *
 * The doubles are the service client (an rpc function), the limiter, the writer of the exchange log, `after` (its
 * callbacks are kept and run by the case) and `fetch`, which plays Upstash and GNet. The relay and the sender are the
 * real modules. No request leaves the machine and no database is reached.
 */

const doubles = vi.hoisted(() => ({
  rpc: vi.fn(),
  createClient: vi.fn(),
  checkRateLimit: vi.fn(),
  getClientIp: vi.fn(),
  writeRow: vi.fn(),
  after: vi.fn(),
}))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: doubles.after }
})
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: doubles.createClient }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: doubles.checkRateLimit, getClientIp: doubles.getClientIp }))
vi.mock('@/lib/gnet-exchange-writer', () => ({ recordPositionExchange: doubles.writeRow }))

const UPSTASH = 'https://test.upstash.io'
const CORE_LOGIN = 'https://core.grdd.net/api/token'
const GATEWAY_LOGIN = 'https://api.grdd.net/Platform.svc/getToken2'
const LOCATION = 'https://location.grdd.net/api/GGPS.svc/saveGPScache'
const SHARED_TOKEN_KEY = 'prestigo:gnet:token'
// Digits, letters and dashes: the shape of a real token.
const GNET_TOKEN = 'abc123-def456-ghi789'

const TRIP_TOKEN = 'a0000004-0000-4000-8000-000000000004'
const ASSIGNMENT_ID = 'c4b8d2f6-51a3-4e09-8b7c-9f0e1d2a3b4c'
const BOOKING_ID = '6f1c2a9e-0b7d-4c53-9a41-2d8e7f3b5c10'
const TRANSACTION_ID = 'TX-9001'
const CLIENT_IP = '203.0.113.7'
const LAT = 50.087451
const LNG = 14.420671

const position = () => ({ lat: LAT, lng: LNG, accuracy: 12, ageMs: 800 })

type RpcAnswer = { data: unknown; error: { code?: string; message?: string } | null }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

/** What the gate (public.driver_position_report) answers in a case. */
let gate: (signal: AbortSignal) => Promise<RpcAnswer>
/** The abort signals put on the gate's database call. */
let gateSignals: AbortSignal[]
/** The callbacks handed to after(), not run until a case runs them. */
let scheduled: (() => unknown)[]
/** Every request of the case, and the status the location service answers. */
let requests: { url: string; init: RequestInit }[]
let locationStatus: number

const accepted = (renewAllowed = true): RpcAnswer => ({
  data: {
    status: 'accepted',
    reason: null,
    assignment_id: ASSIGNMENT_ID,
    booking_id: BOOKING_ID,
    transaction_id: TRANSACTION_ID,
    renew_allowed: renewAllowed,
  },
  error: null,
})

async function fakeFetch(input: unknown, init: RequestInit = {}): Promise<Response> {
  const url = String(input)
  requests.push({ url, init })
  if (url.startsWith(`${UPSTASH}/get/`)) {
    const key = decodeURIComponent(url.slice(`${UPSTASH}/get/`.length))
    return json({ result: key === SHARED_TOKEN_KEY ? GNET_TOKEN : null })
  }
  if (url === UPSTASH) return json({ result: 'OK' })
  if (url === GATEWAY_LOGIN) return json('Unauthorized')
  if (url === CORE_LOGIN) return json({ success: true, legacy: 'new123-new456-new789' })
  if (url === LOCATION) return json({ status: 'OK' }, locationStatus)
  throw new Error(`unexpected request ${url}`)
}

const gnetCalls = () => requests.filter((c) => !c.url.startsWith(UPSTASH))
const locationCalls = () => requests.filter((c) => c.url === LOCATION)
const loginCalls = () => requests.filter((c) => c.url === GATEWAY_LOGIN || c.url === CORE_LOGIN)

const gateCalls = () => doubles.rpc.mock.calls.filter(([name]) => name === 'driver_position_report')
const resultCalls = () => doubles.rpc.mock.calls.filter(([name]) => name === 'driver_position_result')

beforeEach(() => {
  vi.resetModules() // the token module keeps an in-memory copy
  gate = async () => accepted()
  gateSignals = []
  scheduled = []
  requests = []
  locationStatus = 200

  doubles.rpc.mockReset().mockImplementation((name: string) => ({
    // As the real builder: nothing runs until it is awaited, and the double is only awaitable through abortSignal.
    abortSignal: (signal: AbortSignal) => {
      if (name !== 'driver_position_report') {
        return Promise.resolve({
          data: { status: 'recorded', first_delivered: false, first_refused: false },
          error: null,
        })
      }
      gateSignals.push(signal)
      return gate(signal)
    },
  }))
  doubles.createClient.mockReset().mockImplementation(() => ({ rpc: doubles.rpc }))
  doubles.checkRateLimit.mockReset().mockResolvedValue({ allowed: true, remaining: 29, limit: 30 })
  doubles.getClientIp.mockReset().mockReturnValue(CLIENT_IP)
  doubles.writeRow.mockReset().mockResolvedValue(undefined)
  doubles.after.mockReset().mockImplementation((callback: () => unknown) => {
    scheduled.push(callback)
  })

  vi.stubGlobal('fetch', vi.fn(fakeFetch))
  vi.stubEnv('GNET_POSITION_SHARING', 'on')
  vi.stubEnv('GNET_UID', 'test-uid')
  vi.stubEnv('GNET_PW', 'test-pw')
  vi.stubEnv('UPSTASH_REDIS_REST_URL', UPSTASH)
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'test-upstash-token')
  vi.stubEnv('GNET_AUTH_URL', undefined)
  vi.stubEnv('GNET_CORE_TOKEN_URL', undefined)
  vi.stubEnv('GNET_LOCATION_URL', undefined)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const route = () => import('@/app/api/driver/trip/[token]/position/route')

async function post(body: unknown, options: { token?: string; headers?: Record<string, string> } = {}) {
  const token = options.token ?? TRIP_TOKEN
  const { POST } = await route()
  const request = new Request(`http://localhost/api/driver/trip/${token}/position`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...options.headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  return POST(request, { params: Promise.resolve({ token }) })
}

const runScheduled = async () => {
  for (const callback of scheduled) await callback()
}

const source = (file: string) => readFileSync(path.resolve(__dirname, '..', file), 'utf8')

// ── Task 1: one accepted position ───────────────────────────────────────────────

describe('the limiter key of the position route (D-17, A-08)', () => {
  it('is /api/driver/trip/position with 30, and the step taps keep their own 20', () => {
    const src = source('lib/rate-limit.ts')
    expect(src).toMatch(/['"]\/api\/driver\/trip\/position['"]\s*:\s*30\b/)
    expect(src).toMatch(/['"]\/api\/driver\/trip\/progress['"]\s*:\s*20\b/)
  })
})

describe('one accepted position: answered at once, relayed after the answer (D-19, D-22)', () => {
  it('asks the gate once, with an abort signal, schedules one relay and answers accepted and nothing else', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')

    const response = await post(position())

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'accepted' })
    expect(gateCalls()).toEqual([['driver_position_report', { p_trip_token: TRIP_TOKEN, p_kind: 'position' }]])
    const call = timeout.mock.calls.findIndex(([ms]) => ms === 2_000)
    expect(call).toBeGreaterThanOrEqual(0)
    expect(gateSignals).toHaveLength(1)
    expect(gateSignals[0]).toBe(timeout.mock.results[call].value)
    expect(scheduled).toHaveLength(1)
  })

  it('has sent nothing to GNet and recorded nothing while the relay has not run', async () => {
    await post(position())

    expect(gnetCalls()).toEqual([])
    expect(resultCalls()).toEqual([])
  })

  it('sends one position with the time the request arrived and records it for the assignment of the gate', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-23T10:00:00.900Z'))
    gate = async () => {
      vi.setSystemTime(new Date('2026-12-23T10:00:02.400Z'))
      return accepted()
    }

    await post(position())
    vi.setSystemTime(new Date('2026-12-23T10:00:03.900Z'))
    await runScheduled()

    expect(locationCalls()).toHaveLength(1)
    expect(JSON.parse(String(locationCalls()[0].init.body))).toEqual({
      transactionId: TRANSACTION_ID,
      latitude: LAT,
      longitude: LNG,
      locationDateTime: '2026-12-23T10:00:00Z',
    })
    expect(resultCalls()).toEqual([
      ['driver_position_result', { p_assignment_id: ASSIGNMENT_ID, p_delivered: true, p_error: null }],
    ])
  })

  it.each([
    [false, 0],
    [true, 1],
  ])('hands renew_allowed %s of the gate to the relay: %i sign-ins after a refused token', async (renew, logins) => {
    gate = async () => accepted(renew)
    locationStatus = 401
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await post(position())
    await runScheduled()

    // The Gateway address is asked first and gives no token; one sign-in of the account is the Core request.
    expect(requests.filter((c) => c.url === CORE_LOGIN)).toHaveLength(logins)
    if (logins === 0) expect(loginCalls()).toEqual([])
  })

  it('allows 20 seconds for the whole worst path', async () => {
    expect((await route()).maxDuration).toBe(20)
  })
})
