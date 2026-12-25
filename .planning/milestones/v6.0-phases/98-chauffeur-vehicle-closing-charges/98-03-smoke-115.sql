-- Rolled-back smoke of migration 115 (Phase 98, plan 98-03).
-- Run by the orchestrator through the Supabase MCP AFTER 115 is applied (plan 98-17).
-- Leaves nothing behind: the block ends in RAISE EXCEPTION, which rolls back every row it wrote
-- (bookings, gnet_bookings, booking_stops, booking_stop_marks, driver_assignments, drivers, status log rows).
-- Any failed check raises SMOKE_FAIL_115 <step> instead of SMOKE_OK_115.
-- Success looks like an error whose message starts with: SMOKE_OK_115
-- No real personal data: Smoke / Test / +999000000000 / example.invalid only. Throwaway GNet bookings are made through
-- gnet_intake_new (transaction ids SMOKE-98-03-A and SMOKE-98-03-B, account SMOKE-98-03), as the 95..98 smokes do.
-- Note: now() is constant inside one transaction, so every mark time equals now() and left_at = arrived_at is expected.
-- What it proves (one token per rule):
--   arrive_saved           arrive on stop 1 stores the server time (= now()) and a position
--   arrive_replay          the same arrive again answers replay with the same time and writes nothing
--   leave_needs_arrive     leave on stop 2 before any arrive is refused not_arrived
--   leave_saved / leave_replay
--                          leave on stop 1 is saved (left_at >= arrived_at); a second leave answers replay, time unchanged
--   bad_geo_dropped        lat 200 is saved without a position (NULL columns, no accuracy); one missing half is dropped too
--   unknown_stop / bad_event
--                          stop 9 and an unknown event are refused
--   not_on_board           a confirmed booking is refused not_on_board
--   not_driver             a declined assignment, a released assignment and the assignment of another driver are refused
--   no_coordinates_in_answer
--                          the answer has no lat, lng or accuracy key
--   stored_positions       the stored row holds the coordinates the driver sent (the position is kept, only never returned)
--   table_shape            deny-all RLS, no rights for anon and authenticated, no foreign key to booking_stops
--   erasure_text           erasure_anonymise_person nulls booking_stop_marks
--   grants                 anon and authenticated cannot call driver_mark_stop, service_role can
DO $$
DECLARE
  r      text := '';
  bk     jsonb := jsonb_build_object(
    'trip_type', 'transfer', 'passengers', 2, 'luggage', 1,
    'pickup_date', '2099-01-01', 'pickup_time', '10:00',
    'origin_address', 'Smoke A', 'destination_address', 'Smoke B',
    'client_first_name', 'Smoke', 'client_last_name', 'Test',
    'client_email', 'smoke@example.invalid', 'client_phone', '+999000000000'
  );
  actor  text := '00000000-0000-0000-0000-000000000115';
  bkA    uuid;
  bkB    uuid;
  drv1   uuid;
  drv2   uuid;
  asgA   uuid;
  asgA2  uuid;
  asgB   uuid;
  j      jsonb;
  k      jsonb;
  m      public.booking_stop_marks%ROWTYPE;
  n      integer;
  s      text;
  t      timestamptz;
  b      boolean;
BEGIN
  -- Step 1: two throwaway GNet bookings, two drivers, the stops and the assignments.
  j := public.gnet_intake_new('SMOKE-98-03-A', 'SMOKE-RES-98-03-A', 'PRG-SMK98A', bk, '{}'::jsonb,
         'SMOKE-98-03', 'Smoke Account', 'REQ-98-03', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkA := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-98-03-B', 'SMOKE-RES-98-03-B', 'PRG-SMK98B', bk, '{}'::jsonb,
         'SMOKE-98-03', 'Smoke Account', 'REQ-98-03', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkB := (j ->> 'booking_id')::uuid;
  IF bkA IS NULL OR bkB IS NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 bookings %', j;
  END IF;

  INSERT INTO public.drivers (name, email, phone)
    VALUES ('Smoke Driver One', 'smoke-one-115@example.invalid', '+999000000011') RETURNING id INTO drv1;
  INSERT INTO public.drivers (name, email, phone)
    VALUES ('Smoke Driver Two', 'smoke-two-115@example.invalid', '+999000000012') RETURNING id INTO drv2;

  INSERT INTO public.booking_stops (booking_id, position, free_minutes) VALUES (bkA, 1, 0), (bkA, 2, 0);

  -- A: on board with drv1. B: confirmed with drv1 (never on board).
  PERFORM public.advance_booking_status(bkA, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkA, 'confirmed', 'assigned', 'admin', actor, 'smoke_test',
            jsonb_build_object('driver_id', drv1));
  PERFORM public.advance_booking_status(bkA, 'assigned', 'en_route', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkA, 'en_route', 'on_location', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkA, 'on_location', 'on_board', 'admin', actor, 'smoke_test', '{}'::jsonb);
  IF (SELECT status FROM public.bookings WHERE id = bkA) IS DISTINCT FROM 'on_board' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 setup A is not on_board';
  END IF;
  PERFORM public.advance_booking_status(bkB, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  UPDATE public.bookings SET driver_id = drv1 WHERE id = bkB;

  INSERT INTO public.driver_assignments (booking_id, driver_id) VALUES (bkA, drv1) RETURNING id INTO asgA;
  INSERT INTO public.driver_assignments (booking_id, driver_id) VALUES (bkA, drv2) RETURNING id INTO asgA2;
  INSERT INTO public.driver_assignments (booking_id, driver_id) VALUES (bkB, drv1) RETURNING id INTO asgB;

  -- Step 2 (arrive_saved): arrive on stop 1 with a position.
  j := public.driver_mark_stop(asgA, 1::smallint, 'arrive', 50.1, 14.4, 12);
  IF j ->> 'status' IS DISTINCT FROM 'saved' OR j ->> 'reason' IS NOT NULL
     OR (j ->> 'arrived_has_position')::boolean IS NOT TRUE OR (j ->> 'left_has_position')::boolean IS NOT FALSE
     OR j ->> 'left_at' IS NOT NULL OR (j ->> 'stop')::integer <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 arrive_saved answer %', j;
  END IF;
  IF (j ->> 'arrived_at')::timestamptz IS DISTINCT FROM now() THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 arrive_saved time % is not the server time %', j ->> 'arrived_at', now();
  END IF;
  SELECT * INTO m FROM public.booking_stop_marks WHERE booking_id = bkA AND stop_position = 1;
  IF NOT FOUND OR m.arrived_at IS DISTINCT FROM now() OR m.assignment_id IS DISTINCT FROM asgA OR m.left_at IS NOT NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 arrive_saved row %', to_jsonb(m);
  END IF;
  r := r || 'arrive_saved ';

  -- Step 3 (stored_positions): the position is kept in the table even though the answer never carries it.
  IF m.arrived_lat IS DISTINCT FROM 50.1 OR m.arrived_lng IS DISTINCT FROM 14.4 OR m.arrived_accuracy_m IS DISTINCT FROM 12::real THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 stored_positions %', to_jsonb(m);
  END IF;
  r := r || 'stored_positions ';

  -- Step 4 (no_coordinates_in_answer): no key of the answer is a coordinate or an accuracy.
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(j) kk WHERE kk IN ('lat', 'lng', 'accuracy') OR kk LIKE '%\_lat' OR kk LIKE '%\_lng' OR kk LIKE '%accuracy%') THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 no_coordinates_in_answer %', j;
  END IF;
  r := r || 'no_coordinates_in_answer ';

  -- Step 5 (arrive_replay): the same tap again answers replay with the stored time and a different position changes nothing.
  k := public.driver_mark_stop(asgA, 1::smallint, 'arrive', 51.0, 15.0, 5);
  IF k ->> 'status' IS DISTINCT FROM 'replay' OR k ->> 'arrived_at' IS DISTINCT FROM j ->> 'arrived_at' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 arrive_replay answer %', k;
  END IF;
  SELECT count(*) INTO n FROM public.booking_stop_marks WHERE booking_id = bkA AND stop_position = 1 AND arrived_lat = 50.1;
  IF n <> 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_115 arrive_replay overwrote the first position'; END IF;
  r := r || 'arrive_replay ';

  -- Step 6 (leave_needs_arrive): stop 2 has no arrive yet.
  k := public.driver_mark_stop(asgA, 2::smallint, 'leave', 50.1, 14.4, 12);
  IF k ->> 'status' IS DISTINCT FROM 'refused' OR k ->> 'reason' IS DISTINCT FROM 'not_arrived' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 leave_needs_arrive answer %', k;
  END IF;
  IF EXISTS (SELECT 1 FROM public.booking_stop_marks WHERE booking_id = bkA AND stop_position = 2) THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 leave_needs_arrive wrote a row';
  END IF;
  r := r || 'leave_needs_arrive ';

  -- Step 7 (leave_saved / leave_replay): leave on stop 1.
  k := public.driver_mark_stop(asgA, 1::smallint, 'leave', 50.2, 14.5, 8);
  IF k ->> 'status' IS DISTINCT FROM 'saved' OR (k ->> 'left_has_position')::boolean IS NOT TRUE
     OR (k ->> 'arrived_has_position')::boolean IS NOT TRUE OR k ->> 'arrived_at' IS DISTINCT FROM j ->> 'arrived_at' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 leave_saved answer %', k;
  END IF;
  SELECT * INTO m FROM public.booking_stop_marks WHERE booking_id = bkA AND stop_position = 1;
  IF m.left_at IS NULL OR m.left_at < m.arrived_at OR m.left_at IS DISTINCT FROM now()
     OR m.left_lat IS DISTINCT FROM 50.2 OR m.left_lng IS DISTINCT FROM 14.5 OR m.left_accuracy_m IS DISTINCT FROM 8::real THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 leave_saved row %', to_jsonb(m);
  END IF;
  r := r || 'leave_saved ';
  t := m.left_at;
  k := public.driver_mark_stop(asgA, 1::smallint, 'leave', 52.0, 16.0, 3);
  IF k ->> 'status' IS DISTINCT FROM 'replay' OR (k ->> 'left_at')::timestamptz IS DISTINCT FROM t THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 leave_replay answer %', k;
  END IF;
  SELECT count(*) INTO n FROM public.booking_stop_marks WHERE booking_id = bkA AND stop_position = 1 AND left_lat = 50.2;
  IF n <> 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_115 leave_replay overwrote the first leave position'; END IF;
  r := r || 'leave_replay ';

  -- Step 8 (bad_geo_dropped): a latitude of 200 is saved without a position; so is a missing half; the accuracy goes too.
  k := public.driver_mark_stop(asgA, 2::smallint, 'arrive', 200, 14.4, 12);
  IF k ->> 'status' IS DISTINCT FROM 'saved' OR (k ->> 'arrived_has_position')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 bad_geo_dropped arrive answer %', k;
  END IF;
  SELECT * INTO m FROM public.booking_stop_marks WHERE booking_id = bkA AND stop_position = 2;
  IF NOT FOUND OR m.arrived_lat IS NOT NULL OR m.arrived_lng IS NOT NULL OR m.arrived_accuracy_m IS NOT NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 bad_geo_dropped row %', to_jsonb(m);
  END IF;
  k := public.driver_mark_stop(asgA, 2::smallint, 'leave', 10, NULL, 7);
  IF k ->> 'status' IS DISTINCT FROM 'saved' OR (k ->> 'left_has_position')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 bad_geo_dropped leave answer %', k;
  END IF;
  SELECT * INTO m FROM public.booking_stop_marks WHERE booking_id = bkA AND stop_position = 2;
  IF m.left_at IS NULL OR m.left_lat IS NOT NULL OR m.left_lng IS NOT NULL OR m.left_accuracy_m IS NOT NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 bad_geo_dropped leave row %', to_jsonb(m);
  END IF;
  r := r || 'bad_geo_dropped ';

  -- Step 9 (unknown_stop / bad_event).
  k := public.driver_mark_stop(asgA, 9::smallint, 'arrive', 50.1, 14.4, 12);
  IF k ->> 'status' IS DISTINCT FROM 'refused' OR k ->> 'reason' IS DISTINCT FROM 'unknown_stop' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 unknown_stop answer %', k;
  END IF;
  r := r || 'unknown_stop ';
  k := public.driver_mark_stop(asgA, 1::smallint, 'wave', 50.1, 14.4, 12);
  IF k ->> 'status' IS DISTINCT FROM 'refused' OR k ->> 'reason' IS DISTINCT FROM 'bad_event' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 bad_event answer %', k;
  END IF;
  k := public.driver_mark_stop(asgA, 1::smallint, NULL, 50.1, 14.4, 12);
  IF k ->> 'status' IS DISTINCT FROM 'refused' OR k ->> 'reason' IS DISTINCT FROM 'bad_event' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 bad_event null answer %', k;
  END IF;
  r := r || 'bad_event ';

  -- Step 10 (not_on_board): B is only confirmed.
  k := public.driver_mark_stop(asgB, 1::smallint, 'arrive', 50.1, 14.4, 12);
  IF k ->> 'status' IS DISTINCT FROM 'refused' OR k ->> 'reason' IS DISTINCT FROM 'not_on_board' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 not_on_board answer %', k;
  END IF;
  r := r || 'not_on_board ';

  -- Step 11 (not_driver): the assignment of another driver, then a declined one, then a released one.
  k := public.driver_mark_stop(asgA2, 1::smallint, 'arrive', 50.1, 14.4, 12);
  IF k ->> 'status' IS DISTINCT FROM 'refused' OR k ->> 'reason' IS DISTINCT FROM 'not_driver' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 not_driver other driver answer %', k;
  END IF;
  UPDATE public.driver_assignments SET status = 'declined' WHERE id = asgB;
  k := public.driver_mark_stop(asgB, 1::smallint, 'arrive', 50.1, 14.4, 12);
  IF k ->> 'status' IS DISTINCT FROM 'refused' OR k ->> 'reason' IS DISTINCT FROM 'not_driver' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 not_driver declined answer %', k;
  END IF;
  UPDATE public.driver_assignments SET released_at = now() WHERE id = asgA;
  k := public.driver_mark_stop(asgA, 2::smallint, 'leave', 50.1, 14.4, 12);
  IF k ->> 'status' IS DISTINCT FROM 'refused' OR k ->> 'reason' IS DISTINCT FROM 'not_driver' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 not_driver released answer %', k;
  END IF;
  k := public.driver_mark_stop('00000000-0000-0000-0000-000000000000'::uuid, 1::smallint, 'arrive', 50.1, 14.4, 12);
  IF k ->> 'status' IS DISTINCT FROM 'refused' OR k ->> 'reason' IS DISTINCT FROM 'not_driver' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 not_driver unknown assignment answer %', k;
  END IF;
  r := r || 'not_driver ';

  -- Step 12 (table_shape): deny-all RLS, no rights for anon and authenticated, no foreign key to booking_stops.
  SELECT c.relrowsecurity INTO b FROM pg_class c WHERE c.oid = 'public.booking_stop_marks'::regclass;
  IF b IS NOT TRUE
     OR has_table_privilege('anon', 'public.booking_stop_marks', 'SELECT')
     OR has_table_privilege('authenticated', 'public.booking_stop_marks', 'SELECT')
     OR has_table_privilege('authenticated', 'public.booking_stop_marks', 'INSERT') THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 table_shape rls/privileges';
  END IF;
  SELECT count(*) INTO n FROM pg_constraint
   WHERE conrelid = 'public.booking_stop_marks'::regclass AND contype = 'f' AND confrelid = 'public.booking_stops'::regclass;
  IF n <> 0 THEN RAISE EXCEPTION 'SMOKE_FAIL_115 table_shape has a foreign key to booking_stops'; END IF;
  SELECT count(*) INTO n FROM pg_policy WHERE polrelid = 'public.booking_stop_marks'::regclass;
  IF n <> 4 THEN RAISE EXCEPTION 'SMOKE_FAIL_115 table_shape policies=%', n; END IF;
  r := r || 'table_shape ';

  -- Step 13 (erasure_text): the live erasure function nulls the new location data.
  SELECT pg_get_functiondef('public.erasure_anonymise_person(uuid)'::regprocedure) INTO s;
  IF s NOT LIKE '%booking_stop_marks%' OR s NOT LIKE '%arrived_lat = NULL%' OR s NOT LIKE '%left_accuracy_m = NULL%' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 erasure_text';
  END IF;
  r := r || 'erasure_text ';

  -- Step 14 (grants): anon and authenticated cannot call the new function, service_role can.
  s := 'public.driver_mark_stop(uuid, smallint, text, double precision, double precision, real)';
  IF has_function_privilege('anon', s, 'EXECUTE')
     OR has_function_privilege('authenticated', s, 'EXECUTE')
     OR NOT has_function_privilege('service_role', s, 'EXECUTE') THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 grants driver_mark_stop';
  END IF;
  s := 'public.erasure_anonymise_person(uuid)';
  IF has_function_privilege('anon', s, 'EXECUTE')
     OR has_function_privilege('authenticated', s, 'EXECUTE')
     OR NOT has_function_privilege('service_role', s, 'EXECUTE') THEN
    RAISE EXCEPTION 'SMOKE_FAIL_115 grants erasure_anonymise_person';
  END IF;
  r := r || 'grants ';

  -- Step 15: roll everything back.
  RAISE EXCEPTION 'SMOKE_OK_115 %', r;
END $$;
