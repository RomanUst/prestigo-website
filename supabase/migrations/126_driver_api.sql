-- Migration 126: driver_api
-- Phase 104 (plans 104-03 and 104-05; API-01, API-02, API-05, API-06, API-08) - what the driver app's API needs in
-- the database.
--
-- Schema FILE only - applied to staging by plan 104-13 and to production by plan 104-15, before the code is deployed.
-- Additive for the deployed code: new columns with a default or nullable, two new tables, new functions and one new
-- trigger, so the web cabinet and the admin keep reading and writing as they do today.
--
-- What this file adds:
--   1. public.driver_sessions                  client ('web' or 'app'), app_version, last_seen_at
--   2. public.driver_devices                   the phone behind an app session (empty until Phase 106)
--   3. public.driver_app_actions               one row per action of the app: the stored answer and the tap time
--   4. drivers.is_demo, bookings.is_demo       the demo account of the store reviewers and its rides
--   5. public.driver_assignments_demo_rule()   trigger of the same name: demo driver and demo ride go together
--   6. public.driver_demo_ensure(boolean)      renews the three demo rides
--
-- The app gets no session table of its own: disable and sign-out end web and app sessions with the code that exists.
--
-- Rules kept here: TEXT + CHECK, never ENUM; every object name is schema qualified; new tables are closed to anon and
-- authenticated; SECURITY DEFINER functions set an empty search_path and are never executable by PUBLIC, anon or
-- authenticated (REVOKE after every CREATE OR REPLACE: a re-created definer function gets PUBLIC EXECUTE again).

-- == 1. which kind of client holds the session =========================================================================
--   client         'web' (the cabinet cookie) or 'app' (the bearer token)
--   app_version    version of the app that used the session last, for the update prompt only
--   last_seen_at   when the app's session was last extended (sliding expiry); it serves session validity only
ALTER TABLE public.driver_sessions
  ADD COLUMN IF NOT EXISTS client text NOT NULL DEFAULT 'web',
  ADD COLUMN IF NOT EXISTS app_version text,
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;

ALTER TABLE public.driver_sessions DROP CONSTRAINT IF EXISTS driver_sessions_client_check;
ALTER TABLE public.driver_sessions
  ADD CONSTRAINT driver_sessions_client_check
  CHECK (client IN ('web', 'app'));

ALTER TABLE public.driver_sessions DROP CONSTRAINT IF EXISTS driver_sessions_app_version_check;
ALTER TABLE public.driver_sessions
  ADD CONSTRAINT driver_sessions_app_version_check
  CHECK (app_version IS NULL OR app_version ~ '^[0-9.]{1,20}$');

-- == 2. driver_devices: the phone behind an app session ===============================================================
-- One row per app session. Sign-out and disable DELETE the session row (section 1), and the cascade removes the device
-- with it, so a signed-out phone can never be sent an alert. The table stays empty until Phase 106 registers phones for
-- alerts; it is created now so that Phase 106 needs no change to the session.
CREATE TABLE IF NOT EXISTS public.driver_devices (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id     uuid        NOT NULL REFERENCES public.drivers(id) ON DELETE CASCADE,
  session_id    uuid        NOT NULL UNIQUE REFERENCES public.driver_sessions(id) ON DELETE CASCADE,
  platform      text        NOT NULL
    CONSTRAINT driver_devices_platform_check CHECK (platform IN ('ios', 'android')),
  app_version   text        NULL
    CONSTRAINT driver_devices_app_version_check CHECK (app_version ~ '^[0-9.]{1,20}$'),
  build_number  text        NULL
    CONSTRAINT driver_devices_build_number_check CHECK (build_number ~ '^[0-9]{1,10}$'),
  push_token    text        NULL
    CONSTRAINT driver_devices_push_token_check CHECK (push_token IS NULL OR char_length(push_token) BETWEEN 1 AND 400),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS driver_devices_driver_idx
  ON public.driver_devices (driver_id);

REVOKE ALL ON public.driver_devices FROM anon, authenticated;
ALTER TABLE public.driver_devices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS driver_devices_no_public_read ON public.driver_devices;
CREATE POLICY driver_devices_no_public_read
  ON public.driver_devices FOR SELECT
  USING (false);
DROP POLICY IF EXISTS driver_devices_no_public_insert ON public.driver_devices;
CREATE POLICY driver_devices_no_public_insert
  ON public.driver_devices FOR INSERT
  WITH CHECK (false);

-- == 3. driver_app_actions: one row per action of the app =============================================================
-- API-05 and API-06 in one place. The row is claimed before the action runs (http_status and response are NULL), and
-- the answer is stored when it is done, so a retry of the same action id gets the same answer and has no second effect.
--   kind          what was done; ack_trip_change is the wire name of the acknowledgement of a changed order
--   detail        the step name for kind step, '<stop>:<event>' for stop_mark, NULL otherwise
--   payload_hash  sha256 of the request, to refuse the same action id with other content; the request is not kept
--   tapped_at     when the driver tapped (arrival minus the age the phone reports); evidence only
--   received_at   when the request arrived; waiting and no-show keep counting server time from booking_status_log
--   claimed_at    when the running attempt took the row, so an attempt that died can be taken over
--   http_status   the stored answer, 200 to 499; a server error is never stored
-- The primary key holds driver_id and action_id only: an action id of one driver never meets one of another, and
-- neither booking_id nor assignment_id is part of it, so the API layer does not read this table as a junction table.
CREATE TABLE IF NOT EXISTS public.driver_app_actions (
  driver_id     uuid        NOT NULL REFERENCES public.drivers(id) ON DELETE CASCADE,
  action_id     uuid        NOT NULL,
  assignment_id uuid        NOT NULL REFERENCES public.driver_assignments(id) ON DELETE CASCADE,
  booking_id    uuid        NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  kind          text        NOT NULL
    CONSTRAINT driver_app_actions_kind_check CHECK (kind IN (
      'offer_accepted', 'offer_declined', 'step', 'note', 'request_no_show', 'ack_trip_change', 'confirm_cash',
      'stop_mark'
    )),
  detail        text        NULL
    CONSTRAINT driver_app_actions_detail_check CHECK (detail IS NULL OR detail ~ '^[a-z0-9_:]{1,40}$'),
  payload_hash  text        NOT NULL
    CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  tapped_at     timestamptz NOT NULL,
  received_at   timestamptz NOT NULL,
  claimed_at    timestamptz NOT NULL,
  http_status   smallint    NULL
    CONSTRAINT driver_app_actions_status_check CHECK (http_status BETWEEN 200 AND 499),
  response      jsonb       NULL,
  PRIMARY KEY (driver_id, action_id),
  CONSTRAINT driver_app_actions_tap_order_check CHECK (tapped_at <= received_at),
  CONSTRAINT driver_app_actions_answer_check CHECK ((http_status IS NULL) = (response IS NULL))
);

-- The order rows are read back in: arrival first, and the action id for two rows that arrived at the same time.
CREATE INDEX IF NOT EXISTS driver_app_actions_booking_idx
  ON public.driver_app_actions (booking_id, received_at, action_id);
CREATE INDEX IF NOT EXISTS driver_app_actions_assignment_idx
  ON public.driver_app_actions (assignment_id);

COMMENT ON TABLE public.driver_app_actions IS
  'One row per action of the driver app, keyed by driver and action id: the answer to repeat to a retry (API-05) and the moment of the tap beside the moment of arrival (API-06). It never holds passenger data, the text of a note, a position, a sign-in code or a token. Neither waiting nor no-show reads it: they count from booking_status_log (API-06).';

REVOKE ALL ON public.driver_app_actions FROM anon, authenticated;
ALTER TABLE public.driver_app_actions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS driver_app_actions_no_public_read ON public.driver_app_actions;
CREATE POLICY driver_app_actions_no_public_read
  ON public.driver_app_actions FOR SELECT
  USING (false);
DROP POLICY IF EXISTS driver_app_actions_no_public_insert ON public.driver_app_actions;
CREATE POLICY driver_app_actions_no_public_insert
  ON public.driver_app_actions FOR INSERT
  WITH CHECK (false);

-- == 4. the demo flags ================================================================================================
-- API-08. The demo account is what the store reviewers sign in with. A demo row is always a test row, so every guard a
-- test booking already has (no client mail, no CRM, no statistics) holds for it. There is at most one demo driver.
ALTER TABLE public.drivers
  ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false;
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false;

ALTER TABLE public.drivers DROP CONSTRAINT IF EXISTS drivers_demo_is_test_check;
ALTER TABLE public.drivers
  ADD CONSTRAINT drivers_demo_is_test_check
  CHECK (NOT is_demo OR is_test);

ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_demo_is_test_check;
ALTER TABLE public.bookings
  ADD CONSTRAINT bookings_demo_is_test_check
  CHECK (NOT is_demo OR is_test);

CREATE UNIQUE INDEX IF NOT EXISTS drivers_one_demo_idx
  ON public.drivers ((true))
  WHERE is_demo;

-- == 5. driver_assignments_demo_rule: the demo driver and the demo rides only with each other =========================
-- O-2. The test rule of migration 121 is not enough: the demo driver is a test driver, so the office could put him on a
-- GNet certification booking, and a reviewer's taps would then report statuses to GNet. This second rule, in a function
-- and a trigger of its own, refuses both directions. As in 121, a NULL link or a row that is not found passes, the rule
-- is checked when an assignment is written, and the message is fixed and holds no row data.
CREATE OR REPLACE FUNCTION public.driver_assignments_demo_rule()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_booking_demo boolean;
  v_driver_demo  boolean;
BEGIN
  SELECT b.is_demo INTO v_booking_demo
    FROM public.bookings b
   WHERE b.id = NEW.booking_id;

  SELECT d.is_demo INTO v_driver_demo
    FROM public.drivers d
   WHERE d.id = NEW.driver_id;

  IF v_booking_demo <> v_driver_demo THEN
    RAISE EXCEPTION 'demo_driver_rule' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.driver_assignments_demo_rule() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS driver_assignments_demo_rule ON public.driver_assignments;
CREATE TRIGGER driver_assignments_demo_rule
  BEFORE INSERT OR UPDATE OF driver_id, booking_id
  ON public.driver_assignments
  FOR EACH ROW
  EXECUTE FUNCTION public.driver_assignments_demo_rule();

-- == 6. driver_demo_ensure: the renewal of the three demo rides =======================================================
-- API-08, O-3. A reviewer signs in on any day and finds an open offer, an upcoming ride and a ride ready to start. The
-- three bookings have fixed ids and references and are renewed in place, so reviews never add rows. Every write below
-- is limited to the booking of the slot: no other booking, assignment or log row can be reached.
--
-- p_full true   (demo sign-in)  renew every slot that is not fresh or does not exist yet.
-- p_full false  (list reads while the reviewer stays signed in)  renew a slot that is not fresh only when its newest
--               assignment is more than 12 hours old, or it has none: a finished ride or an answered offer does not come
--               back under the reviewer's finger.
--
-- Fresh: the newest assignment has the status of the slot, the booking is assigned, both point at the demo driver, and
-- the pickup is ahead by the window of the slot (offer and upcoming: 12 hours or more; ready: 15 minutes to 2 hours).
-- A pickup is counted from now as an instant and only then written as the Prague wall clock, so the two clock-change
-- days need no special case; whether a stored pickup is still ahead is read from pickup_utc.
--
-- The order of a renewal matters. The status goes back to assigned only through public.advance_booking_status, which
-- writes a log row; the log of the booking is deleted after that, last of the deletes, or a second completion would hit
-- the one-completed index of migration 084. Deleting the assignments also removes their rows of driver_app_actions.
--
-- The rows are safe to show and to ignore: a test and demo booking, no price, no fee, no payment column named (the
-- defaults stay), an email address in a domain that cannot receive mail, a phone number from the range the British
-- regulator reserves for fiction, and a pickup in central Prague so that the start gate asks no map service.
--
-- The advisory lock makes two sign-ins at the same moment run one after the other.
-- Answer: {status: 'ok', renewed} | {status: 'no_driver'}.
CREATE OR REPLACE FUNCTION public.driver_demo_ensure(p_full boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '2s'
AS $$
DECLARE
  v_now                timestamptz := now();
  v_driver             uuid;
  v_vehicle            uuid;
  v_status             text;
  v_booking_driver     uuid;
  v_pickup_utc         timestamptz;
  v_assignment_status  text;
  v_assignment_driver  uuid;
  v_assignment_created timestamptz;
  v_has_assignment     boolean;
  v_fresh              boolean;
  v_local              timestamp;
  v_date               text;
  v_time               text;
  v_renewed            integer := 0;
  r                    record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('driver:demo-rides', 0));

  SELECT d.id, d.default_vehicle_id INTO v_driver, v_vehicle
    FROM public.drivers d
   WHERE d.is_demo AND d.is_test AND d.cabinet_enabled;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'no_driver');
  END IF;

  FOR r IN
    SELECT *
      FROM (VALUES
        ('offer', 'de300000-0000-4000-8000-000000000001'::uuid, 'PRG-DEMO-OFFER', 'pending',
         date_trunc('hour', v_now + interval '48 hours') + interval '1 hour',
         interval '12 hours', NULL::interval,
         'Anna', 'Sample', 'demo.offer@passenger.invalid', '+447700900101',
         'Wenceslas Square, 110 00 Prague 1', 50.0815, 14.4280,
         'Karlstejn Castle, 267 18 Karlstejn', 49.9394, 14.1882),
        ('upcoming', 'de300000-0000-4000-8000-000000000002'::uuid, 'PRG-DEMO-NEXT', 'accepted',
         date_trunc('hour', v_now + interval '24 hours') + interval '1 hour',
         interval '12 hours', NULL::interval,
         'John', 'Example', 'demo.upcoming@passenger.invalid', '+447700900102',
         'Republic Square, 110 00 Prague 1', 50.0880, 14.4300,
         'Prague Castle, 119 08 Prague 1', 50.0911, 14.4016),
        ('ready', 'de300000-0000-4000-8000-000000000003'::uuid, 'PRG-DEMO-READY', 'accepted',
         date_trunc('minute', v_now + interval '45 minutes'),
         interval '15 minutes', interval '2 hours',
         'Maria', 'Preview', 'demo.ready@passenger.invalid', '+447700900103',
         'Old Town Square, 110 00 Prague 1', 50.0875, 14.4213,
         'Vaclav Havel Airport Prague, Terminal 1', 50.1067, 14.2668)
      ) AS s(slot, id, reference, assignment_status, pickup, min_ahead, max_ahead, first_name, last_name, email, phone,
             origin, origin_lat, origin_lng, destination, destination_lat, destination_lng)
  LOOP
    SELECT b.status, b.driver_id, b.pickup_utc INTO v_status, v_booking_driver, v_pickup_utc
      FROM public.bookings b
     WHERE b.id = r.id
       FOR UPDATE;

    SELECT a.status, a.driver_id, a.created_at INTO v_assignment_status, v_assignment_driver, v_assignment_created
      FROM public.driver_assignments a
     WHERE a.booking_id = r.id
     ORDER BY a.created_at DESC, a.id DESC
     LIMIT 1;
    v_has_assignment := FOUND;

    v_fresh := v_has_assignment
      AND v_assignment_status = r.assignment_status
      AND v_status = 'assigned'
      AND v_assignment_driver = v_driver
      AND v_booking_driver = v_driver
      AND v_pickup_utc >= v_now + r.min_ahead
      AND (r.max_ahead IS NULL OR v_pickup_utc <= v_now + r.max_ahead);
    IF COALESCE(v_fresh, false) THEN
      CONTINUE;
    END IF;
    IF NOT COALESCE(p_full, false) AND v_has_assignment
       AND v_assignment_created > v_now - interval '12 hours' THEN
      CONTINUE;
    END IF;

    v_local := r.pickup AT TIME ZONE 'Europe/Prague';
    v_date := to_char(v_local, 'YYYY-MM-DD');
    v_time := to_char(v_local, 'HH24:MI');

    INSERT INTO public.bookings (
      id, booking_reference, booking_type, status, leg, trip_type, booking_source, is_test, is_demo,
      vehicle_class, passengers, luggage, amount_czk, pickup_date, pickup_time,
      origin_address, origin_lat, origin_lng, destination_address, destination_lat, destination_lng,
      client_first_name, client_last_name, client_email, client_phone
    )
    VALUES (
      r.id, r.reference, 'confirmed', 'assigned', 'outbound', 'transfer', 'manual', true, true,
      'business', 2, 2, 0, v_date, v_time,
      r.origin, r.origin_lat, r.origin_lng, r.destination, r.destination_lat, r.destination_lng,
      r.first_name, r.last_name, r.email, r.phone
    )
    ON CONFLICT (id) DO NOTHING;

    -- v_status is NULL for a row inserted just now, which is assigned already.
    IF v_status <> 'assigned' THEN
      PERFORM public.advance_booking_status(r.id, v_status, 'assigned', 'system', 'driver_demo', 'demo_reset');
    END IF;

    UPDATE public.bookings b
       SET pickup_date = v_date,
           pickup_time = v_time,
           driver_id = v_driver,
           completed_at = NULL,
           no_show_requested_at = NULL,
           operator_notes = NULL,
           booking_reference = r.reference,
           booking_type = 'confirmed',
           leg = 'outbound',
           trip_type = 'transfer',
           booking_source = 'manual',
           is_test = true,
           is_demo = true,
           vehicle_class = 'business',
           passengers = 2,
           luggage = 2,
           amount_czk = 0,
           amount_eur = NULL,
           driver_price_czk = NULL,
           hours = NULL,
           distance_km = NULL,
           flight_number = NULL,
           special_requests = NULL,
           origin_address = r.origin,
           origin_lat = r.origin_lat,
           origin_lng = r.origin_lng,
           destination_address = r.destination,
           destination_lat = r.destination_lat,
           destination_lng = r.destination_lng,
           client_first_name = r.first_name,
           client_last_name = r.last_name,
           client_email = r.email,
           client_phone = r.phone
     WHERE b.id = r.id;

    DELETE FROM public.booking_stop_marks m WHERE m.booking_id = r.id;
    DELETE FROM public.driver_assignments a WHERE a.booking_id = r.id;
    DELETE FROM public.booking_status_log l WHERE l.booking_id = r.id;

    INSERT INTO public.driver_assignments (booking_id, driver_id, status, vehicle_id, token_used_at)
    VALUES (r.id, v_driver, r.assignment_status, v_vehicle,
            CASE WHEN r.assignment_status = 'accepted' THEN v_now END);

    v_renewed := v_renewed + 1;
  END LOOP;

  RETURN jsonb_build_object('status', 'ok', 'renewed', v_renewed);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.driver_demo_ensure(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.driver_demo_ensure(boolean) TO service_role;
