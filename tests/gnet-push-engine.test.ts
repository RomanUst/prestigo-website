// @vitest-environment node
/**
 * Phase 97, plan 97-04 (STAT-01, STAT-02, STAT-03): the GNet push engine over the status ledger.
 * The engine plans through the ledger, publishes the watchdog, then drains: claim the head row, send,
 * record. The ledger here is the in-memory double that follows migration 111 (tests/helpers/
 * gnet-ledger-double.ts); GNet, the sleep between sends and the watchdog publish are injected, so no
 * network call and no database. The order rules (back-fill, once-only, terminal codes) live in the
 * double exactly as in the SQL; these tests prove the engine sends what the claim hands out and
 * records what happened.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  pushGnetForTransition,
  deliverPlannedGnetPushes,
  drainGnetPushes,
  type GnetPushEngineDeps,
  type GnetPushLedger,
} from '@/lib/gnet-push'
import { createLedgerDouble, type LedgerDouble } from './helpers/gnet-ledger-double'

const TAG = '[test-engine]'

let errSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  errSpy.mockRestore()
})

function setup(d: LedgerDouble, over: Partial<GnetPushEngineDeps> = {}) {
  const send = vi.fn().mockResolvedValue(undefined)
  const sleep = vi.fn().mockResolvedValue(undefined)
  const publish = vi.fn().mockResolvedValue(true)
  const deps: GnetPushEngineDeps = {
    ledger: d.ledger,
    send,
    sleep,
    publish,
    loadContext: d.loadContext,
    ...over,
  }
  return { deps, send, sleep, publish }
}

function push(
  d: LedgerDouble,
  deps: GnetPushEngineDeps,
  status: string,
  over: { bookingSource?: string | null; kind?: 'status' | 'update' } = {},
) {
  return pushGnetForTransition(
    {
      bookingId: d.bookingId,
      bookingSource: over.bookingSource === undefined ? 'gnet' : over.bookingSource,
      status,
      amountEur: 120,
      logTag: TAG,
      kind: over.kind,
    },
    deps,
  )
}

describe('engine tracer: a confirmed partner booking reaches GNet as one priced CONFIRMED', () => {
  it('plans, claims, sends CONFIRMED with the agreed price and ends delivered', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, booking: { status: 'confirmed', amountEur: 99 } })
    const { deps, send } = setup(d)

    await push(d, deps, 'confirmed')

    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith(
      'RES-1',
      'CONFIRMED',
      '120.00',
      expect.objectContaining({ transactionId: 'TX-1', providerResNo: 'PR-0001' }),
    )
    expect(d.rows).toHaveLength(1)
    expect(d.rows[0]).toMatchObject({ code: 'CONFIRMED', state: 'delivered' })
  })

  it('publishes the watchdog key returned by plan once, delayed by 60 seconds', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    const { deps, publish } = setup(d)

    await push(d, deps, 'confirmed')

    expect(publish).toHaveBeenCalledTimes(1)
    expect(publish).toHaveBeenCalledWith(expect.stringMatching(/^gnet\.push:.+:s\d+$/), {
      delaySeconds: 60,
      dedupSuffix: 'p',
    })
  })

  it('a second confirmed plans nothing and sends nothing', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    const { deps, send, publish } = setup(d)

    await push(d, deps, 'confirmed')
    await push(d, deps, 'confirmed')

    expect(send).toHaveBeenCalledTimes(1)
    expect(publish).toHaveBeenCalledTimes(1)
    expect(d.rows).toHaveLength(1)
  })

  it('a non-GNet booking or an unmapped status makes no ledger call', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    const { deps, send } = setup(d)

    await push(d, deps, 'confirmed', { bookingSource: 'online' })
    await push(d, deps, 'confirmed', { bookingSource: null })
    await push(d, deps, 'pending')
    await push(d, deps, 'unpaid')

    expect(d.calls.plan).toHaveLength(0)
    expect(d.calls.claim).toHaveLength(0)
    expect(send).not.toHaveBeenCalled()
  })

  it('a failing send never rejects into the caller: the row is failed, the drain stops with reason failed', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    const send = vi.fn().mockRejectedValue(new Error('GNet timeout'))
    const { deps } = setup(d, { send })

    await expect(push(d, deps, 'confirmed')).resolves.toBeUndefined()
    expect(d.rows[0]).toMatchObject({ code: 'CONFIRMED', state: 'failed', failed_attempts: 1 })

    const d2 = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await d2.ledger.plan({ bookingId: d2.bookingId, target: 'CONFIRMED', kind: 'status' })
    const { deps: deps2 } = setup(d2, { send })
    const result = await drainGnetPushes(d2.bookingId, { source: 'manual', deps: deps2 })
    expect(result.sent).toEqual([])
    expect(result.stop.reason).toBe('failed')
    expect(result.stop.code).toBe('CONFIRMED')
    expect(result.stop.nextAttemptAt).toEqual(expect.any(String))
  })

  it('a failing plan RPC is logged as one line, creates no row and no watchdog, and never rejects', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    const broken: GnetPushLedger = {
      ...d.ledger,
      plan: vi.fn().mockRejectedValue(new Error('db down')),
      claim: vi.fn(),
    }
    const { deps, send, publish } = setup(d, { ledger: broken })

    await expect(push(d, deps, 'confirmed')).resolves.toBeUndefined()

    expect(broken.claim).not.toHaveBeenCalled()
    expect(publish).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    expect(errSpy).toHaveBeenCalledTimes(1)
    const line = String(errSpy.mock.calls[0][0])
    expect(line.startsWith(TAG)).toBe(true)
    expect(line).toContain('plan failed')
    expect(line).toContain(d.bookingId)
    expect(line).toContain('CONFIRMED')
  })
})

describe('deliverPlannedGnetPushes', () => {
  it('publishes the watchdog only when a key is given, then drains', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'CONFIRMED', kind: 'status' })
    const { deps, send, publish } = setup(d)

    const withoutKey = await deliverPlannedGnetPushes(d.bookingId, null, 'manual', deps)
    expect(publish).not.toHaveBeenCalled()
    expect(withoutKey.sent).toEqual(['CONFIRMED'])
    expect(send).toHaveBeenCalledTimes(1)

    await deliverPlannedGnetPushes(d.bookingId, 'gnet.push:x:s1', 'manual', deps)
    expect(publish).toHaveBeenCalledWith('gnet.push:x:s1', { delaySeconds: 60, dedupSuffix: 'p' })
  })
})
