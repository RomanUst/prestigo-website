-- 128: deleting a driver keeps the rides (Phase 105, owner decision 2026-12-31).
--
-- Until now the office could not delete a driver who had ever accepted a ride: the assignment stays 'accepted' after the
-- ride, and deleting the row would have removed the assignments with it. delete_driver() keeps the ride history and
-- removes the person from it.
--
-- What it adds:
--   drivers.deleted_at               when the person was removed from the row; NULL for every driver that exists today
--   drivers_deleted_is_final         a deleted driver can not be edited, invited or given a car again
--   driver_assignments_deleted_rule  a deleted driver gets no ride
--   delete_driver(uuid)              the deletion, in one transaction
--
-- Additive: no row changes when this migration runs. It works with or without migration 127 (driver alerts).
--
-- Rollback: DROP FUNCTION public.delete_driver(uuid); DROP TRIGGER driver_assignments_deleted_rule ON
-- public.driver_assignments; DROP TRIGGER drivers_deleted_is_final ON public.drivers; DROP FUNCTION
-- public.driver_assignments_deleted_rule(); DROP FUNCTION public.drivers_deleted_is_final();
-- ALTER TABLE public.drivers DROP COLUMN deleted_at. What delete_driver() removed does not come back.

ALTER TABLE public.drivers ADD COLUMN IF NOT EXISTS deleted_at timestamptz NULL;

COMMENT ON COLUMN public.drivers.deleted_at IS
  'When the person was removed from this row by delete_driver(). The row stays so that past rides keep their assignment.';

-- == 1. a deleted driver stays deleted ================================================================================
CREATE OR REPLACE FUNCTION public.drivers_deleted_is_final()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'driver_deleted' USING ERRCODE = '23514';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.drivers_deleted_is_final() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS drivers_deleted_is_final ON public.drivers;
CREATE TRIGGER drivers_deleted_is_final
  BEFORE UPDATE ON public.drivers
  FOR EACH ROW
  WHEN (OLD.deleted_at IS NOT NULL)
  EXECUTE FUNCTION public.drivers_deleted_is_final();

-- The lock makes an assignment that is written at the same moment wait for the deletion, and then see it.
CREATE OR REPLACE FUNCTION public.driver_assignments_deleted_rule()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_deleted_at timestamptz;
BEGIN
  SELECT d.deleted_at INTO v_deleted_at
    FROM public.drivers d
   WHERE d.id = NEW.driver_id
     FOR KEY SHARE;

  IF v_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'driver_deleted' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.driver_assignments_deleted_rule() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS driver_assignments_deleted_rule ON public.driver_assignments;
CREATE TRIGGER driver_assignments_deleted_rule
  BEFORE INSERT OR UPDATE OF driver_id
  ON public.driver_assignments
  FOR EACH ROW
  EXECUTE FUNCTION public.driver_assignments_deleted_rule();

-- == 2. delete_driver =================================================================================================
-- Answers {status, trips}:
--   not_found    no such driver, or already deleted
--   demo_driver  the account of the store reviewers is not deleted here
--   open_trips   he holds rides that are not finished; trips lists their references and nothing was changed
--   deleted      he never had a ride: the row is gone
--   anonymised   the rides stay, the person is gone from them
-- "Holds" is the rule of holdsLiveTrip in the admin: neither declined nor released, on a booking that is not finished
-- and does not belong to another driver.
CREATE OR REPLACE FUNCTION public.delete_driver(p_driver_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_closed constant text[] := ARRAY['completed', 'cancelled', 'no_show'];
  v_driver public.drivers%ROWTYPE;
  v_trips  jsonb;
  v_crm    boolean;
  v_ride   record;
BEGIN
  SELECT * INTO v_driver FROM public.drivers d WHERE d.id = p_driver_id FOR UPDATE;
  IF NOT FOUND OR v_driver.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'not_found', 'trips', '[]'::jsonb);
  END IF;
  IF v_driver.is_demo THEN
    RETURN jsonb_build_object('status', 'demo_driver', 'trips', '[]'::jsonb);
  END IF;

  SELECT coalesce(jsonb_agg(b.booking_reference ORDER BY b.pickup_date, b.pickup_time), '[]'::jsonb)
    INTO v_trips
    FROM public.bookings b
   WHERE NOT (b.status = ANY (v_closed))
     AND (b.driver_id IS NULL OR b.driver_id = p_driver_id)
     AND EXISTS (
       SELECT 1 FROM public.driver_assignments a
        WHERE a.booking_id = b.id AND a.driver_id = p_driver_id
          AND a.status <> 'declined' AND a.released_at IS NULL
     );
  IF v_trips <> '[]'::jsonb THEN
    RETURN jsonb_build_object('status', 'open_trips', 'trips', v_trips);
  END IF;

  -- The log of sent mails holds his address. A booking he made himself, as a client, is not touched.
  UPDATE public.email_log l
     SET recipient = 'deleted driver'
   WHERE lower(l.recipient) = lower(v_driver.email)
     AND NOT EXISTS (
       SELECT 1 FROM public.bookings b
        WHERE b.id = l.booking_id AND lower(b.client_email) = lower(v_driver.email)
     );

  -- An open booking whose offer he declined still names him: the same as deleting the row did.
  UPDATE public.bookings b
     SET driver_id = NULL
   WHERE b.driver_id = p_driver_id AND NOT (b.status = ANY (v_closed));

  IF NOT EXISTS (SELECT 1 FROM public.driver_assignments a WHERE a.driver_id = p_driver_id)
     AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.driver_id = p_driver_id) THEN
    DELETE FROM public.drivers d WHERE d.id = p_driver_id;
    RETURN jsonb_build_object('status', 'deleted', 'trips', '[]'::jsonb);
  END IF;

  DELETE FROM public.driver_devices x WHERE x.driver_id = p_driver_id;
  DELETE FROM public.driver_sessions x WHERE x.driver_id = p_driver_id;
  DELETE FROM public.driver_login_codes x WHERE x.driver_id = p_driver_id;
  DELETE FROM public.driver_push_subscriptions x WHERE x.driver_id = p_driver_id;
  IF to_regclass('public.driver_alerts') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.driver_alerts x WHERE x.driver_id = $1' USING p_driver_id;
  END IF;

  -- The links in his old mails open nothing any more.
  UPDATE public.driver_assignments a
     SET token            = gen_random_uuid(),
         token_expires_at = now(),
         trip_token       = gen_random_uuid(),
         sign_token       = gen_random_uuid()
   WHERE a.driver_id = p_driver_id;

  UPDATE public.drivers d
     SET name               = 'Deleted driver',
         email              = 'deleted-' || d.id || '@deleted.invalid',
         phone              = '',
         vehicle_info       = NULL,
         vehicle_plate      = NULL,
         default_vehicle_id = NULL,
         cabinet_enabled    = false,
         cabinet_invited_at = NULL,
         deleted_at         = now()
   WHERE d.id = p_driver_id;

  -- The office calendar and the CRM hold a copy of the driver's name: have his rides written there again. The CRM rows
  -- are the ones enqueue_booking_sync() makes (migration 069), without a kick each: the sweep sends them.
  v_crm := EXISTS (SELECT 1 FROM public.integration_config c WHERE c.key = 'crm_sync_start');
  FOR v_ride IN
    SELECT b.id, b.status, b.anonymised_at
      FROM public.bookings b
     WHERE EXISTS (
       SELECT 1 FROM public.driver_assignments a
        WHERE a.booking_id = b.id AND a.driver_id = p_driver_id AND a.status = 'accepted'
     )
  LOOP
    IF v_ride.status = 'completed' THEN
      PERFORM public.gcal_sync_post(v_ride.id);
    END IF;
    IF v_crm AND v_ride.anonymised_at IS NULL THEN
      PERFORM public.outbox_enqueue(
        'sync.booking', 'booking', v_ride.id,
        'sync.booking:' || v_ride.id::text || ':' || (floor(extract(epoch FROM now()) / 90))::bigint::text,
        now() + interval '90 seconds'
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object('status', 'anonymised', 'trips', '[]'::jsonb);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.delete_driver(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_driver(uuid) TO service_role;
