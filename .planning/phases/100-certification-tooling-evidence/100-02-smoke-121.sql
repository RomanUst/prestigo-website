-- Rolled-back smoke of migration 121 (Phase 100, plan 100-02).
-- Run by the orchestrator through the Supabase MCP AFTER 116, 117 and 121 are applied (plan 100-26).
-- Leaves nothing behind: the block ends in RAISE EXCEPTION, which rolls back every row it wrote (partners, bookings,
-- gnet_bookings, drivers, driver_assignments, status log, outbox rows) and every queued pg_net call, calendar calls
-- included.
-- Any failed check raises SMOKE_FAIL_121 <token> instead of SMOKE_OK_121.
-- Success looks like an error whose message starts with: SMOKE_OK_121
-- No real personal data: Smoke / Test / +999000000000 / example.invalid only. Throwaway GNet bookings are made through
-- gnet_intake_new (transaction ids SMOKE-100-02-A..E, accounts SMOKE-100-02 and SMOKE-100-02-N).
-- It switches and restores throwaway senders only. The one real row it asks about is the service record, which the
-- switch and the restore refuse; the call locks the row until the block ends, so an intake without an account number
-- waits for that moment.
-- What it proves (one token per rule):
--   stamp_off_partner      a reservation of a sender that is not flagged is not test
--   switch_marks_existing  switching the sender on answers marked 1, marks the reservation and records who switched
--   hold_default           the evidence hold of the sender is on
--   stamp_at_intake        a reservation that arrives while the sender is on is test with no further call
--   switch_off_keeps       switching off marks nothing and un-marks nothing; the next reservation is not test
--   service_record_refused the service record cannot be a test sender and its row stays as it was
--   preview_counts         the preview counts the reservations, lists the one with a real driver and carries no name,
--                          phone or e-mail
--   calendar_queued        switching on queues one calendar call for a confirmed reservation it marks. Without the pg_net
--                          queue table or the two vault secrets the token is calendar_queued_skipped. Another session's
--                          call that enters or leaves the queue between the two counts disturbs it: run the smoke again
--   assign_guard_both_ways a real driver on a test trip and a test driver on a real trip are refused, on insert and on a
--                          change of driver; the matching pairs are stored
--   stats_excludes         stats_trips() leaves confirmed test reservations out and keeps a confirmed real one
--   search_filter          p_test NULL, 'only', 'hide' and another word; the nine-argument form is gone and the calls of
--                          the deployed code still resolve
--   search_sort_time       the re-created function kept the pickup-time order of migration 120 inside one day: earliest
--                          first for pickup_asc, latest first for pickup_desc, in the whole list and in a page of one
--   switch_repeat_truthful  switching on a sender that is on already answers marked 0 and test_total equal to the number
--                          of its test reservations
--   restore_refused_while_on  the restore answers still_test while the sender is on and writes nothing
--   restore_service_record  the restore refuses the service record and its row stays as it was
--   restore_test_driver_blocks  the preview counts what a restore would do; while a test driver has the current
--                          assignment of one reservation the whole restore is refused and no trace is written
--   restore_marks_real     after that driver is released every reservation of the sender is real again and counted in
--                          the statistics, the partner row names the restorer, and a second call restores 0
--   triggers_present      sanity only: without the two triggers stamp_at_intake and assign_guard_both_ways fail first
--   grants                 anon and authenticated execute none of the seven functions; service_role executes the five
--                          that the application calls
-- Not proven here: the race of a reservation arriving while its sender is switched needs two sessions. The row locks
-- are pinned by tests/migration-121.test.ts. Two more things are pinned by that text test only: the source filter of the
-- switch (a booking of another source that has a GNet row cannot be built cheaply here) and the calendar call the
-- restore queues (the queue count of calendar_queued is already fragile once per run). The same is true of the rule that
-- leaves out a reservation another test sender also holds.
DO $$
DECLARE
  r          text := '';
  bk         jsonb := jsonb_build_object(
    'trip_type', 'transfer', 'passengers', 2, 'luggage', 1,
    'pickup_date', '2099-01-01', 'pickup_time', '10:00',
    'origin_address', 'Smoke A', 'destination_address', 'Smoke B',
    'client_first_name', 'Smoke', 'client_last_name', 'Test',
    'client_email', 'smoke@example.invalid', 'client_phone', '+999000000000'
  );
  actor      uuid := '00000000-0000-0000-0000-000000000099';
  restorer   uuid := '00000000-0000-0000-0000-000000000098';
  pid        uuid;
  svc        uuid;
  bkA        uuid;
  bkB        uuid;
  bkC        uuid;
  bkD        uuid;
  bkE        uuid;
  drvReal    uuid;
  drvTest    uuid;
  asgTest    uuid;
  before_row jsonb;
  after_row  jsonb;
  j          jsonb;
  n          integer;
  n2         integer;
  n3         integer;
  total      bigint;
  s          text;
  tg         text;
  ok         boolean;
  queue_on   boolean;
BEGIN
  -- Step 1: stamp_off_partner. Reservation A of a new throwaway account. It picks up late, for search_sort_time.
  j := public.gnet_intake_new('SMOKE-100-02-A', 'SMOKE-RES-100-02-A', 'PRG-SMK102A',
         bk || jsonb_build_object('pickup_time', '18:00'), '{}'::jsonb,
         'SMOKE-100-02', 'Smoke Account', 'REQ-100-02', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkA := (j ->> 'booking_id')::uuid;
  pid := (j ->> 'partner_id')::uuid;
  IF j ->> 'status' IS DISTINCT FROM 'created' OR (j ->> 'partner_created')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 stamp_off_partner setup %', j;
  END IF;
  SELECT count(*) INTO n FROM public.gnet_partners p WHERE p.id = pid AND p.is_test = false;
  SELECT count(*) INTO n2 FROM public.bookings bo WHERE bo.id = bkA AND bo.is_test = false;
  IF n <> 1 OR n2 <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 stamp_off_partner partner_off=% booking_off=%', n, n2;
  END IF;
  r := r || 'stamp_off_partner ';

  -- Step 2: switch_marks_existing (test_changed_at is sanity only: one now()).
  j := public.gnet_partner_set_test(pid, true, actor);
  IF j ->> 'status' IS DISTINCT FROM 'on' OR (j ->> 'marked')::integer IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 switch_marks_existing answer %', j;
  END IF;
  SELECT count(*) INTO n FROM public.bookings bo WHERE bo.id = bkA AND bo.is_test = true;
  SELECT count(*) INTO n2 FROM public.gnet_partners p
   WHERE p.id = pid AND p.is_test = true AND p.test_changed_by = actor AND p.test_changed_at IS NOT NULL;
  IF n <> 1 OR n2 <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 switch_marks_existing booking=% partner=%', n, n2;
  END IF;
  r := r || 'switch_marks_existing ';

  -- Step 3: hold_default.
  SELECT p.evidence_hold INTO ok FROM public.gnet_partners p WHERE p.id = pid;
  IF ok IS NOT TRUE THEN RAISE EXCEPTION 'SMOKE_FAIL_121 hold_default %', ok; END IF;
  r := r || 'hold_default ';

  -- Step 4: stamp_at_intake. B arrives for the same account. It picks up early, for search_sort_time.
  j := public.gnet_intake_new('SMOKE-100-02-B', 'SMOKE-RES-100-02-B', 'PRG-SMK102B',
         bk || jsonb_build_object('pickup_time', '08:00'), '{}'::jsonb,
         'SMOKE-100-02', 'Smoke Account', 'REQ-100-02', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkB := (j ->> 'booking_id')::uuid;
  SELECT count(*) INTO n FROM public.bookings bo WHERE bo.id = bkB AND bo.is_test = true;
  IF j ->> 'status' IS DISTINCT FROM 'created' OR (j ->> 'partner_id')::uuid IS DISTINCT FROM pid OR n <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 stamp_at_intake % stamped=%', j, n;
  END IF;
  r := r || 'stamp_at_intake ';

  -- Step 5: switch_off_keeps.
  j := public.gnet_partner_set_test(pid, false, actor);
  IF j ->> 'status' IS DISTINCT FROM 'off' OR (j ->> 'marked')::integer IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 switch_off_keeps answer %', j;
  END IF;
  SELECT count(*) INTO n FROM public.bookings bo WHERE bo.id IN (bkA, bkB) AND bo.is_test = true;
  SELECT count(*) INTO n2 FROM public.gnet_partners p WHERE p.id = pid AND p.is_test = false;
  j := public.gnet_intake_new('SMOKE-100-02-C', 'SMOKE-RES-100-02-C', 'PRG-SMK102C', bk, '{}'::jsonb,
         'SMOKE-100-02', 'Smoke Account', 'REQ-100-02', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkC := (j ->> 'booking_id')::uuid;
  SELECT count(*) INTO n3 FROM public.bookings bo WHERE bo.id = bkC AND bo.is_test = false;
  IF n <> 2 OR n2 <> 1 OR n3 <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 switch_off_keeps still_test=% partner_off=% new_not_test=%', n, n2, n3;
  END IF;
  r := r || 'switch_off_keeps ';

  -- Step 6: service_record_refused.
  SELECT p.id, to_jsonb(p) INTO svc, before_row FROM public.gnet_partners p WHERE p.account_number IS NULL;
  j := public.gnet_partner_set_test(svc, true, actor);
  SELECT to_jsonb(p) INTO after_row FROM public.gnet_partners p WHERE p.id = svc;
  IF svc IS NULL OR j ->> 'status' IS DISTINCT FROM 'service_record' OR (j ->> 'marked')::integer IS DISTINCT FROM 0
     OR (after_row ->> 'is_test')::boolean IS DISTINCT FROM false OR after_row IS DISTINCT FROM before_row THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 service_record_refused % is_test=%', j, after_row ->> 'is_test';
  END IF;
  r := r || 'service_record_refused ';

  -- Two throwaway drivers. The real one takes C while C is not test, so the preview has a reservation to list.
  INSERT INTO public.drivers (name, email, phone)
    VALUES ('Smoke Driver Real', 'smoke-100-02-real@example.invalid', '+999000000001') RETURNING id INTO drvReal;
  INSERT INTO public.drivers (name, email, phone, is_test)
    VALUES ('Smoke Driver Test', 'smoke-100-02-test@example.invalid', '+999000000002', true) RETURNING id INTO drvTest;
  INSERT INTO public.driver_assignments (booking_id, driver_id) VALUES (bkC, drvReal);

  -- Step 7: preview_counts, with the sender on again (that ON marks C).
  j := public.gnet_partner_set_test(pid, true, actor);
  IF j ->> 'status' IS DISTINCT FROM 'on' OR (j ->> 'marked')::integer IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 preview_counts switch answer %', j;
  END IF;
  j := public.gnet_partner_test_preview(pid);
  IF j ->> 'status' IS DISTINCT FROM 'ok'
     OR (j ->> 'is_service_record')::boolean IS DISTINCT FROM false
     OR (j ->> 'is_test')::boolean IS DISTINCT FROM true
     OR (j ->> 'reservations_total')::integer IS DISTINCT FROM 3
     OR (j ->> 'reservations_to_mark')::integer IS DISTINCT FROM 0
     OR (j ->> 'with_real_driver_count')::integer IS DISTINCT FROM 1
     OR (j -> 'with_real_driver' -> 0 ->> 'reference') IS DISTINCT FROM 'PRG-SMK102C' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 preview_counts %', j;
  END IF;
  IF position('Smoke' IN j::text) > 0 OR position('999000000' IN j::text) > 0
     OR position('example.invalid' IN j::text) > 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 preview_counts personal data in the answer';
  END IF;
  r := r || 'preview_counts ';

  -- Step 8: calendar_queued. E arrives while the sender is off and is confirmed, then the sender is switched on.
  PERFORM public.gnet_partner_set_test(pid, false, actor);
  j := public.gnet_intake_new('SMOKE-100-02-E', 'SMOKE-RES-100-02-E', 'PRG-SMK102E', bk, '{}'::jsonb,
         'SMOKE-100-02', 'Smoke Account', 'REQ-100-02', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkE := (j ->> 'booking_id')::uuid;
  j := public.advance_booking_status(bkE, 'pending', 'confirmed', 'admin', actor::text, 'smoke_test', '{}'::jsonb);
  IF (j ->> 'applied')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 calendar_queued setup %', j ->> 'current_status';
  END IF;
  queue_on := to_regclass('net.http_request_queue') IS NOT NULL AND to_regclass('vault.decrypted_secrets') IS NOT NULL;
  IF queue_on THEN
    EXECUTE 'SELECT count(*) FROM vault.decrypted_secrets WHERE name IN (''gcal_sync_url'', ''gcal_sync_secret'') '
         || 'AND decrypted_secret IS NOT NULL' INTO n3;
    queue_on := n3 = 2;
  END IF;
  IF queue_on THEN
    EXECUTE 'SELECT count(*) FROM net.http_request_queue' INTO n;
  END IF;
  j := public.gnet_partner_set_test(pid, true, actor);
  SELECT count(*) INTO n3 FROM public.bookings bo WHERE bo.id = bkE AND bo.is_test = true;
  IF (j ->> 'marked')::integer IS DISTINCT FROM 1 OR n3 <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 calendar_queued switch % marked_rows=%', j, n3;
  END IF;
  IF queue_on THEN
    EXECUTE 'SELECT count(*) FROM net.http_request_queue' INTO n2;
    IF n2 IS DISTINCT FROM n + 1 THEN
      RAISE EXCEPTION 'SMOKE_FAIL_121 calendar_queued before=% after=%', n, n2;
    END IF;
    r := r || 'calendar_queued ';
  ELSE
    r := r || 'calendar_queued_skipped ';
  END IF;

  -- Step 9: assign_guard_both_ways. D belongs to another throwaway account that is not flagged.
  j := public.gnet_intake_new('SMOKE-100-02-D', 'SMOKE-RES-100-02-D', 'PRG-SMK102D', bk, '{}'::jsonb,
         'SMOKE-100-02-N', 'Smoke Account Two', 'REQ-100-02', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkD := (j ->> 'booking_id')::uuid;
  SELECT count(*) INTO n FROM public.bookings bo WHERE bo.id = bkD AND bo.is_test = false;
  IF n <> 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_121 assign_guard_both_ways setup %', j; END IF;
  BEGIN
    INSERT INTO public.driver_assignments (booking_id, driver_id) VALUES (bkA, drvReal);
    RAISE EXCEPTION 'SMOKE_FAIL_121 assign_guard_both_ways real driver accepted on a test trip';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM IS DISTINCT FROM 'test_driver_rule' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.driver_assignments (booking_id, driver_id) VALUES (bkD, drvTest);
    RAISE EXCEPTION 'SMOKE_FAIL_121 assign_guard_both_ways test driver accepted on a real trip';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM IS DISTINCT FROM 'test_driver_rule' THEN RAISE; END IF;
  END;
  INSERT INTO public.driver_assignments (booking_id, driver_id) VALUES (bkA, drvTest) RETURNING id INTO asgTest;
  INSERT INTO public.driver_assignments (booking_id, driver_id) VALUES (bkD, drvReal);
  BEGIN
    UPDATE public.driver_assignments SET driver_id = drvReal WHERE id = asgTest;
    RAISE EXCEPTION 'SMOKE_FAIL_121 assign_guard_both_ways change to a real driver accepted on a test trip';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM IS DISTINCT FROM 'test_driver_rule' THEN RAISE; END IF;
  END;
  SELECT count(*) INTO n FROM public.driver_assignments a WHERE a.booking_id = bkA AND a.driver_id = drvTest;
  SELECT count(*) INTO n2 FROM public.driver_assignments a WHERE a.booking_id = bkD AND a.driver_id = drvReal;
  SELECT count(*) INTO n3 FROM public.driver_assignments a WHERE a.booking_id IN (bkA, bkD);
  IF n <> 1 OR n2 <> 1 OR n3 <> 2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 assign_guard_both_ways test_pair=% real_pair=% rows=%', n, n2, n3;
  END IF;
  r := r || 'assign_guard_both_ways ';

  -- Step 10: stats_excludes. A and E are confirmed test reservations, D is a confirmed one that is not test.
  PERFORM public.advance_booking_status(bkA, 'pending', 'confirmed', 'admin', actor::text, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkD, 'pending', 'confirmed', 'admin', actor::text, 'smoke_test', '{}'::jsonb);
  SELECT count(*) INTO n FROM public.bookings bo WHERE bo.id IN (bkA, bkD, bkE) AND bo.status = 'confirmed';
  SELECT count(*) INTO n2 FROM public.stats_trips() t WHERE t.booking_id IN (bkA, bkE);
  SELECT count(*) INTO n3 FROM public.stats_trips() t WHERE t.booking_id = bkD;
  IF n <> 3 OR n2 <> 0 OR n3 <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 stats_excludes confirmed=% test_counted=% real_counted=%', n, n2, n3;
  END IF;
  r := r || 'stats_excludes ';

  -- Step 11: search_filter. A is test, D is not.
  IF to_regprocedure(
       'public.admin_search_bookings(text, text, text, text, text, text, integer, integer, boolean)') IS NOT NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 search_filter the nine-argument form is still there';
  END IF;
  FOREACH s IN ARRAY ARRAY[NULL, 'only', 'another'] LOOP
    SELECT q.total_count, q.rows INTO total, j
      FROM public.admin_search_bookings(p_query => 'PRG-SMK102A', p_test => s) q;
    IF total IS DISTINCT FROM 1 OR (j -> 0 ->> 'id') IS DISTINCT FROM bkA::text THEN
      RAISE EXCEPTION 'SMOKE_FAIL_121 search_filter test reservation p_test=% total=%', s, total;
    END IF;
  END LOOP;
  SELECT q.total_count, q.rows INTO total, j
    FROM public.admin_search_bookings(p_query => 'PRG-SMK102A', p_test => 'hide') q;
  IF total IS DISTINCT FROM 0 OR jsonb_array_length(j) <> 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 search_filter hide kept the test reservation total=%', total;
  END IF;
  SELECT q.total_count INTO total FROM public.admin_search_bookings(p_query => 'PRG-SMK102D', p_test => 'hide') q;
  IF total IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_121 search_filter real hide total=%', total; END IF;
  SELECT q.total_count INTO total FROM public.admin_search_bookings(p_query => 'PRG-SMK102D', p_test => 'only') q;
  IF total IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'SMOKE_FAIL_121 search_filter real only total=%', total; END IF;
  -- The nine old arguments by name (the list route), then the eight of the dispatch route.
  SELECT q.total_count INTO total
    FROM public.admin_search_bookings(
      p_query => 'PRG-SMK102A', p_start_date => NULL, p_end_date => NULL, p_trip_type => NULL, p_status => NULL,
      p_sort => 'created_desc', p_offset => 0, p_limit => 20, p_hide_cancelled => false) q;
  IF total IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_121 search_filter nine names total=%', total; END IF;
  SELECT q.total_count INTO total
    FROM public.admin_search_bookings(
      p_query => 'PRG-SMK102A', p_start_date => NULL, p_end_date => NULL, p_trip_type => NULL, p_status => NULL,
      p_sort => 'pickup_asc', p_offset => 0, p_limit => 20) q;
  IF total IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_121 search_filter eight names total=%', total; END IF;
  r := r || 'search_filter ';

  -- Step 12: search_sort_time. All five smoke reservations are on one date: B at 08:00, C, D and E at 10:00, A at
  -- 18:00, and one transaction gives them one created_at, so only the time key can put them in order. The whole list
  -- checks the order of the answer, the page of one checks the order in which the page is cut.
  SELECT q.total_count, q.rows INTO total, j
    FROM public.admin_search_bookings(p_query => 'PRG-SMK102', p_sort => 'pickup_asc') q;
  IF total IS DISTINCT FROM 5 OR (j -> 0 ->> 'pickup_time') IS DISTINCT FROM '08:00'
     OR (j -> 4 ->> 'pickup_time') IS DISTINCT FROM '18:00' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 search_sort_time asc total=% first=% last=%',
      total, j -> 0 ->> 'pickup_time', j -> 4 ->> 'pickup_time';
  END IF;
  SELECT q.total_count, q.rows INTO total, j
    FROM public.admin_search_bookings(p_query => 'PRG-SMK102', p_sort => 'pickup_desc') q;
  IF total IS DISTINCT FROM 5 OR (j -> 0 ->> 'pickup_time') IS DISTINCT FROM '18:00'
     OR (j -> 4 ->> 'pickup_time') IS DISTINCT FROM '08:00' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 search_sort_time desc total=% first=% last=%',
      total, j -> 0 ->> 'pickup_time', j -> 4 ->> 'pickup_time';
  END IF;
  SELECT q.rows INTO j
    FROM public.admin_search_bookings(p_query => 'PRG-SMK102', p_sort => 'pickup_asc', p_limit => 1) q;
  IF (j -> 0 ->> 'pickup_time') IS DISTINCT FROM '08:00' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 search_sort_time asc page of one=%', j -> 0 ->> 'pickup_time';
  END IF;
  SELECT q.rows INTO j
    FROM public.admin_search_bookings(p_query => 'PRG-SMK102', p_sort => 'pickup_desc', p_limit => 1) q;
  IF (j -> 0 ->> 'pickup_time') IS DISTINCT FROM '18:00' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 search_sort_time desc page of one=%', j -> 0 ->> 'pickup_time';
  END IF;
  r := r || 'search_sort_time ';

  -- The restore steps stand here because no step above may depend on a reservation they un-mark. Every restore call
  -- uses the second actor (restorer), so the trace of a restore can be told from the trace of a switch (actor).

  -- Step 13: switch_repeat_truthful. The sender is on (step 8) and nothing is left to mark. Its test reservations are
  -- A, B, C and E; D belongs to the other sender.
  SELECT count(*) INTO n FROM public.bookings bo
   WHERE bo.is_test = true
     AND bo.id IN (SELECT g.booking_id FROM public.gnet_bookings g WHERE g.partner_id = pid);
  j := public.gnet_partner_set_test(pid, true, actor);
  IF j ->> 'status' IS DISTINCT FROM 'on' OR (j ->> 'marked')::integer IS DISTINCT FROM 0
     OR n IS DISTINCT FROM 4 OR (j ->> 'test_total')::integer IS DISTINCT FROM n THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 switch_repeat_truthful % counted=%', j, n;
  END IF;
  r := r || 'switch_repeat_truthful ';

  -- Step 14: restore_refused_while_on. The sender is on, so nothing is given back and nothing is written.
  j := public.gnet_partner_restore_real(pid, restorer);
  SELECT count(*) INTO n FROM public.bookings bo WHERE bo.id = bkA AND bo.is_test = true;
  SELECT count(*) INTO n2 FROM public.gnet_partners p
   WHERE p.id = pid AND p.is_test = true AND p.test_changed_by = actor;
  IF j ->> 'status' IS DISTINCT FROM 'still_test' OR (j ->> 'restored')::integer IS DISTINCT FROM 0
     OR n <> 1 OR n2 <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 restore_refused_while_on % still_test=% partner=%', j, n, n2;
  END IF;
  r := r || 'restore_refused_while_on ';

  -- Step 15: restore_service_record. The row is locked since step 6 and must stay as it is.
  SELECT to_jsonb(p) INTO before_row FROM public.gnet_partners p WHERE p.id = svc;
  j := public.gnet_partner_restore_real(svc, restorer);
  SELECT to_jsonb(p) INTO after_row FROM public.gnet_partners p WHERE p.id = svc;
  IF j ->> 'status' IS DISTINCT FROM 'service_record' OR (j ->> 'restored')::integer IS DISTINCT FROM 0
     OR after_row IS DISTINCT FROM before_row THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 restore_service_record %', j;
  END IF;
  r := r || 'restore_service_record ';

  -- Step 16: restore_test_driver_blocks. The sender goes off (first actor, as every switch here). A still has the
  -- current assignment to the test driver (step 9, asgTest), so the whole restore is refused and nothing is written.
  -- The preview announces it: four reservations to restore, one of them with a test driver.
  j := public.gnet_partner_set_test(pid, false, actor);
  IF j ->> 'status' IS DISTINCT FROM 'off' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 restore_test_driver_blocks switch answer %', j;
  END IF;
  j := public.gnet_partner_test_preview(pid);
  IF (j ->> 'reservations_to_restore')::integer IS DISTINCT FROM 4
     OR (j ->> 'with_test_driver_count')::integer IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 restore_test_driver_blocks preview %', j;
  END IF;
  j := public.gnet_partner_restore_real(pid, restorer);
  SELECT count(*) INTO n FROM public.bookings bo WHERE bo.id IN (bkA, bkB, bkC, bkE) AND bo.is_test = true;
  SELECT count(*) INTO n2 FROM public.gnet_partners p WHERE p.id = pid AND p.test_changed_by = actor;
  IF j ->> 'status' IS DISTINCT FROM 'test_driver_assigned' OR (j ->> 'restored')::integer IS DISTINCT FROM 0
     OR COALESCE((j ->> 'with_test_driver')::integer, 0) < 1 OR n <> 4 OR n2 <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 restore_test_driver_blocks % still_test=% trace_actor=%', j, n, n2;
  END IF;
  r := r || 'restore_test_driver_blocks ';

  -- Step 17: restore_marks_real. The test driver is released the way the application releases a driver, then the same
  -- call succeeds. C keeps its real driver (A-06), which does not block. The partner row must change from actor to
  -- restorer, so a restore that writes no trace fails here.
  UPDATE public.driver_assignments SET status = 'declined', released_at = now() WHERE id = asgTest;
  SELECT count(*) INTO n FROM public.bookings bo
   WHERE bo.is_test = true
     AND bo.id IN (SELECT g.booking_id FROM public.gnet_bookings g WHERE g.partner_id = pid);
  SELECT count(*) INTO n2 FROM public.gnet_partners p WHERE p.id = pid AND p.test_changed_by = restorer;
  IF n IS DISTINCT FROM 4 OR n2 <> 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 restore_marks_real setup test=% trace_restorer=%', n, n2;
  END IF;
  j := public.gnet_partner_restore_real(pid, restorer);
  IF j ->> 'status' IS DISTINCT FROM 'restored' OR (j ->> 'restored')::integer IS DISTINCT FROM n THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 restore_marks_real % counted=%', j, n;
  END IF;
  SELECT count(*) INTO n FROM public.bookings bo WHERE bo.id IN (bkA, bkB, bkC, bkE) AND bo.is_test = false;
  SELECT count(*) INTO n2 FROM public.gnet_partners p
   WHERE p.id = pid AND p.is_test = false AND p.test_changed_by = restorer;
  SELECT count(*) INTO n3 FROM public.stats_trips() t WHERE t.booking_id IN (bkA, bkE);
  IF n <> 4 OR n2 <> 1 OR n3 <> 2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 restore_marks_real real=% trace_restorer=% counted_again=%', n, n2, n3;
  END IF;
  j := public.gnet_partner_test_preview(pid);
  IF (j ->> 'reservations_to_restore')::integer IS DISTINCT FROM 0
     OR (j ->> 'with_test_driver_count')::integer IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 restore_marks_real preview after %', j;
  END IF;
  j := public.gnet_partner_restore_real(pid, restorer);
  IF j ->> 'status' IS DISTINCT FROM 'restored' OR (j ->> 'restored')::integer IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 restore_marks_real second call %', j;
  END IF;
  r := r || 'restore_marks_real ';

  -- Step 18: triggers_present (sanity only, see the header).
  SELECT pg_get_triggerdef(t.oid) INTO tg
    FROM pg_trigger t
   WHERE t.tgrelid = 'public.gnet_bookings'::regclass AND t.tgname = 'gnet_bookings_stamp_test';
  IF tg IS NULL OR tg NOT LIKE '%AFTER INSERT ON public.gnet_bookings%'
     OR tg NOT LIKE '%gnet_stamp_test_booking()%' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 triggers_present stamp %', tg;
  END IF;
  SELECT pg_get_triggerdef(t.oid) INTO tg
    FROM pg_trigger t
   WHERE t.tgrelid = 'public.driver_assignments'::regclass AND t.tgname = 'driver_assignments_test_rule';
  IF tg IS NULL OR tg NOT LIKE '%BEFORE INSERT OR UPDATE OF %' OR tg NOT LIKE '%driver_id%'
     OR tg NOT LIKE '%booking_id%' OR tg NOT LIKE '%ON public.driver_assignments%'
     OR tg NOT LIKE '%driver_assignments_test_rule()%' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_121 triggers_present assignment %', tg;
  END IF;
  r := r || 'triggers_present ';

  -- Step 19: grants.
  FOREACH s IN ARRAY ARRAY[
    'public.gnet_stamp_test_booking()',
    'public.gnet_partner_test_preview(uuid)',
    'public.gnet_partner_set_test(uuid, boolean, uuid)',
    'public.gnet_partner_restore_real(uuid, uuid)',
    'public.driver_assignments_test_rule()',
    'public.stats_trips()',
    'public.admin_search_bookings(text, text, text, text, text, text, integer, integer, boolean, text)'
  ] LOOP
    IF has_function_privilege('anon', s, 'EXECUTE') OR has_function_privilege('authenticated', s, 'EXECUTE') THEN
      RAISE EXCEPTION 'SMOKE_FAIL_121 grants public role can execute %', s;
    END IF;
  END LOOP;
  FOREACH s IN ARRAY ARRAY[
    'public.gnet_partner_test_preview(uuid)',
    'public.gnet_partner_set_test(uuid, boolean, uuid)',
    'public.gnet_partner_restore_real(uuid, uuid)',
    'public.stats_trips()',
    'public.admin_search_bookings(text, text, text, text, text, text, integer, integer, boolean, text)'
  ] LOOP
    IF NOT has_function_privilege('service_role', s, 'EXECUTE') THEN
      RAISE EXCEPTION 'SMOKE_FAIL_121 grants service_role cannot execute %', s;
    END IF;
  END LOOP;
  r := r || 'grants ';

  -- Step 20: roll everything back.
  RAISE EXCEPTION 'SMOKE_OK_121 %', r;
END $$;
