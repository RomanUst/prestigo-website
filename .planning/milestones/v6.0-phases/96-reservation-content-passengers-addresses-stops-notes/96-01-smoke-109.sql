-- Rolled-back smoke of migration 109 (Phase 96, plan 96-01).
-- Run by the orchestrator through the Supabase MCP AFTER 109 is applied (plan 96-06).
-- Leaves nothing behind: the block ends in RAISE EXCEPTION, which rolls back every row it wrote
-- (bookings, gnet_bookings, gnet_partners, integration_outbox, passengers, parts, stops, notes).
-- Any failed check raises SMOKE_FAIL_109 <step> instead of SMOKE_OK_109.
-- Success looks like an error whose message starts with: SMOKE_OK_109
-- No real personal data: Smoke / Test / +420000000000 / example.invalid only.
DO $$
DECLARE
  r        text := '';
  bk       uuid;
  n        integer;
  s        text;
  c        jsonb;
  c2       jsonb;
  notes1   jsonb;
  notes2   jsonb;
  i1       jsonb;  -- gnet_intake_new answer, with content
  i2       jsonb;  -- gnet_intake_new answer, without content
  bk_in    jsonb := jsonb_build_object(
    'trip_type', 'transfer', 'passengers', 2, 'luggage', 1,
    'pickup_date', '2099-01-01', 'pickup_time', '10:00',
    'origin_address', 'Smoke A', 'destination_address', 'Smoke B',
    'client_first_name', 'Smoke', 'client_last_name', 'Test',
    'client_email', 'smoke@example.invalid', 'client_phone', '+420000000000'
  );
BEGIN
  -- Step 1: throwaway booking (column list as in gnet_intake_new, booking_source 'manual').
  INSERT INTO public.bookings (
    booking_reference, booking_type, status, leg, trip_type, booking_source,
    passengers, luggage, pickup_date, pickup_time, vehicle_class, amount_eur, amount_czk,
    origin_address, destination_address, client_first_name, client_last_name, client_email, client_phone
  )
  VALUES (
    'PRG-SMK96X', 'confirmed', 'pending', 'outbound', 'transfer', 'manual',
    2, 1, '2099-01-01', '10:00', 'business', 0, 0,
    'Smoke A', 'Smoke B', 'Smoke', 'Test', 'smoke@example.invalid', '+420000000000'
  )
  RETURNING id INTO bk;
  r := r || 'booking ';

  -- Step 2: one call writes everything. Three passengers (one with a 300-character first name), pickup parts with a
  -- lower-case airport code, drop-off parts, two stops, eight notes (the affiliate one asks to be visible), 150 minutes.
  notes1 := jsonb_build_array(
    jsonb_build_object('scope', 'trip', 'body', 'Smoke trip note'),
    jsonb_build_object('scope', 'pickup', 'body', 'Smoke pickup note'),
    jsonb_build_object('scope', 'dropoff', 'body', 'Smoke dropoff note'),
    jsonb_build_object('scope', 'stop', 'stop_position', 1, 'body', 'Smoke stop note'),
    jsonb_build_object('scope', 'driver', 'body', 'Smoke driver note', 'visible_to_driver', true),
    jsonb_build_object('scope', 'affiliate', 'body', 'Smoke affiliate note', 'visible_to_driver', true),
    jsonb_build_object('scope', 'other', 'body', 'Smoke other note', 'context', 'smoke context'),
    jsonb_build_object('scope', 'name_sign', 'body', 'Smoke name sign')
  );
  c := jsonb_build_object(
    'passengers', jsonb_build_array(
      jsonb_build_object('first_name', repeat('A', 300), 'last_name', 'One', 'email', 'one@example.invalid',
                         'phone', '+420000000001', 'phones', jsonb_build_array('+420000000001', '+420000000002')),
      jsonb_build_object('first_name', 'Smoke', 'last_name', 'Two', 'phone', '+420000000003',
                         'phones', jsonb_build_array('+420000000003', '+420000000004')),
      jsonb_build_object('first_name', 'Smoke', 'last_name', 'Two')
    ),
    'parts', jsonb_build_array(
      jsonb_build_object('role', 'pickup', 'line', 'Smoke Terminal 1', 'city', 'Prague', 'country', 'CZ',
                         'airport_iata', 'prg', 'airline_code', 'LH', 'flight_number', '1234'),
      jsonb_build_object('role', 'dropoff', 'line', 'Smoke Street 1', 'city', 'Prague', 'country', 'CZ')
    ),
    'stops', jsonb_build_array(
      jsonb_build_object('address', 'Smoke stop one', 'lat', 50.08, 'lng', 14.43, 'city', 'Prague', 'airport_iata', 'vie'),
      jsonb_build_object('address', 'Smoke stop two', 'line', 'Smoke Line 2', 'country', 'CZ')
    ),
    'notes', notes1,
    'booked_minutes', 150
  );
  PERFORM public.gnet_write_content(bk, c);

  SELECT string_agg(bp.position::text, ',' ORDER BY bp.position) INTO s FROM public.booking_passengers bp WHERE bp.booking_id = bk;
  IF s = '1,2,3' THEN r := r || 'passengers_3 '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_109 passengers=%', s; END IF;

  SELECT char_length(bp.first_name) INTO n FROM public.booking_passengers bp WHERE bp.booking_id = bk AND bp.position = 1;
  IF n = 100 THEN r := r || 'name_clamped '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_109 name_clamped=%', n; END IF;

  SELECT lp.airport_iata INTO s FROM public.booking_location_parts lp WHERE lp.booking_id = bk AND lp.role = 'pickup';
  IF s = 'PRG' THEN r := r || 'iata_upper '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_109 iata_upper=%', s; END IF;

  SELECT count(*) INTO n FROM public.booking_location_parts lp WHERE lp.booking_id = bk;
  IF n = 2 THEN r := r || 'parts_2 '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_109 parts=%', n; END IF;

  SELECT count(*) INTO n FROM public.booking_stops bs
   WHERE bs.booking_id = bk AND bs.free_minutes = 0 AND bs.wait_minutes = 0 AND bs.blocks = 0
     AND bs.fee_eur = 0 AND bs.fee_per_block_eur IS NULL;
  IF n = 2 THEN r := r || 'stops_free0 '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_109 stops_free0=%', n; END IF;

  SELECT bs.airport_iata INTO s FROM public.booking_stops bs WHERE bs.booking_id = bk AND bs.position = 1;
  IF s = 'VIE' THEN r := r || 'stop_iata_upper '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_109 stop_iata=%', s; END IF;

  SELECT count(*) INTO n FROM public.booking_notes bn WHERE bn.booking_id = bk;
  IF n = 8 THEN r := r || 'notes_8 '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_109 notes=%', n; END IF;

  SELECT count(*) INTO n FROM public.booking_notes bn
   WHERE bn.booking_id = bk AND bn.scope = 'affiliate' AND bn.visible_to_driver = false;
  IF n = 1 THEN r := r || 'affiliate_hidden '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_109 affiliate_hidden=%', n; END IF;

  SELECT count(*) INTO n FROM public.booking_notes bn
   WHERE bn.booking_id = bk
     AND ((bn.scope = 'other' AND bn.context = 'smoke context') OR (bn.scope <> 'other' AND bn.context IS NULL));
  IF n = 8 THEN r := r || 'context_other_only '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_109 context=%', n; END IF;

  SELECT b.booked_minutes INTO n FROM public.bookings b WHERE b.id = bk;
  IF n = 150 THEN r := r || 'minutes_150 '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_109 minutes=%', n; END IF;

  -- Step 3: the office hides the driver note; the partner re-sends with a changed driver body (asking to be visible
  -- again) and without the other note. The body follows the partner, the switch stays, the removed note is gone.
  UPDATE public.booking_notes bn SET visible_to_driver = false WHERE bn.booking_id = bk AND bn.scope = 'driver';

  notes2 := jsonb_build_array(
    jsonb_build_object('scope', 'trip', 'body', 'Smoke trip note'),
    jsonb_build_object('scope', 'pickup', 'body', 'Smoke pickup note'),
    jsonb_build_object('scope', 'dropoff', 'body', 'Smoke dropoff note'),
    jsonb_build_object('scope', 'stop', 'stop_position', 1, 'body', 'Smoke stop note'),
    jsonb_build_object('scope', 'driver', 'body', 'Smoke driver note changed', 'visible_to_driver', true),
    jsonb_build_object('scope', 'affiliate', 'body', 'Smoke affiliate note'),
    jsonb_build_object('scope', 'name_sign', 'body', 'Smoke name sign')
  );
  c2 := jsonb_set(c, '{notes}', notes2);
  PERFORM public.gnet_write_content(bk, c2);

  SELECT count(*) INTO n FROM public.booking_notes bn
   WHERE bn.booking_id = bk AND bn.scope = 'driver' AND bn.body = 'Smoke driver note changed' AND bn.visible_to_driver = false;
  IF n = 1 THEN r := r || 'switch_kept '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_109 switch_kept=%', n; END IF;

  SELECT count(*) INTO n FROM public.booking_notes bn WHERE bn.booking_id = bk AND bn.scope = 'other';
  IF n = 0 THEN r := r || 'note_removed '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_109 note_removed=%', n; END IF;

  SELECT count(*) INTO n FROM public.booking_notes bn WHERE bn.booking_id = bk;
  IF n = 7 THEN r := r || 'notes_7 '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_109 notes_after=%', n; END IF;

  -- Boundary: a 51st passenger is left out and the call still succeeds.
  PERFORM public.gnet_write_content(
    bk,
    jsonb_build_object('passengers', (SELECT jsonb_agg(jsonb_build_object('first_name', 'Smoke', 'last_name', g::text)) FROM generate_series(1, 51) g))
  );
  SELECT count(*) INTO n FROM public.booking_passengers bp WHERE bp.booking_id = bk;
  IF n = 50 THEN r := r || 'passenger_cap_50 '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_109 passenger_cap=%', n; END IF;

  -- Step 4: the CHECK refuses an affiliate note that is visible to the driver.
  BEGIN
    INSERT INTO public.booking_notes (booking_id, scope, body, visible_to_driver)
    VALUES (bk, 'affiliate', 'Smoke direct write', true)
    ON CONFLICT (booking_id, scope, COALESCE(stop_position, 0)) DO UPDATE SET visible_to_driver = true;
    RAISE EXCEPTION 'SMOKE_FAIL_109 affiliate_visible_accepted';
  EXCEPTION WHEN check_violation THEN
    r := r || 'affiliate_check ';
  END;

  -- Step 5: gnet_intake_new with a content key writes the content in the same call.
  i1 := public.gnet_intake_new('SMOKE-96-X', 'SMOKE-RES-96-X', 'PRG-SMK96A',
          bk_in || jsonb_build_object('content', jsonb_build_object(
            'passengers', jsonb_build_array(jsonb_build_object('first_name', 'Smoke', 'last_name', 'Intake')),
            'booked_minutes', 120)),
          '{}'::jsonb, 'SMOKE-96', 'Smoke Account 96', 'REQ-96', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  IF i1 ->> 'status' = 'created'
     AND (SELECT count(*) FROM public.booking_passengers bp WHERE bp.booking_id = (i1 ->> 'booking_id')::uuid) = 1
     AND (SELECT b.booked_minutes FROM public.bookings b WHERE b.id = (i1 ->> 'booking_id')::uuid) = 120 THEN
    r := r || 'intake_content ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_109 intake_content %', i1;
  END IF;

  -- Step 6: gnet_intake_new without a content key is exactly the Phase 95 behaviour: created, no content rows.
  i2 := public.gnet_intake_new('SMOKE-96-Y', 'SMOKE-RES-96-Y', 'PRG-SMK96B', bk_in,
          '{}'::jsonb, 'SMOKE-96', 'Smoke Account 96', 'REQ-96', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  IF i2 ->> 'status' = 'created'
     AND (SELECT count(*) FROM public.booking_passengers bp WHERE bp.booking_id = (i2 ->> 'booking_id')::uuid) = 0
     AND (SELECT b.booked_minutes FROM public.bookings b WHERE b.id = (i2 ->> 'booking_id')::uuid) IS NULL THEN
    r := r || 'intake_no_content ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_109 intake_no_content %', i2;
  END IF;

  -- Step 7: roll everything back.
  RAISE EXCEPTION 'SMOKE_OK_109 %', r;
END $$;
