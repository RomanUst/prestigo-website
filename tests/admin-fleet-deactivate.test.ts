// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const { mockGetAdminUser, mockFrom, mockRpc, mockPush, mockLogEmail, mockSendEmail, afterCallbacks } = vi.hoisted(() => ({
  mockGetAdminUser: vi.fn(),
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
  mockPush: vi.fn(),
  mockLogEmail: vi.fn(),
  mockSendEmail: vi.fn(),
  afterCallbacks: [] as Array<() => unknown>,
}))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: (cb: () => unknown) => { afterCallbacks.push(cb) } }
})
vi.mock('@/lib/supabase/server', () => ({ getAdminUser: mockGetAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom, rpc: mockRpc }) }))
vi.mock('@/lib/driver-cabinet/push', () => ({ sendDriverPush: mockPush }))
vi.mock('@/lib/email-log', () => ({ logEmail: mockLogEmail }))
vi.mock('@/lib/email', async () => ({
  ...(await vi.importActual<typeof import('@/lib/email')>('@/lib/email')),
  sendDriverTripRemovedEmail: mockSendEmail,
}))

import { PATCH } from '@/app/api/admin/fleet/[id]/route'
import { notifyReleasedDrivers, parseReleasedTrips } from '@/lib/fleet-release-notify'
import { buildDriverTripRemovedEmailHtml } from '@/lib/email'

const VID = '22222222-2222-4222-8222-222222222222'
const VEHICLE = { id: VID, make: 'Mercedes-Benz', model: 'E-Class', color: 'Black', plate: '1AB 2345', year: 2023, vehicle_class: 'business', active: true }
const D1 = '33333333-3333-4333-8333-333333333333'
const D2 = '44444444-4444-4444-8444-444444444444'

const RELEASED = [
  { booking_id: 'b1', booking_reference: 'PRG-100', assignment_id: 'as1', driver_id: D1, previous_status: 'assigned', result: 'back_to_confirmed', pickup_date: '2026-12-24', pickup_time: '10:00' },
  { booking_id: 'b2', booking_reference: 'PRG-200', assignment_id: 'as2', driver_id: D2, previous_status: 'confirmed', result: 'status_unchanged', pickup_date: '2026-12-25', pickup_time: '11:30' },
]

const patch = (body: unknown) =>
  PATCH(
    new Request(`https://rideprestigo.com/api/admin/fleet/${VID}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: VID }) },
  )

let audits: Array<Array<Record<string, unknown>>>
let driverRows: Array<{ id: string; email: string | null; name: string }>

function install() {
  mockFrom.mockImplementation((table: string) => {
    if (table === 'fleet_vehicles') {
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: VEHICLE, error: null }) }) }) }
    }
    if (table === 'booking_edit_audit_log') {
      return { insert: async (rows: Array<Record<string, unknown>>) => { audits.push(rows); return { error: null } } }
    }
    if (table === 'drivers') {
      return { select: () => ({ in: async () => ({ data: driverRows, error: null }) }) }
    }
    if (table === 'bookings') {
      // the separate bookings.is_test read of the send-time rule (100-11): the released trips are real
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { is_test: false }, error: null }) }) }) }
    }
    throw new Error(`unexpected table ${table}`)
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  afterCallbacks.length = 0
  audits = []
  driverRows = [
    { id: D1, email: 'ada@example.com', name: 'Ada' },
    { id: D2, email: 'bo@example.com', name: 'Bo' },
  ]
  mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
  mockPush.mockResolvedValue({ sent: 1, pruned: 0 })
  mockLogEmail.mockResolvedValue(true)
  mockSendEmail.mockResolvedValue(true)
  mockRpc.mockResolvedValue({
    data: { status: 'switched_off', reason: null, released: RELEASED, started: [{ booking_id: 'b9', booking_reference: 'PRG-900' }], cleared_defaults: 2 },
    error: null,
  })
  install()
})

describe('PATCH /api/admin/fleet/[id] {active:false, confirm:true}', () => {
  it('calls the release function once with the vehicle and the admin, and answers the counts', async () => {
    const res = await patch({ active: false, confirm: true })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, released: 2, started: ['PRG-900'], clearedDefaults: 2 })
    expect(mockRpc).toHaveBeenCalledTimes(1)
    expect(mockRpc).toHaveBeenCalledWith('fleet_deactivate_vehicle', { p_vehicle_id: VID, p_actor_id: 'admin-1' })
  })

  it('without confirm it does not call the release function', async () => {
    const res = await patch({ active: false })
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'confirm_required' })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('an already switched-off vehicle answers released 0 and sends no notice', async () => {
    mockRpc.mockResolvedValue({ data: { status: 'already_off', reason: null, released: [], started: [], cleared_defaults: 0 }, error: null })
    const res = await patch({ active: false, confirm: true })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, released: 0 })
    expect(afterCallbacks).toHaveLength(0)
  })

  it('an RPC error answers 409 switch_off_failed and sends nothing', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'booking changed' } })
    const res = await patch({ active: false, confirm: true })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'switch_off_failed' })
    expect(afterCallbacks).toHaveLength(0)
    expect(mockPush).not.toHaveBeenCalled()
  })

  it('schedules one after() job; the answer is out before any notice is sent', async () => {
    const res = await patch({ active: false, confirm: true })
    expect(res.status).toBe(200)
    expect(afterCallbacks).toHaveLength(1)
    expect(mockPush).not.toHaveBeenCalled()
    expect(mockSendEmail).not.toHaveBeenCalled()
    await afterCallbacks[0]()
    expect(mockPush).toHaveBeenCalledTimes(2)
    expect(mockSendEmail).toHaveBeenCalledTimes(2)
  })

  it('a notifier that blows up changes nothing: the answer stays 200 and the callback does not reject', async () => {
    const res = await patch({ active: false, confirm: true })
    expect(res.status).toBe(200)
    mockFrom.mockImplementation(() => {
      throw new Error('db down')
    })
    mockPush.mockRejectedValue(new Error('push down'))
    await expect(Promise.resolve(afterCallbacks[0]())).resolves.toBeUndefined()
  })
})

describe('notifyReleasedDrivers', () => {
  const trips = parseReleasedTrips(RELEASED)

  it('parses the RPC rows and drops rows without ids', () => {
    expect(trips).toHaveLength(2)
    expect(trips[0]).toEqual({
      bookingId: 'b1', reference: 'PRG-100', assignmentId: 'as1', driverId: D1, previousStatus: 'assigned', pickupDate: '2026-12-24', pickupTime: '10:00',
    })
    expect(parseReleasedTrips([{ booking_reference: 'x' }, null, 'y'])).toEqual([])
    expect(parseReleasedTrips(undefined)).toEqual([])
  })

  it('pushes "Trip removed" to each released driver with the reference only', async () => {
    await notifyReleasedDrivers(trips, 'admin-1')
    expect(mockPush).toHaveBeenCalledTimes(2)
    expect(mockPush).toHaveBeenCalledWith(expect.anything(), D1, {
      title: 'Trip removed',
      body: 'PRG-100 was taken off your list by the office.',
      url: '/driver/rides',
      tag: 'trip-removed-b1',
      alert: { kind: 'trip_removed', bookingId: 'b1', assignmentId: 'as1', eventKey: 'removed:as1' },
    })
    expect(mockPush.mock.calls[1][1]).toBe(D2)
  })

  it('sends the plain email once per assignment, deduped through the email log', async () => {
    await notifyReleasedDrivers(trips, 'admin-1')
    expect(mockLogEmail).toHaveBeenCalledWith({ bookingId: 'b1', emailType: 'fleet_release:as1', recipient: 'ada@example.com' })
    expect(mockLogEmail).toHaveBeenCalledWith({ bookingId: 'b2', emailType: 'fleet_release:as2', recipient: 'bo@example.com' })
    expect(mockSendEmail).toHaveBeenCalledWith({
      driverEmail: 'ada@example.com', bookingReference: 'PRG-100', pickupDate: '2026-12-24', pickupTime: '10:00', reason: 'vehicle_off',
    })

    mockSendEmail.mockClear()
    mockLogEmail.mockResolvedValue(false)
    await notifyReleasedDrivers(trips, 'admin-1')
    expect(mockSendEmail).not.toHaveBeenCalled()
  })

  it('writes one fleet_release audit row per released booking', async () => {
    await notifyReleasedDrivers(trips, 'admin-1')
    expect(audits).toHaveLength(1)
    expect(audits[0]).toEqual([
      { booking_id: 'b1', field: 'fleet_release', old_value: 'assigned', new_value: 'Driver and vehicle removed: vehicle switched off', operator_id: 'admin-1' },
      { booking_id: 'b2', field: 'fleet_release', old_value: 'confirmed', new_value: 'Driver and vehicle removed: vehicle switched off', operator_id: 'admin-1' },
    ])
  })

  it('a driver without an email still gets the push; a failing push does not stop the others', async () => {
    driverRows = [{ id: D1, email: null, name: 'Ada' }, { id: D2, email: 'bo@example.com', name: 'Bo' }]
    mockPush.mockRejectedValueOnce(new Error('push down'))
    await notifyReleasedDrivers(trips, 'admin-1')
    expect(mockPush).toHaveBeenCalledTimes(2)
    expect(mockSendEmail).toHaveBeenCalledTimes(1)
    expect(mockSendEmail.mock.calls[0][0].driverEmail).toBe('bo@example.com')
  })

  it('does nothing for an empty list', async () => {
    await notifyReleasedDrivers([], 'admin-1')
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockPush).not.toHaveBeenCalled()
  })
})

describe('driver removed email', () => {
  const html = buildDriverTripRemovedEmailHtml({
    driverEmail: 'ada@example.com', bookingReference: 'PRG-100<b>', pickupDate: '2026-12-24', pickupTime: '10:00',
  })

  it('carries the reference, date and time and the reassurance line', () => {
    expect(html).toContain('You do not need to do anything.')
    expect(html).toContain('has been given to another driver.')
    expect(html).toContain('24 December 2026')
    expect(html).toContain('10:00')
  })

  it('has no vehicle line and no passenger field', () => {
    expect(html).not.toContain('Vehicle')
    expect(html).not.toContain('vehicle')
    expect(html).not.toMatch(/passenger|client|phone|route|Pickup Address|Dropoff/i)
  })

  it('escapes the reference', () => {
    expect(html).not.toContain('PRG-100<b>')
    expect(html).toContain('PRG-100&lt;b&gt;')
  })
})

describe('D-05: nothing is pushed to GNet from a switch-off', () => {
  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name)
      return statSync(full).isDirectory() ? sourceFiles(full) : /\.(ts|tsx)$/.test(name) ? [full] : []
    })
  }

  it('no fleet route and not the notifier imports the GNet push engine', () => {
    const root = process.cwd()
    const files = [...sourceFiles(path.join(root, 'app/api/admin/fleet')), path.join(root, 'lib/fleet-release-notify.ts')]
    expect(files.length).toBeGreaterThanOrEqual(4)
    for (const f of files) expect(readFileSync(f, 'utf8')).not.toMatch(/gnet-push|deliverPlannedGnetPushes|gnet-client/)
  })
})
