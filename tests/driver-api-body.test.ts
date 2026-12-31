// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb } from './helpers/fake-driver-cabinet-db'
import { expectApiHeaders } from './helpers/driver-api-answers'

// Phase 104 plan 104-14 (security F-4): every route of the driver API that takes a body counts its bytes while reading,
// so a body without a declared length, or with a false one, is refused at the cap. The position route has its own cases
// in driver-api-position.test.ts.

const h = vi.hoisted(() => ({ client: null as unknown, checkRateLimit: vi.fn() }))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: () => {} }
})
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.client }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: h.checkRateLimit, getClientIp: () => '203.0.113.7' }))

import { POST as requestCode } from '@/app/api/driver/v1/auth/request-code/route'
import { POST as verify } from '@/app/api/driver/v1/auth/verify/route'
import { POST as respond } from '@/app/api/driver/v1/offers/[assignmentId]/respond/route'
import { POST as act } from '@/app/api/driver/v1/trips/[assignmentId]/actions/route'
import { sha256Hex } from '@/lib/driver-cabinet/auth'

const DRIVER = 'd0000000-0000-4000-8000-000000000001'
const ASSIGNMENT = 'a0000000-0000-4000-8000-000000000001'
const TOKEN = 'A'.repeat(43)
const ctx = { params: Promise.resolve({ assignmentId: ASSIGNMENT }) }

const ROUTES: Array<[string, number, (request: Request) => Promise<Response>]> = [
  ['auth/request-code', 1_000, (request) => requestCode(request)],
  ['auth/verify', 1_000, (request) => verify(request)],
  ['offers/respond', 1_000, (request) => respond(request, ctx)],
  ['trips/actions', 10_000, (request) => act(request, ctx)],
]

let db: FakeDriverCabinetDb

/** A request whose body is a stream: it declares no length unless the case says one. */
function streamed(pieces: string[], options: { end?: boolean; declared?: string; onCancel?: () => void } = {}) {
  const { end = true, declared, onCancel } = options
  const body = new ReadableStream({
    start(controller) {
      for (const piece of pieces) controller.enqueue(new TextEncoder().encode(piece))
      if (end) controller.close()
    },
    cancel: onCancel,
  })
  const headers = { Authorization: `Bearer ${TOKEN}`, ...(declared ? { 'content-length': declared } : {}) }
  return new Request('http://localhost/', { method: 'POST', headers, body, duplex: 'half' } as RequestInit)
}

async function answer(pending: Promise<Response>) {
  const res = await pending
  expectApiHeaders(res)
  return { status: res.status, body: await res.json() }
}

const writes = () => db.calls.filter((call) => call.op !== 'select' && call.table !== 'driver_sessions')

beforeEach(() => {
  db = createFakeDriverCabinetDb({
    drivers: [{ id: DRIVER, name: 'Ana', email: 'ana@example.com', cabinet_enabled: true }],
    driver_sessions: [
      {
        driver_id: DRIVER,
        token_hash: sha256Hex(TOKEN),
        client: 'app',
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        last_seen_at: new Date().toISOString(),
      },
    ],
  })
  h.client = db.client
  h.checkRateLimit.mockReset().mockResolvedValue({ allowed: true, remaining: 5, limit: 5 })
})

afterEach(() => {
  vi.useRealTimers()
})

describe.each(ROUTES)('%s', (_name, cap, call) => {
  it.each([undefined, '10'])('refuses one byte over the cap while reading, declared length %s', async (declared) => {
    const cancelled = vi.fn()
    const request = streamed([' '.repeat(cap), ' '], { end: false, declared, onCancel: cancelled })
    expect(await answer(call(request))).toEqual({ status: 413, body: { error: 'Payload too large' } })
    // the rest of the body is not waited for
    expect(cancelled).toHaveBeenCalledTimes(1)
    expect(writes()).toEqual([])
  })

  it('reads a body of exactly the cap', async () => {
    const res = await answer(call(streamed(['{}'.padEnd(cap, ' ')])))
    expect(res.status).toBe(400)
    expect(['invalid_payload', 'invalid_email']).toContain(res.body.error)
  })

  it('an empty body and text that is no JSON are 400 invalid_json', async () => {
    for (const pieces of [[], ['{']]) {
      expect(await answer(call(streamed(pieces)))).toEqual({ status: 400, body: { error: 'invalid_json' } })
    }
  })

  it('a body that never ends is 503 after 10 seconds: the app sends it again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let settled = false
    const pending = answer(call(streamed(['{'], { end: false }))).then((res) => {
      settled = true
      return res
    })
    await vi.advanceTimersByTimeAsync(9_999)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await pending).toEqual({ status: 503, body: { error: 'unavailable' } })
  })
})
