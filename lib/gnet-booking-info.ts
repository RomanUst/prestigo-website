import { createSupabaseServiceClient } from '@/lib/supabase'

/**
 * What an operator needs to see on a GNet booking: the partner's requested type, the class it maps to, whether that
 * mapping is exact, the price calculation state and the partner account. Read from the intake snapshot
 * (gnet_bookings), never from raw_payload, and without the pickup zone columns (D-11, D-14).
 */
export interface AdminBookingGnet {
  requested_vehicle_type: string | null
  mapped_vehicle_class: string | null
  mapping_exact: boolean | null
  price_calc_state: 'pending' | 'done' | 'failed' | null
  partner: {
    id: string
    name: string
    account_number: string | null
    review_state: 'to_review' | 'reviewed'
    /** True when the partner row has no account number (a service record, not a real partner account). */
    is_service_record: boolean
  } | null
}

interface GnetRow {
  booking_id: string
  requested_vehicle_type: string | null
  mapped_vehicle_class: string | null
  mapping_exact: boolean | null
  price_calc_state: AdminBookingGnet['price_calc_state']
  partner:
    | { id: string; name: string; account_number: string | null; review_state: 'to_review' | 'reviewed' }
    | Array<{ id: string; name: string; account_number: string | null; review_state: 'to_review' | 'reviewed' }>
    | null
}

// Explicit column list: no raw_payload, no pickup_tz / pickup_tz_source, no passenger data (T-95-19).
const GNET_INFO_SELECT =
  'booking_id, requested_vehicle_type, mapped_vehicle_class, mapping_exact, price_calc_state, ' +
  'partner:gnet_partners(id, name, account_number, review_state)'

/**
 * Adds `gnet` to every booking_source 'gnet' row with one query for the whole list. Site and manual rows are returned
 * untouched. Display enrichment must never break the list: on any failure the rows come back unchanged and the log
 * carries the error message only.
 */
export async function attachGnetInfo<T extends { id: string; booking_source?: string | null }>(
  rows: T[],
): Promise<Array<T & { gnet?: AdminBookingGnet }>> {
  const ids = rows.filter((row) => row.booking_source === 'gnet').map((row) => row.id)
  if (ids.length === 0) return rows

  let data: GnetRow[] | null
  try {
    const supabase = createSupabaseServiceClient()
    const res = await supabase.from('gnet_bookings').select(GNET_INFO_SELECT).in('booking_id', ids)
    if (res.error) {
      console.error(`[gnet-booking-info] read failed: ${res.error.message}`)
      return rows
    }
    data = (res.data as unknown as GnetRow[] | null) ?? []
  } catch (err) {
    console.error(`[gnet-booking-info] read failed: ${err instanceof Error ? err.message : 'unknown'}`)
    return rows
  }

  const byBooking = new Map<string, AdminBookingGnet>()
  for (const r of data) {
    const p = Array.isArray(r.partner) ? (r.partner[0] ?? null) : r.partner
    byBooking.set(r.booking_id, {
      requested_vehicle_type: r.requested_vehicle_type ?? null,
      mapped_vehicle_class: r.mapped_vehicle_class ?? null,
      mapping_exact: r.mapping_exact ?? null,
      price_calc_state: r.price_calc_state ?? null,
      partner: p
        ? {
            id: p.id,
            name: p.name,
            account_number: p.account_number ?? null,
            review_state: p.review_state,
            is_service_record: p.account_number === null || p.account_number === undefined,
          }
        : null,
    })
  }

  return rows.map((row) => {
    const gnet = byBooking.get(row.id)
    return gnet ? { ...row, gnet } : row
  })
}
