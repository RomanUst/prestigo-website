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
  // No content-length is added: as built here, a request declares none unless the case passes one.
  const init = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...options.headers },
    body: typeof body === 'string' || body instanceof ReadableStream ? body : JSON.stringify(body),
    // A body that is a stream needs this; it changes nothing for a text body.
    duplex: 'half',
  }
  const request = new Request(`http://localhost/api/driver/trip/${token}/position`, init as RequestInit)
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

// ── Task 2: the guards, every answer code and the isolation from the steps ──────

const GATE_REASONS = [
  'bad_kind',
  'not_driver',
  'not_gnet',
  'exchange_closed',
  'outside_window',
  'later_planned',
  'en_route_pending',
  'paced',
]
/** Nothing of the request and nothing of the gate's answer but its status word may leave the route. */
const SECRETS = [String(LAT), String(LNG), ASSIGNMENT_ID, BOOKING_ID, TRANSACTION_ID, ...GATE_REASONS]

/** Every console call of a case, as one text each, errors with their message and stack. */
let logLines: string[]

const captureConsole = () => {
  logLines = []
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logLines.push(
        args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : JSON.stringify(a) ?? String(a))).join(' '),
      )
    })
  }
}

/** Sends a body and reads the answer, after checking that the answer and the log lines carry no value. */
async function send(body: unknown, options: Parameters<typeof post>[1] = {}) {
  const response = await post(body, options)
  const text = await response.text()
  await runScheduled()
  expectNoValues(text, options.token ?? TRIP_TOKEN)
  return { status: response.status, body: JSON.parse(text) as unknown }
}

function expectNoValues(answer: string, token: string) {
  for (const secret of SECRETS) {
    expect(answer, secret).not.toContain(secret)
    for (const line of logLines) expect(line, secret).not.toContain(secret)
  }
  for (const line of logLines) expect(line).not.toContain(token)
}

const gateAnswers = (data: unknown) => {
  gate = async () => ({ data, error: null })
}
const gateFails = (code: string, message = `failed for ${TRANSACTION_ID} at ${LAT}, ${LNG}`) => {
  gate = async () => ({ data: null, error: { code, message } })
}

const nothingWasAsked = () => {
  expect(doubles.createClient).not.toHaveBeenCalled()
  expect(doubles.rpc).not.toHaveBeenCalled()
  expect(doubles.after).not.toHaveBeenCalled()
  expect(requests).toEqual([])
}

describe('the guards in front of the gate (D-15, D-16, D-17, D-25)', () => {
  beforeEach(captureConsole)

  it('refuses a body above 1000 bytes before anything else', async () => {
    const answer = await send(position(), { headers: { 'content-length': '1001' } })

    expect(answer).toEqual({ status: 413, body: { error: 'Payload too large' } })
    expect(doubles.checkRateLimit).not.toHaveBeenCalled()
    nothingWasAsked()
  })

  describe.each([
    ['not set', undefined],
    ['empty', ''],
    ['off', 'off'],
    ['ON in capitals', 'ON'],
    ['true', 'true'],
  ])('with the switch %s', (_name, value) => {
    it.each([
      ['a position', position()],
      ['a state report', { state: 'denied' }],
    ])('answers unavailable to %s and does nothing else', async (_what, body) => {
      vi.stubEnv('GNET_POSITION_SHARING', value)

      expect(await send(body)).toEqual({ status: 200, body: { status: 'unavailable' } })
      expect(doubles.checkRateLimit).not.toHaveBeenCalled()
      nothingWasAsked()
    })
  })

  it('answers 429 to a request over the limit of its own key, without a database call', async () => {
    doubles.checkRateLimit.mockResolvedValue({ allowed: false, remaining: 0, limit: 30 })

    expect(await send(position())).toEqual({ status: 429, body: { error: 'Too many requests' } })
    expect(doubles.checkRateLimit.mock.calls).toEqual([['/api/driver/trip/position', CLIENT_IP]])
    nothingWasAsked()
  })

  it('lets the request through when the limiter rejects', async () => {
    doubles.checkRateLimit.mockRejectedValue(new Error(`no limiter for ${LAT}`))

    expect(await send(position())).toEqual({ status: 200, body: { status: 'accepted' } })
    expect(gateCalls()).toHaveLength(1)
  })

  it('lets the request through when the limiter has not answered after 1.5 seconds, not before', async () => {
    vi.useFakeTimers()
    doubles.checkRateLimit.mockReturnValue(new Promise(() => {}))
    await route()

    const pending = post(position())
    await vi.advanceTimersByTimeAsync(1_499)
    expect(gateCalls()).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)

    expect(await (await pending).json()).toEqual({ status: 'accepted' })
    expect(gateCalls()).toHaveLength(1)
  })

  it.each(['not-a-uuid', '12345', `${TRIP_TOKEN}x`])('answers invalid_token to the token %s', async (token) => {
    expect(await send(position(), { token })).toEqual({ status: 400, body: { error: 'invalid_token' } })
    nothingWasAsked()
  })

  it('answers Invalid JSON to a body that is not JSON', async () => {
    expect(await send('{"lat": 50.087451,')).toEqual({ status: 400, body: { error: 'Invalid JSON' } })
    nothingWasAsked()
  })

  it.each<[string, unknown]>([
    ['an extra key', { ...position(), speed: 12 }],
    ['a clock time of the phone', { ...position(), at: '2026-12-23T10:00:00Z' }],
    ['a missing age', { lat: LAT, lng: LNG, accuracy: 12 }],
    ['lat 0', { ...position(), lat: 0 }],
    ['lng 0', { ...position(), lng: 0 }],
    ['lat out of range', { ...position(), lat: 90.5 }],
    ['a lat that is not finite', `{"lat":1e999,"lng":${LNG},"accuracy":12,"ageMs":800}`],
    ['a lat as a text', { ...position(), lat: String(LAT) }],
    ['accuracy 1001', { ...position(), accuracy: 1001 }],
    ['ageMs 60001', { ...position(), ageMs: 60001 }],
    ['both shapes mixed', { ...position(), state: 'denied' }],
    ['state sharing', { state: 'sharing' }],
    ['a state with an extra key', { state: 'denied', lat: LAT }],
    ['an empty object', {}],
    ['an array', [position()]],
    ['null', null],
  ])('answers Invalid payload to %s', async (_name, body) => {
    expect(await send(body)).toEqual({ status: 400, body: { error: 'Invalid payload' } })
    nothingWasAsked()
  })
})

/** A body that hands out its pieces only when asked, and keeps what happened to it. */
function chunked(pieces: string[], { end = true } = {}) {
  const seen = { pulled: 0, cancelled: false }
  const queue = [...pieces]
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const next = queue.shift()
        if (next !== undefined) {
          const bytes = new TextEncoder().encode(next)
          seen.pulled += bytes.byteLength
          controller.enqueue(bytes)
        } else if (end) controller.close()
        else return new Promise<void>(() => {}) // stays open and says nothing more
      },
      cancel() {
        seen.cancelled = true
      },
    },
    { highWaterMark: 0 },
  )
  return { stream, seen }
}

/** 40 000 bytes in pieces of 400: far above the cap, and finite, so that an uncapped read would end too. */
const oversized = () => chunked(Array.from({ length: 100 }, () => 'x'.repeat(400)))

/** A position body of exactly `bytes` bytes, with one key the schema does not know. */
const padded = (bytes: number) => {
  const empty = JSON.stringify({ ...position(), pad: '' }).length
  return JSON.stringify({ ...position(), pad: 'x'.repeat(bytes - empty) })
}

describe('the body is counted while it is read (S-WR-01, D-16, D-17, A-08)', () => {
  beforeEach(captureConsole)

  const TOO_LARGE = { status: 413, body: { error: 'Payload too large' } }

  // The platform may not hand the phone's content-length on: a request without it must not be refused for that.
  it('accepts a small valid body that declares no length', async () => {
    expect(await send(position())).toEqual({ status: 200, body: { status: 'accepted' } })
    expect(gateCalls()).toHaveLength(1)
  })

  it.each(['', 'abc', '-1', '1e3', '12.5', '1 2'])(
    'a declared length of "%s" refuses nothing by itself: the counted body decides',
    async (declared) => {
      const headers = { 'content-length': declared }

      expect(await send(position(), { headers })).toEqual({ status: 200, body: { status: 'accepted' } })
      expect(await send(oversized().stream, { headers })).toEqual(TOO_LARGE)
      expect(gateCalls()).toHaveLength(1)
    },
  )

  it.each<[string, Record<string, string>]>([
    ['no declared length', {}],
    ['a declared length of 500', { 'content-length': '500' }],
  ])('stops at the piece that passes 1000 bytes, with %s: 413 and the read cancelled', async (_name, headers) => {
    const { stream, seen } = oversized()

    expect(await send(stream, { headers })).toEqual(TOO_LARGE)
    expect(seen).toEqual({ pulled: 1200, cancelled: true })
    nothingWasAsked()
  })

  it.each<[string, Record<string, string>]>([
    ['no declared length', {}],
    ['a declared length of 100', { 'content-length': '100' }],
  ])('gives a body that never ends 2 seconds, not less, with %s: 408', async (_name, headers) => {
    vi.useFakeTimers()
    const { stream, seen } = chunked(['{"lat":'], { end: false })
    await route()

    let answered = false
    const pending = post(stream, { headers }).then((response) => {
      answered = true
      return response
    })
    await vi.advanceTimersByTimeAsync(1_999)
    expect(answered).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(answered).toBe(true)

    const response = await pending
    expect(response.status).toBe(408)
    const text = await response.text()
    expect(JSON.parse(text)).toEqual({ error: 'Request timeout' })
    expectNoValues(text, TRIP_TOKEN)
    expect(seen.cancelled).toBe(true)
    nothingWasAsked()
  })

  it('puts a body that arrives in three pieces together', async () => {
    const text = JSON.stringify(position())
    const { stream } = chunked([text.slice(0, 9), text.slice(9, 23), text.slice(23)])

    expect(await send(stream)).toEqual({ status: 200, body: { status: 'accepted' } })
    expect(JSON.parse(String(locationCalls()[0].init.body))).toMatchObject({ latitude: LAT, longitude: LNG })
  })

  it('reads a body of exactly 1000 bytes in full, and not one of 1001', async () => {
    expect(padded(1000)).toHaveLength(1000)

    expect(await send(padded(1000))).toEqual({ status: 400, body: { error: 'Invalid payload' } })
    expect(await send(padded(1001))).toEqual(TOO_LARGE)
    nothingWasAsked()
  })

  it('answers Invalid JSON to a request with no body', async () => {
    const answer = await send(undefined, { headers: { 'content-length': '0' } })

    expect(answer).toEqual({ status: 400, body: { error: 'Invalid JSON' } })
    nothingWasAsked()
  })

  it('answers Invalid JSON to a body whose read breaks off', async () => {
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error(`connection lost at ${LAT}`))
      },
    })

    expect(await send(stream)).toEqual({ status: 400, body: { error: 'Invalid JSON' } })
    nothingWasAsked()
  })

  it('reads nothing of the body while the switch is off', async () => {
    vi.stubEnv('GNET_POSITION_SHARING', 'off')
    const { stream, seen } = oversized()

    expect(await send(stream)).toEqual({ status: 200, body: { status: 'unavailable' } })
    expect(seen.pulled).toBe(0)
    nothingWasAsked()
  })

  it('the route has no unbounded read of the request', () => {
    expect(source('app/api/driver/trip/[token]/position/route.ts')).not.toMatch(
      /request\s*\.\s*(json|text|formData|arrayBuffer|blob)\s*\(/,
    )
  })
})

describe('what the gate answers, as the phone is told (D-18)', () => {
  beforeEach(captureConsole)

  const ids = { assignment_id: ASSIGNMENT_ID, booking_id: BOOKING_ID, transaction_id: TRANSACTION_ID }
  const table: [string, unknown, number, unknown][] = [
    ['noted', { status: 'noted' }, 200, { status: 'accepted' }],
    ['wait, EN_ROUTE pending', { status: 'wait', reason: 'en_route_pending' }, 200, { status: 'wait' }],
    ['wait, paced', { status: 'wait', reason: 'paced' }, 200, { status: 'wait' }],
    ['closed, not GNet', { status: 'closed', reason: 'not_gnet' }, 200, { status: 'closed' }],
    ['closed, exchange closed', { status: 'closed', reason: 'exchange_closed' }, 200, { status: 'closed' }],
    ['closed, outside the window', { status: 'closed', reason: 'outside_window' }, 200, { status: 'closed' }],
    ['closed, a later code planned', { status: 'closed', reason: 'later_planned' }, 200, { status: 'closed' }],
    ['refused, not the driver', { status: 'refused', reason: 'not_driver' }, 400, { error: 'invalid_token' }],
    ['refused, bad kind', { status: 'refused', reason: 'bad_kind' }, 400, { error: 'Invalid payload' }],
    ['refused, unknown reason', { status: 'refused', reason: 'other', ...ids }, 500, { error: 'update_failed' }],
    ['an unknown status', { status: 'something', ...ids }, 500, { error: 'update_failed' }],
    ['no answer at all', null, 500, { error: 'update_failed' }],
  ]

  it.each(table)('%s: a position gets its answer and relays nothing', async (_name, data, status, body) => {
    gateAnswers(data)

    expect(await send(position())).toEqual({ status, body })
    expect(doubles.after).not.toHaveBeenCalled()
    expect(gnetCalls()).toEqual([])
    expect(resultCalls()).toEqual([])
  })

  it('accepted: a position gets accepted and one relay is scheduled', async () => {
    expect(await send(position())).toEqual({ status: 200, body: { status: 'accepted' } })
    expect(doubles.after).toHaveBeenCalledTimes(1)
    expect(locationCalls()).toHaveLength(1)
  })

  describe.each(['denied', 'unavailable'])('a state report (%s)', (state) => {
    it.each<[string, unknown, number, unknown]>([['accepted', accepted().data, 200, { status: 'accepted' }], ...table])(
      'gate answer %s: the same answer table, and nothing is relayed',
      async (_name, data, status, body) => {
        gateAnswers(data)

        expect(await send({ state })).toEqual({ status, body })
        expect(gateCalls()).toEqual([['driver_position_report', { p_trip_token: TRIP_TOKEN, p_kind: state }]])
        expect(doubles.after).not.toHaveBeenCalled()
        expect(gnetCalls()).toEqual([])
      },
    )
  })
})

const BROKEN_IDS = ['assignment_id', 'booking_id', 'transaction_id'].flatMap((id) =>
  (
    [
      ['missing', undefined],
      ['an empty text', ''],
      ['null', null],
      ['a number', 9001],
    ] as const
  ).map(([kind, value]) => [id, kind, value] as const),
)

describe('an accepted answer must name its assignment, booking and reservation (S-IN-03, D-13, D-18, D-27)', () => {
  beforeEach(captureConsole)

  /** The accepted answer with one id broken; `undefined` takes the key away, as JSON from the database would. */
  const withBroken = (id: string, value: unknown) => {
    const data: Record<string, unknown> = { ...(accepted().data as Record<string, unknown>), [id]: value }
    if (value === undefined) delete data[id]
    return data
  }

  it('covers three ids in four broken kinds', () => {
    expect(BROKEN_IDS).toHaveLength(12)
  })

  it.each(BROKEN_IDS)('%s %s: a position is answered unavailable and nothing is relayed', async (id, _kind, value) => {
    gateAnswers(withBroken(id, value))

    expect(await send(position())).toEqual({ status: 200, body: { status: 'unavailable' } })
    expect(doubles.after).not.toHaveBeenCalled()
    expect(requests).toEqual([]) // nothing at GNet and nothing at Upstash
    expect(resultCalls()).toEqual([])
    expect(logLines).toEqual(['"[driver/position] report failed code=bad_answer"'])
  })

  it.each(['denied', 'unavailable'])('a state report (%s) needs no id: accepted, as before', async (state) => {
    gateAnswers({ status: 'accepted' })

    expect(await send({ state })).toEqual({ status: 200, body: { status: 'accepted' } })
    expect(doubles.after).not.toHaveBeenCalled()
    expect(logLines).toEqual([])
  })
})

describe('a database that fails or is slow (A-09, D-25, A-08)', () => {
  beforeEach(captureConsole)

  it.each(['PGRST202', '42883'])('answers unavailable while the function is not live (%s)', async (code) => {
    gateFails(code)

    expect(await send(position())).toEqual({ status: 200, body: { status: 'unavailable' } })
    expect(doubles.after).not.toHaveBeenCalled()
  })

  it('answers wait after a lock wait over 1 second', async () => {
    gateFails('55P03')

    expect(await send(position())).toEqual({ status: 200, body: { status: 'wait' } })
    expect(doubles.after).not.toHaveBeenCalled()
  })

  it('answers wait when the database call was aborted', async () => {
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort())
    gateFails('', 'AbortError: This operation was aborted')

    expect(await send(position())).toEqual({ status: 200, body: { status: 'wait' } })
    expect(doubles.after).not.toHaveBeenCalled()
  })

  it('answers wait when the database has not answered after 2 seconds, not before', async () => {
    vi.useFakeTimers()
    gate = () => new Promise(() => {})
    await route()

    let answered = false
    const pending = post(position()).then((response) => {
      answered = true
      return response
    })
    await vi.advanceTimersByTimeAsync(1_999)
    expect(answered).toBe(false)
    await vi.advanceTimersByTimeAsync(1)

    const response = await pending
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(JSON.parse(text)).toEqual({ status: 'wait' })
    expectNoValues(text, TRIP_TOKEN)
    expect(doubles.after).not.toHaveBeenCalled()
  })

  it.each(['23505', 'PGRST301', ''])('answers update_failed to another database error (code "%s")', async (code) => {
    gateFails(code)

    expect(await send(position())).toEqual({ status: 500, body: { error: 'update_failed' } })
    expect(doubles.after).not.toHaveBeenCalled()
    expect(logLines).toEqual([expect.stringContaining(`[driver/position] report failed code=${code || 'unknown'}`)])
  })

  it('answers update_failed when the call itself throws, and logs no message of it', async () => {
    gate = async () => {
      throw new Error(`no database for ${TRIP_TOKEN} at ${LAT}`)
    }

    expect(await send(position())).toEqual({ status: 500, body: { error: 'update_failed' } })
    expect(logLines).toEqual([expect.stringContaining('[driver/position] report failed code=exception')])
  })

  it('still answers accepted when the relay cannot be scheduled, and logs one code', async () => {
    doubles.after.mockImplementation(() => {
      throw new Error(`after() outside a request, ${TRANSACTION_ID}`)
    })

    expect(await send(position())).toEqual({ status: 200, body: { status: 'accepted' } })
    expect(logLines).toEqual([expect.stringContaining('[driver/position] schedule failed')])
    expect(gnetCalls()).toEqual([])
  })
})

describe('source gates: positions and steps stay apart (D-08, D-14, D-32)', () => {
  const imports = (file: string) =>
    [...source(file).matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1])

  it.each(['app/api/driver/trip/[token]/progress/route.ts', 'lib/driver-trip-step.ts'])(
    '%s imports no position module',
    (file) => {
      expect(imports(file).length).toBeGreaterThan(0)
      expect(imports(file).filter((spec) => spec.includes('gnet-position'))).toEqual([])
    },
  )

  it('the position route imports the relay and the rules, and no log, client, token or push module', () => {
    const specifiers = imports('app/api/driver/trip/[token]/position/route.ts')

    expect(specifiers).toEqual(expect.arrayContaining(['@/lib/gnet-position', '@/lib/gnet-position-rules']))
    expect(specifiers.filter((s) => /gnet-exchange|gnet-client|gnet-token|gnet-push/.test(s))).toEqual([])
  })

  it('the position route never reads the test flag', () => {
    expect(source('app/api/driver/trip/[token]/position/route.ts')).not.toMatch(/is_?test/i)
  })
})
