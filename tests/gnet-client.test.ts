import { describe, it, expect, beforeEach, vi } from 'vitest'

const { mockFetch, mockGetGnetToken } = vi.hoisted(() => ({
  mockFetch: vi.fn(),
  mockGetGnetToken: vi.fn(),
}))
vi.stubGlobal('fetch', mockFetch)

vi.mock('@/lib/gnet-token', () => ({
  getGnetToken: mockGetGnetToken,
  // the timeouts gnet-client folds into GNET_STATUS_PUSH_MAX_MS (same values as lib/gnet-token.ts)
  GNET_TOKEN_TIMEOUT_MS: 10_000,
  GNET_UPSTASH_TIMEOUT_MS: 3_000,
  GnetTokenError: class GnetTokenError extends Error {
    code: string
    constructor(code: string, message: string) {
      super(message)
      this.name = 'GnetTokenError'
      this.code = code
    }
  },
}))

process.env.GNET_API_URL = 'https://api.test.grdd.net'
process.env.GNET_GRIDDID = 'prestigo-test'

import { pushGnetStatus, gnetBaseFee, GNET_HTTP_TIMEOUT_MS, GnetClientError, type GnetStatus } from '@/lib/gnet-client'

// ── Setup ────────────────────────────────────────────────────────────────────

beforeEach(() => {
  mockFetch.mockReset()
  mockGetGnetToken.mockReset()
})

// ── Test 1: Happy path — calls providerUpdateStatusByResNo with Bearer token ─

describe('pushGnetStatus happy path', () => {
  it('calls providerUpdateStatusByResNo with Bearer token', async () => {
    mockGetGnetToken.mockResolvedValue('tok-1')
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    )

    await pushGnetStatus('RES-123', 'CONFIRMED', '120.00')

    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('providerUpdateStatusByResNo/prestigo-test/RES-123/V1')
    expect((init.headers as Record<string, string>)['token']).toBe('tok-1')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    expect(JSON.parse(init.body as string)).toEqual({
      status: 'CONFIRMED', totalAmount: '120.00', resNo: 'RES-123', requesterResNo: 'RES-123',
      griddID: 'prestigo-test',
      fees: [{ type: 'CHARGE', code: 'base', description: 'Transfer, all inclusive', fee: '120.00', currency: 'EUR' }],
      UTCtimestamp: expect.any(String), LocalTimestamp: expect.any(String),
    })
    expect(mockGetGnetToken).toHaveBeenCalledTimes(1)
    // First call should be without force arg (cached path)
    expect(mockGetGnetToken.mock.calls[0][0]).toBeFalsy()
  })
})

describe('pushGnetStatus with reservation details', () => {
  it('goes by transaction id and carries our reference, the driver and the vehicle', async () => {
    mockGetGnetToken.mockResolvedValue('tok-1')
    mockFetch.mockResolvedValue(new Response('"OK"', { status: 200 }))

    await pushGnetStatus('8531', 'ASSIGNED', '88.84', {
      transactionId: 'tx-1',
      providerResNo: 'PRG-1',
      chauffeur: { chauffeurId: 'd1', firstName: 'Jan', lastName: 'Novak', phoneNumber: '+420000000000' },
      vehicle: { make: 'Mercedes-Benz', model: 'V-Class', plateNo: '1AB2345', vehicleType: 'VAN_MINI_LUXURY' },
    })

    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('providerUpdateStatusByTransactionId/tx-1/V1')
    expect(JSON.parse(init.body as string)).toMatchObject({
      status: 'ASSIGNED', totalAmount: '88.84', resNo: 'PRG-1', requesterResNo: '8531', transactionId: 'tx-1',
      chauffeur: { firstName: 'Jan', lastName: 'Novak', phoneNumber: '+420000000000' },
      vehicle: { plateNo: '1AB2345', vehicleType: 'VAN_MINI_LUXURY' },
    })
  })

  it('keeps vehicle.year and vehicle.vehicleId on the wire', async () => {
    mockGetGnetToken.mockResolvedValue('tok-1')
    mockFetch.mockResolvedValue(new Response('"OK"', { status: 200 }))

    await pushGnetStatus('8531', 'ASSIGNED', '88.84', {
      transactionId: 'tx-1',
      vehicle: { vehicleId: 'v1', make: 'Mercedes-Benz', model: 'S-Class', plateNo: '2AB 1', vColor: 'Black', year: '2024' },
    })

    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(init.body as string).vehicle).toEqual({
      vehicleId: 'v1', make: 'Mercedes-Benz', model: 'S-Class', plateNo: '2AB 1', vColor: 'Black', year: '2024',
    })
  })

  it('sends no price when none is passed', async () => {
    mockGetGnetToken.mockResolvedValue('tok-1')
    mockFetch.mockResolvedValue(new Response('"OK"', { status: 200 }))

    await pushGnetStatus('8531', 'CANCEL', null, { transactionId: 'tx-1' })

    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(init.body as string)).not.toHaveProperty('totalAmount')
  })

  it('puts GNet\'s own explanation into the error', async () => {
    mockGetGnetToken.mockResolvedValue('tok-1')
    mockFetch.mockResolvedValue(new Response('Reservation not found', { status: 400 }))

    await expect(pushGnetStatus('8531', 'CONFIRMED', '10.00')).rejects.toThrow(
      'GNet returned 400: Reservation not found',
    )
  })
})

// ── Test 2: Retry once with forced fresh token on 401 ────────────────────────

describe('pushGnetStatus retry-on-401', () => {
  it('retries once with forced fresh token on 401', async () => {
    mockGetGnetToken
      .mockResolvedValueOnce('stale-tok')
      .mockResolvedValueOnce('fresh-tok')
    mockFetch
      .mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }))

    await expect(pushGnetStatus('RES-9', 'COMPLETE', '50.00')).resolves.toBeUndefined()

    expect(mockGetGnetToken).toHaveBeenCalledTimes(2)
    expect(mockGetGnetToken.mock.calls[1][0]).toBe(true) // second call with force=true
    expect(mockFetch).toHaveBeenCalledTimes(2)
    const [, secondInit] = mockFetch.mock.calls[1] as [string, RequestInit]
    expect((secondInit.headers as Record<string, string>)['token']).toBe('fresh-tok')
  })

  it('throws GnetClientError("AUTH_FAILED") after second 401', async () => {
    mockGetGnetToken
      .mockResolvedValueOnce('tok-a')
      .mockResolvedValueOnce('tok-b')
    mockFetch
      .mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }))
      .mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }))

    const err = await pushGnetStatus('RES-1', 'CANCEL', '50.00').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GnetClientError)
    expect((err as GnetClientError).code).toBe('AUTH_FAILED')
    expect((err as GnetClientError).status).toBe(401)
  })
})

// ── Test 3: AUTH_FAILED after two 401s (isolated) ────────────────────────────

describe('pushGnetStatus AUTH_FAILED on double 401', () => {
  it('throws GnetClientError code AUTH_FAILED with status 401 and calls fetch exactly twice', async () => {
    mockGetGnetToken
      .mockResolvedValueOnce('tok-a')
      .mockResolvedValueOnce('tok-b')
    mockFetch
      .mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }))
      .mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }))

    await expect(pushGnetStatus('RES-x', 'ASSIGNED', '50.00')).rejects.toMatchObject({
      code: 'AUTH_FAILED',
      status: 401,
    })
    expect(mockFetch).toHaveBeenCalledTimes(2) // no third attempt
  })
})

// ── Test 4: API_ERROR on non-2xx, non-401 ────────────────────────────────────

describe('pushGnetStatus non-2xx non-401 error', () => {
  it('throws GnetClientError("API_ERROR") on 500 response without token in message', async () => {
    mockGetGnetToken.mockResolvedValue('secret-tok-xyz')
    mockFetch.mockResolvedValue(new Response('server error', { status: 500 }))

    await expect(pushGnetStatus('RES-2', 'EN_ROUTE', '50.00')).rejects.toMatchObject({
      code: 'API_ERROR',
      status: 500,
    })

    try {
      await pushGnetStatus('RES-2', 'EN_ROUTE', '50.00')
    } catch (err) {
      const e = err as GnetClientError
      expect(e).toBeInstanceOf(GnetClientError)
      expect(e.message).toContain('500')
      expect(e.message).not.toContain('secret-tok-xyz')
    }
  })
})

// ── Test 5: NETWORK_ERROR when fetch rejects ──────────────────────────────────

describe('pushGnetStatus network error', () => {
  it('throws GnetClientError("NETWORK_ERROR") when fetch rejects', async () => {
    mockGetGnetToken.mockResolvedValue('tok-1')
    mockFetch.mockRejectedValue(new Error('ECONNREFUSED'))

    await expect(pushGnetStatus('RES-3', 'ON_LOCATION', '50.00')).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
    })

    try {
      await pushGnetStatus('RES-3', 'ON_LOCATION', '50.00')
    } catch (err) {
      const e = err as GnetClientError
      expect(e).toBeInstanceOf(GnetClientError)
      expect(e.cause).toBeInstanceOf(Error)
    }
  })
})

// ── Test 6: Rethrows GnetTokenError from getGnetToken ────────────────────────

describe('pushGnetStatus rethrows GnetTokenError', () => {
  it('rethrows GnetTokenError("MISSING_CREDENTIALS") and never calls fetch', async () => {
    const { GnetTokenError } = await import('@/lib/gnet-token')
    const tokenErr = new GnetTokenError('MISSING_CREDENTIALS', 'no creds')
    mockGetGnetToken.mockRejectedValue(tokenErr)

    await expect(pushGnetStatus('RES-4', 'CONFIRMED', '50.00')).rejects.toThrow('no creds')
    expect(mockFetch).not.toHaveBeenCalled()
  })
})

// ── Test 7-a: prestigoToGnetStatus mapping (D-01, D-06) ──────────────────────

describe('prestigoToGnetStatus', () => {
  it('returns CONFIRMED for confirmed', async () => {
    const { prestigoToGnetStatus } = await import('@/lib/gnet-client')
    expect(prestigoToGnetStatus('confirmed')).toBe('CONFIRMED')
  })
  it('returns COMPLETE for completed', async () => {
    const { prestigoToGnetStatus } = await import('@/lib/gnet-client')
    expect(prestigoToGnetStatus('completed')).toBe('COMPLETE')
  })
  it('returns CANCEL for cancelled', async () => {
    const { prestigoToGnetStatus } = await import('@/lib/gnet-client')
    expect(prestigoToGnetStatus('cancelled')).toBe('CANCEL')
  })
  it('returns null for pending (D-01)', async () => {
    const { prestigoToGnetStatus } = await import('@/lib/gnet-client')
    expect(prestigoToGnetStatus('pending')).toBeNull()
  })
  it('maps assigned → ASSIGNED', async () => {
    const { prestigoToGnetStatus } = await import('@/lib/gnet-client')
    expect(prestigoToGnetStatus('assigned')).toBe('ASSIGNED')
  })
  it('maps en_route → EN_ROUTE', async () => {
    const { prestigoToGnetStatus } = await import('@/lib/gnet-client')
    expect(prestigoToGnetStatus('en_route')).toBe('EN_ROUTE')
  })
  it('maps on_location → ON_LOCATION', async () => {
    const { prestigoToGnetStatus } = await import('@/lib/gnet-client')
    expect(prestigoToGnetStatus('on_location')).toBe('ON_LOCATION')
  })
  it('returns null for unknown status', async () => {
    const { prestigoToGnetStatus } = await import('@/lib/gnet-client')
    expect(prestigoToGnetStatus('garbage_unknown')).toBeNull()
  })
  // Phase 87 D-22: no documented GNet status for on board / no-show, so nothing is pushed.
  // If GRiDD support names one later it is a one-line change in PRESTIGO_TO_GNET_STATUS.
  it('maps on_board to PASSENGER_ON_BOARD', async () => {
    const { prestigoToGnetStatus } = await import('@/lib/gnet-client')
    expect(prestigoToGnetStatus('on_board')).toBe('PASSENGER_ON_BOARD')
  })
  it('maps no_show to NO_SHOW', async () => {
    const { prestigoToGnetStatus } = await import('@/lib/gnet-client')
    expect(prestigoToGnetStatus('no_show')).toBe('NO_SHOW')
  })
})

// ── Test 7: GnetStatus type — compile-time and runtime check ─────────────────

describe('GnetStatus type', () => {
  it('accepts all 6 valid GnetStatus values at runtime', async () => {
    mockGetGnetToken.mockResolvedValue('tok-1')
    mockFetch.mockResolvedValue(
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    )

    const statuses: GnetStatus[] = [
      'CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION', 'COMPLETE', 'CANCEL',
    ]
    for (const s of statuses) {
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true }), { status: 200 }),
      )
      await expect(pushGnetStatus('RES-ts', s, '50.00')).resolves.toBeUndefined()
    }
  })

  it('TypeScript compile-time assertion — INVALID is not assignable to GnetStatus', () => {
    // @ts-expect-error
    const _: GnetStatus = 'INVALID'
    // This test just needs to exist — tsc validates the @ts-expect-error
    expect(true).toBe(true)
  })
})

// ── Phase 97: EUR on every price (D-18, STAT-03) ─────────────────────────────

async function postedBody(
  status: GnetStatus,
  price: string | null,
  details: Parameters<typeof pushGnetStatus>[3] = {},
): Promise<Record<string, unknown>> {
  mockGetGnetToken.mockResolvedValue('tok-1')
  mockFetch.mockResolvedValue(new Response('"OK"', { status: 200 }))
  await pushGnetStatus('RES', status, price, details)
  const [, init] = mockFetch.mock.calls[0] as [string, RequestInit]
  return JSON.parse(init.body as string) as Record<string, unknown>
}

describe('pushGnetStatus: explicit EUR on every priced body', () => {
  it('sends one base line in EUR equal to the total on a priced CONFIRMED', async () => {
    const body = await postedBody('CONFIRMED', '120.00', {})
    expect(body.totalAmount).toBe('120.00')
    expect(body.fees).toEqual([
      { type: 'CHARGE', code: 'base', description: 'Transfer, all inclusive', fee: '120.00', currency: 'EUR' },
    ])
  })

  it('gnetBaseFee builds the single all-inclusive EUR line', () => {
    expect(gnetBaseFee('88.84')).toEqual({
      type: 'CHARGE', code: 'base', description: 'Transfer, all inclusive', fee: '88.84', currency: 'EUR',
    })
  })

  it('sends neither totalAmount nor fees on CANCEL without a price', async () => {
    const body = await postedBody('CANCEL', null, {})
    expect(body).not.toHaveProperty('totalAmount')
    expect(body).not.toHaveProperty('fees')
  })

  it('sends neither on NO_SHOW and REJECT without a price', async () => {
    for (const status of ['NO_SHOW', 'REJECT'] as const) {
      mockFetch.mockReset()
      const body = await postedBody(status, null, {})
      expect(body).not.toHaveProperty('totalAmount')
      expect(body).not.toHaveProperty('fees')
    }
  })

  it('keeps the caller\'s fee lines when given, never replaces them', async () => {
    const fees = [
      { type: 'CHARGE', code: 'base', description: 'Transfer', fee: '100.00', currency: 'EUR' },
      { type: 'CHARGE', code: 'wait', description: 'Waiting', fee: '20.00', currency: 'EUR' },
    ]
    const body = await postedBody('CLOSE', '120.00', { fees })
    expect(body.fees).toEqual(fees)
  })

  it('boundary: 0.01 goes out as 0.01 with an EUR line of 0.01', async () => {
    const body = await postedBody('CONFIRMED', '0.01', {})
    expect(body.totalAmount).toBe('0.01')
    expect(body.fees).toEqual([gnetBaseFee('0.01')])
  })

  it('boundary: 0, negative, NaN and non-numeric prices send no price and no fees', async () => {
    for (const price of ['0', '0.00', '-5.00', 'NaN', 'abc', '', 'Infinity', null]) {
      mockFetch.mockReset()
      const body = await postedBody('CONFIRMED', price, { fees: [gnetBaseFee('9.00')] })
      expect(body, `price ${String(price)}`).not.toHaveProperty('totalAmount')
      expect(body, `price ${String(price)}`).not.toHaveProperty('fees')
    }
  })

  it('precision: total and fee line are the same toFixed(2) string', async () => {
    const body = await postedBody('CONFIRMED', '88.8', {})
    expect(body.totalAmount).toBe('88.80')
    expect((body.fees as Array<{ fee: string }>)[0].fee).toBe('88.80')
    mockFetch.mockReset()
    const rounded = await postedBody('CONFIRMED', '10.005', {})
    const total = rounded.totalAmount as string
    expect(total).toBe((Number('10.005')).toFixed(2))
    expect((rounded.fees as Array<{ fee: string }>)[0].fee).toBe(total)
  })
})

// ── Phase 97: REJECT with the reason in providerNote (STAT-09, D-02) ─────────

describe('pushGnetStatus: REJECT', () => {
  it('posts status REJECT with providerNote and no price, chauffeur or vehicle', async () => {
    const body = await postedBody('REJECT', null, { providerNote: 'X' })
    expect(body.status).toBe('REJECT')
    expect(body.providerNote).toBe('X')
    for (const key of ['totalAmount', 'fees', 'chauffeur', 'vehicle']) expect(body).not.toHaveProperty(key)
  })

  it('omits providerNote when null, undefined or blank', async () => {
    for (const note of [null, undefined, '', '   ']) {
      mockFetch.mockReset()
      const body = await postedBody('REJECT', null, { providerNote: note })
      expect(body).not.toHaveProperty('providerNote')
    }
  })

  it('goes by transaction id when one is on file', async () => {
    mockGetGnetToken.mockResolvedValue('tok-1')
    mockFetch.mockResolvedValue(new Response('"OK"', { status: 200 }))
    await pushGnetStatus('RES', 'REJECT', null, { transactionId: 'tx-9', providerNote: 'No.' })
    const [url] = mockFetch.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('providerUpdateStatusByTransactionId/tx-9/V1')
  })

  it('prestigoToGnetStatus never returns REJECT', async () => {
    const { prestigoToGnetStatus } = await import('@/lib/gnet-client')
    for (const s of ['pending', 'confirmed', 'cancelled', 'no_show', 'declined', 'rejected', 'reject', 'REJECT']) {
      expect(prestigoToGnetStatus(s)).not.toBe('REJECT')
    }
  })
})

// ── Phase 97: 10-second timeout on the push (STAT-10, RESEARCH C5) ───────────

describe('pushGnetStatus: timeout', () => {
  it('exports a 10 second timeout and passes an abort signal to fetch', async () => {
    expect(GNET_HTTP_TIMEOUT_MS).toBe(10_000)
    mockGetGnetToken.mockResolvedValue('tok-1')
    mockFetch.mockResolvedValue(new Response('"OK"', { status: 200 }))
    await pushGnetStatus('RES', 'CANCEL', null, {})
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit]
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('maps a timeout to NETWORK_ERROR with a fixed message', async () => {
    mockGetGnetToken.mockResolvedValue('secret-tok-xyz')
    mockFetch.mockRejectedValue(new DOMException('The operation timed out.', 'TimeoutError'))
    const err = await pushGnetStatus('RES', 'CANCEL', null, {}).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GnetClientError)
    expect((err as GnetClientError).code).toBe('NETWORK_ERROR')
    expect((err as GnetClientError).message).not.toContain('secret-tok-xyz')
    expect((err as GnetClientError).message).not.toContain('api.test.grdd.net')
  })
})
