import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }))
vi.stubGlobal('fetch', mockFetch)

process.env.GNET_UID = 'test-uid'
process.env.GNET_PW  = 'test-pw'
process.env.UPSTASH_REDIS_REST_URL   = 'https://test.upstash.io'
process.env.UPSTASH_REDIS_REST_TOKEN = 'test-upstash-token'

import { getGnetToken, GnetTokenError } from '@/lib/gnet-token'

// ── Response helpers ────────────────────────────────────────────────────────────

const upstashGetHit  = (val: string) => new Response(JSON.stringify({ result: val }),  { status: 200 })
const upstashGetMiss = ()             => new Response(JSON.stringify({ result: null }), { status: 200 })
const upstashSetOk   = ()             => new Response(JSON.stringify({ result: 'OK' }), { status: 200 })
const gnetAuthOk     = (tok: string)  => new Response(JSON.stringify({ token: tok }),  { status: 200 })
const gnetAuthFail   = ()             => new Response('server error', { status: 500 })

// ── Setup ───────────────────────────────────────────────────────────────────────

beforeEach(() => {
  mockFetch.mockReset()
  // Restore env vars to defaults
  process.env.GNET_UID = 'test-uid'
  process.env.GNET_PW  = 'test-pw'
  process.env.UPSTASH_REDIS_REST_URL   = 'https://test.upstash.io'
  process.env.UPSTASH_REDIS_REST_TOKEN = 'test-upstash-token'
})

afterEach(() => {
  // Restore env vars after each test
  process.env.GNET_UID = 'test-uid'
  process.env.GNET_PW  = 'test-pw'
  process.env.UPSTASH_REDIS_REST_URL   = 'https://test.upstash.io'
  process.env.UPSTASH_REDIS_REST_TOKEN = 'test-upstash-token'
})

// ── Tests ───────────────────────────────────────────────────────────────────────

describe('getGnetToken', () => {
  it('returns cached token on Upstash cache hit', async () => {
    mockFetch.mockResolvedValueOnce(upstashGetHit('cached-jwt-abc'))

    const result = await getGnetToken()

    expect(result).toBe('cached-jwt-abc')
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('fetches new token on Upstash cache miss and writes back with TTL 3500', async () => {
    mockFetch
      .mockResolvedValueOnce(upstashGetMiss())         // Upstash GET miss
      .mockResolvedValueOnce(gnetAuthOk('fresh-jwt-xyz')) // GNet auth POST
      .mockResolvedValueOnce(upstashSetOk())           // Upstash SET

    const result = await getGnetToken()

    expect(result).toBe('fresh-jwt-xyz')
    expect(mockFetch).toHaveBeenCalledTimes(3)

    // 2nd call: GNet auth URL contains 'getToken2', body contains uid/pw
    const gnetCall = mockFetch.mock.calls[1]
    expect(gnetCall[0]).toContain('getToken2')
    const gnetBody = JSON.parse(gnetCall[1].body)
    expect(gnetBody).toMatchObject({ uid: 'test-uid', pw: 'test-pw' })

    // 3rd call: Upstash SET with TTL 3500
    const setCall = mockFetch.mock.calls[2]
    const setBody = JSON.parse(setCall[1].body)
    expect(setBody).toEqual(['SET', 'prestigo:gnet:token', 'fresh-jwt-xyz', 'EX', 3500])
  })

  it('getGnetToken(true) bypasses cache and forces a fresh fetch', async () => {
    mockFetch
      .mockResolvedValueOnce(gnetAuthOk('force-jwt-abc')) // GNet auth (no Upstash GET call)
      .mockResolvedValueOnce(upstashSetOk())              // Upstash SET

    const result = await getGnetToken(true)

    expect(result).toBe('force-jwt-abc')
    // Upstash GET must NOT be called — only GNet auth + Upstash SET
    expect(mockFetch).toHaveBeenCalledTimes(2)
    const firstCallUrl = mockFetch.mock.calls[0][0] as string
    expect(firstCallUrl).toContain('getToken2')

    // Upstash SET also includes TTL 3500
    const setBody = JSON.parse(mockFetch.mock.calls[1][1].body)
    expect(setBody).toEqual(['SET', 'prestigo:gnet:token', 'force-jwt-abc', 'EX', 3500])
  })

  it('throws GnetTokenError("MISSING_CREDENTIALS") when GNET_UID is unset', async () => {
    delete process.env.GNET_UID
    // Upstash GET miss so we proceed to fetchNewToken
    mockFetch.mockResolvedValueOnce(upstashGetMiss())

    await expect(getGnetToken()).rejects.toMatchObject({
      code: 'MISSING_CREDENTIALS',
    })
    await expect(getGnetToken()).rejects.toBeInstanceOf(GnetTokenError)
  })

  it('throws GnetTokenError("AUTH_FAILED") on non-2xx from GNet auth; message does not contain GNET_PW', async () => {
    mockFetch
      .mockResolvedValueOnce(upstashGetMiss()) // Upstash GET miss
      .mockResolvedValueOnce(gnetAuthFail())   // GNet auth 500
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: false, message: 'Unauthorized' }), { status: 401 })) // core refusal

    let caughtError: unknown
    try {
      await getGnetToken()
    } catch (e) {
      caughtError = e
    }

    expect(caughtError).toBeInstanceOf(GnetTokenError)
    expect((caughtError as GnetTokenError).code).toBe('AUTH_FAILED')
    expect((caughtError as Error).message).not.toContain('test-pw')
  })

  it('falls back to in-memory cache when Upstash env vars are unset', async () => {
    // Need fresh module state for in-memory fallback test
    await vi.resetModules()
    delete process.env.UPSTASH_REDIS_REST_URL
    delete process.env.UPSTASH_REDIS_REST_TOKEN

    const { getGnetToken: getGnetTokenFresh } = await import('@/lib/gnet-token')

    // First call: fetch from GNet (no Upstash)
    mockFetch.mockResolvedValueOnce(gnetAuthOk('mem-jwt-111'))
    const result1 = await getGnetTokenFresh()
    expect(result1).toBe('mem-jwt-111')

    // Second call: in-memory cache hit — must NOT call GNet again
    mockFetch.mockReset()
    const result2 = await getGnetTokenFresh()
    expect(result2).toBe('mem-jwt-111')
    expect(mockFetch).toHaveBeenCalledTimes(0)
  })

  it('never logs token value to any console method', async () => {
    await vi.resetModules()
    process.env.UPSTASH_REDIS_REST_URL   = 'https://test.upstash.io'
    process.env.UPSTASH_REDIS_REST_TOKEN = 'test-upstash-token'

    const { getGnetToken: getGnetTokenFresh } = await import('@/lib/gnet-token')

    mockFetch
      .mockResolvedValueOnce(upstashGetMiss())
      .mockResolvedValueOnce(gnetAuthOk('fresh-jwt-xyz'))
      .mockResolvedValueOnce(upstashSetOk())

    const logSpy  = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})

    await getGnetTokenFresh()

    const allLogArgs = [
      ...logSpy.mock.calls.flat(),
      ...warnSpy.mock.calls.flat(),
      ...infoSpy.mock.calls.flat(),
    ]
    for (const arg of allLogArgs) {
      if (typeof arg === 'string') {
        expect(arg).not.toContain('fresh-jwt-xyz')
      }
    }

    logSpy.mockRestore()
    warnSpy.mockRestore()
    infoSpy.mockRestore()
  })

  it('falls back to the core legacy token when getToken2 answers "Unauthorized"', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(String(url))
      if (String(url).includes('getToken2')) {
        return new Response(JSON.stringify('Unauthorized'), { status: 200 })
      }
      return new Response(JSON.stringify({ success: true, token: 'jwt.access', legacy: 'legacy-123' }), { status: 200 })
    }))
    const { getGnetToken } = await import('@/lib/gnet-token')
    await expect(getGnetToken(true)).resolves.toBe('legacy-123')
    expect(calls[1]).toBe('https://core.grdd.net/api/token')
  })

  it('reports both refusals when neither login gives a token', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      String(url).includes('getToken2')
        ? new Response(JSON.stringify('Unauthorized'), { status: 200 })
        : new Response(JSON.stringify({ success: false, message: 'Unauthorized' }), { status: 401 }),
    ))
    const { getGnetToken } = await import('@/lib/gnet-token')
    await expect(getGnetToken(true)).rejects.toThrow(
      'GNet login failed: getToken2 answered "Unauthorized"; core login returned 401 "Unauthorized"',
    )
  })

  it('passes a 10 second abort signal to the Gateway token request', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
    const fetchStub = vi.fn(async () => new Response(JSON.stringify({ token: 'gw-1234' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchStub)
    const { getGnetToken } = await import('@/lib/gnet-token')
    await expect(getGnetToken(true)).resolves.toBe('gw-1234')
    const [, init] = fetchStub.mock.calls[0] as unknown as [string, RequestInit]
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('passes an abort signal to the core token request too', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
    const fetchStub = vi.fn(async (url: string) =>
      String(url).includes('getToken2')
        ? new Response(JSON.stringify('Unauthorized'), { status: 200 })
        : new Response(JSON.stringify({ success: true, legacy: 'legacy-123' }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchStub)
    const { getGnetToken } = await import('@/lib/gnet-token')
    await getGnetToken(true)
    const [, init] = fetchStub.mock.calls[1] as unknown as [string, RequestInit]
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('a timed-out Gateway request is a NETWORK_ERROR token failure, no unhandled rejection', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new DOMException('The operation timed out.', 'TimeoutError')
    }))
    const { getGnetToken, GnetTokenError: FreshError } = await import('@/lib/gnet-token')
    const err = await getGnetToken(true).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(FreshError)
    expect((err as GnetTokenError).code).toBe('NETWORK_ERROR')
    expect((err as Error).message).not.toContain('test-pw')
  })

  // Plan 97-17 (WR-08): a Core login outage is not a refusal. NETWORK_ERROR / PARSE_ERROR are retried quietly;
  // only a real refusal ends as AUTH_FAILED (and so raises the D-11a sign-in alert).
  function gatewayRefusesCore(core: () => Response | Promise<Response>) {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('getToken2')) return new Response(JSON.stringify('Unauthorized'), { status: 200 })
      return core()
    }))
  }

  it('a timed-out core request is a NETWORK_ERROR (the outage), not a hang and not a refusal', async () => {
    gatewayRefusesCore(() => {
      throw new DOMException('The operation timed out.', 'TimeoutError')
    })
    const { getGnetToken: get, GnetTokenError: FreshError } = await import('@/lib/gnet-token')
    const err = await get(true).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(FreshError)
    expect((err as GnetTokenError).code).toBe('NETWORK_ERROR')
    expect((err as Error).message).toContain('core login fetch failed')
    expect((err as Error).message).toContain('getToken2 answered "Unauthorized"')
    expect((err as Error).message).toContain('GNet login unavailable')
    expect((err as Error).message).not.toContain('test-pw')
  })

  it.each([500, 503, 408, 429])('a core login answering %i is a NETWORK_ERROR', async (status) => {
    gatewayRefusesCore(() => new Response(JSON.stringify({ success: false, message: 'busy' }), { status }))
    const { getGnetToken: get } = await import('@/lib/gnet-token')
    const err = await get(true).catch((e: unknown) => e)
    expect((err as GnetTokenError).code).toBe('NETWORK_ERROR')
    expect((err as Error).message).toContain(`core login returned ${status}`)
  })

  it('a core login answering 200 with a body that is not JSON is a PARSE_ERROR', async () => {
    gatewayRefusesCore(() => new Response('<html>maintenance</html>', { status: 200 }))
    const { getGnetToken: get } = await import('@/lib/gnet-token')
    const err = await get(true).catch((e: unknown) => e)
    expect((err as GnetTokenError).code).toBe('PARSE_ERROR')
    expect((err as Error).message).toContain('core login returned 200, not JSON')
  })

  it.each([401, 403])('a core login answering %i with success false stays an AUTH_FAILED refusal', async (status) => {
    gatewayRefusesCore(() => new Response(JSON.stringify({ success: false, message: 'Unauthorized' }), { status }))
    const { getGnetToken: get } = await import('@/lib/gnet-token')
    const err = await get(true).catch((e: unknown) => e)
    expect((err as GnetTokenError).code).toBe('AUTH_FAILED')
  })

  it('a core login asking for an email code (mfaRequired) stays an AUTH_FAILED refusal', async () => {
    gatewayRefusesCore(() => new Response(JSON.stringify({ success: true, mfaRequired: true }), { status: 200 }))
    const { getGnetToken: get } = await import('@/lib/gnet-token')
    const err = await get(true).catch((e: unknown) => e)
    expect((err as GnetTokenError).code).toBe('AUTH_FAILED')
    expect((err as Error).message).toContain('core login asks for an email code')
  })

  it('a core login with no legacy token stays an AUTH_FAILED refusal', async () => {
    gatewayRefusesCore(() => new Response(JSON.stringify({ success: true }), { status: 200 }))
    const { getGnetToken: get } = await import('@/lib/gnet-token')
    const err = await get(true).catch((e: unknown) => e)
    expect((err as GnetTokenError).code).toBe('AUTH_FAILED')
    expect((err as Error).message).toContain('core login gave no legacy token')
  })
})

// ── Plan 97-14 (WR-03): no step of a send is unbounded, the Upstash calls included ──────────────────────────────

describe('Upstash calls are bounded', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', mockFetch)
  })

  async function freshModule() {
    vi.resetModules()
    vi.stubEnv('GNET_UID', 'test-uid')
    vi.stubEnv('GNET_PW', 'test-pw')
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://test.upstash.io')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'test-upstash-token')
    return import('@/lib/gnet-token')
  }

  it('exports the two timeouts: 10 s for a token request, 3 s for an Upstash call', async () => {
    const mod = await freshModule()
    expect(mod.GNET_TOKEN_TIMEOUT_MS).toBe(10_000)
    expect(mod.GNET_UPSTASH_TIMEOUT_MS).toBe(3_000)
  })

  it('the cache read and the cache write each carry an AbortSignal', async () => {
    const fetchStub = vi.fn()
      .mockResolvedValueOnce(upstashGetMiss())
      .mockResolvedValueOnce(gnetAuthOk('tok-1234'))
      .mockResolvedValueOnce(upstashSetOk())
    vi.stubGlobal('fetch', fetchStub)
    const { getGnetToken } = await freshModule()

    await expect(getGnetToken()).resolves.toBe('tok-1234')

    const get = fetchStub.mock.calls[0] as unknown as [string, RequestInit]
    const set = fetchStub.mock.calls[2] as unknown as [string, RequestInit]
    expect(get[0]).toContain('/get/')
    expect(get[1].signal).toBeInstanceOf(AbortSignal)
    expect(set[1].method).toBe('POST')
    expect(set[1].signal).toBeInstanceOf(AbortSignal)
  })

  it('a cache read that times out counts as a miss and the token is fetched', async () => {
    const fetchStub = vi.fn()
      .mockRejectedValueOnce(new DOMException('The operation timed out.', 'TimeoutError'))
      .mockResolvedValueOnce(gnetAuthOk('tok-5678'))
      .mockResolvedValueOnce(upstashSetOk())
    vi.stubGlobal('fetch', fetchStub)
    const { getGnetToken } = await freshModule()

    await expect(getGnetToken()).resolves.toBe('tok-5678')
    expect(fetchStub).toHaveBeenCalledTimes(3)
  })

  it('a cache write that times out falls back to the in-memory token', async () => {
    const fetchStub = vi.fn()
      .mockResolvedValueOnce(upstashGetMiss())
      .mockResolvedValueOnce(gnetAuthOk('tok-9012'))
      .mockRejectedValueOnce(new DOMException('The operation timed out.', 'TimeoutError'))
      .mockRejectedValue(new DOMException('The operation timed out.', 'TimeoutError'))
    vi.stubGlobal('fetch', fetchStub)
    const { getGnetToken } = await freshModule()

    await expect(getGnetToken()).resolves.toBe('tok-9012')
    // the next call finds the token in memory although the cache read keeps timing out
    await expect(getGnetToken()).resolves.toBe('tok-9012')
    expect(fetchStub).toHaveBeenCalledTimes(4)
  })
})

// ── Phase 101 (101-03, A-15): the cache-only read the position path uses ─────────────────────────────────────────

describe('readCachedGnetToken never signs in and never writes', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', mockFetch)
  })

  async function freshModule(upstash: { url: string; token: string } = { url: 'https://test.upstash.io', token: 'test-upstash-token' }) {
    vi.resetModules()
    vi.stubEnv('GNET_UID', 'test-uid')
    vi.stubEnv('GNET_PW', 'test-pw')
    vi.stubEnv('UPSTASH_REDIS_REST_URL', upstash.url)
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', upstash.token)
    return import('@/lib/gnet-token')
  }

  /** Every request the stub saw is a cache read: no login address, no write. */
  function expectReadsOnly(fetchStub: ReturnType<typeof vi.fn>) {
    for (const [url, init] of fetchStub.mock.calls as [string, RequestInit | undefined][]) {
      expect(url).toBe('https://test.upstash.io/get/prestigo%3Agnet%3Atoken')
      expect(init?.method).toBeUndefined()
    }
  }

  it('returns the Upstash value on a hit', async () => {
    const fetchStub = vi.fn(async () => upstashGetHit('cached-1234'))
    vi.stubGlobal('fetch', fetchStub)
    const { readCachedGnetToken } = await freshModule()

    await expect(readCachedGnetToken()).resolves.toBe('cached-1234')
    expect(fetchStub).toHaveBeenCalledTimes(1)
    expectReadsOnly(fetchStub)
  })

  it.each([
    ['holds nothing', async () => upstashGetMiss()],
    ['answers 500', async () => new Response('down', { status: 500 })],
    ['times out', async () => { throw new DOMException('The operation timed out.', 'TimeoutError') }],
  ])('returns null when Upstash %s and there is no copy in memory', async (_name, answer) => {
    const fetchStub = vi.fn(answer)
    vi.stubGlobal('fetch', fetchStub)
    const { readCachedGnetToken } = await freshModule()

    await expect(readCachedGnetToken()).resolves.toBeNull()
    expect(fetchStub).toHaveBeenCalledTimes(1)
    expectReadsOnly(fetchStub)
  })

  it('returns the in-memory copy while it has not expired, and null afterwards', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // Upstash not configured: the sign-in below keeps its token in memory only.
    const fetchStub = vi.fn(async () => gnetAuthOk('mem-1234'))
    vi.stubGlobal('fetch', fetchStub)
    const { getGnetToken, readCachedGnetToken } = await freshModule({ url: '', token: '' })

    await expect(readCachedGnetToken()).resolves.toBeNull()
    expect(fetchStub).not.toHaveBeenCalled()
    await getGnetToken()
    fetchStub.mockClear()

    await expect(readCachedGnetToken()).resolves.toBe('mem-1234')
    vi.setSystemTime(Date.now() + 3_500_000)
    await expect(readCachedGnetToken()).resolves.toBeNull()
    expect(fetchStub).not.toHaveBeenCalled()
  })
})

describe('a forced sign-in that fails leaves the cached token (Phase 101, T-101-74)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', mockFetch)
  })

  it('throws, sends no SET and no delete for the shared key, and the old token is still read', async () => {
    vi.resetModules()
    vi.stubEnv('GNET_UID', 'test-uid')
    vi.stubEnv('GNET_PW', 'test-pw')
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://test.upstash.io')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'test-upstash-token')
    const fetchStub = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.startsWith('https://test.upstash.io/get/')) return upstashGetHit('old-token-1234')
      if (url.includes('getToken2')) return new Response(JSON.stringify('Unauthorized'), { status: 200 })
      return new Response(JSON.stringify({ success: false, message: 'Unauthorized' }), { status: 401 })
    })
    vi.stubGlobal('fetch', fetchStub)
    const { getGnetToken, readCachedGnetToken } = await import('@/lib/gnet-token')

    await expect(getGnetToken(true)).rejects.toMatchObject({ code: 'AUTH_FAILED' })
    // Two login requests and nothing else: no SET and no delete went to the key store.
    expect(fetchStub.mock.calls.map(([url]) => url)).toEqual([
      'https://api.grdd.net/Platform.svc/getToken2',
      'https://core.grdd.net/api/token',
    ])
    await expect(readCachedGnetToken()).resolves.toBe('old-token-1234')
  })
})
