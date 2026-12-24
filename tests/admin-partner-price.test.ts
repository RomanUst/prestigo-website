import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockGetAdminUser, mockFrom, mockPush, afterCallbacks } = vi.hoisted(() => ({
  mockGetAdminUser: vi.fn(),
  mockFrom: vi.fn(),
  mockPush: vi.fn(),
  afterCallbacks: [] as Array<() => unknown>,
}))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: (cb: () => unknown) => { afterCallbacks.push(cb) } }
})
vi.mock('@/lib/supabase/server', () => ({ getAdminUser: mockGetAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom }) }))
vi.mock('@/lib/gnet-push', () => ({ pushGnetForTransition: mockPush }))

import { PATCH } from '@/app/api/admin/bookings/[id]/partner-price/route'

const ID = '11111111-1111-4111-8111-111111111111'
const params = { params: Promise.resolve({ id: ID }) }
const req = (body: unknown) =>
  new Request(`https://rideprestigo.com/api/admin/bookings/${ID}/partner-price`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

let writes: Array<{ table: string; payload: Record<string, unknown> }>

function install(booking: Record<string, unknown> | null, gnetRows: unknown[] = [{ id: 'g1' }]) {
  mockFrom.mockImplementation((table: string) => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: booking, error: null }) }) }),
    update: (payload: Record<string, unknown>) => {
      writes.push({ table, payload })
      const done = { data: gnetRows, error: null }
      return { eq: () => Object.assign(Promise.resolve(done), { select: async () => done }) }
    },
    insert: async (rows: Array<Record<string, unknown>>) => {
      writes.push({ table, payload: rows[0] })
      return { error: null }
    },
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  afterCallbacks.length = 0
  writes = []
  mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
})

describe('PATCH /api/admin/bookings/[id]/partner-price', () => {
  it('401 without an admin session, before anything is read', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    const res = await PATCH(req({ amount_eur: 72.89 }), params)
    expect(res.status).toBe(401)
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it.each([0, -5, 12.345, 'abc'])('422 for amount %s', async (amount) => {
    install({ id: ID, status: 'confirmed', booking_source: 'gnet', amount_eur: 76 })
    const res = await PATCH(req({ amount_eur: amount }), params)
    expect(res.status).toBe(422)
    expect(writes).toEqual([])
  })

  it('refuses a booking that is not from GNet', async () => {
    install({ id: ID, status: 'confirmed', booking_source: 'online', amount_eur: 76 })
    const res = await PATCH(req({ amount_eur: 72.89 }), params)
    expect(res.status).toBe(422)
    expect(writes).toEqual([])
  })

  it('refuses a cancelled booking', async () => {
    install({ id: ID, status: 'cancelled', booking_source: 'gnet', amount_eur: 76 })
    const res = await PATCH(req({ amount_eur: 72.89 }), params)
    expect(res.status).toBe(422)
    expect(writes).toEqual([])
  })

  it('stores the agreed price with cents, keeps the whole-number amounts in step and repeats the furthest code', async () => {
    install({ id: ID, status: 'confirmed', booking_source: 'gnet', amount_eur: 76 })
    const res = await PATCH(req({ amount_eur: 72.89 }), params)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, agreed_amount_eur: 72.89, amount_eur: 73, gnet_update: 'queued' })
    expect(writes[0]).toEqual({ table: 'gnet_bookings', payload: { agreed_amount_eur: 72.89 } })
    expect(writes[1].table).toBe('bookings')
    expect(writes[1].payload).toMatchObject({ amount_eur: 73 })
    expect(writes[2]).toMatchObject({
      table: 'booking_edit_audit_log',
      payload: { field: 'partner_price_eur', old_value: '76', new_value: '72.89', operator_id: 'admin-1' },
    })
    expect(afterCallbacks).toHaveLength(1)
    await afterCallbacks[0]()
    expect(mockPush).toHaveBeenCalledWith(
      expect.objectContaining({ bookingId: ID, bookingSource: 'gnet', status: 'confirmed', kind: 'update' }),
    )
  })

  it('an assigned booking: queued as an update for assigned, never a CONFIRMED re-send (D-21)', async () => {
    install({ id: ID, status: 'assigned', booking_source: 'gnet', amount_eur: 76 })
    const res = await PATCH(req({ amount_eur: 80 }), params)
    expect((await res.json()).gnet_update).toBe('queued')
    await afterCallbacks[0]()
    expect(mockPush).toHaveBeenCalledTimes(1)
    expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ status: 'assigned', kind: 'update' }))
    expect(mockPush).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'confirmed' }))
  })

  it('a pending booking: stored, goes out with CONFIRMED, nothing pushed now', async () => {
    install({ id: ID, status: 'pending', booking_source: 'gnet', amount_eur: 76 })
    const res = await PATCH(req({ amount_eur: 80 }), params)
    expect(res.status).toBe(200)
    expect((await res.json()).gnet_update).toBe('with_confirm')
    expect(writes[0]).toEqual({ table: 'gnet_bookings', payload: { agreed_amount_eur: 80 } })
    expect(afterCallbacks).toHaveLength(0)
    expect(mockPush).not.toHaveBeenCalled()
  })

  it('a completed booking: price stored only, nothing sent (D-21)', async () => {
    install({ id: ID, status: 'completed', booking_source: 'gnet', amount_eur: 76 })
    const res = await PATCH(req({ amount_eur: 88.84 }), params)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, agreed_amount_eur: 88.84, gnet_update: 'not_sent_completed' })
    expect(writes[0]).toEqual({ table: 'gnet_bookings', payload: { agreed_amount_eur: 88.84 } })
    expect(afterCallbacks).toHaveLength(0)
    expect(mockPush).not.toHaveBeenCalled()
  })

  it('a closed exchange: stored, nothing sent (D-17)', async () => {
    install(
      { id: ID, status: 'en_route', booking_source: 'gnet', amount_eur: 76 },
      [{ id: 'g1', exchange_closed_at: '2026-12-18T10:00:00Z' }],
    )
    const res = await PATCH(req({ amount_eur: 80 }), params)
    expect(res.status).toBe(200)
    expect((await res.json()).gnet_update).toBe('not_sent_closed')
    expect(afterCallbacks).toHaveLength(0)
    expect(mockPush).not.toHaveBeenCalled()
  })
})
