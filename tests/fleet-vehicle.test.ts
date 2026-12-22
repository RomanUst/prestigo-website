// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { fromMock } = vi.hoisted(() => ({ fromMock: vi.fn() }))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: vi.fn(() => ({ from: fromMock })),
}))

import { attachTripVehicles, loadCurrentAssignment, loadCurrentVehicles } from '@/lib/fleet-vehicle'
import { createSupabaseServiceClient } from '@/lib/supabase'

type Result = { data: unknown; error: { message: string } | null }

const vehicle = (id: string) => ({
  id, make: 'Mercedes-Benz', model: 'E-Class', color: 'Black', plate: '1AB 2345', year: 2024, vehicle_class: 'business', active: true,
})
const assignment = (id: string, booking: string, driver: string, status: string | null, created: string, extra: Record<string, unknown> = {}) => ({
  id, booking_id: booking, driver_id: driver, status, created_at: created, released_at: null, vehicle_id: 'v1',
  fleet_vehicles: vehicle('v1'), ...extra,
})

/** Wires `bookings` (maybeSingle) and `driver_assignments` (eq and in) queries. */
function wire(booking: Result, assignments: Result) {
  const maybeSingle = vi.fn().mockResolvedValue(booking)
  const bookingEq = vi.fn().mockReturnValue({ maybeSingle })
  const bookingSelect = vi.fn().mockReturnValue({ eq: bookingEq })
  const asgEq = vi.fn().mockResolvedValue(assignments)
  const asgIn = vi.fn().mockResolvedValue(assignments)
  const asgSelect = vi.fn().mockReturnValue({ eq: asgEq, in: asgIn })
  fromMock.mockImplementation((table: string) =>
    table === 'bookings' ? { select: bookingSelect } : { select: asgSelect },
  )
  return { bookingSelect, bookingEq, asgSelect, asgEq, asgIn }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe('loadCurrentAssignment', () => {
  it('reads the booking driver, then the assignments with the embedded vehicle, and returns the current one', async () => {
    const w = wire(
      { data: { driver_id: 'd1' }, error: null },
      {
        data: [
          assignment('a1', 'b1', 'd1', 'accepted', '2026-12-01T10:00:00Z', { fleet_vehicles: { ...vehicle('old'), plate: '9ZZ 9' } }),
          assignment('a2', 'b1', 'd1', 'pending', '2026-12-02T10:00:00Z'),
          assignment('a3', 'b1', 'd2', 'accepted', '2026-12-03T10:00:00Z'),
        ],
        error: null,
      },
    )
    const out = await loadCurrentAssignment({ from: fromMock }, 'b1')
    expect(w.bookingSelect).toHaveBeenCalledWith('driver_id')
    expect(w.bookingEq).toHaveBeenCalledWith('id', 'b1')
    expect(w.asgSelect.mock.calls[0][0]).toContain('fleet_vehicles(id, make, model, color, plate, year, vehicle_class, active)')
    expect(w.asgEq).toHaveBeenCalledWith('booking_id', 'b1')
    expect(out).toEqual({ assignmentId: 'a2', driverId: 'd1', assignmentStatus: 'pending', vehicle: vehicle('v1') })
  })

  it('normalises an embedded vehicle returned as a one-element array', async () => {
    wire(
      { data: { driver_id: 'd1' }, error: null },
      { data: [assignment('a1', 'b1', 'd1', 'accepted', '2026-12-01T10:00:00Z', { fleet_vehicles: [vehicle('v1')] })], error: null },
    )
    const out = await loadCurrentAssignment({ from: fromMock }, 'b1')
    expect(out?.vehicle).toEqual(vehicle('v1'))
  })

  it('returns a null vehicle for an assignment without one', async () => {
    wire(
      { data: { driver_id: 'd1' }, error: null },
      { data: [assignment('a1', 'b1', 'd1', 'accepted', '2026-12-01T10:00:00Z', { vehicle_id: null, fleet_vehicles: null })], error: null },
    )
    expect((await loadCurrentAssignment({ from: fromMock }, 'b1'))?.vehicle).toBeNull()
  })

  it('finds the live pending assignment of a booking without bookings.driver_id (assign route on a pending or unpaid booking)', async () => {
    const w = wire(
      { data: { driver_id: null }, error: null },
      { data: [assignment('a1', 'b1', 'd1', 'pending', '2026-12-01T10:00:00Z')], error: null },
    )
    const out = await loadCurrentAssignment({ from: fromMock }, 'b1')
    expect(w.asgEq).toHaveBeenCalledWith('booking_id', 'b1')
    expect(out).toEqual({ assignmentId: 'a1', driverId: 'd1', assignmentStatus: 'pending', vehicle: vehicle('v1') })
  })

  it('returns null for a booking without a driver when its newest row is released (switch-off), even with an older live row', async () => {
    wire(
      { data: { driver_id: null }, error: null },
      {
        data: [
          assignment('a1', 'b1', 'd1', 'accepted', '2026-12-01T10:00:00Z'),
          assignment('a2', 'b1', 'd2', 'declined', '2026-12-02T10:00:00Z', { released_at: '2026-12-03T00:00:00Z' }),
        ],
        error: null,
      },
    )
    expect(await loadCurrentAssignment({ from: fromMock }, 'b1')).toBeNull()
  })

  it('returns null for a booking without a driver and without any assignment', async () => {
    wire({ data: { driver_id: null }, error: null }, { data: [], error: null })
    expect(await loadCurrentAssignment({ from: fromMock }, 'b1')).toBeNull()
  })

  it('returns null when every assignment is declined, released or of another driver', async () => {
    wire(
      { data: { driver_id: 'd1' }, error: null },
      {
        data: [
          assignment('a1', 'b1', 'd1', 'declined', '2026-12-01T10:00:00Z'),
          assignment('a2', 'b1', 'd1', 'accepted', '2026-12-02T10:00:00Z', { released_at: '2026-12-03T00:00:00Z' }),
          assignment('a3', 'b1', 'd2', 'accepted', '2026-12-03T10:00:00Z'),
        ],
        error: null,
      },
    )
    expect(await loadCurrentAssignment({ from: fromMock }, 'b1')).toBeNull()
  })

  it('throws a message without personal data when either read fails', async () => {
    wire({ data: null, error: { message: 'jan.novak@example.com leaked' } }, { data: [], error: null })
    await expect(loadCurrentAssignment({ from: fromMock }, 'b1')).rejects.toThrow('assignment read failed')
    wire({ data: { driver_id: 'd1' }, error: null }, { data: null, error: { message: 'plate 1AB 2345' } })
    await expect(loadCurrentAssignment({ from: fromMock }, 'b1')).rejects.toThrow(/^assignment read failed$/)
  })
})

describe('loadCurrentVehicles', () => {
  it('makes one .in query for the rows with a driver and maps each booking to its current assignment', async () => {
    const w = wire(
      { data: null, error: null },
      {
        data: [
          assignment('a1', 'b1', 'd1', 'accepted', '2026-12-01T10:00:00Z'),
          assignment('a2', 'b1', 'd1', 'accepted', '2026-12-02T10:00:00Z', { fleet_vehicles: { ...vehicle('v2'), plate: '2AB 1' } }),
          assignment('a3', 'b2', 'd2', 'accepted', '2026-12-01T10:00:00Z'),
        ],
        error: null,
      },
    )
    const out = await loadCurrentVehicles({ from: fromMock }, [
      { id: 'b1', driver_id: 'd1' },
      { id: 'b2', driver_id: 'd1' }, // driver changed: the d2 row is not its current assignment
      { id: 'b3', driver_id: null },
    ])
    expect(w.asgIn).toHaveBeenCalledTimes(1)
    expect(w.asgIn).toHaveBeenCalledWith('booking_id', ['b1', 'b2'])
    expect(out.get('b1')).toEqual({ assignmentId: 'a2', vehicle: { ...vehicle('v2'), plate: '2AB 1' } })
    expect(out.has('b2')).toBe(false)
    expect(out.has('b3')).toBe(false)
  })

  it('makes no query for empty input or rows without a driver', async () => {
    const w = wire({ data: null, error: null }, { data: [], error: null })
    expect((await loadCurrentVehicles({ from: fromMock }, [])).size).toBe(0)
    expect((await loadCurrentVehicles({ from: fromMock }, [{ id: 'b1', driver_id: null }, { id: 'b2' }])).size).toBe(0)
    expect(fromMock).not.toHaveBeenCalled()
    expect(w.asgSelect).not.toHaveBeenCalled()
  })

  it('returns an empty map and logs a fixed line on a read error', async () => {
    wire({ data: null, error: null }, { data: null, error: { message: 'secret detail 1AB 2345' } })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const out = await loadCurrentVehicles({ from: fromMock }, [{ id: 'b1', driver_id: 'd1' }])
    expect(out.size).toBe(0)
    expect(log).toHaveBeenCalledWith('[fleet-vehicle] read failed')
  })
})

describe('attachTripVehicles', () => {
  it('adds trip_vehicle (or null) to each row and keeps the other fields', async () => {
    wire({ data: null, error: null }, { data: [assignment('a1', 'b1', 'd1', 'accepted', '2026-12-01T10:00:00Z')], error: null })
    const out = await attachTripVehicles([
      { id: 'b1', driver_id: 'd1', status: 'assigned' },
      { id: 'b2', driver_id: null, status: 'confirmed' },
    ])
    expect(out[0]).toEqual({ id: 'b1', driver_id: 'd1', status: 'assigned', trip_vehicle: vehicle('v1') })
    expect(out[1]).toEqual({ id: 'b2', driver_id: null, status: 'confirmed', trip_vehicle: null })
  })

  it('never throws: a read error or a failing client leaves trip_vehicle null', async () => {
    wire({ data: null, error: null }, { data: null, error: { message: 'x' } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const rows = [{ id: 'b1', driver_id: 'd1' }]
    expect((await attachTripVehicles(rows))[0].trip_vehicle).toBeNull()
    vi.mocked(createSupabaseServiceClient).mockImplementationOnce(() => {
      throw new Error('no env')
    })
    expect((await attachTripVehicles(rows))[0].trip_vehicle).toBeNull()
  })

  it('marks the rows with a driver when their vehicle could not be read, so "none" and "not read" differ', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const rows = [{ id: 'b1', driver_id: 'd1' }, { id: 'b2', driver_id: null }]
    // A row without a driver is not asked about, so it carries no mark.
    const expected = [
      { id: 'b1', driver_id: 'd1', trip_vehicle: null, trip_vehicle_unread: true },
      { id: 'b2', driver_id: null, trip_vehicle: null },
    ]

    wire({ data: null, error: null }, { data: null, error: { message: 'x' } })
    expect(await attachTripVehicles(rows)).toStrictEqual(expected)

    vi.mocked(createSupabaseServiceClient).mockImplementationOnce(() => {
      throw new Error('no env')
    })
    expect(await attachTripVehicles(rows)).toStrictEqual(expected)
  })

  it('carries no mark when the read worked and no vehicle was chosen', async () => {
    wire({ data: null, error: null }, { data: [], error: null })
    expect(await attachTripVehicles([{ id: 'b1', driver_id: 'd1' }])).toStrictEqual([
      { id: 'b1', driver_id: 'd1', trip_vehicle: null },
    ])
  })

  it('returns an empty list for no rows', async () => {
    expect(await attachTripVehicles([])).toEqual([])
  })
})
