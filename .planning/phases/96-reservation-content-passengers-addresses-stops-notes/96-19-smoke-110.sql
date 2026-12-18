-- Rolled-back smoke of migration 110 (Phase 96, plan 96-19).
-- Run by the orchestrator through the Supabase MCP AFTER 110 is applied (plan 96-24).
-- Leaves nothing behind: the block ends in RAISE EXCEPTION, which rolls back every row it wrote
-- (bookings, gnet_bookings, gnet_partners, integration_outbox, passengers, stops, notes, audit rows, identity rows).
-- Any failed check raises SMOKE_FAIL_110 <step> instead of SMOKE_OK_110.
-- Success looks like an error whose message starts with: SMOKE_OK_110
-- No real personal data: Smoke / Test / +420000000000 / +999000000xx (unassigned country code; the phone normaliser
-- drops +4200 placeholders, so the erasure phone checks need another fake shape) / example.invalid only.
-- What it proves: the three CR-01 paths end hidden (other_changed_hidden, stop_shift_hidden, resend_hidden), the first
-- write keeps the 109 defaults, the two-argument call of gnet_intake_new still resolves, a partner UPDATE is atomic
-- (WR-06), the office switch is audited and refuses changed text (WR-10), erasure finds passengers 2..n (WR-07).
DO $$
DECLARE
  r        text := '';
  bkA      uuid;
  bkB      uuid;
  bkC      uuid;
  gb       uuid;     -- the booking made by gnet_intake_new
  idn      uuid;     -- throwaway contact identity
  n        integer;
  s        text;
  j        jsonb;
  i1       jsonb;
  n_trip   jsonb;
  n_pick   jsonb;
  n_drop   jsonb;
  n_stop1  jsonb;
  n_stop2  jsonb;
  n_driver jsonb;
  n_aff    jsonb;
  n_other  jsonb;
  n_other2 jsonb;
  n_sign   jsonb;
  c        jsonb;
  bk_in    jsonb := jsonb_build_object(
    'trip_type', 'transfer', 'passengers', 2, 'luggage', 1,
    'pickup_date', '2099-01-01', 'pickup_time', '10:00',
    'origin_address', 'Smoke A', 'destination_address', 'Smoke B',
    'client_first_name', 'Smoke', 'client_last_name', 'Test',
    'client_email', 'smoke@example.invalid', 'client_phone', '+420000000000'
  );
  upd_in   jsonb := jsonb_build_object(
    'pickup_date', '2099-01-02', 'pickup_time', '11:30', 'vehicle_class', 'business', 'trip_type', 'transfer',
    'hours', NULL, 'luggage', 2, 'flight_number', NULL,
    'origin_address', 'Smoke A2', 'destination_address', 'Smoke B2', 'passengers', 2,
    'client_first_name', 'Smoke', 'client_last_name', 'Test',
    'client_email', 'smoke@example.invalid', 'client_phone', '+420000000000'
  );
  snap_in  jsonb := jsonb_build_object(
    'raw_payload', jsonb_build_object('smoke', true), 'requested_vehicle_type', 'SEDAN',
    'mapped_vehicle_class', 'business', 'mapping_exact', true,
    'pickup_tz', 'Europe/Prague', 'pickup_tz_source', 'default'
  );
BEGIN
  -- Step 0: three throwaway bookings (column list as in gnet_intake_new, booking_source 'manual'; C is cancelled).
  INSERT INTO public.bookings (
    booking_reference, booking_type, status, leg, trip_type, booking_source,
    passengers, luggage, pickup_date, pickup_time, vehicle_class, amount_eur, amount_czk,
    origin_address, destination_address, client_first_name, client_last_name, client_email, client_phone
  )
  VALUES (
    'PRG-SMK110A', 'confirmed', 'pending', 'outbound', 'transfer', 'manual',
    2, 1, '2099-01-01', '10:00', 'business', 0, 0,
    'Smoke A', 'Smoke B', 'Smoke', 'Test', 'smoke@example.invalid', '+420000000000'
  )
  RETURNING id INTO bkA;

  INSERT INTO public.bookings (
    booking_reference, booking_type, status, leg, trip_type, booking_source,
    passengers, luggage, pickup_date, pickup_time, vehicle_class, amount_eur, amount_czk,
    origin_address, destination_address, client_first_name, client_last_name, client_email, client_phone
  )
  VALUES (
    'PRG-SMK110B', 'confirmed', 'pending', 'outbound', 'transfer', 'manual',
    2, 1, '2099-01-01', '10:00', 'business', 0, 0,
    'Smoke A', 'Smoke B', 'Smoke', 'Test', 'smoke@example.invalid', '+420000000000'
  )
  RETURNING id INTO bkB;

  INSERT INTO public.bookings (
    booking_reference, booking_type, status, leg, trip_type, booking_source,
    passengers, luggage, pickup_date, pickup_time, vehicle_class, amount_eur, amount_czk,
    origin_address, destination_address, client_first_name, client_last_name, client_email, client_phone
  )
  VALUES (
    'PRG-SMK110C', 'confirmed', 'cancelled', 'outbound', 'transfer', 'manual',
    2, 1, '2099-01-01', '10:00', 'business', 0, 0,
    'Smoke A', 'Smoke B', 'Smoke', 'Test', 'smoke@example.invalid', '+420000000000'
  )
  RETURNING id INTO bkC;
  r := r || 'bookings ';

  -- Step 1: drop_create_3arg - the two-argument function is gone, exactly one writer with three arguments remains.
  SELECT count(*), max(p.pronargs) INTO n, s
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.proname = 'gnet_write_content';
  IF n = 1 AND s = '3' THEN r := r || 'drop_create_3arg '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 drop_create_3arg count=% args=%', n, s; END IF;

  -- The notes the GNet mapper sends (VISIBLE_SCOPES: trip, pickup, dropoff, stop, driver, name_sign ON; other OFF).
  n_trip   := jsonb_build_object('scope', 'trip', 'body', 'Smoke trip note', 'visible_to_driver', true);
  n_pick   := jsonb_build_object('scope', 'pickup', 'body', 'Smoke pickup note', 'visible_to_driver', true);
  n_drop   := jsonb_build_object('scope', 'dropoff', 'body', 'Smoke dropoff note', 'visible_to_driver', true);
  n_stop1  := jsonb_build_object('scope', 'stop', 'stop_position', 1, 'body', 'Smoke stop A', 'visible_to_driver', true);
  n_stop2  := jsonb_build_object('scope', 'stop', 'stop_position', 2, 'body', 'Smoke stop B', 'visible_to_driver', true);
  n_driver := jsonb_build_object('scope', 'driver', 'body', 'Smoke driver note', 'visible_to_driver', true);
  n_aff    := jsonb_build_object('scope', 'affiliate', 'body', 'Smoke affiliate note', 'visible_to_driver', true);
  n_other  := jsonb_build_object('scope', 'other', 'body', 'Smoke other note', 'context', 'smoke context', 'visible_to_driver', false);
  n_other2 := jsonb_build_object('scope', 'other', 'body', 'Smoke other note, now longer', 'context', 'smoke context', 'visible_to_driver', false);
  n_sign   := jsonb_build_object('scope', 'name_sign', 'body', 'Smoke name sign', 'visible_to_driver', true);

  -- Step 2: first_write_defaults - a TWO-argument call on booking A (the way gnet_intake_new and the backfill call it).
  c := jsonb_build_object('notes', jsonb_build_array(n_trip, n_pick, n_drop, n_stop1, n_stop2, n_driver, n_aff, n_other, n_sign));
  PERFORM public.gnet_write_content(bkA, c);

  SELECT count(*) INTO n FROM public.booking_notes bn WHERE bn.booking_id = bkA;
  IF n <> 9 THEN RAISE EXCEPTION 'SMOKE_FAIL_110 first_write_defaults notes=%', n; END IF;
  SELECT count(*) INTO n FROM public.booking_notes bn
   WHERE bn.booking_id = bkA AND bn.visible_to_driver
     AND bn.scope IN ('trip', 'pickup', 'dropoff', 'stop', 'driver', 'name_sign');
  IF n <> 7 THEN RAISE EXCEPTION 'SMOKE_FAIL_110 first_write_defaults visible=%', n; END IF;
  SELECT count(*) INTO n FROM public.booking_notes bn
   WHERE bn.booking_id = bkA AND bn.scope IN ('other', 'affiliate') AND NOT bn.visible_to_driver;
  IF n <> 2 THEN RAISE EXCEPTION 'SMOKE_FAIL_110 first_write_defaults hidden=%', n; END IF;
  r := r || 'first_write_defaults ';

  -- Step 3: the office decides directly: other ON, trip OFF, stop 2 OFF.
  UPDATE public.booking_notes bn SET visible_to_driver = true WHERE bn.booking_id = bkA AND bn.scope = 'other';
  UPDATE public.booking_notes bn SET visible_to_driver = false WHERE bn.booking_id = bkA AND bn.scope = 'trip';
  UPDATE public.booking_notes bn SET visible_to_driver = false WHERE bn.booking_id = bkA AND bn.scope = 'stop' AND bn.stop_position = 2;

  -- Step 4: same_text_kept - a partner UPDATE with the identical notes keeps every office decision (R3).
  PERFORM public.gnet_write_content(bkA, c, true);
  SELECT count(*) INTO n FROM public.booking_notes bn
   WHERE bn.booking_id = bkA
     AND ((bn.scope = 'other' AND bn.visible_to_driver)
       OR (bn.scope = 'trip' AND NOT bn.visible_to_driver)
       OR (bn.scope = 'stop' AND bn.stop_position = 2 AND NOT bn.visible_to_driver)
       OR (bn.scope = 'stop' AND bn.stop_position = 1 AND bn.visible_to_driver));
  IF n = 4 THEN r := r || 'same_text_kept '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 same_text_kept=%', n; END IF;

  -- Step 5: other_changed_hidden (path 1) - the merged 'other' note comes back with longer text: hidden.
  c := jsonb_build_object('notes', jsonb_build_array(n_trip, n_pick, n_drop, n_stop1, n_stop2, n_driver, n_aff, n_other2, n_sign));
  PERFORM public.gnet_write_content(bkA, c, true);
  SELECT count(*) INTO n FROM public.booking_notes bn
   WHERE bn.booking_id = bkA AND bn.scope = 'other' AND bn.body = 'Smoke other note, now longer' AND NOT bn.visible_to_driver;
  IF n = 1 THEN r := r || 'other_changed_hidden '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 other_changed_hidden=%', n; END IF;

  -- Step 6: stop_shift_hidden and note_removed (path 2) - stop B (hidden) moves from position 2 to position 1, the trip
  -- note is dropped: stop/1 now holds 'Smoke stop B' and is hidden, stop/2 and trip are gone.
  c := jsonb_build_object('notes', jsonb_build_array(
         n_pick, n_drop, jsonb_set(n_stop2, '{stop_position}', '1'::jsonb), n_driver, n_aff, n_other2, n_sign));
  PERFORM public.gnet_write_content(bkA, c, true);
  SELECT count(*) INTO n FROM public.booking_notes bn
   WHERE bn.booking_id = bkA AND bn.scope = 'stop' AND bn.stop_position = 1 AND bn.body = 'Smoke stop B' AND NOT bn.visible_to_driver;
  IF n = 1 THEN r := r || 'stop_shift_hidden '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 stop_shift_hidden=%', n; END IF;
  SELECT count(*) INTO n FROM public.booking_notes bn
   WHERE bn.booking_id = bkA AND ((bn.scope = 'stop' AND bn.stop_position = 2) OR bn.scope = 'trip');
  IF n = 0 THEN r := r || 'note_removed '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 note_removed=%', n; END IF;

  -- Step 7: resend_hidden (path 3), update_new_text_hidden, name_sign_follows, affiliate_hidden - the trip note is sent
  -- again with its original text after it was dropped, the driver note has new text, the name sign changed.
  c := jsonb_build_object('notes', jsonb_build_array(
         n_trip, n_pick, n_drop, jsonb_set(n_stop2, '{stop_position}', '1'::jsonb),
         jsonb_build_object('scope', 'driver', 'body', 'Smoke driver note changed', 'visible_to_driver', true),
         n_aff, n_other2,
         jsonb_build_object('scope', 'name_sign', 'body', 'Smoke name sign changed', 'visible_to_driver', true)));
  PERFORM public.gnet_write_content(bkA, c, true);
  SELECT count(*) INTO n FROM public.booking_notes bn WHERE bn.booking_id = bkA AND bn.scope = 'trip' AND NOT bn.visible_to_driver;
  IF n = 1 THEN r := r || 'resend_hidden '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 resend_hidden=%', n; END IF;
  SELECT count(*) INTO n FROM public.booking_notes bn
   WHERE bn.booking_id = bkA AND bn.scope = 'driver' AND bn.body = 'Smoke driver note changed' AND NOT bn.visible_to_driver;
  IF n = 1 THEN r := r || 'update_new_text_hidden '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 update_new_text_hidden=%', n; END IF;
  SELECT count(*) INTO n FROM public.booking_notes bn
   WHERE bn.booking_id = bkA AND bn.scope = 'name_sign' AND bn.body = 'Smoke name sign changed' AND bn.visible_to_driver;
  IF n = 1 THEN r := r || 'name_sign_follows '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 name_sign_follows=%', n; END IF;
  SELECT count(*) INTO n FROM public.booking_notes bn WHERE bn.booking_id = bkA AND bn.scope = 'affiliate' AND NOT bn.visible_to_driver;
  IF n = 1 THEN r := r || 'affiliate_hidden '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 affiliate_hidden=%', n; END IF;
  SELECT count(*) INTO n FROM public.booking_notes bn
   WHERE bn.booking_id = bkA
     AND ((bn.scope IN ('pickup', 'dropoff') AND bn.visible_to_driver)
       OR (bn.scope = 'stop' AND bn.stop_position = 1 AND NOT bn.visible_to_driver)
       OR (bn.scope = 'other' AND NOT bn.visible_to_driver));
  IF n = 4 THEN r := r || 'unchanged_text_kept '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 unchanged_text_kept=%', n; END IF;

  -- Step 8: moved_text_kept - booking B holds stops C and D, both visible. A partner UPDATE keeps only D (position 1):
  -- the text D was visible, so it stays visible after the move (R4).
  PERFORM public.gnet_write_content(bkB, jsonb_build_object('notes', jsonb_build_array(
            jsonb_build_object('scope', 'stop', 'stop_position', 1, 'body', 'Smoke stop C', 'visible_to_driver', true),
            jsonb_build_object('scope', 'stop', 'stop_position', 2, 'body', 'Smoke stop D', 'visible_to_driver', true))));
  PERFORM public.gnet_write_content(bkB, jsonb_build_object('notes', jsonb_build_array(
            jsonb_build_object('scope', 'stop', 'stop_position', 1, 'body', 'Smoke stop D', 'visible_to_driver', true))), true);
  SELECT count(*) INTO n FROM public.booking_notes bn
   WHERE bn.booking_id = bkB AND bn.scope = 'stop' AND bn.stop_position = 1 AND bn.body = 'Smoke stop D' AND bn.visible_to_driver;
  IF n = 1 THEN r := r || 'moved_text_kept '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 moved_text_kept=%', n; END IF;

  -- Step 9: intake_two_arg - gnet_intake_new calls the writer with TWO arguments; that call resolves to the new default.
  i1 := public.gnet_intake_new('SMOKE-110-X', 'SMOKE-RES-110-X', 'PRG-SMK110D',
          bk_in || jsonb_build_object('content', jsonb_build_object(
            'passengers', jsonb_build_array(jsonb_build_object('first_name', 'Smoke', 'last_name', 'Intake')),
            'notes', jsonb_build_array(jsonb_build_object('scope', 'driver', 'body', 'Smoke intake driver note', 'visible_to_driver', true)))),
          '{}'::jsonb, 'SMOKE-110', 'Smoke Account 110', 'REQ-110', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  IF i1 ->> 'status' <> 'created' THEN RAISE EXCEPTION 'SMOKE_FAIL_110 intake_two_arg %', i1; END IF;
  gb := (i1 ->> 'booking_id')::uuid;
  SELECT count(*) INTO n FROM public.booking_passengers bp WHERE bp.booking_id = gb;
  IF n <> 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_110 intake_two_arg passengers=%', n; END IF;
  SELECT count(*) INTO n FROM public.booking_notes bn WHERE bn.booking_id = gb AND bn.scope = 'driver' AND bn.visible_to_driver;
  IF n = 1 THEN r := r || 'intake_two_arg '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 intake_two_arg driver_note=%', n; END IF;

  -- Step 10: apply_update_atomic - a priced booking, then one gnet_apply_update call changes the time, the passengers,
  -- clears the stale price and refreshes the snapshot and the price state.
  UPDATE public.bookings b SET amount_eur = 100, amount_czk = 2500, distance_km = 10 WHERE b.id = gb;
  UPDATE public.gnet_bookings g SET price_calc_state = 'done' WHERE g.booking_id = gb;

  j := public.gnet_apply_update(
         gb, upd_in,
         jsonb_build_object('passengers', jsonb_build_array(
           jsonb_build_object('first_name', 'Smoke', 'last_name', 'One'),
           jsonb_build_object('first_name', 'Smoke', 'last_name', 'Two'))),
         snap_in, true);
  IF j ->> 'status' <> 'updated' THEN RAISE EXCEPTION 'SMOKE_FAIL_110 apply_update_atomic answer %', j; END IF;
  SELECT b.pickup_time INTO s FROM public.bookings b WHERE b.id = gb;
  IF s <> '11:30' THEN RAISE EXCEPTION 'SMOKE_FAIL_110 apply_update_atomic pickup_time=%', s; END IF;
  SELECT count(*) INTO n FROM public.booking_passengers bp WHERE bp.booking_id = gb;
  IF n <> 2 THEN RAISE EXCEPTION 'SMOKE_FAIL_110 apply_update_atomic passengers=%', n; END IF;
  SELECT count(*) INTO n FROM public.bookings b WHERE b.id = gb AND b.amount_eur IS NULL AND b.amount_czk = 0 AND b.distance_km IS NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_110 apply_update_atomic price_reset=%', n; END IF;
  SELECT count(*) INTO n FROM public.gnet_bookings g
   WHERE g.booking_id = gb AND g.raw_payload ? 'smoke' AND g.price_calc_state = 'pending'
     AND g.requested_vehicle_type = 'SEDAN' AND g.mapped_vehicle_class = 'business' AND g.mapping_exact AND g.pickup_tz = 'Europe/Prague';
  IF n = 1 THEN r := r || 'apply_update_atomic '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 apply_update_atomic snapshot=%', n; END IF;

  -- Step 11: apply_update_rollback - the snapshot update fails on pickup_tz_source (CHECK), so the flat columns and the
  -- three passengers written before it are rolled back with it.
  BEGIN
    j := public.gnet_apply_update(
           gb, upd_in || jsonb_build_object('pickup_time', '12:45'),
           jsonb_build_object('passengers', jsonb_build_array(
             jsonb_build_object('first_name', 'Smoke', 'last_name', 'One'),
             jsonb_build_object('first_name', 'Smoke', 'last_name', 'Two'),
             jsonb_build_object('first_name', 'Smoke', 'last_name', 'Three'))),
           snap_in || jsonb_build_object('pickup_tz_source', 'smoke_bad'), true);
    RAISE EXCEPTION 'SMOKE_FAIL_110 apply_update_rollback no error raised';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
  SELECT b.pickup_time INTO s FROM public.bookings b WHERE b.id = gb;
  SELECT count(*) INTO n FROM public.booking_passengers bp WHERE bp.booking_id = gb;
  IF s = '11:30' AND n = 2 THEN r := r || 'apply_update_rollback '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 apply_update_rollback pickup_time=% passengers=%', s, n; END IF;

  -- Step 12: apply_update_closed - a cancelled booking is not reopened by a partner UPDATE.
  j := public.gnet_apply_update(bkC, upd_in, jsonb_build_object('passengers', jsonb_build_array(jsonb_build_object('first_name', 'Smoke'))), snap_in, true);
  SELECT b.pickup_time INTO s FROM public.bookings b WHERE b.id = bkC;
  SELECT count(*) INTO n FROM public.booking_passengers bp WHERE bp.booking_id = bkC;
  IF j ->> 'status' = 'closed' AND s = '10:00' AND n = 0 THEN r := r || 'apply_update_closed '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 apply_update_closed answer=% pickup_time=% passengers=%', j, s, n; END IF;

  -- Step 13: the audited switch on booking A. State here: other is hidden with body 'Smoke other note, now longer'.
  j := public.admin_set_note_visibility(bkA, 'other', NULL, 'Smoke other note, now longer', true, NULL);
  SELECT count(*) INTO n FROM public.booking_notes bn WHERE bn.booking_id = bkA AND bn.scope = 'other' AND bn.visible_to_driver;
  IF j ->> 'status' = 'updated' AND j ->> 'old_value' = 'off' AND j ->> 'new_value' = 'on' AND n = 1 THEN
    SELECT count(*) INTO n FROM public.booking_edit_audit_log a
     WHERE a.booking_id = bkA AND a.field = 'note_visibility:other' AND a.old_value = 'off' AND a.new_value = 'on';
    IF n = 1 THEN r := r || 'visibility_updated '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 visibility_updated audit=%', n; END IF;
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_110 visibility_updated answer=% visible=%', j, n;
  END IF;

  j := public.admin_set_note_visibility(bkA, 'other', NULL, 'Smoke other note', false, NULL);
  SELECT count(*) INTO n FROM public.booking_notes bn WHERE bn.booking_id = bkA AND bn.scope = 'other' AND bn.visible_to_driver;
  IF j ->> 'status' = 'changed' AND n = 1
     AND (SELECT count(*) FROM public.booking_edit_audit_log a WHERE a.booking_id = bkA AND a.field = 'note_visibility:other') = 1 THEN
    r := r || 'visibility_stale ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_110 visibility_stale answer=% visible=%', j, n;
  END IF;

  j := public.admin_set_note_visibility(bkA, 'other', NULL, 'Smoke other note, now longer', true, NULL);
  IF j ->> 'status' = 'unchanged' AND (j ->> 'visible_to_driver')::boolean
     AND (SELECT count(*) FROM public.booking_edit_audit_log a WHERE a.booking_id = bkA AND a.field = 'note_visibility:other') = 1 THEN
    r := r || 'visibility_unchanged ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_110 visibility_unchanged answer=%', j;
  END IF;

  IF public.admin_set_note_visibility(bkA, 'affiliate', NULL, 'Smoke affiliate note', true, NULL) ->> 'status' = 'not_found'
     AND public.admin_set_note_visibility(bkA, 'name_sign', NULL, 'Smoke name sign changed', false, NULL) ->> 'status' = 'not_found'
     AND (SELECT count(*) FROM public.booking_notes bn WHERE bn.booking_id = bkA AND bn.scope = 'name_sign' AND bn.visible_to_driver) = 1
     AND (SELECT count(*) FROM public.booking_notes bn WHERE bn.booking_id = bkA AND bn.scope = 'affiliate' AND NOT bn.visible_to_driver) = 1 THEN
    r := r || 'visibility_refused ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_110 visibility_refused';
  END IF;

  j := public.admin_set_note_visibility(bkA, 'stop', 1, 'Smoke stop B', true, NULL);
  SELECT count(*) INTO n FROM public.booking_edit_audit_log a
   WHERE a.booking_id = bkA AND a.field = 'note_visibility:stop:1' AND a.old_value = 'off' AND a.new_value = 'on';
  IF j ->> 'status' = 'updated' AND n = 1 THEN r := r || 'visibility_stop_field '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_110 visibility_stop_field answer=% audit=%', j, n; END IF;

  -- Step 14: erasure finds passengers 2..n. Booking A gets a second passenger with a mixed-case email and a phone.
  INSERT INTO public.booking_passengers (booking_id, position, first_name, last_name, email, phone, phones)
  VALUES (bkA, 1, 'Smoke', 'Second', 'Smoke-P2@Example.invalid', '+99900000077', jsonb_build_array('+99900000077'));

  IF bkA = ANY (public.erasure_booking_ids(NULL::uuid, NULL::uuid, ARRAY['smoke-p2@example.invalid'])) THEN
    r := r || 'erasure_passenger_email ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_110 erasure_passenger_email';
  END IF;

  IF bkA = ANY (public.erasure_booking_ids(NULL::uuid, NULL::uuid, ARRAY['nobody-110@example.invalid'])) THEN
    RAISE EXCEPTION 'SMOKE_FAIL_110 erasure_other_email_absent';
  ELSE
    r := r || 'erasure_other_email_absent ';
  END IF;

  -- A throwaway identity holding +99900000077 (non-shared) and +99900000078 (only in phones[] of a passenger of B) and
  -- +99900000079 (flagged shared, carried by a passenger of the cancelled booking C: must NOT match).
  DELETE FROM public.phone_flags pf WHERE pf.phone IN ('+99900000077', '+99900000078');
  INSERT INTO public.contact_identities DEFAULT VALUES RETURNING id INTO idn;
  INSERT INTO public.identity_phones (identity_id, phone)
  VALUES (idn, '+99900000077'), (idn, '+99900000078'), (idn, '+99900000079');
  INSERT INTO public.phone_flags (phone, shared, source) VALUES ('+99900000079', true, 'manual')
  ON CONFLICT (phone) DO UPDATE SET shared = true;

  INSERT INTO public.booking_passengers (booking_id, position, first_name, last_name, phone, phones)
  VALUES (bkB, 1, 'Smoke', 'Array', NULL, jsonb_build_array('+99900000078'));
  INSERT INTO public.booking_passengers (booking_id, position, first_name, last_name, phone, phones)
  VALUES (bkC, 1, 'Smoke', 'Shared', '+99900000079', '[]'::jsonb);

  IF bkA = ANY (public.erasure_booking_ids(idn, NULL::uuid, '{}'::text[])) THEN
    r := r || 'erasure_passenger_phone ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_110 erasure_passenger_phone';
  END IF;

  IF bkB = ANY (public.erasure_booking_ids(idn, NULL::uuid, '{}'::text[])) THEN
    r := r || 'erasure_passenger_phones_array ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_110 erasure_passenger_phones_array';
  END IF;

  IF bkC = ANY (public.erasure_booking_ids(idn, NULL::uuid, '{}'::text[])) THEN
    RAISE EXCEPTION 'SMOKE_FAIL_110 erasure_shared_phone_absent';
  ELSE
    r := r || 'erasure_shared_phone_absent ';
  END IF;

  -- Step 15: roll everything back.
  RAISE EXCEPTION 'SMOKE_OK_110 %', r;
END $$;
