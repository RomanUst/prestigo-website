// The switch-off preview of one fleet vehicle (Phase 98, plan 98-06; D-05): which trips would lose driver and vehicle,
// which are already under way and stay as they are, and which drivers have the vehicle as their default. Read only; the
// office reads this list before it confirms the switch-off. Source: rpc fleet_vehicle_trips (migration 113).

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const idSchema = z.string().uuid()

type PreviewTrip = {
  booking_id?: string
  booking_reference?: string
  pickup_date?: string
  pickup_time?: string
  driver_name?: string | null
  booking_source?: string | null
  result?: string
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user, error: authError } = await getAdminUser()
  if (authError === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (authError === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  void user

  const id = idSchema.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid vehicle id' }, { status: 400 })

  const supabase = createSupabaseServiceClient()
  const { data, error } = await supabase.rpc('fleet_vehicle_trips', { p_vehicle_id: id.data })
  if (error) {
    console.error(`[admin/fleet/trips.GET] preview failed vehicle=${id.data}`)
    return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  }
  const raw = (data ?? {}) as { trips?: PreviewTrip[]; started?: PreviewTrip[]; default_drivers?: Array<{ name?: string }> }

  return NextResponse.json({
    trips: (raw.trips ?? []).map((t) => ({
      bookingId: t.booking_id ?? '',
      reference: t.booking_reference ?? '',
      pickupDate: t.pickup_date ?? '',
      pickupTime: t.pickup_time ?? '',
      driverName: t.driver_name ?? null,
      source: t.booking_source === 'gnet' ? 'gnet' : 'site',
      result: t.result ?? 'status_unchanged',
    })),
    started: (raw.started ?? []).map((t) => t.booking_reference ?? '').filter(Boolean),
    defaultDrivers: (raw.default_drivers ?? []).map((d) => d.name ?? '').filter(Boolean),
  })
}
