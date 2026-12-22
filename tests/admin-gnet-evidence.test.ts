// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { CANCEL_REFUSED_TEXT, UPDATE_REFUSED_TEXT } from '@/lib/gnet-partner-change'

const { mockGetAdminUser, mockFrom, mockRpc } = vi.hoisted(() => ({
  mockGetAdminUser: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ getAdminUser: mockGetAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom, rpc: mockRpc }) }))

import { GET } from '@/app/api/admin/bookings/[id]/gnet-evidence/route'
import * as reader from '@/lib/gnet-exchange-read'

const ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ID = '99999999-9999-4999-8999-999999999999'
/** Partner text with every character a PostgREST filter expression would read as syntax. */
const TX = 'T,1.booking_id.eq.x),or(id.neq."0"'
const xid = (n: number) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`

type Row = Record<string, unknown>
type Call = { method: string; args: unknown[] }
type Query = { table: string; calls: Call[] }

let tables: Record<string, Row[]>
let queries: Query[]
let fails: (query: Query) => boolean

const columnsOf = (query: Query) =>
  String(query.calls.find((c) => c.method === 'select')?.args[0] ?? '')
    .split(',')
    .map((c) => c.trim())

const has = (query: Query, method: string, column?: string) =>
  query.calls.some((c) => c.method === method && (column === undefined || c.args[0] === column))

/** Filters by eq / is / in and returns the selected columns only. Rows are sorted only when a limit is asked for, so
 *  an unlimited read comes back in the stored (scrambled) order. */
function respond(query: Query) {
  if (fails(query)) return { data: null, error: { code: 'XX001', message: `database text about ${TX}` } }
  let rows = [...(tables[query.table] ?? [])]
  for (const { method, args } of query.calls) {
    const column = args[0] as string
    if (method === 'eq' || method === 'is') rows = rows.filter((r) => (r[column] ?? null) === args[1])
    if (method === 'in') rows = rows.filter((r) => (args[1] as unknown[]).includes(r[column]))
  }
  const limit = query.calls.find((c) => c.method === 'limit')?.args[0] as number | undefined
  if (limit !== undefined) {
    const orders = query.calls.filter((c) => c.method === 'order')
    rows.sort((a, b) => {
      for (const { args } of orders) {
        const column = args[0] as string
        const x = String(a[column])
        const y = String(b[column])
        if (x !== y) {
          const ascending = (args[1] as { ascending?: boolean } | undefined)?.ascending !== false
          return (x < y ? -1 : 1) * (ascending ? 1 : -1)
        }
      }
      return 0
    })
    rows = rows.slice(0, limit)
  }
  const columns = columnsOf(query)
  const data = rows.map((r) => Object.fromEntries(columns.map((c) => [c, r[c] ?? null])))
  if (has(query, 'maybeSingle')) return { data: data[0] ?? null, error: null }
  return { data, error: null }
}

function makeQuery(table: string) {
  const query: Query = { table, calls: [] }
  queries.push(query)
  const builder: Record<string, unknown> = {
    then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(respond(query)).then(resolve, reject),
  }
  for (const method of ['select', 'eq', 'is', 'in', 'order', 'limit', 'or', 'filter', 'maybeSingle']) {
    builder[method] = (...args: unknown[]) => {
      query.calls.push({ method, args })
      return builder
    }
  }
  return builder
}

function exchange(n: number, over: Row): Row {
  return {
    id: xid(n),
    booking_id: ID,
    transaction_id: TX,
    direction: 'in',
    kind: 'new',
    http_status: 200,
    success: true,
    message: 'Booking created',
    request_body: { passenger: 'Jan Novak' },
    response_body: { success: true },
    created_at: `2026-12-22T10:0${n}:00.000000+00:00`,
    ...over,
  }
}

const event = (n: number, over: Row): Row => ({
  id: xid(100 + n),
  booking_id: ID,
  kind: 'update',
  outcome: 'applied',
  reason_code: null,
  fields: ['pickup_time'],
  created_at: `2026-12-22T11:0${n}:00.000000+00:00`,
  reviewed_at: null,
  ...over,
})

function get(id: string = ID) {
  return GET(new Request(`https://rideprestigo.com/api/admin/bookings/${id}/gnet-evidence`), {
    params: Promise.resolve({ id }),
  })
}

let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.clearAllMocks()
  queries = []
  fails = () => false
  mockFrom.mockImplementation(makeQuery)
  mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  tables = {
    bookings: [{ id: ID, booking_source: 'gnet' }],
    gnet_bookings: [{ booking_id: ID, transaction_id: TX }],
    // Stored out of order on purpose.
    gnet_exchange_log: [
      exchange(3, { direction: 'out', kind: 'status_push', message: 'CONFIRMED OK', transaction_id: null }),
      exchange(1, { booking_id: null, kind: 'quote', message: 'Quote' }),
      exchange(2, {}),
      exchange(4, { kind: 'cancel', success: false, message: null, request_body: null, response_body: null }),
      exchange(9, { booking_id: OTHER_ID, transaction_id: 'other', created_at: '2026-11-30T23:30:00.000000+00:00' }),
    ],
    gnet_partner_events: [
      event(2, { kind: 'cancel', outcome: 'refused', reason_code: 'in_progress', fields: [] }),
      event(1, { reviewed_at: '2026-12-22T12:00:00+00:00' }),
      event(3, { outcome: 'refused', reason_code: 'too_close' }),
      event(4, { kind: 'cancel', outcome: 'cancelled', fields: null }),
    ],
    booking_edit_audit_log: [
      {
        booking_id: ID,
        source: 'gnet_partner',
        field: 'pickup_time',
        old_value: '10:00',
        new_value: '11:00',
        changed_at: '2026-12-22T11:01:00.000000+00:00',
      },
      { booking_id: ID, source: null, field: 'notes', old_value: 'a', new_value: 'b', changed_at: '2026-12-22T11:30:00+00:00' },
    ],
  }
})

afterEach(() => {
  logged.mockRestore()
})

const exchangeReads = () =>
  queries.filter((q) => q.table === 'gnet_exchange_log' && (has(q, 'eq', 'booking_id') || has(q, 'eq', 'transaction_id')))

describe('GET /api/admin/bookings/[id]/gnet-evidence: guard', () => {
  it('401 without a session, before anything is read', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    const res = await get()
    expect(res.status).toBe(401)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('403 for a signed-in user without the admin flag, before anything is read', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '403' })
    const res = await get()
    expect(res.status).toBe(403)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('400 for an id that is not a uuid', async () => {
    const res = await get('1 or 1=1')
    expect(res.status).toBe(400)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('404 for an unknown booking', async () => {
    const res = await get(OTHER_ID)
    expect(res.status).toBe(404)
    expect(queries.map((q) => q.table)).toEqual(['bookings'])
  })

  it('422 not_gnet for a booking that is not a GNet booking', async () => {
    tables.bookings = [{ id: ID, booking_source: 'online' }]
    const res = await get()
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'not_gnet' })
    expect(queries.map((q) => q.table)).toEqual(['bookings'])
  })
})

describe('GET /api/admin/bookings/[id]/gnet-evidence: the exchange', () => {
  it('reads by booking id and by transaction id with two eq queries, merged by row id, oldest first', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const body = await res.json()

    expect(body.exchanges.map((e: Row) => e.id)).toEqual([xid(1), xid(2), xid(3), xid(4)])
    expect(exchangeReads().map((q) => q.calls.filter((c) => c.method === 'eq').map((c) => c.args))).toEqual([
      [['booking_id', ID]],
      [['transaction_id', TX]],
    ])
  })

  it('sorts rows of the same instant by id and keeps microseconds', async () => {
    const at = '2026-12-22T10:00:00.000002+00:00'
    tables.gnet_exchange_log = [
      exchange(8, { created_at: at }),
      exchange(7, { created_at: at }),
      exchange(6, { created_at: '2026-12-22T10:00:00.000001+00:00' }),
    ]
    const body = await (await get()).json()
    expect(body.exchanges.map((e: Row) => e.id)).toEqual([xid(6), xid(7), xid(8)])
  })

  it('never builds a filter expression from the transaction id and never selects a body column', async () => {
    await get()
    expect(queries.flatMap((q) => q.calls).filter((c) => c.method === 'or' || c.method === 'filter')).toEqual([])
    for (const query of queries) {
      expect(columnsOf(query)).not.toContain('request_body')
      expect(columnsOf(query)).not.toContain('response_body')
      expect(columnsOf(query)).not.toContain('*')
    }
  })

  it('gives each exchange exactly the list fields, with the erased flag and no body', async () => {
    const res = await get()
    const text = await res.text()
    expect(text).not.toContain('Jan Novak')
    const body = JSON.parse(text)
    expect(body.exchanges[1]).toEqual({
      id: xid(2),
      at: '2026-12-22T10:02:00.000000+00:00',
      direction: 'in',
      kind: 'new',
      transactionId: TX,
      httpStatus: 200,
      success: true,
      message: 'Booking created',
      erased: false,
    })
    expect(body.exchanges.map((e: Row) => e.erased)).toEqual([false, false, false, true])
  })

  it('does not call a row with an empty message erased while it still holds a body', async () => {
    tables.gnet_exchange_log = [exchange(1, { message: null, response_body: null })]
    const body = await (await get()).json()
    expect(body.exchanges[0].erased).toBe(false)
  })

  it('reads the exchange rows of every stored transaction of the booking, each with its own eq', async () => {
    tables.gnet_bookings = [
      { booking_id: ID, transaction_id: TX },
      { booking_id: ID, transaction_id: 'second' },
    ]
    tables.gnet_exchange_log = [exchange(2, { booking_id: null, transaction_id: 'second' }), exchange(1, { booking_id: null })]
    const body = await (await get()).json()
    expect(body.exchanges.map((e: Row) => e.id)).toEqual([xid(1), xid(2)])
  })

  it('asks for the erased flag in batches, so a long run does not build an endless address', async () => {
    tables.gnet_exchange_log = Array.from({ length: 150 }, (_, i) => exchange(1, { id: xid(i + 1) }))
    const body = await (await get()).json()
    expect(body.exchanges).toHaveLength(150)
    const batches = queries.filter((q) => has(q, 'in', 'id')).map((q) => (q.calls.find((c) => c.method === 'in')!.args[1] as string[]).length)
    expect(batches).toEqual([100, 50])
  })
})

describe('GET /api/admin/bookings/[id]/gnet-evidence: partner events, values, log start', () => {
  it('returns every partner event, reviewed or not, oldest first, with the fixed text of a refusal', async () => {
    const body = await (await get()).json()
    expect(body.partnerEvents).toEqual([
      {
        id: xid(101),
        at: '2026-12-22T11:01:00.000000+00:00',
        kind: 'update',
        outcome: 'applied',
        reasonCode: null,
        fields: ['pickup_time'],
        reasonText: null,
      },
      {
        id: xid(102),
        at: '2026-12-22T11:02:00.000000+00:00',
        kind: 'cancel',
        outcome: 'refused',
        reasonCode: 'in_progress',
        fields: [],
        reasonText: CANCEL_REFUSED_TEXT.in_progress,
      },
      {
        id: xid(103),
        at: '2026-12-22T11:03:00.000000+00:00',
        kind: 'update',
        outcome: 'refused',
        reasonCode: 'too_close',
        fields: ['pickup_time'],
        reasonText: UPDATE_REFUSED_TEXT.too_close,
      },
      {
        id: xid(104),
        at: '2026-12-22T11:04:00.000000+00:00',
        kind: 'cancel',
        outcome: 'cancelled',
        reasonCode: null,
        fields: [],
        reasonText: null,
      },
    ])
  })

  it('returns the change-history rows of the partner only, with old and new value', async () => {
    const body = await (await get()).json()
    expect(body.partnerValues).toEqual([
      { at: '2026-12-22T11:01:00.000000+00:00', field: 'pickup_time', oldValue: '10:00', newValue: '11:00' },
    ])
  })

  it('gives the Prague day of the oldest row of the whole log', async () => {
    const body = await (await get()).json()
    // 23:30 UTC on 30 November is 1 December in Prague.
    expect(body.logStartsOn).toBe('2026-12-01')
  })

  it('tells an empty log and empty parts apart from a failed read', async () => {
    tables.gnet_exchange_log = []
    tables.gnet_partner_events = []
    tables.booking_edit_audit_log = []
    const body = await (await get()).json()
    expect(body).toEqual({ logStartsOn: null, exchanges: [], partnerEvents: [], partnerValues: [] })
  })
})

describe('GET /api/admin/bookings/[id]/gnet-evidence: failed reads', () => {
  const PARTS = ['logStartsOn', 'exchanges', 'partnerEvents', 'partnerValues'] as const
  const cases: Array<[string, (typeof PARTS)[number], (q: Query) => boolean]> = [
    ['gnet_bookings', 'exchanges', (q) => q.table === 'gnet_bookings'],
    ['the read by booking id', 'exchanges', (q) => q.table === 'gnet_exchange_log' && has(q, 'eq', 'booking_id')],
    ['the read by transaction id', 'exchanges', (q) => q.table === 'gnet_exchange_log' && has(q, 'eq', 'transaction_id')],
    ['the erased read', 'exchanges', (q) => has(q, 'in', 'id')],
    ['the partner events', 'partnerEvents', (q) => q.table === 'gnet_partner_events'],
    ['the change history', 'partnerValues', (q) => q.table === 'booking_edit_audit_log'],
    ['the oldest log row', 'logStartsOn', (q) => q.table === 'gnet_exchange_log' && has(q, 'limit')],
  ]

  it.each(cases)('a failure of %s nulls %s only and still answers 200', async (_name, part, failing) => {
    fails = failing
    const res = await get()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(PARTS.filter((p) => body[p] === null)).toEqual([part])
  })

  it('logs the tag, the booking id and the code only', async () => {
    fails = (q) => q.table === 'gnet_partner_events'
    await get()
    expect(logged.mock.calls).toEqual([[`[admin/gnet-evidence:partner_events] read failed booking=${ID} code=XX001`]])
  })

  it('answers 500 when the booking itself cannot be read', async () => {
    fails = (q) => q.table === 'bookings'
    const res = await get()
    expect(res.status).toBe(500)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(await res.json()).toEqual({ error: 'DB read failed' })
    expect(logged.mock.calls).toEqual([[`[admin/gnet-evidence:booking] read failed booking=${ID} code=XX001`]])
  })

  it('exports the reader', () => {
    expect(typeof reader.loadBookingEvidence).toBe('function')
  })
})
