// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- partial dispatcher doubles are intentionally loose */
/**
 * Phase 97, plan 97-06 (STAT-10): the gnet.push outbox job is the retry and crash watchdog of the status ledger.
 * Everything is injected (the ledger double of tests/helpers/gnet-ledger-double.ts, the send stub, the outbox store
 * and publisher); no network call, no database.
 */
import { describe, it, expect, vi } from 'vitest'
import { dispatchOutboxKey } from '@/lib/lead-sync'
import { parseOutboxKey, gnetPushKey } from '@/lib/outbox'
import { outboxEventLabel } from '@/lib/outbox-labels'
import { createLedgerDouble, type LedgerDouble } from './helpers/gnet-ledger-double'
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

  it("labels the row 'GNet push'", () => {
    expect(outboxEventLabel('gnet.push')).toBe('GNet push')
  })
})

describe('tracer: a failed ASSIGNED is retried by the watchdog through the dispatcher', () => {
  it('delivers ASSIGNED and completes the outbox row sent', async () => {
    const dbl = await failedAssigned()
    // First attempt fails.
    const failing = vi.fn().mockRejectedValueOnce(new Error('GNet down')).mockResolvedValue({})
    const { drainGnetPushes } = await import('@/lib/gnet-push')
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
