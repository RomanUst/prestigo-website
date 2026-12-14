import { describe, it, expect, vi, beforeEach } from 'vitest'

const { fromMock, selectMock, inMock } = vi.hoisted(() => ({
  fromMock: vi.fn(),
  selectMock: vi.fn(),
  inMock: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: vi.fn(() => ({ from: fromMock })),
}))

import { attachGnetInfo } from '@/lib/gnet-booking-info'
import { gnetDisplay, type AdminBooking } from '@/components/admin/bookingTypes'

function wireQuery(result: { data: unknown; error: { message: string } | null }) {
  inMock.mockResolvedValue(result)
  selectMock.mockReturnValue({ in: inMock })
  fromMock.mockReturnValue({ select: selectMock })
}

describe('attachGnetInfo', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('issues one gnet_bookings query for the gnet rows and leaves site rows untouched', async () => {
    wireQuery({
      data: [{
        booking_id: 'g1',
        requested_vehicle_type: 'SUV',
        mapped_vehicle_class: 'business_van',
        mapping_exact: false,
        price_calc_state: 'pending',
        partner: { id: 'p1', name: 'Acme Travel', account_number: 'A-100', review_state: 'to_review' },
      }],
      error: null,
    })
    const site = { id: 's1', booking_source: 'online' }
    const gnet = { id: 'g1', booking_source: 'gnet' }

    const out = await attachGnetInfo([site, gnet])

    expect(fromMock).toHaveBeenCalledTimes(1)
    expect(fromMock).toHaveBeenCalledWith('gnet_bookings')
    expect(inMock).toHaveBeenCalledWith('booking_id', ['g1'])
    expect(out[0]).toEqual(site)
    expect('gnet' in out[0]).toBe(false)
    expect(out[1].gnet).toEqual({
      requested_vehicle_type: 'SUV',
      mapped_vehicle_class: 'business_van',
      mapping_exact: false,
      price_calc_state: 'pending',
      partner: { id: 'p1', name: 'Acme Travel', account_number: 'A-100', review_state: 'to_review', is_service_record: false },
    })
  })

  it('marks a partner without an account number as a service record', async () => {
    wireQuery({
      data: [{
        booking_id: 'g1',
        requested_vehicle_type: 'SEDAN',
        mapped_vehicle_class: 'business',
        mapping_exact: true,
        price_calc_state: 'done',
        partner: { id: 'p2', name: 'Service', account_number: null, review_state: 'reviewed' },
      }],
      error: null,
    })
    const out = await attachGnetInfo([{ id: 'g1', booking_source: 'gnet' }])
    expect(out[0].gnet?.partner?.is_service_record).toBe(true)
  })

  it('returns a null partner when the snapshot has none', async () => {
    wireQuery({
      data: [{
        booking_id: 'g1', requested_vehicle_type: null, mapped_vehicle_class: null,
        mapping_exact: null, price_calc_state: null, partner: null,
      }],
      error: null,
    })
    const out = await attachGnetInfo([{ id: 'g1', booking_source: 'gnet' }])
    expect(out[0].gnet?.partner).toBeNull()
  })

  it('does not query when there are no gnet rows', async () => {
    const rows = [{ id: 's1', booking_source: 'online' }, { id: 's2', booking_source: 'manual' }]
    const out = await attachGnetInfo(rows)
    expect(fromMock).not.toHaveBeenCalled()
    expect(out).toEqual(rows)
  })

  it('returns the rows unchanged and logs the message only when the read fails', async () => {
    wireQuery({ data: null, error: { message: 'boom: relation missing' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rows = [{ id: 'g1', booking_source: 'gnet' }]

    const out = await attachGnetInfo(rows)

    expect(out).toEqual(rows)
    expect('gnet' in out[0]).toBe(false)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual(['[gnet-booking-info] read failed: boom: relation missing'])
  })

  it('does not throw when the client itself throws', async () => {
    fromMock.mockImplementation(() => { throw new Error('client down') })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const rows = [{ id: 'g1', booking_source: 'gnet' }]
    await expect(attachGnetInfo(rows)).resolves.toEqual(rows)
  })

  it('selects an explicit column list without the raw payload or the pickup zone', async () => {
    wireQuery({ data: [], error: null })
    await attachGnetInfo([{ id: 'g1', booking_source: 'gnet' }])
    const select = String(selectMock.mock.calls[0][0])
    expect(select).toContain('partner:gnet_partners(')
    expect(select).not.toContain('raw_payload')
    expect(select).not.toContain('pickup_tz')
    expect(select).not.toContain('*')
  })
})

type DisplayInput = Pick<AdminBooking, 'booking_source' | 'vehicle_class' | 'gnet'>
function d(over: Partial<DisplayInput> & { gnet: NonNullable<AdminBooking['gnet']> | null }): DisplayInput {
  return { booking_source: 'gnet', vehicle_class: 'business', ...over }
}
const snap = (requested: string | null, mapped: string | null, exact: boolean | null) => ({
  requested_vehicle_type: requested,
  mapped_vehicle_class: mapped,
  mapping_exact: exact,
  price_calc_state: null,
  partner: null,
})

describe('gnetDisplay', () => {
  it('flags a substitution when the mapping is not exact', () => {
    const r = gnetDisplay(d({ vehicle_class: 'business_van', gnet: snap('SUV', 'business_van', false) }))
    expect(r.substitution).toBe(true)
    expect(r.requestedType).toBe('SUV')
    expect(r.dispatchedLabel).toBe('Business Van')
  })

  it('has no substitution for an exact mapping dispatched as mapped', () => {
    const r = gnetDisplay(d({ vehicle_class: 'business', gnet: snap('SEDAN', 'business', true) }))
    expect(r.substitution).toBe(false)
  })

  it('flags a substitution when an exact booking was re-classed by the operator', () => {
    const r = gnetDisplay(d({ vehicle_class: 'first_class', gnet: snap('SEDAN', 'business', true) }))
    expect(r.substitution).toBe(true)
    expect(r.requestedType).toBe('SEDAN')
    expect(r.dispatchedLabel).toBe('First Class')
  })

  it('has no requested type and no chip when none was recorded', () => {
    const r = gnetDisplay(d({ gnet: snap(null, 'business', true) }))
    expect(r.requestedType).toBeNull()
    expect(r.substitution).toBe(false)
  })

  it('reports partner in review', () => {
    const base = snap('SEDAN', 'business', true)
    const inReview = gnetDisplay(d({ gnet: { ...base, partner: { id: 'p', name: 'n', account_number: 'a', review_state: 'to_review', is_service_record: false } } }))
    const reviewed = gnetDisplay(d({ gnet: { ...base, partner: { id: 'p', name: 'n', account_number: 'a', review_state: 'reviewed', is_service_record: false } } }))
    expect(inReview.partnerInReview).toBe(true)
    expect(reviewed.partnerInReview).toBe(false)
  })

  it('falls back to the raw class when the label is unknown', () => {
    const r = gnetDisplay(d({ vehicle_class: 'limo', gnet: snap('X', 'business', true) }))
    expect(r.dispatchedLabel).toBe('limo')
  })
})
