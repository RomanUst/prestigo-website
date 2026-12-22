// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

/**
 * Phase 101 (101-03): the rules of a driver position and the bounded sender to GNet's location service.
 *
 * The token module is NOT mocked: `fetch` is the only double. It plays Upstash (a small key store), the two GNet
 * login addresses (with every request counted) and the location service, so the number of sign-ins a position call
 * causes is what the real module would do. No request leaves the machine.
 */

const UPSTASH = 'https://test.upstash.io'
const GATEWAY_LOGIN = 'https://api.grdd.net/Platform.svc/getToken2'
const CORE_LOGIN = 'https://core.grdd.net/api/token'
const LOCATION = 'https://location.grdd.net/api/GGPS.svc/saveGPScache'

const SHARED_TOKEN_KEY = 'prestigo:gnet:token'

// Digits, letters and dashes: the shape of a real token.
const TOKEN = 'abc123-def456-ghi789'

const LAT = 50.087451
const LNG = 14.420671
const RECEIVED_AT = new Date('2026-12-23T10:15:30.789Z')
const INPUT = { transactionId: 'TX-9001', lat: LAT, lng: LNG, receivedAt: RECEIVED_AT, renewAllowed: false }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

interface Call {
  url: string
  init: RequestInit
}

type Answer = (init: RequestInit) => Response | Promise<Response>

function createWorld() {
  const kv = new Map<string, { value: string; expiresAt: number | null }>()
  const calls: Call[] = []

  const read = (key: string): string | null => {
    const entry = kv.get(key)
    if (!entry) return null
    if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      kv.delete(key)
      return null
    }
    return entry.value
  }

  const world = {
    kv,
    calls,
    read,
    put(key: string, value: string) {
      kv.set(key, { value, expiresAt: null })
    },

    // Production: the Gateway login gives no token and the Core `legacy` token is used.
    gateway: (() => json('Unauthorized')) as Answer,
    core: (() => json({ success: true, legacy: TOKEN })) as Answer,
    location: (() => json({ status: 'OK' })) as Answer,

    /** Replaces one Upstash command when it returns a value; undefined means "answer as usual". */
    upstash: (_command: unknown[], _init: RequestInit): Response | Promise<Response> | undefined => undefined,

    fetch: async (input: unknown, init: RequestInit = {}): Promise<Response> => {
      const url = String(input)
      calls.push({ url, init })
      if (url.startsWith(`${UPSTASH}/get/`)) {
        const key = decodeURIComponent(url.slice(`${UPSTASH}/get/`.length))
        return (await world.upstash(['GET', key], init)) ?? json({ result: read(key) })
      }
      if (url === UPSTASH) {
        const command = JSON.parse(String(init.body)) as unknown[]
        const replaced = await world.upstash(command, init)
        if (replaced) return replaced
        const [name, key, value, ...flags] = command as [string, string, string, ...unknown[]]
        if (name !== 'SET') return json({ error: `unexpected command ${name}` }, 400)
        if (flags.includes('NX') && read(key) !== null) return json({ result: null })
        const ex = flags.indexOf('EX')
        const px = flags.indexOf('PX')
        const ttlMs = ex >= 0 ? Number(flags[ex + 1]) * 1000 : px >= 0 ? Number(flags[px + 1]) : null
        kv.set(key, { value: String(value), expiresAt: ttlMs === null ? null : Date.now() + ttlMs })
        return json({ result: 'OK' })
      }
      if (url === GATEWAY_LOGIN) return world.gateway(init)
      if (url === CORE_LOGIN) return world.core(init)
      if (url.startsWith('https://')) return world.location(init)
      throw new Error(`unexpected request ${url}`)
    },

    /** Requests to anything that belongs to GNet: the two logins and the location service. */
    gnetCalls: () => calls.filter((c) => !c.url.startsWith(UPSTASH)),
    loginCalls: () => calls.filter((c) => c.url === GATEWAY_LOGIN || c.url === CORE_LOGIN),
    coreCalls: () => calls.filter((c) => c.url === CORE_LOGIN),
    locationCalls: () => calls.filter((c) => c.url === LOCATION),
    /** Upstash commands as they were sent, a GET read back from its address. */
    commands: (): unknown[][] =>
      calls
        .filter((c) => c.url.startsWith(UPSTASH))
        .map((c) =>
          c.url === UPSTASH
            ? (JSON.parse(String(c.init.body)) as unknown[])
            : ['GET', decodeURIComponent(c.url.slice(`${UPSTASH}/get/`.length))],
        ),
  }
  return world
}

type World = ReturnType<typeof createWorld>
let world: World

beforeEach(() => {
  vi.resetModules() // the token module keeps an in-memory copy
  world = createWorld()
  vi.stubGlobal('fetch', vi.fn((input: unknown, init?: RequestInit) => world.fetch(input, init)))
  vi.stubEnv('GNET_UID', 'test-uid')
  vi.stubEnv('GNET_PW', 'test-pw')
  vi.stubEnv('UPSTASH_REDIS_REST_URL', UPSTASH)
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'test-upstash-token')
  vi.stubEnv('GNET_AUTH_URL', undefined)
  vi.stubEnv('GNET_CORE_TOKEN_URL', undefined)
  vi.stubEnv('GNET_LOCATION_URL', undefined)
  vi.stubEnv('GNET_POSITION_SHARING', undefined)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const rules = () => import('@/lib/gnet-position-rules')
const sender = () => import('@/lib/gnet-position')

// ── Task 1: the rules ───────────────────────────────────────────────────────────

describe('the switch (A-11, D-25)', () => {
  it.each(['on', ' on ', 'on\\n', '  on\\n'])('is ON for %j', async (value) => {
    vi.stubEnv('GNET_POSITION_SHARING', value)
    const { isGnetPositionEnabled } = await rules()
    expect(isGnetPositionEnabled()).toBe(true)
  })

  it.each([undefined, '', 'ON', 'On', 'true', '1', 'yes', 'off', 'on please', 'on\\nx'])(
    'is OFF for %j',
    async (value) => {
      vi.stubEnv('GNET_POSITION_SHARING', value)
      const { isGnetPositionEnabled } = await rules()
      expect(isGnetPositionEnabled()).toBe(false)
    },
  )
})

describe('the body of a position (D-16, A-02, A-03)', () => {
  const FIX = { lat: LAT, lng: LNG, accuracy: 12, ageMs: 1500 }

  it.each([
    ['a fix', FIX],
    ['the edges of the ranges', { lat: -90, lng: 180, accuracy: 0, ageMs: 0 }],
    ['the other edges', { lat: 90, lng: -180, accuracy: 1000, ageMs: 60_000 }],
    ['the permission was refused', { state: 'denied' }],
    ['the phone has no position', { state: 'unavailable' }],
  ])('accepts %s', async (_name, body) => {
    const { positionBodySchema } = await rules()
    const parsed = positionBodySchema.safeParse(body)
    expect(parsed.success).toBe(true)
    expect(parsed.data).toEqual(body)
  })

  it.each([
    ['an extra key on a fix', { ...FIX, speed: 3 }],
    ['an extra key on a state', { state: 'denied', reason: 'x' }],
    ['both shapes mixed', { ...FIX, state: 'denied' }],
    ['a zero latitude', { ...FIX, lat: 0 }],
    ['a zero longitude', { ...FIX, lng: 0 }],
    ['latitude 90.1', { ...FIX, lat: 90.1 }],
    ['longitude -180.1', { ...FIX, lng: -180.1 }],
    ['an infinite latitude', { ...FIX, lat: Infinity }],
    ['a NaN longitude', { ...FIX, lng: NaN }],
    ['an infinite accuracy', { ...FIX, accuracy: Infinity }],
    ['a numeric string', { ...FIX, lat: '50.1' }],
    ['accuracy -1', { ...FIX, accuracy: -1 }],
    ['accuracy 1000.1', { ...FIX, accuracy: 1000.1 }],
    ['age -1', { ...FIX, ageMs: -1 }],
    ['age 60001', { ...FIX, ageMs: 60_001 }],
    ['age 1.5', { ...FIX, ageMs: 1.5 }],
    ['a missing age', { lat: LAT, lng: LNG, accuracy: 12 }],
    ['the state sharing', { state: 'sharing' }],
    ['an empty object', {}],
    ['an array', [LAT, LNG, 12, 0]],
    ['null', null],
  ])('refuses %s', async (_name, body) => {
    const { positionBodySchema } = await rules()
    expect(positionBodySchema.safeParse(body).success).toBe(false)
  })

  it('isUsableFix passes exactly the bounds of the schema', async () => {
    const { isUsableFix, positionBodySchema } = await rules()
    const values = {
      lat: [LAT, -90, 90, 90.1, -90.1, 0, Infinity, NaN],
      lng: [LNG, -180, 180, 180.1, -180.1, 0, Infinity, NaN],
      accuracy: [12, 0, 1000, 1000.1, -1, Infinity, NaN],
    }
    const base = { lat: LAT, lng: LNG, accuracy: 12 }
    for (const [key, list] of Object.entries(values)) {
      for (const value of list) {
        const fix = { ...base, [key]: value }
        expect([key, value, isUsableFix(fix)]).toEqual([
          key,
          value,
          positionBodySchema.safeParse({ ...fix, ageMs: 0 }).success,
        ])
      }
    }
    expect(isUsableFix(base)).toBe(true)
    expect(isUsableFix({ ...base, lat: 0 })).toBe(false)
  })

  it('the window statuses are en_route and on_location only', async () => {
    const { isPositionWindowStatus } = await rules()
    expect(isPositionWindowStatus('en_route')).toBe(true)
    expect(isPositionWindowStatus('on_location')).toBe(true)
    for (const other of ['assigned', 'confirmed', 'passenger_on_board', 'completed', 'cancelled', 'EN_ROUTE', '', null, undefined]) {
      expect(isPositionWindowStatus(other)).toBe(false)
    }
  })

  it('exports the numbers the phone needs and the answer words', async () => {
    const mod = await rules()
    expect(mod.POSITION_SEND_INTERVAL_MS).toBe(30_000)
    expect(mod.POSITION_SEND_JITTER_MS).toBe(3_000)
    expect(mod.POSITION_FRESH_FIX_AGE_MS).toBe(20_000)
    expect(mod.POSITION_MAX_FIX_AGE_MS).toBe(60_000)
    expect(mod.POSITION_MAX_ACCURACY_M).toBe(1000)
    expect([...mod.POSITION_ANSWERS]).toEqual(['accepted', 'wait', 'closed', 'unavailable'])
  })
})

describe('the body on the wire (D-21, D-22, A-04)', () => {
  it('has exactly four keys, numbers, and the server time in UTC without milliseconds', async () => {
    const { buildPositionWireBody } = await rules()
    const body = buildPositionWireBody(INPUT)
    expect(Object.keys(body).sort()).toEqual(['latitude', 'locationDateTime', 'longitude', 'transactionId'])
    expect(body).toEqual({
      transactionId: 'TX-9001',
      latitude: LAT,
      longitude: LNG,
      locationDateTime: '2026-12-23T10:15:30Z',
    })
  })
})

// ── Task 1: one position with the cached token ──────────────────────────────────

describe('sendPosition with the shared token in the cache (D-19, D-20)', () => {
  beforeEach(() => world.put(SHARED_TOKEN_KEY, TOKEN))

  it('makes exactly one request to GNet, the documented one, and signs in nowhere', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const { sendPosition } = await sender()
    const { buildPositionWireBody } = await rules()

    const result = await sendPosition(INPUT)

    expect(result).toEqual({
      delivered: true,
      httpStatus: 200,
      startedAt: expect.any(Date),
      renewed: false,
      answerText: '{"status":"OK"}',
    })
    expect(world.gnetCalls()).toHaveLength(1)
    const [request] = world.gnetCalls()
    expect(request.url).toBe(LOCATION)
    expect(request.init.method).toBe('POST')
    expect(request.init.headers).toEqual({ token: TOKEN, 'Content-Type': 'application/json' })
    expect(JSON.parse(String(request.init.body))).toEqual(buildPositionWireBody(INPUT))
    expect(request.init.cache).toBe('no-store')
    expect(request.init.signal).toBeInstanceOf(AbortSignal)
    expect(timeout).toHaveBeenCalledWith(3000)
    expect(world.loginCalls()).toHaveLength(0)
    // One cache read and nothing written.
    expect(world.commands()).toEqual([['GET', SHARED_TOKEN_KEY]])
  })

  it.each(['ok', 'Ok'])('takes the status %j as a delivery', async (status) => {
    world.location = () => json({ status })
    const { sendPosition } = await sender()
    expect((await sendPosition(INPUT)).delivered).toBe(true)
  })

  it.each([
    ['an error object', '{"error":"nope"}'],
    ['another status', '{"status":"FAILED"}'],
    ['a status that is not text', '{"status":true}'],
    ['a bare string', '"OK"'],
    ['an array', '[{"status":"OK"}]'],
    ['null', 'null'],
    ['not JSON', 'OK'],
    ['an empty body', ''],
  ])('a 200 with %s is not a delivery', async (_name, text) => {
    world.location = () => new Response(text, { status: 200 })
    const { sendPosition } = await sender()
    const result = await sendPosition(INPUT)
    expect(result).toMatchObject({ delivered: false, code: 'bad_answer', httpStatus: 200, renewed: false })
  })

  it('GNET_LOCATION_URL replaces the base, without its trailing slash', async () => {
    vi.stubEnv('GNET_LOCATION_URL', ' https://location.test.example/api/GGPS.svc/\\n')
    const { sendPosition } = await sender()
    expect((await sendPosition(INPUT)).delivered).toBe(true)
    expect(world.gnetCalls().map((c) => c.url)).toEqual(['https://location.test.example/api/GGPS.svc/saveGPScache'])
  })

  it.each(['http://location.grdd.net/api/GGPS.svc', 'location.grdd.net/api/GGPS.svc', ''])(
    'a base of %j makes no request at all and ends as config',
    async (base) => {
      vi.stubEnv('GNET_LOCATION_URL', base)
      const { sendPosition } = await sender()
      const result = await sendPosition(INPUT)
      expect(result).toMatchObject({ delivered: false, code: 'config', httpStatus: null, renewed: false, answerText: null })
      expect(world.calls).toHaveLength(0)
    },
  )
})
