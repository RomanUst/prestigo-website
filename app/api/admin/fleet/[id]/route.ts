// Edit, link default drivers, switch on and switch off one fleet vehicle (Phase 98, plan 98-06; D-01, D-03, D-05).
// Order of every step: body cap, admin guard, id 400, JSON 400, schema 422, 404, business refusal 422.
// CSRF (Origin) is enforced for /api/admin by middleware; the destructive switch-off also needs `confirm: true`.
// Nothing here touches the GNet push engine (D-05). Logs carry ids and fixed codes only.

import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
import { FLEET_VEHICLE_COLUMNS, type FleetVehicleRow } from '@/lib/fleet'
import { fleetVehiclePatchSchema } from '@/lib/fleet-admin-schemas'
import { notifyReleasedDrivers, parseReleasedTrips } from '@/lib/fleet-release-notify'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const idSchema = z.string().uuid()

type DefaultFor = { id: string; name: string }

async function guard(): Promise<{ userId: string | null } | NextResponse> {
  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return { userId: user?.id ?? null }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const tooBig = enforceMaxBody(request, 5_000)
  if (tooBig) return tooBig

  const auth = await guard()
  if (auth instanceof NextResponse) return auth

  const id = idSchema.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid vehicle id' }, { status: 400 })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = fleetVehiclePatchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', details: parsed.error.flatten() }, { status: 422 })
  }
  const { default_driver_ids, confirm, active, ...edits } = parsed.data

  const supabase = createSupabaseServiceClient()
  const { data: current, error: readError } = await supabase
    .from('fleet_vehicles')
    .select(FLEET_VEHICLE_COLUMNS)
    .eq('id', id.data)
    .maybeSingle()
  if (readError) {
    console.error(`[admin/fleet.PATCH] read failed vehicle=${id.data}`)
    return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  }
  if (!current) return NextResponse.json({ error: 'Vehicle not found' }, { status: 404 })
  const vehicle = current as unknown as FleetVehicleRow

  // -- switch off: a request of its own, confirmed by the office after the preview (D-05) ------------------------------
  if (active === false) {
    if (confirm !== true) return NextResponse.json({ error: 'confirm_required' }, { status: 422 })

    // One transaction in the database: every not-yet-started trip loses driver and vehicle, defaults are cleared, the
    // vehicle goes inactive. An error rolls the whole step back, so nothing changed.
    const { data: outcome, error: rpcError } = await supabase.rpc('fleet_deactivate_vehicle', {
      p_vehicle_id: id.data,
      p_actor_id: auth.userId ?? 'admin',
    })
    if (rpcError) {
      console.error(`[admin/fleet.PATCH] switch-off failed vehicle=${id.data}`)
      return NextResponse.json({ error: 'switch_off_failed' }, { status: 409 })
    }
    const result = (outcome ?? {}) as {
      status?: unknown
      released?: unknown
      started?: unknown
      cleared_defaults?: unknown
    }
    if (result.status === 'already_off') {
      return NextResponse.json({ ok: true, released: 0, started: [], clearedDefaults: 0 })
    }
    if (result.status === 'refused') return NextResponse.json({ error: 'Vehicle not found' }, { status: 404 })
    if (result.status !== 'switched_off') {
      console.error(`[admin/fleet.PATCH] switch-off unexpected answer vehicle=${id.data}`)
      return NextResponse.json({ error: 'switch_off_failed' }, { status: 409 })
    }

    const released = parseReleasedTrips(result.released)
    const started = Array.isArray(result.started)
      ? (result.started as Array<{ booking_reference?: unknown }>)
          .map((s) => (typeof s?.booking_reference === 'string' ? s.booking_reference : ''))
          .filter(Boolean)
      : []
    const cleared = Number(result.cleared_defaults)

    // The notices go out after the answer; a failing notifier never changes it (D-05).
    const operatorId = auth.userId
    after(async () => {
      try {
        await notifyReleasedDrivers(released, operatorId)
      } catch {
        console.error(`[admin/fleet.PATCH] release notices failed vehicle=${id.data}`)
      }
    })

    return NextResponse.json({
      ok: true,
      released: released.length,
      started,
      clearedDefaults: Number.isFinite(cleared) ? cleared : 0,
    })
  }

  // -- class lock: a vehicle on a future or running trip keeps its class (D-07 was checked when it was assigned) ---------
  if (edits.vehicle_class !== undefined && edits.vehicle_class !== vehicle.vehicle_class) {
    const { data: preview, error: previewError } = await supabase.rpc('fleet_vehicle_trips', { p_vehicle_id: id.data })
    if (previewError) {
      console.error(`[admin/fleet.PATCH] trip preview failed vehicle=${id.data}`)
      return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
    }
    const p = (preview ?? {}) as { trips?: unknown[]; started?: unknown[] }
    if ((p.trips?.length ?? 0) > 0 || (p.started?.length ?? 0) > 0) {
      return NextResponse.json({ error: 'class_locked' }, { status: 422 })
    }
  }

  const driverIds = default_driver_ids === undefined ? undefined : [...new Set(default_driver_ids)]
  const switchingOn = active === true
  if (driverIds && driverIds.length > 0 && !vehicle.active && !switchingOn) {
    return NextResponse.json({ error: 'vehicle_inactive' }, { status: 422 })
  }

  // -- field edits and switch on ----------------------------------------------------------------------------------------
  const update: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(edits)) {
    if (value !== undefined) update[key] = value
  }
  if (switchingOn) update.active = true

  let saved = vehicle
  if (Object.keys(update).length > 0) {
    const { data: updated, error: updateError } = await supabase
      .from('fleet_vehicles')
      .update(update)
      .eq('id', id.data)
      .select(FLEET_VEHICLE_COLUMNS)
      .single()
    if (updateError || !updated) {
      if (updateError?.code === '23505') return NextResponse.json({ error: 'duplicate_plate' }, { status: 409 })
      console.error(`[admin/fleet.PATCH] update failed vehicle=${id.data}`)
      return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
    }
    saved = updated as unknown as FleetVehicleRow
  }

  // -- default drivers: the list replaces the set of drivers whose default is this vehicle (D-01) ----------------------
  if (driverIds !== undefined) {
    const clear = supabase.from('drivers').update({ default_vehicle_id: null }).eq('default_vehicle_id', id.data)
    const { error: clearError } = driverIds.length > 0 ? await clear.not('id', 'in', `(${driverIds.join(',')})`) : await clear
    if (clearError) {
      console.error(`[admin/fleet.PATCH] default clear failed vehicle=${id.data}`)
      return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
    }
    if (driverIds.length > 0) {
      const { error: setError } = await supabase
        .from('drivers')
        .update({ default_vehicle_id: id.data })
        .in('id', driverIds)
      if (setError) {
        console.error(`[admin/fleet.PATCH] default set failed vehicle=${id.data}`)
        return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
      }
    }
  }

  const { data: defaults, error: defaultsError } = await supabase
    .from('drivers')
    .select('id, name')
    .eq('default_vehicle_id', id.data)
  if (defaultsError) console.error(`[admin/fleet.PATCH] defaults read failed vehicle=${id.data}`)
  const defaultFor = ((defaults ?? []) as DefaultFor[])
    .map((d) => ({ id: d.id, name: d.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))

  return NextResponse.json({ vehicle: saved, defaultFor })
}
