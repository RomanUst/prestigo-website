// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { latestFunctionBody, loadMigration } from './helpers/latest-migration'

// Phase 98, plan 98-01: comment-stripped text contract of migration 113 (fleet_vehicle_assignment).
// It adds the default vehicle on the driver card, the release marker on assignments, the free-minute pair for paid
// pickup waiting, the hardening of the writer-less fleet_vehicles table, the calendar trigger that follows a vehicle
// change, and the switch-off rules of D-05 as one transaction (trip set, preview, deactivate).
// Nothing here touches a database; the live proof is the rolled-back smoke 98-01-smoke-113.sql (run by plan 98-17).

// A missing file or function yields '' so every assertion fails on its expectation instead of crashing the suite.
function tryLoad(name: string): string {
  try {
    return loadMigration(name)
  } catch {
    return ''
  }
}

function tryBody(name: string): string {
  try {
    return latestFunctionBody(name)
  } catch {
    return ''
  }
}

const norm = (t: string) => t.replace(/\s+/g, ' ').trim()

const m113 = tryLoad('113_fleet_vehicle_assignment.sql')

describe('113: scope of the file', () => {
  it('exists and is not trivially small', () => {
    expect(m113.length).toBeGreaterThan(2000)
  })

  it('copies nothing from the old free-text driver fields (D-04)', () => {
    expect(m113).not.toContain('vehicle_info')
    expect(m113).not.toContain('vehicle_plate')
    expect(m113).not.toMatch(/INSERT\s+INTO\s+public\.fleet_vehicles/i)
  })

  it('uses TEXT + CHECK, never an ENUM type', () => {
    expect(m113).not.toMatch(/CREATE\s+TYPE/i)
  })

  it('does not redefine functions that belong to other migrations', () => {
    const names = [...m113.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])
    expect(names.sort()).toEqual(['fleet_deactivate_vehicle', 'fleet_vehicle_trip_set', 'fleet_vehicle_trips'])
  })

  it('makes every new function SECURITY DEFINER with an empty search_path and revokes PUBLIC, anon, authenticated', () => {
    for (const [n, sig] of [
      ['fleet_vehicle_trip_set', 'fleet_vehicle_trip_set(uuid)'],
      ['fleet_vehicle_trips', 'fleet_vehicle_trips(uuid)'],
      ['fleet_deactivate_vehicle', 'fleet_deactivate_vehicle(uuid, text)'],
    ]) {
      const body = tryBody(n)
      expect(body.length, n).toBeGreaterThan(200)
      expect(body, n).toContain('SECURITY DEFINER')
      expect(body, n).toContain("SET search_path = ''")
      expect(m113, n).toContain(`REVOKE EXECUTE ON FUNCTION public.${sig} FROM PUBLIC, anon, authenticated;`)
    }
  })

  it('grants the two callable functions to service_role only; the trip-set helper has no GRANT line', () => {
    expect(m113).toContain('GRANT EXECUTE ON FUNCTION public.fleet_vehicle_trips(uuid) TO service_role;')
    expect(m113).toContain('GRANT EXECUTE ON FUNCTION public.fleet_deactivate_vehicle(uuid, text) TO service_role;')
    expect(m113).not.toMatch(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.fleet_vehicle_trip_set/i)
  })
})

describe('113 task 1: columns', () => {
  it('adds drivers.default_vehicle_id referencing fleet_vehicles ON DELETE SET NULL, with an index', () => {
    expect(norm(m113)).toContain(
      'ADD COLUMN IF NOT EXISTS default_vehicle_id uuid REFERENCES public.fleet_vehicles(id) ON DELETE SET NULL',
    )
    expect(norm(m113)).toMatch(
      /CREATE INDEX IF NOT EXISTS drivers_default_vehicle_id_idx ON public\.drivers \(default_vehicle_id\)/,
    )
    expect(norm(m113)).toMatch(/ALTER TABLE public\.drivers ADD COLUMN IF NOT EXISTS default_vehicle_id/)
  })

  it('adds driver_assignments.released_at as a nullable timestamptz', () => {
    expect(norm(m113)).toMatch(/ALTER TABLE public\.driver_assignments ADD COLUMN IF NOT EXISTS released_at timestamptz;/)
  })
})

describe('113 task 1: fleet_vehicle_trip_set', () => {
  const body = tryBody('fleet_vehicle_trip_set')
  const flat = norm(body)

  it('has the contract signature and result columns', () => {
    expect(flat).toContain(
      'fleet_vehicle_trip_set(p_vehicle_id uuid) RETURNS TABLE ( booking_id uuid, assignment_id uuid, driver_id uuid, booking_status text, started boolean )',
    )
    expect(body).toContain('STABLE')
  })

  it('takes the newest live assignment per booking (DISTINCT ON, newest first, not declined, not released)', () => {
    expect(flat).toContain('DISTINCT ON (a.booking_id)')
    expect(flat).toContain('ORDER BY a.booking_id, a.created_at DESC, a.id DESC')
    expect(flat).toContain("a.status <> 'declined'")
    expect(flat).toContain('a.released_at IS NULL')
  })

  it('keeps rows that carry the vehicle and whose booking is not terminal, and flags started trips', () => {
    expect(flat).toContain('n.vehicle_id = p_vehicle_id')
    expect(flat).toContain("b.status NOT IN ('completed', 'cancelled', 'no_show')")
    expect(flat).toContain("b.status IN ('en_route', 'on_location', 'on_board')")
  })

  it('is revoked from every API role and never granted (internal helper)', () => {
    expect(m113).toContain(
      'REVOKE EXECUTE ON FUNCTION public.fleet_vehicle_trip_set(uuid) FROM PUBLIC, anon, authenticated;',
    )
    expect(m113).toContain('REVOKE EXECUTE ON FUNCTION public.fleet_vehicle_trip_set(uuid) FROM service_role;')
  })
})

describe('113 task 1: fleet_vehicle_trips (preview)', () => {
  const body = tryBody('fleet_vehicle_trips')
  const flat = norm(body)

  it('has the contract signature and returns jsonb', () => {
    expect(flat).toContain('fleet_vehicle_trips(p_vehicle_id uuid)')
    expect(body).toContain('RETURNS jsonb')
    expect(body).toContain('STABLE')
  })

  it('builds the preview shape from the shared trip set', () => {
    expect(flat).toContain('public.fleet_vehicle_trip_set(p_vehicle_id)')
    for (const key of [
      'trips',
      'started',
      'default_drivers',
      'booking_id',
      'booking_reference',
      'pickup_date',
      'pickup_time',
      'booking_source',
      'booking_status',
      'assignment_id',
      'driver_id',
      'driver_name',
      'result',
    ]) {
      expect(body, key).toContain(`'${key}'`)
    }
  })

  it('maps assigned to back_to_confirmed and every other not-started status to status_unchanged', () => {
    expect(flat).toMatch(/CASE WHEN t\.booking_status = 'assigned' THEN 'back_to_confirmed' ELSE 'status_unchanged' END/)
  })

  it('never returns NULL arrays and orders trips by pickup date, time and reference', () => {
    expect(body).toContain("'[]'::jsonb")
    expect(body).toContain('COALESCE(jsonb_agg(')
    expect(flat).toContain('ORDER BY b.pickup_date, b.pickup_time, b.booking_reference')
  })

  it('lists the drivers whose default the vehicle is, ordered by name', () => {
    expect(flat).toContain('d.default_vehicle_id = p_vehicle_id')
    expect(flat).toContain('ORDER BY d.name')
  })

  it('is granted to service_role', () => {
    expect(m113).toContain('GRANT EXECUTE ON FUNCTION public.fleet_vehicle_trips(uuid) TO service_role;')
  })
})

describe('113 task 1: fleet_deactivate_vehicle (D-05)', () => {
  const body = tryBody('fleet_deactivate_vehicle')
  const flat = norm(body)

  it('has the contract signature and returns jsonb', () => {
    expect(flat).toContain('fleet_deactivate_vehicle(p_vehicle_id uuid, p_actor_id text)')
    expect(body).toContain('RETURNS jsonb')
  })

  it('locks the vehicle row FOR UPDATE first and answers not_found / already_off', () => {
    expect(flat).toMatch(/FROM public\.fleet_vehicles v WHERE v\.id = p_vehicle_id FOR UPDATE/)
    expect(body).toContain("'not_found'")
    expect(body).toContain("'already_off'")
    expect(body).toContain("'switched_off'")
    expect(body).toContain("'refused'")
  })

  it('walks the same trip set the preview lists and locks each booking FOR UPDATE', () => {
    expect(body).toContain('public.fleet_vehicle_trip_set(p_vehicle_id)')
    expect(flat).toMatch(/FROM public\.bookings b WHERE b\.id = [\w.]+ FOR UPDATE/)
  })

  it('steps an assigned booking back to confirmed through advance_booking_status, clearing the driver', () => {
    expect(flat).toContain(
      "public.advance_booking_status( r.booking_id, 'assigned', 'confirmed', 'admin', p_actor_id, 'fleet_vehicle_off', jsonb_build_object('driver_id', NULL) )",
    )
    expect(body).toContain("'back_to_confirmed'")
  })

  it('rolls everything back when the compare-and-set did not apply', () => {
    expect(flat).toMatch(/COALESCE\(\(v_adv ->> 'applied'\)::boolean, false\) IS NOT TRUE THEN RAISE EXCEPTION/)
  })

  it('leaves the status of other not-yet-started trips alone and only clears their driver', () => {
    expect(body).toContain("'status_unchanged'")
    expect(flat).toMatch(/UPDATE public\.bookings SET driver_id = NULL WHERE id = [\w.]+ AND driver_id IS NOT NULL/)
  })

  it('declines the assignment and stamps released_at', () => {
    expect(flat).toMatch(/UPDATE public\.driver_assignments SET status = 'declined', released_at = now\(\) WHERE id = /)
  })

  it('leaves started trips untouched and reports them', () => {
    expect(flat).toContain("v_status IN ('en_route', 'on_location', 'on_board')")
    expect(flat).toMatch(/v_status IN \('completed', 'cancelled', 'no_show'\)/)
  })

  it('clears every default on the vehicle and switches it off', () => {
    expect(flat).toMatch(/UPDATE public\.drivers SET default_vehicle_id = NULL WHERE default_vehicle_id = p_vehicle_id/)
    expect(body).toContain('GET DIAGNOSTICS')
    expect(flat).toMatch(/UPDATE public\.fleet_vehicles SET active = false WHERE id = p_vehicle_id/)
    expect(body).toContain("'cleared_defaults'")
  })

  it('returns the released rows the UI reads', () => {
    for (const key of [
      'released',
      'started',
      'reason',
      'booking_id',
      'booking_reference',
      'assignment_id',
      'driver_id',
      'previous_status',
      'result',
      'pickup_date',
      'pickup_time',
    ]) {
      expect(body, key).toContain(`'${key}'`)
    }
  })

  it('never plans or writes anything toward GNet (D-05, 97 D-05)', () => {
    expect(body).not.toContain('gnet_status_pushes')
    expect(body).not.toContain('gnet_push_plan')
    expect(body).not.toContain('gnet_bookings')
    expect(body).not.toContain('gnet_exchange_log')
  })

  it('does not write bookings.status directly (only advance_booking_status does)', () => {
    expect(flat).not.toMatch(/UPDATE public\.bookings SET status/)
    expect(flat).not.toMatch(/UPDATE public\.bookings SET [^;]*\bstatus =/)
  })

  it('is granted to service_role', () => {
    expect(m113).toContain('GRANT EXECUTE ON FUNCTION public.fleet_deactivate_vehicle(uuid, text) TO service_role;')
  })
})

describe('113 task 2: free-minute settings pair (D-18, D-27)', () => {
  const flat = norm(m113)

  it('adds the city and airport free minutes with their defaults and named range checks', () => {
    expect(flat).toContain('ADD COLUMN IF NOT EXISTS pickup_free_wait_city_min integer NOT NULL DEFAULT 15')
    expect(flat).toContain('ADD COLUMN IF NOT EXISTS pickup_free_wait_airport_min integer NOT NULL DEFAULT 60')
    expect(flat).toContain('CONSTRAINT pricing_globals_pickup_free_wait_city_min_range')
    expect(flat).toContain('CHECK (pickup_free_wait_city_min >= 0 AND pickup_free_wait_city_min <= 240)')
    expect(flat).toContain('CONSTRAINT pricing_globals_pickup_free_wait_airport_min_range')
    expect(flat).toContain('CHECK (pickup_free_wait_airport_min >= 0 AND pickup_free_wait_airport_min <= 240)')
  })

  it('keeps the airport value at or above the city value, guarded so a re-apply is harmless', () => {
    expect(flat).toContain("conname = 'pricing_globals_pickup_free_wait_order'")
    expect(flat).toContain(
      'ADD CONSTRAINT pricing_globals_pickup_free_wait_order CHECK (pickup_free_wait_airport_min >= pickup_free_wait_city_min)',
    )
  })

  it('does not alter the no-show wait columns', () => {
    const alters = m113.match(/ALTER TABLE public\.pricing_globals[\s\S]*?;/g) ?? []
    expect(alters.length).toBeGreaterThanOrEqual(1)
    for (const a of alters) expect(a).not.toContain('noshow_wait')
    expect(m113).not.toContain('noshow_wait')
  })
})

describe('113 task 2: fleet_vehicles hardening (STAT-05)', () => {
  const flat = norm(m113)

  it('refuses to continue on classless rows, otherwise makes vehicle_class NOT NULL', () => {
    expect(flat).toContain("RAISE EXCEPTION 'migration 113: fleet_vehicles has rows without a class'")
    expect(flat).toContain('WHERE vehicle_class IS NULL')
    expect(flat).toContain('ALTER TABLE public.fleet_vehicles ALTER COLUMN vehicle_class SET NOT NULL')
  })

  it('adds the plate format check, guarded by pg_constraint', () => {
    expect(flat).toContain("conname = 'fleet_vehicles_plate_format_check'")
    expect(flat).toContain("CHECK (plate ~ '^[A-Z0-9][A-Z0-9 -]{0,15}$')")
  })

  it('adds a unique index on the normalised plate and leaves the original plate key alone', () => {
    expect(flat).toContain(
      "CREATE UNIQUE INDEX IF NOT EXISTS fleet_vehicles_plate_norm_key ON public.fleet_vehicles (upper(regexp_replace(btrim(plate), '\\s+', ' ', 'g')))",
    )
    expect(m113).not.toContain('fleet_vehicles_plate_key')
  })
})

describe('113 task 2: calendar trigger (RESEARCH R10)', () => {
  const flat = norm(m113)

  it('re-creates driver_assignments_gcal_sync to fire on status, vehicle_id and released_at', () => {
    expect(flat).toContain('DROP TRIGGER IF EXISTS driver_assignments_gcal_sync ON public.driver_assignments;')
    expect(flat).toContain(
      'CREATE TRIGGER driver_assignments_gcal_sync AFTER INSERT OR UPDATE OF status, vehicle_id, released_at ON public.driver_assignments FOR EACH ROW EXECUTE FUNCTION public.notify_assignment_gcal_sync();',
    )
  })

  it('does not redefine the trigger function', () => {
    expect(m113).not.toContain('FUNCTION public.notify_assignment_gcal_sync() RETURNS')
    expect(m113).not.toMatch(/CREATE OR REPLACE FUNCTION public\.notify_assignment_gcal_sync/)
  })
})
