// @vitest-environment node
/**
 * Phase 99, plan 99-16 (CR-01): the catch-up of partner notices (lib/gnet-partner-notice-catchup.ts). A repeated CANCEL
 * or UPDATE sends what the first request never sent, rebuilt from the event row, the booking, the assignment and the
 * change history. Supabase is an in-memory double that applies the filters it is given; push, the email log and the
 * senders are doubles. The notice module is mocked, except where a test hands the calls to the real one. No network, no
 * database and no real mail.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { emailLogDouble } from './helpers/email-log-double'

const {
  mockFrom, mockNotifyCancel, mockNotifyUpdate, mockPush, mockLogEmail, mockDriverEmail, mockOfficeAlert,
  mockChangeEmail, mockRemovedEmail, mockLoadStops,
} = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockNotifyCancel: vi.fn(),
  mockNotifyUpdate: vi.fn(),
  mockPush: vi.fn(),
  mockLogEmail: vi.fn(),
  mockDriverEmail: vi.fn(),
  mockOfficeAlert: vi.fn(),
  mockChangeEmail: vi.fn(),
  mockRemovedEmail: vi.fn(),
  mockLoadStops: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom }) }))
vi.mock('@/lib/gnet-partner-notify', () => ({
  notifyPartnerCancel: mockNotifyCancel,
  notifyPartnerUpdate: mockNotifyUpdate,
}))
vi.mock('@/lib/driver-cabinet/push', () => ({ sendDriverPush: mockPush }))
vi.mock('@/lib/email-log', () => ({ logEmail: mockLogEmail }))
vi.mock('@/lib/email', () => ({
  sendDriverCancelledEmail: mockDriverEmail,
  sendGnetPartnerChangeAlert: mockOfficeAlert,
  sendDriverPartnerChangeEmail: mockChangeEmail,
  sendDriverTripRemovedEmail: mockRemovedEmail,
}))
vi.mock('@/lib/booking-stops', () => ({ loadStopsByBookingIds: mockLoadStops }))

import {
  notifyPendingPartnerEvents,
  rebuildCancelOutcome,
  rebuildUpdateOutcome,
  CATCHUP_WINDOW_MS,
  CATCHUP_LIMIT,
} from '@/lib/gnet-partner-notice-catchup'
import { parseCancelAnswer, parseUpdateAnswer } from '@/lib/gnet-partner-change'

type Row = Record<string, unknown>

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

const cancelEvent = (over: Row = {}): Row => ({
  id: 'ev-1',
  booking_id: 'b-1',
  kind: 'cancel',
  outcome: 'cancelled',
  reason_code: null,
  fields: [],
  driver_notice: false,
  assignment_id: 'as-1',
  driver_id: 'd-1',
  assignment_removed: false,
  price_check: false,
  pickup_moved_inside_hour: false,
  previous_status: 'assigned',
  created_at: minutesAgo(5),
  notified_at: null,
  ...over,
})

const BOOKING: Row = {
  id: 'b-1',
  booking_reference: 'PRG-C-1',
  status: 'cancelled',
  pickup_date: '2099-05-10',
  pickup_time: '14:30',
  origin_address: 'Prague Airport (PRG)',
  destination_address: 'Dresden, Germany',
}

interface World {
  events?: Row[]
  booking?: Row
  assignments?: Row[]
  history?: Row[]
  drivers?: Row[]
  /** Table name to the failure of every read of it. */
  errors?: Record<string, 'answer' | 'throw'>
}

interface Query {
  table: string
  ops: unknown[][]
}

function serve(world: World = {}) {
  const tables: Record<string, Row[]> = {
    gnet_partner_events: world.events ?? [cancelEvent()],
    bookings: [world.booking ?? BOOKING],
    driver_assignments: world.assignments ?? [{ id: 'as-1', status: 'accepted', trip_token: 'tok-1' }],
    booking_edit_audit_log: world.history ?? [],
    drivers: world.drivers ?? [{ id: 'd-1', email: 'driver@example.com', name: 'Jan' }],
  }
  const queries: Query[] = []
  const emailLog = emailLogDouble()

  const run = (query: Query) => {
    const failure = world.errors?.[query.table]
    if (failure === 'throw') throw new Error('secret row text')
    if (failure === 'answer') return { data: null, error: { code: 'XX100', message: 'secret row text' } }
    let rows = tables[query.table] ?? []
    let patch: Row | null = null
    let sort: { column: string; ascending: boolean } | null = null
    let limit: number | null = null
    for (const [op, a, b] of query.ops) {
      const column = a as string
      if (op === 'eq') rows = rows.filter((r) => r[column] === b)
      if (op === 'is') rows = rows.filter((r) => (r[column] ?? null) === b)
      if (op === 'gte') rows = rows.filter((r) => String(r[column]) >= String(b))
      if (op === 'in') rows = rows.filter((r) => (b as unknown[]).includes(r[column]))
      if (op === 'order') sort = { column, ascending: (b as { ascending?: boolean } | undefined)?.ascending !== false }
      if (op === 'limit') limit = a as number
      if (op === 'update') patch = a as Row
    }
    if (patch) {
      for (const row of rows) Object.assign(row, patch)
      return { data: null, error: null }
    }
    if (sort) {
      const { column, ascending } = sort
      rows = [...rows].sort((x, y) => String(x[column]).localeCompare(String(y[column])) * (ascending ? 1 : -1))
    }
    return { data: (limit === null ? rows : rows.slice(0, limit)).map((r) => ({ ...r })), error: null }
  }

  mockFrom.mockImplementation((table: string) => {
    if (table === 'email_log') return emailLog.table()
    const query: Query = { table, ops: [] }
    queries.push(query)
    const builder: Record<string, unknown> = {}
    for (const op of ['select', 'eq', 'is', 'gte', 'in', 'order', 'limit', 'update']) {
      builder[op] = (...args: unknown[]) => {
        query.ops.push([op, ...args])
        return builder
      }
    }
    builder.maybeSingle = async () => {
      const answer = run(query)
      return { ...answer, data: (answer.data as Row[] | null)?.[0] ?? null }
    }
    builder.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      new Promise((done) => done(run(query))).then(resolve, reject)
    return builder
  })
  return { queries, tables, emailLog }
}

/** The ids of the events handed to the notice module, in call order. */
const sentIds = () => [
  ...mockNotifyCancel.mock.calls.map((c) => c[0].outcome.eventId),
  ...mockNotifyUpdate.mock.calls.map((c) => c[0].outcome.eventId),
]

/** Hands the mocked notice functions to the real module; its senders stay doubles. */
async function handToRealNotices() {
  const actual = await vi.importActual<typeof import('@/lib/gnet-partner-notify')>('@/lib/gnet-partner-notify')
  mockNotifyCancel.mockImplementation(actual.notifyPartnerCancel)
  mockNotifyUpdate.mockImplementation(actual.notifyPartnerUpdate)
  return actual
}

const savedManager = process.env.MANAGER_EMAIL
const savedSite = process.env.NEXT_PUBLIC_SITE_URL
let errSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  for (const mock of [mockFrom, mockNotifyCancel, mockNotifyUpdate, mockPush, mockLogEmail, mockDriverEmail, mockOfficeAlert, mockChangeEmail, mockRemovedEmail, mockLoadStops]) {
    mock.mockReset()
  }
  mockPush.mockResolvedValue({ sent: 1, pruned: 0 })
  mockLogEmail.mockResolvedValue(true)
  mockDriverEmail.mockResolvedValue(true)
  mockOfficeAlert.mockResolvedValue(true)
  mockChangeEmail.mockResolvedValue(true)
  mockRemovedEmail.mockResolvedValue(true)
  mockLoadStops.mockResolvedValue(new Map())
  process.env.MANAGER_EMAIL = 'office@example.com'
  delete process.env.NEXT_PUBLIC_SITE_URL
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  serve()
})

afterEach(() => {
  errSpy.mockRestore()
  if (savedManager === undefined) delete process.env.MANAGER_EMAIL
  else process.env.MANAGER_EMAIL = savedManager
  if (savedSite === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
  else process.env.NEXT_PUBLIC_SITE_URL = savedSite
})

describe('notifyPendingPartnerEvents: which events (99-16, CR-01)', () => {
  it('reads the unsent events of the booking younger than 1 hour, oldest first, at most 5', async () => {
    expect(CATCHUP_WINDOW_MS).toBe(60 * 60 * 1000)
    expect(CATCHUP_LIMIT).toBe(5)
    const { queries } = serve({ events: [] })
    const before = Date.now()
    await notifyPendingPartnerEvents('b-1')
    expect(queries.map((q) => q.table)).toEqual(['gnet_partner_events'])
    const [select, ...filters] = queries[0].ops
    expect(select[0]).toBe('select')
    expect(select[1]).not.toContain('*')
    const since = filters.find((f) => f[0] === 'gte')?.[2] as string
    expect(Date.parse(since)).toBeGreaterThanOrEqual(before - CATCHUP_WINDOW_MS)
    expect(Date.parse(since)).toBeLessThanOrEqual(Date.now() - CATCHUP_WINDOW_MS)
    expect(filters).toEqual([
      ['eq', 'booking_id', 'b-1'],
      ['is', 'notified_at', null],
      ['gte', 'created_at', since],
      ['order', 'created_at', { ascending: true }],
      ['limit', 5],
    ])
    expect(sentIds()).toEqual([])
  })

  it('an older, an already stamped and a foreign event are never sent', async () => {
    serve({
      events: [
        cancelEvent({ id: 'ev-old', created_at: minutesAgo(61) }),
        cancelEvent({ id: 'ev-sent', notified_at: minutesAgo(1) }),
        cancelEvent({ id: 'ev-other', booking_id: 'b-2' }),
      ],
    })
    await notifyPendingPartnerEvents('b-1')
    expect(sentIds()).toEqual([])
  })

  it('oldest first, at most 5 in one call', async () => {
    serve({ events: [1, 7, 3, 2, 6, 5, 4].map((n) => cancelEvent({ id: `ev-${n}`, created_at: minutesAgo(30 - n) })) })
    await notifyPendingPartnerEvents('b-1')
    expect(sentIds()).toEqual(['ev-1', 'ev-2', 'ev-3', 'ev-4', 'ev-5'])
  })
})

describe('notifyPendingPartnerEvents: a cancel rebuilt from the stored rows (D-11, D-17)', () => {
  it('a cancelled trip, with the assignment status as it is now', async () => {
    const { queries } = serve()
    await notifyPendingPartnerEvents('b-1')
    expect(mockNotifyCancel.mock.calls).toEqual([
      [
        {
          bookingId: 'b-1',
          outcome: {
            status: 'cancelled',
            reference: 'PRG-C-1',
            previousStatus: 'assigned',
            eventId: 'ev-1',
            pickupDate: '2099-05-10',
            pickupTime: '14:30',
            assignment: { assignmentId: 'as-1', driverId: 'd-1', assignmentStatus: 'accepted' },
          },
        },
      ],
    ])
    expect(queries.find((q) => q.table === 'driver_assignments')?.ops).toEqual([['select', 'status'], ['eq', 'id', 'as-1']])
    expect(mockNotifyUpdate).not.toHaveBeenCalled()
  })

  it('without an assignment on the event no assignment is read', async () => {
    const { queries } = serve({ events: [cancelEvent({ assignment_id: null, driver_id: null })] })
    await notifyPendingPartnerEvents('b-1')
    expect(mockNotifyCancel.mock.calls[0][0].outcome.assignment).toBeNull()
    expect(queries.map((q) => q.table)).not.toContain('driver_assignments')
  })

  it('a refused cancel, told to the office with the status the trip had (D-05)', async () => {
    serve({
      events: [cancelEvent({ id: 'ev-2', outcome: 'refused', reason_code: 'too_close', previous_status: 'confirmed' })],
      booking: { ...BOOKING, status: 'confirmed' },
    })
    await notifyPendingPartnerEvents('b-1')
    expect(mockNotifyCancel.mock.calls[0][0].outcome).toEqual({
      status: 'refused',
      reason: 'too_close',
      reference: 'PRG-C-1',
      bookingStatus: 'confirmed',
      eventId: 'ev-2',
      pickupDate: '2099-05-10',
      pickupTime: '14:30',
    })
  })

  it('a row that does not say enough rebuilds nothing', () => {
    const booking = { booking_reference: 'PRG-C-1', status: 'cancelled', pickup_date: null, pickup_time: null }
    const event = cancelEvent() as never
    expect(rebuildCancelOutcome(event, booking, 'accepted')).toMatchObject({ pickupDate: '', pickupTime: '' })
    expect(rebuildCancelOutcome(cancelEvent({ previous_status: null }) as never, booking, null)).toBeNull()
    expect(rebuildCancelOutcome(cancelEvent({ outcome: 'refused', reason_code: null }) as never, booking, null)).toBeNull()
    expect(rebuildCancelOutcome(cancelEvent({ outcome: 'applied' }) as never, booking, null)).toBeNull()
  })
})

describe('notifyPendingPartnerEvents: a failed read sends nothing and never throws', () => {
  it.each([
    ['gnet_partner_events', 'answer'],
    ['gnet_partner_events', 'throw'],
    ['bookings', 'answer'],
    ['bookings', 'throw'],
    ['driver_assignments', 'answer'],
    ['driver_assignments', 'throw'],
  ] as const)('%s (%s): the event stays unsent; only ids and codes are logged', async (table, how) => {
    const { tables } = serve({ errors: { [table]: how } })
    await expect(notifyPendingPartnerEvents('b-1')).resolves.toBeUndefined()
    expect(sentIds()).toEqual([])
    expect(tables.gnet_partner_events[0].notified_at).toBeNull()
    expect(errSpy).toHaveBeenCalled()
    const logged = JSON.stringify(errSpy.mock.calls)
    expect(logged).toContain('booking=b-1')
    expect(logged).not.toContain('secret')
  })

  it('one event that cannot be read does not stop the next', async () => {
    serve({
      events: [cancelEvent({ id: 'ev-a', created_at: minutesAgo(10) }), cancelEvent({ id: 'ev-b', assignment_id: null })],
      errors: { driver_assignments: 'answer' },
    })
    await notifyPendingPartnerEvents('b-1')
    expect(sentIds()).toEqual(['ev-b'])
  })
})

describe('the lost CANCEL, end to end with the real notices (CR-01, D-11, D-14, D-17)', () => {
  it('the retry tells the accepted driver and the office, stamps the event, and a further retry sends nothing', async () => {
    await handToRealNotices()
    const { tables } = serve()
    await notifyPendingPartnerEvents('b-1')
    expect(mockPush.mock.calls.map((c) => c[2].tag)).toEqual(['partner-cancel-b-1'])
    expect(mockDriverEmail).toHaveBeenCalledWith(
      expect.objectContaining({ bookingReference: 'PRG-C-1', cancelledBy: 'partner' }),
    )
    expect(mockOfficeAlert).toHaveBeenCalledWith(expect.objectContaining({ kind: 'cancelled', driverName: 'Jan' }))
    expect(tables.gnet_partner_events[0].notified_at).toEqual(expect.any(String))

    await notifyPendingPartnerEvents('b-1')
    expect(mockPush).toHaveBeenCalledTimes(1)
    expect(mockDriverEmail).toHaveBeenCalledTimes(1)
    expect(mockOfficeAlert).toHaveBeenCalledTimes(1)
  })

  it('an office mail that failed on one retry goes out on the next one, inside 10 minutes, and only then is stamped', async () => {
    await handToRealNotices()
    const actualLog = await vi.importActual<typeof import('@/lib/email-log')>('@/lib/email-log')
    mockLogEmail.mockImplementation(actualLog.logEmail)
    const { tables } = serve()
    mockOfficeAlert.mockResolvedValueOnce(false)
    await notifyPendingPartnerEvents('b-1')
    expect(tables.gnet_partner_events[0].notified_at).toBeNull()
    await notifyPendingPartnerEvents('b-1')
    expect(mockOfficeAlert).toHaveBeenCalledTimes(2)
    expect(mockDriverEmail).toHaveBeenCalledTimes(1)
    expect(tables.gnet_partner_events[0].notified_at).toEqual(expect.any(String))
  })
})

// ── Task 2: a partner UPDATE ──────────────────────────────────────────────────────────────────────────────────────

const updateEvent = (over: Row = {}): Row =>
  cancelEvent({
    id: 'ev-u-1',
    kind: 'update',
    outcome: 'applied',
    fields: ['pickup_time', 'luggage'],
    driver_notice: true,
    ...over,
  })

const refusedEvent = (over: Row = {}): Row =>
  updateEvent({
    id: 'ev-u-2',
    outcome: 'refused',
    reason_code: 'in_progress',
    driver_notice: false,
    previous_status: 'en_route',
    ...over,
  })

/** The history rows of one event: all written by one call, so they carry the event's own instant. */
const historyFor = (event: Row, rows: Array<[string, string | null, string | null]>): Row[] =>
  rows.map(([field, before, after]) => ({
    booking_id: event.booking_id,
    source: 'gnet_partner',
    changed_at: event.created_at,
    field,
    old_value: before,
    new_value: after,
  }))

const UPDATED_BOOKING: Row = { ...BOOKING, status: 'assigned', pickup_time: '15:00' }

const lastOutcome = () => mockNotifyUpdate.mock.calls.at(-1)?.[0].outcome

describe('notifyPendingPartnerEvents: an applied update rebuilt from the stored rows (D-11, D-12, D-16)', () => {
  it('names from the event row, values from the history of that event, the assignment as it is now', async () => {
    const event = updateEvent({ price_check: true, pickup_moved_inside_hour: true })
    const { queries } = serve({
      events: [event],
      booking: UPDATED_BOOKING,
      history: [
        // The history order is not the order of the answer: the event's field list is.
        ...historyFor(event, [['luggage', '1', '3'], ['pickup_time', '14:30', '15:00']]),
        // Another event of the same booking, another instant: never mixed in.
        ...historyFor({ ...event, created_at: minutesAgo(9) }, [['pickup_time', '09:00', '14:30']]),
      ],
    })
    await notifyPendingPartnerEvents('b-1')
    expect(mockNotifyUpdate.mock.calls).toEqual([
      [
        {
          bookingId: 'b-1',
          outcome: {
            status: 'updated',
            reference: 'PRG-C-1',
            bookingStatus: 'assigned',
            eventId: 'ev-u-1',
            changes: [
              { field: 'pickup_time', old: '14:30', new: '15:00', driverVisible: true },
              { field: 'luggage', old: '1', new: '3', driverVisible: false },
            ],
            assignment: { assignmentId: 'as-1', driverId: 'd-1', assignmentStatus: 'accepted' },
            driverNotice: true,
            release: null,
            priceJob: null,
            priceKey: null,
            priceCheck: true,
            pickupMovedInsideHour: true,
          },
        },
      ],
    ])
    expect(queries.find((q) => q.table === 'booking_edit_audit_log')?.ops).toEqual([
      ['select', 'field, old_value, new_value'],
      ['eq', 'booking_id', 'b-1'],
      ['eq', 'source', 'gnet_partner'],
      ['eq', 'changed_at', event.created_at],
    ])
    expect(mockNotifyCancel).not.toHaveBeenCalled()
  })

  it('a scrubbed or missing value shows as empty and never drops a field', async () => {
    const event = updateEvent({ fields: ['pickup_time', 'destination_address'] })
    serve({ events: [event], history: historyFor(event, [['pickup_time', null, null]]) })
    await notifyPendingPartnerEvents('b-1')
    expect(lastOutcome().changes).toEqual([
      { field: 'pickup_time', old: null, new: null, driverVisible: true },
      { field: 'destination_address', old: null, new: null, driverVisible: true },
    ])
  })

  it('a removed driver: no assignment, and a release with the pickup he knew (D-09)', async () => {
    const event = updateEvent({
      fields: ['pickup_time', 'vehicle_class'],
      assignment_removed: true,
      driver_notice: false,
    })
    const { queries } = serve({
      events: [event],
      booking: { ...UPDATED_BOOKING, status: 'confirmed' },
      history: historyFor(event, [
        ['pickup_time', '14:30', '15:00'],
        ['vehicle_class', 'business', 'first_class'],
        ['fleet_release', 'assigned', 'Driver and vehicle removed: vehicle class changed by the partner'],
      ]),
    })
    await notifyPendingPartnerEvents('b-1')
    const outcome = lastOutcome()
    expect(outcome.assignment).toBeNull()
    expect(outcome.bookingStatus).toBe('confirmed')
    expect(outcome.release).toEqual({
      bookingId: 'b-1',
      reference: 'PRG-C-1',
      assignmentId: 'as-1',
      driverId: 'd-1',
      previousStatus: 'assigned',
      // The time changed, so the old one; the date did not, so the booking's.
      pickupDate: '2099-05-10',
      pickupTime: '14:30',
    })
    expect(outcome.changes.map((c: { field: string }) => c.field)).toEqual(['pickup_time', 'vehicle_class'])
    expect(queries.map((q) => q.table)).not.toContain('driver_assignments')
  })

  it('a changed pickup date is the old one too, and an emptied old value stays empty', () => {
    const booking = { booking_reference: 'PRG-C-1', status: 'confirmed', pickup_date: '2099-06-01', pickup_time: '15:00' }
    const event = updateEvent({ fields: ['pickup_date', 'pickup_time'], assignment_removed: true }) as never
    const outcome = rebuildUpdateOutcome('b-1', event, booking, null, [
      { field: 'pickup_date', old_value: '2099-05-10', new_value: '2099-06-01' },
      { field: 'pickup_time', old_value: null, new_value: '15:00' },
    ])
    expect(outcome).toMatchObject({ release: { pickupDate: '2099-05-10', pickupTime: '' } })
  })

  it('without an assignment on the event there is none', async () => {
    serve({ events: [updateEvent({ assignment_id: null, driver_id: null })] })
    await notifyPendingPartnerEvents('b-1')
    expect(lastOutcome().assignment).toBeNull()
    expect(lastOutcome().release).toBeNull()
  })

  it('a refused update: what was asked for, from the partner_request rows, with the status the trip had (D-07)', async () => {
    const event = refusedEvent({ fields: ['pickup_time'] })
    serve({
      events: [event],
      booking: { ...BOOKING, status: 'en_route' },
      history: historyFor(event, [
        ['partner_request:pickup_time', '14:30', '15:00'],
        ['pickup_time', 'not', 'this'],
        ['partner_cancel_refused', 'en_route', 'refused: driver on the way or trip in progress'],
        ['partner_cancel', 'assigned', 'cancelled'],
      ]),
    })
    await notifyPendingPartnerEvents('b-1')
    expect(lastOutcome()).toEqual({
      status: 'refused',
      reason: 'in_progress',
      reference: 'PRG-C-1',
      bookingStatus: 'en_route',
      eventId: 'ev-u-2',
      changes: [{ field: 'pickup_time', old: '14:30', new: '15:00', driverVisible: true }],
    })
  })

  it('a row that does not say enough rebuilds nothing', () => {
    const booking = { booking_reference: 'PRG-C-1', status: 'assigned', pickup_date: '2099-05-10', pickup_time: '15:00' }
    const build = (over: Row) => rebuildUpdateOutcome('b-1', updateEvent(over) as never, booking, null, [])
    expect(build({ fields: [] })).toBeNull()
    expect(build({ fields: null })).toBeNull()
    expect(build({ outcome: 'cancelled' })).toBeNull()
    expect(build({ outcome: 'refused', reason_code: null })).toBeNull()
    expect(build({ outcome: 'refused', reason_code: 'too_close', previous_status: null })).toBeNull()
    expect(build({ assignment_removed: true, previous_status: null })).toBeNull()
  })

  it.each([
    ['booking_edit_audit_log', 'answer'],
    ['booking_edit_audit_log', 'throw'],
    ['driver_assignments', 'answer'],
    ['bookings', 'answer'],
  ] as const)('%s cannot be read (%s): nothing is sent and the event waits for the next repeat', async (table, how) => {
    const { tables } = serve({ events: [updateEvent()], errors: { [table]: how } })
    await expect(notifyPendingPartnerEvents('b-1')).resolves.toBeUndefined()
    expect(sentIds()).toEqual([])
    expect(tables.gnet_partner_events[0].notified_at).toBeNull()
    expect(JSON.stringify(errSpy.mock.calls)).not.toContain('secret')
  })

  it('a history that cannot be read does not stop a later cancel of the same booking', async () => {
    serve({
      events: [updateEvent({ created_at: minutesAgo(10) }), cancelEvent()],
      errors: { booking_edit_audit_log: 'answer' },
    })
    await notifyPendingPartnerEvents('b-1')
    expect(sentIds()).toEqual(['ev-1'])
  })
})

// ── The same content as a first answer ────────────────────────────────────────────────────────────────────────────

describe('a rebuilt outcome sends what the first answer would have sent (real notices, T-99-56)', () => {
  const sentOut = () => ({
    push: mockPush.mock.calls.map((c) => [c[1], c[2]]),
    emailLog: mockLogEmail.mock.calls.map((c) => c[0]),
    driverCancelled: mockDriverEmail.mock.calls.map((c) => c[0]),
    driverChanged: mockChangeEmail.mock.calls.map((c) => c[0]),
    driverRemoved: mockRemovedEmail.mock.calls.map((c) => c[0]),
    office: mockOfficeAlert.mock.calls.map((c) => c[0]),
  })

  const clearSent = () => {
    for (const mock of [mockPush, mockLogEmail, mockDriverEmail, mockChangeEmail, mockRemovedEmail, mockOfficeAlert]) {
      mock.mockClear()
    }
  }

  /** The fixture answer through the real notices, then the rows that answer wrote through the catch-up. */
  async function bothPaths(answer: Record<string, unknown>, world: World) {
    const actual = await handToRealNotices()
    serve(world)
    if (world.events?.[0].kind === 'cancel') {
      const outcome = parseCancelAnswer(answer)
      if (!outcome) throw new Error('the fixture is not a cancel answer')
      await actual.notifyPartnerCancel({ bookingId: 'b-1', outcome })
    } else {
      const outcome = parseUpdateAnswer(answer)
      if (!outcome) throw new Error('the fixture is not an update answer')
      await actual.notifyPartnerUpdate({ bookingId: 'b-1', outcome })
    }
    const first = sentOut()
    clearSent()
    const { tables } = serve({ ...world, events: world.events?.map((e) => ({ ...e, notified_at: null })) })
    await notifyPendingPartnerEvents('b-1')
    expect(tables.gnet_partner_events[0].notified_at).toEqual(expect.any(String))
    return { first, second: sentOut() }
  }

  const PRICE_KEY = 'gnet.price:11111111-2222-3333-4444-555555555555:c1700000000'
  const CONTACTS = ['1. old@example.com +420111222333', '1. new@example.com +420999888777'] as const
  const wire = (field: string, before: string | null, after: string | null, visible: boolean) => ({
    field,
    old: before,
    new: after,
    driver_visible: visible,
  })
  const assignment = { assignment_id: 'as-1', driver_id: 'd-1', assignment_status: 'accepted' }

  it('a cancelled trip', async () => {
    const { first, second } = await bothPaths(
      {
        status: 'cancelled',
        booking_reference: 'PRG-C-1',
        previous_status: 'assigned',
        event_id: 'ev-1',
        pickup_date: '2099-05-10',
        pickup_time: '14:30',
        assignment,
      },
      { events: [cancelEvent()] },
    )
    expect(second).toEqual(first)
    expect(second.push).toHaveLength(1)
    expect(second.driverCancelled).toHaveLength(1)
    expect(second.office).toHaveLength(1)
  })

  it('a refused cancel', async () => {
    const { first, second } = await bothPaths(
      {
        status: 'refused',
        reason: 'too_close',
        booking_reference: 'PRG-C-1',
        booking_status: 'confirmed',
        event_id: 'ev-2',
        pickup_date: '2099-05-10',
        pickup_time: '14:30',
      },
      {
        events: [cancelEvent({ id: 'ev-2', outcome: 'refused', reason_code: 'too_close', previous_status: 'confirmed' })],
        booking: { ...BOOKING, status: 'confirmed' },
      },
    )
    expect(second).toEqual(first)
    expect(second.office).toHaveLength(1)
    expect(second.push).toEqual([])
  })

  it('an applied update: the same push tag, log keys and masked office lines', async () => {
    const changes: Array<[string, string | null, string | null, boolean]> = [
      ['pickup_time', '14:30', '15:00', true],
      ['luggage', '1', '3', false],
      ['passenger_contacts', CONTACTS[0], CONTACTS[1], false],
      ['note:trip', null, 'call +420 999 888 777 or new@example.com', false],
    ]
    const event = updateEvent({ fields: changes.map((c) => c[0]), price_check: true })
    const { first, second } = await bothPaths(
      {
        status: 'updated',
        booking_reference: 'PRG-C-1',
        booking_status: 'assigned',
        event_id: 'ev-u-1',
        changes: changes.map((c) => wire(...c)),
        assignment,
        driver_notice: true,
        release: null,
        price_job: 'reference',
        price_key: PRICE_KEY,
        price_check: true,
        pickup_moved_inside_hour: false,
      },
      {
        events: [event],
        booking: UPDATED_BOOKING,
        history: historyFor(event, changes.map((c) => [c[0], c[1], c[2]])),
      },
    )
    expect(second).toEqual(first)
    expect(second.push[0][1]).toMatchObject({ tag: 'partner-change-ev-u-1' })
    expect(second.emailLog.map((l) => l.emailType)).toEqual(['driver_partner_change:ev-u-1', 'partner_changed:ev-u-1'])
    expect(second.driverChanged).toHaveLength(1)
    const sent = JSON.stringify(second)
    for (const secret of ['old@example.com', 'new@example.com', '420111', '999888777', '999 888']) expect(sent).not.toContain(secret)
  })

  it('an applied update that removed the driver (D-09)', async () => {
    const changes: Array<[string, string | null, string | null, boolean]> = [
      ['pickup_time', '14:30', '15:00', true],
      ['vehicle_class', 'business', 'first_class', false],
    ]
    const event = updateEvent({ fields: changes.map((c) => c[0]), assignment_removed: true, driver_notice: false })
    const { first, second } = await bothPaths(
      {
        status: 'updated',
        booking_reference: 'PRG-C-1',
        booking_status: 'confirmed',
        event_id: 'ev-u-1',
        changes: changes.map((c) => wire(...c)),
        assignment: null,
        driver_notice: false,
        release: {
          booking_id: 'b-1',
          booking_reference: 'PRG-C-1',
          assignment_id: 'as-1',
          driver_id: 'd-1',
          previous_status: 'assigned',
          pickup_date: '2099-05-10',
          pickup_time: '14:30',
        },
        price_job: null,
        price_key: null,
        price_check: false,
        pickup_moved_inside_hour: false,
      },
      {
        events: [event],
        booking: { ...UPDATED_BOOKING, status: 'confirmed' },
        history: historyFor(event, [
          ...changes.map((c): [string, string | null, string | null] => [c[0], c[1], c[2]]),
          ['fleet_release', 'assigned', 'Driver and vehicle removed: vehicle class changed by the partner'],
        ]),
      },
    )
    expect(second).toEqual(first)
    expect(second.emailLog.map((l) => l.emailType)).toEqual(['fleet_release:as-1', 'partner_changed:ev-u-1'])
    expect(second.driverRemoved).toEqual([expect.objectContaining({ pickupTime: '14:30', reason: 'partner_class_change' })])
    expect(second.push[0][1]).toMatchObject({ tag: 'trip-removed-b-1' })
    expect(second.office[0]).toMatchObject({ assignmentRemoved: true, driverName: 'Jan' })
  })

  it('a refused update', async () => {
    const changes: Array<[string, string | null, string | null, boolean]> = [
      ['pickup_time', '14:30', '15:00', true],
      ['passenger_contacts', CONTACTS[0], CONTACTS[1], false],
    ]
    const event = refusedEvent({ fields: changes.map((c) => c[0]) })
    const { first, second } = await bothPaths(
      {
        status: 'refused',
        reason: 'in_progress',
        booking_reference: 'PRG-C-1',
        booking_status: 'en_route',
        event_id: 'ev-u-2',
        changes: changes.map((c) => wire(...c)),
      },
      {
        events: [event],
        booking: { ...BOOKING, status: 'en_route' },
        history: historyFor(event, changes.map((c) => [`partner_request:${c[0]}`, c[1], c[2]])),
      },
    )
    expect(second).toEqual(first)
    expect(second.emailLog.map((l) => l.emailType)).toEqual(['partner_update_refused:ev-u-2'])
    expect(second.push).toEqual([])
    const sent = JSON.stringify(second)
    for (const secret of ['old@example.com', 'new@example.com', '420111', '999888777']) expect(sent).not.toContain(secret)
  })
})

// ── Plan 100-15: the catch-up applies the test-driver rule too, and a skipped notice is not sent again (D-09) ───────

describe('Phase 100 (D-09): the catch-up of a test reservation', () => {
  const testBooking = { ...BOOKING, is_test: true }
  const driver = (isTest: boolean) => [{ id: 'd-1', email: 'driver@example.com', name: 'Jan', is_test: isTest }]

  let logSpy: ReturnType<typeof vi.spyOn>
  beforeEach(async () => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    await handToRealNotices()
  })
  afterEach(() => {
    logSpy.mockRestore()
  })

  it('a real driver gets nothing; the event is stamped, so a second repeat of the request sends nothing', async () => {
    const { tables } = serve({ booking: testBooking, drivers: driver(false) })
    await notifyPendingPartnerEvents('b-1')
    expect(mockPush).not.toHaveBeenCalled()
    expect(mockDriverEmail).not.toHaveBeenCalled()
    expect(mockOfficeAlert).toHaveBeenCalledTimes(1)
    expect(tables.gnet_partner_events[0].notified_at).toEqual(expect.any(String))

    await notifyPendingPartnerEvents('b-1')
    expect(mockNotifyCancel).toHaveBeenCalledTimes(1)
    expect(mockOfficeAlert).toHaveBeenCalledTimes(1)
    expect(mockPush).not.toHaveBeenCalled()
  })

  it('the test driver gets the re-sent push and e-mail (D-08)', async () => {
    const { tables } = serve({ booking: testBooking, drivers: driver(true) })
    await notifyPendingPartnerEvents('b-1')
    expect(mockPush).toHaveBeenCalledTimes(1)
    expect(mockDriverEmail).toHaveBeenCalledTimes(1)
    expect(tables.gnet_partner_events[0].notified_at).toEqual(expect.any(String))
  })
})
