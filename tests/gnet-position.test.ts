// @vitest-environment node
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

/**
 * Phase 101 (101-03): the rules of a driver position and the bounded sender to GNet's location service.
 *
 * The token module is NOT mocked: `fetch` is the only double. It plays Upstash (a small key store), the two GNet
 * login addresses (with every request counted) and the location service, so the number of sign-ins a position call
 * causes is what the real module would do. No request leaves the machine.
 *
 * The relay (101-14) adds two doubles of its own, which the sender never touches: the service client, with an rpc
 * function, and the writer of the exchange log. No database is reached.
 */

const relayDoubles = vi.hoisted(() => ({ rpc: vi.fn(), createClient: vi.fn(), writeRow: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: relayDoubles.createClient }))
vi.mock('@/lib/gnet-exchange-writer', () => ({ recordPositionExchange: relayDoubles.writeRow }))

const UPSTASH = 'https://test.upstash.io'
const GATEWAY_LOGIN = 'https://api.grdd.net/Platform.svc/getToken2'
const CORE_LOGIN = 'https://core.grdd.net/api/token'
const LOCATION = 'https://location.grdd.net/api/GGPS.svc/saveGPScache'

const SHARED_TOKEN_KEY = 'prestigo:gnet:token'
const SLOT_KEY = 'prestigo:gnet:position:slot'

// Digits, letters and dashes: the shape of a real token.
const TOKEN = 'abc123-def456-ghi789'

const LAT = 50.087451
const LNG = 14.420671
/** A position as the caller hands it over. Received "now": a send must not depend on the day the tests run. */
const position = () => ({ transactionId: 'TX-9001', lat: LAT, lng: LNG, receivedAt: new Date(), renewAllowed: false })
let INPUT: ReturnType<typeof position>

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

    /**
     * The account slot of a send is answered OK by default, so that positions sent right after each other are not
     * dropped. A case about the slot itself sets this to false and gets the real SET NX PX of the key store.
     */
    slotFree: true,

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
        if (key === SLOT_KEY && world.slotFree) return json({ result: 'OK' })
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
  INPUT = position()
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
    const body = buildPositionWireBody({ ...INPUT, receivedAt: new Date('2026-12-23T10:15:30.789Z') })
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
      unauthorized: false,
      answerText: '{"status":"OK"}',
    })
    expect(world.gnetCalls()).toHaveLength(1)
    const [request] = world.gnetCalls()
    expect(request.url).toBe(LOCATION)
    expect(request.init.method).toBe('POST')
    expect(request.init.headers).toEqual({ token: TOKEN, 'Content-Type': 'application/json' })
    expect(JSON.parse(String(request.init.body))).toEqual(buildPositionWireBody(INPUT))
    expect(request.init.cache).toBe('no-store')
    // 101-16: the token and the coordinates go to the configured host only.
    expect(request.init.redirect).toBe('manual')
    expect(request.init.signal).toBeInstanceOf(AbortSignal)
    expect(timeout).toHaveBeenCalledWith(3000)
    expect(world.loginCalls()).toHaveLength(0)
    // One cache read, the slot and nothing else written.
    expect(world.commands()).toEqual([['GET', SHARED_TOKEN_KEY], SLOT_COMMAND])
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

// ── Task 2: no cached token, the account-wide guard (A-15) and the deadline ─────

const GUARD_KEY = 'prestigo:gnet:position:login'

/** The guard commands that were sent. */
const guardCommands = () => world.commands().filter((c) => c[1] === GUARD_KEY)

/** Nothing was ever removed from the key store: no command but GET and SET was sent. */
function expectNothingRemoved() {
  expect([...new Set(world.commands().map((c) => c[0]))].filter((name) => name !== 'GET' && name !== 'SET')).toEqual([])
}

/** Never answers, but gives up when the caller's cut-off fires, as fetch does. */
const hangUntilAborted = (init: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
  })

/** A login answer the test releases by hand. */
function heldLogin() {
  let release!: (response: Response) => void
  const answer = new Promise<Response>((resolve) => {
    release = resolve
  })
  return { answer: () => answer, release }
}

describe('sendPosition with no cached token (A-15)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
  })

  it('takes the guard with one SET NX EX 900, signs in once and delivers', async () => {
    const { sendPosition } = await sender()

    const result = await sendPosition(INPUT)

    expect(result).toMatchObject({ delivered: true, httpStatus: 200, renewed: true })
    expect(guardCommands()).toEqual([['SET', GUARD_KEY, expect.any(String), 'NX', 'EX', 900]])
    // One sign-in: a Gateway request that gives no token, then the Core login.
    expect(world.loginCalls().map((c) => c.url)).toEqual([GATEWAY_LOGIN, CORE_LOGIN])
    expect(world.locationCalls()).toHaveLength(1)
    expect((world.locationCalls()[0].init.headers as Record<string, string>).token).toBe(TOKEN)
    expect(world.read(SHARED_TOKEN_KEY)).toBe(TOKEN)
    expectNothingRemoved()
  })

  it('the guard is taken before the sign-in', async () => {
    const { sendPosition } = await sender()
    await sendPosition(INPUT)
    const order = world.calls.map((c) => (c.url === UPSTASH ? (JSON.parse(String(c.init.body)) as string[])[1] : c.url))
    expect(order.indexOf(GUARD_KEY)).toBeGreaterThanOrEqual(0)
    expect(order.indexOf(GUARD_KEY)).toBeLessThan(order.indexOf(GATEWAY_LOGIN))
  })

  it('does not sign in when the guard is already taken', async () => {
    world.put(GUARD_KEY, '1')
    const { sendPosition } = await sender()

    const result = await sendPosition(INPUT)

    expect(result).toMatchObject({ delivered: false, code: 'token_wait', httpStatus: null, renewed: false, answerText: null })
    expect(world.gnetCalls()).toHaveLength(0)
    expect(guardCommands()).toHaveLength(1)
  })

  const onGuard = (answer: (init: RequestInit) => Response | Promise<Response>) => () => {
    world.upstash = (command, init) => (command[1] === GUARD_KEY ? answer(init) : undefined)
  }

  it.each([
    ['the guard command fails', onGuard(() => Promise.reject(new TypeError('fetch failed')))],
    ['Upstash answers not ok', onGuard(() => json({ result: 'OK' }, 500))],
    ['Upstash answers with an error', onGuard(() => json({ error: 'ERR max requests limit exceeded' }))],
    ['the answer is not JSON', onGuard(() => new Response('<html>', { status: 200 }))],
  ] as [string, () => void][])('does not sign in when %s', async (_name, arrange) => {
    arrange()
    const { sendPosition } = await sender()

    const result = await sendPosition(INPUT)

    expect(result).toMatchObject({ delivered: false, code: 'token_wait', httpStatus: null, renewed: false })
    expect(world.gnetCalls()).toHaveLength(0)
  })

  it('neither signs in nor sends when Upstash is not configured: there is no guard', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', undefined)
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', undefined)
    const { sendPosition } = await sender()

    const result = await sendPosition(INPUT)

    expect(result).toMatchObject({ delivered: false, code: 'token_wait', httpStatus: null, renewed: false })
    expect(world.calls).toHaveLength(0)
  })

  it('does not sign in when the guard command has not answered after one second', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    world.upstash = (command, init) => (command[1] === GUARD_KEY ? hangUntilAborted(init) : undefined)
    const { sendPosition } = await sender()

    const result = await sendPosition(INPUT)

    expect(result).toMatchObject({ delivered: false, code: 'token_wait', renewed: false })
    expect(timeout).toHaveBeenCalledWith(1000)
    expect(world.gnetCalls()).toHaveLength(0)
  })

  it.each([
    ['the Core login answers 401', () => json({ success: false, message: 'Unauthorized' }, 401)],
    ['the Core login asks for an e-mail code', () => json({ success: true, mfaRequired: true })],
    ['the Core login answers 500', () => json({ success: false }, 500)],
    ['the Core login request rejects', () => Promise.reject(new TypeError('fetch failed'))],
  ] as [string, Answer][])('ends as token when %s, and keeps the guard', async (_name, core) => {
    world.core = core
    const { sendPosition } = await sender()

    const result = await sendPosition(INPUT)

    expect(result).toMatchObject({ delivered: false, code: 'token', httpStatus: null, renewed: false })
    expect(world.locationCalls()).toHaveLength(0)
    expect(world.read(GUARD_KEY)).not.toBeNull()
    expectNothingRemoved()
  })

  it('twenty positions with a login that fails every time reach the Core login once', async () => {
    world.core = () => json({ success: false, message: 'Unauthorized' }, 401)
    const { sendPosition } = await sender()

    const codes: string[] = []
    for (let i = 0; i < 20; i++) {
      const result = await sendPosition(INPUT)
      codes.push(result.delivered ? 'delivered' : result.code)
    }

    expect(world.coreCalls()).toHaveLength(1)
    expect(codes).toEqual(['token', ...Array<string>(19).fill('token_wait')])
    expect(world.locationCalls()).toHaveLength(0)
    expectNothingRemoved()
  })
})

describe('the 8 second deadline', () => {
  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  })

  it('ends a send whose sign-in never settles after 8 seconds; the guard stays taken', async () => {
    world.core = () => new Promise<Response>(() => {})
    const { sendPosition } = await sender()

    let result: unknown = null
    void sendPosition(INPUT).then((r) => {
      result = r
    })
    await vi.advanceTimersByTimeAsync(7_999)
    expect(result).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(result).toMatchObject({ delivered: false, code: 'timeout', httpStatus: null, renewed: false })

    const second = await sendPosition(INPUT)
    expect(second).toMatchObject({ delivered: false, code: 'token_wait' })
    expect(world.coreCalls()).toHaveLength(1)
    expectNothingRemoved()
  })

  it('sends nothing when the sign-in settles after the deadline', async () => {
    const login = heldLogin()
    world.core = login.answer
    const { sendPosition } = await sender()

    const pending = sendPosition(INPUT)
    await vi.advanceTimersByTimeAsync(8_000)
    await expect(pending).resolves.toMatchObject({ delivered: false, code: 'timeout' })

    login.release(json({ success: true, legacy: TOKEN }))
    await vi.advanceTimersByTimeAsync(5_000)
    // The token module finished its own work (the cache holds the token) and nothing of the sender followed.
    expect(world.read(SHARED_TOKEN_KEY)).toBe(TOKEN)
    expect(world.locationCalls()).toHaveLength(0)
  })

  it('does not take the guard after the deadline when the cache read is what hangs', async () => {
    let answerRead!: (response: Response) => void
    world.upstash = (command) =>
      command[0] === 'GET' ? new Promise<Response>((resolve) => { answerRead = resolve }) : undefined
    const { sendPosition } = await sender()

    const pending = sendPosition(INPUT)
    await vi.advanceTimersByTimeAsync(8_000)
    await expect(pending).resolves.toMatchObject({ delivered: false, code: 'timeout' })

    answerRead(json({ result: null }))
    await vi.advanceTimersByTimeAsync(5_000)
    expect(guardCommands()).toHaveLength(0)
    expect(world.gnetCalls()).toHaveLength(0)
  })
})

// ── Task 3: a refused token (A-01 on top of A-15), and the static pins ──────────

// Another token of the same shape, as a renewal can return.
const NEW_TOKEN = 'new999-xyz888-uvw777'

const unauthorized = () => json({ error: 'Unauthorized, missing user token' }, 401)

/** The location service answers in this order, then keeps the last answer. */
function locationAnswers(...answers: Answer[]) {
  let i = 0
  world.location = (init) => answers[Math.min(i++, answers.length - 1)](init)
}

const sentTokens = () => world.locationCalls().map((c) => (c.init.headers as Record<string, string>).token)
const cacheReads = () => world.commands().filter((c) => c[0] === 'GET' && c[1] === SHARED_TOKEN_KEY)
const renewing = () => ({ ...INPUT, renewAllowed: true })

describe('sendPosition when GNet refuses the token (D-19, A-01, A-15)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    world.put(SHARED_TOKEN_KEY, TOKEN)
    world.location = unauthorized
  })

  it('renews nothing when the caller does not allow it', async () => {
    const { sendPosition } = await sender()

    const result = await sendPosition(INPUT)

    expect(result).toMatchObject({ delivered: false, code: 'http_401', httpStatus: 401, renewed: false })
    expect(world.commands()).toEqual([['GET', SHARED_TOKEN_KEY], SLOT_COMMAND])
    expect(world.loginCalls()).toHaveLength(0)
    expect(world.locationCalls()).toHaveLength(1)
  })

  const somebodyElseRenewed: Answer = () => {
    world.put(SHARED_TOKEN_KEY, NEW_TOKEN)
    return unauthorized()
  }

  it('repeats once with a different token from the cache, without guard or sign-in', async () => {
    locationAnswers(somebodyElseRenewed, () => json({ status: 'OK' }))
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toMatchObject({ delivered: true, httpStatus: 200, renewed: false })
    expect(sentTokens()).toEqual([TOKEN, NEW_TOKEN])
    expect(world.locationCalls().map((c) => c.init.redirect)).toEqual(['manual', 'manual'])
    expect(cacheReads()).toHaveLength(2)
    expect(guardCommands()).toHaveLength(0)
    expect(world.loginCalls()).toHaveLength(0)
  })

  it('ends as http_401 after a second 401 with the other token, and never sends a third time', async () => {
    locationAnswers(somebodyElseRenewed, unauthorized)
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toMatchObject({ delivered: false, code: 'http_401', httpStatus: 401, renewed: false })
    expect(sentTokens()).toEqual([TOKEN, NEW_TOKEN])
    expect(guardCommands()).toHaveLength(0)
    expect(world.loginCalls()).toHaveLength(0)
  })

  it('forces one sign-in behind the guard and does not repeat when GNet gives the same token back', async () => {
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toMatchObject({ delivered: false, code: 'http_401', httpStatus: 401, renewed: true })
    expect(guardCommands()).toHaveLength(1)
    // Forced: the sign-in happens although the cache holds a token.
    expect(world.loginCalls().map((c) => c.url)).toEqual([GATEWAY_LOGIN, CORE_LOGIN])
    expect(sentTokens()).toEqual([TOKEN])
  })

  it.each([
    ['is delivered', () => json({ status: 'OK' }), { delivered: true, httpStatus: 200, renewed: true }],
    ['is refused again', unauthorized, { delivered: false, code: 'http_401', httpStatus: 401, renewed: true }],
  ] as [string, Answer, object][])(
    'repeats once with a renewed token that differs: the repeat %s',
    async (_name, second, expected) => {
      world.core = () => json({ success: true, legacy: NEW_TOKEN })
      locationAnswers(unauthorized, second)
      const { sendPosition } = await sender()

      const result = await sendPosition(renewing())

      expect(result).toMatchObject(expected)
      expect(sentTokens()).toEqual([TOKEN, NEW_TOKEN])
      expect(world.coreCalls()).toHaveLength(1)
      expect(guardCommands()).toHaveLength(1)
    },
  )

  it('renews when the cache holds no token any more', async () => {
    world.core = () => json({ success: true, legacy: NEW_TOKEN })
    locationAnswers(
      () => {
        world.kv.delete(SHARED_TOKEN_KEY)
        return unauthorized()
      },
      () => json({ status: 'OK' }),
    )
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toMatchObject({ delivered: true, renewed: true })
    expect(guardCommands()).toHaveLength(1)
    expect(sentTokens()).toEqual([TOKEN, NEW_TOKEN])
  })

  it.each([
    ['refused', () => unauthorized()],
    ['an error', () => json({ error: 'Internal server error' }, 500)],
    ['rejected', () => Promise.reject(new TypeError('fetch failed'))],
    ['a 200 without OK', () => json({})],
    ['a redirect', () => new Response('', { status: 307, headers: { Location: 'https://other.example/x' } })],
  ] as [string, Answer][])('stays http_401 when the repeat is %s', async (_name, second) => {
    world.core = () => json({ success: true, legacy: NEW_TOKEN })
    locationAnswers(unauthorized, second)
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toMatchObject({ delivered: false, code: 'http_401', httpStatus: 401, renewed: true })
    expect(world.locationCalls()).toHaveLength(2)
  })

  const onGuard = (answer: (init: RequestInit) => Response | Promise<Response>) => () => {
    world.upstash = (command, init) => (command[1] === GUARD_KEY ? answer(init) : undefined)
  }

  it.each([
    ['taken', () => world.put(GUARD_KEY, '1')],
    ['unreadable', onGuard(() => Promise.reject(new TypeError('fetch failed')))],
    ['slower than one second', onGuard(hangUntilAborted)],
  ] as [string, () => void][])('signs in nowhere when the guard is %s', async (_name, arrange) => {
    arrange()
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toMatchObject({ delivered: false, code: 'http_401', renewed: false })
    expect(world.loginCalls()).toHaveLength(0)
    expect(world.locationCalls()).toHaveLength(1)
    expect(world.read(SHARED_TOKEN_KEY)).toBe(TOKEN)
  })

  it('sends nothing and signs in nowhere without Upstash, with a token in memory', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', undefined)
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', undefined)
    // The status push of this instance left its token in memory.
    const { getGnetToken } = await import('@/lib/gnet-token')
    await getGnetToken()
    const loginsBefore = world.loginCalls().length
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toMatchObject({ delivered: false, code: 'slot_unavailable', renewed: false })
    expect(world.loginCalls()).toHaveLength(loginsBefore)
    expect(world.locationCalls()).toHaveLength(0)
  })

  it('ends as http_401 when the forced sign-in fails, and leaves the cached token', async () => {
    world.core = () => json({ success: false, message: 'Unauthorized' }, 401)
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toMatchObject({ delivered: false, code: 'http_401', httpStatus: 401, renewed: false })
    expect(world.locationCalls()).toHaveLength(1)
    expect(world.read(SHARED_TOKEN_KEY)).toBe(TOKEN)
    expectNothingRemoved()
  })

  it('ends as http_401, not timeout, when the deadline passes during the forced sign-in', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const login = heldLogin()
    world.core = login.answer
    const { sendPosition } = await sender()

    const pending = sendPosition(renewing())
    await vi.advanceTimersByTimeAsync(8_000)
    await expect(pending).resolves.toMatchObject({ delivered: false, code: 'http_401', httpStatus: 401, renewed: false })

    login.release(json({ success: true, legacy: NEW_TOKEN }))
    await vi.advanceTimersByTimeAsync(5_000)
    expect(world.locationCalls()).toHaveLength(1)
    expect(world.read(GUARD_KEY)).not.toBeNull()
  })

  it('does not sign in a second time in a call that already signed in for an empty cache', async () => {
    world.kv.delete(SHARED_TOKEN_KEY)
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toMatchObject({ delivered: false, code: 'http_401', renewed: true })
    expect(guardCommands()).toHaveLength(1)
    expect(world.coreCalls()).toHaveLength(1)
    expect(world.locationCalls()).toHaveLength(1)
  })

  it.each([
    ['the same token', () => TOKEN],
    ['a new token', (n: number) => `${NEW_TOKEN}-${n}`],
  ] as [string, (n: number) => string][])(
    'twenty refused positions reach the Core login once, with a login that gives %s each time',
    async (_name, legacy) => {
      let n = 0
      world.core = () => json({ success: true, legacy: legacy(++n) })
      const { sendPosition } = await sender()

      for (let i = 0; i < 20; i++) {
        expect(await sendPosition(renewing())).toMatchObject({ delivered: false, code: 'http_401' })
      }

      expect(world.coreCalls()).toHaveLength(1)
      expectNothingRemoved()
    },
  )
})

describe('the token leaves in no result and no log line (T-101-14)', () => {
  const METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const
  let spies: ReturnType<typeof vi.spyOn>[]

  beforeEach(() => {
    spies = METHODS.map((method) => vi.spyOn(console, method).mockImplementation(() => {}))
    world.put(SHARED_TOKEN_KEY, TOKEN)
  })

  function expectNoToken(result: unknown) {
    const logged = spies.flatMap((spy) => spy.mock.calls.flat()).map(String)
    const text = [JSON.stringify(result), ...logged].join('\n').toLowerCase()
    expect(text).not.toContain(TOKEN.toLowerCase())
    expect(text).not.toContain(NEW_TOKEN.toLowerCase())
  }

  const echo = (status: number, body: (token: string) => object): Answer => (init) =>
    json(body((init.headers as Record<string, string>).token.toUpperCase()), status)

  it.each([
    ['a delivery', 200, (t: string) => ({ status: 'OK', seen: t })],
    ['a refusal', 401, (t: string) => ({ error: `bad token ${t}` })],
    ['another answer', 400, (t: string) => ({ error: t })],
  ] as [string, number, (t: string) => object][])('when GNet echoes it in %s', async (_name, status, body) => {
    world.location = echo(status, body)
    const { sendPosition } = await sender()

    const result = await sendPosition(INPUT)

    expect(result.answerText).toContain('[redacted]')
    expectNoToken(result)
  })

  it('when the renewed token is echoed by the repeat', async () => {
    world.core = () => json({ success: true, legacy: NEW_TOKEN })
    locationAnswers(
      echo(401, (t) => ({ error: t })),
      echo(200, (t) => ({ status: 'OK', seen: t })),
    )
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result.delivered).toBe(true)
    expect(result.answerText).toContain('[redacted]')
    expectNoToken(result)
  })

  it('cuts the answer to 2000 characters after the token was taken out', async () => {
    world.location = () => new Response(`${'x'.repeat(1990)}${TOKEN}${'y'.repeat(500)}`, { status: 400 })
    const { sendPosition } = await sender()

    const result = await sendPosition(INPUT)

    expect(result.answerText).toHaveLength(2000)
    expect(result.answerText).not.toContain(TOKEN.slice(0, 6))
    expectNoToken(result)
  })
})

// ── 101-13 Task 1: one position per second for the whole account (D-24, A-05) ───

/** The one command that takes the slot (a declaration the earlier cases use too). */
const SLOT_COMMAND = ['SET', SLOT_KEY, expect.any(String), 'NX', 'PX', 1000]

/** The answer of a send that stopped before anything went to GNet. */
const notSent = (code: string) => ({
  delivered: false,
  code,
  httpStatus: null,
  renewed: false,
  answerText: null,
  startedAt: expect.any(Date),
})

describe('the account slot (D-24, A-05)', () => {
  beforeEach(() => world.put(SHARED_TOKEN_KEY, TOKEN))

  /** Replaces the answer to the slot command only. */
  const onSlot = (answer: (init: RequestInit) => Response | Promise<Response>) => {
    world.upstash = (command, init) => (command[1] === SLOT_KEY ? answer(init) : undefined)
  }

  /** The cache read and the slot command were all that happened: no guard, no sign-in, nothing at GNet. */
  function expectNothingBeyondTheSlot() {
    expect(world.commands()).toEqual([['GET', SHARED_TOKEN_KEY], SLOT_COMMAND])
    expect(world.gnetCalls()).toHaveLength(0)
  }

  it('is the command directly before the request, one SET NX PX 1000, and an OK lets the position go', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const { sendPosition } = await sender()

    const result = await sendPosition(INPUT)

    expect(result.delivered).toBe(true)
    const request = world.calls.findIndex((c) => c.url === LOCATION)
    const before = world.calls[request - 1]
    expect(before.url).toBe(UPSTASH)
    expect(JSON.parse(String(before.init.body))).toEqual(SLOT_COMMAND)
    expect(before.init.signal).toBeInstanceOf(AbortSignal)
    expect(timeout).toHaveBeenCalledWith(1000)
  })

  it('a taken slot ends as slot_busy and nothing else happens', async () => {
    onSlot(() => json({ result: null }))
    const { sendPosition } = await sender()

    const result = await sendPosition(INPUT)

    expect(result).toEqual(expect.objectContaining(notSent('slot_busy')))
    expectNothingBeyondTheSlot()
  })

  it.each([
    ['Upstash answers not ok', () => json({ result: 'OK' }, 500)],
    ['the request rejects', () => Promise.reject(new TypeError('fetch failed'))],
    ['Upstash answers with an error', () => json({ error: 'ERR max requests limit exceeded' })],
    ['the answer is not JSON', () => new Response('<html>', { status: 200 })],
    ['the answer is JSON null', () => json(null)],
    ['the command has not answered after one second', hangUntilAborted],
  ] as [string, Answer][])('ends as slot_unavailable and does nothing else when %s', async (_name, answer) => {
    onSlot(answer)
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toEqual(expect.objectContaining(notSent('slot_unavailable')))
    expectNothingBeyondTheSlot()
  })

  it('ends as token_wait without any request when Upstash is not configured and no token is in memory', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', undefined)
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', undefined)
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toEqual(expect.objectContaining(notSent('token_wait')))
    expect(world.calls).toHaveLength(0)
  })

  it('ends as slot_unavailable without any request when Upstash is not configured and a token is in memory', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.stubEnv('UPSTASH_REDIS_REST_URL', undefined)
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', undefined)
    const { getGnetToken } = await import('@/lib/gnet-token')
    await getGnetToken()
    const before = world.calls.length
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toEqual(expect.objectContaining(notSent('slot_unavailable')))
    expect(world.calls).toHaveLength(before)
  })

  it('lets one of two positions of the same second through, and the next one after 1001 ms', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    INPUT = position()
    world.slotFree = false
    const { sendPosition } = await sender()

    expect(await sendPosition(INPUT)).toMatchObject({ delivered: true })
    expect(await sendPosition(INPUT)).toMatchObject({ delivered: false, code: 'slot_busy' })
    expect(world.locationCalls()).toHaveLength(1)

    vi.setSystemTime(Date.now() + 1001)
    expect(await sendPosition(position())).toMatchObject({ delivered: true })
    expect(world.locationCalls()).toHaveLength(2)
  })

  /** A first answer of 401 while somebody else's renewal reaches the cache. */
  const refusedWhileRenewedElsewhere: Answer = () => {
    world.put(SHARED_TOKEN_KEY, NEW_TOKEN)
    return unauthorized()
  }

  it('is asked for once per request: twice when a 401 leads to a repeat, each time right before it', async () => {
    locationAnswers(refusedWhileRenewedElsewhere, () => json({ status: 'OK' }))
    const { sendPosition } = await sender()

    expect(await sendPosition(renewing())).toMatchObject({ delivered: true })

    const steps = world.calls.map((c) => {
      if (c.url === LOCATION) return 'request'
      return c.url === UPSTASH && (JSON.parse(String(c.init.body)) as string[])[1] === SLOT_KEY ? 'slot' : 'other'
    })
    expect(steps).toEqual(['other', 'slot', 'request', 'other', 'slot', 'request'])
    expect(world.commands().filter((c) => c[1] === SLOT_KEY)).toEqual([SLOT_COMMAND, SLOT_COMMAND])
  })

  // ── 101-16: the slot spaces the requests, not the starts of sends (review S-WR-02) ──

  /** What the key store answered to each slot command: 'OK' taken, null held. */
  function slotAnswers(): unknown[] {
    const answers: unknown[] = []
    const real = world.fetch
    world.fetch = async (input, init = {}) => {
      const response = await real(input, init)
      if (String(input) === UPSTASH && (JSON.parse(String(init.body)) as unknown[])[1] === SLOT_KEY) {
        answers.push(((await response.clone().json()) as { result?: unknown }).result)
      }
      return response
    }
    return answers
  }

  /** One request reached the location service and the send ended with the refusal of that request. */
  const oneRequestRefused = { delivered: false, code: 'http_401', httpStatus: 401, unauthorized: true }

  it('never lets two trips post closer than a second, also when a cache read is slow', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    world.slotFree = false
    let reads = 0
    // Trip A's cache read takes 950 ms, every later one answers at once.
    world.upstash = (command) => {
      if (command[0] !== 'GET' || reads++ > 0) return undefined
      return new Promise<Response>((resolve) => setTimeout(() => resolve(json({ result: TOKEN })), 950))
    }
    const { sendPosition } = await sender()
    const start = Date.now()

    const first = sendPosition(position())
    await vi.advanceTimersByTimeAsync(950)
    await expect(first).resolves.toMatchObject({ delivered: true })
    await vi.advanceTimersByTimeAsync(70)
    expect(Date.now() - start).toBe(1_020)

    const second = await sendPosition({ ...position(), transactionId: 'TX-9002' })

    expect(second).toMatchObject({ delivered: false, code: 'slot_busy' })
    expect(world.locationCalls()).toHaveLength(1)
  })

  it('a held slot with no cached token: one sign-in behind the guard, then slot_busy, and the token stays', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    world.kv.delete(SHARED_TOKEN_KEY)
    world.put(SLOT_KEY, '1')
    world.slotFree = false
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toMatchObject({ delivered: false, code: 'slot_busy', httpStatus: null, renewed: true })
    expect(guardCommands()).toHaveLength(1)
    expect(world.coreCalls()).toHaveLength(1)
    expect(world.locationCalls()).toHaveLength(0)
    expect(world.read(SHARED_TOKEN_KEY)).toBe(TOKEN)
  })

  it('no repeat without a slot of its own: the slot of the first request is still held', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    world.slotFree = false
    const answers = slotAnswers()
    locationAnswers(refusedWhileRenewedElsewhere, () => json({ status: 'OK' }))
    const { sendPosition } = await sender()

    const result = await sendPosition({ ...position(), renewAllowed: true })

    expect(result).toMatchObject({ ...oneRequestRefused, renewed: false })
    expect(world.locationCalls()).toHaveLength(1)
    expect(answers).toEqual(['OK', null])
  })

  it('no repeat without a slot, also after a forced sign-in: the new token stays for the next position', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.useFakeTimers({ toFake: ['Date'] })
    world.slotFree = false
    const answers = slotAnswers()
    world.core = () => json({ success: true, legacy: NEW_TOKEN })
    locationAnswers(unauthorized, () => json({ status: 'OK' }))
    const { sendPosition } = await sender()

    const result = await sendPosition({ ...position(), renewAllowed: true })

    expect(result).toMatchObject({ ...oneRequestRefused, renewed: true })
    expect(world.locationCalls()).toHaveLength(1)
    expect(world.read(SHARED_TOKEN_KEY)).toBe(NEW_TOKEN)
    expect(answers).toEqual(['OK', null])
  })

  it('no repeat when the slot for it cannot be read', async () => {
    let asked = 0
    world.upstash = (command) => {
      if (command[1] !== SLOT_KEY) return undefined
      return asked++ === 0 ? undefined : json({ error: 'ERR max requests limit exceeded' })
    }
    locationAnswers(refusedWhileRenewedElsewhere, () => json({ status: 'OK' }))
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toMatchObject({ ...oneRequestRefused, renewed: false })
    expect(world.locationCalls()).toHaveLength(1)
    expect(asked).toBe(2)
  })

  it('repeats when the renewal took longer than the slot lasts', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    world.slotFree = false
    locationAnswers(
      (init) => {
        vi.setSystemTime(Date.now() + 1001)
        return refusedWhileRenewedElsewhere(init)
      },
      () => json({ status: 'OK' }),
    )
    const { sendPosition } = await sender()

    const result = await sendPosition({ ...position(), renewAllowed: true })

    expect(result).toMatchObject({ delivered: true, renewed: false, unauthorized: true })
    expect(world.locationCalls()).toHaveLength(2)
  })

  it.each([
    ['the first request', 1, { delivered: false, code: 'timeout', httpStatus: null }, 0],
    ['the repeat', 2, { delivered: false, code: 'http_401', httpStatus: 401 }, 1],
  ] as const)('sends nothing when the slot of %s answers after the deadline', async (_name, nth, expected, requests) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    let asked = 0
    let answerSlot!: (response: Response) => void
    world.upstash = (command) => {
      if (command[1] !== SLOT_KEY || ++asked !== nth) return undefined
      return new Promise<Response>((resolve) => { answerSlot = resolve })
    }
    locationAnswers(refusedWhileRenewedElsewhere, () => json({ status: 'OK' }))
    const { sendPosition } = await sender()

    const pending = sendPosition({ ...position(), renewAllowed: true })
    await vi.advanceTimersByTimeAsync(8_000)
    await expect(pending).resolves.toMatchObject(expected)

    answerSlot(json({ result: 'OK' }))
    await vi.advanceTimersByTimeAsync(5_000)
    expect(world.locationCalls()).toHaveLength(requests)
  })
})

// ── 101-13 Task 2: every other answer, the 4-second rule, what never happens ────

/** Every answer of a send that is not a delivery, with the code it ends as. */
const OTHER_ANSWERS = [
  [400, 'http_400'],
  [403, 'http_403'],
  [404, 'http_404'],
  [409, 'http_409'],
  [429, 'http_429'],
  [499, 'http_499'],
  [500, 'http_5xx'],
  [502, 'http_5xx'],
  [503, 'http_5xx'],
  [201, 'bad_answer'],
  [301, 'redirect'],
  [302, 'redirect'],
  [307, 'redirect'],
  [308, 'redirect'],
] as [number, string][]

/** The location service answers, but the 3-second cut-off of the request is shortened so a case need not wait. */
function hangingLocation() {
  const real = AbortSignal.timeout.bind(AbortSignal)
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => real(ms === 3_000 ? 20 : ms))
  world.location = hangUntilAborted
  return timeout
}

const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const

/** Spies on every console method; the returned function lists what was logged so far, one string per line. */
function captureConsole() {
  const spies = CONSOLE_METHODS.map((method) => vi.spyOn(console, method).mockImplementation(() => {}))
  return () => spies.flatMap((spy) => spy.mock.calls).map((call) => call.map((part) => JSON.stringify(part)).join(' '))
}

describe('every other answer of GNet is one request and one code (D-19, D-13)', () => {
  beforeEach(() => world.put(SHARED_TOKEN_KEY, TOKEN))

  /** One request, no second cache read, no guard, no sign-in. */
  function expectNothingFurther() {
    expect(world.locationCalls()).toHaveLength(1)
    expect(cacheReads()).toHaveLength(1)
    expect(guardCommands()).toHaveLength(0)
    expect(world.loginCalls()).toHaveLength(0)
  }

  it.each(OTHER_ANSWERS)('a %i ends as %s, also when a renewal would be allowed', async (status, code) => {
    world.location = () => new Response(JSON.stringify({ error: 'no' }), { status })
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toMatchObject({ delivered: false, code, httpStatus: status, renewed: false, answerText: '{"error":"no"}' })
    expectNothingFurther()
  })

  it('a rejected request ends as network', async () => {
    world.location = () => Promise.reject(new TypeError('fetch failed'))
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toMatchObject(notSent('network'))
    expectNothingFurther()
  })

  it('a request cut off after 3 seconds ends as timeout', async () => {
    const timeout = hangingLocation()
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toMatchObject(notSent('timeout'))
    expect(timeout).toHaveBeenCalledWith(3000)
    expectNothingFurther()
  })

  // A runtime that follows the fetch standard to the letter hides the redirect answer instead of handing it over.
  it('an opaque redirect ends as redirect too, with no status and no answer text', async () => {
    world.location = () => ({ type: 'opaqueredirect', status: 0, text: () => Promise.resolve('') }) as unknown as Response
    const { sendPosition } = await sender()

    const result = await sendPosition(renewing())

    expect(result).toMatchObject(notSent('redirect'))
    expectNothingFurther()
  })

  it('redirect is no refusal: the pattern of migration 123 does not match it', () => {
    const sql = readFileSync(path.resolve(__dirname, '..', 'supabase/migrations/123_driver_position.sql'), 'utf8')
    const pattern = sql.match(/v_refused := NOT p_delivered AND v_code ~ '([^']+)'/)?.[1]
    expect(pattern).toBeDefined()
    expect('http_403').toMatch(new RegExp(pattern!))
    expect('redirect').not.toMatch(new RegExp(pattern!))
  })

  it('every code fits the database column', async () => {
    for (const code of [...OTHER_ANSWERS.map(([, c]) => c), 'http_401', 'network', 'timeout', 'config', 'token', 'token_wait', 'slot_busy', 'slot_unavailable', 'late']) {
      expect(code).toMatch(/^[a-z0-9_]{1,40}$/)
    }
  })
})

describe('a position that waited more than 4 seconds is not sent (Pitfall 15)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.useFakeTimers({ toFake: ['Date'] })
    INPUT = position()
    world.put(SHARED_TOKEN_KEY, TOKEN)
  })

  /** Moves the clock to this long after the position arrived. */
  const waited = (ms: number) => vi.setSystemTime(INPUT.receivedAt.getTime() + ms)

  const SLOW = {
    slot: () => {
      world.upstash = (command) => (command[1] === SLOT_KEY ? void waited(slowMs) : undefined)
    },
    'cache read': () => {
      world.upstash = (command) => (command[0] === 'GET' ? void waited(slowMs) : undefined)
    },
    'sign-in': () => {
      world.kv.delete(SHARED_TOKEN_KEY)
      world.core = () => {
        waited(slowMs)
        return json({ success: true, legacy: TOKEN })
      }
    },
  }
  let slowMs = 0

  it.each(Object.keys(SLOW) as (keyof typeof SLOW)[])('sends at 4000 ms when the %s took the time', async (step) => {
    slowMs = 4_000
    SLOW[step]()
    const { sendPosition } = await sender()

    expect(await sendPosition(INPUT)).toMatchObject({ delivered: true })
    expect(world.locationCalls()).toHaveLength(1)
  })

  it.each(Object.keys(SLOW) as (keyof typeof SLOW)[])('ends as late at 4001 ms when the %s took the time', async (step) => {
    slowMs = 4_001
    SLOW[step]()
    const { sendPosition } = await sender()

    const result = await sendPosition(INPUT)

    expect(result).toMatchObject({ delivered: false, code: 'late', httpStatus: null, answerText: null })
    expect(result.renewed).toBe(step === 'sign-in')
    expect(world.locationCalls()).toHaveLength(0)
  })

  // 101-16: the rule is checked before the slot, so a late position takes none, and again after it.
  it.each([
    ['cache read', 0],
    ['sign-in', 0],
    ['slot', 1],
  ] as const)('at 4001 ms after the %s, the slot was asked for %i time(s) and nothing was sent', async (step, asked) => {
    slowMs = 4_001
    SLOW[step]()
    const { sendPosition } = await sender()

    expect(await sendPosition(INPUT)).toMatchObject({ delivered: false, code: 'late' })
    expect(world.commands().filter((c) => c[1] === SLOT_KEY)).toHaveLength(asked)
    expect(world.locationCalls()).toHaveLength(0)
  })

  it('does not apply to the one repeat after a 401', async () => {
    locationAnswers(
      () => {
        waited(7_000)
        world.put(SHARED_TOKEN_KEY, NEW_TOKEN)
        return unauthorized()
      },
      () => json({ status: 'OK' }),
    )
    const { sendPosition } = await sender()

    expect(await sendPosition(renewing())).toMatchObject({ delivered: true })
    expect(world.locationCalls()).toHaveLength(2)
  })
})

describe('sendPosition never rejects', () => {
  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    world.put(SHARED_TOKEN_KEY, TOKEN)
  })

  /** A fetch that throws before it returns a promise, for the addresses the test picks. */
  function throwingFetch(picks: (url: string) => boolean) {
    vi.stubGlobal('fetch', (input: unknown, init?: RequestInit) => {
      if (picks(String(input))) throw new TypeError('thrown before any promise')
      return world.fetch(input, init)
    })
  }

  it('when every fetch throws synchronously', async () => {
    throwingFetch(() => true)
    const { sendPosition } = await sender()
    await expect(sendPosition(renewing())).resolves.toMatchObject(notSent('token_wait'))
  })

  it('when the request to the location service throws synchronously', async () => {
    throwingFetch((url) => url === LOCATION)
    const { sendPosition } = await sender()
    await expect(sendPosition(renewing())).resolves.toMatchObject(notSent('network'))
  })

  it.each([
    [200, { delivered: false, code: 'bad_answer', httpStatus: 200 }],
    [503, { delivered: false, code: 'http_5xx', httpStatus: 503 }],
  ])('when the body of a %i cannot be read', async (status, expected) => {
    world.location = () => ({ status, text: () => Promise.reject(new Error('body')) }) as unknown as Response
    const { sendPosition } = await sender()
    await expect(sendPosition(renewing())).resolves.toMatchObject({ ...expected, answerText: null })
  })

  it('when the cache read answers something that is not JSON', async () => {
    world.put(GUARD_KEY, '1')
    world.upstash = (command) => (command[0] === 'GET' ? new Response('<html>', { status: 200 }) : undefined)
    const { sendPosition } = await sender()
    await expect(sendPosition(renewing())).resolves.toMatchObject(notSent('token_wait'))
  })

  it.each([
    ['the cache read', 'readCachedGnetToken', 'bad_answer'],
    ['the sign-in', 'getGnetToken', 'token'],
  ] as const)('when the token module throws something that is not an Error from %s', async (_name, fn, code) => {
    world.kv.delete(SHARED_TOKEN_KEY)
    const tokens = await import('@/lib/gnet-token')
    const thrown = vi.spyOn(tokens, fn).mockImplementation(() => Promise.reject('not an Error'))
    const { sendPosition } = await sender()

    await expect(sendPosition(renewing())).resolves.toMatchObject(notSent(code))
    expect(thrown).toHaveBeenCalled()
    expect(world.locationCalls()).toHaveLength(0)
  })
})

describe('what a failing send leaves behind (T-101-71)', () => {
  beforeEach(() => world.put(SHARED_TOKEN_KEY, TOKEN))

  const echoing = (status: number): Answer => (init) =>
    json({ error: `bad token ${(init.headers as Record<string, string>).token.toUpperCase()}` }, status)

  const FAILURES: [string, () => void][] = [
    // The redirects have a case of their own below.
    ...OTHER_ANSWERS.filter(([, code]) => code !== 'redirect').map(
      ([status, code]): [string, () => void] => [code + ' ' + status, () => (world.location = echoing(status))],
    ),
    ['network', () => (world.location = () => Promise.reject(new TypeError(`fetch failed ${TOKEN}`)))],
    ['timeout', () => void hangingLocation()],
    ['http_401', () => (world.location = echoing(401))],
    ['slot_busy', () => (world.upstash = (command) => (command[1] === SLOT_KEY ? json({ result: null }) : undefined))],
    ['slot_unavailable', () => (world.upstash = (command) => (command[1] === SLOT_KEY ? json({}, 500) : undefined))],
  ]

  it.each(FAILURES)('%s: no token in the result or a log line, at most one line, no coordinate', async (_name, arrange) => {
    const logged = captureConsole()
    arrange()
    const { sendPosition } = await sender()

    const result = await sendPosition(INPUT)

    expect(result.delivered).toBe(false)
    const lines = logged()
    const everything = [JSON.stringify(result), ...lines].join('\n').toLowerCase()
    expect(everything).not.toContain(TOKEN.toLowerCase())
    // The sender writes no line of its own: the one line of a failed position is the relay's, with its booking id.
    expect(lines).toEqual([])
    expect(lines.join('\n')).not.toContain(String(LAT))
    expect(lines.join('\n')).not.toContain(String(LNG))
  })

  it.each([301, 302, 307, 308])('a %i that repeats the token: redacted in the result, no line', async (status) => {
    const logged = captureConsole()
    world.location = echoing(status)
    const { sendPosition } = await sender()

    const result = await sendPosition(INPUT)

    expect(result).toMatchObject({ delivered: false, code: 'redirect', httpStatus: status })
    expect(result.answerText).toContain('[redacted]')
    expect(JSON.stringify(result).toLowerCase()).not.toContain(TOKEN.toLowerCase())
    expect(logged()).toEqual([])
  })

  it('a delivery writes no line', async () => {
    const logged = captureConsole()
    const { sendPosition } = await sender()

    expect(await sendPosition(INPUT)).toMatchObject({ delivered: true })
    expect(logged()).toEqual([])
  })
})

describe('the order of a send (101-13)', () => {
  it('is the cache read, the slot, then the request to the location service', async () => {
    world.put(SHARED_TOKEN_KEY, TOKEN)
    const { sendPosition } = await sender()

    await sendPosition(INPUT)

    expect(world.calls.map((c) => c.url)).toEqual([`${UPSTASH}/get/${encodeURIComponent(SHARED_TOKEN_KEY)}`, UPSTASH, LOCATION])
    expect(world.commands()).toEqual([['GET', SHARED_TOKEN_KEY], SLOT_COMMAND])
  })
})

// ── 101-13: did GNet answer 401 during this send? ───────────────────────────────

describe('unauthorized says that the location service answered 401, not that somebody signed in (A-01)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    world.put(SHARED_TOKEN_KEY, TOKEN)
  })

  const send = async () => (await sender()).sendPosition(renewing())

  it('is false for a delivery that only needed a sign-in because the cache was empty', async () => {
    world.kv.delete(SHARED_TOKEN_KEY)
    expect(await send()).toMatchObject({ delivered: true, renewed: true, unauthorized: false })
  })

  it('is true for a delivery by the repeat with a token the status push renewed', async () => {
    locationAnswers(
      () => {
        world.put(SHARED_TOKEN_KEY, NEW_TOKEN)
        return unauthorized()
      },
      () => json({ status: 'OK' }),
    )
    expect(await send()).toMatchObject({ delivered: true, renewed: false, unauthorized: true })
  })

  it('is true for a delivery by the repeat after a sign-in of this send', async () => {
    world.core = () => json({ success: true, legacy: NEW_TOKEN })
    locationAnswers(unauthorized, () => json({ status: 'OK' }))
    expect(await send()).toMatchObject({ delivered: true, renewed: true, unauthorized: true })
  })

  it('is true for a refusal, with and without the permission to renew', async () => {
    world.location = unauthorized
    const { sendPosition } = await sender()
    expect(await sendPosition(INPUT)).toMatchObject({ code: 'http_401', unauthorized: true })
    expect(await sendPosition(renewing())).toMatchObject({ code: 'http_401', unauthorized: true })
  })

  it('is true when the deadline passes during the sign-in that followed a 401', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    world.location = unauthorized
    world.core = heldLogin().answer
    const pending = send()
    await vi.advanceTimersByTimeAsync(8_000)
    await expect(pending).resolves.toMatchObject({ code: 'http_401', unauthorized: true })
  })

  it.each([
    ['a delivery', () => {}],
    ['another refusal', () => (world.location = () => json({ error: 'no' }, 403))],
    ['a failure of the service', () => (world.location = () => json({ error: 'no' }, 500))],
    ['no answer', () => (world.location = () => Promise.reject(new TypeError('fetch failed')))],
    ['a taken slot', () => (world.upstash = (command) => (command[1] === SLOT_KEY ? json({ result: null }) : undefined))],
    [
      'no token and a taken guard',
      () => {
        world.kv.delete(SHARED_TOKEN_KEY)
        world.put(GUARD_KEY, '1')
      },
    ],
    [
      'a failed sign-in for an empty cache',
      () => {
        world.kv.delete(SHARED_TOKEN_KEY)
        world.core = () => json({ success: false, message: 'Unauthorized' }, 401)
      },
    ],
  ] as [string, () => void][])('is false for %s', async (_name, arrange) => {
    arrange()
    expect((await send()).unauthorized).toBe(false)
  })
})

describe('static pins of the two new modules', () => {
  const source = (file: string) => readFileSync(path.resolve(__dirname, '..', file), 'utf8')

  it('the sender names the slot and guard keys as its only keys, and no shared token key or delete', () => {
    const text = source('lib/gnet-position.ts')
    expect(text).not.toContain(SHARED_TOKEN_KEY)
    expect(text).not.toMatch(/\b(DEL|GETDEL|UNLINK)\b/)
    expect(text).not.toMatch(/\/del\//)
    expect([...new Set(text.match(/prestigo:[a-z:]+/g))].sort()).toEqual([GUARD_KEY, SLOT_KEY])
  })

  it('no console call of the sender names a coordinate or a token', () => {
    const calls = source('lib/gnet-position.ts').match(/console\.\w+\(.*$/gm) ?? []
    for (const call of calls) {
      expect(call).not.toMatch(/\b(lat|lng|latitude|longitude|input|body|token|fresh|cached|refusedToken|answerText)\b/)
    }
  })

  it('the slot key is a literal of its own, outside the prefix of the rate limiter', () => {
    const limiterPrefix = source('lib/rate-limit.ts').match(/`(prestigo:[a-z]+:)\$\{/)?.[1]
    expect(limiterPrefix).toBe('prestigo:rl:')
    const literal = source('lib/gnet-position.ts').match(/const SLOT_KEY = '([^']+)'/)?.[1]
    expect(literal).toBe(SLOT_KEY)
    expect(literal?.startsWith(limiterPrefix!)).toBe(false)
  })

  it('the sender imports neither the status client nor the push engine', () => {
    const imports = source('lib/gnet-position.ts').match(/from '[^']+'/g) ?? []
    expect(imports.length).toBeGreaterThan(0)
    expect(imports.filter((line) => /gnet-client|gnet-push/.test(line))).toEqual([])
  })

  it('neither module reads the test flag, and the rules module stays pure', () => {
    for (const file of ['lib/gnet-position.ts', 'lib/gnet-position-rules.ts']) {
      expect(source(file)).not.toMatch(/is_?test/i)
    }
    const imports = source('lib/gnet-position-rules.ts').match(/from '[^']+'/g)
    expect(imports).toEqual(["from 'zod'"])
    expect(source('lib/gnet-position-rules.ts')).not.toMatch(/fetch\(/)
  })
})

// ── 101-14 Task 1: the relay, send then record then the first log row ───────────

const BOOKING_ID = '6f1c2a9e-0b7d-4c53-9a41-2d8e7f3b5c10'
const ASSIGNMENT_ID = 'c4b8d2f6-51a3-4e09-8b7c-9f0e1d2a3b4c'

type RpcAnswer = { data: unknown; error: { code?: string; message?: string } | null }

/** What the outcome function answers in a case. */
let outcome: () => Promise<RpcAnswer>
/** The abort signals the relay put on its database call. */
let signals: AbortSignal[]

const answered = (data: unknown) => () => Promise.resolve({ data, error: null })
const recorded = (flags: Partial<Record<'first_delivered' | 'first_refused', boolean>> = {}) =>
  answered({ status: 'recorded', first_delivered: false, first_refused: false, ...flags })

function arrangeRelay() {
  signals = []
  outcome = recorded()
  // As the real builder: nothing runs until it is awaited, and the double is only awaitable through abortSignal.
  relayDoubles.rpc.mockReset().mockImplementation(() => ({
    abortSignal: (signal: AbortSignal) => {
      signals.push(signal)
      return outcome()
    },
  }))
  relayDoubles.createClient.mockReset().mockImplementation(() => ({ rpc: relayDoubles.rpc }))
  relayDoubles.writeRow.mockReset().mockResolvedValue(undefined)
  vi.spyOn(console, 'info').mockImplementation(() => {})
  world.put(SHARED_TOKEN_KEY, TOKEN)
}

const relayInput = (over: Partial<ReturnType<typeof position>> = {}) => ({
  ...INPUT,
  assignmentId: ASSIGNMENT_ID,
  bookingId: BOOKING_ID,
  ...over,
})

const relay = async (over: Partial<ReturnType<typeof position>> = {}) =>
  (await sender()).relayPosition(relayInput(over))

/** The one call of the outcome function, as its name and arguments. */
const outcomeCall = (delivered: boolean, error: string | null) => [
  'driver_position_result',
  { p_assignment_id: ASSIGNMENT_ID, p_delivered: delivered, p_error: error },
]

describe('relayPosition: a delivered position (D-19, D-22, D-26, D-29)', () => {
  beforeEach(arrangeRelay)

  it('sends the position with the arrival time and records a plain delivery, without a log line', async () => {
    const logged = captureConsole()
    const receivedAt = new Date(Date.now() - 3_000)

    await expect(relay({ receivedAt })).resolves.toBeUndefined()

    expect(world.locationCalls()).toHaveLength(1)
    expect(JSON.parse(String(world.locationCalls()[0].init.body))).toEqual({
      transactionId: 'TX-9001',
      latitude: LAT,
      longitude: LNG,
      locationDateTime: `${receivedAt.toISOString().slice(0, 19)}Z`,
    })
    expect(relayDoubles.rpc.mock.calls).toEqual([outcomeCall(true, null)])
    expect(logged()).toEqual([])
  })

  it('gives the outcome call an abort signal of 2 seconds', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')

    await relay()

    const call = timeout.mock.calls.findIndex(([ms]) => ms === 2_000)
    expect(call).toBeGreaterThanOrEqual(0)
    expect(signals).toHaveLength(1)
    expect(signals[0]).toBe(timeout.mock.results[call].value)
  })

  it('writes the log row of the first delivery, with the facts of the send and no coordinate', async () => {
    outcome = recorded({ first_delivered: true })
    const receivedAt = new Date(Date.now() - 3_000)

    await relay({ receivedAt })

    expect(relayDoubles.writeRow.mock.calls).toEqual([
      [
        {
          bookingId: BOOKING_ID,
          transactionId: 'TX-9001',
          locationDateTime: `${receivedAt.toISOString().slice(0, 19)}Z`,
          startedAt: expect.any(Date),
          httpStatus: 200,
          ok: true,
          answerText: '{"status":"OK"}',
        },
      ],
    ])
    const [[row]] = relayDoubles.writeRow.mock.calls
    expect(row.startedAt.getTime()).toBeGreaterThan(receivedAt.getTime())
    expect(JSON.stringify(row)).not.toContain(String(LAT))
    expect(JSON.stringify(row)).not.toContain(String(LNG))
  })

  it('writes no row when the database says it was not the first', async () => {
    await relay()
    expect(relayDoubles.rpc).toHaveBeenCalledTimes(1)
    expect(relayDoubles.writeRow).not.toHaveBeenCalled()
  })

  // The four cases of what a send that met a 401, or needed a sign-in, is recorded as (A-01).
  it('records a failed send that met a 401 as http_401', async () => {
    world.location = unauthorized

    await relay()

    expect(relayDoubles.rpc.mock.calls).toEqual([outcomeCall(false, 'http_401')])
  })

  it('records a delivery after a sign-in spent on a refused token WITH http_401', async () => {
    world.core = () => json({ success: true, legacy: NEW_TOKEN })
    locationAnswers(unauthorized, () => json({ status: 'OK' }))

    await relay({ renewAllowed: true })

    expect(world.coreCalls()).toHaveLength(1)
    expect(relayDoubles.rpc.mock.calls).toEqual([outcomeCall(true, 'http_401')])
  })

  it('records a plain delivery when the repeat used a token the status push had renewed: no sign-in was made', async () => {
    locationAnswers(
      () => {
        world.put(SHARED_TOKEN_KEY, NEW_TOKEN)
        return unauthorized()
      },
      () => json({ status: 'OK' }),
    )

    await relay({ renewAllowed: true })

    expect(world.loginCalls()).toHaveLength(0)
    expect(world.locationCalls()).toHaveLength(2)
    expect(relayDoubles.rpc.mock.calls).toEqual([outcomeCall(true, null)])
  })

  it('records a plain delivery after a sign-in caused only by an empty cache', async () => {
    world.kv.delete(SHARED_TOKEN_KEY)

    await relay({ renewAllowed: true })

    expect(world.coreCalls()).toHaveLength(1)
    expect(relayDoubles.rpc.mock.calls).toEqual([outcomeCall(true, null)])
  })
})

// ── 101-14 Task 2: every outcome, and what a failing part can never cause ───────

/** GNet's own words in a refusal: they may reach the masked log row, never a log line. */
const GNET_WORDS = 'vehicle not on this reservation'

const refusing = (status: number) => () => {
  world.location = () => json({ error: GNET_WORDS }, status)
}

/** Every way a send does not deliver: its code, the HTTP status GNet answered with, and how to bring it about. */
const FAILED_SENDS: [string, number | null, () => void | Partial<ReturnType<typeof position>>][] = [
  ['http_400', 400, refusing(400)],
  ['http_401', 401, refusing(401)],
  ['http_403', 403, refusing(403)],
  ['http_404', 404, refusing(404)],
  ['http_429', 429, refusing(429)],
  ['http_5xx', 503, refusing(503)],
  ['network', null, () => void (world.location = () => Promise.reject(new TypeError('fetch failed')))],
  ['timeout', null, () => void hangingLocation()],
  ['bad_answer', 201, refusing(201)],
  ['redirect', 307, refusing(307)],
  ['config', null, () => void vi.stubEnv('GNET_LOCATION_URL', 'http://location.grdd.net/api/GGPS.svc')],
  [
    'token',
    null,
    () => {
      world.kv.delete(SHARED_TOKEN_KEY)
      world.core = () => json({ success: false, message: 'Unauthorized' }, 401)
    },
  ],
  [
    'token_wait',
    null,
    () => {
      world.kv.delete(SHARED_TOKEN_KEY)
      world.put(GUARD_KEY, '1')
    },
  ],
  ['slot_busy', null, () => void (world.upstash = (c) => (c[1] === SLOT_KEY ? json({ result: null }) : undefined))],
  ['slot_unavailable', null, () => void (world.upstash = (c) => (c[1] === SLOT_KEY ? json({}, 500) : undefined))],
  ['late', null, () => ({ receivedAt: new Date(Date.now() - 4_500) })],
]

/** A line of the relay holds its code and the booking id, and nothing else about the position. */
function expectCodeOnly(line: string) {
  expect(line).toContain(BOOKING_ID)
  for (const secret of [String(LAT), String(LNG), TOKEN, GNET_WORDS, 'TX-9001', ASSIGNMENT_ID]) {
    expect(line.toLowerCase()).not.toContain(secret.toLowerCase())
  }
}

describe('relayPosition: a send that did not deliver (D-26, D-27, D-29)', () => {
  beforeEach(arrangeRelay)

  it('the table holds the sixteen codes of the sender', () => {
    expect(FAILED_SENDS.map(([code]) => code).sort()).toEqual(
      [
        'http_400', 'http_401', 'http_403', 'http_404', 'http_429', 'http_5xx', 'network', 'timeout', 'bad_answer',
        'config', 'token', 'token_wait', 'slot_busy', 'slot_unavailable', 'late', 'redirect',
      ].sort(),
    )
  })

  it.each(FAILED_SENDS)('%s: recorded as that code, one line with the code and the booking id', async (code, _s, arrange) => {
    const logged = captureConsole()
    const over = arrange() ?? {}

    await expect(relay(over)).resolves.toBeUndefined()

    expect(relayDoubles.rpc.mock.calls).toEqual([outcomeCall(false, code)])
    expect(relayDoubles.writeRow).not.toHaveBeenCalled()
    const lines = logged()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(`code=${code} `)
    expectCodeOnly(lines[0])
  })

  it.each(FAILED_SENDS.filter(([, status]) => status !== null))(
    '%s: a first refusal writes one row with the status GNet answered',
    async (_code, status, arrange) => {
      outcome = recorded({ first_refused: true })
      const over = arrange() ?? {}

      await relay(over)

      expect(relayDoubles.writeRow).toHaveBeenCalledTimes(1)
      expect(relayDoubles.writeRow.mock.calls[0][0]).toMatchObject({
        bookingId: BOOKING_ID,
        transactionId: 'TX-9001',
        httpStatus: status,
        ok: false,
      })
    },
  )

  it.each(FAILED_SENDS.filter(([, status]) => status === null))(
    '%s: GNet answered nothing, so no row is written whatever the database says',
    async (_code, _status, arrange) => {
      outcome = recorded({ first_delivered: true, first_refused: true })
      const over = arrange() ?? {}

      await relay(over)

      expect(relayDoubles.rpc).toHaveBeenCalledTimes(1)
      expect(relayDoubles.writeRow).not.toHaveBeenCalled()
    },
  )

  it('the codes without an answer of GNet include the four that never leave our side', () => {
    const silent = FAILED_SENDS.filter(([, status]) => status === null).map(([code]) => code)
    expect(silent).toEqual(expect.arrayContaining(['slot_busy', 'slot_unavailable', 'token_wait', 'late']))
  })

  it('makes one outcome call and one row at most, also for a send with a sign-in and a repeat', async () => {
    outcome = recorded({ first_delivered: true, first_refused: true })
    world.core = () => json({ success: true, legacy: NEW_TOKEN })
    locationAnswers(unauthorized, () => json({ status: 'OK' }))

    await relay({ renewAllowed: true })

    expect(world.locationCalls()).toHaveLength(2)
    expect(relayDoubles.rpc).toHaveBeenCalledTimes(1)
    expect(relayDoubles.writeRow).toHaveBeenCalledTimes(1)
  })
})

describe('relayPosition: a failing database or log costs one fact and one line (T-101-72)', () => {
  beforeEach(arrangeRelay)

  const BROKEN: [string, string, () => void][] = [
    [
      'answers a lock wait',
      '55P03',
      () => (outcome = () => Promise.resolve({ data: null, error: { code: '55P03', message: GNET_WORDS } })),
    ],
    ['answers an error without a code', 'unknown', () => (outcome = () => Promise.resolve({ data: null, error: { code: '' } }))],
    ['rejects', 'exception', () => (outcome = () => Promise.reject(new TypeError(`fetch failed ${TOKEN}`)))],
    ['answers nothing', 'bad_answer', () => (outcome = answered(null))],
    ['answers a text', 'bad_answer', () => (outcome = answered('recorded'))],
    ['answers invalid, without flags', 'bad_answer', () => (outcome = answered({ status: 'invalid' }))],
    [
      'does not find the assignment',
      'bad_answer',
      () => (outcome = answered({ status: 'not_found', first_delivered: false, first_refused: false })),
    ],
    [
      'cannot be asked, there is no service client',
      'exception',
      () =>
        relayDoubles.createClient.mockImplementation(() => {
          throw new Error(`no url ${TOKEN}`)
        }),
    ],
  ]

  it.each(BROKEN)('the outcome function %s: no row, one line, nothing again', async (_name, code, arrange) => {
    const logged = captureConsole()
    arrange()

    await expect(relay()).resolves.toBeUndefined()

    expect(relayDoubles.rpc.mock.calls.length).toBeLessThanOrEqual(1)
    expect(relayDoubles.createClient).toHaveBeenCalledTimes(1)
    expect(relayDoubles.writeRow).not.toHaveBeenCalled()
    expect(world.locationCalls()).toHaveLength(1)
    expect(world.loginCalls()).toHaveLength(0)
    const lines = logged()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(`record=${code} `)
    expectCodeOnly(lines[0])
  })

  it('a failed send whose outcome is not recorded still writes one line, with both codes', async () => {
    const logged = captureConsole()
    world.location = () => json({ error: GNET_WORDS }, 403)
    outcome = () => Promise.resolve({ data: null, error: { code: '55P03' } })

    await relay()

    const lines = logged()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('code=http_403 ')
    expect(lines[0]).toContain('record=55P03 ')
    expectCodeOnly(lines[0])
  })

  it('an outcome function that has not answered after 2 seconds is given up', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const logged = captureConsole()
    const { relayPosition } = await sender()
    const asked = new Promise<void>((resolve) => {
      outcome = () => {
        resolve()
        return new Promise<RpcAnswer>(() => {})
      }
    })

    let done = false
    void relayPosition(relayInput({ receivedAt: new Date() })).then(() => {
      done = true
    })
    await asked
    await vi.advanceTimersByTimeAsync(1_999)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)

    expect(done).toBe(true)
    expect(relayDoubles.rpc).toHaveBeenCalledTimes(1)
    expect(relayDoubles.writeRow).not.toHaveBeenCalled()
    const lines = logged()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('record=timeout ')
    expectCodeOnly(lines[0])
  })

  it('a lost outcome write cannot cause a second sign-in: the guard does not depend on it', async () => {
    captureConsole()
    outcome = () => Promise.resolve({ data: null, error: { code: '55P03' } })
    world.location = unauthorized

    await relay({ renewAllowed: true })
    await relay({ renewAllowed: true })

    expect(world.coreCalls()).toHaveLength(1)
  })

  it.each([
    ['a delivery', () => {}, 0],
    ['a refusal', refusing(403), 1],
  ] as [string, () => void, number][])('a log writer that rejects after %s does not reach the caller', async (_n, arrange, count) => {
    const logged = captureConsole()
    outcome = recorded({ first_delivered: true, first_refused: true })
    relayDoubles.writeRow.mockRejectedValue(new Error('writer'))
    arrange()

    await expect(relay()).resolves.toBeUndefined()

    expect(relayDoubles.writeRow).toHaveBeenCalledTimes(1)
    expect(logged()).toHaveLength(count)
  })
})

describe('static pins of the relay (D-23, D-32, T-101-33)', () => {
  const text = readFileSync(path.resolve(__dirname, '..', 'lib/gnet-position.ts'), 'utf8')
  const imports = (text.match(/from '[^']+'/g) ?? []).map((line) => line.slice(6, -1))

  it('names no status ledger, no outbox and no queue, and reads no test flag', () => {
    expect(text).not.toMatch(/gnet_status_pushes|integration_outbox|outbox|qstash/i)
    expect(text).not.toMatch(/is_?test/i)
  })

  it('imports the exchange writer and no read side, status client or push engine', () => {
    expect(imports).toContain('@/lib/gnet-exchange-writer')
    expect(imports.filter((name) => /gnet-exchange-read|gnet-client|gnet-push/.test(name))).toEqual([])
  })

  it('states the rule of what a send that met a 401 is recorded as', () => {
    expect(text).toContain('WHAT THE RELAY RECORDS')
  })
})
