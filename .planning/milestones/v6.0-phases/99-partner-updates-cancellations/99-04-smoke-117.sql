-- Rolled-back smoke of migration 117 (Phase 99, plan 99-04).
-- Run by the orchestrator through the Supabase MCP AFTER 116 and 117 are applied (plan 99-11).
-- Leaves nothing behind: the block ends in RAISE EXCEPTION, which rolls back every row it wrote (bookings,
-- gnet_bookings, content rows, driver_assignments, drivers, fleet_vehicles, ledger rows, partner events, history rows,
-- queued pg_net calls) and the temporary helper function.
-- Any failed check raises SMOKE_FAIL_117 <token> instead of SMOKE_OK_117.
-- Success looks like an error whose message starts with: SMOKE_OK_117
-- No real personal data: Smoke / Test / +999000000000 / example.invalid only; plates start with SMK. Throwaway GNet
-- bookings are made through gnet_intake_new (transaction ids SMOKE-99-04-A..M, account SMOKE-99-04). Every update call
-- passes p_booking, p_content and p_snapshot in the shape the Farm In route sends (the 110 key list).
-- What it proves (one token per rule):
--   unchanged              the request a NEW stored answers unchanged, and so does the same UPDATE sent twice: no history
--                          row and no event (idempotency)
--   applied_diff           A (confirmed, far pickup): a time change answers updated with one change, one history row and
--                          one applied event; after the confirm a time change queues no price job
--   order                  changes come in the fixed field order, note slots last
--   stops_removed          removing every stop writes one 'stops' row whose new value is NULL
--   price_confirmed_lock   A (confirmed, no agreed price, nothing delivered): a new drop-off asks for a reference figure
--                          with the price check set and leaves the booking amount (D-18)
--   reference_state        that call cleared the old figure and left the run pending under the answered key, whose outbox
--                          row is open
--   driver_notice          A with an accepted assignment: a time change tells the driver, a luggage change does not (D-12)
--   note_hidden            new note text arrives hidden, the name sign stays visible (D-10)
--   refused_near_no_trace  B (confirmed, pickup in 30 minutes): an unchanged request answers unchanged; a change is refused
--                          too_close, the booking, its content rows and gnet_bookings stay equal as jsonb, one refused event
--                          and one partner_request:<field> row per asked field (D-06, D-07)
--   refused_started        C (en_route, then on_board): refused in_progress, nothing changed, the stop list stays (D-06)
--   pending_near_applied   D (pending, pickup in 10 minutes): applied (D-06)
--   release_unconfirmed    D with a business_van vehicle asked for first_class: driver and vehicle removed, status kept
--   price_unlocked         D (no agreed price, nothing delivered): re-price, amount cleared, price state pending (D-18)
--   price_enqueued         D: a route change answers reprice with a price_key, and the outbox holds that pending row
--   unchanged_price_key    D: the same request again answers unchanged with the key of the last applied update, twice, also
--                          next to a newer row of another event type; with every price row sent the key is JSON null
--   needs_price_ignored    D updated with the fifth argument false is still re-priced
--   price_write_applied    D (pending): the price write answers applied, with the amounts and the price state written
--   price_write_locked     F (confirmed, no agreed price): the price write answers locked and the amounts stay
--   price_write_delivered  I (CONFIRMED delivered) and J (pending, CONFIRMED delivered): the price write answers locked
--                          and the amounts stay
--   past                   D (pending) sent with pickup_in_past true answers past and nothing is written; B (confirmed,
--                          inside the hour) sent with it and a changed field answers refused, not past (D-06, D-07)
--   refused_repeat         the refused request of B sent twice: the same event_id, one refused event, one row per asked
--                          field
--   refused_repeat_new_value
--                          the same fields with another asked value: a second event and a second set of rows
--   tz_change              H with an accepted assignment, a request that differs only in p_snapshot.pickup_tz: updated
--                          with the single change pickup_tz, driver visible, the driver is told and no price job (D-12)
--   offered_no_notice      K (confirmed, an assignment only offered): a time change answers driver_notice false and the
--                          event row says the same (D-12)
--   no_vehicle_class_change
--                          L (assigned, accepted assignment without a vehicle) asked for first_class: no release, the
--                          assignment is untouched (D-09)
--   assigned_near_refused  M (assigned, pickup in 30 minutes): refused too_close, nothing changed (D-06)
--   refused_no_calendar_call
--                          a refused request leaves the queue of pg_net calls as long as it was; without the queue table
--                          the token is refused_no_calendar_call_skipped. If another session's call leaves the queue
--                          between the two counts the second is smaller: run the smoke again
--   history_time_equals_event
--                          sanity only, it cannot fail inside one transaction (one now()): the history rows of the
--                          applied call on L and of the refused calls on M carry their event's created_at. The proof is
--                          the text test tests/migration-117.test.ts
--   closed                 E (cancelled): answered closed, nothing written
--   release_class          F (assigned, business_van vehicle) asked for first_class: back to confirmed through the status
--                          writer, assignment declined and released, history and event rows (D-09)
--   keep_class             G (assigned, first_class vehicle) business to first_class: assignment untouched (D-09)
--   price_agreed           H (agreed price): a time change asks for nothing; a new origin asks for a reference figure and
--                          leaves the amounts (D-18)
--   price_delivered_lock   I (no agreed price, CONFIRMED delivered): a class change asks for a reference figure (D-18)
--   moved_inside_hour      I moved to 30 minutes from now is applied and flagged; the next change is refused
--   no_gnet_push           no update call planned anything for GNet (D-08, D-09)
--   calendar_trigger       the office calendar trigger watches pickup_date and pickup_time (D-14)
--   grants                 only service_role may call gnet_apply_update and gnet_apply_price; nobody but the owner may
--                          call the three helpers
--
-- Price jobs and the clock. The block is one transaction, so every outbox row has the same created_at, and every price
-- job of one booking and one kind collides on the clock second and moves to the next one. gnet_apply_update tries ten
-- seconds and then raises an error that is not a SMOKE token: keep every booking at 8 applied price-relevant updates
-- (a changed date, time, trip type, hours, duration, class, address or route) at most. Applied price-relevant updates per
-- booking, with the jobs they queue: A 5 (3 reference), B 0, C 0, D 5 (5 re-price), E 0, F 1 (1 reference),
-- G 1 (1 reference), H 2 (1 reference), I 2 (1 reference), J 0, K 1 (none: a time change on a confirmed booking),
-- L 1 (1 reference), M 0. Every NEW also left its own open row gnet.price:<booking id>.
DO $$
DECLARE
  r        text := '';
  far_d    text := to_char((now() AT TIME ZONE 'Europe/Prague') + interval '3 days', 'YYYY-MM-DD');
  far_d2   text := to_char((now() AT TIME ZONE 'Europe/Prague') + interval '4 days', 'YYYY-MM-DD');
  near_t   timestamp := (now() AT TIME ZONE 'Europe/Prague') + interval '30 minutes';
  near_t2  timestamp := (now() AT TIME ZONE 'Europe/Prague') + interval '45 minutes';
  soon_t   timestamp := (now() AT TIME ZONE 'Europe/Prague') + interval '10 minutes';
  soon_t2  timestamp := (now() AT TIME ZONE 'Europe/Prague') + interval '15 minutes';
  actor    text := '00000000-0000-0000-0000-000000000099';
  content  jsonb;
  pay      jsonb;
  flat     jsonb;
  snap     jsonb;
  far_b    jsonb;
  near_b   jsonb;
  soon_b   jsonb;
  -- the current request of A, D, H and I, and the request under test
  a_flat   jsonb;
  a_cont   jsonb;
  a_snap   jsonb;
  d_flat   jsonb;
  d_snap   jsonb;
  h_flat   jsonb;
  i_flat   jsonb;
  i_snap   jsonb;
  req      jsonb;
  req_cont jsonb;
  req_snap jsonb;
  two_stops jsonb;
  bkA      uuid;
  bkB      uuid;
  bkC      uuid;
  bkD      uuid;
  bkE      uuid;
  bkF      uuid;
  bkG      uuid;
  bkH      uuid;
  bkI      uuid;
  bkK      uuid;
  bkL      uuid;
  bkM      uuid;
  asgK     uuid;
  asgL     uuid;
  asgM     uuid;
  drv1     uuid;
  drv2     uuid;
  drv3     uuid;
  van      uuid;
  vfirst   uuid;
  asgA     uuid;
  asgD     uuid;
  asgF     uuid;
  asgG     uuid;
  j        jsonb;
  j2       jsonb;
  pkey     text;
  st_before jsonb;
  st_after  jsonb;
  names    text[];
  n        integer;
  n2       integer;
  n3       integer;
  pushes   integer;
  s        text;
  s2       text;
  u        uuid;
  amount   numeric;
  tg       text;
  b        boolean;
BEGIN
  -- Everything the stored trip holds, as jsonb, for the "nothing changed" comparisons.
  CREATE FUNCTION pg_temp.smoke_state(p uuid) RETURNS jsonb LANGUAGE sql AS $f$
    SELECT jsonb_build_object(
      'booking',    (SELECT to_jsonb(x) FROM public.bookings x WHERE x.id = p),
      'passengers', (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.position) FROM public.booking_passengers x WHERE x.booking_id = p),
      'parts',      (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.role) FROM public.booking_location_parts x WHERE x.booking_id = p),
      'stops',      (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.position) FROM public.booking_stops x WHERE x.booking_id = p),
      'notes',      (SELECT jsonb_agg(to_jsonb(x) ORDER BY x.scope, x.stop_position) FROM public.booking_notes x WHERE x.booking_id = p),
      'gnet',       (SELECT to_jsonb(x) FROM public.gnet_bookings x WHERE x.booking_id = p)
    )
  $f$;

  -- Step 1: the request shapes and nine throwaway bookings.
  content := jsonb_build_object(
    'passengers', jsonb_build_array(jsonb_build_object(
      'first_name', 'Smoke', 'last_name', 'Test', 'email', 'smoke@example.invalid', 'phone', '+999000000000',
      'phones', jsonb_build_array('+999000000000'))),
    'parts', jsonb_build_array(
      jsonb_build_object('role', 'pickup', 'line', 'Smoke A', 'city', 'Smoke City'),
      jsonb_build_object('role', 'dropoff', 'line', 'Smoke B', 'city', 'Smoke City')),
    'stops', jsonb_build_array(jsonb_build_object('address', 'Smoke Stop 1', 'lat', 50.1, 'lng', 14.4)),
    'notes', jsonb_build_array(
      jsonb_build_object('scope', 'trip', 'body', 'Smoke trip note', 'visible_to_driver', true),
      jsonb_build_object('scope', 'name_sign', 'body', 'SMOKE', 'visible_to_driver', true)),
    'booked_minutes', NULL
  );
  pay := jsonb_build_object('locations', jsonb_build_object(
    'pickup',  jsonb_build_object('lat', '50.0755', 'lon', '14.4378'),
    'dropOff', jsonb_build_object('lat', '50.1008', 'lon', '14.2600'),
    'stops',   jsonb_build_array(jsonb_build_object('lat', '50.1', 'lon', '14.4'))
  ));
  flat := jsonb_build_object(
    'pickup_date', far_d, 'pickup_time', '10:00', 'vehicle_class', 'business', 'trip_type', 'transfer', 'hours', NULL,
    'luggage', 1, 'flight_number', NULL, 'origin_address', 'Smoke A', 'destination_address', 'Smoke B', 'passengers', 2,
    'client_first_name', 'Smoke', 'client_last_name', 'Test',
    'client_email', 'smoke@example.invalid', 'client_phone', '+999000000000'
  );
  snap := jsonb_build_object(
    'raw_payload', pay, 'requested_vehicle_type', 'SEDAN', 'mapped_vehicle_class', 'business', 'mapping_exact', true,
    'pickup_tz', 'Europe/Prague', 'pickup_tz_source', 'default'
  );
  far_b  := flat;
  near_b := flat || jsonb_build_object('pickup_date', to_char(near_t, 'YYYY-MM-DD'), 'pickup_time', to_char(near_t, 'HH24:MI'));
  soon_b := flat || jsonb_build_object('pickup_date', to_char(soon_t, 'YYYY-MM-DD'), 'pickup_time', to_char(soon_t, 'HH24:MI'),
                                       'vehicle_class', 'business_van');

  j := public.gnet_intake_new('SMOKE-99-04-A', 'SMOKE-RES-99-04-A', 'PRG-SMK04A', far_b || jsonb_build_object('content', content),
         pay, 'SMOKE-99-04', 'Smoke Account', 'REQ-99-04', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkA := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-99-04-B', 'SMOKE-RES-99-04-B', 'PRG-SMK04B', near_b || jsonb_build_object('content', content),
         pay, 'SMOKE-99-04', 'Smoke Account', 'REQ-99-04', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkB := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-99-04-C', 'SMOKE-RES-99-04-C', 'PRG-SMK04C', far_b || jsonb_build_object('content', content),
         pay, 'SMOKE-99-04', 'Smoke Account', 'REQ-99-04', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkC := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-99-04-D', 'SMOKE-RES-99-04-D', 'PRG-SMK04D', soon_b || jsonb_build_object('content', content),
         pay, 'SMOKE-99-04', 'Smoke Account', 'REQ-99-04', 'SEDAN', 'business_van', true, 'Europe/Prague', 'default');
  bkD := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-99-04-E', 'SMOKE-RES-99-04-E', 'PRG-SMK04E', far_b || jsonb_build_object('content', content),
         pay, 'SMOKE-99-04', 'Smoke Account', 'REQ-99-04', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkE := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-99-04-F', 'SMOKE-RES-99-04-F', 'PRG-SMK04F',
         far_b || jsonb_build_object('vehicle_class', 'business_van', 'content', content),
         pay, 'SMOKE-99-04', 'Smoke Account', 'REQ-99-04', 'SEDAN', 'business_van', true, 'Europe/Prague', 'default');
  bkF := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-99-04-G', 'SMOKE-RES-99-04-G', 'PRG-SMK04G', far_b || jsonb_build_object('content', content),
         pay, 'SMOKE-99-04', 'Smoke Account', 'REQ-99-04', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkG := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-99-04-H', 'SMOKE-RES-99-04-H', 'PRG-SMK04H', far_b || jsonb_build_object('content', content),
         pay, 'SMOKE-99-04', 'Smoke Account', 'REQ-99-04', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkH := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-99-04-I', 'SMOKE-RES-99-04-I', 'PRG-SMK04I', far_b || jsonb_build_object('content', content),
         pay, 'SMOKE-99-04', 'Smoke Account', 'REQ-99-04', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkI := (j ->> 'booking_id')::uuid;
  IF bkA IS NULL OR bkB IS NULL OR bkC IS NULL OR bkD IS NULL OR bkE IS NULL OR bkF IS NULL OR bkG IS NULL
     OR bkH IS NULL OR bkI IS NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 setup bookings %', j;
  END IF;

  INSERT INTO public.drivers (name, email, phone)
    VALUES ('Smoke Driver One', 'smoke-117-one@example.invalid', '+999000000001') RETURNING id INTO drv1;
  INSERT INTO public.drivers (name, email, phone)
    VALUES ('Smoke Driver Two', 'smoke-117-two@example.invalid', '+999000000002') RETURNING id INTO drv2;
  INSERT INTO public.drivers (name, email, phone)
    VALUES ('Smoke Driver Three', 'smoke-117-three@example.invalid', '+999000000003') RETURNING id INTO drv3;
  INSERT INTO public.fleet_vehicles (make, model, plate, vehicle_class)
    VALUES ('Smoke', 'Van', 'SMK 117V', 'business_van') RETURNING id INTO van;
  INSERT INTO public.fleet_vehicles (make, model, plate, vehicle_class)
    VALUES ('Smoke', 'First', 'SMK 117F', 'first_class') RETURNING id INTO vfirst;

  -- A, B, H, I: confirmed. C: on the way. D: pending. E: cancelled. F, G: assigned with an accepted assignment.
  FOREACH u IN ARRAY ARRAY[bkA, bkB, bkC, bkF, bkG, bkH, bkI] LOOP
    PERFORM public.advance_booking_status(u, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  END LOOP;
  PERFORM public.advance_booking_status(bkC, 'confirmed', 'assigned', 'admin', actor, 'smoke_test',
            jsonb_build_object('driver_id', drv2));
  PERFORM public.advance_booking_status(bkC, 'assigned', 'en_route', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkE, 'pending', 'cancelled', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkF, 'confirmed', 'assigned', 'admin', actor, 'smoke_test',
            jsonb_build_object('driver_id', drv2));
  INSERT INTO public.driver_assignments (booking_id, driver_id, status, vehicle_id)
    VALUES (bkF, drv2, 'accepted', van) RETURNING id INTO asgF;
  PERFORM public.advance_booking_status(bkG, 'confirmed', 'assigned', 'admin', actor, 'smoke_test',
            jsonb_build_object('driver_id', drv3));
  INSERT INTO public.driver_assignments (booking_id, driver_id, status, vehicle_id)
    VALUES (bkG, drv3, 'accepted', vfirst) RETURNING id INTO asgG;
  SELECT count(*) INTO pushes FROM public.gnet_status_pushes WHERE booking_id IN (bkA, bkF, bkG);

  -- Step 2: unchanged (what the NEW stored is what the UPDATE stores).
  a_flat := far_b;
  a_cont := content;
  a_snap := snap;
  j := public.gnet_apply_update(bkA, a_flat, a_cont, a_snap, true);
  SELECT count(*) INTO n FROM public.booking_edit_audit_log WHERE booking_id = bkA;
  SELECT count(*) INTO n2 FROM public.gnet_partner_events WHERE booking_id = bkA;
  IF j ->> 'status' IS DISTINCT FROM 'unchanged' OR j ->> 'booking_reference' IS DISTINCT FROM 'PRG-SMK04A'
     OR j ->> 'booking_status' IS DISTINCT FROM 'confirmed' OR n <> 0 OR n2 <> 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 unchanged first % history=% events=%', j, n, n2;
  END IF;

  -- Step 3: applied_diff.
  a_flat := a_flat || jsonb_build_object('pickup_time', '11:00');
  j := public.gnet_apply_update(bkA, a_flat, a_cont, a_snap, true);
  IF j ->> 'status' IS DISTINCT FROM 'updated' OR jsonb_array_length(j -> 'changes') IS DISTINCT FROM 1
     OR (j -> 'changes' -> 0 ->> 'field') IS DISTINCT FROM 'pickup_time'
     OR (j -> 'changes' -> 0 ->> 'old') IS DISTINCT FROM '10:00'
     OR (j -> 'changes' -> 0 ->> 'new') IS DISTINCT FROM '11:00'
     OR (j -> 'changes' -> 0 ->> 'driver_visible') IS DISTINCT FROM 'true'
     OR j ->> 'booking_status' IS DISTINCT FROM 'confirmed'
     OR jsonb_typeof(j -> 'assignment') IS DISTINCT FROM 'null'
     OR jsonb_typeof(j -> 'release') IS DISTINCT FROM 'null'
     OR (j ->> 'driver_notice') IS DISTINCT FROM 'false'
     OR jsonb_typeof(j -> 'price_job') IS DISTINCT FROM 'null'
     OR jsonb_typeof(j -> 'price_key') IS DISTINCT FROM 'null'
     OR (j ->> 'price_check') IS DISTINCT FROM 'false'
     OR (j ->> 'pickup_moved_inside_hour') IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 applied_diff answer %', j;
  END IF;
  SELECT count(*) INTO n FROM public.booking_edit_audit_log WHERE booking_id = bkA;
  SELECT count(*) INTO n2 FROM public.booking_edit_audit_log
   WHERE booking_id = bkA AND field = 'pickup_time' AND old_value = '10:00' AND new_value = '11:00'
     AND source = 'gnet_partner' AND operator_id IS NULL;
  SELECT count(*) INTO n3 FROM public.gnet_partner_events
   WHERE booking_id = bkA AND id = (j ->> 'event_id')::uuid AND kind = 'update' AND outcome = 'applied'
     AND fields = ARRAY['pickup_time'] AND previous_status = 'confirmed' AND driver_notice IS FALSE;
  SELECT pickup_time::text INTO s FROM public.bookings WHERE id = bkA;
  IF n <> 1 OR n2 <> 1 OR n3 <> 1 OR s IS DISTINCT FROM '11:00' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 applied_diff history=% matching=% events=% time=%', n, n2, n3, s;
  END IF;
  r := r || 'applied_diff ';

  -- Step 4: unchanged (the same UPDATE again).
  j := public.gnet_apply_update(bkA, a_flat, a_cont, a_snap, true);
  SELECT count(*) INTO n FROM public.booking_edit_audit_log WHERE booking_id = bkA;
  SELECT count(*) INTO n2 FROM public.gnet_partner_events WHERE booking_id = bkA;
  IF j ->> 'status' IS DISTINCT FROM 'unchanged' OR j ? 'price_job' OR n <> 1 OR n2 <> 1
     OR j ->> 'price_key' IS DISTINCT FROM 'gnet.price:' || bkA::text THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 unchanged repeat % history=% events=%', j, n, n2;
  END IF;
  r := r || 'unchanged ';

  -- Step 5: order (a new date, a second stop, a new driver note).
  two_stops := jsonb_build_array(
    jsonb_build_object('address', 'Smoke Stop 1', 'lat', 50.1, 'lng', 14.4),
    jsonb_build_object('address', 'Smoke Stop 2', 'lat', 50.2, 'lng', 14.5));
  a_flat := a_flat || jsonb_build_object('pickup_date', far_d2);
  a_cont := jsonb_set(a_cont, '{stops}', two_stops);
  a_cont := jsonb_set(a_cont, '{notes}', (a_cont -> 'notes') || jsonb_build_array(
              jsonb_build_object('scope', 'driver', 'body', 'Smoke driver note', 'visible_to_driver', true)));
  a_snap := jsonb_set(a_snap, '{raw_payload,locations,stops}', jsonb_build_array(
              jsonb_build_object('lat', '50.1', 'lon', '14.4'), jsonb_build_object('lat', '50.2', 'lon', '14.5')));
  j := public.gnet_apply_update(bkA, a_flat, a_cont, a_snap, true);
  names := ARRAY(SELECT x.e ->> 'field' FROM jsonb_array_elements(j -> 'changes') WITH ORDINALITY AS x(e, o) ORDER BY x.o);
  IF names IS DISTINCT FROM ARRAY['pickup_date', 'stops', 'route_points', 'note:driver'] THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 order %', j;
  END IF;
  SELECT x.e ->> 'new' INTO s FROM jsonb_array_elements(j -> 'changes') AS x(e) WHERE x.e ->> 'field' = 'stops';
  IF s NOT LIKE '1. Smoke Stop 1%; 2. Smoke Stop 2%' THEN RAISE EXCEPTION 'SMOKE_FAIL_117 order stops text %', s; END IF;
  r := r || 'order ';

  -- Step 6: stops_removed.
  a_cont := jsonb_set(a_cont, '{stops}', '[]'::jsonb);
  a_snap := jsonb_set(a_snap, '{raw_payload,locations,stops}', '[]'::jsonb);
  j := public.gnet_apply_update(bkA, a_flat, a_cont, a_snap, true);
  SELECT count(*) INTO n FROM public.booking_edit_audit_log
   WHERE booking_id = bkA AND field = 'stops' AND new_value IS NULL AND old_value IS NOT NULL AND source = 'gnet_partner';
  SELECT count(*) INTO n2 FROM public.booking_stops WHERE booking_id = bkA;
  IF j ->> 'status' IS DISTINCT FROM 'updated' OR n <> 1 OR n2 <> 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 stops_removed % rows=% stops=%', j, n, n2;
  END IF;
  r := r || 'stops_removed ';

  -- Step 6a: price_confirmed_lock (A is still confirmed: no agreed price, no CONFIRMED delivered).
  UPDATE public.bookings SET amount_eur = 300 WHERE id = bkA;
  UPDATE public.gnet_bookings
     SET reference_amount_eur = 450, reference_calc_state = 'done', reference_job_key = 'smoke-old-job'
   WHERE booking_id = bkA;
  a_flat := a_flat || jsonb_build_object('destination_address', 'Smoke D');
  j := public.gnet_apply_update(bkA, a_flat, a_cont, a_snap, true);
  SELECT amount_eur INTO amount FROM public.bookings WHERE id = bkA;
  IF j ->> 'status' IS DISTINCT FROM 'updated' OR j ->> 'booking_status' IS DISTINCT FROM 'confirmed'
     OR j ->> 'price_job' IS DISTINCT FROM 'reference' OR (j ->> 'price_check') IS DISTINCT FROM 'true'
     OR amount IS DISTINCT FROM 300 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 price_confirmed_lock % amount=%', j, amount;
  END IF;
  r := r || 'price_confirmed_lock ';

  -- Step 6b: reference_state (what that call left for the reference run).
  SELECT count(*) INTO n FROM public.gnet_bookings
   WHERE booking_id = bkA AND reference_amount_eur IS NULL AND reference_calc_state = 'pending'
     AND reference_job_key = j ->> 'price_key';
  SELECT count(*) INTO n2 FROM public.integration_outbox
   WHERE idempotency_key = j ->> 'price_key' AND event_type = 'gnet.price' AND aggregate_type = 'booking'
     AND aggregate_id = bkA AND status = 'pending';
  IF j ->> 'price_key' IS NULL OR j ->> 'price_key' NOT LIKE 'gnet.price:' || bkA::text || ':c%' OR n <> 1 OR n2 <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 reference_state % gnet=% outbox=%', j, n, n2;
  END IF;
  r := r || 'reference_state ';

  -- Step 7: driver_notice.
  PERFORM public.advance_booking_status(bkA, 'confirmed', 'assigned', 'admin', actor, 'smoke_test',
            jsonb_build_object('driver_id', drv1));
  INSERT INTO public.driver_assignments (booking_id, driver_id, status)
    VALUES (bkA, drv1, 'accepted') RETURNING id INTO asgA;
  a_flat := a_flat || jsonb_build_object('pickup_time', '12:00');
  j := public.gnet_apply_update(bkA, a_flat, a_cont, a_snap, true);
  SELECT driver_notice INTO b FROM public.gnet_partner_events WHERE id = (j ->> 'event_id')::uuid;
  IF (j ->> 'driver_notice') IS DISTINCT FROM 'true' OR b IS NOT TRUE
     OR (j -> 'assignment' ->> 'assignment_id') IS DISTINCT FROM asgA::text
     OR (j -> 'assignment' ->> 'driver_id') IS DISTINCT FROM drv1::text
     OR (j -> 'assignment' ->> 'assignment_status') IS DISTINCT FROM 'accepted'
     OR j ->> 'booking_status' IS DISTINCT FROM 'assigned' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 driver_notice visible % event=%', j, b;
  END IF;
  a_flat := a_flat || jsonb_build_object('luggage', 3);
  j := public.gnet_apply_update(bkA, a_flat, a_cont, a_snap, true);
  IF j ->> 'status' IS DISTINCT FROM 'updated' OR (j ->> 'driver_notice') IS DISTINCT FROM 'false'
     OR jsonb_array_length(j -> 'changes') IS DISTINCT FROM 1
     OR (j -> 'changes' -> 0 ->> 'field') IS DISTINCT FROM 'luggage'
     OR jsonb_typeof(j -> 'price_job') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 driver_notice hidden %', j;
  END IF;
  r := r || 'driver_notice ';

  -- Step 8: note_hidden.
  a_cont := jsonb_set(a_cont, '{notes}', jsonb_build_array(
              jsonb_build_object('scope', 'trip', 'body', 'Smoke trip note changed', 'visible_to_driver', true),
              jsonb_build_object('scope', 'driver', 'body', 'Smoke driver note', 'visible_to_driver', true),
              jsonb_build_object('scope', 'name_sign', 'body', 'SMOKE TWO', 'visible_to_driver', true)));
  j := public.gnet_apply_update(bkA, a_flat, a_cont, a_snap, true);
  SELECT visible_to_driver INTO b FROM public.booking_notes WHERE booking_id = bkA AND scope = 'trip';
  IF b IS NOT FALSE THEN RAISE EXCEPTION 'SMOKE_FAIL_117 note_hidden trip note visible=% %', b, j; END IF;
  SELECT visible_to_driver INTO b FROM public.booking_notes WHERE booking_id = bkA AND scope = 'name_sign';
  IF b IS NOT TRUE THEN RAISE EXCEPTION 'SMOKE_FAIL_117 note_hidden name sign visible=% %', b, j; END IF;
  r := r || 'note_hidden ';

  -- Step 9: refused_near_no_trace.
  j := public.gnet_apply_update(bkB, near_b, content, snap, true);
  SELECT count(*) INTO n FROM public.gnet_partner_events WHERE booking_id = bkB;
  IF j ->> 'status' IS DISTINCT FROM 'unchanged' OR n <> 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 refused_near_no_trace unchanged inside the hour % events=%', j, n;
  END IF;
  req := near_b || jsonb_build_object(
    'pickup_date', to_char(near_t2, 'YYYY-MM-DD'), 'pickup_time', to_char(near_t2, 'HH24:MI'),
    'origin_address', 'Smoke C', 'passengers', 3, 'luggage', 4, 'flight_number', 'SMK117');
  req_cont := jsonb_set(content, '{passengers}', (content -> 'passengers') || jsonb_build_array(
                jsonb_build_object('first_name', 'Smoke', 'last_name', 'Second', 'phones', '[]'::jsonb)));
  req_cont := jsonb_set(req_cont, '{stops}', two_stops);
  req_cont := jsonb_set(req_cont, '{parts}', jsonb_build_array(
                jsonb_build_object('role', 'pickup', 'line', 'Smoke C', 'city', 'Smoke City')));
  req_cont := jsonb_set(req_cont, '{notes}', jsonb_build_array(
                jsonb_build_object('scope', 'trip', 'body', 'Smoke refused note', 'visible_to_driver', true)));
  req_snap := jsonb_set(snap, '{raw_payload,locations,pickup,lat}', '"50.0800"'::jsonb);
  st_before := pg_temp.smoke_state(bkB);
  j := public.gnet_apply_update(bkB, req, req_cont, req_snap, true);
  st_after := pg_temp.smoke_state(bkB);
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'too_close'
     OR j ->> 'booking_status' IS DISTINCT FROM 'confirmed' OR j ->> 'booking_reference' IS DISTINCT FROM 'PRG-SMK04B'
     OR j ->> 'event_id' IS NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 refused_near_no_trace answer %', j;
  END IF;
  IF st_after IS DISTINCT FROM st_before THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 refused_near_no_trace something was kept before=% after=%', st_before, st_after;
  END IF;
  SELECT count(*) INTO n FROM public.gnet_partner_events
   WHERE booking_id = bkB AND id = (j ->> 'event_id')::uuid AND kind = 'update' AND outcome = 'refused'
     AND reason_code = 'too_close' AND previous_status = 'confirmed' AND driver_notice IS FALSE
     AND fields @> ARRAY['pickup_time', 'stops', 'passenger_names'];
  SELECT count(*) INTO n2 FROM public.booking_edit_audit_log
   WHERE booking_id = bkB AND field = 'partner_request:pickup_time' AND source = 'gnet_partner' AND operator_id IS NULL
     AND old_value = (near_b ->> 'pickup_time') AND new_value = (req ->> 'pickup_time');
  SELECT count(*) INTO n3 FROM public.booking_edit_audit_log
   WHERE booking_id = bkB AND field LIKE 'partner_request:%';
  IF n <> 1 OR n2 <> 1 OR n3 <> jsonb_array_length(j -> 'changes') THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 refused_near_no_trace events=% time_rows=% request_rows=% %', n, n2, n3, j;
  END IF;
  SELECT count(*) INTO n FROM public.booking_edit_audit_log WHERE booking_id = bkB AND field NOT LIKE 'partner_request:%';
  IF n <> 0 THEN RAISE EXCEPTION 'SMOKE_FAIL_117 refused_near_no_trace applied history rows=%', n; END IF;
  r := r || 'refused_near_no_trace ';

  -- Step 9a: refused_repeat. j is still the answer of step 9. Keep 9a and 9b before any other refused request on B: events
  -- of one transaction share created_at, so "the newest" would be picked by id.
  j2 := public.gnet_apply_update(bkB, req, req_cont, req_snap, true);
  SELECT count(*) INTO n FROM public.gnet_partner_events
   WHERE booking_id = bkB AND kind = 'update' AND outcome = 'refused';
  SELECT count(*), count(DISTINCT field) INTO n2, n3 FROM public.booking_edit_audit_log
   WHERE booking_id = bkB AND field LIKE 'partner_request:%';
  IF j2 ->> 'status' IS DISTINCT FROM 'refused' OR j2 ->> 'event_id' IS DISTINCT FROM j ->> 'event_id' OR n <> 1
     OR n2 <> jsonb_array_length(j -> 'changes') OR n3 <> n2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 refused_repeat % events=% rows=% fields=%', j2, n, n2, n3;
  END IF;
  r := r || 'refused_repeat ';

  -- Step 9b: refused_repeat_new_value (the same fields, another luggage count asked).
  j2 := public.gnet_apply_update(bkB, req || jsonb_build_object('luggage', 5), req_cont, req_snap, true);
  SELECT count(*) INTO n FROM public.gnet_partner_events
   WHERE booking_id = bkB AND kind = 'update' AND outcome = 'refused';
  SELECT count(*) INTO n2 FROM public.booking_edit_audit_log
   WHERE booking_id = bkB AND field LIKE 'partner_request:%';
  IF j2 ->> 'status' IS DISTINCT FROM 'refused' OR j2 ->> 'event_id' IS NOT DISTINCT FROM j ->> 'event_id'
     OR jsonb_array_length(j2 -> 'changes') IS DISTINCT FROM jsonb_array_length(j -> 'changes') OR n <> 2
     OR n2 <> 2 * jsonb_array_length(j -> 'changes') THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 refused_repeat_new_value % events=% rows=%', j2, n, n2;
  END IF;
  r := r || 'refused_repeat_new_value ';

  -- Step 10: refused_started.
  req := far_b || jsonb_build_object('pickup_time', '14:00');
  req_cont := jsonb_set(content, '{stops}', two_stops);
  st_before := pg_temp.smoke_state(bkC);
  j := public.gnet_apply_update(bkC, req, req_cont, snap, true);
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'in_progress'
     OR pg_temp.smoke_state(bkC) IS DISTINCT FROM st_before THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 refused_started en_route %', j;
  END IF;
  PERFORM public.advance_booking_status(bkC, 'en_route', 'on_location', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkC, 'on_location', 'on_board', 'admin', actor, 'smoke_test', '{}'::jsonb);
  st_before := pg_temp.smoke_state(bkC);
  j := public.gnet_apply_update(bkC, req, req_cont, snap, true);
  SELECT count(*) INTO n FROM public.booking_stops WHERE booking_id = bkC;
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'in_progress'
     OR j ->> 'booking_status' IS DISTINCT FROM 'on_board'
     OR pg_temp.smoke_state(bkC) IS DISTINCT FROM st_before OR n <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 refused_started on_board % stops=%', j, n;
  END IF;
  r := r || 'refused_started ';

  -- Step 11: pending_near_applied.
  d_flat := soon_b || jsonb_build_object('pickup_date', to_char(soon_t2, 'YYYY-MM-DD'), 'pickup_time', to_char(soon_t2, 'HH24:MI'));
  d_snap := jsonb_set(snap, '{mapped_vehicle_class}', '"business_van"'::jsonb);
  j := public.gnet_apply_update(bkD, d_flat, content, d_snap, true);
  IF j ->> 'status' IS DISTINCT FROM 'updated' OR j ->> 'booking_status' IS DISTINCT FROM 'pending'
     OR (j ->> 'pickup_moved_inside_hour') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 pending_near_applied %', j;
  END IF;
  r := r || 'pending_near_applied ';

  -- Step 12: release_unconfirmed (a pending booking keeps its status, loses driver and vehicle).
  UPDATE public.bookings SET driver_id = drv1 WHERE id = bkD;
  INSERT INTO public.driver_assignments (booking_id, driver_id, status, vehicle_id)
    VALUES (bkD, drv1, 'accepted', van) RETURNING id INTO asgD;
  d_flat := d_flat || jsonb_build_object('vehicle_class', 'first_class');
  d_snap := d_snap || jsonb_build_object('mapped_vehicle_class', 'first_class', 'requested_vehicle_type', 'FIRST');
  j := public.gnet_apply_update(bkD, d_flat, content, d_snap, true);
  SELECT driver_id INTO u FROM public.bookings WHERE id = bkD;
  SELECT status, (released_at IS NOT NULL) INTO s, b FROM public.driver_assignments WHERE id = asgD;
  SELECT count(*) INTO n FROM public.booking_status_log WHERE booking_id = bkD AND source = 'gnet_partner_update';
  IF (j -> 'release' ->> 'assignment_id') IS DISTINCT FROM asgD::text
     OR (j -> 'release' ->> 'previous_status') IS DISTINCT FROM 'pending'
     OR j ->> 'booking_status' IS DISTINCT FROM 'pending'
     OR u IS NOT NULL OR s IS DISTINCT FROM 'declined' OR b IS NOT TRUE OR n <> 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 release_unconfirmed % driver=% assignment=% released=% log=%', j, u, s, b, n;
  END IF;
  r := r || 'release_unconfirmed ';

  -- Step 13: price_unlocked.
  UPDATE public.bookings SET amount_eur = 400 WHERE id = bkD;
  UPDATE public.gnet_bookings SET price_calc_state = 'done' WHERE booking_id = bkD;
  d_flat := d_flat || jsonb_build_object('origin_address', 'Smoke C');
  j := public.gnet_apply_update(bkD, d_flat, content, d_snap, true);
  SELECT amount_eur INTO amount FROM public.bookings WHERE id = bkD;
  SELECT price_calc_state INTO s FROM public.gnet_bookings WHERE booking_id = bkD;
  IF j ->> 'price_job' IS DISTINCT FROM 'reprice' OR (j ->> 'price_check') IS DISTINCT FROM 'false'
     OR amount IS NOT NULL OR s IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 price_unlocked % amount=% state=%', j, amount, s;
  END IF;
  r := r || 'price_unlocked ';

  -- Step 13a: price_enqueued (the job is in the outbox when the answer arrives).
  d_flat := d_flat || jsonb_build_object('destination_address', 'Smoke D');
  j := public.gnet_apply_update(bkD, d_flat, content, d_snap, true);
  pkey := j ->> 'price_key';
  SELECT count(*) INTO n FROM public.integration_outbox
   WHERE idempotency_key = pkey AND event_type = 'gnet.price' AND aggregate_type = 'booking'
     AND aggregate_id = bkD AND status = 'pending';
  IF j ->> 'status' IS DISTINCT FROM 'updated' OR j ->> 'price_job' IS DISTINCT FROM 'reprice'
     OR pkey IS NULL OR pkey NOT LIKE 'gnet.price:' || bkD::text || ':u%' OR n <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 price_enqueued % outbox=%', j, n;
  END IF;
  r := r || 'price_enqueued ';

  -- Step 13b: unchanged_price_key (D holds the row of its NEW and re-price rows only: the largest key is the newest). The
  -- row of another event type would sort first without the event-type filter.
  PERFORM public.outbox_enqueue('gnet.push', 'booking', bkD, 'gnet.push:' || bkD::text || ':s9999999999', now());
  j := public.gnet_apply_update(bkD, d_flat, content, d_snap, true);
  j2 := public.gnet_apply_update(bkD, d_flat, content, d_snap, true);
  IF j ->> 'status' IS DISTINCT FROM 'unchanged' OR j ->> 'price_key' IS DISTINCT FROM pkey
     OR j2 ->> 'status' IS DISTINCT FROM 'unchanged' OR j2 ->> 'price_key' IS DISTINCT FROM pkey THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 unchanged_price_key expected=% first=% second=%', pkey, j, j2;
  END IF;
  UPDATE public.integration_outbox SET status = 'sent' WHERE aggregate_id = bkD AND event_type = 'gnet.price';
  j := public.gnet_apply_update(bkD, d_flat, content, d_snap, true);
  IF j ->> 'status' IS DISTINCT FROM 'unchanged' OR jsonb_typeof(j -> 'price_key') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 unchanged_price_key nothing open %', j;
  END IF;
  r := r || 'unchanged_price_key ';

  -- Step 13c: needs_price_ignored (the fifth argument is false, the booking is not locked).
  UPDATE public.bookings SET amount_eur = 400 WHERE id = bkD;
  UPDATE public.gnet_bookings SET price_calc_state = 'done' WHERE booking_id = bkD;
  d_flat := d_flat || jsonb_build_object('origin_address', 'Smoke E');
  j := public.gnet_apply_update(bkD, d_flat, content, d_snap, false);
  SELECT amount_eur INTO amount FROM public.bookings WHERE id = bkD;
  SELECT price_calc_state INTO s FROM public.gnet_bookings WHERE booking_id = bkD;
  IF j ->> 'price_job' IS DISTINCT FROM 'reprice' OR j ->> 'price_key' IS NULL OR j ->> 'price_key' = pkey
     OR amount IS NOT NULL OR s IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 needs_price_ignored % amount=% state=%', j, amount, s;
  END IF;
  r := r || 'needs_price_ignored ';

  -- Step 13d: price_write_applied (the price job of D, which is pending). Calls the price write itself: no job queued.
  s2 := public.gnet_apply_price(bkD, 12.5, 420, 10500);
  SELECT count(*) INTO n FROM public.bookings
   WHERE id = bkD AND distance_km = 12.5 AND amount_eur = 420 AND amount_czk = 10500;
  SELECT price_calc_state INTO s FROM public.gnet_bookings WHERE booking_id = bkD;
  IF s2 IS DISTINCT FROM 'applied' OR n <> 1 OR s IS DISTINCT FROM 'done' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 price_write_applied % rows=% state=%', s2, n, s;
  END IF;
  r := r || 'price_write_applied ';

  -- Step 13e: past. Part one: D is pending, the request changes a field and says its pickup has passed.
  st_before := pg_temp.smoke_state(bkD);
  SELECT count(*) INTO n FROM public.gnet_partner_events WHERE booking_id = bkD;
  SELECT count(*) INTO n2 FROM public.booking_edit_audit_log WHERE booking_id = bkD;
  j := public.gnet_apply_update(bkD, d_flat || jsonb_build_object('luggage', 5), content,
         d_snap || jsonb_build_object('pickup_in_past', true), true);
  IF j ->> 'status' IS DISTINCT FROM 'past' OR j ->> 'booking_reference' IS DISTINCT FROM 'PRG-SMK04D'
     OR j ->> 'booking_status' IS DISTINCT FROM 'pending'
     OR pg_temp.smoke_state(bkD) IS DISTINCT FROM st_before
     OR n IS DISTINCT FROM (SELECT count(*) FROM public.gnet_partner_events WHERE booking_id = bkD)
     OR n2 IS DISTINCT FROM (SELECT count(*) FROM public.booking_edit_audit_log WHERE booking_id = bkD) THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 past pending %', j;
  END IF;
  -- Part two: B is confirmed and inside the hour, so the refusal rule answers first.
  st_before := pg_temp.smoke_state(bkB);
  j := public.gnet_apply_update(bkB, near_b || jsonb_build_object('luggage', 6), content,
         snap || jsonb_build_object('pickup_in_past', true), true);
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'too_close'
     OR pg_temp.smoke_state(bkB) IS DISTINCT FROM st_before THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 past refused first %', j;
  END IF;
  r := r || 'past ';

  -- Step 14: closed.
  j := public.gnet_apply_update(bkE, far_b || jsonb_build_object('pickup_time', '14:00'), content, snap, true);
  SELECT count(*) INTO n FROM public.gnet_partner_events WHERE booking_id = bkE;
  SELECT count(*) INTO n2 FROM public.booking_edit_audit_log WHERE booking_id = bkE;
  SELECT pickup_time::text INTO s FROM public.bookings WHERE id = bkE;
  IF j ->> 'status' IS DISTINCT FROM 'closed' OR n <> 0 OR n2 <> 0 OR s IS DISTINCT FROM '10:00' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 closed % events=% history=% time=%', j, n, n2, s;
  END IF;
  r := r || 'closed ';

  -- Step 15: release_class.
  j := public.gnet_apply_update(bkF, far_b || jsonb_build_object('vehicle_class', 'first_class'), content,
         snap || jsonb_build_object('mapped_vehicle_class', 'first_class', 'requested_vehicle_type', 'FIRST'), true);
  IF j ->> 'status' IS DISTINCT FROM 'updated'
     OR (j -> 'release' ->> 'booking_id') IS DISTINCT FROM bkF::text
     OR (j -> 'release' ->> 'booking_reference') IS DISTINCT FROM 'PRG-SMK04F'
     OR (j -> 'release' ->> 'assignment_id') IS DISTINCT FROM asgF::text
     OR (j -> 'release' ->> 'driver_id') IS DISTINCT FROM drv2::text
     OR (j -> 'release' ->> 'previous_status') IS DISTINCT FROM 'assigned'
     OR (j -> 'release' ->> 'pickup_date') IS DISTINCT FROM far_d
     OR (j -> 'release' ->> 'pickup_time') IS DISTINCT FROM '10:00'
     OR jsonb_typeof(j -> 'assignment') IS DISTINCT FROM 'null'
     OR (j ->> 'driver_notice') IS DISTINCT FROM 'false'
     OR j ->> 'booking_status' IS DISTINCT FROM 'confirmed' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 release_class answer %', j;
  END IF;
  SELECT status, driver_id INTO s, u FROM public.bookings WHERE id = bkF;
  IF s IS DISTINCT FROM 'confirmed' OR u IS NOT NULL THEN RAISE EXCEPTION 'SMOKE_FAIL_117 release_class booking % %', s, u; END IF;
  SELECT status, (released_at IS NOT NULL) INTO s, b FROM public.driver_assignments WHERE id = asgF;
  IF s IS DISTINCT FROM 'declined' OR b IS NOT TRUE THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 release_class assignment % released=%', s, b;
  END IF;
  SELECT count(*) INTO n FROM public.booking_status_log
   WHERE booking_id = bkF AND from_status = 'assigned' AND to_status = 'confirmed' AND actor_type = 'system'
     AND source = 'gnet_partner_update';
  SELECT count(*) INTO n2 FROM public.booking_edit_audit_log
   WHERE booking_id = bkF AND field = 'fleet_release' AND old_value = 'assigned' AND source = 'gnet_partner'
     AND new_value = 'Driver and vehicle removed: vehicle class changed by the partner';
  SELECT count(*) INTO n3 FROM public.gnet_partner_events
   WHERE id = (j ->> 'event_id')::uuid AND assignment_removed IS TRUE AND assignment_id = asgF AND driver_notice IS FALSE;
  IF n <> 1 OR n2 <> 1 OR n3 <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 release_class log=% history=% event=%', n, n2, n3;
  END IF;
  r := r || 'release_class ';

  -- Step 15a: price_write_locked (F is confirmed, no agreed price, nothing delivered: a job queued before the confirm).
  st_before := pg_temp.smoke_state(bkF);
  s2 := public.gnet_apply_price(bkF, 12.5, 420, 10500);
  SELECT status INTO s FROM public.bookings WHERE id = bkF;
  IF s2 IS DISTINCT FROM 'locked' OR s IS DISTINCT FROM 'confirmed' OR pg_temp.smoke_state(bkF) IS DISTINCT FROM st_before THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 price_write_locked % status=%', s2, s;
  END IF;
  r := r || 'price_write_locked ';

  -- Step 16: keep_class.
  j := public.gnet_apply_update(bkG, far_b || jsonb_build_object('vehicle_class', 'first_class'), content,
         snap || jsonb_build_object('mapped_vehicle_class', 'first_class', 'requested_vehicle_type', 'FIRST'), true);
  SELECT status, driver_id INTO s, u FROM public.bookings WHERE id = bkG;
  SELECT status, (released_at IS NOT NULL) INTO s2, b FROM public.driver_assignments WHERE id = asgG;
  IF j ->> 'status' IS DISTINCT FROM 'updated' OR jsonb_typeof(j -> 'release') IS DISTINCT FROM 'null'
     OR (j -> 'assignment' ->> 'assignment_id') IS DISTINCT FROM asgG::text
     OR (j ->> 'driver_notice') IS DISTINCT FROM 'false'
     OR s IS DISTINCT FROM 'assigned' OR u IS DISTINCT FROM drv3 OR s2 IS DISTINCT FROM 'accepted' OR b IS TRUE THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 keep_class % booking=% assignment=% released=%', j, s, s2, b;
  END IF;
  r := r || 'keep_class ';

  -- Step 17: price_agreed.
  UPDATE public.bookings SET amount_eur = 500 WHERE id = bkH;
  UPDATE public.gnet_bookings SET agreed_amount_eur = 500, reference_amount_eur = 450, price_calc_state = 'done'
   WHERE booking_id = bkH;
  h_flat := far_b || jsonb_build_object('pickup_time', '11:00');
  j := public.gnet_apply_update(bkH, h_flat, content, snap, false);
  SELECT reference_amount_eur INTO n FROM public.gnet_bookings WHERE booking_id = bkH;
  IF j ->> 'status' IS DISTINCT FROM 'updated' OR jsonb_typeof(j -> 'price_job') IS DISTINCT FROM 'null'
     OR (j ->> 'price_check') IS DISTINCT FROM 'false' OR n IS DISTINCT FROM 450 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 price_agreed time change % reference=%', j, n;
  END IF;
  h_flat := h_flat || jsonb_build_object('origin_address', 'Smoke C');
  j := public.gnet_apply_update(bkH, h_flat, content, snap, false);
  SELECT amount_eur INTO amount FROM public.bookings WHERE id = bkH;
  SELECT count(*) INTO n FROM public.gnet_bookings
   WHERE booking_id = bkH AND agreed_amount_eur = 500 AND reference_amount_eur IS NULL AND price_calc_state = 'done';
  SELECT count(*) INTO n2 FROM public.gnet_partner_events WHERE id = (j ->> 'event_id')::uuid AND price_check IS TRUE;
  IF j ->> 'price_job' IS DISTINCT FROM 'reference' OR (j ->> 'price_check') IS DISTINCT FROM 'true'
     OR amount IS DISTINCT FROM 500 OR n <> 1 OR n2 <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 price_agreed % amount=% gnet=% event=%', j, amount, n, n2;
  END IF;
  r := r || 'price_agreed ';

  -- Step 18: price_delivered_lock.
  UPDATE public.bookings SET amount_eur = 500 WHERE id = bkI;
  INSERT INTO public.gnet_status_pushes (booking_id, code, state, delivered_at) VALUES (bkI, 'CONFIRMED', 'delivered', now());
  i_flat := far_b || jsonb_build_object('vehicle_class', 'first_class');
  i_snap := snap || jsonb_build_object('mapped_vehicle_class', 'first_class', 'requested_vehicle_type', 'FIRST');
  j := public.gnet_apply_update(bkI, i_flat, content, i_snap, true);
  SELECT amount_eur INTO amount FROM public.bookings WHERE id = bkI;
  IF j ->> 'price_job' IS DISTINCT FROM 'reference' OR (j ->> 'price_check') IS DISTINCT FROM 'true'
     OR amount IS DISTINCT FROM 500 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 price_delivered_lock % amount=%', j, amount;
  END IF;
  r := r || 'price_delivered_lock ';

  -- Step 18a: price_write_delivered (I has a delivered CONFIRMED).
  st_before := pg_temp.smoke_state(bkI);
  s2 := public.gnet_apply_price(bkI, 12.5, 420, 10500);
  IF s2 IS DISTINCT FROM 'locked' OR pg_temp.smoke_state(bkI) IS DISTINCT FROM st_before THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 price_write_delivered %', s2;
  END IF;
  -- I is confirmed too, so the status rule alone would lock it. J stays pending: only the delivered row locks it.
  j := public.gnet_intake_new('SMOKE-99-04-J', 'SMOKE-RES-99-04-J', 'PRG-SMK04J', far_b || jsonb_build_object('content', content),
         pay, 'SMOKE-99-04', 'Smoke Account', 'REQ-99-04', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  u := (j ->> 'booking_id')::uuid;
  UPDATE public.bookings SET amount_eur = 500 WHERE id = u;
  INSERT INTO public.gnet_status_pushes (booking_id, code, state, delivered_at) VALUES (u, 'CONFIRMED', 'delivered', now());
  st_before := pg_temp.smoke_state(u);
  s2 := public.gnet_apply_price(u, 12.5, 420, 10500);
  SELECT status INTO s FROM public.bookings WHERE id = u;
  IF s2 IS DISTINCT FROM 'locked' OR s IS DISTINCT FROM 'pending' OR pg_temp.smoke_state(u) IS DISTINCT FROM st_before THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 price_write_delivered pending % status=%', s2, s;
  END IF;
  r := r || 'price_write_delivered ';

  -- Step 19: moved_inside_hour.
  i_flat := i_flat || jsonb_build_object('pickup_date', to_char(near_t, 'YYYY-MM-DD'), 'pickup_time', to_char(near_t, 'HH24:MI'));
  j := public.gnet_apply_update(bkI, i_flat, content, i_snap, true);
  SELECT count(*) INTO n FROM public.gnet_partner_events
   WHERE id = (j ->> 'event_id')::uuid AND pickup_moved_inside_hour IS TRUE;
  IF j ->> 'status' IS DISTINCT FROM 'updated' OR (j ->> 'pickup_moved_inside_hour') IS DISTINCT FROM 'true' OR n <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 moved_inside_hour % event=%', j, n;
  END IF;
  j := public.gnet_apply_update(bkI, i_flat || jsonb_build_object('luggage', 3), content, i_snap, true);
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'too_close' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 moved_inside_hour next change %', j;
  END IF;
  r := r || 'moved_inside_hour ';

  -- Step 19a: tz_change (H as step 17 left it, now with an accepted driver; only the pickup zone of the snapshot differs).
  PERFORM public.advance_booking_status(bkH, 'confirmed', 'assigned', 'admin', actor, 'smoke_test',
            jsonb_build_object('driver_id', drv1));
  INSERT INTO public.driver_assignments (booking_id, driver_id, status)
    VALUES (bkH, drv1, 'accepted');
  j := public.gnet_apply_update(bkH, h_flat, content, snap || jsonb_build_object('pickup_tz', 'Europe/London'), false);
  SELECT count(*) INTO n FROM public.booking_edit_audit_log
   WHERE booking_id = bkH AND field = 'pickup_tz' AND old_value = 'Europe/Prague' AND new_value = 'Europe/London'
     AND source = 'gnet_partner';
  SELECT count(*) INTO n2 FROM public.gnet_partner_events
   WHERE id = (j ->> 'event_id')::uuid AND outcome = 'applied' AND fields = ARRAY['pickup_tz'] AND driver_notice IS TRUE
     AND price_check IS FALSE;
  IF j ->> 'status' IS DISTINCT FROM 'updated' OR jsonb_array_length(j -> 'changes') IS DISTINCT FROM 1
     OR (j -> 'changes' -> 0 ->> 'field') IS DISTINCT FROM 'pickup_tz'
     OR (j -> 'changes' -> 0 ->> 'driver_visible') IS DISTINCT FROM 'true'
     OR (j ->> 'driver_notice') IS DISTINCT FROM 'true'
     OR jsonb_typeof(j -> 'price_job') IS DISTINCT FROM 'null' OR jsonb_typeof(j -> 'price_key') IS DISTINCT FROM 'null'
     OR n <> 1 OR n2 <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 tz_change % history=% events=%', j, n, n2;
  END IF;
  r := r || 'tz_change ';

  -- Step 19b: offered_no_notice (the offer does not set bookings.driver_id, the assignment is only pending).
  j := public.gnet_intake_new('SMOKE-99-04-K', 'SMOKE-RES-99-04-K', 'PRG-SMK04K', far_b || jsonb_build_object('content', content),
         pay, 'SMOKE-99-04', 'Smoke Account', 'REQ-99-04', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkK := (j ->> 'booking_id')::uuid;
  PERFORM public.advance_booking_status(bkK, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  INSERT INTO public.driver_assignments (booking_id, driver_id, status)
    VALUES (bkK, drv1, 'pending') RETURNING id INTO asgK;
  j := public.gnet_apply_update(bkK, far_b || jsonb_build_object('pickup_time', '11:00'), content, snap, true);
  SELECT driver_notice INTO b FROM public.gnet_partner_events WHERE id = (j ->> 'event_id')::uuid;
  IF j ->> 'status' IS DISTINCT FROM 'updated' OR (j -> 'assignment' ->> 'assignment_id') IS DISTINCT FROM asgK::text
     OR (j -> 'assignment' ->> 'assignment_status') IS DISTINCT FROM 'pending'
     OR (j ->> 'driver_notice') IS DISTINCT FROM 'false' OR b IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 offered_no_notice % event=%', j, b;
  END IF;
  r := r || 'offered_no_notice ';

  -- Step 19c: no_vehicle_class_change.
  j := public.gnet_intake_new('SMOKE-99-04-L', 'SMOKE-RES-99-04-L', 'PRG-SMK04L', far_b || jsonb_build_object('content', content),
         pay, 'SMOKE-99-04', 'Smoke Account', 'REQ-99-04', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkL := (j ->> 'booking_id')::uuid;
  PERFORM public.advance_booking_status(bkL, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkL, 'confirmed', 'assigned', 'admin', actor, 'smoke_test',
            jsonb_build_object('driver_id', drv1));
  INSERT INTO public.driver_assignments (booking_id, driver_id, status)
    VALUES (bkL, drv1, 'accepted') RETURNING id INTO asgL;
  j := public.gnet_apply_update(bkL, far_b || jsonb_build_object('vehicle_class', 'first_class'), content,
         snap || jsonb_build_object('mapped_vehicle_class', 'first_class', 'requested_vehicle_type', 'FIRST'), true);
  SELECT count(*) INTO n FROM public.bookings WHERE id = bkL AND status = 'assigned' AND driver_id = drv1;
  SELECT count(*) INTO n2 FROM public.driver_assignments WHERE id = asgL AND status = 'accepted' AND released_at IS NULL;
  SELECT count(*) INTO n3 FROM public.booking_edit_audit_log WHERE booking_id = bkL AND field = 'fleet_release';
  IF j ->> 'status' IS DISTINCT FROM 'updated' OR jsonb_typeof(j -> 'release') IS DISTINCT FROM 'null'
     OR (j -> 'assignment' ->> 'assignment_id') IS DISTINCT FROM asgL::text
     OR j ->> 'booking_status' IS DISTINCT FROM 'assigned' OR n <> 1 OR n2 <> 1 OR n3 <> 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 no_vehicle_class_change % booking=% assignment=% release_rows=%', j, n, n2, n3;
  END IF;
  r := r || 'no_vehicle_class_change ';

  -- Step 19d: assigned_near_refused.
  j := public.gnet_intake_new('SMOKE-99-04-M', 'SMOKE-RES-99-04-M', 'PRG-SMK04M', near_b || jsonb_build_object('content', content),
         pay, 'SMOKE-99-04', 'Smoke Account', 'REQ-99-04', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkM := (j ->> 'booking_id')::uuid;
  PERFORM public.advance_booking_status(bkM, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkM, 'confirmed', 'assigned', 'admin', actor, 'smoke_test',
            jsonb_build_object('driver_id', drv2));
  INSERT INTO public.driver_assignments (booking_id, driver_id, status, vehicle_id)
    VALUES (bkM, drv2, 'accepted', van) RETURNING id INTO asgM;
  req := near_b || jsonb_build_object(
    'pickup_date', to_char(near_t2, 'YYYY-MM-DD'), 'pickup_time', to_char(near_t2, 'HH24:MI'), 'luggage', 4);
  st_before := pg_temp.smoke_state(bkM);
  j := public.gnet_apply_update(bkM, req, content, snap, true);
  SELECT count(*) INTO n FROM public.driver_assignments WHERE id = asgM AND status = 'accepted' AND released_at IS NULL;
  SELECT count(*) INTO n2 FROM public.gnet_partner_events
   WHERE id = (j ->> 'event_id')::uuid AND outcome = 'refused' AND assignment_id = asgM AND driver_notice IS FALSE;
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'too_close'
     OR j ->> 'booking_status' IS DISTINCT FROM 'assigned' OR pg_temp.smoke_state(bkM) IS DISTINCT FROM st_before
     OR n <> 1 OR n2 <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 assigned_near_refused % assignment=% events=%', j, n, n2;
  END IF;
  r := r || 'assigned_near_refused ';

  -- Step 19e: refused_no_calendar_call. The request changes the pickup time, a column bookings_gcal_sync watches, so the
  -- dry run queues a call that its rollback must take back.
  IF to_regclass('net.http_request_queue') IS NOT NULL THEN
    req := req || jsonb_build_object('passengers', 4);
    EXECUTE 'SELECT count(*) FROM net.http_request_queue' INTO n;
    j := public.gnet_apply_update(bkM, req, content, snap, true);
    EXECUTE 'SELECT count(*) FROM net.http_request_queue' INTO n2;
    IF j ->> 'status' IS DISTINCT FROM 'refused' OR n2 IS DISTINCT FROM n THEN
      RAISE EXCEPTION 'SMOKE_FAIL_117 refused_no_calendar_call % before=% after=%', j, n, n2;
    END IF;
    r := r || 'refused_no_calendar_call ';
  ELSE
    r := r || 'refused_no_calendar_call_skipped ';
  END IF;

  -- Step 19f: history_time_equals_event (sanity only, see the header).
  SELECT count(*), count(*) FILTER (WHERE h.changed_at IS DISTINCT FROM e.created_at), count(DISTINCT e.outcome)
    INTO n, n2, n3
    FROM public.gnet_partner_events e
    JOIN public.booking_edit_audit_log h ON h.booking_id = e.booking_id AND h.source = 'gnet_partner'
   WHERE (e.booking_id = bkL AND e.outcome = 'applied') OR (e.booking_id = bkM AND e.outcome = 'refused');
  IF n = 0 OR n2 <> 0 OR n3 <> 2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 history_time_equals_event rows=% off=% outcomes=%', n, n2, n3;
  END IF;
  r := r || 'history_time_equals_event ';

  -- Step 20: no_gnet_push (the one ledger row of I was inserted by this smoke).
  SELECT count(*) INTO n FROM public.gnet_status_pushes WHERE booking_id IN (bkA, bkF, bkG);
  SELECT count(*) INTO n2 FROM public.gnet_status_pushes WHERE booking_id IN (bkB, bkC, bkD, bkE, bkH, bkK, bkL, bkM);
  SELECT count(*) INTO n3 FROM public.gnet_status_pushes WHERE booking_id = bkI;
  IF n <> pushes OR n2 <> 0 OR n3 <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 no_gnet_push before=% after=% others=% delivered=%', pushes, n, n2, n3;
  END IF;
  r := r || 'no_gnet_push ';

  -- Step 21: calendar_trigger (D-14: the office calendar follows the write, no calendar code in 117).
  SELECT pg_get_triggerdef(t.oid) INTO tg
    FROM pg_trigger t
   WHERE t.tgrelid = 'public.bookings'::regclass AND t.tgname = 'bookings_gcal_sync';
  IF tg IS NULL OR tg NOT LIKE '%pickup_date%' OR tg NOT LIKE '%pickup_time%' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_117 calendar_trigger %', tg;
  END IF;
  r := r || 'calendar_trigger ';

  -- Step 22: grants.
  FOREACH s IN ARRAY ARRAY[
    'public.gnet_apply_update(uuid, jsonb, jsonb, jsonb, boolean)',
    'public.gnet_apply_price(uuid, double precision, integer, integer)'
  ] LOOP
    IF has_function_privilege('anon', s, 'EXECUTE')
       OR has_function_privilege('authenticated', s, 'EXECUTE')
       OR NOT has_function_privilege('service_role', s, 'EXECUTE') THEN
      RAISE EXCEPTION 'SMOKE_FAIL_117 grants %', s;
    END IF;
  END LOOP;
  FOREACH s IN ARRAY ARRAY[
    'public.gnet_change_snapshot(uuid)',
    'public.gnet_change_diff(jsonb, jsonb)',
    'public.gnet_update_write(uuid, jsonb, jsonb, jsonb)'
  ] LOOP
    IF has_function_privilege('anon', s, 'EXECUTE')
       OR has_function_privilege('authenticated', s, 'EXECUTE')
       OR has_function_privilege('service_role', s, 'EXECUTE') THEN
      RAISE EXCEPTION 'SMOKE_FAIL_117 grants helper is callable %', s;
    END IF;
  END LOOP;
  r := r || 'grants ';

  -- Step 23: roll everything back.
  RAISE EXCEPTION 'SMOKE_OK_117 %', r;
END $$;
