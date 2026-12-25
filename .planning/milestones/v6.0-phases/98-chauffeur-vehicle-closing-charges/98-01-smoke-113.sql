-- Rolled-back smoke of migration 113 (Phase 98, plan 98-01).
-- Run by the orchestrator through the Supabase MCP AFTER 113 is applied (plan 98-17).
-- Leaves nothing behind: the block ends in RAISE EXCEPTION, which rolls back every row it wrote
-- (bookings, gnet_bookings, driver_assignments, drivers, fleet_vehicles, status log rows, queued pg_net calls).
-- Any failed check raises SMOKE_FAIL_113 <step> instead of SMOKE_OK_113.
-- Success looks like an error whose message starts with: SMOKE_OK_113
-- No real personal data: Smoke / Test / +999000000000 / example.invalid only; plates start with SMK. Throwaway GNet
-- bookings are made through gnet_intake_new (transaction ids SMOKE-98-01-A..D, account SMOKE-98-01), as the 95..97
-- smokes do. Assignments are inserted without a status so the table default applies.
-- What it proves (one token per rule):
--   fleet_empty_before   informational: fleet rows that do not start with SMK (expected 0 before the first real vehicle)
--   plate_norm           a plate that differs only by trailing space collides (unique_violation); a lower-case or
--                        underscore plate is refused (check_violation); a NULL class is refused (not_null_violation)
--   settings_defaults    pricing_globals id 1 carries 15 / 60 free minutes; airport below city is refused
--   trip_set             the preview lists A (back_to_confirmed) and B (status_unchanged), C under started, never D,
--                        and the driver whose default the vehicle is
--   release              fleet_deactivate_vehicle releases A and B, leaves C, clears the default, switches the vehicle
--                        off, sends nothing to GNet (no_gnet_push), logs the step back with source fleet_vehicle_off,
--                        and answers already_off the second time
--   calendar_trigger     driver_assignments_gcal_sync fires on vehicle_id and released_at
--   grants               anon and authenticated cannot call the new functions; service_role can call the two public
--                        ones and nobody but the owner can call the trip-set helper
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
  actor  text := '00000000-0000-0000-0000-000000000113';
  bkA    uuid;
  bkB    uuid;
  bkC    uuid;
  bkD    uuid;
  v1     uuid;
  v2     uuid;
  drv1   uuid;
  drv2   uuid;
  asgA   uuid;
  asgB   uuid;
  asgC   uuid;
  asgD1  uuid;
  asgD2  uuid;
  j      jsonb;
  k      jsonb;
  n      integer;
  n2     integer;
  s      text;
  s2     text;
  d      uuid;
  tg     text;
  b      boolean;
BEGIN
  -- Step 1: informational count of real fleet rows (expected 0 before the first vehicle is entered by hand).
  SELECT count(*) INTO n FROM public.fleet_vehicles WHERE plate NOT LIKE 'SMK%';
  r := r || 'fleet_empty_before=' || n || ' ';

  -- Step 2: plate_norm.
  INSERT INTO public.fleet_vehicles (make, model, plate, vehicle_class)
    VALUES ('Smoke', 'One', 'SMK 113A', 'business') RETURNING id INTO v1;
  INSERT INTO public.fleet_vehicles (make, model, plate, vehicle_class)
    VALUES ('Smoke', 'Two', 'SMK 113B', 'first_class') RETURNING id INTO v2;
  BEGIN
    INSERT INTO public.fleet_vehicles (make, model, plate, vehicle_class)
      VALUES ('Smoke', 'Dup', 'SMK 113A ', 'business');
    RAISE EXCEPTION 'SMOKE_FAIL_113 plate_norm duplicate was accepted';
  EXCEPTION WHEN unique_violation THEN
    r := r || 'plate_norm_unique ';
  END;
  BEGIN
    INSERT INTO public.fleet_vehicles (make, model, plate, vehicle_class)
      VALUES ('Smoke', 'Low', 'smk_1', 'business');
    RAISE EXCEPTION 'SMOKE_FAIL_113 plate_norm bad plate was accepted';
  EXCEPTION WHEN check_violation THEN
    r := r || 'plate_norm_format ';
  END;
  BEGIN
    INSERT INTO public.fleet_vehicles (make, model, plate, vehicle_class)
      VALUES ('Smoke', 'NoClass', 'SMK 113C', NULL);
    RAISE EXCEPTION 'SMOKE_FAIL_113 plate_norm null class was accepted';
  EXCEPTION WHEN not_null_violation THEN
    r := r || 'plate_norm_class ';
  END;

  -- Step 3: settings_defaults.
  SELECT pg.pickup_free_wait_city_min, pg.pickup_free_wait_airport_min INTO n, n2
    FROM public.pricing_globals pg WHERE pg.id = 1;
  IF n IS DISTINCT FROM 15 OR n2 IS DISTINCT FROM 60 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_113 settings_defaults city=% airport=%', n, n2;
  END IF;
  BEGIN
    UPDATE public.pricing_globals SET pickup_free_wait_airport_min = 10 WHERE id = 1;
    RAISE EXCEPTION 'SMOKE_FAIL_113 settings_defaults airport below city was accepted';
  EXCEPTION WHEN check_violation THEN
    r := r || 'settings_defaults ';
  END;

  -- Step 4: four throwaway bookings, two drivers, assignments.
  j := public.gnet_intake_new('SMOKE-98-01-A', 'SMOKE-RES-98-01-A', 'PRG-SMK98A', bk, '{}'::jsonb,
         'SMOKE-98-01', 'Smoke Account', 'REQ-98-01', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkA := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-98-01-B', 'SMOKE-RES-98-01-B', 'PRG-SMK98B', bk, '{}'::jsonb,
         'SMOKE-98-01', 'Smoke Account', 'REQ-98-01', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkB := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-98-01-C', 'SMOKE-RES-98-01-C', 'PRG-SMK98C', bk, '{}'::jsonb,
         'SMOKE-98-01', 'Smoke Account', 'REQ-98-01', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkC := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-98-01-D', 'SMOKE-RES-98-01-D', 'PRG-SMK98D', bk, '{}'::jsonb,
         'SMOKE-98-01', 'Smoke Account', 'REQ-98-01', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkD := (j ->> 'booking_id')::uuid;
  IF bkA IS NULL OR bkB IS NULL OR bkC IS NULL OR bkD IS NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_113 bookings %', j;
  END IF;

  INSERT INTO public.drivers (name, email, phone, default_vehicle_id)
    VALUES ('Smoke Driver One', 'smoke-one@example.invalid', '+999000000001', v1) RETURNING id INTO drv1;
  INSERT INTO public.drivers (name, email, phone)
    VALUES ('Smoke Driver Two', 'smoke-two@example.invalid', '+999000000002') RETURNING id INTO drv2;

  -- A: assigned. B: left pending. C: on the way. D: an older assignment on V1, a newer one on V2.
  PERFORM public.advance_booking_status(bkA, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkA, 'confirmed', 'assigned', 'admin', actor, 'smoke_test',
            jsonb_build_object('driver_id', drv1));
  PERFORM public.advance_booking_status(bkC, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkC, 'confirmed', 'assigned', 'admin', actor, 'smoke_test',
            jsonb_build_object('driver_id', drv2));
  PERFORM public.advance_booking_status(bkC, 'assigned', 'en_route', 'admin', actor, 'smoke_test', '{}'::jsonb);
  UPDATE public.bookings SET driver_id = drv2 WHERE id = bkB;

  INSERT INTO public.driver_assignments (booking_id, driver_id, vehicle_id)
    VALUES (bkA, drv1, v1) RETURNING id INTO asgA;
  INSERT INTO public.driver_assignments (booking_id, driver_id, vehicle_id)
    VALUES (bkB, drv2, v1) RETURNING id INTO asgB;
  INSERT INTO public.driver_assignments (booking_id, driver_id, vehicle_id)
    VALUES (bkC, drv2, v1) RETURNING id INTO asgC;
  INSERT INTO public.driver_assignments (booking_id, driver_id, vehicle_id, created_at)
    VALUES (bkD, drv1, v1, now() - interval '2 hours') RETURNING id INTO asgD1;
  INSERT INTO public.driver_assignments (booking_id, driver_id, vehicle_id, created_at)
    VALUES (bkD, drv2, v2, now() - interval '1 hour') RETURNING id INTO asgD2;

  -- Step 4 checks: trip_set.
  j := public.fleet_vehicle_trips(v1);
  IF jsonb_array_length(j -> 'trips') <> 2 THEN RAISE EXCEPTION 'SMOKE_FAIL_113 trip_set trips %', j; END IF;
  SELECT x ->> 'result' INTO s FROM jsonb_array_elements(j -> 'trips') x WHERE x ->> 'booking_id' = bkA::text;
  SELECT x ->> 'result' INTO s2 FROM jsonb_array_elements(j -> 'trips') x WHERE x ->> 'booking_id' = bkB::text;
  IF s IS DISTINCT FROM 'back_to_confirmed' OR s2 IS DISTINCT FROM 'status_unchanged' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_113 trip_set results a=% b=%', s, s2;
  END IF;
  IF jsonb_array_length(j -> 'started') <> 1 OR (j -> 'started' -> 0 ->> 'booking_id') IS DISTINCT FROM bkC::text THEN
    RAISE EXCEPTION 'SMOKE_FAIL_113 trip_set started %', j;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(j -> 'trips') x WHERE x ->> 'booking_id' = bkD::text) THEN
    RAISE EXCEPTION 'SMOKE_FAIL_113 trip_set lists D %', j;
  END IF;
  IF jsonb_array_length(j -> 'default_drivers') <> 1 OR (j -> 'default_drivers' -> 0 ->> 'id') IS DISTINCT FROM drv1::text THEN
    RAISE EXCEPTION 'SMOKE_FAIL_113 trip_set default_drivers %', j;
  END IF;
  k := public.fleet_vehicle_trips('00000000-0000-0000-0000-000000000000'::uuid);
  IF jsonb_array_length(k -> 'trips') <> 0 OR jsonb_array_length(k -> 'started') <> 0 OR jsonb_array_length(k -> 'default_drivers') <> 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_113 trip_set unknown vehicle %', k;
  END IF;
  r := r || 'trip_set ';

  -- Step 5: release.
  SELECT count(*) INTO n FROM public.gnet_status_pushes WHERE booking_id IN (bkA, bkB, bkC, bkD);
  j := public.fleet_deactivate_vehicle(v1, actor);
  IF j ->> 'status' IS DISTINCT FROM 'switched_off' OR jsonb_array_length(j -> 'released') <> 2
     OR jsonb_array_length(j -> 'started') <> 1 OR (j ->> 'cleared_defaults')::integer <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_113 release answer %', j;
  END IF;
  SELECT status, driver_id INTO s, d FROM public.bookings WHERE id = bkA;
  IF s IS DISTINCT FROM 'confirmed' OR d IS NOT NULL THEN RAISE EXCEPTION 'SMOKE_FAIL_113 release A status=% driver=%', s, d; END IF;
  SELECT status, driver_id INTO s, d FROM public.bookings WHERE id = bkB;
  IF s IS DISTINCT FROM 'pending' OR d IS NOT NULL THEN RAISE EXCEPTION 'SMOKE_FAIL_113 release B status=% driver=%', s, d; END IF;
  SELECT status, driver_id INTO s, d FROM public.bookings WHERE id = bkC;
  IF s IS DISTINCT FROM 'en_route' OR d IS DISTINCT FROM drv2 THEN RAISE EXCEPTION 'SMOKE_FAIL_113 release C status=% driver=%', s, d; END IF;
  FOREACH d IN ARRAY ARRAY[asgA, asgB] LOOP
    SELECT status, (released_at IS NOT NULL) INTO s, b FROM public.driver_assignments WHERE id = d;
    IF s IS DISTINCT FROM 'declined' OR b IS NOT TRUE THEN RAISE EXCEPTION 'SMOKE_FAIL_113 release assignment % status=% released=%', d, s, b; END IF;
  END LOOP;
  SELECT status, (released_at IS NOT NULL) INTO s, b FROM public.driver_assignments WHERE id = asgC;
  IF s = 'declined' OR b IS TRUE THEN RAISE EXCEPTION 'SMOKE_FAIL_113 release C assignment touched'; END IF;
  SELECT status, (released_at IS NOT NULL) INTO s, b FROM public.driver_assignments WHERE id = asgD2;
  IF s = 'declined' OR b IS TRUE THEN RAISE EXCEPTION 'SMOKE_FAIL_113 release D assignment touched'; END IF;
  IF (SELECT default_vehicle_id FROM public.drivers WHERE id = drv1) IS NOT NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_113 release default not cleared';
  END IF;
  IF (SELECT active FROM public.fleet_vehicles WHERE id = v1) IS NOT FALSE THEN
    RAISE EXCEPTION 'SMOKE_FAIL_113 release vehicle still active';
  END IF;
  SELECT count(*) INTO n2 FROM public.gnet_status_pushes WHERE booking_id IN (bkA, bkB, bkC, bkD);
  IF n2 <> n THEN RAISE EXCEPTION 'SMOKE_FAIL_113 no_gnet_push before=% after=%', n, n2; END IF;
  r := r || 'no_gnet_push ';
  SELECT count(*) INTO n FROM public.booking_status_log
   WHERE booking_id = bkA AND from_status = 'assigned' AND to_status = 'confirmed' AND source = 'fleet_vehicle_off';
  IF n <> 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_113 release status log rows=%', n; END IF;
  k := public.fleet_deactivate_vehicle(v1, actor);
  IF k ->> 'status' IS DISTINCT FROM 'already_off' THEN RAISE EXCEPTION 'SMOKE_FAIL_113 release second call %', k; END IF;
  k := public.fleet_deactivate_vehicle('00000000-0000-0000-0000-000000000000'::uuid, actor);
  IF k ->> 'status' IS DISTINCT FROM 'refused' OR k ->> 'reason' IS DISTINCT FROM 'not_found' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_113 release unknown vehicle %', k;
  END IF;
  r := r || 'release ';

  -- Step 6: calendar_trigger.
  SELECT pg_get_triggerdef(t.oid) INTO tg
    FROM pg_trigger t
   WHERE t.tgrelid = 'public.driver_assignments'::regclass AND t.tgname = 'driver_assignments_gcal_sync';
  IF tg IS NULL OR tg NOT LIKE '%vehicle_id%' OR tg NOT LIKE '%released_at%' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_113 calendar_trigger %', tg;
  END IF;
  r := r || 'calendar_trigger ';

  -- Step 7: grants.
  FOREACH s IN ARRAY ARRAY['public.fleet_vehicle_trips(uuid)', 'public.fleet_deactivate_vehicle(uuid, text)'] LOOP
    IF has_function_privilege('anon', s, 'EXECUTE')
       OR has_function_privilege('authenticated', s, 'EXECUTE')
       OR NOT has_function_privilege('service_role', s, 'EXECUTE') THEN
      RAISE EXCEPTION 'SMOKE_FAIL_113 grants %', s;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.fleet_vehicle_trip_set(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.fleet_vehicle_trip_set(uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.fleet_vehicle_trip_set(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'SMOKE_FAIL_113 grants trip_set helper is callable';
  END IF;
  r := r || 'grants ';

  -- Step 8: roll everything back.
  RAISE EXCEPTION 'SMOKE_OK_113 %', r;
END $$;
