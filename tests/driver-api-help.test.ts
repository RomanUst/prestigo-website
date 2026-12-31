// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb } from './helpers/fake-driver-cabinet-db'
import { expectApiHeaders, failingReads } from './helpers/driver-api-answers'

// Phase 105 plan 105-13 (APP-08, T-105-23): the chat identity of the signed-in driver, and of nobody else.

const h = vi.hoisted(() => ({ client: null as unknown, checkRateLimit: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.client }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: h.checkRateLimit, getClientIp: () => '203.0.113.7' }))

import { GET } from '@/app/api/driver/v1/help/route'
import { sha256Hex } from '@/lib/driver-cabinet/auth'
import { helpResponseSchema } from '@/shared/driver-api'

const DRIVER = 'd0000000-0000-4000-8000-000000000001'
const OTHER = 'd0000000-0000-4000-8000-000000000002'
const TOKEN = 'A'.repeat(43)
const SECRET = 'test-widget-secret'
const aid = (n: number) => `a0000000-0000-4000-8000-00000000000${n}`
const bid = (n: number) => `b0000000-0000-4000-8000-00000000000${n}`

let db: FakeDriverCabinetDb
let logs: string[]

const call = (query = '', token: string | null = TOKEN) =>
  GET(new Request(`http://localhost/api/driver/v1/help${query}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} }))

beforeEach(() => {
  vi.stubEnv('CHATWOOT_BASE_URL', 'https://chat.example.com')
  vi.stubEnv('CHATWOOT_DRIVER_WEBSITE_TOKEN', 'driver-inbox')
  vi.stubEnv('CHATWOOT_DRIVER_WIDGET_HMAC_SECRET', SECRET)
  h.checkRateLimit.mockReset().mockResolvedValue({ allowed: true })
  logs = []
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => void logs.push(args.map(String).join(' ')))
  }
  db = createFakeDriverCabinetDb({
    drivers: [
      { id: DRIVER, name: 'Ana Driver', email: 'ana@example.com', cabinet_enabled: true },
      { id: OTHER, name: 'Boris', email: 'boris@example.com', cabinet_enabled: true },
    ],
    driver_sessions: [
      { driver_id: DRIVER, token_hash: sha256Hex(TOKEN), client: 'app', expires_at: '2999-01-01T00:00:00Z', last_seen_at: new Date().toISOString() },
    ],
    bookings: [1, 2, 3].map((n) => ({ id: bid(n), booking_reference: `PRG-${n}`, status: 'assigned' })),
    driver_assignments: [
      { id: aid(1), booking_id: bid(1), driver_id: DRIVER, status: 'accepted', created_at: '2026-12-01T00:00:00Z' },
      { id: aid(2), booking_id: bid(2), driver_id: OTHER, status: 'accepted', created_at: '2026-12-01T00:00:00Z' },
      // given away since
      { id: aid(3), booking_id: bid(3), driver_id: DRIVER, status: 'declined', created_at: '2026-12-01T00:00:00Z' },
      { id: aid(4), booking_id: bid(3), driver_id: OTHER, status: 'accepted', created_at: '2026-12-02T00:00:00Z' },
    ],
  })
  h.client = db.client
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('GET /api/driver/v1/help', () => {
  it('gives the driver of the session, signed', async () => {
    const res = await call()
    expect(res.status).toBe(200)
    expectApiHeaders(res)
    const body = await res.json()
    expect(helpResponseSchema.parse(body)).toEqual(body)
    expect(body).toEqual({
      enabled: true,
      baseUrl: 'https://chat.example.com',
      websiteToken: 'driver-inbox',
      user: {
        identifier: `driver:${DRIVER}`,
        identifierHash: createHmac('sha256', SECRET).update(`driver:${DRIVER}`).digest('hex'),
        name: 'Ana Driver (driver)',
        email: null,
        phone: null,
      },
      conversation: { chat_role: 'driver', driver_trip_ref: 'DRIVER-APP' },
    })
  })

  it('ignores a driver id in the address', async () => {
    const body = await (await call(`?driverId=${OTHER}`)).json()
    expect(body.user.identifier).toBe(`driver:${DRIVER}`)
  })

  it('names the trip when it is his', async () => {
    expect((await (await call(`?assignmentId=${aid(1)}`)).json()).conversation.driver_trip_ref).toBe('PRG-1')
  })

  it.each([
    ['another driver’s', aid(2)],
    ['a trip given away', aid(3)],
    ['an unknown one', aid(9)],
    ['a malformed one', 'x'],
    ['an empty one', ''],
  ])('refuses %s with one answer and no identity', async (_name, id) => {
    const res = await call(`?assignmentId=${id}`)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'not_available' })
  })

  it('says that the chat is off when it is not set up', async () => {
    vi.stubEnv('CHATWOOT_BASE_URL', '')
    const body = await (await call()).json()
    expect(body).toEqual({ enabled: false })
    expect(helpResponseSchema.parse(body)).toEqual(body)
  })

  it.each([
    ['no token', null],
    ['an unknown token', 'Z'.repeat(43)],
  ])('answers 401 with %s', async (_name, token) => {
    const res = await call('', token)
    expect(res.status).toBe(401)
    expectApiHeaders(res)
  })

  it('answers 429 by address and by session, with its own key', async () => {
    h.checkRateLimit.mockResolvedValue({ allowed: false })
    expect((await call()).status).toBe(429)
    h.checkRateLimit.mockImplementation(async (key: string) => ({ allowed: !key.endsWith('#session') }))
    expect((await call()).status).toBe(429)
    expect(h.checkRateLimit).toHaveBeenLastCalledWith('/api/driver/v1/help#session', expect.anything())
  })

  it.each([
    ['the driver', (table: string, columns: string) => table === 'drivers' && columns === 'name', ''],
    ['the assignment', (table: string) => table === 'driver_assignments', `?assignmentId=${aid(1)}`],
    ['the booking', (table: string) => table === 'bookings', `?assignmentId=${aid(1)}`],
  ])('answers 503 when %s cannot be read', async (_name, broken, query) => {
    h.client = failingReads(db.client as never, broken)
    const res = await call(query)
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'unavailable' })
  })

  it('logs no name, identity or hash', async () => {
    const { user } = await (await call(`?assignmentId=${aid(1)}`)).json()
    h.client = failingReads(db.client as never, (table) => table === 'bookings')
    await call(`?assignmentId=${aid(1)}`)
    for (const secret of ['Ana', DRIVER, user.identifierHash]) expect(logs.join('\n')).not.toContain(secret)
  })
})
