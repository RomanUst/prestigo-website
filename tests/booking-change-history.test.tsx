import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import { BookingChangeHistory } from '@/components/admin/BookingChangeHistory'
import { GET } from '@/app/api/admin/bookings/[id]/audit-log/route'

// ── Route doubles (the history read) ─────────────────────────────────────────

const db = vi.hoisted(() => ({
  getAdminUser: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  order: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ getAdminUser: db.getAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: db.from }) }))

// ── Global fetch mock ────────────────────────────────────────────────────────

const mockFetch = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  global.fetch = mockFetch
})

// A real v4 shape: the history route answers 400 to anything that is not a uuid.
const BOOKING_ID = '00000000-0000-4000-8000-000000000042'

function jsonResponse(body: unknown, ok = true) {
  return { ok, json: () => Promise.resolve(body) }
}

describe('FOLLOW-02: BookingChangeHistory — empty state', () => {
  it('shows the empty-state heading and body when rows is []', async () => {
    mockFetch.mockResolvedValue(jsonResponse({ rows: [] }))

    render(<BookingChangeHistory bookingId={BOOKING_ID} />)

    await waitFor(() => expect(screen.getByText('No changes recorded yet.')).toBeTruthy())
    expect(screen.getByText('Edits to this booking will appear here.')).toBeTruthy()
    expect(mockFetch).toHaveBeenCalledWith(`/api/admin/bookings/${BOOKING_ID}/audit-log`)
  })
})

describe('FOLLOW-02: BookingChangeHistory — loading state', () => {
  it('shows "Loading history…" while the fetch is in flight', async () => {
    let resolveFetch!: (value: unknown) => void
    mockFetch.mockReturnValue(new Promise(resolve => { resolveFetch = resolve }))

    render(<BookingChangeHistory bookingId={BOOKING_ID} />)

    expect(screen.getByText('Loading history…')).toBeTruthy()

    await act(async () => {
      resolveFetch(jsonResponse({ rows: [] }))
    })

    await waitFor(() => expect(screen.getByText('No changes recorded yet.')).toBeTruthy())
  })
})

describe('FOLLOW-02: BookingChangeHistory — error + retry', () => {
  it('shows the error copy and re-issues the fetch when retry is clicked', async () => {
    mockFetch.mockRejectedValueOnce(new Error('network_error'))

    render(<BookingChangeHistory bookingId={BOOKING_ID} />)

    await waitFor(() =>
      expect(screen.getByText("Couldn't load change history — try again.")).toBeTruthy()
    )
    expect(mockFetch).toHaveBeenCalledTimes(1)

    mockFetch.mockResolvedValueOnce(jsonResponse({ rows: [] }))
    const retryBtn = screen.getByRole('button', { name: /retry/i })

    await act(async () => {
      fireEvent.click(retryBtn)
    })

    await waitFor(() => expect(screen.getByText('No changes recorded yet.')).toBeTruthy())
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('also shows the error copy on a non-ok HTTP response', async () => {
    mockFetch.mockResolvedValue(jsonResponse({ error: 'Forbidden' }, false))

    render(<BookingChangeHistory bookingId={BOOKING_ID} />)

    await waitFor(() =>
      expect(screen.getByText("Couldn't load change history — try again.")).toBeTruthy()
    )
  })
})

describe('FOLLOW-02: BookingChangeHistory — populated + grouping', () => {
  it('groups rows by shared changed_at, renders newest-first, shows old -> new and notified badge', async () => {
    const rows = [
      // Older group — 2 fields changed in one PATCH
      {
        id: 'row-1',
        field: 'pickup_date',
        old_value: '2026-01-01',
        new_value: '2026-01-05',
        operator_id: 'operator-a',
        changed_at: '2026-01-10T10:00:00.000Z',
        notified: false,
      },
      {
        id: 'row-2',
        field: 'pickup_time',
        old_value: '10:00',
        new_value: '12:00',
        operator_id: 'operator-a',
        changed_at: '2026-01-10T10:00:00.000Z',
        notified: false,
      },
      // Newer group — 1 field changed
      {
        id: 'row-3',
        field: 'client_email',
        old_value: 'old@example.com',
        new_value: 'new@example.com',
        operator_id: 'operator-b',
        changed_at: '2026-01-15T09:30:00.000Z',
        notified: true,
      },
    ]
    mockFetch.mockResolvedValue(jsonResponse({ rows }))

    render(<BookingChangeHistory bookingId={BOOKING_ID} />)

    await waitFor(() => expect(screen.getByText(/Pickup date/)).toBeTruthy())

    // Two grouped headers (one per distinct changed_at)
    expect(screen.getByText(/operator-a/)).toBeTruthy()
    expect(screen.getByText(/operator-b/)).toBeTruthy()

    // Newest-first: operator-b's group (2026-01-15) renders before operator-a's (2026-01-10)
    const bodyText = document.body.textContent ?? ''
    expect(bodyText.indexOf('operator-b')).toBeLessThan(bodyText.indexOf('operator-a'))

    // old -> new text for a field entry
    expect(screen.getByText(/Email: old@example\.com → new@example\.com/)).toBeTruthy()
    expect(screen.getByText(/Pickup date: 2026-01-01 → 2026-01-05/)).toBeTruthy()
    expect(screen.getByText(/Pickup time: 10:00 → 12:00/)).toBeTruthy()

    // Notified badges
    expect(screen.getByText('Notified')).toBeTruthy()
    expect(screen.getAllByText('Not notified').length).toBe(2)
  })

  it('IN-01: the airport pickup fields read as words, not as column names', async () => {
    const at = '2026-01-20T08:00:00.000Z'
    const row = (id: string, field: string, o: string, n: string) => ({
      id, field, old_value: o, new_value: n, operator_id: 'operator-a', changed_at: at, notified: false,
    })
    mockFetch.mockResolvedValue(
      jsonResponse({
        rows: [
          row('r1', 'landing_date', '2027-06-10', '2027-06-11'),
          row('r2', 'landing_time', '14:00', '15:10'),
          row('r3', 'pickup_offset_min', '30', '60'),
        ],
      }),
    )

    render(<BookingChangeHistory bookingId={BOOKING_ID} />)

    await waitFor(() => expect(screen.getByText('Landing date: 2027-06-10 → 2027-06-11')).toBeTruthy())
    expect(screen.getByText('Landing time: 14:00 → 15:10')).toBeTruthy()
    expect(screen.getByText('Minutes after landing: 30 → 60')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/pickup_offset_min|landing_date|landing_time/)
  })

  it('Phase 98: the vehicle, fleet release and corrected close fields read as words', async () => {
    const at = '2026-01-20T08:00:00.000Z'
    const row = (id: string, field: string, o: string, n: string) => ({
      id, field, old_value: o, new_value: n, operator_id: 'operator-a', changed_at: at, notified: false,
    })
    mockFetch.mockResolvedValue(
      jsonResponse({
        rows: [
          row('r1', 'vehicle', 'E-Class · 1AB 2345', 'S-Class · 3EF 4567'),
          row('r2', 'fleet_release', 'E-Class · 1AB 2345', 'vehicle switched off'),
          row('r3', 'gnet_close_correct', 'v1', 'v2'),
        ],
      }),
    )

    render(<BookingChangeHistory bookingId={BOOKING_ID} />)

    await waitFor(() => expect(screen.getByText('Vehicle: E-Class · 1AB 2345 → S-Class · 3EF 4567')).toBeTruthy())
    expect(screen.getByText('Driver and vehicle removed: E-Class · 1AB 2345 → vehicle switched off')).toBeTruthy()
    expect(screen.getByText('Corrected close: v1 → v2')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/fleet_release|gnet_close_correct/)
  })

  it('does not refetch on a parent re-render (lazy, fetch-once guard)', async () => {
    mockFetch.mockResolvedValue(jsonResponse({ rows: [] }))

    const { rerender } = render(<BookingChangeHistory bookingId={BOOKING_ID} />)
    await waitFor(() => expect(screen.getByText('No changes recorded yet.')).toBeTruthy())

    rerender(<BookingChangeHistory bookingId={BOOKING_ID} />)
    rerender(<BookingChangeHistory bookingId={BOOKING_ID} />)

    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
})

describe('NOTE-02: BookingChangeHistory — driver visibility rows (Phase 96)', () => {
  const row = (id: string, field: string, oldValue: string, newValue: string) => ({
    id,
    field,
    old_value: oldValue,
    new_value: newValue,
    operator_id: 'operator-a',
    changed_at: '2026-01-10T10:00:00.000Z',
    notified: false,
  })

  it('reads note_visibility:driver as "Driver visibility of driver note: on → off"', async () => {
    mockFetch.mockResolvedValue(jsonResponse({ rows: [row('r1', 'note_visibility:driver', 'on', 'off')] }))
    render(<BookingChangeHistory bookingId={BOOKING_ID} />)
    await waitFor(() => expect(screen.getByText('Driver visibility of driver note: on → off')).toBeTruthy())
  })

  it('reads a stop note with its position and the other scopes lower-cased', async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({
        rows: [
          row('r1', 'note_visibility:stop:2', 'off', 'on'),
          row('r2', 'note_visibility:dropoff', 'on', 'off'),
          row('r3', 'note_visibility:trip', 'on', 'off'),
        ],
      }),
    )
    render(<BookingChangeHistory bookingId={BOOKING_ID} />)
    await waitFor(() => expect(screen.getByText('Driver visibility of stop 2 note: off → on')).toBeTruthy())
    expect(screen.getByText('Driver visibility of drop-off note: on → off')).toBeTruthy()
    expect(screen.getByText('Driver visibility of trip note: on → off')).toBeTruthy()
  })

  it('leaves an unknown note_visibility scope and other fields as they were', async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({ rows: [row('r1', 'note_visibility:weird', 'on', 'off'), row('r2', 'pickup_time', '10:00', '12:00')] }),
    )
    render(<BookingChangeHistory bookingId={BOOKING_ID} />)
    await waitFor(() => expect(screen.getByText('note_visibility:weird: on → off')).toBeTruthy())
    expect(screen.getByText('Pickup time: 10:00 → 12:00')).toBeTruthy()
  })
})

describe('D-15: the history read carries the author mark', () => {
  const callGet = () =>
    GET(new Request('http://localhost/api/admin/bookings/x/audit-log'), { params: Promise.resolve({ id: BOOKING_ID }) })

  beforeEach(() => {
    db.getAdminUser.mockResolvedValue({ error: null })
    db.from.mockReturnValue({ select: db.select })
    db.select.mockReturnValue({ eq: db.eq })
    db.eq.mockReturnValue({ order: db.order })
    db.order.mockResolvedValue({ data: [], error: null })
  })

  it('selects source next to the existing columns, for this booking, newest first', async () => {
    const res = await callGet()

    expect(res.status).toBe(200)
    expect(db.from).toHaveBeenCalledWith('booking_edit_audit_log')
    expect(db.select).toHaveBeenCalledWith('id, field, old_value, new_value, operator_id, changed_at, notified, source')
    expect(db.eq).toHaveBeenCalledWith('booking_id', BOOKING_ID)
    expect(db.order).toHaveBeenCalledWith('changed_at', { ascending: false })
  })

  it('reads nothing without an admin (401 and 403)', async () => {
    db.getAdminUser.mockResolvedValueOnce({ error: '401' })
    expect((await callGet()).status).toBe(401)
    db.getAdminUser.mockResolvedValueOnce({ error: '403' })
    expect((await callGet()).status).toBe(403)
    expect(db.from).not.toHaveBeenCalled()
  })
})

describe('D-15: BookingChangeHistory — partner rows', () => {
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    field: 'pickup_time',
    old_value: '10:00',
    new_value: '12:00',
    operator_id: null,
    changed_at: '2026-01-10T10:00:00.000Z',
    notified: false,
    source: 'gnet_partner',
    ...over,
  })

  it("a partner group reads 'Partner (GNet)' and carries no notification badge", async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({ rows: [row('r1'), row('r2', { field: 'pickup_date', old_value: '2027-01-01', new_value: '2027-01-02' })] }),
    )

    render(<BookingChangeHistory bookingId={BOOKING_ID} />)

    await waitFor(() => expect(screen.getByText(/ · Partner \(GNet\)$/)).toBeTruthy())
    expect(screen.getByText('Pickup time: 10:00 → 12:00')).toBeTruthy()
    expect(screen.queryByText('Notified')).toBeNull()
    expect(screen.queryByText('Not notified')).toBeNull()
    expect(screen.queryByText(/Unknown operator/)).toBeNull()
  })

  it('office rows (source null or missing) keep the operator and the badge', async () => {
    const office = row('r2', { source: null, operator_id: 'operator-a', changed_at: '2026-01-11T10:00:00.000Z', notified: true })
    const old = row('r3', { changed_at: '2026-01-12T10:00:00.000Z' }) as Record<string, unknown>
    delete old.source
    mockFetch.mockResolvedValue(jsonResponse({ rows: [row('r1'), office, old] }))

    render(<BookingChangeHistory bookingId={BOOKING_ID} />)

    await waitFor(() => expect(screen.getByText(/ · operator-a$/)).toBeTruthy())
    expect(screen.getByText(/ · Unknown operator$/)).toBeTruthy()
    expect(screen.getByText(/ · Partner \(GNet\)$/)).toBeTruthy()
    expect(screen.getAllByText('Notified').length).toBe(1)
    expect(screen.getAllByText('Not notified').length).toBe(1)
  })

  it("the 'Partner changes reviewed' row has no badge: an office press tells nobody", async () => {
    const pressed = row('r1', {
      field: 'partner_reviewed', old_value: null, new_value: '1', source: null, operator_id: 'operator-a',
    })
    const edit = row('r2', {
      field: 'flight_number', source: null, operator_id: 'operator-a', changed_at: '2026-01-11T10:00:00.000Z',
    })
    mockFetch.mockResolvedValue(jsonResponse({ rows: [pressed, edit] }))

    render(<BookingChangeHistory bookingId={BOOKING_ID} />)

    await waitFor(() => expect(screen.getByText('Partner changes reviewed: — → 1')).toBeTruthy())
    // The press is still an office row (it names the operator); the other office row keeps its badge.
    expect(screen.getAllByText(/ · operator-a$/).length).toBe(2)
    expect(screen.getAllByText('Not notified').length).toBe(1)
    expect(screen.queryByText('Notified')).toBeNull()
  })

  it("an empty side shows '—'", async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({
        rows: [
          row('r1', { field: 'flight_number', old_value: null, new_value: 'OK123' }),
          row('r2', { field: 'luggage', old_value: '2', new_value: null }),
        ],
      }),
    )

    render(<BookingChangeHistory bookingId={BOOKING_ID} />)

    await waitFor(() => expect(screen.getByText(/: — → OK123$/)).toBeTruthy())
    expect(screen.getByText(/: 2 → —$/)).toBeTruthy()
  })

  it("an empty string is an empty value too: '—'", async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({ rows: [row('r1', { old_value: '', new_value: '0' }), row('r2', { old_value: '12:00', new_value: '' })] }),
    )

    render(<BookingChangeHistory bookingId={BOOKING_ID} />)

    await waitFor(() => expect(screen.getByText('Pickup time: — → 0')).toBeTruthy())
    expect(screen.getByText('Pickup time: 12:00 → —')).toBeTruthy()
  })

  it('T-99-25: a partner value is shown as text, never as markup', async () => {
    const hostile = '<img src=x onerror="alert(1)">'
    mockFetch.mockResolvedValue(jsonResponse({ rows: [row('r1', { new_value: hostile })] }))

    const { container } = render(<BookingChangeHistory bookingId={BOOKING_ID} />)

    await waitFor(() => expect(screen.getByText(`Pickup time: 10:00 → ${hostile}`)).toBeTruthy())
    expect(container.querySelector('img')).toBeNull()
  })
})

describe('D-15: BookingChangeHistory — partner field names read as words', () => {
  // Every row reads '<label>: a → b', so the label alone says how the field name was printed.
  async function expectLabels(cases: Array<[field: string, label: string]>) {
    mockFetch.mockResolvedValue(
      jsonResponse({
        rows: cases.map(([field], i) => ({
          id: `r${i}`,
          field,
          old_value: 'a',
          new_value: 'b',
          operator_id: null,
          changed_at: '2026-01-10T10:00:00.000Z',
          notified: false,
          source: 'gnet_partner',
        })),
      }),
    )

    render(<BookingChangeHistory bookingId={BOOKING_ID} />)

    await waitFor(() => expect(screen.getByText(/Partner \(GNet\)/)).toBeTruthy())
    for (const [, label] of cases) expect(screen.getByText(`${label}: a → b`)).toBeTruthy()
  }

  it('snapshot fields the office edit form does not have', async () => {
    await expectLabels([
      ['passenger_names', 'Passengers'],
      ['stops', 'Stops'],
      ['route_points', 'Route points'],
      ['name_sign', 'Name sign'],
      ['requested_vehicle_type', 'Requested vehicle type'],
    ])
  })

  it('refused requests, partner cancels and the Reviewed press', async () => {
    await expectLabels([
      ['partner_request:pickup_time', 'Partner asked: Pickup time'],
      ['partner_cancel', 'Partner cancel'],
      ['partner_cancel_refused', 'Partner cancel refused'],
      ['partner_reviewed', 'Partner changes reviewed'],
    ])
  })

  it('note slots take the office caption, also inside a refused request', async () => {
    await expectLabels([
      ['note:driver', 'Driver note'],
      ['note:stop:2', 'Stop 2 note'],
      ['note:other', 'Other note'],
      ['partner_request:note:pickup', 'Partner asked: Pickup note'],
      ['partner_request:note:other', 'Partner asked: Other note'],
    ])
  })

  it('existing names keep their labels and an unknown name prints as is', async () => {
    await expectLabels([
      ['pickup_date', 'Pickup date'],
      ['vehicle', 'Vehicle'],
      ['fleet_release', 'Driver and vehicle removed'],
      ['note_visibility:driver', 'Driver visibility of driver note'],
      ['something_new', 'something_new'],
    ])
  })
})

describe('UIN-01: the history prints Prague time', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('whatever the time zone of the machine that reads it', async () => {
    // A zone far from Prague, so the case cannot pass by accident on an office machine.
    vi.stubEnv('TZ', 'America/New_York')
    mockFetch.mockResolvedValue(
      jsonResponse({
        rows: [
          {
            id: 'r1', field: 'pickup_time', old_value: '10:00', new_value: '12:00', operator_id: 'operator-a',
            changed_at: '2026-12-21T23:30:00Z', notified: false,
          },
        ],
      }),
    )

    render(<BookingChangeHistory bookingId={BOOKING_ID} />)

    await waitFor(() => expect(screen.getByText('22 Dec 2026, 00:30 · operator-a')).toBeTruthy())
  })
})
