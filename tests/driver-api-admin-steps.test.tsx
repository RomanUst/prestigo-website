import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, cleanup } from '@testing-library/react'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb, type Row } from './helpers/fake-driver-cabinet-db'

// Phase 104 plan 104-10 (API-06, O-9): the office sees, in the booking, when a driver tapped a step in the app and when
// the step reached the server, also after the trip has ended. The route first, then the block, then its place in the
// booking panel.

const h = vi.hoisted(() => ({
  after: [] as Array<() => unknown>,
  admin: { error: null as null | '401' | '403' },
  client: null as unknown,
}))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: (fn: () => unknown) => void h.after.push(fn) }
})
vi.mock('@/lib/supabase/server', () => ({
  getAdminUser: vi.fn(async () => ({ user: h.admin.error ? null : { id: 'admin-1' }, error: h.admin.error })),
}))
vi.mock('@/lib/supabase', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/supabase')>()),
  createSupabaseServiceClient: () => h.client,
}))
vi.mock('@/components/booking/AddressInput', () => ({ default: () => null }))

import { GET } from '@/app/api/admin/bookings/[id]/driver-app-steps/route'
import { payloadHash, runOnce, type ActionKey, type Executed } from '@/lib/driver-api/replay'
import { DriverAppSteps } from '@/components/admin/DriverAppSteps'
import { BookingDetailPanel } from '@/components/admin/BookingDetailPanel'
import type { AdminBooking } from '@/components/admin/bookingTypes'
import type { BookingMovesApi } from '@/components/admin/useBookingMoves'

const BOOKING = 'b0000000-0000-4000-8000-000000000001'
const OTHER_BOOKING = 'b0000000-0000-4000-8000-000000000002'
const DRIVER = 'd0000000-0000-4000-8000-000000000001'
const OTHER_DRIVER = 'd0000000-0000-4000-8000-000000000002'
const ASSIGNMENT = 'a0000000-0000-4000-8000-000000000001'
const EPOCH = '1970-01-01T00:00:00.000Z'

// Wednesday 25 November 2026, 10:00:00 in Prague (UTC+1).
const T0 = Date.parse('2026-11-25T09:00:00.000Z')
const iso = (ms: number) => new Date(ms).toISOString()
const at = (seconds: number) => iso(T0 + seconds * 1000)

let db: FakeDriverCabinetDb
let logged: string[]
let serial = 0

/** A row as runOnce leaves it: a first run with a good answer, tapped 4 seconds before it arrived. */
function action(over: Row & { in?: number } = {}): Row {
  const { in: seconds = 0, ...rest } = over
  serial += 1
  return {
    driver_id: DRIVER,
    action_id: `00000000-0000-4000-8000-${String(serial).padStart(12, '0')}`,
    assignment_id: ASSIGNMENT,
    booking_id: BOOKING,
    kind: 'step',
    detail: 'en_route',
    payload_hash: 'x',
    tapped_at: at(seconds - 4),
    received_at: at(seconds),
    claimed_at: at(seconds),
    http_status: 200,
    response: { ok: true },
    ...rest,
  }
}

/** A run that never stored an answer and was released. */
const unanswered = (over: Row & { in?: number } = {}) =>
  action({ http_status: null, response: null, claimed_at: EPOCH, ...over })

/** A take-over, `later` seconds after the first attempt, that was refused because the trip had moved on. */
const refusedOnTakeover = (over: Row & { in?: number; later?: number } = {}) => {
  const { later = 45, ...rest } = over
  return action({
    http_status: 409,
    response: { error: 'step_conflict', ok: false },
    claimed_at: at((rest.in ?? 0) + later),
    ...rest,
  })
}

/** An entry of public.booking_status_log, written `in` seconds after T0. */
function entry(over: Row & { in?: number } = {}): Row {
  const { in: seconds = 0, ...rest } = over
  return {
    booking_id: BOOKING,
    event: 'status_change',
    from_status: 'assigned',
    to_status: 'en_route',
    actor_type: 'driver',
    actor_id: DRIVER,
    source: 'driver_trip',
    created_at: at(seconds),
    ...rest,
  }
}

function seed(actions: Row[], log: Row[] = []) {
  db = createFakeDriverCabinetDb({ driver_app_actions: actions, booking_status_log: log })
  h.client = db.client
}

async function get(id: string = BOOKING) {
  const res = await GET(new Request(`http://localhost/api/admin/bookings/${id}/driver-app-steps`), {
    params: Promise.resolve({ id }),
  })
  return { res, body: (await res.json()) as { steps?: Array<Record<string, unknown>>; error?: string } }
}
const steps = async () => (await get()).body.steps
const line = (step: string | null, seconds: number, kind = 'step') => ({
  kind,
  step,
  tappedAt: at(seconds - 4),
  receivedAt: at(seconds),
})
const logReads = () => db.calls.filter((c) => c.table === 'booking_status_log')

beforeEach(() => {
  serial = 0
  h.admin.error = null
  h.after.length = 0
  seed([])
  logged = []
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')))
  }
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// == The route ========================================================================================================

describe('GET /api/admin/bookings/[id]/driver-app-steps', () => {
  it.each([
    ['401', 401, 'Unauthorized'],
    ['403', 403, 'Forbidden'],
  ] as const)('answers %s without an admin and reads nothing', async (error, status, message) => {
    seed([action()])
    h.admin.error = error
    const { res, body } = await get()
    expect(res.status).toBe(status)
    expect(body).toEqual({ error: message })
    expect(db.calls).toEqual([])
  })

  it.each(['b1', 'not-a-uuid', `${BOOKING}x`, ''])('answers 400 for the id %o and reads nothing', async (id) => {
    const { res } = await get(id)
    expect(res.status).toBe(400)
    expect(db.calls).toEqual([])
  })

  it('lists the steps and the no-show request with exactly four fields, and is not stored', async () => {
    seed([action({ in: 0 }), action({ kind: 'request_no_show', detail: null, in: 60 })])
    const { res, body } = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(body).toEqual({ steps: [line('en_route', 0), line(null, 60, 'request_no_show')] })
  })

  it('lists neither other kinds of action, nor refused ones, nor repeats that changed nothing', async () => {
    seed([
      action({ kind: 'note', detail: null }),
      action({ kind: 'offer_accepted', detail: null }),
      action({ kind: 'offer_declined', detail: null }),
      action({ kind: 'ack_trip_change', detail: null }),
      action({ kind: 'confirm_cash', detail: null }),
      action({ kind: 'stop_mark', detail: '1:arrive' }),
      action({ http_status: 409, response: { error: 'step_conflict' } }),
      action({ http_status: 422, response: { error: 'unknown_step' } }),
      action({ response: { ok: true, replay: true } }),
      action({ booking_id: OTHER_BOOKING }),
    ])
    expect(await steps()).toEqual([])
  })

  it('orders by the arrival, and by the action id for two that arrived in the same moment', async () => {
    const first = action({ detail: 'on_site', in: 100 })
    const second = action({ detail: 'on_board', in: 100 })
    const earlier = action({ detail: 'en_route', in: 0 })
    seed([second, first, earlier])
    const expected = [line('en_route', 0), line('on_site', 100), line('on_board', 100)]
    expect(await steps()).toEqual(expected)
    seed([earlier, first, second])
    expect(await steps()).toEqual(expected)
  })

  it('does not ask the status log when every row answers for itself', async () => {
    seed([action(), action({ detail: 'on_site', http_status: 409, response: { error: 'too_early' } })])
    await steps()
    expect(logReads()).toEqual([])
  })

  it('does not ask the status log for a step that already has a good answer', async () => {
    seed([unanswered(), action({ in: 40 })], [entry({ in: 1 })])
    expect(await steps()).toEqual([line('en_route', 40)])
    expect(logReads()).toEqual([])
  })
})

describe('a step that took effect although the server failed before it could answer', () => {
  it.each([
    ['a released claim', unanswered()],
    ['a claim still open', unanswered({ claimed_at: at(0) })],
    ['a repeat refused because the trip was further on', refusedOnTakeover()],
    ['a repeat refused 2 hours later', refusedOnTakeover({ later: 7200 })],
  ])('is listed with the tap and arrival of that attempt: %s', async (_name, row) => {
    seed([row], [entry({ in: 1 })])
    expect(await steps()).toEqual([line('en_route', 0)])
  })

  it.each([
    ['en_route', 'en_route'],
    ['on_site', 'on_location'],
    ['on_board', 'on_board'],
    ['completed', 'completed'],
  ])('finds the step %s by the status %s', async (step, status) => {
    seed([unanswered({ detail: step })], [entry({ to_status: status, in: 1 })])
    expect(await steps()).toEqual([line(step, 0)])
  })

  it('finds a no-show request by its own entry', async () => {
    seed(
      [unanswered({ kind: 'request_no_show', detail: null })],
      [entry({ event: 'no_show_requested', to_status: 'on_location', in: 1 })],
    )
    expect(await steps()).toEqual([line(null, 0, 'request_no_show')])
  })

  it('is listed once, as the earliest attempt', async () => {
    seed([unanswered({ in: 20 }), unanswered({ in: 0 }), refusedOnTakeover({ in: 10 })], [entry({ in: 21 })])
    expect(await steps()).toEqual([line('en_route', 0)])
  })

  it('stands in the order of arrival with the steps that were answered', async () => {
    seed(
      [action({ detail: 'on_board', in: 600 }), unanswered({ in: 0 }), action({ detail: 'on_site', in: 300 })],
      [entry({ in: 1 })],
    )
    expect(await steps()).toEqual([line('en_route', 0), line('on_site', 300), line('on_board', 600)])
  })

  it('stays with its driver when another driver made the same step later', async () => {
    seed([unanswered({ in: 0 }), action({ driver_id: OTHER_DRIVER, in: 900 })], [entry({ in: 1 })])
    expect(await steps()).toEqual([line('en_route', 0), line('en_route', 900)])
  })

  it.each([-5, 30])('is listed when the entry was written %s seconds from the arrival', async (seconds) => {
    seed([unanswered()], [entry({ in: seconds })])
    expect(await steps()).toEqual([line('en_route', 0)])
  })

  it.each([
    ['no entry at all', []],
    ['an entry written 6 seconds before the arrival', [entry({ in: -6 })]],
    ['an entry written 31 seconds after the arrival', [entry({ in: 31 })]],
    ['an entry of another booking', [entry({ booking_id: OTHER_BOOKING, in: 1 })]],
    ['an entry of another driver', [entry({ actor_id: OTHER_DRIVER, in: 1 })]],
    ['an entry of the office', [entry({ actor_type: 'admin', in: 1 })]],
    ['an entry of another status', [entry({ to_status: 'on_location', in: 1 })]],
    ['a no-show entry', [entry({ event: 'no_show_requested', in: 1 })]],
  ])('is not listed with %s: the attempt failed before the change', async (_name, log) => {
    seed([unanswered(), refusedOnTakeover()], log)
    expect(await steps()).toEqual([])
  })

  it('does not take a no-show entry for the arrival, which has the same status', async () => {
    seed(
      [unanswered({ detail: 'on_site' })],
      [entry({ event: 'no_show_requested', to_status: 'on_location', in: 1 })],
    )
    expect(await steps()).toEqual([])
  })

  it.each([
    ['a refusal of a first run', action({ http_status: 409, response: { error: 'step_conflict' } })],
    ['an answer with a replay mark', action({ response: { ok: true, replay: true } })],
  ])('is not listed for %s although an entry matches: the web cabinet made it', async (_name, row) => {
    // A second unanswered step makes the route read the log at all.
    seed([row, unanswered({ detail: 'completed', in: 100 })], [entry({ in: 0 })])
    expect(await steps()).toEqual([])
    expect(logReads()).toHaveLength(1)
  })

  it('keeps the answered steps, says that they may not be all, and logs one line when the log cannot be read', async () => {
    seed([action({ detail: 'on_site', in: 300 }), unanswered()], [entry({ in: 1 })])
    const client = db.client
    h.client = {
      from: (table: string) => (table === 'booking_status_log' ? failing('XX000') : client.from(table)),
    }
    const { res, body } = await get()
    expect(res.status).toBe(200)
    expect(body).toEqual({ steps: [line('on_site', 300)], incomplete: true })
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('XX000')
    expect(logged[0]).not.toContain('secret@example.com')
  })
})

/** A query that ends in a database error, whatever is chained on it. */
function failing(code: string): unknown {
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

describe('when the record cannot be read', () => {
  it('answers 503 and not an empty list, and logs the code', async () => {
    h.client = { from: () => failing('XX000') }
    const { res, body } = await get()
    expect(res.status).toBe(503)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(body).toEqual({ error: 'unavailable' })
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('XX000')
    expect(logged[0]).not.toContain('secret@example.com')
  })

  it.each(['42P01', 'PGRST205'])('answers an empty list when the table is not there yet, and logs the code %s', async (code) => {
    h.client = { from: () => failing(code) }
    const { res, body } = await get()
    expect(res.status).toBe(200)
    expect(body).toEqual({ steps: [] })
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain(code)
    expect(logged[0]).not.toContain('secret@example.com')
  })

  it('answers 503 when the client throws', async () => {
    h.client = {
      from: () => {
        throw new Error('boom with secret@example.com')
      },
    }
    const { res, body } = await get()
    expect(res.status).toBe(503)
    expect(body).toEqual({ error: 'unavailable' })
    expect(logged).toHaveLength(1)
    expect(logged[0]).not.toContain('secret@example.com')
  })
})

describe('with rows written by the real runOnce', () => {
  const key = (seconds: number): ActionKey => ({
    driverId: DRIVER,
    actionId: '11111111-1111-4111-8111-111111111111',
    assignmentId: ASSIGNMENT,
    bookingId: BOOKING,
    kind: 'step',
    detail: 'en_route',
    hash: payloadHash('step', ASSIGNMENT, { step: 'en_route' }),
    receivedAt: new Date(T0 + seconds * 1000),
    // The same tap: the age the phone reports grows with every repeat.
    tapAgeMs: (seconds + 4) * 1000,
  })
  const run = (k: ActionKey, execute: () => Promise<Executed>) => runOnce(db.client as never, k, execute)
  /** The change takes effect, then the server fails. */
  const changeThenThrow = () =>
    run(key(0), async () => {
      db.tables.booking_status_log.push(entry({ in: 1 }))
      throw new Error('boom')
    })
  const oneLine = [line('en_route', 0)]

  it('shows the step of a first run that failed behind the change, never repeated', async () => {
    expect((await changeThenThrow()).status).toBe(503)
    expect(await steps()).toEqual(oneLine)
  })

  it('shows one line with the first tap and arrival after the repeat', async () => {
    await changeThenThrow()
    // What the actions route hands over on a take-over: "already done" without its replay mark.
    const repeat = await run(key(40), async () => ({ status: 200, body: { ok: true }, doneBefore: true }))
    expect(repeat.status).toBe(200)
    expect(await steps()).toEqual(oneLine)
  })

  // Finding 5: "already done" on a repeat does not say who did it.
  it.each([
    ['the office made the step', [entry({ actor_type: 'admin', actor_id: 'admin-1', in: 20 })]],
    ['the web cabinet made it later', [entry({ in: 35 })]],
    ['another driver made it', [entry({ actor_id: OTHER_DRIVER, in: 1 })]],
    ['the log knows nothing of it', []],
  ])('shows nothing when the first run failed before the change and %s', async (_name, log) => {
    await run(key(0), async () => {
      throw new Error('boom')
    })
    db.tables.booking_status_log.push(...log)
    const repeat = await run(key(40), async () => ({ status: 200, body: { ok: true }, doneBefore: true }))
    // The driver's answer stays that of a step made.
    expect(repeat).toEqual({ status: 200, body: { ok: true } })
    expect(await steps()).toEqual([])
  })

  it('shows the later tap that made the step, not the earlier one that only found it done', async () => {
    await run(key(0), async () => {
      throw new Error('boom')
    })
    await run(key(40), async () => ({ status: 200, body: { ok: true }, doneBefore: true }))
    db.tables.driver_app_actions.push(action({ in: 20 }))
    expect(await steps()).toEqual([line('en_route', 20)])
    expect(logReads()).toEqual([])
  })

  it('shows one line with the first tap and arrival after a repeat that came too late', async () => {
    await changeThenThrow()
    const repeat = await run(key(3600), async () => ({ status: 409, body: { error: 'step_conflict' } }))
    expect(repeat.status).toBe(409)
    expect(await steps()).toEqual(oneLine)
  })

  it('shows the repeat that made the change itself with its own times', async () => {
    await run(key(0), async () => {
      throw new Error('boom')
    })
    await run(key(40), async () => ({ status: 200, body: { ok: true } }))
    expect(await steps()).toEqual([{ kind: 'step', step: 'en_route', tappedAt: at(-4), receivedAt: at(40) }])
  })
})

// == The block ========================================================================================================

type Step = { kind: string; step: string | null; tappedAt: string; receivedAt: string }

const step = (name: string | null, tappedAt: string, receivedAt: string, kind = 'step'): Step => ({
  kind,
  step: name,
  tappedAt,
  receivedAt,
})
const ONE = [step('en_route', at(0), at(5))]
const stepsUrl = (id: string) => `/api/admin/bookings/${id}/driver-app-steps`
const reply = (body: unknown, ok = true) => Promise.resolve({ ok, status: ok ? 200 : 500, json: async () => body })

function stubSteps(answer: (url: string, call: number) => Promise<unknown>) {
  let calls = 0
  const fetchMock = vi.fn((url: string) => answer(url, ++calls))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })
const block = (props: Partial<Parameters<typeof DriverAppSteps>[0]> = {}) => (
  <DriverAppSteps bookingId={BOOKING} bookingStatus="completed" pickupDate="2026-11-25" {...props} />
)
const text = () => screen.queryByTestId('driver-app-steps')?.textContent ?? ''

async function shown(list: Step[], props: Partial<Parameters<typeof DriverAppSteps>[0]> = {}) {
  stubSteps(() => reply({ steps: list }))
  const view = render(block(props))
  await settle()
  return view
}
const items = () => screen.getAllByRole('listitem').map((li) => li.textContent)

describe('the block "Steps from the app"', () => {
  it('asks its own route and names each step with the label of the button the driver pressed', async () => {
    const fetchMock = stubSteps(() =>
      reply({
        steps: [
          step('en_route', at(0), at(1)),
          step('on_site', at(10), at(11)),
          step('on_board', at(20), at(21)),
          step('completed', at(30), at(31)),
          step(null, at(40), at(41), 'request_no_show'),
        ],
      }),
    )
    render(block())
    await settle()
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([stepsUrl(BOOKING)])
    expect(screen.getByText('Steps from the app')).toBeDefined()
    expect(items()).toEqual([
      expect.stringMatching(/^On my way/),
      expect.stringMatching(/^I have arrived/),
      expect.stringMatching(/^Passenger on board/),
      expect.stringMatching(/^Complete trip/),
      expect.stringMatching(/^No-show request/),
    ])
    expect(screen.getByText('Waiting and no-show count from the time a step reached the server.')).toBeDefined()
  })

  it.each([
    ['winter', '2026-11-25', '2026-11-25T09:05:07.900Z', '2026-11-25T09:19:08.100Z', '10:05:07', '10:19:08'],
    ['summer', '2026-07-01', '2026-07-01T21:59:58Z', '2026-07-01T21:59:59Z', '23:59:58', '23:59:59'],
    ['midnight', '2026-11-25', '2026-11-24T23:00:00Z', '2026-11-24T23:00:09Z', '00:00:00', '00:00:09'],
  ])('shows both times with seconds in Prague time (%s)', async (_name, pickupDate, tapped, received, a, b) => {
    await shown([step('en_route', tapped, received)], { pickupDate })
    expect(items()).toEqual([`On my wayTapped ${a}Reached the server ${b}`])
  })

  it('adds the date to a time whose Prague day is not the pickup day', async () => {
    // Tapped at 23:59:50 on the 24th, arrived at 00:00:20 on the 25th, the pickup day.
    await shown([step('en_route', '2026-11-24T22:59:50Z', '2026-11-24T23:00:20Z')])
    expect(items()).toEqual(['On my wayTapped 24 Nov 23:59:50Reached the server 00:00:20'])
    cleanup()
    await shown([step('completed', '2026-11-25T23:30:00Z', '2026-11-25T23:30:01Z')])
    expect(items()).toEqual(['Complete tripTapped 26 Nov 00:30:00Reached the server 26 Nov 00:30:01'])
  })

  it('shows a tap 14 minutes before the arrival as two times and no other number, without judging', async () => {
    await shown([step('on_site', at(0), at(14 * 60))])
    const all = text()
    expect(all).toContain('10:00:00')
    expect(all).toContain('10:14:00')
    expect(all.replace('10:00:00', '').replace('10:14:00', '')).not.toMatch(/\d/)
    expect(all).not.toMatch(/late|delay|minute|min\b|offline|differ|warning/i)
    const html = screen.getByTestId('driver-app-steps').innerHTML
    expect(html).not.toMatch(/--status-|--admin-danger|--admin-warn|--admin-accent|<svg|<img|class=/)
  })

  it.each(['assigned', 'en_route', 'on_location', 'on_board', 'completed', 'cancelled', 'no_show'])(
    'shows the steps of a booking that is %s',
    async (bookingStatus) => {
      await shown(ONE, { bookingStatus })
      expect(items()).toHaveLength(1)
    },
  )

  it.each([
    ['an empty list', () => reply({ steps: [] })],
    ['a request still running', () => new Promise<never>(() => {})],
  ])('shows nothing for %s', async (_name, answer) => {
    const fetchMock = stubSteps(answer)
    const view = render(block())
    await settle()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(view.container.innerHTML).toBe('')
  })

  const FAILURES: Array<[string, () => Promise<unknown>]> = [
    ['an answer without a list', () => reply({})],
    ['a refused request', () => reply({ steps: ONE }, false)],
    ['a failed request', () => Promise.reject(new Error('offline'))],
    ['an answer that is not JSON', () => Promise.resolve({ ok: true, json: () => Promise.reject(new Error('bad')) })],
  ]
  const FAILED = 'Could not load the steps from the app.'

  it.each(FAILURES)('says in one short line that the steps could not be loaded: %s', async (_name, answer) => {
    stubSteps(answer)
    render(block())
    await settle()
    expect(text()).toBe(FAILED)
  })

  it.each(FAILURES)('keeps the steps it already shows when the next read fails: %s', async (_name, answer) => {
    stubSteps((_url, call) => (call === 2 ? answer() : reply({ steps: ONE })))
    const view = render(block({ refreshKey: 0 }))
    await settle()
    view.rerender(block({ refreshKey: 1 }))
    await settle()
    expect(items()).toEqual([expect.stringMatching(/^On my way/)])
    expect(text()).toContain(FAILED)
    // and the line goes with the next good read
    view.rerender(block({ refreshKey: 2 }))
    await settle()
    expect(items()).toHaveLength(1)
    expect(text()).not.toContain(FAILED)
  })

  it('an incomplete list is shown with the line, and never takes a step away', async () => {
    const two = ONE.concat(step('completed', at(60), at(61)))
    stubSteps((_url, call) => reply(call === 2 ? { steps: two } : { steps: ONE, incomplete: true }))
    const view = render(block({ refreshKey: 0 }))
    await settle()
    expect(items()).toHaveLength(1)
    expect(text()).toContain(FAILED)
    view.rerender(block({ refreshKey: 1 }))
    await settle()
    expect(items()).toHaveLength(2)
    expect(text()).not.toContain(FAILED)
    view.rerender(block({ refreshKey: 2 }))
    await settle()
    expect(items()).toHaveLength(2)
    expect(text()).toContain(FAILED)
  })

  it('a failed read for another booking shows the line and none of the steps of the first', async () => {
    stubSteps((url) => (url === stepsUrl(BOOKING) ? reply({ steps: ONE }) : reply({}, false)))
    const view = render(block())
    await settle()
    view.rerender(block({ bookingId: OTHER_BOOKING }))
    await settle()
    expect(text()).toBe(FAILED)
  })

  it('reads again when the status of the booking or the refresh signal changes, and not otherwise', async () => {
    const fetchMock = stubSteps((_url, call) => reply({ steps: ONE.concat(call > 1 ? [step('completed', at(60), at(61))] : []) }))
    const view = render(block({ bookingStatus: 'on_board', refreshKey: 0 }))
    await settle()
    view.rerender(block({ bookingStatus: 'on_board', refreshKey: 0 }))
    await settle()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    view.rerender(block({ bookingStatus: 'completed', refreshKey: 0 }))
    await settle()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(items()).toHaveLength(2)
    view.rerender(block({ bookingStatus: 'completed', refreshKey: 1 }))
    await settle()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('ignores an answer for an earlier booking, and never shows the steps of one under another', async () => {
    const waiting: Record<string, (v: unknown) => void> = {}
    stubSteps((url) => new Promise((resolve) => { waiting[url] = resolve }))
    const answerFor = async (id: string, list: Step[]) => {
      waiting[stepsUrl(id)]({ ok: true, json: async () => ({ steps: list }) })
      await settle()
    }
    const view = render(block({ bookingId: BOOKING }))
    await settle()
    view.rerender(block({ bookingId: OTHER_BOOKING }))
    await settle()
    await answerFor(OTHER_BOOKING, [step('on_site', at(0), at(1))])
    await answerFor(BOOKING, ONE)
    expect(items()).toEqual([expect.stringMatching(/^I have arrived/)])
    view.rerender(block({ bookingId: BOOKING }))
    expect(view.container.innerHTML).toBe('')
  })
})

// == Its place in the booking =========================================================================================

describe('the booking panel', () => {
  const booking = (over: Partial<AdminBooking> = {}) =>
    ({
      id: BOOKING,
      booking_reference: 'PRE-STEPS',
      booking_source: 'online',
      pickup_date: '2026-11-25',
      pickup_time: '10:00',
      client_first_name: 'Test',
      client_last_name: 'Client',
      client_email: 'client@example.invalid',
      client_phone: '+420000000000',
      trip_type: 'transfer',
      vehicle_class: 'business',
      amount_czk: 0,
      driver_price_czk: null,
      origin_address: 'Prague Airport',
      destination_address: 'Old Town Square',
      passengers: 1,
      luggage: 0,
      status: 'completed',
      operator_notes: null,
      created_at: '2026-11-01T10:00:00Z',
      leg: null,
      linked_booking: null,
      payment_mode: null,
      payment_state: null,
      ...over,
    }) as unknown as AdminBooking

  const moves = {
    isUpdating: () => false,
    conflictFor: () => null,
    requestStatusChange: vi.fn(),
    requestMove: vi.fn(),
    openNoShow: vi.fn(),
    openCancel: vi.fn(),
    refreshBooking: vi.fn(),
    anyDialogOpen: false,
    paymentBumpFor: () => 0,
    dialogs: null,
  } as unknown as BookingMovesApi

  const panel = (status: AdminBooking['status'], refreshSignal = 0) => (
    <BookingDetailPanel booking={booking({ status })} moves={moves} onPatched={vi.fn()} refreshSignal={refreshSignal} />
  )
  const stubPanel = () =>
    stubSteps((url) => reply(url === stepsUrl(BOOKING) ? { steps: ONE } : {}))

  it.each(['assigned', 'completed', 'cancelled', 'no_show'] as const)(
    'holds the steps of a booking that is %s under the driver section and before the invoice link',
    async (status) => {
      stubPanel()
      render(panel(status))
      await settle()
      const found = screen.getByTestId('driver-app-steps')
      const after = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
      expect(after(screen.getByText('Driver Price (CZK)'), found)).toBe(true)
      expect(after(found, screen.getByTestId('issue-invoice-link'))).toBe(true)
    },
  )

  it('reads the steps again when the panel is told that the list was read again', async () => {
    const fetchMock = stubPanel()
    const view = render(panel('completed', 0))
    await settle()
    const count = () => fetchMock.mock.calls.filter((c) => c[0] === stepsUrl(BOOKING)).length
    expect(count()).toBe(1)
    view.rerender(panel('completed', 1))
    await settle()
    expect(count()).toBe(2)
  })
})
