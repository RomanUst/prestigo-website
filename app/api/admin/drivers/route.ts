import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { loadDriverDeletionRequests } from '@/lib/driver-deletion'
import { enforceMaxBody, safeString, safeEmail } from '@/lib/request-guards'

const driverCreateSchema = z.object({
  name: safeString(200).min(1),
  email: safeEmail(200),
  phone: safeString(200).optional(),
  // Phase 98 (D-01, D-02): the driver's usual car is a fleet vehicle, not free text.
  default_vehicle_id: z.string().uuid().nullable().optional(),
  // Phase 100 (D-08): the Test driver mark. A new driver holds no trip, so creating one needs no trip check.
  is_test: z.boolean().optional(),
})

export async function GET(_request: Request) {
  const { error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const supabase = createSupabaseServiceClient()
  const { data, error: dbError } = await supabase
    .from('drivers')
    .select('*')
    .order('created_at', { ascending: false })

  if (dbError) return NextResponse.json({ error: 'DB read failed' }, { status: 500 })

  // Phase 105 (plan 105-13): who asked in the app to have his account deleted. The list is shown without the marks when
  // they cannot be read; the office has the mail as well.
  const requests = await loadDriverDeletionRequests(supabase)
  if (!requests) console.error('[admin/drivers] deletion requests not read')
  return NextResponse.json({
    // A deleted driver (migration 128) is a row without a person, kept for the past rides only.
    data: (data ?? []).filter((driver) => !driver.deleted_at).map((driver) => {
      const at = requests?.get(driver.id)
      return at ? { ...driver, deletion_requested_at: at } : driver
    }),
  })
}

export async function POST(request: Request) {
  const tooBig = enforceMaxBody(request, 50_000)
  if (tooBig) return tooBig

  const { error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const body = await request.json()
  const parsed = driverCreateSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid payload', issues: parsed.error.issues },
      { status: 400 }
    )
  }

  const supabase = createSupabaseServiceClient()

  // A default vehicle must exist and be switched on (T-98-18).
  const defaultVehicleId = parsed.data.default_vehicle_id ?? null
  if (defaultVehicleId) {
    const { data: vehicle, error: vehicleError } = await supabase
      .from('fleet_vehicles')
      .select('id, active')
      .eq('id', defaultVehicleId)
      .maybeSingle()
    if (vehicleError) return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
    if (!vehicle) return NextResponse.json({ error: 'vehicle_not_found' }, { status: 422 })
    if (vehicle.active !== true) return NextResponse.json({ error: 'vehicle_inactive' }, { status: 422 })
  }

  const { data, error: dbError } = await supabase
    .from('drivers')
    .insert({
      name: parsed.data.name,
      email: parsed.data.email,
      phone: parsed.data.phone ?? '',   // NOT NULL in schema — send '' when omitted (Pitfall 5)
      default_vehicle_id: defaultVehicleId,
      // drivers.is_test exists only after migration 121, so the key is left out unless the office asked for it.
      ...(parsed.data.is_test === true ? { is_test: true } : {}),
    })
    .select()

  if (dbError) return NextResponse.json({ error: 'DB insert failed' }, { status: 500 })
  return NextResponse.json({ data }, { status: 201 })
}
