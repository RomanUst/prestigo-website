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
--   7. public.gnet_test_purge_scan() and public.gnet_test_purge_delete(...)
--                                              122 plus the new table of section 3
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

REVOKE EXECUTE ON FUNCTION public.driver_assignments_demo_rule() FROM PUBLIC, anon, authenticated, service_role;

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

-- == 7. the purge of GNet test reservations learns the new table ======================================================
-- public.driver_app_actions references a booking and an assignment. The scan of migration 122 lists every table that
-- does, and refuses every purge run on a database that has a table it does not know. Both functions are copied from
-- migration 122 with these additions and no other change:
--   scan    'driver_app_actions' among the children of a booking and of an assignment, and
--           'driver_app_actions.booking_id' among the booking columns
--   delete  the rows of the removed bookings, directly before the assignments they point at
-- The comments that explain the two functions are in sections 4 and 6 of migration 122. A later migration that
-- re-creates either one must start from the text below.
CREATE OR REPLACE FUNCTION public.gnet_test_purge_scan()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_removable   jsonb;
  v_kept        jsonb;
  v_blocked     jsonb;
  v_ids         uuid[];
  v_partner_ids uuid[];
  v_count       integer;
  v_sender_off  integer;
  v_fingerprint text;
  v_status      text := 'ok';
  v_reason      text;
  v_detail      text;
  v_refused     jsonb;
  v_booking_children    text[] := ARRAY[
    'booking_change_requests',
    'booking_edit_audit_log',
    'booking_extra_charges',
    'booking_fee_cases',
    'booking_identity',
    'booking_location_parts',
    'booking_manage_tokens',
    'booking_notes',
    'booking_passengers',
    'booking_payment_consents',
    'booking_payment_events',
    'booking_payment_notes',
    'booking_status_log',
    'booking_stop_marks',
    'booking_stops',
    'bookings',
    'driver_assignments',
    'email_log',
    'gnet_bookings',
    'gnet_close_versions',
    'gnet_exchange_log',
    'gnet_status_pushes',
    'gnet_partner_events',
    'driver_app_actions'
  ];
  v_assignment_children text[] := ARRAY['booking_stop_marks', 'gnet_partner_events', 'driver_app_actions'];
  v_gnet_children       text[] := ARRAY[]::text[];
  v_booking_columns     text[] := ARRAY[
    'booking_change_requests.booking_id',
    'booking_edit_audit_log.booking_id',
    'booking_extra_charges.booking_id',
    'booking_fee_cases.booking_id',
    'booking_identity.booking_id',
    'booking_location_parts.booking_id',
    'booking_manage_tokens.booking_id',
    'booking_notes.booking_id',
    'booking_passengers.booking_id',
    'booking_payment_consents.booking_id',
    'booking_payment_events.booking_id',
    'booking_payment_notes.booking_id',
    'booking_status_log.booking_id',
    'booking_stop_marks.booking_id',
    'booking_stops.booking_id',
    'bookings.linked_booking_id',
    'chat_leads.converted_booking_id',
    'driver_assignments.booking_id',
    'email_log.booking_id',
    'erasure_requests.booking_ids',
    'gnet_bookings.booking_id',
    'gnet_close_versions.booking_id',
    'gnet_exchange_log.booking_id',
    'gnet_status_pushes.booking_id',
    'gnet_partner_events.booking_id',
    'driver_app_actions.booking_id'
  ];
BEGIN
  v_refused := jsonb_build_object(
    'status', 'blocked',
    'removable', '[]'::jsonb,
    'kept_as_evidence', '[]'::jsonb,
    'blocked', '[]'::jsonb,
    'count', 0,
    'sender_off_count', 0,
    'fingerprint', md5(''),
    'ids', '[]'::jsonb,
    'partner_ids', '[]'::jsonb
  );

  SELECT CASE WHEN n.nspname = 'public' THEN child.relname::text
              ELSE n.nspname::text || '.' || child.relname::text END
    INTO v_detail
    FROM pg_catalog.pg_constraint f
    JOIN pg_catalog.pg_class child ON child.oid = f.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = child.relnamespace
   WHERE f.contype = 'f'
     AND (
          (f.confrelid = 'public.bookings'::regclass
            AND NOT (n.nspname = 'public' AND child.relname::text = ANY (v_booking_children)))
       OR (f.confrelid = 'public.driver_assignments'::regclass
            AND NOT (n.nspname = 'public' AND child.relname::text = ANY (v_assignment_children)))
       OR (f.confrelid = 'public.gnet_bookings'::regclass
            AND NOT (n.nspname = 'public' AND child.relname::text = ANY (v_gnet_children)))
     )
   ORDER BY 1
   LIMIT 1;
  IF v_detail IS NOT NULL THEN
    RETURN v_refused || jsonb_build_object('reason', 'unknown_dependent', 'detail', v_detail);
  END IF;

  SELECT c.relname::text || '.' || a.attname::text
    INTO v_detail
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relkind IN ('r', 'p')
     AND a.attnum > 0
     AND NOT a.attisdropped
     AND a.attname::text ~ '(^|_)booking_ids?$'
     AND NOT ((c.relname::text || '.' || a.attname::text) = ANY (v_booking_columns))
   ORDER BY 1
   LIMIT 1;
  IF v_detail IS NOT NULL THEN
    RETURN v_refused || jsonb_build_object('reason', 'unknown_booking_column', 'detail', v_detail);
  END IF;

  SELECT t.tgname::text
    INTO v_detail
    FROM pg_catalog.pg_trigger t
   WHERE NOT t.tgisinternal
     AND (t.tgtype::integer & 8) <> 0
     AND (t.tgrelid = 'public.bookings'::regclass
          OR t.tgrelid = 'public.gnet_bookings'::regclass
          OR t.tgrelid = 'public.driver_assignments'::regclass)
   ORDER BY 1
   LIMIT 1;
  IF v_detail IS NOT NULL THEN
    RETURN v_refused || jsonb_build_object('reason', 'unknown_delete_trigger', 'detail', v_detail);
  END IF;

  SELECT (count(*))::integer
    INTO v_sender_off
    FROM public.bookings b
   WHERE b.is_test = true
     AND b.booking_source = 'gnet'
     AND EXISTS (
           SELECT 1
             FROM public.gnet_bookings g
             LEFT JOIN public.gnet_partners p ON p.id = g.partner_id
            WHERE g.booking_id = b.id
              AND p.is_test IS NOT TRUE
         );

  WITH candidate AS (
    SELECT DISTINCT ON (b.id)
           b.id,
           b.booking_reference,
           b.status,
           b.pickup_date,
           b.created_at,
           p.id AS partner_id,
           p.account_number,
           p.evidence_hold
      FROM public.bookings b
      JOIN public.gnet_bookings g ON g.booking_id = b.id
      JOIN public.gnet_partners p ON p.id = g.partner_id
     WHERE b.is_test = true
       AND b.booking_source = 'gnet'
       AND p.is_test = true
       AND NOT EXISTS (
             SELECT 1
               FROM public.gnet_bookings g2
               LEFT JOIN public.gnet_partners p2 ON p2.id = g2.partner_id
              WHERE g2.booking_id = b.id
                AND p2.is_test IS NOT TRUE
           )
     ORDER BY b.id, p.evidence_hold DESC
  ),
  judged AS (
    SELECT c.id,
           c.partner_id,
           (c.evidence_hold = false) AS released,
           c.booking_reference AS reference,
           jsonb_build_object(
             'reference',   c.booking_reference,
             'partner',     c.account_number,
             'status',      c.status,
             'pickup_date', c.pickup_date,
             'created_on',  c.created_at::date
           ) AS entry,
           CASE
             WHEN c.evidence_hold IS NOT FALSE THEN NULL
             WHEN (
                  EXISTS (SELECT 1 FROM public.booking_payment_events x WHERE x.booking_id = c.id)
               OR EXISTS (SELECT 1 FROM public.booking_payment_consents x WHERE x.booking_id = c.id)
               OR EXISTS (SELECT 1 FROM public.booking_extra_charges x WHERE x.booking_id = c.id)
               OR EXISTS (SELECT 1 FROM public.booking_fee_cases x WHERE x.booking_id = c.id)
               OR EXISTS (SELECT 1 FROM public.booking_payment_notes x WHERE x.booking_id = c.id)
               OR bk.payment_intent_id IS NOT NULL
               OR bk.stripe_customer_id IS NOT NULL
               OR bk.stripe_payment_method_id IS NOT NULL
               OR bk.setup_intent_id IS NOT NULL
               OR bk.hold_payment_intent_id IS NOT NULL
               OR bk.payment_link_id IS NOT NULL
               OR bk.recovery_link_id IS NOT NULL
               OR bk.payment_state IS DISTINCT FROM 'none'
               OR bk.captured_amount_minor > 0
               OR bk.paid_at IS NOT NULL
               OR bk.invoice_number IS NOT NULL
               OR bk.quote_id IS NOT NULL
             ) THEN 'money_trace'
             WHEN (
                  EXISTS (SELECT 1 FROM public.chat_leads l WHERE l.converted_booking_id = c.id)
               OR EXISTS (SELECT 1 FROM public.erasure_requests e WHERE c.id = ANY (e.booking_ids) AND e.status <> 'completed')
               OR bk.linked_booking_id IS NOT NULL
               OR EXISTS (SELECT 1 FROM public.bookings o WHERE o.linked_booking_id = c.id)
             ) THEN 'referenced_elsewhere'
           END AS block_reason
      FROM candidate c
      JOIN public.bookings bk ON bk.id = c.id
  )
  SELECT COALESCE(jsonb_agg(b.entry ORDER BY b.id) FILTER (WHERE b.released AND b.block_reason IS NULL), '[]'::jsonb),
         COALESCE(jsonb_agg(b.entry ORDER BY b.id) FILTER (WHERE b.released IS NOT TRUE), '[]'::jsonb),
         COALESCE(jsonb_agg(jsonb_build_object('reference', b.reference, 'reason', b.block_reason) ORDER BY b.id) FILTER (WHERE b.block_reason IS NOT NULL), '[]'::jsonb),
         COALESCE(array_agg(b.id ORDER BY b.id) FILTER (WHERE b.released AND b.block_reason IS NULL), '{}'::uuid[]),
         COALESCE(array_agg(DISTINCT b.partner_id) FILTER (WHERE b.released AND b.block_reason IS NULL), '{}'::uuid[]),
         (count(*) FILTER (WHERE b.released AND b.block_reason IS NULL))::integer,
         md5(COALESCE(string_agg(b.id::text, ',' ORDER BY b.id) FILTER (WHERE b.released AND b.block_reason IS NULL), ''))
    INTO v_removable, v_kept, v_blocked, v_ids, v_partner_ids, v_count, v_fingerprint
    FROM judged b;

  IF jsonb_array_length(v_blocked) > 0 THEN
    v_status := 'blocked';
    v_reason := v_blocked -> 0 ->> 'reason';
  ELSIF v_count > 500 THEN
    v_status := 'blocked';
    v_reason := 'too_many';
  END IF;

  RETURN jsonb_build_object(
    'status', v_status,
    'reason', v_reason,
    'detail', v_detail,
    'removable', v_removable,
    'kept_as_evidence', v_kept,
    'blocked', v_blocked,
    'count', v_count,
    'sender_off_count', v_sender_off,
    'fingerprint', v_fingerprint,
    'ids', to_jsonb(v_ids),
    'partner_ids', to_jsonb(v_partner_ids)
  );
END;
$$;

-- Internal, as in 122: called only by definer functions, which run as their owner, so service_role has no EXECUTE.
REVOKE EXECUTE ON FUNCTION public.gnet_test_purge_scan() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gnet_test_purge_delete(
  p_expected_count integer,
  p_fingerprint    text,
  p_actor          text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_scan        jsonb;
  v_count       integer;
  v_ids         uuid[];
  v_partner_ids uuid[];
  v_refs        text[];
  v_tx          text[];
  v_deleted     integer;
  v_run_id      uuid;
  v_id          uuid;
BEGIN
  IF p_expected_count IS NULL OR p_fingerprint IS NULL OR p_actor IS NULL
     OR btrim(p_actor) = '' OR char_length(p_actor) > 200 THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('gnet:test-purge', 0));

  PERFORM p.id
     FROM public.gnet_partners p
    WHERE p.is_test = true
      AND p.evidence_hold = false
    ORDER BY p.id
      FOR UPDATE;

  PERFORM g.id
     FROM public.gnet_bookings g
     JOIN public.gnet_partners p ON p.id = g.partner_id
    WHERE p.is_test = true
      AND p.evidence_hold = false
    ORDER BY g.booking_id
      FOR UPDATE OF g;

  PERFORM b.id
     FROM public.bookings b
    WHERE b.is_test = true
      AND b.id IN (SELECT g.booking_id
                     FROM public.gnet_bookings g
                     JOIN public.gnet_partners p ON p.id = g.partner_id
                    WHERE p.is_test = true
                      AND p.evidence_hold = false)
    ORDER BY b.id
      FOR UPDATE;

  v_scan := public.gnet_test_purge_scan();

  IF v_scan ->> 'status' IS DISTINCT FROM 'ok' THEN
    RETURN jsonb_build_object('status', 'blocked', 'reason', v_scan ->> 'reason', 'detail', v_scan ->> 'detail');
  END IF;

  v_count := (v_scan ->> 'count')::integer;
  IF v_count = 0 THEN
    RETURN jsonb_build_object('status', 'nothing');
  END IF;

  IF v_count IS DISTINCT FROM p_expected_count OR (v_scan ->> 'fingerprint') IS DISTINCT FROM p_fingerprint THEN
    RETURN jsonb_build_object('status', 'mismatch', 'count', v_count);
  END IF;

  v_ids := ARRAY(SELECT x.id::uuid FROM jsonb_array_elements_text(v_scan -> 'ids') AS x(id));
  v_partner_ids := ARRAY(SELECT x.id::uuid FROM jsonb_array_elements_text(v_scan -> 'partner_ids') AS x(id));
  v_refs := ARRAY(SELECT e.entry ->> 'reference' FROM jsonb_array_elements(v_scan -> 'removable') AS e(entry));
  v_tx := ARRAY(SELECT g.transaction_id FROM public.gnet_bookings g WHERE g.booking_id = ANY (v_ids));

  -- A row that is linked to another booking stays, even when it carries one of these transaction ids.
  DELETE FROM public.gnet_exchange_log x
   WHERE x.booking_id = ANY (v_ids)
      OR (x.booking_id IS NULL AND x.transaction_id = ANY (v_tx));

  DELETE FROM public.integration_outbox o
   WHERE o.aggregate_type = 'booking'
     AND o.aggregate_id = ANY (v_ids);

  DELETE FROM public.email_log l WHERE l.booking_id = ANY (v_ids);

  DELETE FROM public.gnet_partner_events pe WHERE pe.booking_id = ANY (v_ids);

  DELETE FROM public.booking_stop_marks m WHERE m.booking_id = ANY (v_ids);

  DELETE FROM public.driver_app_actions aa WHERE aa.booking_id = ANY (v_ids);

  DELETE FROM public.driver_assignments d WHERE d.booking_id = ANY (v_ids);

  DELETE FROM public.gnet_close_versions cv WHERE cv.booking_id = ANY (v_ids);

  DELETE FROM public.gnet_status_pushes sp WHERE sp.booking_id = ANY (v_ids);

  DELETE FROM public.booking_passengers bp WHERE bp.booking_id = ANY (v_ids);

  DELETE FROM public.booking_location_parts lp WHERE lp.booking_id = ANY (v_ids);

  DELETE FROM public.booking_notes bn WHERE bn.booking_id = ANY (v_ids);

  DELETE FROM public.booking_stops bs WHERE bs.booking_id = ANY (v_ids);

  DELETE FROM public.booking_status_log sl WHERE sl.booking_id = ANY (v_ids);

  DELETE FROM public.booking_edit_audit_log a WHERE a.booking_id = ANY (v_ids);

  DELETE FROM public.booking_identity bi WHERE bi.booking_id = ANY (v_ids);

  DELETE FROM public.booking_manage_tokens mt WHERE mt.booking_id = ANY (v_ids);

  IF to_regclass('public.booking_change_requests') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.booking_change_requests r WHERE r.booking_id = ANY ($1)' USING v_ids;
  END IF;

  DELETE FROM public.gnet_bookings g WHERE g.booking_id = ANY (v_ids);

  DELETE FROM public.bookings b WHERE b.id = ANY (v_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted IS DISTINCT FROM v_count THEN
    RAISE EXCEPTION 'purge_count_drift';
  END IF;

  INSERT INTO public.gnet_test_purge_runs (actor, partner_ids, booking_count, booking_references, fingerprint)
  VALUES (p_actor, v_partner_ids, v_count, v_refs, v_scan ->> 'fingerprint')
  RETURNING id INTO v_run_id;

  FOREACH v_id IN ARRAY v_ids LOOP
    PERFORM public.gcal_sync_post(v_id);
  END LOOP;

  RETURN jsonb_build_object('status', 'purged', 'count', v_count, 'run_id', v_run_id);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_test_purge_delete(integer, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_test_purge_delete(integer, text, text) TO service_role;
