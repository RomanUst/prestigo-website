// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb } from './helpers/fake-driver-cabinet-db'
import { expectApiHeaders, failingReads } from './helpers/driver-api-answers'
import { makeWorld } from './helpers/chat-world'

// Phase 105 plan 105-13 (APP-11, T-105-24): a deletion request reaches the office once, however often it is repeated,
// and the account stays open.

const h = vi.hoisted(() => ({ client: null as unknown, checkRateLimit: vi.fn(), enqueue: vi.fn(), dispatch: vi.fn(), send: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.client }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: h.checkRateLimit, getClientIp: () => '203.0.113.7' }))
vi.mock('@/lib/outbox', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/outbox')>()),
  enqueueOutboxEventOutcome: h.enqueue,
  dispatchAfterResponse: h.dispatch,
}))
vi.mock('resend', () => ({ Resend: class { emails = { send: h.send } } }))

import { POST } from '@/app/api/driver/v1/account-deletion/route'
import { sha256Hex } from '@/lib/driver-cabinet/auth'
import { loadDriverDeletionRequests } from '@/lib/driver-deletion'
import { sendAccountDeletionAlert } from '@/lib/email'
import { driverDeletionKey, parseOutboxKey } from '@/lib/outbox'
import { outboxErrorHint, outboxEventLabel } from '@/lib/outbox-labels'
import { accountDeletionResponseSchema } from '@/shared/driver-api'

const DRIVER = 'd0000000-0000-4000-8000-000000000001'
const DEMO = 'd0000000-0000-4000-8000-000000000004'
const TOKENS: Record<string, string> = { [DRIVER]: 'A'.repeat(43), [DEMO]: 'D'.repeat(43) }
const NOW = Date.parse('2026-12-31T10:00:00.000Z')
const DAY = 86_400_000
const KEY = driverDeletionKey(DRIVER, NOW)

let db: FakeDriverCabinetDb
let logs: string[]

const call = (token: string | null = TOKENS[DRIVER], body?: string) =>
  POST(
    new Request('http://localhost/api/driver/v1/account-deletion', {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body,
    }),
  )
const rows = () => db.tables.integration_outbox

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  vi.stubEnv('MANAGER_EMAIL', 'office@example.com')
  vi.stubEnv('RESEND_API_KEY', 'test')
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://site.example')
  h.checkRateLimit.mockReset().mockResolvedValue({ allowed: true })
  h.dispatch.mockReset()
  h.send.mockReset().mockResolvedValue({ data: { id: 'm' }, error: null })
  // outbox_enqueue: ON CONFLICT (idempotency_key) DO NOTHING
  h.enqueue.mockReset().mockImplementation(async (e: { eventType: string; aggregateId: string; idempotencyKey: string }) => {
    if (rows().some((r) => r.idempotency_key === e.idempotencyKey)) return 'duplicate'
    rows().push({ event_type: e.eventType, aggregate_id: e.aggregateId, idempotency_key: e.idempotencyKey, created_at: new Date().toISOString() })
    return 'inserted'
  })
  logs = []
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => void logs.push(args.map(String).join(' ')))
  }
  db = createFakeDriverCabinetDb({
    drivers: [
      { id: DRIVER, name: 'Ana Driver', email: 'ana@example.com', cabinet_enabled: true },
      { id: DEMO, name: 'Demo', email: 'demo@example.com', cabinet_enabled: true, is_demo: true, is_test: true },
    ],
    driver_sessions: [DRIVER, DEMO].map((id) => ({
      driver_id: id, token_hash: sha256Hex(TOKENS[id]), client: 'app', expires_at: '2999-01-01T00:00:00Z', last_seen_at: new Date(NOW).toISOString(),
    })),
    integration_outbox: [],
  })
  h.client = db.client
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('POST /api/driver/v1/account-deletion', () => {
  it('stores one request with ids only and arms the mail', async () => {
    const res = await call()
    expect(res.status).toBe(200)
    expectApiHeaders(res)
    const body = await res.json()
    expect(body).toEqual({ ok: true, requestedAt: '2026-12-31T10:00:00.000Z' })
    expect(accountDeletionResponseSchema.parse(body)).toEqual(body)
    expect(h.enqueue).toHaveBeenCalledWith({
      eventType: 'alert.driver_deletion', aggregateType: 'driver', aggregateId: DRIVER, idempotencyKey: KEY,
    })
    expect(h.dispatch).toHaveBeenCalledExactlyOnceWith(KEY)
  })

  it('answers a repeat with the time of the first one and tells nobody again', async () => {
    const first = await (await call()).json()
    vi.setSystemTime(NOW + 3 * DAY)
    expect(await (await call()).json()).toEqual(first)
    expect(rows()).toHaveLength(1)
    expect(h.dispatch).toHaveBeenCalledOnce()
  })

  it('two taps at the same moment make one request', async () => {
    const answers = await Promise.all([call(), call()])
    expect(answers.map((r) => r.status)).toEqual([200, 200])
    expect(rows()).toHaveLength(1)
    expect(h.dispatch).toHaveBeenCalledOnce()
  })

  it('tells the office again after 30 days', async () => {
    await call()
    vi.setSystemTime(NOW + 31 * DAY)
    await call()
    expect(h.dispatch).toHaveBeenCalledTimes(2)
  })

  it('keeps the account open and signed in', async () => {
    const before = structuredClone([db.tables.drivers, db.tables.driver_sessions.length])
    await call()
    expect([db.tables.drivers, db.tables.driver_sessions.length]).toEqual(before)
  })

  it('takes the driver from the session, never from the body', async () => {
    await call(TOKENS[DRIVER], JSON.stringify({ driverId: DEMO }))
    expect(rows().map((r) => r.aggregate_id)).toEqual([DRIVER])
  })

  it('gives the demo driver the same answer and stores and sends nothing', async () => {
    const res = await call(TOKENS[DEMO])
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, requestedAt: '2026-12-31T10:00:00.000Z' })
    expect(h.enqueue).not.toHaveBeenCalled()
    expect(h.dispatch).not.toHaveBeenCalled()
  })

  it('answers 401 without a session and 429 over the limit, and stores nothing', async () => {
    expect((await call(null)).status).toBe(401)
    h.checkRateLimit.mockResolvedValue({ allowed: false })
    expect((await call()).status).toBe(429)
    expect(h.checkRateLimit).toHaveBeenLastCalledWith('/api/driver/v1/account-deletion', expect.anything())
    expect(rows()).toEqual([])
  })

  it.each(['drivers', 'integration_outbox'])('answers 503 when %s cannot be read, never a false yes', async (table) => {
    h.client = failingReads(db.client as never, (t, columns) => t === table && columns !== '*' && !columns.includes('drivers!'))
    expect((await call()).status).toBe(503)
    expect(h.dispatch).not.toHaveBeenCalled()
  })

  it('answers 503 when the request could not be stored', async () => {
    h.enqueue.mockResolvedValue('error')
    expect((await call()).status).toBe(503)
    expect(h.dispatch).not.toHaveBeenCalled()
  })
})

describe('the key and its labels', () => {
  it('is read back by the parser', () => {
    expect(parseOutboxKey(KEY)).toMatchObject({ eventType: 'alert.driver_deletion', aggregateId: DRIVER })
    expect(parseOutboxKey(`alert.driver_deletion:${DRIVER}`)).toBeNull()
  })
  it('has words on the Outbox page', () => {
    expect(outboxEventLabel('alert.driver_deletion')).toBe('Driver account deletion')
    expect(outboxErrorHint('mail_failed_exhausted')).toContain('/admin/drivers')
  })
})

describe('the mail to the office', () => {
  it('goes to the office once, without a CRM or a chat server', async () => {
    const w = makeWorld({})
    expect(await w.dispatch(KEY, { crm: null, config: null, chatwoot: null, chatwootConfig: null })).toEqual({ outcome: 'sent' })
    expect(h.send).toHaveBeenCalledOnce()
    const mail = h.send.mock.calls[0][0]
    expect(mail.to).toEqual(['office@example.com'])
    expect(mail.subject).toBe('Driver asks to delete the account')
    expect(mail.text).toContain('Ana Driver asked in the driver app')
    expect(mail.text).toContain('https://site.example/admin/drivers')
    expect(mail.text).not.toContain('ana@example.com')
    expect(w.outbox.rows.get(KEY)?.status).toBe('sent')
    expect(logs.join('\n')).not.toContain('Ana')
  })

  it('is tried again when it was not accepted', async () => {
    h.send.mockResolvedValue({ data: null, error: { name: 'rate_limit' } })
    const w = makeWorld({})
    expect(await w.dispatch(KEY)).toEqual({ outcome: 'rescheduled', code: 'mail_failed' })
    expect(w.outbox.rows.get(KEY)?.status).toBe('pending')
  })

  it.each(['gone', 'deleted, the row kept for the rides'])('is not sent for a driver who is %s', async (how) => {
    if (how === 'gone') db.tables.drivers.length = 0
    else for (const driver of db.tables.drivers) driver.deleted_at = '2026-12-31T10:00:00Z'
    expect(await makeWorld({}).dispatch(KEY)).toEqual({ outcome: 'skipped', code: 'driver_gone' })
    expect(h.send).not.toHaveBeenCalled()
  })

  it('keeps a name on one line, marks a test driver, and says false without an address', async () => {
    await sendAccountDeletionAlert({ driverName: 'Ana\r\nBcc: x', isTest: true })
    expect(h.send.mock.calls[0][0].subject).toBe('[TEST] Driver asks to delete the account')
    expect(h.send.mock.calls[0][0].text.split('\n')[0]).toContain('Ana Bcc: x asked')
    vi.stubEnv('MANAGER_EMAIL', '')
    expect(await sendAccountDeletionAlert({ driverName: 'Ana', isTest: false })).toBe(false)
  })
})

describe('the mark in the admin', () => {
  it('takes the newest request of each driver', async () => {
    await call()
    vi.setSystemTime(NOW + 31 * DAY)
    await call()
    expect(await loadDriverDeletionRequests(db.client)).toEqual(new Map([[DRIVER, new Date(NOW + 31 * DAY).toISOString()]]))
  })
  it('says null when the requests cannot be read', async () => {
    expect(await loadDriverDeletionRequests(failingReads(db.client as never, () => true) as never)).toBeNull()
  })
})
