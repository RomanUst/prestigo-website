/**
 * @vitest-environment node
 */
// Phase 100-08 (D-06): the main statistics route leaves test reservations out of every one of its direct queries. The
// three sub-tabs read through stats_trips() (migration 121) and are not covered here. The route has its own local admin
// guard on createClient() + auth.getUser(), so the mocks of tests/admin-stats-routes.test.ts do not reach it.
import { readFileSync } from 'fs'
import { resolve } from 'path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { getUser, serviceFrom } = vi.hoisted(() => ({ getUser: vi.fn(), serviceFrom: vi.fn() }))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser } })),
}))
vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: vi.fn(() => ({ from: serviceFrom })),
}))

import { GET } from '@/app/api/admin/stats/route'

// ── Recording query double ──────────────────────────────────────────────────

type Call = [method: string, ...args: unknown[]]
type Chain = { table: string; calls: Call[] }
type Answer = { data: unknown[]; count: number; error: null }

let chains: Chain[]
let answer: (chain: Chain) => Answer

function recordingQuery(table: string) {
  const chain: Chain = { table, calls: [] }
  chains.push(chain)
  const builder: Record<string, unknown> = {
    then: (onFulfilled: (value: Answer) => unknown) => Promise.resolve(answer(chain)).then(onFulfilled),
  }
  for (const method of ['select', 'eq', 'neq', 'in', 'gte', 'lte']) {
    builder[method] = (...args: unknown[]) => {
      chain.calls.push([method, ...args])
      return builder
    }
  }
  return builder
}

const ADMIN = { id: 'admin-uid', app_metadata: { is_admin: true } }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-16T10:00:00.000Z'))
  chains = []
  answer = () => ({ data: [], count: 0, error: null })
  getUser.mockReset()
  getUser.mockResolvedValue({ data: { user: ADMIN }, error: null })
  serviceFrom.mockReset()
  serviceFrom.mockImplementation(recordingQuery)
})

afterEach(() => {
  vi.useRealTimers()
})

// ── Source pin ──────────────────────────────────────────────────────────────

describe('main statistics route source (D-06)', () => {
  const source = readFileSync(resolve(__dirname, '../app/api/admin/stats/route.ts'), 'utf-8')

  it('filters exactly eight queries on is_test', () => {
    expect(source.match(/\.eq\('is_test', false\)/g) ?? []).toHaveLength(8)
  })

  it('leaves no bookings query without the filter', () => {
    // Each segment runs from one from( call to the next one, cut at the end of the Promise.all list or at a blank line,
    // so the filter has to sit inside the statement of its own query.
    const statements = source
      .split(/\.from\(/)
      .slice(1)
      .filter((segment) => /^\s*['"`]bookings['"`]/.test(segment))
      .map((segment) => segment.split(/\n\s*\]\)|\n\s*\n/)[0])
    expect(statements.length).toBeGreaterThan(0)
    for (const statement of statements) {
      expect(statement).toContain(".eq('is_test', false)")
    }
  })
})

// ── Route ───────────────────────────────────────────────────────────────────

describe('GET /api/admin/stats', () => {
  it('sends eq is_test false to the database client once on each of the eight queries', async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    expect(chains).toHaveLength(8)
    for (const chain of chains) {
      expect(chain.table).toBe('bookings')
      expect(chain.calls.filter(([method, column]) => method === 'eq' && column === 'is_test')).toEqual([
        ['eq', 'is_test', false],
      ])
    }
  })

  it('answers 401 without a session and reads no booking', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null })
    const res = await GET()
    expect(res.status).toBe(401)
    expect(serviceFrom).not.toHaveBeenCalled()
  })

  it('answers 403 to a session that is not an admin and reads no booking', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'u', app_metadata: {} } }, error: null })
    const res = await GET()
    expect(res.status).toBe(403)
    expect(serviceFrom).not.toHaveBeenCalled()
  })

  it('keeps the answer shape for real bookings', async () => {
    answer = () => ({
      data: [{ amount_czk: 1500, vehicle_class: 'business', trip_type: 'transfer', pickup_date: '2026-12-10' }],
      count: 1,
      error: null,
    })
    const res = await GET()
    const json = await res.json()
    expect(Object.keys(json)).toEqual(['counts', 'revenue', 'byVehicleClass', 'byTripType', 'monthlyRevenue'])
    expect(json.counts).toEqual({ today: 1, thisWeek: 1, thisMonth: 1 })
    expect(json.revenue).toEqual({ currentMonth: 1500, previousMonth: 1500 })
    expect(json.byVehicleClass).toEqual([{ vehicle_class: 'business', revenue: 1500 }])
    expect(json.byTripType).toEqual([{ trip_type: 'transfer', revenue: 1500 }])
    expect(json.monthlyRevenue).toHaveLength(12)
    expect(json.monthlyRevenue[11]).toEqual({ month: 'Dec 2026', revenue: 1500 })
  })
})
