-- Rolled-back smoke of migrations 106 and 107 (Phase 95, plan 95-02).
-- Run by the orchestrator through the Supabase MCP AFTER 106 and 107 are applied (plan 95-07).
-- Leaves nothing behind: the block ends in RAISE EXCEPTION, which rolls back every row it wrote.
-- Any failed check raises SMOKE_FAIL_107 <step> instead of SMOKE_OK_107.
-- Success looks like an error whose message starts with: SMOKE_OK_107
DO $$
DECLARE
  r          text := '';
  bk         uuid;
  n          integer;
BEGIN
  -- Throwaway booking (column list as in gnet_intake_new, booking_source 'manual').
  INSERT INTO public.bookings (
    booking_reference, booking_type, status, leg, trip_type, booking_source,
    passengers, luggage, pickup_date, pickup_time, vehicle_class, amount_eur, amount_czk,
    origin_address, destination_address, client_first_name, client_last_name, client_email, client_phone
  )
  VALUES (
    'PRG-SMK95X', 'confirmed', 'pending', 'outbound', 'transfer', 'manual',
    2, 1, '2099-01-01', '10:00', 'business', 0, 0,
    'Smoke A', 'Smoke B', 'Smoke', 'Test', 'smoke@example.invalid', '+420000000000'
  )
  RETURNING id INTO bk;

  -- Test 1: two passengers, phones stored as a jsonb array.
  INSERT INTO public.booking_passengers (booking_id, position, first_name, last_name, phones)
  VALUES (bk, 1, 'Smoke', 'One', '[{"number":"+420000000000","type":"MOBILE"}]'::jsonb),
         (bk, 2, 'Smoke', 'Two', '[]'::jsonb);
  SELECT count(*) INTO n FROM public.booking_passengers WHERE booking_id = bk;
  IF n = 2 THEN r := r || 'two_passengers '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_107 passengers=%', n; END IF;

  BEGIN
    INSERT INTO public.booking_passengers (booking_id, position) VALUES (bk, 1);
    RAISE EXCEPTION 'SMOKE_FAIL_107 passenger_position_not_unique';
  EXCEPTION WHEN unique_violation THEN
    r := r || 'passenger_position_unique ';
  END;

  -- Test 2: pickup location parts with an airport code; a lower-case code is rejected.
  INSERT INTO public.booking_location_parts (booking_id, role, line, city, country, airport_iata, airline_code, flight_number)
  VALUES (bk, 'pickup', 'Terminal 1', 'Prague', 'CZ', 'PRG', 'OK', 'OK123');
  r := r || 'pickup_parts ';

  BEGIN
    INSERT INTO public.booking_location_parts (booking_id, role, airport_iata) VALUES (bk, 'dropoff', 'prg');
    RAISE EXCEPTION 'SMOKE_FAIL_107 iata_lowercase_accepted';
  EXCEPTION WHEN check_violation THEN
    r := r || 'iata_check ';
  END;

  -- Test 3: notes. A stop note needs its position, a trip note must not have one.
  INSERT INTO public.booking_notes (booking_id, scope, stop_position, body) VALUES (bk, 'stop', 2, 'Stop two note');
  INSERT INTO public.booking_notes (booking_id, scope, stop_position, body) VALUES (bk, 'trip', NULL, 'Trip note');
  r := r || 'notes ';

  BEGIN
    INSERT INTO public.booking_notes (booking_id, scope, stop_position, body) VALUES (bk, 'trip', 1, 'bad');
    RAISE EXCEPTION 'SMOKE_FAIL_107 trip_note_with_position_accepted';
  EXCEPTION WHEN check_violation THEN
    r := r || 'note_scope_position_check ';
  END;

  BEGIN
    INSERT INTO public.booking_notes (booking_id, scope, stop_position, body) VALUES (bk, 'trip', NULL, 'second trip note');
    RAISE EXCEPTION 'SMOKE_FAIL_107 duplicate_trip_note_accepted';
  EXCEPTION WHEN unique_violation THEN
    r := r || 'note_scope_unique ';
  END;

  -- Test 4: booking_stops takes position 12 (was capped at 5) with free_minutes 0 and the new address parts.
  INSERT INTO public.booking_stops (booking_id, position, address, free_minutes, line, city, airport_iata, note)
  VALUES (bk, 12, 'Smoke stop', 0, 'Line 12', 'Prague', 'PRG', 'stop note');
  r := r || 'stop_position_12 ';

  BEGIN
    INSERT INTO public.booking_stops (booking_id, position, free_minutes) VALUES (bk, 21, 0);
    RAISE EXCEPTION 'SMOKE_FAIL_107 stop_position_21_accepted';
  EXCEPTION WHEN check_violation THEN
    r := r || 'stop_position_cap_20 ';
  END;

  -- Test 5: fleet_vehicles. A second row with the same plate is a unique violation.
  INSERT INTO public.fleet_vehicles (make, model, color, plate, year, vehicle_class)
  VALUES ('Mercedes-Benz', 'E-Class', 'black', 'SMK 9500', 2025, 'business');
  r := r || 'vehicle_inserted ';

  BEGIN
    INSERT INTO public.fleet_vehicles (make, model, plate) VALUES ('Mercedes-Benz', 'S-Class', 'SMK 9500');
    RAISE EXCEPTION 'SMOKE_FAIL_107 duplicate_plate_accepted';
  EXCEPTION WHEN unique_violation THEN
    r := r || 'plate_unique ';
  END;

  -- Test 6: the exchange log takes an incoming message linked to the booking; a bad direction is rejected.
  INSERT INTO public.gnet_exchange_log (booking_id, transaction_id, direction, kind, http_status, success, request_body)
  VALUES (bk, 'SMOKE-95-X', 'in', 'farmin_new', 200, true, '{"smoke":true}'::jsonb);
  r := r || 'exchange_logged ';

  BEGIN
    INSERT INTO public.gnet_exchange_log (direction, kind) VALUES ('sideways', 'farmin_new');
    RAISE EXCEPTION 'SMOKE_FAIL_107 bad_direction_accepted';
  EXCEPTION WHEN check_violation THEN
    r := r || 'direction_check ';
  END;

  -- Test 7: the test flag defaults to false on the throwaway booking.
  IF (SELECT is_test FROM public.bookings WHERE id = bk) IS FALSE THEN
    r := r || 'is_test_false ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_107 is_test_default';
  END IF;

  -- Test 8: deleting the vehicle clears driver_assignments.vehicle_id; deleting the booking cascades to the content
  -- tables and keeps the exchange log row with booking_id NULL. (driver_assignments needs a driver row, which the
  -- smoke does not create; the ON DELETE SET NULL rule is read from the catalog instead.)
  IF EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid = 'public.driver_assignments'::regclass
      AND c.confrelid = 'public.fleet_vehicles'::regclass
      AND c.confdeltype = 'n'
  ) THEN
    r := r || 'vehicle_fk_set_null ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_107 vehicle_fk_set_null';
  END IF;

  DELETE FROM public.bookings WHERE id = bk;
  SELECT (SELECT count(*) FROM public.booking_passengers WHERE booking_id = bk)
       + (SELECT count(*) FROM public.booking_location_parts WHERE booking_id = bk)
       + (SELECT count(*) FROM public.booking_notes WHERE booking_id = bk)
       + (SELECT count(*) FROM public.booking_stops WHERE booking_id = bk)
    INTO n;
  IF n = 0 THEN r := r || 'cascade_clean '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_107 cascade_left=%', n; END IF;

  IF (SELECT count(*) FROM public.gnet_exchange_log WHERE transaction_id = 'SMOKE-95-X' AND booking_id IS NULL) = 1 THEN
    r := r || 'exchange_log_kept ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_107 exchange_log_kept';
  END IF;

  RAISE EXCEPTION 'SMOKE_OK_107 %', r;
END $$;
