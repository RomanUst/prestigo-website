-- Rolled-back smoke of migration 116 (Phase 99, plan 99-01; extended by plan 99-13).
-- Run by the orchestrator through the Supabase MCP AFTER 116 is applied (plan 99-11).
-- Leaves nothing behind: the block ends in RAISE EXCEPTION, which rolls back every row it wrote (bookings,
-- gnet_bookings, driver_assignments, drivers, ledger rows, partner events, history rows, queued pg_net calls).
-- Any failed check raises SMOKE_FAIL_116 <token> instead of SMOKE_OK_116.
-- Success looks like an error whose message starts with: SMOKE_OK_116
-- No real personal data: Smoke / Test / +999000000000 / example.invalid only. Throwaway GNet bookings are made through
-- gnet_intake_new (transaction ids SMOKE-99-01-A..H, account SMOKE-99-01), as the 95..98 smokes do.
-- What it proves (one token per rule):
--   threshold_exact        too_close at exactly pickup - 1 hour, NULL one second earlier (D-01)
--   status_table           pending/unpaid always open (D-03); a driver who has left and an unknown status are closed (D-02)
--   bogus_tz               a zone PostgreSQL does not know is judged as Europe/Prague and does not raise
--   zone_case              a zone name in another letter case is honoured, not judged as Europe/Prague (IN-05)
--   unreadable_pickup      an unreadable or missing pickup is too_close for a confirmed booking and does not raise
--   cancel_far_assigned    A (assigned, far pickup): cancelled through the status writer (source gnet_partner_cancel),
--                          exchange closed as PARTNER_CANCEL, one history row, one event, the driver in the answer
--   no_gnet_push           the open ledger row of A is superseded and nothing is planned for GNet (97 D-17)
--   cancel_refused_near    B (confirmed, near pickup): refused too_close, status kept, one event, one history row (D-05)
--   refused_repeat         a second CANCEL of B right after the first answers with the same event: still one event and
--                          one history row (WR-06)
--   cancel_refused_started C (en_route, far pickup): refused in_progress, status kept (D-02)
--   cancel_pending_near    D (pending, near pickup): cancelled (D-03)
--   finished               E (completed): answered finished, nothing written (D-04)
--   replay                 a second CANCEL of A answers replay and writes nothing
--   assigned_near          G (assigned, accepted assignment, pickup 30 minutes away): refused too_close, stays assigned
--   replay_own_cancel      H (cancelled by us, our CANCEL still open): replay, the open CANCEL is superseded, the exchange
--                          closed as PARTNER_CANCEL, no partner event and no partner history row
--   not_gnet               an unknown booking answers not_gnet
--   current_assignment     the newest live row for a driverless booking, none when the newest row is declined; with a
--                          booking driver, that driver's row
--   class_allows           the class rule, NULL inputs false
--   reviewed_by_ids        one press stamps only the listed event of B and writes one history row; an event id of another
--                          booking, an empty or NULL array and an id already reviewed stamp nothing
--   refused_repeat_after_review
--                          once that event is reviewed, another CANCEL of B writes a second refused event (WR-06)
--   notified_default       no event written here has notified_at; the notice code can set it (CR-01)
--   reference_columns      a reference state outside the list is refused; pending with a job key is stored (UWR-05, IN-02)
--   source_check           an ill-formed history source is refused
--   calendar_trigger       the office calendar trigger still watches bookings.status
--   rls                    RLS on, no policy, no table rights for anon and authenticated
--   grants                 only service_role may call the two RPCs; nobody but the owner may call the three helpers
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
  actor  text := '00000000-0000-0000-0000-000000000099';
  near_t timestamp := (now() AT TIME ZONE 'Europe/Prague') + interval '30 minutes';
  far_t  timestamp := (now() AT TIME ZONE 'Europe/Prague') + interval '2 days';
  near_b jsonb;
  far_b  jsonb;
  inst   timestamptz := '2099-06-15 12:00'::timestamp AT TIME ZONE 'Europe/Prague';
  bkA    uuid;
  bkB    uuid;
  bkC    uuid;
  bkD    uuid;
  bkE    uuid;
  bkF    uuid;
  bkG    uuid;
  bkH    uuid;
  drv1   uuid;
  drv2   uuid;
  asgA   uuid;
  asgOld uuid;
  asgNew uuid;
  j      jsonb;
  n      integer;
  n2     integer;
  s      text;
  s2     text;
  u      uuid;
  u2     uuid;
  ev1    uuid;
  ev2    uuid;
  ev3    uuid;
  tg     text;
  b      boolean;
BEGIN
  near_b := bk || jsonb_build_object('pickup_date', to_char(near_t, 'YYYY-MM-DD'), 'pickup_time', to_char(near_t, 'HH24:MI'));
  far_b  := bk || jsonb_build_object('pickup_date', to_char(far_t, 'YYYY-MM-DD'), 'pickup_time', to_char(far_t, 'HH24:MI'));

  -- Step 1: threshold_exact.
  FOREACH s IN ARRAY ARRAY['confirmed', 'assigned'] LOOP
    s2 := public.gnet_partner_refusal(s, '2099-06-15', '12:00', 'Europe/Prague', inst - interval '1 hour');
    IF s2 IS DISTINCT FROM 'too_close' THEN RAISE EXCEPTION 'SMOKE_FAIL_116 threshold_exact % at the mark: %', s, s2; END IF;
    s2 := public.gnet_partner_refusal(s, '2099-06-15', '12:00', 'Europe/Prague', inst - interval '1 hour' - interval '1 second');
    IF s2 IS NOT NULL THEN RAISE EXCEPTION 'SMOKE_FAIL_116 threshold_exact % one second earlier: %', s, s2; END IF;
  END LOOP;
  r := r || 'threshold_exact ';

  -- Step 2: status_table.
  FOREACH s IN ARRAY ARRAY['pending', 'unpaid'] LOOP
    s2 := public.gnet_partner_refusal(s, '2000-01-01', '10:00', 'Europe/Prague', now());
    IF s2 IS NOT NULL THEN RAISE EXCEPTION 'SMOKE_FAIL_116 status_table % %', s, s2; END IF;
  END LOOP;
  FOREACH s IN ARRAY ARRAY['en_route', 'on_location', 'on_board', 'something_else'] LOOP
    s2 := public.gnet_partner_refusal(s, '2099-06-15', '12:00', 'Europe/Prague', now());
    IF s2 IS DISTINCT FROM 'in_progress' THEN RAISE EXCEPTION 'SMOKE_FAIL_116 status_table % %', s, s2; END IF;
  END LOOP;
  s2 := public.gnet_partner_refusal(NULL, '2099-06-15', '12:00', 'Europe/Prague', now());
  IF s2 IS DISTINCT FROM 'in_progress' THEN RAISE EXCEPTION 'SMOKE_FAIL_116 status_table null status %', s2; END IF;
  r := r || 'status_table ';

  -- Step 3: bogus_tz.
  s := public.gnet_partner_refusal('confirmed', '2099-06-15', '12:00', 'Mars/Olympus', inst - interval '1 hour');
  s2 := public.gnet_partner_refusal('confirmed', '2099-06-15', '12:00', 'Mars/Olympus', inst - interval '1 hour' - interval '1 second');
  IF s IS DISTINCT FROM 'too_close' OR s2 IS NOT NULL THEN RAISE EXCEPTION 'SMOKE_FAIL_116 bogus_tz % %', s, s2; END IF;
  s := public.gnet_partner_refusal('confirmed', '2099-06-15', '12:00', NULL, inst - interval '1 hour');
  IF s IS DISTINCT FROM 'too_close' THEN RAISE EXCEPTION 'SMOKE_FAIL_116 bogus_tz null zone %', s; END IF;
  r := r || 'bogus_tz ';

  -- Step 4: zone_case: 12:00 UTC is past the threshold of a Prague pickup and before the one of a New York pickup.
  s := public.gnet_partner_refusal('confirmed', '2099-06-15', '12:00', 'america/new_york', inst + interval '2 hours');
  s2 := public.gnet_partner_refusal('confirmed', '2099-06-15', '12:00', 'America/New_York', inst + interval '2 hours');
  IF s IS DISTINCT FROM s2 OR s IS NOT NULL
     OR public.gnet_partner_refusal('confirmed', '2099-06-15', '12:00', 'Europe/Prague', inst + interval '2 hours')
        IS DISTINCT FROM 'too_close' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 zone_case lower=% proper=%', s, s2;
  END IF;
  r := r || 'zone_case ';

  -- Step 5: unreadable_pickup.
  s := public.gnet_partner_refusal('confirmed', 'not-a-date', '10:00', 'Europe/Prague', now());
  IF s IS DISTINCT FROM 'too_close' THEN RAISE EXCEPTION 'SMOKE_FAIL_116 unreadable_pickup text %', s; END IF;
  s := public.gnet_partner_refusal('assigned', NULL, '10:00', 'Europe/Prague', now());
  IF s IS DISTINCT FROM 'too_close' THEN RAISE EXCEPTION 'SMOKE_FAIL_116 unreadable_pickup null date %', s; END IF;
  s := public.gnet_partner_refusal('confirmed', '2099-06-15', '', 'Europe/Prague', now());
  IF s IS DISTINCT FROM 'too_close' THEN RAISE EXCEPTION 'SMOKE_FAIL_116 unreadable_pickup empty time %', s; END IF;
  r := r || 'unreadable_pickup ';

  -- Step 6: eight throwaway bookings and two drivers.
  j := public.gnet_intake_new('SMOKE-99-01-A', 'SMOKE-RES-99-01-A', 'PRG-SMK99A', far_b, '{}'::jsonb,
         'SMOKE-99-01', 'Smoke Account', 'REQ-99-01', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkA := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-99-01-B', 'SMOKE-RES-99-01-B', 'PRG-SMK99B', near_b, '{}'::jsonb,
         'SMOKE-99-01', 'Smoke Account', 'REQ-99-01', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkB := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-99-01-C', 'SMOKE-RES-99-01-C', 'PRG-SMK99C', far_b, '{}'::jsonb,
         'SMOKE-99-01', 'Smoke Account', 'REQ-99-01', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkC := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-99-01-D', 'SMOKE-RES-99-01-D', 'PRG-SMK99D', near_b, '{}'::jsonb,
         'SMOKE-99-01', 'Smoke Account', 'REQ-99-01', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkD := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-99-01-E', 'SMOKE-RES-99-01-E', 'PRG-SMK99E', far_b, '{}'::jsonb,
         'SMOKE-99-01', 'Smoke Account', 'REQ-99-01', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkE := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-99-01-F', 'SMOKE-RES-99-01-F', 'PRG-SMK99F', far_b, '{}'::jsonb,
         'SMOKE-99-01', 'Smoke Account', 'REQ-99-01', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkF := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-99-01-G', 'SMOKE-RES-99-01-G', 'PRG-SMK99G', near_b, '{}'::jsonb,
         'SMOKE-99-01', 'Smoke Account', 'REQ-99-01', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkG := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-99-01-H', 'SMOKE-RES-99-01-H', 'PRG-SMK99H', far_b, '{}'::jsonb,
         'SMOKE-99-01', 'Smoke Account', 'REQ-99-01', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkH := (j ->> 'booking_id')::uuid;
  IF bkA IS NULL OR bkB IS NULL OR bkC IS NULL OR bkD IS NULL OR bkE IS NULL OR bkF IS NULL
     OR bkG IS NULL OR bkH IS NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 setup bookings %', j;
  END IF;

  INSERT INTO public.drivers (name, email, phone)
    VALUES ('Smoke Driver One', 'smoke-99-one@example.invalid', '+999000000001') RETURNING id INTO drv1;
  INSERT INTO public.drivers (name, email, phone)
    VALUES ('Smoke Driver Two', 'smoke-99-two@example.invalid', '+999000000002') RETURNING id INTO drv2;

  -- A: assigned with an accepted assignment and one CONFIRMED still waiting to be sent. B: confirmed. C: on the way.
  -- D: pending. E: completed. F: pending and driverless. G and H are set up in their own steps.
  PERFORM public.advance_booking_status(bkA, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkA, 'confirmed', 'assigned', 'admin', actor, 'smoke_test',
            jsonb_build_object('driver_id', drv1));
  INSERT INTO public.driver_assignments (booking_id, driver_id, status)
    VALUES (bkA, drv1, 'accepted') RETURNING id INTO asgA;
  INSERT INTO public.gnet_status_pushes (booking_id, code) VALUES (bkA, 'CONFIRMED');
  PERFORM public.advance_booking_status(bkB, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkC, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkC, 'confirmed', 'assigned', 'admin', actor, 'smoke_test',
            jsonb_build_object('driver_id', drv2));
  PERFORM public.advance_booking_status(bkC, 'assigned', 'en_route', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkE, 'pending', 'completed', 'admin', actor, 'smoke_test', '{}'::jsonb);

  -- Step 7: cancel_far_assigned.
  SELECT count(*) INTO n2 FROM public.gnet_status_pushes WHERE booking_id = bkA;
  j := public.gnet_apply_cancel(bkA);
  IF j ->> 'status' IS DISTINCT FROM 'cancelled' OR j ->> 'previous_status' IS DISTINCT FROM 'assigned'
     OR j ->> 'booking_reference' IS DISTINCT FROM 'PRG-SMK99A'
     OR j ->> 'pickup_date' IS DISTINCT FROM (far_b ->> 'pickup_date')
     OR (j -> 'assignment' ->> 'assignment_id') IS DISTINCT FROM asgA::text
     OR (j -> 'assignment' ->> 'driver_id') IS DISTINCT FROM drv1::text
     OR (j -> 'assignment' ->> 'assignment_status') IS DISTINCT FROM 'accepted' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 cancel_far_assigned answer %', j;
  END IF;
  SELECT status INTO s FROM public.bookings WHERE id = bkA;
  IF s IS DISTINCT FROM 'cancelled' THEN RAISE EXCEPTION 'SMOKE_FAIL_116 cancel_far_assigned status %', s; END IF;
  SELECT count(*) INTO n FROM public.booking_status_log
   WHERE booking_id = bkA AND from_status = 'assigned' AND to_status = 'cancelled'
     AND actor_type = 'system' AND source = 'gnet_partner_cancel';
  IF n <> 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_116 cancel_far_assigned status log rows=%', n; END IF;
  SELECT exchange_closed_code INTO s FROM public.gnet_bookings WHERE booking_id = bkA;
  IF s IS DISTINCT FROM 'PARTNER_CANCEL' THEN RAISE EXCEPTION 'SMOKE_FAIL_116 cancel_far_assigned exchange %', s; END IF;
  SELECT count(*) INTO n FROM public.booking_edit_audit_log
   WHERE booking_id = bkA AND field = 'partner_cancel' AND old_value = 'assigned' AND new_value = 'cancelled'
     AND source = 'gnet_partner' AND operator_id IS NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_116 cancel_far_assigned history rows=%', n; END IF;
  SELECT count(*) INTO n FROM public.gnet_partner_events
   WHERE booking_id = bkA AND id = (j ->> 'event_id')::uuid AND kind = 'cancel' AND outcome = 'cancelled'
     AND previous_status = 'assigned' AND assignment_id = asgA AND driver_id = drv1 AND reviewed_at IS NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_116 cancel_far_assigned event rows=%', n; END IF;
  SELECT status, (released_at IS NOT NULL) INTO s, b FROM public.driver_assignments WHERE id = asgA;
  IF s IS DISTINCT FROM 'accepted' OR b IS TRUE THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 cancel_far_assigned assignment touched status=% released=%', s, b;
  END IF;
  r := r || 'cancel_far_assigned ';

  -- Step 8: no_gnet_push.
  SELECT count(*) INTO n FROM public.gnet_status_pushes WHERE booking_id = bkA AND state IN ('pending', 'sending');
  IF n <> 0 THEN RAISE EXCEPTION 'SMOKE_FAIL_116 no_gnet_push open rows=%', n; END IF;
  SELECT count(*) INTO n FROM public.gnet_status_pushes WHERE booking_id = bkA;
  IF n <> n2 THEN RAISE EXCEPTION 'SMOKE_FAIL_116 no_gnet_push planned before=% after=%', n2, n; END IF;
  r := r || 'no_gnet_push ';

  -- Step 9: cancel_refused_near.
  j := public.gnet_apply_cancel(bkB);
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'too_close'
     OR j ->> 'booking_status' IS DISTINCT FROM 'confirmed' OR j ->> 'booking_reference' IS DISTINCT FROM 'PRG-SMK99B' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 cancel_refused_near answer %', j;
  END IF;
  SELECT status INTO s FROM public.bookings WHERE id = bkB;
  SELECT exchange_closed_code INTO s2 FROM public.gnet_bookings WHERE booking_id = bkB;
  IF s IS DISTINCT FROM 'confirmed' OR s2 IS NOT NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 cancel_refused_near status=% exchange=%', s, s2;
  END IF;
  SELECT count(*) INTO n FROM public.gnet_partner_events
   WHERE booking_id = bkB AND id = (j ->> 'event_id')::uuid AND kind = 'cancel' AND outcome = 'refused'
     AND reason_code = 'too_close' AND previous_status = 'confirmed';
  SELECT count(*) INTO n2 FROM public.booking_edit_audit_log
   WHERE booking_id = bkB AND field = 'partner_cancel_refused' AND old_value = 'confirmed'
     AND new_value = 'refused: pickup less than 1 hour away' AND source = 'gnet_partner';
  IF n <> 1 OR n2 <> 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_116 cancel_refused_near events=% history=%', n, n2; END IF;
  r := r || 'cancel_refused_near ';

  -- Step 10: refused_repeat: a second CANCEL of B right after the first is the same request.
  ev1 := (j ->> 'event_id')::uuid;
  j := public.gnet_apply_cancel(bkB);
  SELECT count(*) INTO n FROM public.gnet_partner_events
   WHERE booking_id = bkB AND kind = 'cancel' AND outcome = 'refused';
  SELECT count(*) INTO n2 FROM public.booking_edit_audit_log WHERE booking_id = bkB AND field = 'partner_cancel_refused';
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'too_close'
     OR (j ->> 'event_id')::uuid IS DISTINCT FROM ev1 OR n IS DISTINCT FROM 1 OR n2 IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 refused_repeat % events=% history=%', j, n, n2;
  END IF;
  r := r || 'refused_repeat ';

  -- Step 11: cancel_refused_started.
  j := public.gnet_apply_cancel(bkC);
  SELECT status INTO s FROM public.bookings WHERE id = bkC;
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'in_progress'
     OR s IS DISTINCT FROM 'en_route' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 cancel_refused_started % status=%', j, s;
  END IF;
  SELECT count(*) INTO n FROM public.booking_edit_audit_log
   WHERE booking_id = bkC AND field = 'partner_cancel_refused'
     AND new_value = 'refused: driver on the way or trip in progress';
  IF n <> 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_116 cancel_refused_started history rows=%', n; END IF;
  r := r || 'cancel_refused_started ';

  -- Step 12: cancel_pending_near.
  j := public.gnet_apply_cancel(bkD);
  SELECT status INTO s FROM public.bookings WHERE id = bkD;
  IF j ->> 'status' IS DISTINCT FROM 'cancelled' OR j ->> 'previous_status' IS DISTINCT FROM 'pending'
     OR jsonb_typeof(j -> 'assignment') IS DISTINCT FROM 'null' OR s IS DISTINCT FROM 'cancelled' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 cancel_pending_near % status=%', j, s;
  END IF;
  r := r || 'cancel_pending_near ';

  -- Step 13: finished.
  j := public.gnet_apply_cancel(bkE);
  SELECT status INTO s FROM public.bookings WHERE id = bkE;
  SELECT count(*) INTO n FROM public.gnet_partner_events WHERE booking_id = bkE;
  SELECT count(*) INTO n2 FROM public.booking_edit_audit_log WHERE booking_id = bkE;
  IF j ->> 'status' IS DISTINCT FROM 'finished' OR s IS DISTINCT FROM 'completed' OR n <> 0 OR n2 <> 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 finished % status=% events=% history=%', j, s, n, n2;
  END IF;
  r := r || 'finished ';

  -- Step 14: replay.
  SELECT count(*) INTO n FROM public.gnet_partner_events WHERE booking_id = bkA;
  SELECT count(*) INTO n2 FROM public.booking_edit_audit_log WHERE booking_id = bkA;
  j := public.gnet_apply_cancel(bkA);
  IF j ->> 'status' IS DISTINCT FROM 'replay' OR j ->> 'booking_reference' IS DISTINCT FROM 'PRG-SMK99A' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 replay answer %', j;
  END IF;
  IF n <> (SELECT count(*) FROM public.gnet_partner_events WHERE booking_id = bkA)
     OR n2 <> (SELECT count(*) FROM public.booking_edit_audit_log WHERE booking_id = bkA) THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 replay wrote a row';
  END IF;
  r := r || 'replay ';

  -- Step 15: assigned_near: an assigned trip inside the hour through gnet_apply_cancel itself.
  PERFORM public.advance_booking_status(bkG, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkG, 'confirmed', 'assigned', 'admin', actor, 'smoke_test',
            jsonb_build_object('driver_id', drv1));
  INSERT INTO public.driver_assignments (booking_id, driver_id, status) VALUES (bkG, drv1, 'accepted');
  j := public.gnet_apply_cancel(bkG);
  SELECT status INTO s FROM public.bookings WHERE id = bkG;
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'too_close'
     OR j ->> 'booking_status' IS DISTINCT FROM 'assigned' OR s IS DISTINCT FROM 'assigned' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 assigned_near % status=%', j, s;
  END IF;
  r := r || 'assigned_near ';

  -- Step 16: replay_own_cancel: we cancelled H ourselves and our CANCEL is still waiting to be sent (gnet_push_plan plans a
  -- CANCEL without a delivered code before it).
  PERFORM public.advance_booking_status(bkH, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkH, 'confirmed', 'cancelled', 'admin', actor, 'smoke_test', '{}'::jsonb);
  j := public.gnet_push_plan(bkH, 'CANCEL', 'status', '{}'::jsonb);
  SELECT count(*) INTO n FROM public.gnet_status_pushes
   WHERE booking_id = bkH AND code = 'CANCEL' AND state = 'pending';
  IF n IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_116 replay_own_cancel setup % open=%', j, n; END IF;
  j := public.gnet_apply_cancel(bkH);
  IF j ->> 'status' IS DISTINCT FROM 'replay' OR j ->> 'booking_reference' IS DISTINCT FROM 'PRG-SMK99H' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 replay_own_cancel answer %', j;
  END IF;
  SELECT count(*) INTO n FROM public.gnet_status_pushes
   WHERE booking_id = bkH AND state IN ('pending', 'sending', 'failed', 'exhausted', 'refused');
  SELECT exchange_closed_code INTO s FROM public.gnet_bookings WHERE booking_id = bkH;
  SELECT count(*) INTO n2 FROM public.gnet_partner_events WHERE booking_id = bkH;
  b := EXISTS (
    SELECT 1 FROM public.booking_edit_audit_log
     WHERE booking_id = bkH AND (source = 'gnet_partner' OR field LIKE 'partner%')
  );
  IF n <> 0 OR s IS DISTINCT FROM 'PARTNER_CANCEL' OR n2 <> 0 OR b IS NOT FALSE THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 replay_own_cancel open=% exchange=% events=% history=%', n, s, n2, b;
  END IF;
  r := r || 'replay_own_cancel ';

  -- Step 17: not_gnet.
  j := public.gnet_apply_cancel(gen_random_uuid());
  IF j ->> 'status' IS DISTINCT FROM 'not_gnet' THEN RAISE EXCEPTION 'SMOKE_FAIL_116 not_gnet %', j; END IF;
  r := r || 'not_gnet ';

  -- Step 18: current_assignment on the driverless booking F.
  INSERT INTO public.driver_assignments (booking_id, driver_id, created_at)
    VALUES (bkF, drv1, now() - interval '2 hours') RETURNING id INTO asgOld;
  INSERT INTO public.driver_assignments (booking_id, driver_id, created_at)
    VALUES (bkF, drv2, now() - interval '1 hour') RETURNING id INTO asgNew;
  SELECT c.assignment_id, c.driver_id INTO u, u2 FROM public.gnet_current_assignment(bkF) c;
  IF u IS DISTINCT FROM asgNew OR u2 IS DISTINCT FROM drv2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 current_assignment newest % %', u, u2;
  END IF;
  UPDATE public.driver_assignments SET status = 'declined' WHERE id = asgNew;
  SELECT count(*) INTO n FROM public.gnet_current_assignment(bkF);
  IF n <> 0 THEN RAISE EXCEPTION 'SMOKE_FAIL_116 current_assignment older row came back rows=%', n; END IF;
  UPDATE public.bookings SET driver_id = drv1 WHERE id = bkF;
  SELECT c.assignment_id INTO u FROM public.gnet_current_assignment(bkF) c;
  IF u IS DISTINCT FROM asgOld THEN RAISE EXCEPTION 'SMOKE_FAIL_116 current_assignment booking driver %', u; END IF;
  r := r || 'current_assignment ';

  -- Step 19: class_allows.
  IF public.gnet_vehicle_class_allows('business', 'first_class') IS NOT TRUE
     OR public.gnet_vehicle_class_allows('business', 'business_van') IS NOT TRUE
     OR public.gnet_vehicle_class_allows('first_class', 'business') IS NOT FALSE
     OR public.gnet_vehicle_class_allows('business_van', 'business') IS NOT FALSE
     OR public.gnet_vehicle_class_allows(NULL, 'business') IS NOT FALSE
     OR public.gnet_vehicle_class_allows('business', NULL) IS NOT FALSE THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 class_allows';
  END IF;
  r := r || 'class_allows ';

  -- Step 20: reviewed_by_ids. B holds its refused cancel event (ev1) and a second unreviewed event (ev2, a fixture row);
  -- ev3 is the refused cancel event of C.
  SELECT id INTO ev1 FROM public.gnet_partner_events WHERE booking_id = bkB AND kind = 'cancel' AND outcome = 'refused';
  INSERT INTO public.gnet_partner_events (booking_id, kind, outcome, reason_code)
    VALUES (bkB, 'update', 'refused', 'too_close') RETURNING id INTO ev2;
  SELECT id INTO ev3 FROM public.gnet_partner_events WHERE booking_id = bkC AND kind = 'cancel' AND outcome = 'refused';
  IF ev1 IS NULL OR ev3 IS NULL THEN RAISE EXCEPTION 'SMOKE_FAIL_116 reviewed_by_ids setup % %', ev1, ev3; END IF;
  j := public.gnet_partner_mark_reviewed(bkB, actor::uuid, ARRAY[ev1]);
  IF j ->> 'status' IS DISTINCT FROM 'reviewed' OR (j ->> 'count')::integer IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 reviewed_by_ids answer %', j;
  END IF;
  SELECT count(*) INTO n FROM public.gnet_partner_events
   WHERE booking_id = bkB AND id = ev1 AND reviewed_at IS NOT NULL AND reviewed_by = actor::uuid AND driver_seen_at IS NULL;
  SELECT count(*) INTO n2 FROM public.gnet_partner_events WHERE booking_id = bkB AND id = ev2 AND reviewed_at IS NULL;
  IF n <> 1 OR n2 <> 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_116 reviewed_by_ids listed=% unlisted_open=%', n, n2; END IF;
  SELECT count(*) INTO n FROM public.booking_edit_audit_log
   WHERE booking_id = bkB AND field = 'partner_reviewed' AND new_value = '1'
     AND operator_id = actor::uuid AND source IS NULL;
  IF n IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_116 reviewed_by_ids history rows=%', n; END IF;
  j := public.gnet_partner_mark_reviewed(bkB, actor::uuid, ARRAY[ev3]);
  SELECT count(*) INTO n FROM public.gnet_partner_events WHERE id IN (ev2, ev3) AND reviewed_at IS NULL;
  IF j ->> 'status' IS DISTINCT FROM 'nothing' OR n IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 reviewed_by_ids foreign id % open=%', j, n;
  END IF;
  j := public.gnet_partner_mark_reviewed(bkB, actor::uuid, ARRAY[]::uuid[]);
  s := public.gnet_partner_mark_reviewed(bkB, actor::uuid, NULL) ->> 'status';
  SELECT count(*) INTO n FROM public.gnet_partner_events WHERE id = ev2 AND reviewed_at IS NULL;
  IF j ->> 'status' IS DISTINCT FROM 'nothing' OR s IS DISTINCT FROM 'nothing' OR n IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 reviewed_by_ids empty array % null=% open=%', j, s, n;
  END IF;
  j := public.gnet_partner_mark_reviewed(bkB, actor::uuid, ARRAY[ev1]);
  SELECT count(*) INTO n FROM public.booking_edit_audit_log WHERE booking_id = bkB AND field = 'partner_reviewed';
  IF j ->> 'status' IS DISTINCT FROM 'nothing' OR n IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 reviewed_by_ids second press % history=%', j, n;
  END IF;
  r := r || 'reviewed_by_ids ';

  -- Step 21: refused_repeat_after_review: the office has seen the first refusal, so the next CANCEL of B is recorded again.
  j := public.gnet_apply_cancel(bkB);
  u := (j ->> 'event_id')::uuid;
  SELECT count(*) INTO n FROM public.gnet_partner_events
   WHERE booking_id = bkB AND kind = 'cancel' AND outcome = 'refused';
  SELECT count(*) INTO n2 FROM public.booking_edit_audit_log WHERE booking_id = bkB AND field = 'partner_cancel_refused';
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR u IS NULL OR u IS NOT DISTINCT FROM ev1
     OR n IS DISTINCT FROM 2 OR n2 IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 refused_repeat_after_review % events=% history=%', j, n, n2;
  END IF;
  r := r || 'refused_repeat_after_review ';

  -- Step 22: notified_default: SQL never stamps notified_at.
  SELECT count(*), count(notified_at) INTO n, n2 FROM public.gnet_partner_events
   WHERE booking_id IN (bkA, bkB, bkC, bkD, bkE, bkF, bkG, bkH);
  IF n = 0 OR n2 <> 0 THEN RAISE EXCEPTION 'SMOKE_FAIL_116 notified_default rows=% stamped=%', n, n2; END IF;
  UPDATE public.gnet_partner_events SET notified_at = now() WHERE id = ev1;
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT count(*) INTO n2 FROM public.gnet_partner_events WHERE id = ev1 AND notified_at IS NOT NULL;
  IF n <> 1 OR n2 <> 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_116 notified_default update rows=% stamped=%', n, n2; END IF;
  r := r || 'notified_default ';

  -- Step 23: reference_columns.
  BEGIN
    UPDATE public.gnet_bookings SET reference_calc_state = 'running' WHERE booking_id = bkF;
    RAISE EXCEPTION 'SMOKE_FAIL_116 reference_columns state outside the list was accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
  UPDATE public.gnet_bookings
     SET reference_calc_state = 'pending', reference_job_key = 'gnet.price:smoke-99-13'
   WHERE booking_id = bkF;
  GET DIAGNOSTICS n = ROW_COUNT;
  SELECT reference_calc_state, reference_job_key INTO s, s2 FROM public.gnet_bookings WHERE booking_id = bkF;
  IF n <> 1 OR s IS DISTINCT FROM 'pending' OR s2 IS DISTINCT FROM 'gnet.price:smoke-99-13' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 reference_columns rows=% state=% key=%', n, s, s2;
  END IF;
  r := r || 'reference_columns ';

  -- Step 24: source_check.
  BEGIN
    INSERT INTO public.booking_edit_audit_log (booking_id, field, source) VALUES (bkA, 'smoke', 'Bad-Source');
    RAISE EXCEPTION 'SMOKE_FAIL_116 source_check ill-formed source was accepted';
  EXCEPTION WHEN check_violation THEN
    r := r || 'source_check ';
  END;

  -- Step 25: calendar_trigger (CHG-03: the office calendar follows the status change, no calendar code in 116).
  SELECT pg_get_triggerdef(t.oid) INTO tg
    FROM pg_trigger t
   WHERE t.tgrelid = 'public.bookings'::regclass AND t.tgname = 'bookings_gcal_sync';
  IF tg IS NULL OR tg NOT LIKE '%status%' THEN RAISE EXCEPTION 'SMOKE_FAIL_116 calendar_trigger %', tg; END IF;
  r := r || 'calendar_trigger ';

  -- Step 26: rls.
  SELECT c.relrowsecurity INTO b FROM pg_class c WHERE c.oid = 'public.gnet_partner_events'::regclass;
  SELECT count(*) INTO n FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = 'gnet_partner_events';
  IF b IS NOT TRUE OR n <> 0
     OR has_table_privilege('anon', 'public.gnet_partner_events', 'SELECT')
     OR has_table_privilege('anon', 'public.gnet_partner_events', 'INSERT')
     OR has_table_privilege('authenticated', 'public.gnet_partner_events', 'SELECT')
     OR has_table_privilege('authenticated', 'public.gnet_partner_events', 'INSERT') THEN
    RAISE EXCEPTION 'SMOKE_FAIL_116 rls enabled=% policies=%', b, n;
  END IF;
  r := r || 'rls ';

  -- Step 27: grants.
  FOREACH s IN ARRAY ARRAY['public.gnet_apply_cancel(uuid)', 'public.gnet_partner_mark_reviewed(uuid, uuid, uuid[])'] LOOP
    IF has_function_privilege('anon', s, 'EXECUTE')
       OR has_function_privilege('authenticated', s, 'EXECUTE')
       OR NOT has_function_privilege('service_role', s, 'EXECUTE') THEN
      RAISE EXCEPTION 'SMOKE_FAIL_116 grants %', s;
    END IF;
  END LOOP;
  FOREACH s IN ARRAY ARRAY[
    'public.gnet_partner_refusal(text, text, text, text, timestamptz)',
    'public.gnet_current_assignment(uuid)',
    'public.gnet_vehicle_class_allows(text, text)'
  ] LOOP
    IF has_function_privilege('anon', s, 'EXECUTE')
       OR has_function_privilege('authenticated', s, 'EXECUTE')
       OR has_function_privilege('service_role', s, 'EXECUTE') THEN
      RAISE EXCEPTION 'SMOKE_FAIL_116 grants helper is callable %', s;
    END IF;
  END LOOP;
  r := r || 'grants ';

  -- Step 28: roll everything back.
  RAISE EXCEPTION 'SMOKE_OK_116 %', r;
END $$;
