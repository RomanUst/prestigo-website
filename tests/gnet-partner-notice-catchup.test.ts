// @vitest-environment node
/**
 * Phase 99, plan 99-16 (CR-01): the catch-up of partner notices (lib/gnet-partner-notice-catchup.ts). A repeated CANCEL
 * or UPDATE sends what the first request never sent, rebuilt from the event row, the booking, the assignment and the
 * change history. Supabase is an in-memory double that applies the filters it is given; push, the email log and the
 * senders are doubles. The notice module is mocked, except where a test hands the calls to the real one. No network, no
 * database and no real mail.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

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
  CATCHUP_WINDOW_MS,
  CATCHUP_LIMIT,
} from '@/lib/gnet-partner-notice-catchup'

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
  return { queries, tables }
}

/** The ids of the events handed to the notice module, in call order. */
const sentIds = () => [
  ...mockNotifyCancel.mock.calls.map((c) => c[0].outcome.eventId),
  ...mockNotifyUpdate.mock.calls.map((c) => c[0].outcome.eventId),
]

/** Hands the mocked notice functions to the real module; its senders stay doubles. */
async function useRealNotices() {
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
    await useRealNotices()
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
})
