// @vitest-environment node
/**
 * Phase 97 (plan 97-04): entry-point guards of pushGnetForTransition and the RPC wiring of the
 * default ledger. The claim-then-push model this file used to cover is gone; the order, once-only,
 * back-fill, terminal-code, retry and exhausted rules are tested in tests/gnet-push-engine.test.ts
 * (against the in-memory ledger that follows migration 111). Here the real createGnetPushLedger runs
 * against a mocked Supabase client, so the RPC names and parameter names are pinned.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const { mockPushGnetStatus, mockRpc, mockFrom, mockPublish } = vi.hoisted(() => ({
  mockPushGnetStatus: vi.fn(),
  mockRpc: vi.fn(),
  mockFrom: vi.fn(),
  mockPublish: vi.fn(),
}))

vi.mock('@/lib/gnet-client', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/gnet-client')>()
  return { ...actual, pushGnetStatus: mockPushGnetStatus }
})

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: () => ({ rpc: mockRpc, from: mockFrom }),
}))

vi.mock('@/lib/outbox', () => ({ publishOutboxDispatch: mockPublish }))

import { createGnetPushLedger, pushGnetForTransition } from '@/lib/gnet-push'

const BOOKING_ID = 'a1b2c3d4-e5f6-4789-a1b2-c3d4e5f6a7b8'

function push(status: string, bookingSource: string | null = 'gnet', kind?: 'status' | 'update') {
  return pushGnetForTransition({
    bookingId: BOOKING_ID,
    bookingSource,
    status,
    amountEur: 120,
    logTag: '[test-push]',
    kind,
  })
}

let errSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.clearAllMocks()
  mockPublish.mockResolvedValue(true)
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  errSpy.mockRestore()
})

describe('pushGnetForTransition entry guards', () => {
  it('a non-GNet booking makes no RPC and no push', async () => {
    await push('en_route', 'online')
    await push('en_route', null)
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
  })

  it.each(['pending', 'unpaid'])('status %s has no GNet mapping: no RPC and no push', async (status) => {
    await push(status)
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
  })

  it('an RPC error never rejects into the caller and sends nothing', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: '57014', message: 'db down' } })

    await expect(push('en_route')).resolves.toBeUndefined()

    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc.mock.calls[0][0]).toBe('gnet_push_plan')
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
    expect(mockPublish).not.toHaveBeenCalled()
    expect(errSpy).toHaveBeenCalledTimes(1)
    expect(String(errSpy.mock.calls[0][0])).toContain('[test-push] plan failed')
  })

  it('an RPC that throws never rejects either', async () => {
    mockRpc.mockRejectedValue(new Error('socket hang up'))
    await expect(push('en_route')).resolves.toBeUndefined()
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
  })

  it('kind update plans with a null target', async () => {
    // plan: nothing delivered yet; the drain that follows finds nothing open
    mockRpc.mockResolvedValueOnce({ data: { planned: 0, reason: 'nothing_delivered', watchdog_key: null }, error: null })
    mockRpc.mockResolvedValueOnce({ data: { row: null, reason: 'nothing_open', code: null, next_attempt_at: null }, error: null })

    await push('assigned', 'gnet', 'update')

    expect(mockRpc).toHaveBeenNthCalledWith(1, 'gnet_push_plan', {
      p_booking_id: BOOKING_ID,
      p_target: null,
      p_kind: 'update',
      p_extras: {},
    })
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
  })
})

describe('createGnetPushLedger RPC wiring', () => {
  it('plan, claim and record call the migration 111 functions with their parameter names', async () => {
    const ledger = createGnetPushLedger()

    mockRpc.mockResolvedValueOnce({ data: { planned: 2, reason: null, watchdog_key: 'gnet.push:x:s1' }, error: null })
    await expect(ledger.plan({ bookingId: BOOKING_ID, target: 'ASSIGNED', kind: 'status', extras: { a: 1 } })).resolves.toEqual({
      planned: 2,
      reason: null,
      watchdogKey: 'gnet.push:x:s1',
    })
    expect(mockRpc).toHaveBeenLastCalledWith('gnet_push_plan', {
      p_booking_id: BOOKING_ID,
      p_target: 'ASSIGNED',
      p_kind: 'status',
      p_extras: { a: 1 },
    })

    const row = { id: 'r1', booking_id: BOOKING_ID, seq: 4, code: 'ASSIGNED', kind: 'status', extras: {}, failed_attempts: 0 }
    mockRpc.mockResolvedValueOnce({ data: { row, reason: null, code: 'ASSIGNED', next_attempt_at: null }, error: null })
    await expect(ledger.claim(BOOKING_ID, 45)).resolves.toEqual({ row, reason: null, code: 'ASSIGNED', nextAttemptAt: null })
    expect(mockRpc).toHaveBeenLastCalledWith('gnet_push_claim', { p_booking_id: BOOKING_ID, p_lease_seconds: 45 })

    mockRpc.mockResolvedValueOnce({
      data: { state: 'failed', failed_attempts: 1, exhausted: false, closed: false, next_attempt_at: '2026-12-18T12:01:00Z' },
      error: null,
    })
    await expect(
      ledger.record({ id: 'r1', result: 'failed', error: 'boom', retrySeconds: 60, maxAutoRetries: 5 }),
    ).resolves.toEqual({ state: 'failed', failedAttempts: 1, exhausted: false, closed: false, nextAttemptAt: '2026-12-18T12:01:00Z', stale: false })
    expect(mockRpc).toHaveBeenLastCalledWith('gnet_push_record', {
      p_id: 'r1',
      p_result: 'failed',
      p_error: 'boom',
      p_retry_seconds: 60,
      p_max_auto_retries: 5,
    })
  })

  it('every method throws on an RPC error', async () => {
    const ledger = createGnetPushLedger()
    mockRpc.mockResolvedValue({ data: null, error: { code: '42883', message: 'function does not exist' } })

    await expect(ledger.plan({ bookingId: BOOKING_ID, target: 'CONFIRMED', kind: 'status' })).rejects.toThrow('gnet_push_plan failed')
    await expect(ledger.claim(BOOKING_ID, 45)).rejects.toThrow('gnet_push_claim failed')
    await expect(
      ledger.record({ id: 'r1', result: 'delivered', error: null, retrySeconds: 60, maxAutoRetries: 5 }),
    ).rejects.toThrow('gnet_push_record failed')
  })
})
