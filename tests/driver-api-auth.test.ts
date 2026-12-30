// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb, type Row } from './helpers/fake-driver-cabinet-db'

// Phase 104 plan 104-03 (API-01, API-02, API-03, API-07): the driver app's sign-in, its session and the offers read.
// Proven end-to-end in-process: request-code route -> email -> verify route -> token -> offers route. The app sends
// nothing but the token, and no answer of the API sets a cookie.

const h = vi.hoisted(() => ({
  db: null as unknown as { client: unknown },
  cookieJar: new Map<string, string>(),
  cookiesRead: vi.fn(),
  checkRateLimit: vi.fn(),
  sendCode: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.db.client }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: h.checkRateLimit, getClientIp: () => '203.0.113.7' }))
vi.mock('next/headers', () => ({
  cookies: async () => {
    h.cookiesRead()
    return { get: (name: string) => (h.cookieJar.has(name) ? { name, value: h.cookieJar.get(name) } : undefined) }
  },
}))
vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: (cb: () => unknown) => void cb() }
})
vi.mock('@/lib/email', async () => {
  const actual = await vi.importActual<typeof import('@/lib/email')>('@/lib/email')
  return { ...actual, sendDriverLoginCodeEmail: h.sendCode }
})

import { POST as requestCode } from '@/app/api/driver/v1/auth/request-code/route'
import { POST as verify } from '@/app/api/driver/v1/auth/verify/route'
import { GET as getOffers } from '@/app/api/driver/v1/offers/route'
import { DRIVER_SESSION_COOKIE, createDriverSession, sha256Hex } from '@/lib/driver-cabinet/auth'
import { listLiveOffers } from '@/lib/driver-cabinet/offers'
import {
  APP_BUILD_HEADER,
  APP_PLATFORM_HEADER,
  APP_VERSION_HEADER,
  MIN_APP_ANDROID_HEADER,
  MIN_APP_IOS_HEADER,
  apiErrorSchema,
  offersResponseSchema,
  requestCodeSchema,
  verifyCodeResponseSchema,
  verifyCodeSchema,
} from '@/shared/driver-api'

const DAY_MS = 24 * 60 * 60 * 1000
const NINETY_DAYS_MS = 90 * DAY_MS

const DRIVER_ID = 'a0000002-0000-4000-8000-000000000002'
const OTHER_ID = 'a0000004-0000-4000-8000-000000000004'
const DISABLED_ID = 'a0000003-0000-4000-8000-000000000003'
const INVITED_EMAIL = 'Ana.Driver@Example.com'
const BOOKING_ID = 'b0000000-0000-4000-8000-000000000001'
const ASSIGNMENT_ID = 'c0000000-0000-4000-8000-000000000001'

const APP_HEADERS: Record<string, string> = {
  [APP_PLATFORM_HEADER]: 'ios',
  [APP_VERSION_HEADER]: '1.0.3',
  [APP_BUILD_HEADER]: '42',
}

let db: FakeDriverCabinetDb

function seed(driver: Row = {}) {
  db = createFakeDriverCabinetDb({
    drivers: [
      { id: DRIVER_ID, name: 'Ana', email: INVITED_EMAIL, cabinet_enabled: true, ...driver },
      { id: OTHER_ID, name: 'Other', email: 'other@example.com', cabinet_enabled: true },
      { id: DISABLED_ID, name: 'Off', email: 'off@example.com', cabinet_enabled: false },
    ],
    bookings: [
      {
        id: BOOKING_ID,
        status: 'assigned',
        pickup_date: '2027-11-27',
        pickup_time: '10:30:00',
        pickup_utc: null,
        origin_address: 'Václav Havel Airport Prague, Aviatická, Praha 6',
        destination_address: 'Hotel Alcron, Štěpánská 40',
        client_first_name: 'Jan',
        client_last_name: 'Novak',
        client_phone: '+420123456789',
        client_email: 'jan@example.com',
        amount_czk: 9999,
        vehicle_class: 'business_van',
        driver_price_czk: 2500,
      },
    ],
    driver_assignments: [{ id: ASSIGNMENT_ID, booking_id: BOOKING_ID, driver_id: DRIVER_ID, status: 'pending' }],
  })
  h.db = db
}

function post(path: string, body: unknown, headers: Record<string, string> = APP_HEADERS): Request {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function get(path: string, headers: Record<string, string>): Request {
  return new Request(`http://localhost${path}`, { headers })
}

const reqCode = (email: unknown, headers?: Record<string, string>) =>
  requestCode(post('/api/driver/v1/auth/request-code', { email }, headers))
const reqVerify = (email: string, code: string, headers?: Record<string, string>) =>
  verify(post('/api/driver/v1/auth/verify', { email, code }, headers))
const bearer = (token: string): Record<string, string> => ({ ...APP_HEADERS, Authorization: `Bearer ${token}` })
const reqOffers = (headers: Record<string, string>) => getOffers(get('/api/driver/v1/offers', headers))

function lastCode(): string {
  const calls = h.sendCode.mock.calls
  return (calls[calls.length - 1][0] as { code: string }).code
}

/** Request a code for the invited driver and exchange it; returns the token. */
async function signIn(headers: Record<string, string> = APP_HEADERS): Promise<string> {
  await reqCode(INVITED_EMAIL, headers)
  const res = await reqVerify(INVITED_EMAIL, lastCode(), headers)
  expect(res.status).toBe(200)
  return ((await res.json()) as { token: string }).token
}

function expectApiHeaders(res: Response) {
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(res.headers.get(MIN_APP_IOS_HEADER)).toBe('1.0.0')
  expect(res.headers.get(MIN_APP_ANDROID_HEADER)).toBe('1.0.0')
  expect(res.headers.get('set-cookie')).toBeNull()
}

beforeEach(() => {
  seed()
  h.cookieJar.clear()
  h.cookiesRead.mockClear()
  h.checkRateLimit.mockReset()
  h.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 5, limit: 5 })
  h.sendCode.mockReset()
  h.sendCode.mockResolvedValue(true)
  vi.unstubAllEnvs()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('driver API: code, token, offers (API-01, API-03)', () => {
  it('signs in with the emailed code and reads the offers with nothing but the token', async () => {
    const asked = await reqCode(' Ana.driver@example.COM ')
    expect(asked.status).toBe(200)
    expect(await asked.json()).toEqual({ ok: true })
    expectApiHeaders(asked)
    expect(h.sendCode).toHaveBeenCalledTimes(1)
    expect((h.sendCode.mock.calls[0][0] as { to: string }).to).toBe(INVITED_EMAIL)
    expect(lastCode()).toMatch(/^\d{6}$/)

    const verified = await reqVerify(INVITED_EMAIL, lastCode())
    expect(verified.status).toBe(200)
    expectApiHeaders(verified)
    const signed = verifyCodeResponseSchema.parse(await verified.json())
    expect(signed.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const ahead = new Date(signed.expiresAt).getTime() - Date.now()
    expect(ahead).toBeGreaterThan(NINETY_DAYS_MS - 60_000)
    expect(ahead).toBeLessThanOrEqual(NINETY_DAYS_MS)

    expect(db.tables.driver_sessions).toHaveLength(1)
    const row = db.tables.driver_sessions[0]
    expect(row.driver_id).toBe(DRIVER_ID)
    expect(row.client).toBe('app')
    expect(row.app_version).toBe('1.0.3')
    expect(row.token_hash).toBe(sha256Hex(signed.token))
    expect(row.expires_at).toBe(signed.expiresAt)
    expect(typeof row.last_seen_at).toBe('string')
    expect(JSON.stringify(row)).not.toContain(signed.token)

    const listed = await reqOffers(bearer(signed.token))
    expect(listed.status).toBe(200)
    expectApiHeaders(listed)
    const body = await listed.json()
    const parsed = offersResponseSchema.parse(body)
    expect(parsed.offers).toHaveLength(1)
    const cabinet = await listLiveOffers(db.client as never, DRIVER_ID)
    expect(body.offers).toEqual(cabinet)
    expect(Object.keys(body.offers[0]).sort()).toEqual(Object.keys(cabinet[0]).sort())
    expect(JSON.stringify(body)).not.toMatch(/Novak|\+420123456789|jan@example\.com|9999/)

    expect(h.cookiesRead).not.toHaveBeenCalled()
  })
})

describe('asking for a code and sending it back (API-01)', () => {
  it('unknown and disabled addresses get the byte-identical answer, no row, no email', async () => {
    const invited = await reqCode(INVITED_EMAIL)
    const invitedBody = await invited.text()
    db.tables.driver_login_codes.length = 0
    h.sendCode.mockClear()

    for (const email of ['nobody@example.com', 'off@example.com']) {
      const res = await reqCode(email)
      expect(res.status).toBe(invited.status)
      expect(await res.text()).toBe(invitedBody)
      expectApiHeaders(res)
    }
    expect(h.sendCode).not.toHaveBeenCalled()
    expect(db.tables.driver_login_codes).toHaveLength(0)
  })

  it('both sign-in routes spend the cabinet limit keys, fail-closed', async () => {
    await signIn()
    const closed = { failClosed: true }
    expect(h.checkRateLimit).toHaveBeenCalledWith('/api/driver/cabinet/request-code', '203.0.113.7', closed)
    expect(h.checkRateLimit).toHaveBeenCalledWith(
      '/api/driver/cabinet/request-code#email',
      sha256Hex(INVITED_EMAIL.toLowerCase()),
      closed,
    )
    expect(h.checkRateLimit).toHaveBeenCalledWith('/api/driver/cabinet/verify', '203.0.113.7', closed)
  })

  it('a denied limit is 429 rate_limited: no code, no email, no session', async () => {
    h.checkRateLimit.mockResolvedValue({ allowed: false })
    for (const res of [await reqCode(INVITED_EMAIL), await reqVerify(INVITED_EMAIL, '123456')]) {
      expect(res.status).toBe(429)
      expect(await res.json()).toEqual({ error: 'rate_limited' })
      expectApiHeaders(res)
    }
    expect(h.sendCode).not.toHaveBeenCalled()
    expect(db.calls).toHaveLength(0)
  })

  it('wrong code is wrong_code, a dead one is code_expired, neither makes a session', async () => {
    await reqCode(INVITED_EMAIL)
    const wrong = lastCode() === '000000' ? '000001' : '000000'
    const first = await reqVerify(INVITED_EMAIL, wrong)
    expect(first.status).toBe(400)
    expect(await first.json()).toEqual({ error: 'wrong_code' })

    db.tables.driver_login_codes[0].expires_at = new Date(Date.now() - 1000).toISOString()
    const dead = await reqVerify(INVITED_EMAIL, lastCode())
    expect(dead.status).toBe(400)
    expect(await dead.json()).toEqual({ error: 'code_expired' })
    expectApiHeaders(dead)
    expect(db.tables.driver_sessions).toHaveLength(0)
  })

  it('a session that cannot be written is 503 unavailable, and the code is used up', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await reqCode(INVITED_EMAIL)
    db.failWritesOn.add('driver_sessions')
    const res = await reqVerify(INVITED_EMAIL, lastCode())
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'unavailable' })

    db.failWritesOn.clear()
    const again = await reqVerify(INVITED_EMAIL, lastCode())
    expect(await again.json()).toEqual({ error: 'code_expired' })
  })

  it('bad bodies are refused: not JSON, a bad address, an unknown key', async () => {
    const notJson = await requestCode(post('/api/driver/v1/auth/request-code', 'not json{'))
    expect(notJson.status).toBe(400)
    expect(await notJson.json()).toEqual({ error: 'invalid_json' })

    const bad = await reqCode('not-an-email')
    expect(await bad.json()).toEqual({ error: 'invalid_email' })

    const extra = await verify(
      post('/api/driver/v1/auth/verify', { email: INVITED_EMAIL, code: '123456', remember: true }),
    )
    expect(extra.status).toBe(400)
    expect(await extra.json()).toEqual({ error: 'invalid_payload' })
    expect(db.tables.driver_login_codes).toHaveLength(0)
  })

  it('an oversized body is 413 and still carries the API headers', async () => {
    for (const route of [requestCode, verify]) {
      const res = await route(
        post('/api/driver/v1/auth/verify', '{}', { ...APP_HEADERS, 'content-length': '5000' }),
      )
      expect(res.status).toBe(413)
      expectApiHeaders(res)
    }
  })
})

describe('only the token opens the API (API-01)', () => {
  async function refused(headers: Record<string, string>) {
    const res = await reqOffers(headers)
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthorized' })
    expectApiHeaders(res)
  }

  it('no Authorization header: 401', async () => {
    await refused(APP_HEADERS)
  })

  it('a valid cabinet cookie without the header: 401, and the cookie is never read', async () => {
    const { token } = await createDriverSession(db.client as never, DRIVER_ID)
    h.cookieJar.set(DRIVER_SESSION_COOKIE, token)
    await refused({ ...APP_HEADERS, Cookie: `${DRIVER_SESSION_COOKIE}=${token}` })
    expect(h.cookiesRead).not.toHaveBeenCalled()
  })

  it('a cabinet session token sent as Bearer: 401', async () => {
    const { token } = await createDriverSession(db.client as never, DRIVER_ID)
    expect(db.tables.driver_sessions[0].client).toBe('web')
    await refused(bearer(token))
  })

  it('another scheme, a short token or a second word: 401 without asking the database', async () => {
    const token = await signIn()
    db.calls.length = 0
    for (const value of [`Basic ${token}`, `Bearer ${token.slice(1)}`, `Bearer ${token} x`, token]) {
      await refused({ Authorization: value })
    }
    expect(db.calls).toHaveLength(0)
  })

  it('the scheme is accepted in any letter case', async () => {
    const token = await signIn()
    expect((await reqOffers({ Authorization: `bEaReR ${token}` })).status).toBe(200)
  })

  it('the offers of the signed-in driver only', async () => {
    await reqCode('other@example.com')
    const res = await reqVerify('other@example.com', lastCode())
    const { token } = (await res.json()) as { token: string }
    expect(await (await reqOffers(bearer(token))).json()).toEqual({ offers: [] })
  })
})

describe('limits of a signed-in route', () => {
  it('by address first, then by session', async () => {
    const token = await signIn()
    const sessionId = db.tables.driver_sessions[0].id as string
    h.checkRateLimit.mockClear()
    await reqOffers(bearer(token))
    expect(h.checkRateLimit.mock.calls).toEqual([
      ['/api/driver/v1/read', '203.0.113.7'],
      ['/api/driver/v1/read#session', sessionId],
    ])
  })

  it('denied by address: 429 before the session is looked up', async () => {
    const token = await signIn()
    db.calls.length = 0
    h.checkRateLimit.mockResolvedValue({ allowed: false })
    const res = await reqOffers(bearer(token))
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ error: 'rate_limited' })
    expectApiHeaders(res)
    expect(db.calls).toHaveLength(0)
  })

  it('denied by session: 429, no offers read', async () => {
    const token = await signIn()
    db.calls.length = 0
    h.checkRateLimit.mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ allowed: false })
    const res = await reqOffers(bearer(token))
    expect(res.status).toBe(429)
    expect(db.calls.map((c) => c.table)).not.toContain('driver_assignments')
  })
})

describe('the demo driver (O-5)', () => {
  it('sees no fee and no TEST mark', async () => {
    seed({ is_demo: true, is_test: true })
    db.tables.bookings[0].is_test = true
    const token = await signIn()
    const body = await (await reqOffers(bearer(token))).json()
    expect(body.offers).toHaveLength(1)
    expect(body.offers[0].feeLabel).toBeNull()
    expect(body.offers[0].isTest).toBe(false)
  })

  it('a test driver who is not the demo one sees both', async () => {
    db.tables.bookings[0].is_test = true
    const token = await signIn()
    const body = await (await reqOffers(bearer(token))).json()
    expect(body.offers[0].feeLabel).not.toBeNull()
    expect(body.offers[0].isTest).toBe(true)
  })
})

describe('the app version (API-07, O-8)', () => {
  it.each([
    ['missing', {}],
    ['malformed', { [APP_PLATFORM_HEADER]: 'ios', [APP_VERSION_HEADER]: 'beta', [APP_BUILD_HEADER]: '1' }],
    ['longer than the column', { ...APP_HEADERS, [APP_VERSION_HEADER]: '1000000000.1000000000.1' }],
  ])('a %s client version signs in and stores no version', async (_name, headers) => {
    const token = await signIn(headers as Record<string, string>)
    expect(db.tables.driver_sessions[0].app_version).toBeNull()
    expect((await reqOffers({ ...(headers as Record<string, string>), Authorization: `Bearer ${token}` })).status).toBe(200)
  })

  it('an old client version is not refused', async () => {
    vi.stubEnv('DRIVER_APP_MIN_IOS', '9.0.0')
    const token = await signIn()
    const res = await reqOffers(bearer(token))
    expect(res.status).toBe(200)
    expect(res.headers.get(MIN_APP_IOS_HEADER)).toBe('9.0.0')
  })

  it('the minimum comes from the settings, per platform; anything else is 1.0.0', async () => {
    vi.stubEnv('DRIVER_APP_MIN_IOS', '2.1.0\\n')
    vi.stubEnv('DRIVER_APP_MIN_ANDROID', 'latest')
    const res = await reqOffers(APP_HEADERS)
    expect(res.status).toBe(401)
    expect(res.headers.get(MIN_APP_IOS_HEADER)).toBe('2.1.0')
    expect(res.headers.get(MIN_APP_ANDROID_HEADER)).toBe('1.0.0')
  })
})

describe('the shared contract', () => {
  it('requests are strict', () => {
    expect(requestCodeSchema.safeParse({ email: ' a@example.com ' }).data).toEqual({ email: 'a@example.com' })
    expect(requestCodeSchema.safeParse({ email: 'a@example.com', x: 1 }).success).toBe(false)
    expect(requestCodeSchema.safeParse({ email: 'a@example.com\r\nBcc: b@example.com' }).success).toBe(false)
    expect(requestCodeSchema.safeParse({ email: `${'a'.repeat(250)}@example.com` }).success).toBe(false)
    for (const code of ['123456', '12345678', '1234567890']) {
      expect(verifyCodeSchema.safeParse({ email: 'a@example.com', code }).success).toBe(true)
    }
    for (const code of ['12345', '12345678901', '12345a']) {
      expect(verifyCodeSchema.safeParse({ email: 'a@example.com', code }).success).toBe(false)
    }
  })

  it('answers are tolerant: an unknown key is accepted', async () => {
    const token = await signIn()
    const body = await (await reqOffers(bearer(token))).json()
    body.offers[0].seatKind = 'new field'
    body.serverNote = 'new field'
    expect(offersResponseSchema.safeParse(body).success).toBe(true)
    expect(apiErrorSchema.safeParse({ error: 'a_new_word', retryAfter: 3 }).success).toBe(true)
  })
})
