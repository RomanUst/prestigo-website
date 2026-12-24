-- Migration 113: fleet_vehicle_assignment
-- Phase 98 (plan 98-01; STAT-05, STAT-06) - the database side of the fleet directory and the vehicle on the trip.
-- Decisions: D-01 (default vehicle per driver), D-04 (nothing is copied from the old free-text driver fields),
-- D-05 (switching a vehicle off releases its trips in one transaction), D-18 and D-27 (paid pickup waiting has its own
-- pair of free minutes), D-28 (this is migration 113; 111 and 112 are live and are not edited).
--
-- Schema FILE only - applied LIVE by the orchestrator through the Supabase MCP (plan 98-17), with the rolled-back smoke
-- 98-01-smoke-113.sql run right after.
-- Additive for the deployed code: new nullable or defaulted columns and new functions only; the one tightening (vehicle
-- class NOT NULL, plate format) lands on a table that has no writer yet, so the live row count is expected to be 0 and
-- the DO block below refuses to run when it is not. No text is copied from drivers.vehicle_info or
-- drivers.vehicle_plate into fleet_vehicles (D-04): the fleet starts empty and is filled by hand.
--
-- What this file adds:
--   1. drivers.default_vehicle_id        one optional default vehicle per driver (many drivers may share one vehicle)
--   2. driver_assignments.released_at    marks an assignment taken away because its vehicle was switched off
--   3. fleet_vehicle_trip_set(uuid)      internal helper: the trips a vehicle is on, shared by the preview and the release
--   4. fleet_vehicle_trips(uuid)         preview shown before the office confirms a switch-off
--   5. fleet_deactivate_vehicle(uuid, text)   the switch-off, one transaction, nothing sent to GNet
--   6. pricing_globals pickup free minutes (own pair, separate from the no-show pair)
--   7. fleet_vehicles hardening          class NOT NULL, plate format, normalised unique plate
--   8. driver_assignments_gcal_sync      the calendar follows a vehicle-only change
--
-- Rules kept here: TEXT + CHECK, never ENUM; every object name is schema qualified; SECURITY DEFINER functions set an
-- empty search_path and are executable by service_role only (REVOKE FROM PUBLIC, anon, authenticated after every CREATE
-- OR REPLACE: a re-created definer function gets PUBLIC EXECUTE again).

-- == 1. drivers.default_vehicle_id ====================================================================================
-- D-01: a driver has at most one default vehicle; one vehicle may be the default of several drivers. Deleting a vehicle
-- clears the default; switching one off clears it through fleet_deactivate_vehicle (section 5).
ALTER TABLE public.drivers
  ADD COLUMN IF NOT EXISTS default_vehicle_id uuid REFERENCES public.fleet_vehicles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS drivers_default_vehicle_id_idx
  ON public.drivers (default_vehicle_id);

-- == 2. driver_assignments.released_at ================================================================================
-- Set together with status 'declined' when a switched-off vehicle takes the assignment away. The row keeps its
-- vehicle_id as history (finished and released rows still show the car).
ALTER TABLE public.driver_assignments
  ADD COLUMN IF NOT EXISTS released_at timestamptz;

-- == 3. fleet_vehicle_trip_set: the trips a vehicle is on =============================================================
-- One row per booking whose NEWEST live assignment (not declined, not released) carries the vehicle and whose booking is
-- not finished. started = the trip is already under way (en_route, on_location, on_board): flagged, never released.
-- Internal helper of the two definer functions below: callable by nobody but its owner, so there is no GRANT line.
CREATE OR REPLACE FUNCTION public.fleet_vehicle_trip_set(p_vehicle_id uuid)
RETURNS TABLE (
  booking_id     uuid,
  assignment_id  uuid,
  driver_id      uuid,
  booking_status text,
  started        boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH newest AS (
    SELECT DISTINCT ON (a.booking_id)
           a.booking_id AS booking_id,
           a.id         AS assignment_id,
           a.driver_id  AS driver_id,
           a.vehicle_id AS vehicle_id
      FROM public.driver_assignments a
     WHERE a.status <> 'declined'
       AND a.released_at IS NULL
     ORDER BY a.booking_id, a.created_at DESC, a.id DESC
  )
  SELECT n.booking_id,
         n.assignment_id,
         n.driver_id,
         b.status,
         b.status IN ('en_route', 'on_location', 'on_board')
    FROM newest n
    JOIN public.bookings b ON b.id = n.booking_id
   WHERE n.vehicle_id = p_vehicle_id
     AND b.status NOT IN ('completed', 'cancelled', 'no_show');
$$;

REVOKE EXECUTE ON FUNCTION public.fleet_vehicle_trip_set(uuid) FROM PUBLIC, anon, authenticated;
-- Supabase default privileges also hand EXECUTE to service_role on every new public function; the helper is called
-- only by the two definer functions below (which run as its owner), so service_role loses it too.
REVOKE EXECUTE ON FUNCTION public.fleet_vehicle_trip_set(uuid) FROM service_role;

-- == 4. fleet_vehicle_trips: preview before a switch-off ==============================================================
-- {trips: [...], started: [...], default_drivers: [...]}. A trip that is not yet under way is listed with the result the
-- release will give it: back_to_confirmed (it was assigned) or status_unchanged (any other not-yet-started status).
-- Always arrays, never NULL, also for an unknown or unused vehicle.
CREATE OR REPLACE FUNCTION public.fleet_vehicle_trips(p_vehicle_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_trips    jsonb;
  v_started  jsonb;
  v_defaults jsonb;
BEGIN
  SELECT COALESCE(jsonb_agg(
           jsonb_build_object(
             'booking_id',        t.booking_id,
             'booking_reference', b.booking_reference,
             'pickup_date',       b.pickup_date,
             'pickup_time',       b.pickup_time,
             'booking_source',    b.booking_source,
             'booking_status',    t.booking_status,
             'assignment_id',     t.assignment_id,
             'driver_id',         t.driver_id,
             'driver_name',       d.name,
             'result',            CASE WHEN t.booking_status = 'assigned' THEN 'back_to_confirmed' ELSE 'status_unchanged' END
           )
           ORDER BY b.pickup_date, b.pickup_time, b.booking_reference
         ), '[]'::jsonb)
    INTO v_trips
    FROM public.fleet_vehicle_trip_set(p_vehicle_id) t
    JOIN public.bookings b ON b.id = t.booking_id
    LEFT JOIN public.drivers d ON d.id = t.driver_id
   WHERE NOT t.started;

  SELECT COALESCE(jsonb_agg(
           jsonb_build_object(
             'booking_id',        t.booking_id,
             'booking_reference', b.booking_reference
           )
           ORDER BY b.pickup_date, b.pickup_time, b.booking_reference
         ), '[]'::jsonb)
    INTO v_started
    FROM public.fleet_vehicle_trip_set(p_vehicle_id) t
    JOIN public.bookings b ON b.id = t.booking_id
   WHERE t.started;

  SELECT COALESCE(jsonb_agg(
           jsonb_build_object('id', d.id, 'name', d.name)
           ORDER BY d.name
         ), '[]'::jsonb)
    INTO v_defaults
    FROM public.drivers d
   WHERE d.default_vehicle_id = p_vehicle_id;

  RETURN jsonb_build_object(
    'trips',           v_trips,
    'started',         v_started,
    'default_drivers', v_defaults
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fleet_vehicle_trips(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fleet_vehicle_trips(uuid) TO service_role;

-- == 5. fleet_deactivate_vehicle: the switch-off, one transaction =====================================================
-- D-05: every not-yet-started trip of the set loses driver AND vehicle (assignment declined + released_at, and
-- bookings.driver_id cleared). A booking that was assigned steps back to confirmed through advance_booking_status (source
-- fleet_vehicle_off, so the status log names the actor and the reason); pending, unpaid and confirmed bookings keep their
-- status. Started trips are listed and left alone. Every driver default on the vehicle is cleared and the vehicle becomes
-- inactive. A compare-and-set that did not apply raises, which rolls the whole switch-off back: the office never sees a
-- half result. Nothing here plans or sends anything to GNet (D-05): the next assignment sends the new chauffeur and
-- vehicle, and gnet_status_pushes, gnet_bookings and gnet_push_plan are not touched.
-- Answer: {status: 'switched_off' | 'already_off' | 'refused', reason, released: [...], started: [...], cleared_defaults}.
CREATE OR REPLACE FUNCTION public.fleet_deactivate_vehicle(p_vehicle_id uuid, p_actor_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_active   boolean;
  r          record;
  v_row      public.bookings;
  v_status   text;
  v_adv      jsonb;
  v_result   text;
  v_live     boolean;
  v_released jsonb := '[]'::jsonb;
  v_started  jsonb := '[]'::jsonb;
  v_cleared  integer := 0;
BEGIN
  SELECT v.active INTO v_active
    FROM public.fleet_vehicles v
   WHERE v.id = p_vehicle_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'status', 'refused', 'reason', 'not_found',
      'released', '[]'::jsonb, 'started', '[]'::jsonb, 'cleared_defaults', 0
    );
  END IF;
  IF v_active IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'status', 'already_off', 'reason', NULL,
      'released', '[]'::jsonb, 'started', '[]'::jsonb, 'cleared_defaults', 0
    );
  END IF;

  FOR r IN
    SELECT t.booking_id, t.assignment_id, t.driver_id
      FROM public.fleet_vehicle_trip_set(p_vehicle_id) t
     ORDER BY t.booking_id
  LOOP
    SELECT * INTO v_row
      FROM public.bookings b
     WHERE b.id = r.booking_id
       FOR UPDATE;
    v_status := v_row.status;

    -- A trip that finished meanwhile is not ours to release.
    IF v_status IN ('completed', 'cancelled', 'no_show') THEN
      CONTINUE;
    END IF;

    -- A trip that is already under way keeps its driver and vehicle; the office is only told about it.
    IF v_status IN ('en_route', 'on_location', 'on_board') THEN
      v_started := v_started || jsonb_build_array(jsonb_build_object(
        'booking_id', v_row.id,
        'booking_reference', v_row.booking_reference
      ));
      CONTINUE;
    END IF;

    -- The assignment must still be the live one on this vehicle now that the booking is locked (a concurrent reassign
    -- or release between the trip-set snapshot and the lock leaves this trip alone).
    SELECT EXISTS (
      SELECT 1
        FROM public.driver_assignments a
       WHERE a.id = r.assignment_id
         AND a.status <> 'declined'
         AND a.released_at IS NULL
         AND a.vehicle_id = p_vehicle_id
    ) INTO v_live;
    IF NOT v_live THEN
      CONTINUE;
    END IF;

    IF v_status = 'assigned' THEN
      v_adv := public.advance_booking_status(
        r.booking_id, 'assigned', 'confirmed', 'admin', p_actor_id, 'fleet_vehicle_off',
        jsonb_build_object('driver_id', NULL)
      );
      IF COALESCE((v_adv ->> 'applied')::boolean, false) IS NOT TRUE THEN
        RAISE EXCEPTION 'fleet_deactivate_vehicle: booking % changed', r.booking_id;
      END IF;
      v_result := 'back_to_confirmed';
    ELSE
      UPDATE public.bookings SET driver_id = NULL WHERE id = r.booking_id AND driver_id IS NOT NULL;
      v_result := 'status_unchanged';
    END IF;

    UPDATE public.driver_assignments SET status = 'declined', released_at = now() WHERE id = r.assignment_id;

    v_released := v_released || jsonb_build_array(jsonb_build_object(
      'booking_id',        v_row.id,
      'booking_reference', v_row.booking_reference,
      'assignment_id',     r.assignment_id,
      'driver_id',         r.driver_id,
      'previous_status',   v_status,
      'result',            v_result,
      'pickup_date',       v_row.pickup_date,
      'pickup_time',       v_row.pickup_time
    ));
  END LOOP;

  UPDATE public.drivers SET default_vehicle_id = NULL WHERE default_vehicle_id = p_vehicle_id;
  GET DIAGNOSTICS v_cleared = ROW_COUNT;

  UPDATE public.fleet_vehicles SET active = false WHERE id = p_vehicle_id;

  RETURN jsonb_build_object(
    'status',           'switched_off',
    'reason',           NULL,
    'released',         v_released,
    'started',          v_started,
    'cleared_defaults', v_cleared
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fleet_deactivate_vehicle(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fleet_deactivate_vehicle(uuid, text) TO service_role;

-- == 6. pricing_globals: free minutes for paid pickup waiting =========================================================
-- Paid pickup waiting starts after these free minutes, counted from the scheduled pickup time only (D-24). The pair is
-- its own pair, separate from noshow_wait_city_min / noshow_wait_airport_min (D-27, which are left untouched here).
-- Bounds 0..240; the airport value is never below the city value.
ALTER TABLE public.pricing_globals
  ADD COLUMN IF NOT EXISTS pickup_free_wait_city_min integer NOT NULL DEFAULT 15
    CONSTRAINT pricing_globals_pickup_free_wait_city_min_range
    CHECK (pickup_free_wait_city_min >= 0 AND pickup_free_wait_city_min <= 240),
  ADD COLUMN IF NOT EXISTS pickup_free_wait_airport_min integer NOT NULL DEFAULT 60
    CONSTRAINT pricing_globals_pickup_free_wait_airport_min_range
    CHECK (pickup_free_wait_airport_min >= 0 AND pickup_free_wait_airport_min <= 240);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pricing_globals_pickup_free_wait_order') THEN
    ALTER TABLE public.pricing_globals
      ADD CONSTRAINT pricing_globals_pickup_free_wait_order
      CHECK (pickup_free_wait_airport_min >= pickup_free_wait_city_min);
  END IF;
END
$$;

-- == 7. fleet_vehicles hardening ======================================================================================
-- The table has no writer yet, so the live row count is expected to be 0; the DO block refuses to continue when a
-- classless row exists. A plate is upper-case letters, digits, spaces and hyphens (1 to 16 characters), and two plates
-- that differ only by case or spacing collide on the normalised unique index. The original fleet_vehicles_plate_key stays.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.fleet_vehicles WHERE vehicle_class IS NULL) THEN
    RAISE EXCEPTION 'migration 113: fleet_vehicles has rows without a class';
  END IF;
  ALTER TABLE public.fleet_vehicles ALTER COLUMN vehicle_class SET NOT NULL;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fleet_vehicles_plate_format_check') THEN
    ALTER TABLE public.fleet_vehicles
      ADD CONSTRAINT fleet_vehicles_plate_format_check
      CHECK (plate ~ '^[A-Z0-9][A-Z0-9 -]{0,15}$');
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS fleet_vehicles_plate_norm_key
  ON public.fleet_vehicles (upper(regexp_replace(btrim(plate), '\s+', ' ', 'g')));

-- == 8. calendar: a vehicle-only change re-syncs the office calendar ==================================================
-- The trigger of migration 063 fired on a status change only. A vehicle change (or a release) leaves the status alone, so
-- the trigger now also watches vehicle_id and released_at. notify_assignment_gcal_sync() is not redefined.
DROP TRIGGER IF EXISTS driver_assignments_gcal_sync ON public.driver_assignments;
CREATE TRIGGER driver_assignments_gcal_sync
  AFTER INSERT OR UPDATE OF status, vehicle_id, released_at
  ON public.driver_assignments
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_assignment_gcal_sync();
