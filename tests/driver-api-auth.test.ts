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
