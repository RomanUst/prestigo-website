// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb, type Row } from './helpers/fake-driver-cabinet-db'
import { latestCheckValues } from './helpers/latest-migration'

// Phase 104 plan 104-07 (API-05, API-06): the request format of every write, and the store that makes an action happen
// once. These tests drive runOnce against the in-memory database; the routes are in driver-api-actions.test.ts.

const h = vi.hoisted(() => ({ after: [] as Array<() => unknown> }))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: (fn: () => unknown) => void h.after.push(fn) }
})

import { ACTION_KINDS, takeoverAfterMs, findStoredAnswer, payloadHash, runOnce, type ActionKey, type Executed } from '@/lib/driver-api/replay'
import { DRIVER_STEPS } from '@/lib/booking-status'
import {
  APP_TRIP_STEPS,
  MAX_TAP_AGE_MS,
  actionResponseSchema,
  offerRespondSchema,
  tripActionSchema,
} from '@/shared/driver-api'

const DRIVER = 'd0000000-0000-4000-8000-000000000001'
const ACTION = '11111111-1111-4111-8111-111111111111'
const ASSIGNMENT = 'a0000000-0000-4000-8000-000000000001'
const OTHER_ASSIGNMENT = 'a0000000-0000-4000-8000-000000000002'
const BOOKING = 'b0000000-0000-4000-8000-000000000001'

// Wednesday 25 November 2026, 10:00 in Prague.
const T0 = Date.parse('2026-11-25T09:00:00.000Z')
const EPOCH = '1970-01-01T00:00:00.000Z'
const iso = (ms: number) => new Date(ms).toISOString()

let db: FakeDriverCabinetDb

const rows = () => db.tables.driver_app_actions
const theRow = () => {
  expect(rows()).toHaveLength(1)
  return rows()[0]
}

function key(over: Partial<ActionKey> & { at?: number } = {}): ActionKey {
  const { at = T0, ...rest } = over
  return {
    driverId: DRIVER,
    actionId: ACTION,
    assignmentId: ASSIGNMENT,
    bookingId: BOOKING,
    kind: 'step',
    detail: 'en_route',
    hash: payloadHash('step', ASSIGNMENT, { step: 'en_route' }),
    receivedAt: new Date(at),
    tapAgeMs: 5_000,
    ...rest,
  }
}

const OK: Executed = { status: 200, body: { ok: true, status: 'en_route' } }
const FAILED: Executed = { status: 500, body: { ok: false, error: 'update_failed' } }
const gives = (result: Executed) => vi.fn(async (_ctx: { takeover: boolean }) => result)
const throws = () =>
  vi.fn(async (_ctx: { takeover: boolean }): Promise<Executed> => {
    throw new Error('boom with secret@example.com')
  })

const run = (k: ActionKey, execute: (ctx: { takeover: boolean }) => Promise<Executed>, client: unknown = db.client) =>
  runOnce(client as never, k, execute)

async function runAfter() {
  for (const fn of h.after.splice(0)) await fn()
}

/** A claim left open by a run that never came back (a crash). */
async function openClaim(k: ActionKey = key()) {
  void run(k, () => new Promise<Executed>(() => {}))
  await vi.waitFor(() => expect(rows()).toHaveLength(1))
}

/** The client with one kind of write on driver_app_actions failing. */
function failingWrite(op: 'insert' | 'update', code = 'XX000') {
  const broken = () => {
    const answer = { data: null, error: { code, message: 'boom with secret@example.com' } }
    const query: unknown = new Proxy(
      {},
      {
        get(_t, k) {
          if (k === 'then') return (resolve: (v: unknown) => unknown) => Promise.resolve(answer).then(resolve)
          return () => query
        },
      },
    )
    return query
  }
  const client = db.client
  return {
    rpc: client.rpc,
    from: (table: string) => {
      const builder = client.from(table) as object
      return new Proxy(builder, {
        get(target, k) {
          if (table === 'driver_app_actions' && k === op) return broken
          const value = Reflect.get(target, k) as unknown
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
}

let logged: string[]

beforeEach(() => {
  db = createFakeDriverCabinetDb()
  h.after.length = 0
  logged = []
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')))
  }
})

/** The checks of migration 126, asked of every row every test leaves behind. */
afterEach(() => {
  vi.restoreAllMocks()
  for (const row of rows()) {
    for (const column of ['tapped_at', 'received_at', 'claimed_at']) expect(row[column]).toEqual(expect.any(String))
    expect(Date.parse(String(row.tapped_at))).toBeLessThanOrEqual(Date.parse(String(row.received_at)))
    expect(row.http_status === null).toBe(row.response === null)
    if (row.http_status !== null) {
      expect(row.http_status).toBeGreaterThanOrEqual(200)
      expect(row.http_status).toBeLessThanOrEqual(499)
    }
  }
})

// == The request format ===============================================================================================

const ENVELOPE = { actionId: ACTION, tapAgeMs: 0 }
const EVERY_TYPE: Array<Record<string, unknown>> = [
  { type: 'step', step: 'en_route' },
  { type: 'note', note: 'gate B' },
  { type: 'note', note: '' },
  { type: 'request_no_show' },
  { type: 'ack_trip_change', at: '2026-11-25T10:00:00+01:00' },
  { type: 'confirm_cash' },
  { type: 'stop_mark', stop: 1, event: 'arrive' },
  { type: 'stop_mark', stop: 20, event: 'leave', geo: { lat: 1, lng: 2, accuracy: 3 } },
]

describe('the request format', () => {
  it.each(EVERY_TYPE)('parses %o with its envelope', (content) => {
    expect(tripActionSchema.safeParse({ ...content, ...ENVELOPE }).success).toBe(true)
  })

  it.each(EVERY_TYPE)('refuses %o with an extra key, without an action id and without a tap age', (content) => {
    const good = { ...content, ...ENVELOPE }
    expect(tripActionSchema.safeParse({ ...good, extra: 1 }).success).toBe(false)
    expect(tripActionSchema.safeParse({ ...content, tapAgeMs: 0 }).success).toBe(false)
    expect(tripActionSchema.safeParse({ ...content, actionId: ACTION }).success).toBe(false)
  })

  it.each([
    ['a tap age that is not a number', { type: 'confirm_cash', actionId: ACTION, tapAgeMs: Number.NaN }],
    ['an endless tap age', { type: 'confirm_cash', actionId: ACTION, tapAgeMs: Number.POSITIVE_INFINITY }],
    ['a tap age of null', { type: 'confirm_cash', actionId: ACTION, tapAgeMs: null }],
    ['a tap age sent as text', { type: 'confirm_cash', actionId: ACTION, tapAgeMs: '5' }],
    ['an action id that is no uuid', { type: 'confirm_cash', actionId: 'abc', tapAgeMs: 0 }],
    ['stop 0', { type: 'stop_mark', stop: 0, event: 'arrive', ...ENVELOPE }],
    ['stop 21', { type: 'stop_mark', stop: 21, event: 'arrive', ...ENVELOPE }],
    ['an unknown stop event', { type: 'stop_mark', stop: 1, event: 'pass', ...ENVELOPE }],
    ['a note of 2001 characters', { type: 'note', note: 'x'.repeat(2001), ...ENVELOPE }],
    ['an unknown step', { type: 'step', step: 'cancelled', ...ENVELOPE }],
    ['a change time without an offset', { type: 'ack_trip_change', at: '2026-11-25T10:00:00', ...ENVELOPE }],
    ['an unknown type', { type: 'cancel', ...ENVELOPE }],
    ['no type', { step: 'en_route', ...ENVELOPE }],
    ['an empty body', {}],
  ])('refuses %s', (_name, value) => {
    expect(tripActionSchema.safeParse(value).success).toBe(false)
  })

  it.each([-1, 1.5, MAX_TAP_AGE_MS, MAX_TAP_AGE_MS + 1, 1e300])('accepts any finite tap age, it is evidence only: %s', (tapAgeMs) => {
    expect(tripActionSchema.safeParse({ type: 'confirm_cash', actionId: ACTION, tapAgeMs }).success).toBe(true)
    expect(offerRespondSchema.safeParse({ action: 'accepted', actionId: ACTION, tapAgeMs }).success).toBe(true)
  })

  it('accepts a note of 2000 characters', () => {
    expect(MAX_TAP_AGE_MS).toBe(30 * 86_400_000)
    expect(tripActionSchema.safeParse({ type: 'note', note: 'x'.repeat(2000), ...ENVELOPE }).success).toBe(true)
  })

  it('answers an offer with accepted or declined and the same envelope, nothing more', () => {
    expect(offerRespondSchema.safeParse({ action: 'accepted', ...ENVELOPE }).success).toBe(true)
    expect(offerRespondSchema.safeParse({ action: 'declined', ...ENVELOPE }).success).toBe(true)
    for (const bad of [
      { action: 'maybe', ...ENVELOPE },
      { action: 'accepted', actionId: ACTION },
      { action: 'accepted', tapAgeMs: 0 },
      { action: 'accepted', assignmentId: ASSIGNMENT, ...ENVELOPE },
      {},
    ]) {
      expect(offerRespondSchema.safeParse(bad).success).toBe(false)
    }
  })

  it('reads an answer with fields and values it does not know', () => {
    const later = { ok: true, status: 'a_new_status', nextStep: null, addedLater: 1 }
    expect(actionResponseSchema.parse(later)).toEqual({ ok: true, status: 'a_new_status', nextStep: null })
    expect(actionResponseSchema.parse({ error: 'a_new_error' })).toEqual({ error: 'a_new_error' })
    const mark = { ok: true, stop: 2, arrivedAt: iso(T0), leftAt: null, arrivalPosition: true, leavePosition: false }
    expect(actionResponseSchema.parse(mark)).toEqual(mark)
  })

  it('has the steps of the web driver', () => {
    expect([...APP_TRIP_STEPS]).toEqual([...DRIVER_STEPS])
  })

  it('has the kinds the database accepts, one for every request type and the two offer answers', () => {
    const inDatabase = latestCheckValues('driver_app_actions_kind_check', 'kind')
    expect([...ACTION_KINDS].sort()).toEqual([...inDatabase].sort())
    const types = [...new Set(EVERY_TYPE.map((c) => String(c.type)))]
    expect([...ACTION_KINDS].sort()).toEqual([...types, 'offer_accepted', 'offer_declined'].sort())
  })
})

// == The hash =========================================================================================================

describe('payloadHash', () => {
  it('is equal for two requests that differ only in actionId, tapAgeMs or geo', () => {
    const first = { type: 'stop_mark', stop: 1, event: 'arrive', actionId: ACTION, tapAgeMs: 0 }
    const again = {
      geo: { lat: 50.1, lng: 14.4, accuracy: 5 },
      tapAgeMs: 90_000,
      actionId: '22222222-2222-4222-8222-222222222222',
      event: 'arrive',
      stop: 1,
      type: 'stop_mark',
    }
    expect(payloadHash('stop_mark', ASSIGNMENT, again)).toBe(payloadHash('stop_mark', ASSIGNMENT, first))
    expect(payloadHash('stop_mark', ASSIGNMENT, first)).toMatch(/^[0-9a-f]{64}$/)
  })

  it('differs with the content, the kind and the trip', () => {
    const base = payloadHash('note', ASSIGNMENT, { note: 'gate B' })
    expect(payloadHash('note', ASSIGNMENT, { note: 'gate C' })).not.toBe(base)
    expect(payloadHash('step', ASSIGNMENT, { note: 'gate B' })).not.toBe(base)
    expect(payloadHash('note', OTHER_ASSIGNMENT, { note: 'gate B' })).not.toBe(base)
  })
})

// == Once only ========================================================================================================

describe('the first run', () => {
  it('writes one claim with the arrival and the tap, then stores the answer', async () => {
    let claim: Row | undefined
    const answer = await run(key(), async ({ takeover }) => {
      expect(takeover).toBe(false)
      claim = { ...theRow() }
      return OK
    })
    expect(answer).toEqual({ status: 200, body: OK.body })
    expect(claim).toMatchObject({
      driver_id: DRIVER,
      action_id: ACTION,
      assignment_id: ASSIGNMENT,
      booking_id: BOOKING,
      kind: 'step',
      detail: 'en_route',
      payload_hash: key().hash,
      received_at: iso(T0),
      claimed_at: iso(T0),
      tapped_at: iso(T0 - 5_000),
      http_status: null,
      response: null,
    })
    expect(theRow()).toMatchObject({ http_status: 200, response: OK.body, claimed_at: iso(T0), received_at: iso(T0) })
  })

  it('keeps a tap age of 0 as the arrival itself', async () => {
    await run(key({ tapAgeMs: 0 }), gives(OK))
    expect(theRow().tapped_at).toBe(theRow().received_at)
  })

  it.each([
    [-1, 0],
    [-1e300, 0],
    [1.4, 1],
    [1.5, 2],
    [MAX_TAP_AGE_MS + 1, MAX_TAP_AGE_MS],
    [1e300, MAX_TAP_AGE_MS],
  ])('rounds a tap age of %s and keeps it between 0 and 30 days: %s', async (tapAgeMs, kept) => {
    expect((await run(key({ tapAgeMs }), gives(OK))).status).toBe(200)
    expect(theRow().tapped_at).toBe(iso(T0 - kept))
  })

  it('stores a refusal (4xx) as it is', async () => {
    const refused: Executed = { status: 409, body: { ok: false, error: 'step_conflict' } }
    await run(key(), gives(refused))
    const execute = gives(OK)
    expect(await run(key({ at: T0 + 60_000 }), execute)).toEqual({ status: 409, body: refused.body })
    expect(execute).not.toHaveBeenCalled()
  })
})

describe('a repeat', () => {
  it('gets the first status and body and runs nothing, also with a larger tap age', async () => {
    const first = await run(key(), gives(OK))
    const execute = gives({ status: 409, body: { error: 'other' } })
    const second = await run(key({ at: T0 + 120_000, tapAgeMs: 125_000 }), execute)
    expect(execute).not.toHaveBeenCalled()
    expect(second).toEqual(first)
    expect(JSON.stringify(second.body)).toBe(JSON.stringify(first.body))
    expect(theRow()).toMatchObject({ received_at: iso(T0), tapped_at: iso(T0 - 5_000) })
    expect(await findStoredAnswer(db.client as never, key())).toEqual(first)
  })

  it('is byte for byte the first answer, although the database gives the keys back in another order', async () => {
    const body = { status: 'on_location', ok: true, noShowRequestedAt: iso(T0), nextStep: 'on_board' }
    const first = await run(key(), gives({ status: 200, body }))
    // the database of the record reorders the keys, as jsonb does
    expect(Object.keys(theRow().response as object)).not.toEqual(Object.keys(body))
    const second = await run(key({ at: T0 + 1_000 }), gives(OK))
    expect(JSON.stringify(second.body)).toBe(JSON.stringify(first.body))
    const found = await findStoredAnswer(db.client as never, key())
    expect(JSON.stringify((found as { body: object }).body)).toBe(JSON.stringify(first.body))
    expect(first.body).toEqual(body)
  })

  it.each([
    ['another content', { hash: payloadHash('step', ASSIGNMENT, { step: 'on_site' }) }],
    ['another kind', { kind: 'note' as const }],
    ['another trip', { assignmentId: OTHER_ASSIGNMENT }],
  ])('with the same action id and %s is 422 action_id_reused', async (_name, over) => {
    await run(key(), gives(OK))
    const execute = gives(OK)
    expect(await run(key(over), execute)).toEqual({ status: 422, body: { error: 'action_id_reused' } })
    expect(execute).not.toHaveBeenCalled()
    expect(await findStoredAnswer(db.client as never, key(over))).toBe('reused')
  })

  it('of another driver with the same action id is its own action', async () => {
    await run(key(), gives(OK))
    const execute = gives(OK)
    await run(key({ driverId: 'd0000000-0000-4000-8000-000000000002' }), execute)
    expect(execute).toHaveBeenCalledTimes(1)
    expect(rows()).toHaveLength(2)
  })

  it('findStoredAnswer tells an unknown id, an open claim and a database that does not answer apart', async () => {
    expect(await findStoredAnswer(db.client as never, key())).toBe('none')
    await openClaim()
    expect(await findStoredAnswer(db.client as never, key())).toBe('open')
    const broken = { from: () => { throw new Error('down') } }
    expect(await findStoredAnswer(broken as never, key())).toBe('error')
  })
})

describe('a claim that is still open', () => {
  it('younger than 30 seconds is 409 in_progress with a retry after 2 seconds', async () => {
    await openClaim()
    const execute = gives(OK)
    const answer = await run(key({ at: T0 + 29_999 }), execute)
    expect(answer).toEqual({ status: 409, body: { error: 'in_progress' }, retryAfterSeconds: 2 })
    expect(execute).not.toHaveBeenCalled()
  })

  it('older than 30 seconds is taken over by exactly one of two parallel callers', async () => {
    await openClaim()
    const execute = gives(OK)
    const [a, b] = await Promise.all([
      run(key({ at: T0 + 31_000 }), execute),
      run(key({ at: T0 + 31_001 }), execute),
    ])
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute).toHaveBeenCalledWith({ takeover: true })
    expect([a.status, b.status].sort()).toEqual([200, 409])
    expect([a, b].find((x) => x.status === 409)?.body).toEqual({ error: 'in_progress' })
    // the one that lost really tried: the guard is on the old claim time and the missing answer
    const updates = db.calls.filter((c) => c.table === 'driver_app_actions' && c.op === 'update')
    expect(updates.filter((c) => c.filters.includes('is http_status') && c.filters.includes('eq claimed_at')).length)
      .toBeGreaterThanOrEqual(2)
    expect(logged).toContain(`[driver-api/replay] takeover kind=step assignment=${ASSIGNMENT}`)
  })

  it.each(['note', 'request_no_show', 'confirm_cash'] as const)('of %s is not taken over while the first run can still be alive', async (kind) => {
    const k = (at: number) => key({ kind, detail: null, hash: payloadHash(kind, ASSIGNMENT, {}), at })
    await openClaim(k(T0))
    const execute = gives(OK)
    expect((await run(k(T0 + 300_000), execute)).body).toEqual({ error: 'in_progress' })
    expect(execute).not.toHaveBeenCalled()
    expect((await run(k(T0 + 310_000), execute)).status).toBe(200)
    expect(execute).toHaveBeenCalledWith({ takeover: true })
  })

  it.each(['note', 'request_no_show', 'confirm_cash'] as const)('of %s that was released runs again at once', async (kind) => {
    const k = (at: number) => key({ kind, detail: null, hash: payloadHash(kind, ASSIGNMENT, {}), at })
    await run(k(T0), throws())
    expect((await run(k(T0 + 1), gives(OK))).status).toBe(200)
  })

  it('every other kind is taken over after 30 seconds: the database lets only one of two runs have an effect', () => {
    const quick = ACTION_KINDS.filter((kind) => takeoverAfterMs(kind) === 30_000)
    expect(quick).toEqual(['offer_accepted', 'offer_declined', 'step', 'ack_trip_change', 'stop_mark'])
  })

  it('a run that hangs and answers after it was taken over writes nothing', async () => {
    let release: (value: Executed) => void = () => {}
    const slow = run(key(), () => new Promise<Executed>((resolve) => (release = resolve)))
    await vi.waitFor(() => expect(rows()).toHaveLength(1))
    await run(key({ at: T0 + 31_000 }), gives(OK))
    release({ status: 409, body: { error: 'late' } })
    expect((await slow).status).toBe(409)
    expect(theRow()).toMatchObject({ http_status: 200, response: OK.body })
  })
})

describe('a server failure is not stored (API-05)', () => {
  it.each([
    ['answers 500', () => gives(FAILED), { status: 500, body: FAILED.body }],
    ['throws', () => throws(), { status: 503, body: { error: 'unavailable' } }],
  ])('when the action %s: the claim is released and the next run executes at once', async (_name, failing, expected) => {
    expect(await run(key(), failing())).toEqual(expected)
    expect(theRow()).toMatchObject({
      http_status: null,
      response: null,
      claimed_at: EPOCH,
      received_at: iso(T0),
      tapped_at: iso(T0 - 5_000),
    })
    const execute = gives(OK)
    expect((await run(key({ at: T0 + 1 }), execute)).status).toBe(200)
    expect(execute).toHaveBeenCalledWith({ takeover: true })
  })

  it('logs nothing of the exception', async () => {
    await run(key(), throws())
    expect(logged.join('\n')).not.toContain('secret@example.com')
  })

  it('of two parallel repeats of a released claim one runs, the other is told in_progress', async () => {
    await run(key(), gives(FAILED))
    const execute = gives(OK)
    const [a, b] = await Promise.all([run(key({ at: T0 + 10 }), execute), run(key({ at: T0 + 11 }), execute)])
    expect(execute).toHaveBeenCalledTimes(1)
    expect([a.status, b.status].sort()).toEqual([200, 409])
  })
})

describe('nothing was run (keep false)', () => {
  it.each([409, 503])('after a first run the claim is gone, also with status %i, and the next run is a first run', async (status) => {
    const nothing: Executed = { status, body: { error: 'x' }, keep: false }
    expect(await run(key(), gives(nothing))).toEqual({ status, body: nothing.body })
    expect(rows()).toHaveLength(0)
    const execute = gives(OK)
    await run(key({ at: T0 + 1_000 }), execute)
    expect(execute).toHaveBeenCalledWith({ takeover: false })
    expect(theRow()).toMatchObject({ received_at: iso(T0 + 1_000) })
  })

  it('on a take-over the claim is released, never deleted', async () => {
    await run(key(), gives(FAILED))
    await run(key({ at: T0 + 1_000 }), gives({ status: 409, body: { error: 'not_available' }, keep: false }))
    expect(theRow()).toMatchObject({ http_status: null, response: null, claimed_at: EPOCH, received_at: iso(T0) })
  })
})

describe('the times of a take-over (API-06)', () => {
  const later = () => key({ at: T0 + 60_000, tapAgeMs: 65_000 })

  it('keeps the first tap and arrival when an earlier run did the work', async () => {
    await run(key(), throws())
    await run(later(), gives({ ...OK, doneBefore: true }))
    expect(theRow()).toMatchObject({
      http_status: 200,
      received_at: iso(T0),
      tapped_at: iso(T0 - 5_000),
      claimed_at: iso(T0 + 60_000),
    })
  })

  it('takes the times of this run when this run did the work', async () => {
    await run(key(), throws())
    await run(later(), gives(OK))
    expect(theRow()).toMatchObject({
      http_status: 200,
      received_at: iso(T0 + 60_000),
      tapped_at: iso(T0 + 60_000 - 65_000),
      claimed_at: iso(T0 + 60_000),
    })
  })

  it('keeps the first times when the take-over was refused', async () => {
    await run(key(), throws())
    await run(later(), gives({ status: 409, body: { error: 'step_conflict' } }))
    expect(theRow()).toMatchObject({ http_status: 409, received_at: iso(T0), tapped_at: iso(T0 - 5_000) })
  })
})

describe('effects', () => {
  it('run once when the first run failed before the change and the repeat made it', async () => {
    const effects = vi.fn(async () => {})
    await run(key(), throws())
    await run(key({ at: T0 + 1 }), gives({ ...OK, effects }))
    await run(key({ at: T0 + 2 }), gives({ ...OK, effects }))
    await runAfter()
    expect(effects).toHaveBeenCalledTimes(1)
  })

  it('do not run when an earlier run made the change and the repeat only found it done', async () => {
    await run(key(), throws())
    await run(key({ at: T0 + 1 }), gives({ ...OK, doneBefore: true }))
    expect(h.after).toHaveLength(0)
  })

  it('are scheduled for after the answer, and a failing one is only logged', async () => {
    const effects = vi.fn(async () => {
      throw new Error('smtp said secret@example.com')
    })
    expect((await run(key(), gives({ ...OK, effects }))).status).toBe(200)
    expect(effects).not.toHaveBeenCalled()
    await runAfter()
    expect(effects).toHaveBeenCalledTimes(1)
    expect(logged.join('\n')).not.toContain('secret@example.com')
  })
})

describe('the database of the record fails', () => {
  it('at the claim, not as a duplicate: 503 unavailable and nothing runs', async () => {
    const execute = gives(OK)
    expect(await run(key(), execute, failingWrite('insert'))).toEqual({ status: 503, body: { error: 'unavailable' } })
    expect(execute).not.toHaveBeenCalled()
    expect(rows()).toHaveLength(0)
  })

  it('at the read of a duplicate: 503 unavailable and nothing runs', async () => {
    const execute = gives(OK)
    const answer = await run(key(), execute, failingWrite('insert', '23505'))
    expect(answer).toEqual({ status: 503, body: { error: 'unavailable' } })
    expect(execute).not.toHaveBeenCalled()
  })

  it('at storing the answer: the real answer, one log line, and a later run has no second effect', async () => {
    let done = false
    const effects = vi.fn(async () => {})
    const action = async (): Promise<Executed> => {
      if (done) return { ...OK, doneBefore: true }
      done = true
      return { ...OK, effects }
    }
    expect(await run(key(), action, failingWrite('update'))).toEqual({ status: 200, body: OK.body })
    expect(logged).toHaveLength(1)
    expect(theRow()).toMatchObject({ http_status: null, claimed_at: iso(T0) })

    expect((await run(key({ at: T0 + 5_000 }), action)).body).toEqual({ error: 'in_progress' })
    expect(await run(key({ at: T0 + 31_000 }), action)).toEqual({ status: 200, body: OK.body })
    await runAfter()
    expect(effects).toHaveBeenCalledTimes(1)
    expect(theRow()).toMatchObject({ http_status: 200, received_at: iso(T0) })
  })
})

describe('the record goes with its trip', () => {
  it('is removed with its assignment', async () => {
    db = createFakeDriverCabinetDb({ driver_assignments: [{ id: ASSIGNMENT, booking_id: BOOKING, driver_id: DRIVER }] })
    await run(key(), gives(OK))
    await (db.client.from('driver_assignments') as { delete: () => { eq: (c: string, v: string) => PromiseLike<unknown> } })
      .delete()
      .eq('id', ASSIGNMENT)
    expect(rows()).toHaveLength(0)
  })
})
