import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// Phase 98 plan 09 (D-15, D-16, STAT-06): the stop_mark variant of the driver progress route, the
// lib/stop-marks.ts wrapper over the 115 RPC, and the times-only reader for the driver sheet.

const REPO_ROOT = path.resolve(__dirname, '..')

const { stubFrom, stubRpc, mockCheckRateLimit, mockGetClientIp, mockAdvance } = vi.hoisted(() => ({
  stubFrom: vi.fn(),
  stubRpc: vi.fn(),
  mockCheckRateLimit: vi.fn(),
  mockGetClientIp: vi.fn(() => '127.0.0.1'),
  mockAdvance: vi.fn(),
}))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: (fn: () => unknown) => { void fn } }
})

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: vi.fn(() => ({ from: stubFrom, rpc: stubRpc })),
}))

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: mockCheckRateLimit,
  getClientIp: mockGetClientIp,
}))

vi.mock('@/lib/booking-status-service', () => ({ advanceBookingStatus: mockAdvance }))
vi.mock('@/lib/gnet-push', () => ({ pushGnetForTransition: vi.fn() }))
vi.mock('@/lib/start-gate', () => ({ getStartGate: vi.fn() }))

import { POST } from '@/app/api/driver/trip/[token]/progress/route'
import { parseStopGeo, markStop, loadStopMarksForDriver } from '@/lib/stop-marks'

const validToken = 'a0000004-0000-4000-8000-000000000004'
const driverId = 'a0000002-0000-4000-8000-000000000002'
const ASSIGNMENT_ID = 'assign-1'

function callRoute(body: unknown, token = validToken) {
  const req = new Request(`http://localhost/api/driver/trip/${token}/progress`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return POST(req, { params: Promise.resolve({ token }) })
}

function assignmentRow(overrides: { assignmentStatus?: string | null; bookingDriverId?: string | null } = {}) {
  return {
    id: ASSIGNMENT_ID,
    driver_id: driverId,
    status: overrides.assignmentStatus === undefined ? 'accepted' : overrides.assignmentStatus,
    bookings: {
      id: 'b0000001-0000-4000-8000-000000000001',
      status: 'on_board',
      driver_id: overrides.bookingDriverId === undefined ? driverId : overrides.bookingDriverId,
      booking_source: 'online',
      amount_eur: 120,
      pickup_utc: '2026-11-12T13:30:00Z',
      pickup_date: '2026-11-12',
      pickup_time: '14:30',
      origin_lat: 50.087,
      origin_lng: 14.421,
      origin_address: 'Old Town Square',
      completed_at: null,
      no_show_requested_at: null,
    },
  }
}

function mockLookup(data: unknown, error: unknown = null) {
  stubFrom.mockImplementation(() => ({
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data, error }) }),
    }),
  }))
}

const ARRIVED = '2026-12-19T10:00:00+00:00'

function rpcAnswer(over: Record<string, unknown> = {}) {
  return {
    status: 'saved',
    reason: null,
    stop: 1,
    arrived_at: ARRIVED,
    left_at: null,
    arrived_has_position: true,
    left_has_position: false,
    ...over,
  }
}

const GEO = { lat: 50.1, lng: 14.4, accuracy: 12 }

beforeEach(() => {
  vi.clearAllMocks()
  mockCheckRateLimit.mockResolvedValue({ allowed: true, remaining: 19, limit: 20 })
  mockGetClientIp.mockReturnValue('127.0.0.1')
  mockLookup(assignmentRow())
  stubRpc.mockResolvedValue({ data: rpcAnswer(), error: null })
})

describe('stop_mark through the progress route (D-15, D-16)', () => {
  it('a valid mark calls driver_mark_stop with the trip assignment and the position, and answers 200', async () => {
    const res = await callRoute({ action: 'stop_mark', stop: 1, event: 'arrive', geo: GEO })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      ok: true,
      stop: 1,
      arrivedAt: ARRIVED,
      leftAt: null,
      arrivalPosition: true,
      leavePosition: false,
    })
    expect(stubRpc).toHaveBeenCalledTimes(1)
    expect(stubRpc).toHaveBeenCalledWith('driver_mark_stop', {
      p_assignment_id: ASSIGNMENT_ID,
      p_stop: 1,
      p_event: 'arrive',
      p_lat: 50.1,
      p_lng: 14.4,
      p_accuracy: 12,
    })
    expect(mockAdvance).not.toHaveBeenCalled()
    expect(stubFrom).not.toHaveBeenCalledWith('bookings')
  })

  it.each([
    ['a latitude out of range', { lat: 200, lng: 14, accuracy: 5 }],
    ['a string', 'x'],
    ['a missing accuracy', { lat: 50, lng: 14 }],
    ['an accuracy out of range', { lat: 50, lng: 14, accuracy: 100001 }],
    ['null', null],
    ['an array', [50, 14, 5]],
  ])('%s: the mark is still sent, without a position, and never a 400', async (_label, geo) => {
    const res = await callRoute({ action: 'stop_mark', stop: 2, event: 'leave', geo })

    expect(res.status).toBe(200)
    expect(stubRpc).toHaveBeenCalledWith('driver_mark_stop', {
      p_assignment_id: ASSIGNMENT_ID,
      p_stop: 2,
      p_event: 'leave',
      p_lat: null,
      p_lng: null,
      p_accuracy: null,
    })
  })

  it('a missing geo is sent without a position and answers 200', async () => {
    const res = await callRoute({ action: 'stop_mark', stop: 1, event: 'arrive' })

    expect(res.status).toBe(200)
    expect(stubRpc).toHaveBeenCalledWith('driver_mark_stop', expect.objectContaining({
      p_lat: null,
      p_lng: null,
      p_accuracy: null,
    }))
  })

  it.each([
    { action: 'stop_mark', stop: 0, event: 'arrive' },
    { action: 'stop_mark', stop: 21, event: 'arrive' },
    { action: 'stop_mark', stop: 1.5, event: 'arrive' },
    { action: 'stop_mark', stop: '1', event: 'arrive' },
    { action: 'stop_mark', stop: 1, event: 'stay' },
    { action: 'stop_mark', stop: 1 },
    { action: 'stop_mark', event: 'arrive' },
    { action: 'stop_mark', stop: 1, event: 'arrive', time: '2026-12-19T10:00:00Z' },
    { action: 'stop_mark', stop: 1, event: 'arrive', at: 123 },
    { action: 'stop_mark', stop: 1, event: 'arrive', amount: 10 },
  ])('rejects %j with 400 Invalid payload before any Supabase call', async (body) => {
    const res = await callRoute(body)

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid payload' })
    expect(stubFrom).not.toHaveBeenCalled()
    expect(stubRpc).not.toHaveBeenCalled()
  })

  it('never forwards a time from the phone: no time parameter reaches the RPC', async () => {
    await callRoute({ action: 'stop_mark', stop: 1, event: 'arrive', geo: { ...GEO, timestamp: 1 } })

    const args = stubRpc.mock.calls[0][1] as Record<string, unknown>
    expect(Object.keys(args).sort()).toEqual(
      ['p_accuracy', 'p_assignment_id', 'p_event', 'p_lat', 'p_lng', 'p_stop'],
    )
  })

  it.each([
    ['not_on_board', 409],
    ['not_arrived', 409],
    ['unknown_stop', 409],
  ])('a refusal %s answers %i with the reason', async (reason, status) => {
    stubRpc.mockResolvedValue({
      data: rpcAnswer({ status: 'refused', reason, arrived_at: null, arrived_has_position: false }),
      error: null,
    })

    const res = await callRoute({ action: 'stop_mark', stop: 1, event: 'leave', geo: GEO })
    expect(res.status).toBe(status)
    expect(await res.json()).toEqual({ error: reason })
  })

  it('a refusal not_driver answers 400 invalid_token', async () => {
    stubRpc.mockResolvedValue({
      data: rpcAnswer({ status: 'refused', reason: 'not_driver', arrived_at: null, arrived_has_position: false }),
      error: null,
    })

    const res = await callRoute({ action: 'stop_mark', stop: 1, event: 'arrive' })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_token' })
  })

  it('an RPC error answers 500 update_failed and the log line has no position', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    stubRpc.mockResolvedValue({ data: null, error: { code: '57014', message: 'canceling statement' } })

    const res = await callRoute({ action: 'stop_mark', stop: 1, event: 'arrive', geo: GEO })
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'update_failed' })

    const printed = JSON.stringify(spy.mock.calls)
    expect(printed).not.toContain('50.1')
    expect(printed).not.toContain('14.4')
    spy.mockRestore()
  })

  it('a replay answers 200 with replay true and the stored times', async () => {
    stubRpc.mockResolvedValue({ data: rpcAnswer({ status: 'replay' }), error: null })

    const res = await callRoute({ action: 'stop_mark', stop: 1, event: 'arrive', geo: GEO })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({ ok: true, replay: true, stop: 1, arrivedAt: ARRIVED, leftAt: null })
  })

  it('no coordinate is ever in an answer', async () => {
    stubRpc.mockResolvedValue({
      data: { ...rpcAnswer(), arrived_lat: 50.1, arrived_lng: 14.4, arrived_accuracy_m: 12 },
      error: null,
    })

    const res = await callRoute({ action: 'stop_mark', stop: 1, event: 'arrive', geo: GEO })
    const text = JSON.stringify(await res.json())
    expect(text).not.toMatch(/lat|lng|accuracy/i)
    expect(text).not.toContain('50.1')
  })

  it('the rate limiter refusal answers 429 before any read, with the literal key', async () => {
    mockCheckRateLimit.mockResolvedValue({ allowed: false, remaining: 0, limit: 20 })

    const res = await callRoute({ action: 'stop_mark', stop: 1, event: 'arrive' })
    expect(res.status).toBe(429)
    expect(mockCheckRateLimit).toHaveBeenCalledWith('/api/driver/trip/progress', '127.0.0.1')
    expect(stubFrom).not.toHaveBeenCalled()
    expect(stubRpc).not.toHaveBeenCalled()
  })

  it('an unknown token and a declined assignment answer 400 invalid_token without calling the RPC', async () => {
    mockLookup(null, { message: 'Not found' })
    let res = await callRoute({ action: 'stop_mark', stop: 1, event: 'arrive' })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_token' })

    mockLookup(assignmentRow({ assignmentStatus: 'declined' }))
    res = await callRoute({ action: 'stop_mark', stop: 1, event: 'arrive' })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_token' })
    expect(stubRpc).not.toHaveBeenCalled()
  })
})

describe('parseStopGeo', () => {
  it('accepts a complete in-range position and the exact bounds', () => {
    expect(parseStopGeo(GEO)).toEqual(GEO)
    expect(parseStopGeo({ lat: -90, lng: 180, accuracy: 0 })).toEqual({ lat: -90, lng: 180, accuracy: 0 })
    expect(parseStopGeo({ lat: 90, lng: -180, accuracy: 100000 })).toEqual({ lat: 90, lng: -180, accuracy: 100000 })
  })

  it('keeps only the three fields', () => {
    expect(parseStopGeo({ ...GEO, altitude: 3, timestamp: 9 })).toEqual(GEO)
  })

  it.each([
    undefined,
    null,
    'x',
    42,
    [],
    {},
    { lat: 'a', lng: 1, accuracy: 1 },
    { lat: NaN, lng: 1, accuracy: 1 },
    { lat: Infinity, lng: 1, accuracy: 1 },
    { lat: 91, lng: 1, accuracy: 1 },
    { lat: 1, lng: -181, accuracy: 1 },
    { lat: 1, lng: 1, accuracy: -1 },
    { lat: 1, lng: 1, accuracy: 100000.5 },
    { lat: 1, lng: 1 },
  ])('drops %j', (raw) => {
    expect(parseStopGeo(raw)).toBeNull()
  })
})

describe('markStop (direct)', () => {
  const trip = {
    assignmentId: ASSIGNMENT_ID,
    assignmentDriverId: driverId,
    assignmentStatus: 'accepted',
    booking: assignmentRow().bookings,
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const client = { rpc: stubRpc } as any

  it('maps an unexpected RPC answer to 500 update_failed', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    stubRpc.mockResolvedValue({ data: { status: 'weird' }, error: null })

    const res = await markStop({ supabase: client, trip, stop: 1, event: 'arrive', geo: null })
    expect(res).toEqual({ httpStatus: 500, body: { error: 'update_failed' } })
    spy.mockRestore()
  })

  it('maps bad_event to 400 Invalid payload', async () => {
    stubRpc.mockResolvedValue({ data: rpcAnswer({ status: 'refused', reason: 'bad_event' }), error: null })

    const res = await markStop({ supabase: client, trip, stop: 1, event: 'arrive', geo: null })
    expect(res).toEqual({ httpStatus: 400, body: { error: 'Invalid payload' } })
  })
})

describe('loadStopMarksForDriver', () => {
  function mockMarks(data: unknown, error: unknown = null) {
    const order = vi.fn().mockResolvedValue({ data, error })
    const eq = vi.fn().mockReturnValue({ order })
    const select = vi.fn().mockReturnValue({ eq })
    stubFrom.mockImplementation(() => ({ select }))
    return { select, eq, order }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const client = { from: stubFrom } as any

  it('returns times and booleans only, never a number position', async () => {
    const { select, eq } = mockMarks([
      { stop_position: 1, arrived_at: ARRIVED, left_at: '2026-12-19T10:20:00+00:00', arrived_lat: 50.1, left_lat: null },
      { stop_position: 2, arrived_at: '2026-12-19T10:40:00+00:00', left_at: null, arrived_lat: null, left_lat: null },
    ])

    const marks = await loadStopMarksForDriver(client, 'b-1')

    expect(stubFrom).toHaveBeenCalledWith('booking_stop_marks')
    expect(select).toHaveBeenCalledWith('stop_position, arrived_at, left_at, arrived_lat, left_lat')
    expect(eq).toHaveBeenCalledWith('booking_id', 'b-1')
    expect(marks).toEqual([
      { position: 1, arrivedAt: ARRIVED, leftAt: '2026-12-19T10:20:00+00:00', hasArrivalPosition: true, hasLeavePosition: false },
      { position: 2, arrivedAt: '2026-12-19T10:40:00+00:00', leftAt: null, hasArrivalPosition: false, hasLeavePosition: false },
    ])
    expect(JSON.stringify(marks)).not.toContain('50.1')
  })

  it('returns an empty list on a read error', async () => {
    mockMarks(null, { message: 'boom' })
    expect(await loadStopMarksForDriver(client, 'b-1')).toEqual([])
  })
})

describe('source gates', () => {
  const stopMarksSrc = fs.readFileSync(path.join(REPO_ROOT, 'lib/stop-marks.ts'), 'utf8')
  const routeSrc = fs.readFileSync(path.join(REPO_ROOT, 'app/api/driver/trip/[token]/progress/route.ts'), 'utf8')
  const stepSrc = fs.readFileSync(path.join(REPO_ROOT, 'lib/driver-trip-step.ts'), 'utf8')

  it('no console call in lib/stop-marks.ts prints a coordinate', () => {
    expect(stopMarksSrc).not.toMatch(/console\.(log|error|warn)\([^)]*(lat|lng|accuracy|geo)/i)
  })

  it('the schema has the stop_mark variant and the route keeps its key and branch', () => {
    expect(stepSrc).toContain("z.literal('stop_mark')")
    expect(routeSrc).toContain("case 'stop_mark'")
    expect(routeSrc).toContain("checkRateLimit('/api/driver/trip/progress'")
  })

  it('the route still has no direct bookings query', () => {
    expect(routeSrc).not.toMatch(/\.from\(\s*['"`]bookings['"`]\s*\)/)
  })

  it('the wrapper uses the 115 RPC and has no time parameter', () => {
    expect(stopMarksSrc).toContain("rpc('driver_mark_stop'")
    expect(stopMarksSrc).not.toMatch(/p_(at|time|arrived_at|left_at)\b/)
  })
})
