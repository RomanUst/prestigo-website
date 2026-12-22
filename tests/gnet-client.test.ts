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
import { EXCHANGE_BODY_MAX_BYTES } from '@/lib/gnet-exchange-log'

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

// ── Phase 100: the attempt observer (D-19, D-20, D-21, A-02) ─────────────────

type Attempt = Parameters<NonNullable<NonNullable<Parameters<typeof pushGnetStatus>[3]>['onAttempt']>>[0]

const ATTEMPT_KEYS = ['body', 'httpStatus', 'ok', 'responseText', 'startedAt']
const GUID_TOKEN = '3f2a9c1e-7b4d-4e8a-9f10-2c5d8e7a1b34'

function observer() {
  const attempts: Attempt[] = []
  return { attempts, onAttempt: (attempt: Attempt) => { attempts.push(attempt) } }
}

const sentBody = (call: number): Record<string, unknown> =>
  JSON.parse((mockFetch.mock.calls[call] as [string, RequestInit])[1].body as string)

/** An answer whose body read fails, as when the signal aborts it. */
function unreadable(status: number): Response {
  const stream = new ReadableStream({ start: (controller) => controller.error(new Error('aborted')) })
  return new Response(stream, { status })
}

describe('pushGnetStatus: onAttempt, one report per HTTP attempt', () => {
  it('a delivered push gives one report with the sent body and the answer', async () => {
    mockGetGnetToken.mockResolvedValue(GUID_TOKEN)
    mockFetch.mockResolvedValue(new Response('{"success":true}', { status: 200 }))
    const { attempts, onAttempt } = observer()
    const before = Date.now()

    await pushGnetStatus('8531', 'ASSIGNED', '88.84', {
      transactionId: 'tx-1',
      chauffeur: { firstName: 'Jan', phoneNumber: '+420000000000' },
      onAttempt,
    })

    expect(attempts).toHaveLength(1)
    expect(Object.keys(attempts[0]).sort()).toEqual(ATTEMPT_KEYS)
    expect(attempts[0]).toMatchObject({ httpStatus: 200, ok: true, responseText: '{"success":true}' })
    expect(attempts[0].body).toEqual(sentBody(0))
    expect(attempts[0].startedAt).toBeInstanceOf(Date)
    expect(attempts[0].startedAt.getTime()).toBeGreaterThanOrEqual(before)
  })

  it('gives a long answer to the observer whole, so it can still be parsed', async () => {
    mockGetGnetToken.mockResolvedValue('tok-1')
    const answer = JSON.stringify({ error: 'x'.repeat(10000) })
    mockFetch.mockResolvedValue(new Response(answer, { status: 200 }))
    const { attempts, onAttempt } = observer()

    await pushGnetStatus('RES', 'CANCEL', null, { onAttempt })

    expect(attempts[0].responseText).toBe(answer)
  })

  it('cuts an answer longer than the body cap of the log at the cap', async () => {
    mockGetGnetToken.mockResolvedValue('tok-1')
    mockFetch.mockResolvedValue(new Response('a'.repeat(EXCHANGE_BODY_MAX_BYTES + 5000), { status: 200 }))
    const { attempts, onAttempt } = observer()

    await pushGnetStatus('RES', 'CANCEL', null, { onAttempt })

    expect(attempts[0].responseText).toBe('a'.repeat(EXCHANGE_BODY_MAX_BYTES))
  })

  it('takes the token out also when the answer writes it in another letter case', async () => {
    mockGetGnetToken.mockResolvedValue(GUID_TOKEN)
    mockFetch.mockResolvedValue(new Response(`a ${GUID_TOKEN.toUpperCase()} b ${GUID_TOKEN} c`, { status: 200 }))
    const { attempts, onAttempt } = observer()

    await pushGnetStatus('RES', 'CANCEL', null, { onAttempt })

    expect(attempts[0].responseText).toBe('a [redacted] b [redacted] c')
  })

  it('takes out a token that holds pattern characters', async () => {
    mockGetGnetToken.mockResolvedValue('a+b(c)*d.e?f1')
    mockFetch.mockResolvedValue(new Response('got a+b(c)*d.e?f1 and abcde', { status: 200 }))
    const { attempts, onAttempt } = observer()

    await pushGnetStatus('RES', 'CANCEL', null, { onAttempt })

    expect(attempts[0].responseText).toBe('got [redacted] and abcde')
  })

  it('the error detail of a rejected push carries no credential value', async () => {
    // Every value here is invented.
    const answer = [
      'password=inv3nted-pw',
      '"token":"inv3nted-token"',
      'Authorization: Basic aW52ZW50ZWQ6c2VjcmV0',
      'Bearer inv3nted.cred3ntial-value',
      `session ${GUID_TOKEN.toUpperCase()} over`,
    ].join('\n')
    mockGetGnetToken.mockResolvedValue(GUID_TOKEN)
    mockFetch.mockResolvedValue(new Response(answer, { status: 422 }))

    const err = await pushGnetStatus('RES', 'CANCEL', null).catch((e: unknown) => e)

    const message = (err as GnetClientError).message
    expect(message).toContain(
      'GNet returned 422: password=[redacted] "token":"[redacted]" Authorization: Basic [redacted] ' +
        'Bearer [redacted] session [redacted] over [token: guid;',
    )
    expect(message).not.toMatch(/inv3nted|aW52ZW50/)
    expect(message.toLowerCase()).not.toContain(GUID_TOKEN)
  })

  it('the error detail is cut to 300 characters after the cleaning', async () => {
    mockGetGnetToken.mockResolvedValue('tok-1')
    mockFetch.mockResolvedValue(
      new Response(`password=${'q'.repeat(400)} ${'z'.repeat(500)}`, { status: 422 }),
    )

    const err = await pushGnetStatus('RES', 'CANCEL', null).catch((e: unknown) => e)

    const detail = `password=[redacted] ${'z'.repeat(500)}`.slice(0, 300)
    expect((err as GnetClientError).message).toContain(`GNet returned 422: ${detail} [`)
  })

  it('a 401 and a successful retry give two reports', async () => {
    mockGetGnetToken.mockResolvedValueOnce('stale-tok').mockResolvedValueOnce('fresh-tok')
    mockFetch
      .mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }))
      .mockResolvedValueOnce(new Response('"OK"', { status: 200 }))
    const { attempts, onAttempt } = observer()

    await pushGnetStatus('RES', 'COMPLETE', '50.00', { onAttempt })

    expect(attempts.map((a) => [a.httpStatus, a.ok, a.responseText])).toEqual([
      [401, false, 'Unauthorized'],
      [200, true, '"OK"'],
    ])
  })

  it('a double 401 gives two reports and the same error as before', async () => {
    mockGetGnetToken.mockResolvedValueOnce('tok-a').mockResolvedValueOnce('tok-b')
    mockFetch.mockImplementation(async () => new Response('Unauthorized', { status: 401 }))
    const { attempts, onAttempt } = observer()

    await expect(pushGnetStatus('RES', 'CANCEL', null, { onAttempt })).rejects.toMatchObject({
      code: 'AUTH_FAILED',
      status: 401,
    })
    expect(attempts.map((a) => a.httpStatus)).toEqual([401, 401])
  })

  it('401, then 400 with a non-GUID token, then success: three calls, three reports', async () => {
    mockGetGnetToken
      .mockResolvedValueOnce('stale-tok')
      .mockResolvedValueOnce('InvalidToken')
      .mockResolvedValueOnce(GUID_TOKEN)
    mockFetch
      .mockResolvedValueOnce(new Response('Unauthorized', { status: 401 }))
      .mockResolvedValueOnce(new Response('bad token', { status: 400 }))
      .mockResolvedValueOnce(new Response('"OK"', { status: 200 }))
    const { attempts, onAttempt } = observer()

    await pushGnetStatus('RES', 'CONFIRMED', '10.00', { onAttempt })

    expect(mockFetch).toHaveBeenCalledTimes(3)
    expect(attempts.map((a) => a.httpStatus)).toEqual([401, 400, 200])
    attempts.forEach((attempt, i) => expect(attempt.body).toEqual(sentBody(i)))
  })

  it('a network failure gives one report without a status, then throws as before', async () => {
    mockGetGnetToken.mockResolvedValue('tok-1')
    mockFetch.mockRejectedValue(new Error('ECONNREFUSED'))
    const { attempts, onAttempt } = observer()

    await expect(pushGnetStatus('RES', 'CANCEL', null, { onAttempt })).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      message: 'GNet status push fetch failed',
    })
    expect(attempts).toHaveLength(1)
    expect(attempts[0]).toMatchObject({ httpStatus: null, ok: false, responseText: null })
    expect(attempts[0].body).toEqual(sentBody(0))
  })

  it('an observer that throws changes nothing about the result', async () => {
    const onAttempt = vi.fn(() => { throw new Error('observer broke') })
    mockGetGnetToken.mockResolvedValue('tok-1')
    mockFetch.mockResolvedValueOnce(new Response('"OK"', { status: 200 }))
    await expect(pushGnetStatus('RES', 'CANCEL', null, { onAttempt })).resolves.toBeUndefined()

    mockFetch.mockResolvedValueOnce(new Response('Reservation not found', { status: 422 }))
    await expect(pushGnetStatus('RES', 'CANCEL', null, { onAttempt })).rejects.toThrow(
      'GNet returned 422: Reservation not found',
    )

    mockFetch.mockRejectedValueOnce(new Error('ECONNREFUSED'))
    await expect(pushGnetStatus('RES', 'CANCEL', null, { onAttempt })).rejects.toMatchObject({ code: 'NETWORK_ERROR' })
    expect(onAttempt).toHaveBeenCalledTimes(3)
  })

  it('an answer body that cannot be read on a 2xx: still delivered, the text is empty', async () => {
    mockGetGnetToken.mockResolvedValue('tok-1')
    mockFetch.mockResolvedValue(unreadable(200))
    const { attempts, onAttempt } = observer()

    await expect(pushGnetStatus('RES', 'CANCEL', null, { onAttempt })).resolves.toBeUndefined()
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(attempts).toEqual([expect.objectContaining({ httpStatus: 200, ok: true, responseText: '' })])
  })

  it('a non-2xx keeps the error detail it has today, from the one shared read of the body', async () => {
    const answer = `  Reservation\n\n not   found ${'z'.repeat(500)}`
    mockGetGnetToken.mockResolvedValue('tok-1')
    mockFetch.mockResolvedValue(new Response(answer, { status: 422 }))
    const { attempts, onAttempt } = observer()

    const err = await pushGnetStatus('RES', 'CANCEL', null, { onAttempt }).catch((e: unknown) => e)

    const detail = answer.replace(/\s+/g, ' ').trim().slice(0, 300)
    expect((err as GnetClientError).message).toContain(`GNet returned 422: ${detail} [`)
    expect(attempts[0].responseText).toBe(answer)
  })

  it('no report contains the token, also when GNet writes it back in its answer', async () => {
    mockGetGnetToken.mockResolvedValueOnce(GUID_TOKEN).mockResolvedValueOnce(GUID_TOKEN)
    mockFetch
      .mockResolvedValueOnce(new Response(`token ${GUID_TOKEN} expired`, { status: 401 }))
      // the echoed token straddles the cut at the body cap
      .mockResolvedValueOnce(
        new Response(`${'a'.repeat(EXCHANGE_BODY_MAX_BYTES - 10)}${GUID_TOKEN} tail`, { status: 200 }),
      )
    const { attempts, onAttempt } = observer()

    await pushGnetStatus('RES', 'CANCEL', null, { onAttempt })

    expect(attempts).toHaveLength(2)
    expect(attempts[0].responseText).toBe('token [redacted] expired')
    for (const attempt of attempts) {
      expect(JSON.stringify(attempt)).not.toContain(GUID_TOKEN)
      expect(JSON.stringify(attempt)).not.toContain(GUID_TOKEN.slice(0, 10))
    }
  })

  it('keeps the words of an answer when getToken2 gave a message instead of a token', async () => {
    mockGetGnetToken.mockResolvedValueOnce('InvalidToken').mockResolvedValueOnce(GUID_TOKEN)
    mockFetch
      .mockResolvedValueOnce(new Response('InvalidToken', { status: 400 }))
      .mockResolvedValueOnce(new Response('"OK"', { status: 200 }))
    const { attempts, onAttempt } = observer()

    await pushGnetStatus('RES', 'CANCEL', null, { onAttempt })

    expect(attempts[0].responseText).toBe('InvalidToken')
  })

  it('the JSON sent to GNet is the same with and without an observer', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-22T10:00:00.000Z'))
      mockGetGnetToken.mockResolvedValue('tok-1')
      mockFetch.mockImplementation(async () => new Response('"OK"', { status: 200 }))
      const details = {
        transactionId: 'tx-1',
        providerResNo: 'PRG-1',
        chauffeur: { firstName: 'Jan' },
        vehicle: { plateNo: '1AB2345' },
        providerNote: 'Note',
      }

      await pushGnetStatus('8531', 'ASSIGNED', '88.84', details)
      await pushGnetStatus('8531', 'ASSIGNED', '88.84', { ...details, onAttempt: () => {} })

      const [first, second] = mockFetch.mock.calls as Array<[string, RequestInit]>
      expect(second[1].body).toBe(first[1].body)
      expect(second[0]).toBe(first[0])
      expect(second[1].body as string).not.toContain('onAttempt')
    } finally {
      vi.useRealTimers()
    }
  })
})
