// @vitest-environment node
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb } from './helpers/fake-driver-cabinet-db'
import { expectApiHeaders } from './helpers/driver-api-answers'

// Phase 106 plan 106-03 (PUSH-01, PUSH-04, PUSH-05, PUSH-07): the phone registers itself, and says what was seen.

const h = vi.hoisted(() => ({ client: null as unknown, checkRateLimit: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.client }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: h.checkRateLimit, getClientIp: () => '203.0.113.7' }))

import { PUT } from '@/app/api/driver/v1/device/route'
import { POST } from '@/app/api/driver/v1/alerts/seen/route'
import { sha256Hex } from '@/lib/driver-cabinet/auth'

const NOW = Date.parse('2027-01-15T10:00:00Z')
const at = (ms: number) => new Date(NOW + ms).toISOString()
const ANA = 'd0000000-0000-4000-8000-000000000001'
const BORIS = 'd0000000-0000-4000-8000-000000000002'
const TOKENS: Record<string, string> = { [ANA]: 'A'.repeat(43), [BORIS]: 'B'.repeat(43) }
const SESSIONS: Record<string, string> = {
  [ANA]: 'e0000000-0000-4000-8000-000000000001',
  [BORIS]: 'e0000000-0000-4000-8000-000000000002',
}
const RIDE = 'a0000000-0000-4000-8000-000000000001'
const ALERT = 'f0000000-0000-4000-8000-000000000001'
const PHONE = 'ExponentPushToken[abcdefghijklmnopqrstuv]'

let db: FakeDriverCabinetDb
let logged: string[]

const call = (method: string, path: string, body: unknown, driver: string | null) =>
  new Request(`https://rideprestigo.com/api/driver/v1/${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(driver ? { authorization: `Bearer ${TOKENS[driver]}` } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
const phone = { platform: 'ios', appVersion: '1.0.0', buildNumber: '4', pushToken: PHONE as string | null }
const register = (body: unknown = phone, driver: string | null = ANA) => PUT(call('PUT', 'device', body, driver))
const seen = (body: unknown, driver: string | null = ANA) => POST(call('POST', 'alerts/seen', body, driver))
const devices = () => db.tables.driver_devices
const alert = () => db.tables.driver_alerts[0]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  db = createFakeDriverCabinetDb({
    drivers: [ANA, BORIS].map((id) => ({ id, name: id, email: `${id}@example.com`, cabinet_enabled: true })),
    driver_sessions: [ANA, BORIS].map((id) => ({
      id: SESSIONS[id], driver_id: id, token_hash: sha256Hex(TOKENS[id]), client: 'app', expires_at: at(86_400_000), last_seen_at: at(0),
    })),
    driver_alerts: [
      { id: ALERT, driver_id: ANA, assignment_id: RIDE, kind: 'offer', created_at: at(-60_000), seen_at: null, seen_via: null },
    ],
  })
  h.client = db.client
  h.checkRateLimit.mockReset().mockResolvedValue({ allowed: true, remaining: 9, limit: 10 })
  logged = []
  vi.spyOn(console, 'error').mockImplementation((...args) => void logged.push(args.map(String).join(' ')))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('PUT /device', () => {
  it('writes one row for the session and replaces it on the next start', async () => {
    const res = await register()
    expect(res.status).toBe(200)
    expectApiHeaders(res)
    expect(await res.json()).toEqual({ ok: true })
    await register({ ...phone, appVersion: '1.0.1', buildNumber: '5' })
    expect(devices()).toHaveLength(1)
    expect(devices()[0]).toMatchObject({
      driver_id: ANA, session_id: SESSIONS[ANA], platform: 'ios', app_version: '1.0.1', build_number: '5', push_token: PHONE,
    })
  })

  it('takes a phone that changed hands away from the driver who had it', async () => {
    await register(phone, ANA)
    await register(phone, BORIS)
    expect(devices().find((d) => d.driver_id === ANA)?.push_token).toBeNull()
    expect(devices().find((d) => d.driver_id === BORIS)?.push_token).toBe(PHONE)
  })

  it('forgets the token when alerts are turned off on the phone', async () => {
    await register()
    expect((await register({ ...phone, pushToken: null })).status).toBe(200)
    expect(devices()[0].push_token).toBeNull()
  })

  it('refuses a driver or a session named in the body, a strange token and too long a body', async () => {
    for (const body of [
      { ...phone, driverId: BORIS }, { ...phone, sessionId: SESSIONS[BORIS] }, { ...phone, pushToken: 'https://evil.example' },
      { ...phone, platform: 'windows' }, 'not json',
    ]) {
      expect((await register(body)).status).toBe(400)
    }
    expect((await register({ ...phone, appVersion: 'x'.repeat(2_000) })).status).toBe(413)
    expect(devices()).toHaveLength(0)
  })

  it('refuses a caller without a session and a disabled driver', async () => {
    expect((await register(phone, null)).status).toBe(401)
    db.tables.drivers[0].cabinet_enabled = false
    expect((await register()).status).toBe(401)
    expect(devices()).toHaveLength(0)
  })

  it.each([
    ['23503', 401, 1],
    ['23505', 503, 2],
    ['XX000', 503, 1],
  ])('answers database code %s with %i after %i attempts, and logs no token', async (code, status, attempts) => {
    let upserts = 0
    h.client = {
      from: (table: string) => {
        const real = (db.client as unknown as { from: (t: string) => Record<string, unknown> }).from(table)
        if (table !== 'driver_devices') return real
        return {
          update: () => ({ eq: () => ({ neq: async () => ({ error: null }) }) }),
          upsert: async () => {
            upserts += 1
            return { error: { code, message: `value ${PHONE}` } }
          },
        }
      },
    }
    expect((await register()).status).toBe(status)
    expect(upserts).toBe(attempts)
    expect(logged.join('\n')).not.toContain('Exponent')
  })
})

describe('POST /alerts/seen', () => {
  it('marks a tapped alert as opened, and keeps the first mark', async () => {
    const res = await seen({ via: 'opened', alertId: ALERT })
    expect(res.status).toBe(200)
    expectApiHeaders(res)
    expect(alert()).toMatchObject({ seen_at: at(0), seen_via: 'opened' })
    vi.setSystemTime(NOW + 60_000)
    await seen({ via: 'seen', assignmentIds: [RIDE], loadedAgeMs: 0 })
    expect(alert()).toMatchObject({ seen_at: at(0), seen_via: 'opened' })
  })

  it('marks what was on the screen, and not an alert made after the data was read', async () => {
    // The screen shows data of 61 seconds ago; the alert is 60 seconds old.
    await seen({ via: 'seen', assignmentIds: [RIDE], loadedAgeMs: 61_000 })
    expect(alert().seen_at).toBeNull()
    await seen({ via: 'seen', assignmentIds: [RIDE], loadedAgeMs: 59_000 })
    expect(alert()).toMatchObject({ seen_at: at(0), seen_via: 'seen' })
  })

  it("answers the same for another driver's alert and changes nothing", async () => {
    for (const body of [
      { via: 'opened', alertId: ALERT },
      { via: 'seen', assignmentIds: [RIDE], loadedAgeMs: 0 },
      { via: 'opened', alertId: RIDE },
    ]) {
      const res = await seen(body, BORIS)
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ ok: true })
    }
    expect(alert().seen_at).toBeNull()
  })

  it('refuses a wrong body and a caller without a session', async () => {
    for (const body of [
      {}, { via: 'opened', alertId: 'x' }, { via: 'seen', assignmentIds: [], loadedAgeMs: 0 },
      { via: 'seen', assignmentIds: Array(51).fill(RIDE), loadedAgeMs: 0 },
    ]) {
      expect((await seen(body)).status).toBe(400)
    }
    expect((await seen({ via: 'opened', alertId: ALERT }, null)).status).toBe(401)
  })

  it('takes the largest allowed list', async () => {
    const ids = Array.from({ length: 50 }, (_, i) => `a0000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`)
    expect((await seen({ via: 'seen', assignmentIds: ids, loadedAgeMs: 86_400_000 })).status).toBe(200)
  })

  it('answers 503 when the mark could not be written', async () => {
    const failed = Promise.resolve({ error: { code: 'XX000' } })
    const update = () => ({ eq: () => ({ eq: () => ({ is: () => failed }) }) })
    h.client = {
      from: (table: string) => (table === 'driver_alerts' ? { update } : (db.client as unknown as { from: (t: string) => unknown }).from(table)),
    }
    expect((await seen({ via: 'opened', alertId: ALERT })).status).toBe(503)
  })
})
