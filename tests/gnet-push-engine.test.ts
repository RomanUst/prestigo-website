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
  GNET_PUSH_PLAN_ATTEMPTS,
  GNET_PUSH_PLAN_RETRY_MS,
  GNET_PUSH_ASSIGNED_GAP_MS,
  buildGnetPushRequest,
  classifyGnetPushError,
  signinCause,
  type GnetLedgerRow,
  type GnetPushEngineDeps,
  type GnetPushLedger,
  type GnetCloseVersionWire,
  type GnetSendContext,
} from '@/lib/gnet-push'
import { buildCloseLines, closeVersionToFees } from '@/lib/gnet-close-lines'
import { GnetClientError, type GnetHttpAttempt, type GnetPushDetails } from '@/lib/gnet-client'
import { GnetTokenError } from '@/lib/gnet-token'
import {
  DECLINE_REASON_CODES,
  GNET_CHAIN_CODES,
  GNET_PUSH_CODES,
  GNET_PUSH_SEND_GAP_MS,
  declineProviderNote,
  type GnetPushCode,
} from '@/lib/gnet-push-state'
import { CLOSE_CORRECTION_WINDOW_MS, createLedgerDouble, LEDGER_STATES, type LedgerDouble } from './helpers/gnet-ledger-double'
import { latestCheckValues, loadMigration } from './helpers/latest-migration'

// The default writer of the exchange rows; setup() passes its own no-op, so only the case about the default sees this.
const { mockRecordOutbound } = vi.hoisted(() => ({ mockRecordOutbound: vi.fn() }))
vi.mock('@/lib/gnet-exchange-writer', () => ({ recordOutboundExchanges: mockRecordOutbound }))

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
  const recordExchanges = vi.fn().mockResolvedValue(undefined)
  const deps: GnetPushEngineDeps = {
    ledger: d.ledger,
    send,
    sleep,
    publish,
    loadContext: d.loadContext,
    recordExchanges,
    ...over,
  }
  return { deps, send, sleep, publish, recordExchanges }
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
})

describe('review WR-05: a failed plan is retried, then queued as a re-plan row', () => {
  /** A ledger whose plan always throws. */
  function brokenLedger(d: LedgerDouble): GnetPushLedger {
    return { ...d.ledger, plan: vi.fn().mockRejectedValue(new Error('db down')), claim: vi.fn() }
  }

  function replanSetup(d: LedgerDouble, over: Partial<GnetPushEngineDeps> = {}) {
    const enqueue = vi.fn().mockResolvedValue('inserted')
    const notQueued = vi.fn().mockResolvedValue(undefined)
    const loadBookingReference = vi.fn().mockResolvedValue('PRG-20990510-AAAAAA')
    const base = setup(d, {
      ledger: brokenLedger(d),
      enqueue: enqueue as unknown as GnetPushEngineDeps['enqueue'],
      alerts: { notQueued },
      loadBookingReference,
      ...over,
    })
    return { ...base, enqueue, notQueued, loadBookingReference }
  }

  it('the constants are three attempts, 500 ms apart', () => {
    expect(GNET_PUSH_PLAN_ATTEMPTS).toBe(3)
    expect(GNET_PUSH_PLAN_RETRY_MS).toBe(500)
  })

  it('a plan that throws twice and then answers is planned on the third attempt: drained, nothing enqueued', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    const realPlan = d.ledger.plan.bind(d.ledger)
    const plan = vi
      .fn()
      .mockRejectedValueOnce(new Error('db down'))
      .mockRejectedValueOnce(new Error('db down'))
      .mockImplementation(realPlan)
    const { deps, send, sleep, enqueue } = replanSetup(d, { ledger: { ...d.ledger, plan } })

    await push(d, deps, 'confirmed')

    expect(plan).toHaveBeenCalledTimes(3)
    expect(sleep).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenNthCalledWith(1, GNET_PUSH_PLAN_RETRY_MS)
    expect(send).toHaveBeenCalledTimes(1)
    expect(enqueue).not.toHaveBeenCalled()
  })

  it("a plan that always fails queues a re-plan row: three attempts, one gnet.push row keyed :p, published delayed, no send", async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, booking: { status: 'cancelled' } })
    const { deps, send, sleep, publish, enqueue, notQueued } = replanSetup(d)

    await expect(push(d, deps, 'cancelled')).resolves.toBeUndefined()

    expect(deps.ledger!.plan).toHaveBeenCalledTimes(3)
    expect(sleep).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenNthCalledWith(1, 500)
    expect(sleep).toHaveBeenNthCalledWith(2, 500)
    const planFailed = errSpy.mock.calls.map((c: unknown[]) => String(c[0])).filter((l: string) => l.includes('plan failed'))
    expect(planFailed).toHaveLength(3)
    expect(planFailed[0].startsWith(TAG)).toBe(true)
    expect(planFailed[0]).toContain(d.bookingId)
    expect(planFailed[0]).toContain('CANCEL')

    expect(enqueue).toHaveBeenCalledTimes(1)
    const arg = enqueue.mock.calls[0][0] as { eventType: string; aggregateType: string; aggregateId: string; idempotencyKey: string; availableAt: Date }
    expect(arg.eventType).toBe('gnet.push')
    expect(arg.aggregateType).toBe('booking')
    expect(arg.aggregateId).toBe(d.bookingId)
    expect(arg.idempotencyKey).toMatch(new RegExp(`^gnet\\.push:${d.bookingId}:p\\d{10}$`))
    expect(arg.availableAt.getTime() - Date.now()).toBeGreaterThan(55_000)
    expect(arg.availableAt.getTime() - Date.now()).toBeLessThanOrEqual(60_000)
    expect(publish).toHaveBeenCalledTimes(1)
    expect(publish).toHaveBeenCalledWith(arg.idempotencyKey, { delaySeconds: 60, dedupSuffix: 'p' })

    expect(deps.ledger!.claim).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    expect(notQueued).not.toHaveBeenCalled()
  })

  it('kind update queues a key ending in :d<epoch>', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    const { deps, enqueue } = replanSetup(d)

    await push(d, deps, 'assigned', { kind: 'update' })

    expect(enqueue).toHaveBeenCalledTimes(1)
    expect((enqueue.mock.calls[0][0] as { idempotencyKey: string }).idempotencyKey).toMatch(/:d\d{10}$/)
  })

  it("a duplicate re-plan key counts as queued: no alert, no second publish, one 'plan already queued' line", async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    const enqueue = vi.fn().mockResolvedValue('duplicate')
    const { deps, publish, notQueued } = replanSetup(d, { enqueue: enqueue as unknown as GnetPushEngineDeps['enqueue'] })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

    await push(d, deps, 'cancelled')

    expect(notQueued).not.toHaveBeenCalled()
    expect(publish).not.toHaveBeenCalled()
    const lines = [...errSpy.mock.calls, ...logSpy.mock.calls].map((c) => String(c[0]))
    expect(lines.filter((l) => l.includes('plan already queued'))).toHaveLength(1)
    logSpy.mockRestore()
  })

  for (const [label, enqueue] of [
    ["'error'", vi.fn().mockResolvedValue('error')],
    ['a throw', vi.fn().mockRejectedValue(new Error('boom'))],
  ] as const) {
    it(`an enqueue answering ${label} emails the operator once with the reference and the code`, async () => {
      const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
      const { deps, notQueued, publish } = replanSetup(d, { enqueue: enqueue as unknown as GnetPushEngineDeps['enqueue'] })

      await expect(push(d, deps, 'cancelled')).resolves.toBeUndefined()

      expect(notQueued).toHaveBeenCalledTimes(1)
      expect(notQueued).toHaveBeenCalledWith({ bookingReference: 'PRG-20990510-AAAAAA', code: 'CANCEL' })
      expect(publish).not.toHaveBeenCalled()
    })
  }

  it("an update that cannot be queued is reported with code 'UPDATE'", async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    const { deps, notQueued } = replanSetup(d, { enqueue: vi.fn().mockResolvedValue('error') as unknown as GnetPushEngineDeps['enqueue'] })

    await push(d, deps, 'assigned', { kind: 'update' })

    expect(notQueued).toHaveBeenCalledWith({ bookingReference: 'PRG-20990510-AAAAAA', code: 'UPDATE' })
  })

  it('when the reference cannot be read the alert names the booking id', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    const { deps, notQueued } = replanSetup(d, {
      enqueue: vi.fn().mockResolvedValue('error') as unknown as GnetPushEngineDeps['enqueue'],
      loadBookingReference: vi.fn().mockRejectedValue(new Error('db down')),
    })

    await push(d, deps, 'cancelled')

    expect(notQueued).toHaveBeenCalledWith({ bookingReference: d.bookingId, code: 'CANCEL' })
  })

  it('an alert that throws never rejects into the caller', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    const { deps } = replanSetup(d, {
      enqueue: vi.fn().mockResolvedValue('error') as unknown as GnetPushEngineDeps['enqueue'],
      alerts: { notQueued: vi.fn().mockRejectedValue(new Error('mail down')) },
    })

    await expect(push(d, deps, 'cancelled')).resolves.toBeUndefined()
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

// == Task 2: order, once-only, back-fill, end of exchange, refused cancel, exhausted stop, no auto CLOSE ===============

const codesSent = (send: ReturnType<typeof vi.fn>) => send.mock.calls.map((c) => c[1])

describe('order and back-fill (D-05, D-06, D-07)', () => {
  it('D-06: confirmed then on_board sends the skipped steps in chain order, the gap after ASSIGNED is the longer observe gap', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    const { deps, send, sleep } = setup(d)

    await push(d, deps, 'confirmed')
    sleep.mockClear()
    await push(d, deps, 'on_board')

    expect(codesSent(send)).toEqual(['CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION', 'PASSENGER_ON_BOARD'])
    // four sends in the second drain: a pause before every send after the first; the one after ASSIGNED is the
    // observe gap (plan 98-05) so GNet sees ASSIGNED as its own state before EN_ROUTE
    expect(sleep.mock.calls).toEqual([[GNET_PUSH_ASSIGNED_GAP_MS], [GNET_PUSH_SEND_GAP_MS], [GNET_PUSH_SEND_GAP_MS]])
    expect(d.deliveredCodes()).toEqual(['CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION', 'PASSENGER_ON_BOARD'])
  })

  it('concurrency: assigned and en_route started together reach GNet as ASSIGNED then EN_ROUTE, once each', async () => {
    for (const order of [['assigned', 'en_route'], ['en_route', 'assigned']]) {
      const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
      // a real round trip: the other callback runs while this send is in flight
      const send = vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 5))
      })
      const { deps } = setup(d, { send })

      await Promise.all(order.map((s) => push(d, deps, s)))

      expect(codesSent(send)).toEqual(['ASSIGNED', 'EN_ROUTE'])
      expect(d.deliveredCodes()).toEqual(['CONFIRMED', 'ASSIGNED', 'EN_ROUTE'])
    }
  })

  it('a code planned by a concurrent call while a drain runs goes out behind it in seq order', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'ASSIGNED', kind: 'status' })
    let planned = false
    const send = vi.fn(async () => {
      if (!planned) {
        planned = true
        await d.ledger.plan({ bookingId: d.bookingId, target: 'EN_ROUTE', kind: 'status' })
      }
    })
    const { deps } = setup(d, { send })

    const result = await drainGnetPushes(d.bookingId, { source: 'after', deps })

    expect(codesSent(send)).toEqual(['ASSIGNED', 'EN_ROUTE'])
    expect(result.sent).toEqual(['ASSIGNED', 'EN_ROUTE'])
    expect(result.stop.reason).toBe('nothing_open')
  })

  it('D-05: a step back after EN_ROUTE sends nothing; D-07: two quick en_route send one request', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED', 'ASSIGNED'] })
    const { deps, send } = setup(d)

    await Promise.all([push(d, deps, 'en_route'), push(d, deps, 'en_route')])
    expect(codesSent(send)).toEqual(['EN_ROUTE'])

    await push(d, deps, 'assigned')
    await push(d, deps, 'confirmed')
    expect(codesSent(send)).toEqual(['EN_ROUTE'])
  })

  it('a drain with no open row sends nothing and stops with nothing_open', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    const { deps, send } = setup(d)
    const result = await drainGnetPushes(d.bookingId, { source: 'retry', deps })
    expect(send).not.toHaveBeenCalled()
    expect(result).toEqual({ sent: [], stop: { reason: 'nothing_open' } })
  })
})

describe('the observe gap after ASSIGNED (plan 98-05, STAT-04, FI-13)', () => {
  it('after a delivered ASSIGNED followed by another row the engine waits GNET_PUSH_ASSIGNED_GAP_MS once', async () => {
    expect(GNET_PUSH_ASSIGNED_GAP_MS).toBe(5000)
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    const { deps, send, sleep } = setup(d)

    await push(d, deps, 'en_route')

    expect(codesSent(send)).toEqual(['ASSIGNED', 'EN_ROUTE'])
    expect(sleep.mock.calls).toEqual([[GNET_PUSH_ASSIGNED_GAP_MS]])
  })

  it('after any other code the gap stays GNET_PUSH_SEND_GAP_MS', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED', 'ASSIGNED'] })
    const { deps, send, sleep } = setup(d)

    await push(d, deps, 'on_board')

    expect(codesSent(send)).toEqual(['EN_ROUTE', 'ON_LOCATION', 'PASSENGER_ON_BOARD'])
    expect(sleep.mock.calls).toEqual([[GNET_PUSH_SEND_GAP_MS], [GNET_PUSH_SEND_GAP_MS]])
  })

  it('an ASSIGNED sent alone does not sleep at all', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    const { deps, sleep } = setup(d)

    await push(d, deps, 'assigned')

    expect(sleep).not.toHaveBeenCalled()
  })

  it('an update row repeating ASSIGNED is not a status ASSIGNED: the normal gap follows it', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED', 'ASSIGNED'] })
    const { deps, send, sleep } = setup(d)
    await d.ledger.plan({ bookingId: d.bookingId, target: null, kind: 'update' })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'EN_ROUTE', kind: 'status' })

    await drainGnetPushes(d.bookingId, { source: 'manual', deps })

    expect(codesSent(send)).toEqual(['ASSIGNED', 'EN_ROUTE'])
    expect(sleep.mock.calls).toEqual([[GNET_PUSH_SEND_GAP_MS]])
  })
})

describe('end of the exchange and the final charge (D-13, D-14, D-16, D-17, STAT-02)', () => {
  it('D-13: completed sends COMPLETE alone, no CLOSE follows automatically', async () => {
    const d = createLedgerDouble({
      gnet: { agreedAmountEur: 120 },
      delivered: ['CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION', 'PASSENGER_ON_BOARD'],
    })
    const { deps, send } = setup(d)

    await push(d, deps, 'completed')

    expect(codesSent(send)).toEqual(['COMPLETE'])
    expect(d.rows.some((r) => r.code === 'CLOSE')).toBe(false)
    expect(send).toHaveBeenCalledWith('RES-1', 'COMPLETE', '120.00', expect.any(Object))
  })

  it('D-14: a CLOSE row planned by the office sends the confirmed total, then the exchange is over', async () => {
    const d = createLedgerDouble({
      gnet: { agreedAmountEur: 120 },
      booking: { status: 'completed' },
      delivered: ['CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION', 'PASSENGER_ON_BOARD', 'COMPLETE'],
    })
    const { deps, send } = setup(d)

    const plan = await d.planClose(150.5)
    const result = await deliverPlannedGnetPushes(d.bookingId, plan.watchdogKey, 'manual', deps)

    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith('RES-1', 'CLOSE', '150.50', expect.any(Object))
    expect(result.stop.reason).toBe('exchange_closed')
    await push(d, deps, 'completed')
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('D-16: on_location then no_show sends NO_SHOW without a price; D-17: nothing follows', async () => {
    const d = createLedgerDouble({
      gnet: { agreedAmountEur: 120 },
      delivered: ['CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION'],
    })
    const { deps, send } = setup(d)
    d.setBookingStatus('no_show')

    await push(d, deps, 'no_show')

    expect(codesSent(send)).toEqual(['NO_SHOW'])
    expect(send).toHaveBeenCalledWith('RES-1', 'NO_SHOW', null, expect.any(Object))
    expect(d.gnet.exchangeClosedCode).toBe('NO_SHOW')

    d.gnet.agreedAmountEur = 140
    await push(d, deps, 'confirmed', { kind: 'update' })
    await push(d, deps, 'assigned', { kind: 'update' })
    await push(d, deps, 'completed')
    expect(codesSent(send)).toEqual(['NO_SHOW'])
  })

  it('STAT-02: after CANCEL is delivered every later call, status or update, sends nothing', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED', 'ASSIGNED'] })
    const { deps, send } = setup(d)
    d.setBookingStatus('cancelled')

    await push(d, deps, 'cancelled')
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith('RES-1', 'CANCEL', null, expect.any(Object))

    for (const status of ['confirmed', 'assigned', 'en_route', 'completed', 'cancelled']) await push(d, deps, status)
    await push(d, deps, 'assigned', { kind: 'update' })
    expect(send).toHaveBeenCalledTimes(1)
  })
})

describe('send errors: refused cancel, retries, exhausted stop (D-19, D-20)', () => {
  it('D-19: a CANCEL answered with 409 is recorded refused, the drain stops with refused, and it is never re-sent', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    const send = vi.fn().mockRejectedValue(new GnetClientError('API_ERROR', 'GNet returned 409', 409))
    const { deps } = setup(d, { send })
    d.setBookingStatus('cancelled')

    await push(d, deps, 'cancelled')
    expect(d.rows.find((r) => r.code === 'CANCEL')).toMatchObject({ state: 'refused', failed_attempts: 0 })

    d.advance(10 * 60 * 1000)
    const again = await drainGnetPushes(d.bookingId, { source: 'retry', deps })
    expect(again.stop.reason).toBe('refused')
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('a CANCEL answered with 500 (or 401, 408, 429) is recorded failed, not refused', async () => {
    for (const status of [500, 401, 408, 429]) {
      const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
      const send = vi.fn().mockRejectedValue(new GnetClientError('API_ERROR', `GNet returned ${status}`, status))
      const { deps } = setup(d, { send })
      d.setBookingStatus('cancelled')

      await push(d, deps, 'cancelled')

      expect(d.rows.find((r) => r.code === 'CANCEL')).toMatchObject({ state: 'failed', failed_attempts: 1 })
    }
  })

  it('a 4xx on a code other than CANCEL is transient: failed, retried', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    const send = vi.fn().mockRejectedValue(new GnetClientError('API_ERROR', 'GNet returned 409', 409))
    const { deps } = setup(d, { send })

    await push(d, deps, 'confirmed')

    expect(d.rows[0]).toMatchObject({ state: 'failed', failed_attempts: 1 })
  })

  it('D-10, D-20: drains 1-5 stop failed with a retry time, drain 6 stops exhausted once, drain 7 sends nothing', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'CONFIRMED', kind: 'status' })
    const send = vi.fn().mockRejectedValue(new Error('GNet down'))
    const { deps } = setup(d, { send })

    for (let n = 1; n <= 5; n += 1) {
      const r = await drainGnetPushes(d.bookingId, { source: 'retry', deps })
      expect(r.stop.reason).toBe('failed')
      expect(r.stop.nextAttemptAt).toEqual(expect.any(String))
      expect(r.stop.exhausted).toBeUndefined()
      d.advance(61_000)
    }

    const sixth = await drainGnetPushes(d.bookingId, { source: 'retry', deps })
    expect(sixth.stop.reason).toBe('exhausted')
    expect(sixth.stop.exhausted).toBe(true)
    expect(sixth.stop.nextAttemptAt).toBeNull()
    expect(send).toHaveBeenCalledTimes(6)
    expect(d.rows[0]).toMatchObject({ state: 'exhausted', failed_attempts: 6 })

    d.advance(61_000)
    const seventh = await drainGnetPushes(d.bookingId, { source: 'retry', deps })
    expect(seventh.stop.reason).toBe('exhausted')
    expect(seventh.stop.exhausted).toBeUndefined()
    expect(send).toHaveBeenCalledTimes(6)
  })

  it('a failed head blocks the codes behind it until it is delivered', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    const send = vi.fn().mockRejectedValueOnce(new Error('GNet down')).mockResolvedValue(undefined)
    const { deps } = setup(d, { send })

    await push(d, deps, 'on_location')
    expect(codesSent(send)).toEqual(['ASSIGNED'])

    d.advance(61_000)
    await drainGnetPushes(d.bookingId, { source: 'retry', deps })
    expect(codesSent(send)).toEqual(['ASSIGNED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION'])
  })

  it('the stored error has CR/LF collapsed and is cut to 400 characters', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    const send = vi.fn().mockRejectedValue(new Error(`first\r\nsecond ${'x'.repeat(600)}`))
    const { deps } = setup(d, { send })

    await push(d, deps, 'confirmed')

    const stored = d.rows[0].last_error as string
    expect(stored.startsWith('first second')).toBe(true)
    expect(stored).not.toMatch(/[\r\n]/)
    expect(stored.length).toBe(400)
  })
})

describe('classifyGnetPushError', () => {
  it.each([
    [new GnetTokenError('AUTH_FAILED', 'getToken2 rejected the login'), 'CONFIRMED', 'signin'],
    [new GnetTokenError('MISSING_CREDENTIALS', 'GNET_UID is not set'), 'CONFIRMED', 'signin'],
    [new GnetClientError('AUTH_FAILED', 'GNet auth rejected after token refresh', 401), 'CANCEL', 'signin'],
    [new GnetClientError('MISSING_CONFIG', 'GNET_GRIDDID env var is not set'), 'CONFIRMED', 'signin'],
    [new GnetTokenError('NETWORK_ERROR', 'fetch failed'), 'CONFIRMED', 'transient'],
    [new GnetClientError('NETWORK_ERROR', 'GNet status push fetch failed'), 'CONFIRMED', 'transient'],
    [new GnetClientError('PARSE_ERROR', 'bad json'), 'CONFIRMED', 'transient'],
    [new GnetClientError('API_ERROR', 'GNet returned 409', 409), 'CANCEL', 'refused'],
    [new GnetClientError('API_ERROR', 'GNet returned 404', 404), 'CANCEL', 'refused'],
    [new GnetClientError('API_ERROR', 'GNet returned 409', 409), 'ASSIGNED', 'transient'],
    [new GnetClientError('API_ERROR', 'GNet returned 500', 500), 'CANCEL', 'transient'],
    [new GnetClientError('API_ERROR', 'GNet returned 408', 408), 'CANCEL', 'transient'],
    [new GnetClientError('API_ERROR', 'GNet returned 429', 429), 'CANCEL', 'transient'],
    [new Error('anything else'), 'CANCEL', 'transient'],
    ['a thrown string', 'CONFIRMED', 'transient'],
  ] as const)('%#: %s on %s is %s', (err, code, kind) => {
    expect(classifyGnetPushError(err, code).kind).toBe(kind)
  })
})

describe('signinCause (plan 97-17, WR-08)', () => {
  it.each([
    [new GnetTokenError('MISSING_CREDENTIALS', 'GNET_UID and GNET_PW must be set'), 'credentials_missing'],
    [new GnetClientError('MISSING_CONFIG', 'GNET_GRIDDID env var is not set'), 'griddid_missing'],
    [new GnetTokenError('AUTH_FAILED', 'GNet login failed'), 'refused'],
    [new GnetClientError('AUTH_FAILED', 'GNet auth rejected after token refresh', 401), 'refused'],
    [new Error('anything'), 'refused'],
  ] as const)('%#: %s gives %s', (err, cause) => {
    expect(signinCause(err)).toBe(cause)
  })
})

describe('what goes on the wire (STAT-03, D-08, D-18, D-21)', () => {
  it('D-08, D-21: an update row repeats the furthest delivered code with the current chauffeur and price', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 72.89 }, delivered: ['CONFIRMED', 'ASSIGNED'] })
    d.details.chauffeur = { chauffeurId: 'drv-2', firstName: 'Petr', lastName: 'Novak', phoneNumber: '+420111222333' }
    const { deps, send } = setup(d)

    await push(d, deps, 'assigned', { kind: 'update' })

    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith(
      'RES-1',
      'ASSIGNED',
      '72.89',
      expect.objectContaining({ chauffeur: expect.objectContaining({ chauffeurId: 'drv-2' }) }),
    )

    d.details.chauffeur = { chauffeurId: 'drv-3', firstName: 'Jan' }
    d.gnet.agreedAmountEur = 80
    await push(d, deps, 'assigned', { kind: 'update' })
    expect(send).toHaveBeenLastCalledWith(
      'RES-1',
      'ASSIGNED',
      '80.00',
      expect.objectContaining({ chauffeur: expect.objectContaining({ chauffeurId: 'drv-3' }) }),
    )
  })

  it('an update before anything was delivered sends nothing', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 72.89 } })
    const { deps, send } = setup(d)
    await push(d, deps, 'assigned', { kind: 'update' })
    expect(send).not.toHaveBeenCalled()
  })

  it('STAT-09: a REJECT row sends the decline note only, no price, chauffeur or vehicle', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    d.details.chauffeur = { chauffeurId: 'drv-2' }
    d.details.vehicle = { make: 'Mercedes-Benz' }
    const { deps, send } = setup(d)

    const plan = await d.planReject('no_vehicle', 'Sorry about this')
    await deliverPlannedGnetPushes(d.bookingId, plan.watchdogKey, 'manual', deps)

    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith(
      'RES-1',
      'REJECT',
      null,
      expect.objectContaining({
        transactionId: 'TX-1',
        providerResNo: 'PR-0001',
        providerNote: declineProviderNote('no_vehicle', 'Sorry about this'),
      }),
    )
    // Nothing else is handed over besides the observer: no chauffeur, vehicle or price lines.
    expect(Object.keys(send.mock.calls[0][3]).sort()).toEqual([
      'onAttempt', 'providerNote', 'providerResNo', 'transactionId',
    ])
    expect(d.gnet.exchangeClosedCode).toBe('REJECT')
  })
})

describe('buildGnetPushRequest', () => {
  const row = (code: GnetPushCode): GnetLedgerRow => ({
    id: 'r1', booking_id: 'b1', seq: 1, code, kind: 'status', extras: {}, failed_attempts: 0,
  })
  const ctx = (over: Partial<GnetSendContext> = {}): GnetSendContext => ({
    gnetResNo: 'RES-1',
    agreedAmountEur: null,
    closedTotalEur: null,
    bookingAmountEur: null,
    declineReasonCode: null,
    declineComment: null,
    details: { transactionId: 'TX-1', providerResNo: 'PR-1' },
    ...over,
  })

  it('STAT-03: the agreed price wins over the booking amount, which is the fallback', () => {
    expect(buildGnetPushRequest(row('CONFIRMED'), ctx({ agreedAmountEur: 72.89, bookingAmountEur: 76 })).totalAmount).toBe('72.89')
    expect(buildGnetPushRequest(row('CONFIRMED'), ctx({ bookingAmountEur: 76 })).totalAmount).toBe('76.00')
    expect(buildGnetPushRequest(row('CONFIRMED'), ctx()).totalAmount).toBeNull()
    expect(buildGnetPushRequest(row('CONFIRMED'), ctx({ agreedAmountEur: 0, bookingAmountEur: Number.NaN })).totalAmount).toBeNull()
  })

  it('the price rides on all seven chain codes and on none of the three exits', () => {
    const c = ctx({ agreedAmountEur: 100 })
    for (const code of GNET_CHAIN_CODES) expect(buildGnetPushRequest(row(code), c).totalAmount).toBe('100.00')
    for (const code of ['CANCEL', 'REJECT', 'NO_SHOW'] as const) expect(buildGnetPushRequest(row(code), c).totalAmount).toBeNull()
  })

  it('D-14: CLOSE carries the confirmed total, not the agreed price', () => {
    const r = buildGnetPushRequest(row('CLOSE'), ctx({ agreedAmountEur: 100, closedTotalEur: 150.5 }))
    expect(r.totalAmount).toBe('150.50')
    expect(buildGnetPushRequest(row('COMPLETE'), ctx({ agreedAmountEur: 100, closedTotalEur: 150.5 })).totalAmount).toBe('100.00')
  })

  // == Phase 98 (plan 98-05): CLOSE from a stored version ===========================================================

  const versionOf = (
    version: number,
    baseEur: number,
    inputs: Parameters<typeof buildCloseLines>[0]['inputs'],
    rateEur: number | null = 12.5,
  ): GnetCloseVersionWire => {
    const built = buildCloseLines({ baseEur, rateEur, inputs })
    if (!built.ok) throw new Error(`fixture: ${built.error}`)
    return { version, baseCents: built.baseCents, lines: built.lines, totalCents: built.totalCents }
  }
  const v1 = versionOf(1, 100, [
    { kind: 'pickup', minutes: 25, freeMinutes: 0 },
    { kind: 'stop', position: 1, minutes: 20 },
  ])
  const closeRow = (kind: 'status' | 'update', extras: Record<string, unknown>): GnetLedgerRow => ({
    id: 'r1', booking_id: 'b1', seq: 1, code: 'CLOSE', kind, extras, failed_attempts: 0,
  })
  const feeCents = (fees: Array<{ fee: string }> | null | undefined) =>
    (fees ?? []).reduce((sum, f) => sum + Math.round(Number(f.fee) * 100), 0)

  it('STAT-06: a CLOSE row names its version: totalAmount and the fee lines come from it and add up to the cent', () => {
    const r = buildGnetPushRequest(closeRow('status', { version: 1 }), ctx({ closedTotalEur: 999, closeVersions: [v1] }))
    expect(r.totalAmount).toBe('150.00')
    expect(r.details.fees).toEqual([
      expect.objectContaining({ type: 'CHARGE', code: 'base', description: 'Transfer', fee: '100.00', currency: 'EUR' }),
      expect.objectContaining({ type: 'EXTRA_SERVICE', code: 'waiting', description: 'Waiting at pickup (25 min)', fee: '25.00' }),
      expect.objectContaining({ type: 'EXTRA_SERVICE', code: 'waiting', description: 'Waiting at stop 1 (20 min)', fee: '25.00' }),
    ])
    expect(feeCents(r.details.fees)).toBe(Math.round(Number(r.totalAmount) * 100))
    expect(r.details.fees).toEqual(closeVersionToFees({ baseCents: v1.baseCents, lines: v1.lines }))
  })

  it('a corrected CLOSE (update row, code CLOSE) uses the version in its extras, not an older one', () => {
    const v2 = versionOf(2, 110, [{ kind: 'pickup', minutes: 40, freeMinutes: 15 }])
    const c = ctx({ closeVersions: [v1, v2] })
    const r2 = buildGnetPushRequest(closeRow('update', { version: 2 }), c)
    expect(r2.totalAmount).toBe('135.00')
    expect(feeCents(r2.details.fees)).toBe(13500)
    // a retry of the first close still sends the first version
    const r1 = buildGnetPushRequest(closeRow('status', { version: 1 }), c)
    expect(r1.totalAmount).toBe('150.00')
  })

  it('a numeric string in extras.version names the version too (jsonb round trip)', () => {
    const v2 = versionOf(2, 110, [])
    expect(buildGnetPushRequest(closeRow('update', { version: '2' }), ctx({ closeVersions: [v1, v2] })).totalAmount).toBe('110.00')
  })

  it('extras without a version use the latest version', () => {
    const v2 = versionOf(2, 110, [])
    const r = buildGnetPushRequest(closeRow('update', {}), ctx({ closeVersions: [v1, v2] }))
    expect(r.totalAmount).toBe('110.00')
  })

  it('no versions at all: the old closedTotalEur path, one all-inclusive line added by the client (legacy rows)', () => {
    const r = buildGnetPushRequest(closeRow('status', {}), ctx({ agreedAmountEur: 100, closedTotalEur: 150.5, closeVersions: [] }))
    expect(r.totalAmount).toBe('150.50')
    expect(r.details.fees).toBeUndefined()
    const noField = buildGnetPushRequest(closeRow('status', {}), ctx({ agreedAmountEur: 100, closedTotalEur: 150.5 }))
    expect(noField.totalAmount).toBe('150.50')
  })

  it('a version whose waiting lines are all zero sends one base line, Transfer, all inclusive', () => {
    const zero = versionOf(1, 120, [{ kind: 'pickup', minutes: 10, freeMinutes: 15 }])
    const r = buildGnetPushRequest(closeRow('status', { version: 1 }), ctx({ closeVersions: [zero] }))
    expect(r.totalAmount).toBe('120.00')
    expect(r.details.fees).toEqual([
      expect.objectContaining({ type: 'CHARGE', code: 'base', description: 'Transfer, all inclusive', fee: '120.00' }),
    ])
  })

  it('the CLOSE body keeps the chauffeur and the vehicle of the current assignment', () => {
    const details = {
      transactionId: 'TX-1',
      providerResNo: 'PR-1',
      chauffeur: { chauffeurId: 'drv-1', firstName: 'Jan' },
      vehicle: { vehicleId: 'veh-1', make: 'Mercedes-Benz', model: 'E-Class', plateNo: '1AB 2345' },
    }
    const r = buildGnetPushRequest(closeRow('update', { version: 1 }), ctx({ details, closeVersions: [v1] }))
    expect(r.details.chauffeur).toEqual(details.chauffeur)
    expect(r.details.vehicle).toEqual(details.vehicle)
  })

  it('fail closed: a named version that is not stored, or a version whose lines do not add up, is an error not a send', () => {
    expect(() => buildGnetPushRequest(closeRow('update', { version: 5 }), ctx({ closeVersions: [v1] }))).toThrow('close version not found')
    const broken: GnetCloseVersionWire = { ...v1, totalCents: v1.totalCents + 1 }
    expect(() => buildGnetPushRequest(closeRow('status', { version: 1 }), ctx({ closeVersions: [broken] }))).toThrow('close version does not add up')
  })

  it('other codes never read the versions: ASSIGNED keeps the agreed price and no fee override', () => {
    const r = buildGnetPushRequest(
      { id: 'r1', booking_id: 'b1', seq: 1, code: 'ASSIGNED', kind: 'status', extras: { version: 1 }, failed_attempts: 0 },
      ctx({ agreedAmountEur: 100, closeVersions: [v1] }),
    )
    expect(r.totalAmount).toBe('100.00')
    expect(r.details.fees).toBeUndefined()
  })

  it('REJECT with an unknown reason falls back to the generic phrase', () => {
    const r = buildGnetPushRequest(row('REJECT'), ctx({ declineReasonCode: 'weird' }))
    expect(r.details.providerNote).toBe(declineProviderNote('other', null))
  })
})

describe('vehicle change after ASSIGNED: ordering and adjacency (STAT-07, D-10)', () => {
  const car = (plate: string) => ({ vehicleId: 'veh-' + plate, make: 'Mercedes-Benz', model: 'E-Class', plateNo: plate })

  it('a change after ASSIGNED was delivered plans one update row behind every earlier row', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED', 'ASSIGNED'] })
    d.details.vehicle = car('1AB 2345')
    const { deps, send } = setup(d)

    await push(d, deps, 'assigned', { kind: 'update' })

    expect(send).toHaveBeenCalledTimes(1)
    const update = d.rows.filter((r) => r.kind === 'update')
    expect(update).toHaveLength(1)
    expect(update[0].code).toBe('ASSIGNED')
    expect(update[0].seq).toBe(Math.max(...d.rows.map((r) => r.seq)))
    expect(send.mock.calls[0][3].vehicle).toMatchObject({ plateNo: '1AB 2345' })
  })

  it('a second change while that row is still open is covered_by_open and the open row reads the newest vehicle at send time', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED', 'ASSIGNED'] })
    const { deps, send } = setup(d)
    d.details.vehicle = car('1AB 2345')
    const first = await d.ledger.plan({ bookingId: d.bookingId, target: null, kind: 'update' })
    expect(first.planned).toBe(1)

    d.details.vehicle = car('9ZZ 9999')
    const second = await d.ledger.plan({ bookingId: d.bookingId, target: null, kind: 'update' })
    expect(second).toMatchObject({ planned: 0, reason: 'covered_by_open' })

    await drainGnetPushes(d.bookingId, { source: 'manual', deps })
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0][3].vehicle).toMatchObject({ plateNo: '9ZZ 9999' })
  })

  it('before ASSIGNED is delivered nothing extra is planned: the open ASSIGNED row reads the vehicle itself', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    const { deps, send } = setup(d)
    await d.ledger.plan({ bookingId: d.bookingId, target: 'ASSIGNED', kind: 'status' })

    d.details.vehicle = car('1AB 2345')
    expect(await d.ledger.plan({ bookingId: d.bookingId, target: null, kind: 'update' })).toMatchObject({
      planned: 0,
      reason: 'covered_by_open',
    })
    d.details.vehicle = car('5CD 6789')
    await drainGnetPushes(d.bookingId, { source: 'manual', deps })

    expect(d.rows.filter((r) => r.kind === 'update')).toHaveLength(0)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0][3].vehicle).toMatchObject({ plateNo: '5CD 6789' })
  })

  it('nothing delivered at all: an update plans nothing', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    expect(await d.ledger.plan({ bookingId: d.bookingId, target: null, kind: 'update' })).toMatchObject({
      planned: 0,
      reason: 'nothing_delivered',
    })
  })
})

describe('corrected CLOSE over the ledger double (migration 114: claim carve-out, 30-day window)', () => {
  const CHAIN_TO_COMPLETE: GnetPushCode[] = ['CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION', 'PASSENGER_ON_BOARD', 'COMPLETE']
  const lineSet = (inputs: Parameters<typeof buildCloseLines>[0]['inputs'], baseEur = 100) => {
    const built = buildCloseLines({ baseEur, rateEur: 12.5, inputs })
    if (!built.ok) throw new Error(`fixture: ${built.error}`)
    return built.lines
  }
  const waitingLines = lineSet([{ kind: 'pickup', minutes: 25, freeMinutes: 0 }])
  const longerLines = lineSet([
    { kind: 'pickup', minutes: 25, freeMinutes: 0 },
    { kind: 'stop', position: 1, minutes: 20 },
  ])
  const feeCents = (fees: Array<{ fee: string }> | null | undefined) =>
    (fees ?? []).reduce((sum, f) => sum + Math.round(Number(f.fee) * 100), 0)

  /** A trip whose CLOSE (version 1, with lines) was delivered: the exchange is closed with code CLOSE. */
  async function closedByClose(over: { agreed?: number } = {}) {
    const d = createLedgerDouble({
      gnet: { agreedAmountEur: over.agreed ?? 120 },
      booking: { status: 'completed' },
      delivered: CHAIN_TO_COMPLETE,
    })
    const ctxs = setup(d)
    const closed = await d.planCloseLines({ baseEur: 100, lines: waitingLines, actor: 'office' })
    expect(closed).toMatchObject({ status: 'planned', version: 1 })
    await deliverPlannedGnetPushes(d.bookingId, closed.watchdogKey, 'manual', ctxs.deps)
    expect(d.gnet.exchangeClosedCode).toBe('CLOSE')
    return { d, ...ctxs }
  }

  it('the first close with lines delivers CLOSE with version 1 fees that add up, and the exchange is over', async () => {
    const { d, send } = await closedByClose()
    const [, status, total, details] = send.mock.calls[0]
    expect(status).toBe('CLOSE')
    expect(total).toBe('125.00')
    expect(feeCents(details.fees)).toBe(12500)
    expect(d.gnet.closeVersions).toHaveLength(1)
  })

  it('after a delivered status CLOSE the claim answers exchange_closed when no correction row exists', async () => {
    const { d } = await closedByClose()
    expect(await d.ledger.claim(d.bookingId, 60)).toMatchObject({ row: null, reason: 'exchange_closed' })
  })

  it('correctClose plans an update/CLOSE row; the claim hands it out; a delivered correction leaves the exchange stamp alone', async () => {
    const { d, deps, send } = await closedByClose()
    const closedAt = d.gnet.exchangeClosedAt
    send.mockClear()

    const corrected = await d.correctClose({ bookingId: d.bookingId, baseEur: 100, lines: longerLines, actor: 'office' })
    expect(corrected).toMatchObject({ status: 'planned', version: 2 })
    expect(d.rows.filter((r) => r.kind === 'update' && r.code === 'CLOSE')).toEqual([
      expect.objectContaining({ state: 'pending', extras: { version: 2, total_eur: '150.00' } }),
    ])
    expect(d.calls.plan.filter((c) => c.target === 'CLOSE')).toHaveLength(1) // only the first close went through plan

    const claim = await d.ledger.claim(d.bookingId, 60)
    expect(claim.row).toMatchObject({ code: 'CLOSE', kind: 'update' })
    d.rows.find((r) => r.id === claim.row?.id)!.state = 'pending' // give the row back for the engine run below
    d.rows.find((r) => r.id === claim.row?.id)!.lease_until = null

    const result = await drainGnetPushes(d.bookingId, { source: 'manual', deps })

    expect(send).toHaveBeenCalledTimes(1)
    const [, status, total, details] = send.mock.calls[0]
    expect(status).toBe('CLOSE')
    expect(total).toBe('150.00')
    expect(feeCents(details.fees)).toBe(15000)
    expect(details.fees).toHaveLength(3)
    expect(result.sent).toEqual(['CLOSE'])
    expect(d.gnet.exchangeClosedAt).toBe(closedAt)
    expect(d.gnet.exchangeClosedCode).toBe('CLOSE')
    expect(d.calls.record.at(-1)).toMatchObject({ result: 'delivered' })
  })

  it('the record of a delivered correction answers closed false', async () => {
    const { d } = await closedByClose()
    await d.correctClose({ baseEur: 100, lines: longerLines })
    const claim = await d.ledger.claim(d.bookingId, 60)
    const rec = await d.ledger.record({
      id: claim.row!.id,
      result: 'delivered',
      error: null,
      retrySeconds: 60,
      maxAutoRetries: 5,
      leaseUntil: claim.row!.lease_until,
    })
    expect(rec).toMatchObject({ state: 'delivered', closed: false })
  })

  it('a second correction while the first is pending or failed supersedes it; versions go 2, 3', async () => {
    const { d, deps } = await closedByClose()
    const first = await d.correctClose({ baseEur: 100, lines: longerLines })
    const second = await d.correctClose({ baseEur: 105, lines: waitingLines })
    expect([first.version, second.version]).toEqual([2, 3])
    const corrections = d.rows.filter((r) => r.kind === 'update' && r.code === 'CLOSE')
    expect(corrections.map((r) => r.state)).toEqual(['superseded', 'pending'])

    // a failed correction is superseded too
    const failing = vi.fn().mockRejectedValue(new Error('GNet timeout'))
    await drainGnetPushes(d.bookingId, { source: 'manual', deps: { ...deps, send: failing } })
    expect(d.rows.filter((r) => r.kind === 'update' && r.code === 'CLOSE').at(-1)!.state).toBe('failed')
    const third = await d.correctClose({ baseEur: 110, lines: [] })
    expect(third.version).toBe(4)
    expect(d.rows.filter((r) => r.kind === 'update' && r.code === 'CLOSE').map((r) => r.state)).toEqual([
      'superseded',
      'superseded',
      'pending',
    ])
  })

  it('only the newest version goes out: the engine sends version 3 after two quick corrections', async () => {
    const { d, deps, send } = await closedByClose()
    await d.correctClose({ baseEur: 100, lines: longerLines })
    await d.correctClose({ baseEur: 105, lines: [] })
    send.mockClear()

    await drainGnetPushes(d.bookingId, { source: 'manual', deps })

    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0][2]).toBe('105.00')
    expect(send.mock.calls[0][3].fees).toEqual([expect.objectContaining({ description: 'Transfer, all inclusive', fee: '105.00' })])
  })

  it('a failed correction is retried by the next due drain and then delivered', async () => {
    const { d, deps, send } = await closedByClose()
    await d.correctClose({ baseEur: 100, lines: longerLines })
    send.mockClear()
    send.mockRejectedValueOnce(new Error('GNet timeout'))

    const first = await drainGnetPushes(d.bookingId, { source: 'manual', deps })
    expect(first.stop.reason).toBe('failed')
    const early = await drainGnetPushes(d.bookingId, { source: 'retry', deps })
    expect(early.stop.reason).toBe('not_due')

    d.advance(61_000)
    const second = await drainGnetPushes(d.bookingId, { source: 'retry', deps })
    expect(second.sent).toEqual(['CLOSE'])
    expect(send).toHaveBeenCalledTimes(2)
    expect(d.gnet.exchangeClosedCode).toBe('CLOSE')
  })

  it('a trip closed with the old single-total close gets a legacy version 1 snapshot, then version 2', async () => {
    const d = createLedgerDouble({
      gnet: { agreedAmountEur: 120 },
      booking: { status: 'completed' },
      delivered: CHAIN_TO_COMPLETE,
    })
    const { deps, send } = setup(d)
    const plan = await d.planClose(150.5)
    await deliverPlannedGnetPushes(d.bookingId, plan.watchdogKey, 'manual', deps)
    expect(d.gnet.closeVersions).toEqual([])

    const corrected = await d.correctClose({ baseEur: 150.5, lines: waitingLines })
    expect(corrected).toMatchObject({ status: 'planned', version: 2 })
    expect(d.gnet.closeVersions[0]).toMatchObject({ version: 1, baseCents: 15050, totalCents: 15050, lines: [], createdBy: 'legacy' })
    send.mockClear()

    await drainGnetPushes(d.bookingId, { source: 'manual', deps })
    expect(send.mock.calls[0][2]).toBe('175.50')
  })

  it('the window: a correction at exactly closed_at + 30 days is accepted, one millisecond later is window_over', async () => {
    const { d } = await closedByClose()
    const closedAt = Date.parse(d.gnet.exchangeClosedAt as string)

    d.setNow(closedAt + CLOSE_CORRECTION_WINDOW_MS)
    expect(await d.correctClose({ baseEur: 100, lines: [] })).toMatchObject({ status: 'planned', version: 2 })

    d.advance(1)
    expect(await d.correctClose({ baseEur: 100, lines: [] })).toMatchObject({
      status: 'refused',
      reason: 'window_over',
      correctableUntil: new Date(closedAt + CLOSE_CORRECTION_WINDOW_MS).toISOString(),
    })
    expect(d.gnet.closeVersions.map((v) => v.version)).toEqual([1, 2])
  })

  it('a correction on an exchange closed by CANCEL is refused not_closed, and an update/CLOSE row there is never claimed', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED', 'ASSIGNED'] })
    const { deps, send } = setup(d)
    d.setBookingStatus('cancelled')
    await push(d, deps, 'cancelled')
    expect(d.gnet.exchangeClosedCode).toBe('CANCEL')

    expect(await d.correctClose({ baseEur: 100, lines: [] })).toMatchObject({ status: 'refused', reason: 'not_closed' })

    d.rows.push({
      id: 'row-x',
      booking_id: d.bookingId,
      seq: 99,
      code: 'CLOSE',
      kind: 'update',
      state: 'pending',
      failed_attempts: 0,
      last_error: null,
      last_attempt_at: null,
      next_attempt_at: null,
      delivered_at: null,
      lease_until: null,
      extras: { version: 2 },
    })
    send.mockClear()
    expect(await d.ledger.claim(d.bookingId, 60)).toMatchObject({ row: null, reason: 'exchange_closed' })
    expect((await drainGnetPushes(d.bookingId, { source: 'retry', deps })).stop.reason).toBe('exchange_closed')
    expect(send).not.toHaveBeenCalled()
  })

  it('a correction before the exchange is closed is refused not_closed', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, booking: { status: 'completed' }, delivered: CHAIN_TO_COMPLETE })
    expect(await d.correctClose({ baseEur: 100, lines: [] })).toMatchObject({ status: 'refused', reason: 'not_closed' })
  })

  it('the claim carve-out is narrow: a CLOSE-closed exchange never hands out another kind or code', async () => {
    const { d } = await closedByClose()
    d.rows.push({
      id: 'row-y',
      booking_id: d.bookingId,
      seq: 98,
      code: 'ASSIGNED',
      kind: 'update',
      state: 'pending',
      failed_attempts: 0,
      last_error: null,
      last_attempt_at: null,
      next_attempt_at: null,
      delivered_at: null,
      lease_until: null,
      extras: {},
    })
    expect(await d.ledger.claim(d.bookingId, 60)).toMatchObject({ row: null, reason: 'exchange_closed' })
    d.rows.pop()
    d.rows.push({
      id: 'row-z',
      booking_id: d.bookingId,
      seq: 97,
      code: 'CLOSE',
      kind: 'status',
      state: 'pending',
      failed_attempts: 0,
      last_error: null,
      last_attempt_at: null,
      next_attempt_at: null,
      delivered_at: null,
      lease_until: null,
      extras: {},
    })
    expect(await d.ledger.claim(d.bookingId, 60)).toMatchObject({ row: null, reason: 'exchange_closed' })
  })

  it('manual re-send: a failed correction goes back to pending inside the window; past the window or on another close it answers closed', async () => {
    const { d, deps } = await closedByClose()
    await d.correctClose({ baseEur: 100, lines: longerLines })
    await drainGnetPushes(d.bookingId, { source: 'manual', deps: { ...deps, send: vi.fn().mockRejectedValue(new Error('down')) } })
    const correction = d.rows.find((r) => r.kind === 'update' && r.code === 'CLOSE')!
    expect(correction.state).toBe('failed')

    expect(await d.manualResend()).toMatchObject({ status: 'queued', reset: 1 })
    expect(correction).toMatchObject({ state: 'pending', failed_attempts: 0 })

    correction.state = 'failed'
    d.setNow(Date.parse(d.gnet.exchangeClosedAt as string) + CLOSE_CORRECTION_WINDOW_MS + 1)
    expect(await d.manualResend()).toMatchObject({ status: 'closed', reset: 0 })
    expect(correction.state).toBe('failed')

    const cancelled = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    cancelled.setBookingStatus('cancelled')
    await push(cancelled, setup(cancelled).deps, 'cancelled')
    expect(await cancelled.manualResend()).toMatchObject({ status: 'closed' })
  })
})

describe('parity with migration 111 (the SQL lists equal the TypeScript lists)', () => {
  const sql = loadMigration('111_gnet_status_pushes.sql')

  it('the ten push codes', () => {
    const m = /gnet_status_pushes_code_check\s+CHECK\s*\(\s*code\s+IN\s*\(([\s\S]*?)\)\s*\)/.exec(sql)
    expect(m).not.toBeNull()
    const codes = [...(m as RegExpExecArray)[1].matchAll(/'([A-Z_]+)'/g)].map((x) => x[1])
    expect(codes).toHaveLength(10)
    expect([...codes].sort()).toEqual([...GNET_PUSH_CODES].sort())
  })

  it('the seven row states', () => {
    expect([...latestCheckValues('gnet_status_pushes_state_check', 'state')].sort()).toEqual([...LEDGER_STATES].sort())
  })

  it('the five decline reason codes', () => {
    expect([...latestCheckValues('gnet_bookings_decline_reason_code_check', 'decline_reason_code')].sort()).toEqual(
      [...DECLINE_REASON_CODES].sort(),
    )
  })
})

// == Gap closure 97-13 (migration 112): a row being sent takes part in the ordering rules ==============================

describe('review CR-01 (migration 112): a row being sent is the partner\'s furthest code', () => {
  it('update planned while a later status row is sending goes out as EN_ROUTE behind it, never ASSIGNED', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED', 'ASSIGNED'] })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'EN_ROUTE', kind: 'status' })
    let planned = false
    const send = vi.fn<NonNullable<GnetPushEngineDeps['send']>>(async () => {
      if (!planned) {
        planned = true
        // the office changes the driver while EN_ROUTE is on the wire
        d.details.chauffeur = { chauffeurId: 'drv-new', firstName: 'Petr', lastName: 'Novak', phoneNumber: '+420111222333' }
        await d.ledger.plan({ bookingId: d.bookingId, target: null, kind: 'update' })
      }
    })
    const { deps } = setup(d, { send })

    const result = await drainGnetPushes(d.bookingId, { source: 'after', deps })

    expect(codesSent(send)).toEqual(['EN_ROUTE', 'EN_ROUTE'])
    expect(send.mock.calls[1]?.[3]?.chauffeur?.chauffeurId).toBe('drv-new')
    expect(result.stop.reason).toBe('nothing_open')
    const enRoute = d.rows.find((r) => r.kind === 'status' && r.code === 'EN_ROUTE')
    const update = d.rows.find((r) => r.kind === 'update')
    expect(update).toMatchObject({ code: 'EN_ROUTE', state: 'delivered' })
    expect((update?.seq as number) > (enRoute?.seq as number)).toBe(true)
    expect(d.rows.filter((r) => r.code === 'ASSIGNED')).toHaveLength(1)
  })

  it('price change while CONFIRMED is being sent goes out as a second CONFIRMED with the new price', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'CONFIRMED', kind: 'status' })
    let planned = false
    const send = vi.fn<NonNullable<GnetPushEngineDeps['send']>>(async () => {
      if (!planned) {
        planned = true
        d.gnet.agreedAmountEur = 140
        const p = await d.ledger.plan({ bookingId: d.bookingId, target: null, kind: 'update' })
        expect(p).toMatchObject({ planned: 1, reason: null })
      }
    })
    const { deps } = setup(d, { send })

    await drainGnetPushes(d.bookingId, { source: 'after', deps })

    expect(codesSent(send)).toEqual(['CONFIRMED', 'CONFIRMED'])
    expect(send.mock.calls[0][2]).toBe('120.00')
    expect(send.mock.calls[1][2]).toBe('140.00')
  })

  it('a sending row does not cover an update, a pending row still does, and nothing delivered or sending still answers nothing_delivered', async () => {
    const none = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await expect(none.ledger.plan({ bookingId: none.bookingId, target: null, kind: 'update' })).resolves.toMatchObject({
      planned: 0,
      reason: 'nothing_delivered',
    })

    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'CONFIRMED', kind: 'status' })
    await d.ledger.claim(d.bookingId, 120)
    const first = await d.ledger.plan({ bookingId: d.bookingId, target: null, kind: 'update' })
    expect(first).toMatchObject({ planned: 1, reason: null })
    const second = await d.ledger.plan({ bookingId: d.bookingId, target: null, kind: 'update' })
    expect(second).toMatchObject({ planned: 0, reason: 'covered_by_open' })
    expect(d.rows.filter((r) => r.kind === 'update')).toHaveLength(1)
  })
})

describe('review WR-01 / WR-02 (migration 112): nothing overtakes a planned CANCEL or REJECT', () => {
  type SendFn = NonNullable<GnetPushEngineDeps['send']>

  it('send fails after CANCEL planned: the failed code is superseded and CANCEL goes out in the same drain', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'ASSIGNED', kind: 'status' })
    let first = true
    const send = vi.fn<SendFn>(async () => {
      if (first) {
        first = false
        // the office cancels while ASSIGNED is on the wire, then the wire fails
        d.setBookingStatus('cancelled')
        await d.ledger.plan({ bookingId: d.bookingId, target: 'CANCEL', kind: 'status' })
        throw new Error('GNet timeout')
      }
    })
    const { deps } = setup(d, { send })

    const result = await drainGnetPushes(d.bookingId, { source: 'after', deps })

    expect(codesSent(send)).toEqual(['ASSIGNED', 'CANCEL'])
    expect(result.sent).toEqual(['CANCEL'])
    expect(result.stop).toMatchObject({ reason: 'exchange_closed', code: 'CANCEL' })
    expect(d.rows.find((r) => r.code === 'ASSIGNED')).toMatchObject({ state: 'superseded', failed_attempts: 0, next_attempt_at: null })
    expect(d.rows.find((r) => r.code === 'CANCEL')).toMatchObject({ state: 'delivered' })
    expect(d.gnet.exchangeClosedCode).toBe('CANCEL')
  })

  it('send fails after CANCEL planned: the ledger answers superseded and leaves the legacy summary alone', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'ASSIGNED', kind: 'status' })
    const claim = await d.ledger.claim(d.bookingId, 120)
    d.setBookingStatus('cancelled')
    await d.ledger.plan({ bookingId: d.bookingId, target: 'CANCEL', kind: 'status' })

    const rec = await d.ledger.record({
      id: (claim.row as GnetLedgerRow).id,
      result: 'failed',
      error: 'boom',
      retrySeconds: 60,
      maxAutoRetries: 5,
    })

    expect(rec).toEqual({ state: 'superseded', failedAttempts: 0, exhausted: false, closed: false, nextAttemptAt: null, stale: false })
    expect(d.gnet.lastPushStatus).toBeNull()
    expect(d.gnet.lastPushedAt).toBeNull()
  })

  it('send fails after CANCEL planned: when every send fails the retries and the exhausted alert are for CANCEL, never ASSIGNED', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'ASSIGNED', kind: 'status' })
    let first = true
    const send = vi.fn<SendFn>(async () => {
      if (first) {
        first = false
        d.setBookingStatus('cancelled')
        await d.ledger.plan({ bookingId: d.bookingId, target: 'CANCEL', kind: 'status' })
      }
      throw new Error('GNet down')
    })
    const exhausted = vi.fn().mockResolvedValue(undefined)
    const { deps } = setup(d, { send, alerts: { exhausted }, loadBookingReference: async () => 'PRG-TEST' })

    const firstDrain = await drainGnetPushes(d.bookingId, { source: 'after', deps })
    expect(firstDrain.stop).toMatchObject({ reason: 'failed', code: 'CANCEL' })
    expect(d.rows.find((r) => r.code === 'CANCEL')).toMatchObject({ state: 'failed', failed_attempts: 1 })

    for (let n = 2; n <= 6; n += 1) {
      d.advance(61_000)
      await drainGnetPushes(d.bookingId, { source: 'retry', deps })
    }

    expect(codesSent(send)).toEqual(['ASSIGNED', 'CANCEL', 'CANCEL', 'CANCEL', 'CANCEL', 'CANCEL', 'CANCEL'])
    expect(d.rows.find((r) => r.code === 'ASSIGNED')).toMatchObject({ state: 'superseded', failed_attempts: 0 })
    expect(d.rows.find((r) => r.code === 'CANCEL')).toMatchObject({ state: 'exhausted', failed_attempts: 6 })
    expect(exhausted).toHaveBeenCalledTimes(1)
    expect(exhausted).toHaveBeenCalledWith(expect.objectContaining({ code: 'CANCEL', attempts: 6 }))
  })

  it('send fails after REJECT planned: the same rule holds for the decline', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'ASSIGNED', kind: 'status' })
    let first = true
    const send = vi.fn<SendFn>(async () => {
      if (first) {
        first = false
        await d.planReject('no_vehicle', null)
        throw new Error('GNet timeout')
      }
    })
    const { deps } = setup(d, { send })

    const result = await drainGnetPushes(d.bookingId, { source: 'after', deps })

    expect(codesSent(send)).toEqual(['ASSIGNED', 'REJECT'])
    expect(result.stop).toMatchObject({ reason: 'exchange_closed', code: 'REJECT' })
    expect(d.rows.find((r) => r.code === 'ASSIGNED')).toMatchObject({ state: 'superseded', failed_attempts: 0 })
    expect(d.gnet.exchangeClosedCode).toBe('REJECT')
  })

  it('a failure with no CANCEL or REJECT behind it still counts and retries as before', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'ASSIGNED', kind: 'status' })
    const claim = await d.ledger.claim(d.bookingId, 120)

    const rec = await d.ledger.record({
      id: (claim.row as GnetLedgerRow).id,
      result: 'failed',
      error: 'boom',
      retrySeconds: 60,
      maxAutoRetries: 5,
    })

    expect(rec).toMatchObject({ state: 'failed', failedAttempts: 1, exhausted: false })
    expect(rec.nextAttemptAt).toEqual(expect.any(String))
  })

  it('cancelled booking hands out only CANCEL or REJECT: a failed head is superseded when the booking is cancelled without a planned CANCEL', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'ASSIGNED', kind: 'status' })
    const send = vi.fn<SendFn>().mockRejectedValueOnce(new Error('GNet down')).mockResolvedValue(undefined)
    const { deps } = setup(d, { send })

    await drainGnetPushes(d.bookingId, { source: 'after', deps })
    expect(d.rows.find((r) => r.code === 'ASSIGNED')).toMatchObject({ state: 'failed', failed_attempts: 1 })

    // a partner cancel whose PARTNER_CANCEL stamp failed: the booking is cancelled, no CANCEL row exists
    d.setBookingStatus('cancelled')
    d.advance(61_000)
    const result = await drainGnetPushes(d.bookingId, { source: 'retry', deps })

    expect(send).toHaveBeenCalledTimes(1)
    expect(result.sent).toEqual([])
    expect(result.stop.reason).toBe('nothing_open')
    expect(d.rows.find((r) => r.code === 'ASSIGNED')).toMatchObject({ state: 'superseded', next_attempt_at: null })
  })

  it('cancelled booking hands out only CANCEL or REJECT: a planned CANCEL replaces the waiting chain rows and goes out', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'ON_LOCATION', kind: 'status' })
    d.setBookingStatus('cancelled')
    await d.ledger.plan({ bookingId: d.bookingId, target: 'CANCEL', kind: 'status' })
    const { deps, send } = setup(d)

    const result = await drainGnetPushes(d.bookingId, { source: 'after', deps })

    expect(codesSent(send)).toEqual(['CANCEL'])
    expect(result.stop).toMatchObject({ reason: 'exchange_closed', code: 'CANCEL' })
  })

  it('cancelled booking hands out only CANCEL or REJECT: a head in flight under a live lease still answers busy and is left alone', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'ASSIGNED', kind: 'status' })
    await d.ledger.claim(d.bookingId, 120)
    d.setBookingStatus('cancelled')

    const again = await d.ledger.claim(d.bookingId, 120)

    expect(again).toMatchObject({ row: null, reason: 'busy', code: 'ASSIGNED' })
    expect(d.rows.find((r) => r.code === 'ASSIGNED')?.state).toBe('sending')

    // once the lease is over the in-flight row is no longer protected
    d.advance(121_000)
    const later = await d.ledger.claim(d.bookingId, 120)
    expect(later).toMatchObject({ row: null, reason: 'nothing_open' })
    expect(d.rows.find((r) => r.code === 'ASSIGNED')?.state).toBe('superseded')
  })

  it('cancelled booking hands out only CANCEL or REJECT: a CANCEL head still goes out', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED', 'ASSIGNED'] })
    d.setBookingStatus('cancelled')
    await d.ledger.plan({ bookingId: d.bookingId, target: 'CANCEL', kind: 'status' })

    const claim = await d.ledger.claim(d.bookingId, 120)

    expect(claim.row).toMatchObject({ code: 'CANCEL', kind: 'status' })
  })

  it('IN-04: record with a result other than delivered, failed or refused throws', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'CONFIRMED', kind: 'status' })
    const claim = await d.ledger.claim(d.bookingId, 120)

    await expect(
      d.ledger.record({
        id: (claim.row as GnetLedgerRow).id,
        result: 'maybe' as unknown as 'delivered',
        error: null,
        retrySeconds: 60,
        maxAutoRetries: 5,
      }),
    ).rejects.toThrow('gnet_push_record: unknown result')
  })
})

// == Gap closure 97-14 (migration 112): a record is tied to the claim it belongs to ====================================

describe('review WR-03 (migration 112): the record is tied to its claim', () => {
  type SendFn = NonNullable<GnetPushEngineDeps['send']>

  it('late record of an expired lease is ignored: the new claimer\'s result stands', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'ASSIGNED', kind: 'status' })
    const settle: Array<{ resolve: () => void; reject: (e: Error) => void }> = []
    const send = vi.fn<SendFn>(
      () =>
        new Promise<void>((resolve, reject) => {
          settle.push({ resolve, reject })
        }),
    )
    const { deps } = setup(d, { send })

    // drain 1 claims ASSIGNED and its send hangs
    const drain1 = drainGnetPushes(d.bookingId, { source: 'after', deps })
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    const firstToken = d.rows.find((r) => r.code === 'ASSIGNED')?.lease_until

    // the lease runs out and the watchdog's drain claims the same row again
    d.advance(151_000)
    const drain2 = drainGnetPushes(d.bookingId, { source: 'retry', deps })
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    const secondToken = d.rows.find((r) => r.code === 'ASSIGNED')?.lease_until
    expect(secondToken).not.toBe(firstToken)

    // the first sender finally fails: its late failed changes nothing
    settle[0].reject(new Error('GNet timeout'))
    const first = await drain1
    expect(d.rows.find((r) => r.code === 'ASSIGNED')).toMatchObject({ state: 'sending', failed_attempts: 0, lease_until: secondToken })
    expect(first.stop.reason).toBe('busy')
    expect(errSpy.mock.calls.some((c: unknown[]) => String(c[0]).includes('stale record ignored'))).toBe(true)

    // the second sender delivers: the row ends delivered, not failed, and nothing goes out again
    settle[1].resolve()
    const second = await drain2
    expect(second.sent).toEqual(['ASSIGNED'])
    expect(d.rows.find((r) => r.code === 'ASSIGNED')).toMatchObject({ state: 'delivered', failed_attempts: 0 })

    const later = await drainGnetPushes(d.bookingId, { source: 'retry', deps })
    expect(later.stop.reason).toBe('nothing_open')
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('a record without a token is applied while the lease runs and answered stale once it has expired', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'ASSIGNED', kind: 'status' })
    const claim = await d.ledger.claim(d.bookingId, 120)
    const id = (claim.row as GnetLedgerRow).id

    d.advance(121_000)
    const late = await d.ledger.record({ id, result: 'failed', error: 'boom', retrySeconds: 60, maxAutoRetries: 5 })
    expect(late).toMatchObject({ state: 'sending', stale: true, failedAttempts: 0 })

    const again = await d.ledger.claim(d.bookingId, 120)
    const live = await d.ledger.record({
      id: (again.row as GnetLedgerRow).id,
      result: 'delivered',
      error: null,
      retrySeconds: 60,
      maxAutoRetries: 5,
    })
    expect(live).toMatchObject({ state: 'delivered', stale: false })
  })

  it('a record with a token that is not the row\'s lease is stale; the exact token applies', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'ASSIGNED', kind: 'status' })
    const claim = await d.ledger.claim(d.bookingId, 120)
    const row = claim.row as GnetLedgerRow
    expect(typeof row.lease_until).toBe('string')

    const wrong = await d.ledger.record({
      id: row.id,
      result: 'failed',
      error: 'boom',
      retrySeconds: 60,
      maxAutoRetries: 5,
      leaseUntil: `${row.lease_until}x`,
    })
    expect(wrong).toMatchObject({ state: 'sending', stale: true })

    const right = await d.ledger.record({
      id: row.id,
      result: 'delivered',
      error: null,
      retrySeconds: 60,
      maxAutoRetries: 5,
      leaseUntil: row.lease_until,
    })
    expect(right).toMatchObject({ state: 'delivered', stale: false })
  })

  it('IN-05: claim with a lease of 0, a negative lease or a non-number throws', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'CONFIRMED', kind: 'status' })

    for (const bad of [0, -5, Number.NaN, null, undefined, '120']) {
      await expect(d.ledger.claim(d.bookingId, bad as unknown as number)).rejects.toThrow('gnet_push_claim: lease must be positive')
    }
    expect(d.rows[0].state).toBe('pending')
  })

  it('the drain hands the claim\'s own token to every record of the drain', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'EN_ROUTE', kind: 'status' })
    const recordSpy = vi.spyOn(d.ledger, 'record')
    // each send takes a few seconds on the double's clock, so the two claims get two different tokens
    const send = vi.fn<SendFn>(async () => {
      d.advance(7_000)
    })
    const { deps } = setup(d, { send })

    await drainGnetPushes(d.bookingId, { source: 'after', deps })

    expect(recordSpy).toHaveBeenCalledTimes(2)
    for (const call of recordSpy.mock.calls) {
      expect(typeof call[0].leaseUntil).toBe('string')
      expect((call[0].leaseUntil as string).length).toBeGreaterThan(10)
    }
    expect(recordSpy.mock.calls[0][0].leaseUntil).not.toBe(recordSpy.mock.calls[1][0].leaseUntil)
  })

  it('claim without lease_until is never sent: no send, no record, one log line, stop reason error', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'CONFIRMED', kind: 'status' })
    const ledger: GnetPushLedger = {
      ...d.ledger,
      async claim(id, secs) {
        const c = await d.ledger.claim(id, secs)
        if (c.row) delete (c.row as { lease_until?: string | null }).lease_until
        return c
      },
    }
    const recordSpy = vi.spyOn(d.ledger, 'record')
    const { deps, send } = setup(d, { ledger })

    const result = await drainGnetPushes(d.bookingId, { source: 'after', deps })

    expect(send).not.toHaveBeenCalled()
    expect(recordSpy).not.toHaveBeenCalled()
    expect(result.stop).toMatchObject({ reason: 'error', error: 'claim_without_lease' })
    const lines = errSpy.mock.calls.map((c: unknown[]) => String(c[0])).filter((l: string) => l.includes('claim without lease_until'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('[gnet-push]')
    // the row stays claimed; its lease expires and the watchdog retries
    expect(d.rows[0].state).toBe('sending')
  })

  it('a claimed row whose lease_until is an empty string is never sent either', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await d.ledger.plan({ bookingId: d.bookingId, target: 'CONFIRMED', kind: 'status' })
    const ledger: GnetPushLedger = {
      ...d.ledger,
      async claim(id, secs) {
        const c = await d.ledger.claim(id, secs)
        if (c.row) c.row = { ...c.row, lease_until: '' }
        return c
      },
    }
    const { deps, send } = setup(d, { ledger })

    const result = await drainGnetPushes(d.bookingId, { source: 'after', deps })

    expect(send).not.toHaveBeenCalled()
    expect(result.stop).toMatchObject({ reason: 'error', error: 'claim_without_lease' })
  })
})

// == Phase 100: the HTTP attempts of a push are written to the exchange log (D-19, D-21, D-29, A-02) ==================

describe('exchange rows: the drain writes the HTTP attempts of a push after the ledger record', () => {
  const attempt = (over: Partial<GnetHttpAttempt> = {}): GnetHttpAttempt => ({
    startedAt: new Date('2026-12-22T10:00:00.000Z'),
    body: { status: 'CONFIRMED' },
    httpStatus: 200,
    ok: true,
    responseText: '"OK"',
    ...over,
  })

  /** A client double: reports the attempts to the observer of the details, then answers or throws. */
  function sendReporting(attempts: GnetHttpAttempt[], error?: Error) {
    return vi.fn(async (_resNo: string, _status: string, _amount: string | null, details: GnetPushDetails) => {
      for (const a of attempts) details.onAttempt?.(a)
      if (error) throw error
    })
  }

  const confirmed = () => createLedgerDouble({ gnet: { agreedAmountEur: 120 } })

  async function planned(d: LedgerDouble) {
    await d.ledger.plan({ bookingId: d.bookingId, target: 'CONFIRMED', kind: 'status' })
  }

  const drain = (d: LedgerDouble, deps: GnetPushEngineDeps) =>
    drainGnetPushes(d.bookingId, { source: 'retry', deps })

  it('a delivered push is recorded once, with the booking, the transaction, the row and the reported attempts', async () => {
    const d = confirmed()
    await planned(d)
    const attempts = [attempt({ httpStatus: 401, ok: false }), attempt()]
    const { deps, recordExchanges } = setup(d, { send: sendReporting(attempts) })

    const result = await drain(d, deps)

    expect(result.sent).toEqual(['CONFIRMED'])
    expect(recordExchanges).toHaveBeenCalledTimes(1)
    expect(recordExchanges).toHaveBeenCalledWith({
      bookingId: d.bookingId,
      transactionId: 'TX-1',
      kind: 'status',
      code: 'CONFIRMED',
      attempts,
    })
  })

  it('writes directly after ledger.record and before the next claim: the lease never waits for the log', async () => {
    const d = confirmed()
    await planned(d)
    const events: string[] = []
    const ledger: GnetPushLedger = {
      ...d.ledger,
      claim: async (...args) => { events.push('claim'); return d.ledger.claim(...args) },
      record: async (...args) => { events.push('record'); return d.ledger.record(...args) },
    }
    const recordExchanges = vi.fn(async () => { events.push('exchanges') })
    const { deps } = setup(d, { ledger, recordExchanges, send: sendReporting([attempt()]) })

    await drain(d, deps)

    expect(events).toEqual(['claim', 'record', 'exchanges', 'claim'])
  })

  it('a push whose ledger record comes back stale is still recorded', async () => {
    const d = confirmed()
    await planned(d)
    const record = vi.fn(async (...args: Parameters<GnetPushLedger['record']>) => ({
      ...(await d.ledger.record(...args)),
      stale: true,
    }))
    const { deps, recordExchanges } = setup(d, { ledger: { ...d.ledger, record }, send: sendReporting([attempt()]) })

    const result = await drain(d, deps)

    expect(result.sent).toEqual([])
    expect(recordExchanges).toHaveBeenCalledTimes(1)
  })

  it('a failed push that made HTTP attempts is recorded once, after the ledger recorded the failure', async () => {
    const d = confirmed()
    await planned(d)
    const attempts = [attempt({ httpStatus: 500, ok: false, responseText: 'server error' })]
    const seen: string[] = []
    const recordExchanges = vi.fn(async () => { seen.push(d.rows[0].state) })
    const error = new GnetClientError('API_ERROR', 'GNet returned 500', 500)
    const { deps } = setup(d, { recordExchanges, send: sendReporting(attempts, error) })

    const result = await drain(d, deps)

    expect(result.stop.reason).toBe('failed')
    expect(seen).toEqual(['failed'])
    expect(recordExchanges).toHaveBeenCalledWith(expect.objectContaining({ code: 'CONFIRMED', attempts }))
  })

  it('a push that failed before any HTTP call is not recorded (D-29)', async () => {
    const signedOut = confirmed()
    await planned(signedOut)
    const noSignIn = setup(signedOut, {
      send: vi.fn().mockRejectedValue(new GnetTokenError('MISSING_CREDENTIALS', 'no credentials')),
      alerts: { signin: vi.fn().mockResolvedValue(true) },
    })
    await drain(signedOut, noSignIn.deps)

    const noContext = confirmed()
    await planned(noContext)
    const gone = setup(noContext, { loadContext: vi.fn().mockResolvedValue(null) })
    await drain(noContext, gone.deps)

    expect(signedOut.rows[0].state).toBe('failed')
    expect(noContext.rows[0].state).toBe('failed')
    expect(noSignIn.recordExchanges).not.toHaveBeenCalled()
    expect(gone.recordExchanges).not.toHaveBeenCalled()
  })

  it('each push of one drain is recorded with its own attempts only, and an update row keeps its kind', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 }, delivered: ['CONFIRMED'] })
    let calls = 0
    const send = vi.fn(async (_r: string, _s: string, _a: string | null, details: GnetPushDetails) => {
      calls += 1
      details.onAttempt?.(attempt({ body: { call: calls } }))
    })
    const { deps, recordExchanges } = setup(d, { send })

    await push(d, deps, 'en_route')
    await push(d, deps, 'en_route', { kind: 'update' })

    expect(recordExchanges.mock.calls.map(([input]) => [input.kind, input.code, input.attempts.map((a: GnetHttpAttempt) => a.body)]))
      .toEqual([
        ['status', 'ASSIGNED', [{ call: 1 }]],
        ['status', 'EN_ROUTE', [{ call: 2 }]],
        ['update', expect.any(String), [{ call: 3 }]],
      ])
  })

  it('a ledger record that throws still leaves the attempts, and the drain ends as it does today', async () => {
    const d = confirmed()
    await planned(d)
    const record = vi.fn().mockRejectedValue(new Error('db down'))
    const { deps, recordExchanges } = setup(d, { ledger: { ...d.ledger, record }, send: sendReporting([attempt()]) })

    const result = await drain(d, deps)

    expect(result).toEqual({ sent: [], stop: { reason: 'error', error: 'Error' } })
    expect(recordExchanges).toHaveBeenCalledTimes(1)
  })

  describe('a failing writer changes nothing', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    const signinError = new GnetClientError('AUTH_FAILED', 'GNet auth rejected after token refresh', 401)
    const writers: Array<[string, GnetPushEngineDeps['recordExchanges']]> = [
      ['rejects', () => Promise.reject(new Error('insert failed'))],
      ['throws', () => { throw new Error('insert failed') }],
    ]

    async function outcome(recordExchanges: GnetPushEngineDeps['recordExchanges'], error?: Error) {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-12-22T10:00:00.000Z'))
      const d = confirmed()
      await planned(d)
      const signin = vi.fn().mockResolvedValue(true)
      const send = sendReporting([attempt({ ok: !error })], error)
      const { deps } = setup(d, { recordExchanges, send, alerts: { signin } })
      const result = await drain(d, deps)
      return { result, record: d.calls.record, claims: d.calls.claim.length, alerts: signin.mock.calls }
    }

    it.each(writers)('a writer that %s: same result, ledger calls and alerts', async (_name, writer) => {
      for (const error of [undefined, signinError]) {
        const without = await outcome(async () => {}, error)
        const withFailing = await outcome(writer, error)
        expect(withFailing).toEqual(without)
      }
      expect((await outcome(writer)).result.sent).toEqual(['CONFIRMED'])
      expect((await outcome(writer, signinError)).alerts).toHaveLength(1)
    })
  })

  it('without the dependency the default writer is recordOutboundExchanges', async () => {
    mockRecordOutbound.mockReset()
    mockRecordOutbound.mockResolvedValue(undefined)
    const d = confirmed()
    await planned(d)
    const { deps } = setup(d, { recordExchanges: undefined, send: sendReporting([attempt()]) })

    await drain(d, deps)

    expect(mockRecordOutbound).toHaveBeenCalledTimes(1)
    expect(mockRecordOutbound).toHaveBeenCalledWith(expect.objectContaining({ bookingId: d.bookingId }))
  })
})
