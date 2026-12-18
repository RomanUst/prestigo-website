// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- partial dispatcher doubles are intentionally loose */
/**
 * Phase 97, plan 97-06 (STAT-10): the gnet.push outbox job is the retry and crash watchdog of the status ledger.
 * Everything is injected (the ledger double of tests/helpers/gnet-ledger-double.ts, the send stub, the outbox store
 * and publisher); no network call, no database.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { dispatchOutboxKey } from '@/lib/lead-sync'
import { parseOutboxKey, gnetPushKey, gnetPushReplanKey } from '@/lib/outbox'
import { outboxEventLabel } from '@/lib/outbox-labels'
import { createLedgerDouble, type LedgerDouble } from './helpers/gnet-ledger-double'
import { GnetClientError } from '@/lib/gnet-client'
import { GNET_PUSH_RETRY_SECONDS } from '@/lib/gnet-push-state'
import { drainGnetPushes, type GnetPushEngineDeps } from '@/lib/gnet-push'
import type { OutboxRow } from '@/lib/outbox-store'

const ID = 'a1b2c3d4-e5f6-4789-a1b2-c3d4e5f6a7b8'
const KEY = `gnet.push:${ID}:s1766000000`

function outboxRow(over: Partial<OutboxRow> = {}): OutboxRow {
  return {
    idempotency_key: KEY,
    event_type: 'gnet.push',
    aggregate_type: 'booking',
    aggregate_id: ID,
    status: 'processing',
    attempts: 1,
    available_at: '2026-12-18T12:00:00.000Z',
    lease_until: null,
    last_error: null,
    ...over,
  }
}

/** The dispatcher dependencies: an outbox store double and a publisher, with the CRM and Chatwoot not configured. */
function dispatchDeps(dbl: LedgerDouble, send: ReturnType<typeof vi.fn>, row: OutboxRow = outboxRow()) {
  const store = {
    claim: vi.fn(async () => row),
    getByKey: vi.fn(),
    complete: vi.fn(async () => true),
    reschedule: vi.fn(async () => true),
  }
  const publish = vi.fn(async () => true)
  const deps = {
    store: store as any,
    crm: null,
    config: null,
    chatwoot: null,
    chatwootAdmin: null,
    chatwootConfig: null,
    identity: {} as any,
    publish,
    now: () => new Date(dbl.now()),
    gnetPush: {
      engine: {
        ledger: dbl.ledger,
        send: send as any,
        loadContext: dbl.loadContext,
        sleep: async () => undefined,
      },
    },
  }
  return { store, publish, deps }
}

/** A double with ASSIGNED planned and failed once (due again 60 s later) after a fresh CONFIRMED. */
async function failedAssigned() {
  const dbl = createLedgerDouble({ bookingId: ID, delivered: ['CONFIRMED'] })
  await dbl.ledger.plan({ bookingId: ID, target: 'ASSIGNED', kind: 'status' })
  return dbl
}

describe('gnet.push outbox key and label', () => {
  it('parses gnet.push:<uuid>:s<epoch seconds> with its tag', () => {
    expect(parseOutboxKey(KEY)).toEqual({ eventType: 'gnet.push', aggregateId: ID, leadStatus: null, tag: 's1766000000' })
  })

  it('rejects a bad id, a bad tag and an upper-case uuid', () => {
    expect(parseOutboxKey('gnet.push:not-a-uuid:s1766000000')).toBeNull()
    expect(parseOutboxKey(`gnet.push:${ID}`)).toBeNull()
    expect(parseOutboxKey(`gnet.push:${ID}:x1766000000`)).toBeNull()
    expect(parseOutboxKey(`gnet.push:${ID}:s12`)).toBeNull()
    expect(parseOutboxKey(`gnet.push:${ID.toUpperCase()}:s1766000000`)).toBeNull()
  })

  it('gnetPushKey builds the shape the parser reads', () => {
    expect(gnetPushKey(ID, 1766000000999)).toBe(KEY)
    expect(parseOutboxKey(gnetPushKey(ID, 1766000000999))?.tag).toBe('s1766000000')
  })

  it('parses the re-plan keys (p, d tags) and builds them; u and x stay rejected', () => {
    expect(parseOutboxKey(`gnet.push:${ID}:p1766000000`)?.tag).toBe('p1766000000')
    expect(parseOutboxKey(`gnet.push:${ID}:d1766000000`)?.tag).toBe('d1766000000')
    expect(parseOutboxKey(`gnet.push:${ID}:u1766000000`)).toBeNull()
    expect(gnetPushReplanKey(ID, 'status', 1766000000999)).toBe(`gnet.push:${ID}:p1766000000`)
    expect(gnetPushReplanKey(ID, 'update', 1766000000999)).toBe(`gnet.push:${ID}:d1766000000`)
  })

  it("labels the row 'GNet push'", () => {
    expect(outboxEventLabel('gnet.push')).toBe('GNet push')
  })
})

describe('tracer: a failed ASSIGNED is retried by the watchdog through the dispatcher', () => {
  it('delivers ASSIGNED and completes the outbox row sent', async () => {
    const dbl = await failedAssigned()
    // First attempt fails.
    const failing = vi.fn().mockRejectedValueOnce(new Error('GNet down')).mockResolvedValue({})
    const first = await drainGnetPushes(ID, {
      source: 'after',
      deps: { ledger: dbl.ledger, send: failing as any, loadContext: dbl.loadContext, sleep: async () => undefined },
    })
    expect(first.stop.reason).toBe('failed')
    expect(dbl.deliveredCodes()).toEqual(['CONFIRMED'])

    // One minute later the dispatcher runs the watchdog key.
    dbl.advance(61_000)
    const { store, deps } = dispatchDeps(dbl, failing)
    const result = await dispatchOutboxKey(KEY, deps)

    expect(result).toEqual({ outcome: 'sent' })
    expect(dbl.deliveredCodes()).toEqual(['CONFIRMED', 'ASSIGNED'])
    expect(store.complete).toHaveBeenCalledWith(KEY, 'sent', null)
  })

  it('completes skipped nothing_pending when nothing is open', async () => {
    const dbl = createLedgerDouble({ bookingId: ID, delivered: ['CONFIRMED', 'ASSIGNED'] })
    const send = vi.fn(async () => ({}))
    const { store, deps } = dispatchDeps(dbl, send)
    const result = await dispatchOutboxKey(KEY, deps)

    expect(result).toEqual({ outcome: 'skipped', code: 'nothing_pending' })
    expect(store.complete).toHaveBeenCalledWith(KEY, 'skipped', 'nothing_pending')
    expect(send).not.toHaveBeenCalled()
  })

  it('runs even when the CRM is not configured (the branch sits before the CRM gate)', async () => {
    const dbl = createLedgerDouble({ bookingId: ID, delivered: ['CONFIRMED'] })
    const { deps } = dispatchDeps(dbl, vi.fn(async () => ({})))
    const result = await dispatchOutboxKey(KEY, deps)
    expect(result.outcome).toBe('skipped')
  })
})

// == Task 2: cadence, cap and the remaining outcomes ================================================================

const OUTBOX_CODE = /^[a-z0-9_]{1,40}$/

function engineOf(dbl: LedgerDouble, send: ReturnType<typeof vi.fn>): GnetPushEngineDeps {
  return { ledger: dbl.ledger, send: send as any, loadContext: dbl.loadContext, sleep: async () => undefined }
}

/** A booking with CONFIRMED delivered and ASSIGNED planned (open). */
async function openAssigned() {
  const dbl = createLedgerDouble({ bookingId: ID, delivered: ['CONFIRMED'] })
  await dbl.ledger.plan({ bookingId: ID, target: 'ASSIGNED', kind: 'status' })
  return dbl
}

const failingSend = () => vi.fn(async () => {
  throw new Error('GNet down')
})

describe('deliverGnetPush: the flat one-minute cadence', () => {
  it('reschedules a failed code to the ledger next_attempt_at, not to the outbox ladder', async () => {
    const dbl = await openAssigned()
    const { store, publish, deps } = dispatchDeps(dbl, failingSend())
    const result = await dispatchOutboxKey(KEY, deps)

    expect(result).toEqual({ outcome: 'rescheduled', code: 'push_failed' })
    const at = new Date(dbl.now() + GNET_PUSH_RETRY_SECONDS * 1000)
    expect(store.reschedule).toHaveBeenCalledWith(KEY, at, 'push_failed')
    expect(publish).toHaveBeenCalledWith(KEY, { delaySeconds: 60, dedupSuffix: 'a1' })
    expect(store.complete).not.toHaveBeenCalled()
  })

  it('a not_due head is rescheduled to its remaining wait', async () => {
    const dbl = await openAssigned()
    await drainGnetPushes(ID, { source: 'after', deps: engineOf(dbl, failingSend()) })
    dbl.advance(20_000)
    const { store, publish, deps } = dispatchDeps(dbl, vi.fn(async () => ({})), outboxRow({ attempts: 2 }))
    const result = await dispatchOutboxKey(KEY, deps)

    expect(result).toEqual({ outcome: 'rescheduled', code: 'push_failed' })
    expect(store.reschedule).toHaveBeenCalledWith(KEY, new Date(dbl.now() + 40_000), 'push_failed')
    expect(publish).toHaveBeenCalledWith(KEY, { delaySeconds: 40, dedupSuffix: 'a2' })
  })

  for (const [name, nextAttemptAt] of [
    ['null', null],
    ['a string that is not a date', 'not-a-date'],
  ] as const) {
    it(`a failed stop with nextAttemptAt ${name} reschedules at now + 60 s, never with an invalid time`, async () => {
      const dbl = await openAssigned()
      const ledger = {
        ...dbl.ledger,
        claim: async () => ({ row: null, reason: 'not_due', code: 'ASSIGNED' as const, nextAttemptAt: nextAttemptAt as any }),
      }
      const { store, publish, deps } = dispatchDeps(dbl, vi.fn(async () => ({})))
      deps.gnetPush.engine = { ...deps.gnetPush.engine, ledger }
      const result = await dispatchOutboxKey(KEY, deps)

      expect(result).toEqual({ outcome: 'rescheduled', code: 'push_failed' })
      const [, at] = store.reschedule.mock.calls[0] as unknown as [string, Date, string]
      expect(at).toBeInstanceOf(Date)
      expect(Number.isNaN(at.getTime())).toBe(false)
      expect(at.getTime()).toBe(dbl.now() + 60_000)
      expect(publish).toHaveBeenCalledWith(KEY, { delaySeconds: 60, dedupSuffix: 'a1' })
    })
  }

  it('a live lease on the head reschedules after 60 s with code push_busy', async () => {
    const dbl = await openAssigned()
    await dbl.ledger.claim(ID, 45) // another worker holds ASSIGNED
    const send = vi.fn(async () => ({}))
    const { store, publish, deps } = dispatchDeps(dbl, send)
    const result = await dispatchOutboxKey(KEY, deps)

    expect(result).toEqual({ outcome: 'rescheduled', code: 'push_busy' })
    expect(store.reschedule).toHaveBeenCalledWith(KEY, new Date(dbl.now() + 60_000), 'push_busy')
    expect(publish).toHaveBeenCalledWith(KEY, { delaySeconds: 60, dedupSuffix: 'a1' })
    expect(send).not.toHaveBeenCalled()
  })
})

describe('deliverGnetPush: the retry cap (first attempt plus five retries)', () => {
  it('the run that records the sixth failure completes the row failed push_exhausted, with no reschedule', async () => {
    const dbl = await openAssigned()
    for (let i = 0; i < 5; i += 1) {
      await drainGnetPushes(ID, { source: 'after', deps: engineOf(dbl, failingSend()) })
      dbl.advance(61_000)
    }
    expect(dbl.rows.find((r) => r.code === 'ASSIGNED')?.failed_attempts).toBe(5)
    expect(dbl.rows.find((r) => r.code === 'ASSIGNED')?.state).toBe('failed')

    const { store, publish, deps } = dispatchDeps(dbl, failingSend(), outboxRow({ attempts: 6 }))
    const result = await dispatchOutboxKey(KEY, deps)

    expect(result).toEqual({ outcome: 'failed', code: 'push_exhausted' })
    expect(store.complete).toHaveBeenCalledWith(KEY, 'failed', 'push_exhausted')
    expect(dbl.rows.find((r) => r.code === 'ASSIGNED')?.state).toBe('exhausted')
    expect(store.reschedule).not.toHaveBeenCalled()
    expect(publish).not.toHaveBeenCalled()
  })

  it('a head that is already exhausted completes failed push_exhausted without the flag', async () => {
    const dbl = await openAssigned()
    for (let i = 0; i < 6; i += 1) {
      await drainGnetPushes(ID, { source: 'after', deps: engineOf(dbl, failingSend()) })
      dbl.advance(61_000)
    }
    expect(dbl.rows.find((r) => r.code === 'ASSIGNED')?.state).toBe('exhausted')

    const send = vi.fn(async () => ({}))
    const { store, publish, deps } = dispatchDeps(dbl, send, outboxRow({ attempts: 7 }))
    const result = await dispatchOutboxKey(KEY, deps)

    expect(result).toEqual({ outcome: 'failed', code: 'push_exhausted' })
    expect(store.complete).toHaveBeenCalledWith(KEY, 'failed', 'push_exhausted')
    expect(store.reschedule).not.toHaveBeenCalled()
    expect(publish).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it('a full run: failed after attempt 1, sends 60 s apart, exhausted after attempt 6, outbox row failed push_exhausted', async () => {
    const dbl = await openAssigned()
    const sendTimes: number[] = []
    const send = vi.fn(async () => {
      sendTimes.push(dbl.now())
      throw new Error('GNet down')
    })

    // Attempt 1 comes from the request's after() drain.
    await drainGnetPushes(ID, { source: 'after', deps: engineOf(dbl, send) })
    expect(dbl.rows.find((r) => r.code === 'ASSIGNED')?.state).toBe('failed')

    // Attempts 2 to 6 come from the watchdog, each one minute after the last.
    const outcomes: Array<{ outcome: string; code?: string }> = []
    for (let attempts = 1; attempts <= 5; attempts += 1) {
      dbl.advance(60_000)
      const { deps } = dispatchDeps(dbl, send, outboxRow({ attempts }))
      outcomes.push(await dispatchOutboxKey(KEY, deps))
    }

    expect(sendTimes).toHaveLength(6)
    for (let i = 1; i < sendTimes.length; i += 1) expect(sendTimes[i] - sendTimes[i - 1]).toBe(60_000)
    expect(outcomes.slice(0, 4).every((o) => o.outcome === 'rescheduled' && o.code === 'push_failed')).toBe(true)
    expect(outcomes[4]).toEqual({ outcome: 'failed', code: 'push_exhausted' })
    expect(dbl.rows.find((r) => r.code === 'ASSIGNED')?.state).toBe('exhausted')
    expect(dbl.rows.find((r) => r.code === 'ASSIGNED')?.failed_attempts).toBe(6)

    // One more dispatch sends nothing.
    dbl.advance(60_000)
    const { deps } = dispatchDeps(dbl, send, outboxRow({ attempts: 6 }))
    await dispatchOutboxKey(KEY, deps)
    expect(send).toHaveBeenCalledTimes(6)
  })
})

describe('deliverGnetPush: terminal and error outcomes', () => {
  it('a refused CANCEL completes failed push_refused and is not retried', async () => {
    const dbl = createLedgerDouble({ bookingId: ID, delivered: ['CONFIRMED'] })
    dbl.setBookingStatus('cancelled')
    await dbl.ledger.plan({ bookingId: ID, target: 'CANCEL', kind: 'status' })
    const send = vi.fn(async () => {
      throw new GnetClientError('API_ERROR', 'cannot cancel', 400)
    })
    const { store, publish, deps } = dispatchDeps(dbl, send)
    const result = await dispatchOutboxKey(KEY, deps)

    expect(result).toEqual({ outcome: 'failed', code: 'push_refused' })
    expect(store.complete).toHaveBeenCalledWith(KEY, 'failed', 'push_refused')
    expect(store.reschedule).not.toHaveBeenCalled()
    expect(publish).not.toHaveBeenCalled()
  })

  it('a head that is already refused completes failed push_refused too', async () => {
    const dbl = createLedgerDouble({ bookingId: ID, delivered: ['CONFIRMED'] })
    dbl.setBookingStatus('cancelled')
    await dbl.ledger.plan({ bookingId: ID, target: 'CANCEL', kind: 'status' })
    await drainGnetPushes(ID, {
      source: 'after',
      deps: engineOf(dbl, vi.fn(async () => { throw new GnetClientError('API_ERROR', 'no', 400) })),
    })
    const { store, deps } = dispatchDeps(dbl, vi.fn(async () => ({})))
    expect(await dispatchOutboxKey(KEY, deps)).toEqual({ outcome: 'failed', code: 'push_refused' })
    expect(store.complete).toHaveBeenCalledWith(KEY, 'failed', 'push_refused')
  })

  it('a closed exchange completes skipped exchange_closed', async () => {
    const dbl = createLedgerDouble({ bookingId: ID, delivered: ['CONFIRMED'], gnet: { exchangeClosedAt: '2026-12-18T11:00:00.000Z' } })
    const { store, deps } = dispatchDeps(dbl, vi.fn(async () => ({})))
    expect(await dispatchOutboxKey(KEY, deps)).toEqual({ outcome: 'skipped', code: 'exchange_closed' })
    expect(store.complete).toHaveBeenCalledWith(KEY, 'skipped', 'exchange_closed')
  })

  it('a booking with no GNet row completes skipped no_row', async () => {
    const dbl = createLedgerDouble({ bookingId: ID, gnet: null })
    const { deps } = dispatchDeps(dbl, vi.fn(async () => ({})))
    expect(await dispatchOutboxKey(KEY, deps)).toEqual({ outcome: 'skipped', code: 'no_row' })
  })

  it('a ledger error is rethrown into the generic backoff (rescheduled, not completed)', async () => {
    const dbl = await openAssigned()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const ledger = {
      ...dbl.ledger,
      claim: async () => {
        const e = new Error('gnet_push_claim failed')
        e.name = 'GnetLedgerError'
        throw e
      },
    }
    const { store, deps } = dispatchDeps(dbl, vi.fn(async () => ({})))
    deps.gnetPush.engine = { ...deps.gnetPush.engine, ledger }
    const result = await dispatchOutboxKey(KEY, deps)

    expect(result.outcome).toBe('rescheduled')
    expect(result.code).toBe('db_error')
    expect(store.complete).not.toHaveBeenCalled()
  })

  it('every outbox code the handler emits matches ^[a-z0-9_]{1,40}$', () => {
    const source = readFileSync(join(process.cwd(), 'lib/gnet-push-deliver.ts'), 'utf8')
    const codes = ['push_failed', 'push_busy', 'push_exhausted', 'push_refused', 'nothing_pending', 'exchange_closed', 'no_row']
    for (const code of codes) {
      expect(code).toMatch(OUTBOX_CODE)
      expect(source).toContain(`'${code}'`)
    }
  })
})

// == Review WR-05: a re-plan row re-plans before it drains ==========================================================

const P_KEY = `gnet.push:${ID}:p1766000000`
const D_KEY = `gnet.push:${ID}:d1766000000`

/** dispatchDeps with the re-plan state read from the double (what the default loader reads from the database). */
function replanDeps(dbl: LedgerDouble, send: ReturnType<typeof vi.fn>, key: string) {
  const loadReplanState = vi.fn(async () => ({
    bookingSource: 'gnet',
    status: dbl.booking.status,
    declined: dbl.gnet.declineReasonCode !== null,
  }))
  const out = dispatchDeps(dbl, send, outboxRow({ idempotency_key: key }))
  out.deps.gnetPush.engine = { ...out.deps.gnetPush.engine, loadReplanState } as any
  return { ...out, loadReplanState }
}

describe("review WR-05: a re-plan row re-plans before it drains", () => {
  it("a p row re-plans the booking's current status: the lost CANCEL reaches GNet once", async () => {
    const dbl = createLedgerDouble({ bookingId: ID, delivered: ['CONFIRMED', 'ASSIGNED'] })
    dbl.setBookingStatus('cancelled') // the plan call of the transition failed: no CANCEL row exists
    expect(dbl.rows.some((r) => r.code === 'CANCEL')).toBe(false)
    const send = vi.fn(async () => ({}))
    const { store, deps } = replanDeps(dbl, send, P_KEY)

    const result = await dispatchOutboxKey(P_KEY, deps)

    expect(result).toEqual({ outcome: 'sent' })
    expect(send).toHaveBeenCalledTimes(1)
    expect((send.mock.calls[0] as unknown[])[1]).toBe('CANCEL')
    expect(dbl.deliveredCodes()).toEqual(['CONFIRMED', 'ASSIGNED', 'CANCEL'])
    expect(store.complete).toHaveBeenCalledWith(P_KEY, 'sent', null)

    // A second run plans nothing new and sends nothing: the exchange is closed.
    send.mockClear()
    const again = replanDeps(dbl, send, P_KEY)
    await dispatchOutboxKey(P_KEY, again.deps)
    expect(send).not.toHaveBeenCalled()
  })

  it('a p row re-plans NO_SHOW after ON_LOCATION and sends it once', async () => {
    const dbl = createLedgerDouble({ bookingId: ID, delivered: ['CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION'] })
    dbl.setBookingStatus('no_show')
    const send = vi.fn(async () => ({}))
    const { deps } = replanDeps(dbl, send, P_KEY)

    expect(await dispatchOutboxKey(P_KEY, deps)).toEqual({ outcome: 'sent' })
    expect(send).toHaveBeenCalledTimes(1)
    expect((send.mock.calls[0] as unknown[])[1]).toBe('NO_SHOW')
    expect(dbl.deliveredCodes()).toContain('NO_SHOW')
  })

  it('a declined booking re-plans REJECT, never CANCEL', async () => {
    const dbl = createLedgerDouble({ bookingId: ID, delivered: ['CONFIRMED'], gnet: { declineReasonCode: 'vehicle' } })
    dbl.setBookingStatus('cancelled')
    const send = vi.fn(async () => ({}))
    const { deps } = replanDeps(dbl, send, P_KEY)

    expect(await dispatchOutboxKey(P_KEY, deps)).toEqual({ outcome: 'sent' })
    expect(dbl.calls.plan).toEqual([{ bookingId: ID, target: 'REJECT', kind: 'status' }])
    expect((send.mock.calls[0] as unknown[])[1]).toBe('REJECT')
  })

  it('a declined booking whose REJECT is already delivered is closed: nothing is sent', async () => {
    const dbl = createLedgerDouble({ bookingId: ID, delivered: ['CONFIRMED', 'REJECT'], gnet: { declineReasonCode: 'other', exchangeClosedAt: '2026-12-18T11:00:00.000Z' } })
    dbl.setBookingStatus('cancelled')
    const send = vi.fn(async () => ({}))
    const { store, deps } = replanDeps(dbl, send, P_KEY)

    expect(await dispatchOutboxKey(P_KEY, deps)).toEqual({ outcome: 'skipped', code: 'exchange_closed' })
    expect(send).not.toHaveBeenCalled()
    expect(store.complete).toHaveBeenCalledWith(P_KEY, 'skipped', 'exchange_closed')
  })

  it('a d row re-plans an update: ASSIGNED goes out again with the new chauffeur', async () => {
    const dbl = createLedgerDouble({ bookingId: ID, delivered: ['CONFIRMED', 'ASSIGNED'] })
    dbl.details.chauffeur = { chauffeurId: 'drv-2', firstName: 'Petr' }
    const send = vi.fn(async () => ({}))
    const { deps } = replanDeps(dbl, send, D_KEY)

    expect(await dispatchOutboxKey(D_KEY, deps)).toEqual({ outcome: 'sent' })
    expect(dbl.calls.plan).toEqual([{ bookingId: ID, target: null, kind: 'update' }])
    expect(send).toHaveBeenCalledTimes(1)
    const call = send.mock.calls[0] as unknown[]
    expect(call[1]).toBe('ASSIGNED')
    expect((call[3] as { chauffeur?: { chauffeurId: string } }).chauffeur?.chauffeurId).toBe('drv-2')
  })

  it('a status without a GNet code (pending) plans nothing and the handler drains as usual', async () => {
    const dbl = createLedgerDouble({ bookingId: ID, delivered: ['CONFIRMED'] })
    dbl.setBookingStatus('pending')
    await dbl.ledger.plan({ bookingId: ID, target: 'ASSIGNED', kind: 'status' })
    dbl.calls.plan.length = 0
    const send = vi.fn(async () => ({}))
    const { deps } = replanDeps(dbl, send, P_KEY)

    expect(await dispatchOutboxKey(P_KEY, deps)).toEqual({ outcome: 'sent' })
    expect(dbl.calls.plan).toEqual([])
    expect((send.mock.calls[0] as unknown[])[1]).toBe('ASSIGNED')
  })

  it('a ledger error while re-planning is rethrown into the generic backoff', async () => {
    const dbl = createLedgerDouble({ bookingId: ID, delivered: ['CONFIRMED'] })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { store, deps } = replanDeps(dbl, vi.fn(async () => ({})), P_KEY)
    deps.gnetPush.engine = {
      ...deps.gnetPush.engine,
      ledger: {
        ...dbl.ledger,
        plan: async () => {
          const e = new Error('gnet_push_plan failed')
          e.name = 'GnetLedgerError'
          throw e
        },
      },
    } as any
    deps.gnetPush.engine.loadReplanState = async () => ({ bookingSource: 'gnet', status: 'cancelled', declined: false })

    const result = await dispatchOutboxKey(P_KEY, deps)
    expect(result.outcome).toBe('rescheduled')
    expect(result.code).toBe('db_error')
    expect(store.complete).not.toHaveBeenCalled()
  })

  it('an s row never reads the re-plan state and never plans (today behaviour)', async () => {
    const dbl = createLedgerDouble({ bookingId: ID, delivered: ['CONFIRMED'] })
    const { deps, loadReplanState } = replanDeps(dbl, vi.fn(async () => ({})), KEY)
    await dispatchOutboxKey(KEY, deps)
    expect(loadReplanState).not.toHaveBeenCalled()
    expect(dbl.calls.plan).toEqual([])
  })
})

describe('import boundaries (VPS isolation, RESEARCH C7)', () => {
  const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8')
  const importLines = (file: string) => read(file).split('\n').filter((l) => /^\s*(import|export)\b.*\bfrom\b/.test(l))

  it('lib/gnet-push.ts imports neither lib/lead-sync nor lib/gnet-push-deliver', () => {
    const lines = importLines('lib/gnet-push.ts').join('\n')
    expect(lines).not.toMatch(/lead-sync/)
    expect(lines).not.toMatch(/gnet-push-deliver/)
  })

  it('lib/gnet-push-deliver.ts imports lib/lead-sync only as a type', () => {
    const leadSync = importLines('lib/gnet-push-deliver.ts').filter((l) => l.includes('lead-sync'))
    expect(leadSync).toHaveLength(1)
    expect(leadSync[0]).toMatch(/^import type \{ DispatchDeps \} from/)
  })
})
