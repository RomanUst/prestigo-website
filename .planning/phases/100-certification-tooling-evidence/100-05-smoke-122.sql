-- Rolled-back smoke of migration 122 (Phase 100, plan 100-05).
-- Run by the orchestrator through the Supabase MCP AFTER 116, 117, 121 and 122 are applied (plan 100-26).
-- Leaves nothing behind: the block ends in RAISE EXCEPTION, which rolls back every row it wrote (partners, bookings,
-- gnet_bookings, drivers, the rows that depend on them, the erasure request, the run record), the helper tables and
-- every queued pg_net call, calendar calls included.
-- Any failed check raises SMOKE_FAIL_122 <token> instead of SMOKE_OK_122.
-- Success looks like an error whose message starts with: SMOKE_OK_122
-- No real personal data: Smoke / Test / +999000000000 / example.invalid only. Throwaway GNet bookings are made through
-- gnet_intake_new (transaction ids SMOKE-100-05-A..D, accounts SMOKE-100-05-T, -H and -R). It names no real reference
-- and it never calls the delete on a row it did not create: it stops first.
-- The erasure step holds the identity lock until the block ends, so identity resolution waits for that moment. The last
-- data step holds a short lock on driver_assignments, not on bookings: it creates a helper table with a foreign key to
-- the assignments, which waits for every open writing transaction there and makes new writers of that table queue behind
-- it. Only those wait (an office assignment, a driver step, a release of a driver); the intake of a new reservation,
-- site bookings and payment webhooks do not. Run the smoke when no robot run is in progress. If that lock is not free
-- within 3 seconds the block ends with a plain lock_not_available error, neither SMOKE_OK nor SMOKE_FAIL: nothing was
-- changed, run it again.
-- What it proves (one token per rule):
--   log_size_check             a body above 131072 bytes is refused by the exchange log, a small one is accepted
--   erasure_scrubs_log         the erasure function blanks the log rows of an erased booking, by booking id and by
--                              transaction id, and leaves the rows of another booking alone
--   purge_only_smoke_rows      the listing holds nothing but the smoke's own rows (checked before any delete call)
--   purge_hold_keeps           a reservation of a sender on evidence hold is listed as kept, never as removable
--   purge_real_untouched_list  a real reservation appears in no list
--   purge_list_no_pii          the listing carries no name, phone, e-mail or booking id
--   purge_wrong_count          a count that differs from the listing removes nothing
--   purge_wrong_fingerprint    a fingerprint that differs from the listing removes nothing
--   purge_money_stops          one payment trace on one booking stops the whole run
--   purge_unknown_column       an unlisted table with a booking id column stops the whole run
--   purge_two_senders          a booking with a second GNet row of a held sender is kept as evidence; with a row of a
--                              sender that is not a test sender it is in no list and counted in sender_off_count;
--                              without that row it is removable again
--   purge_reference_stops      a booking linked to another booking stops the whole run, listing and delete
--   purge_only_smoke_rows_again  the same check again, directly before the one call that is meant to delete
--   purge_real_ids_kept        every booking that was not a test booking before the delete is still there after it
--   purge_deletes_all          the delete removes T1 and T2 from every table of its list, log rows and outbox included
--   purge_others_kept          H1, R1 with every dependant row, the three senders and the contact identity stay
--   purge_run_record           one run row with count, references, fingerprint and actor, without personal data
--   purge_again_nothing        the same call again removes nothing and writes no second run row
--   purge_unknown_dependent    an unlisted foreign key to driver_assignments stops the whole run (the same catalogue
--                              check as for bookings and gnet_bookings)
--   triggers_absent            no trigger fires on DELETE on bookings, gnet_bookings or driver_assignments
--   rls                        the run record table denies anon and authenticated everything
--   grants                     anon and authenticated execute none of the four functions; service_role executes the
--                              listing, the delete and the erasure, not the internal scan
-- Not run here: too_many (more than 500 removable bookings) is proven by the text test only.
-- The one booking whose hold is released belongs to the smoke's own throwaway sender T. Nothing else in Phase 100 turns
-- an evidence hold off.
DO $$
DECLARE
  r        text := '';
  bk       jsonb := jsonb_build_object(
    'trip_type', 'transfer', 'passengers', 2, 'luggage', 1,
    'pickup_date', '2099-01-01', 'pickup_time', '10:00',
    'origin_address', 'Smoke A', 'destination_address', 'Smoke B',
    'client_first_name', 'Smoke', 'client_last_name', 'Test',
    'client_email', 'smoke@example.invalid', 'client_phone', '+999000000000'
  );
  actor    uuid := '00000000-0000-0000-0000-000000000099';
  purger   text := 'SMOKE-100-05 owner';
  -- T1 and T2: released test sender. H1: test sender on hold. R1: real.
  ref_t1   text := 'PRG-SMK105A';
  ref_t2   text := 'PRG-SMK105B';
  ref_h1   text := 'PRG-SMK105C';
  ref_r1   text := 'PRG-SMK105D';
  pid_t    uuid;
  pid_h    uuid;
  pid_r    uuid;
  bk_t1    uuid;
  bk_t2    uuid;
  bk_h1    uuid;
  bk_r1    uuid;
  drv_real uuid;
  drv_test uuid;
  ident    uuid;
  asg      uuid;
  push     uuid;
  row_b    uuid;
  era      uuid;
  xl_t1    uuid;
  xl_t1tx  uuid;
  xl_r1    uuid;
  xl_r1tx  uuid;
  b        uuid;
  by_id    text[];
  r1_rows  jsonb := '{}'::jsonb;
  real_ids uuid[];
  runs     integer;
  run      jsonb;
  listing  jsonb;
  j        jsonb;
  n        integer;
  n2       integer;
  n3       integer;
  s        text;
BEGIN
  -- Setup: four reservations through the real intake, three new throwaway senders.
  j := public.gnet_intake_new('SMOKE-100-05-A', 'SMOKE-RES-100-05-A', ref_t1, bk, '{}'::jsonb,
         'SMOKE-100-05-T', 'Smoke Account T', 'REQ-100-05', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  IF j ->> 'status' IS DISTINCT FROM 'created' OR (j ->> 'partner_created')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 setup T1 %', j;
  END IF;
  bk_t1 := (j ->> 'booking_id')::uuid;
  pid_t := (j ->> 'partner_id')::uuid;
  PERFORM public.gnet_partner_set_test(pid_t, true, actor);
  j := public.gnet_intake_new('SMOKE-100-05-B', 'SMOKE-RES-100-05-B', ref_t2, bk, '{}'::jsonb,
         'SMOKE-100-05-T', 'Smoke Account T', 'REQ-100-05', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bk_t2 := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-100-05-C', 'SMOKE-RES-100-05-C', ref_h1, bk, '{}'::jsonb,
         'SMOKE-100-05-H', 'Smoke Account H', 'REQ-100-05', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  IF j ->> 'status' IS DISTINCT FROM 'created' OR (j ->> 'partner_created')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 setup H1 %', j;
  END IF;
  bk_h1 := (j ->> 'booking_id')::uuid;
  pid_h := (j ->> 'partner_id')::uuid;
  PERFORM public.gnet_partner_set_test(pid_h, true, actor);
  j := public.gnet_intake_new('SMOKE-100-05-D', 'SMOKE-RES-100-05-D', ref_r1, bk, '{}'::jsonb,
         'SMOKE-100-05-R', 'Smoke Account R', 'REQ-100-05', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  IF j ->> 'status' IS DISTINCT FROM 'created' OR (j ->> 'partner_created')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 setup R1 %', j;
  END IF;
  bk_r1 := (j ->> 'booking_id')::uuid;
  pid_r := (j ->> 'partner_id')::uuid;

  -- The only write of a released hold in Phase 100: the smoke's own throwaway sender, rolled back with everything else.
  UPDATE public.gnet_partners p
     SET evidence_hold = false
   WHERE p.id = pid_t AND p.account_number = 'SMOKE-100-05-T';

  SELECT count(*) INTO n FROM public.bookings bo WHERE bo.id IN (bk_t1, bk_t2, bk_h1) AND bo.is_test = true;
  SELECT count(*) INTO n2 FROM public.bookings bo WHERE bo.id = bk_r1 AND bo.is_test = false;
  SELECT count(*) INTO n3 FROM public.gnet_partners p
   WHERE (p.id = pid_t AND p.is_test = true AND p.evidence_hold = false)
      OR (p.id = pid_h AND p.is_test = true AND p.evidence_hold = true)
      OR (p.id = pid_r AND p.is_test = false);
  IF n <> 3 OR n2 <> 1 OR n3 <> 3 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 setup test_bookings=% real=% senders=%', n, n2, n3;
  END IF;

  -- Exchange rows of T1 and R1: one linked by booking id only, one by transaction id only.
  INSERT INTO public.gnet_exchange_log
      (booking_id, direction, kind, http_status, success, message, request_body, response_body)
    VALUES (bk_t1, 'in', 'new', 200, true, 'Smoke message', '{"smoke":"request"}', '{"smoke":"response"}')
    RETURNING id INTO xl_t1;
  INSERT INTO public.gnet_exchange_log
      (transaction_id, direction, kind, http_status, success, message, request_body, response_body)
    VALUES ('SMOKE-100-05-A', 'in', 'new', 200, true, 'Smoke message', '{"smoke":"request"}', '{"smoke":"response"}')
    RETURNING id INTO xl_t1tx;
  INSERT INTO public.gnet_exchange_log
      (booking_id, direction, kind, http_status, success, message, request_body, response_body)
    VALUES (bk_r1, 'in', 'new', 200, true, 'Smoke message', '{"smoke":"request"}', '{"smoke":"response"}')
    RETURNING id INTO xl_r1;
  INSERT INTO public.gnet_exchange_log
      (transaction_id, direction, kind, http_status, success, message, request_body, response_body)
    VALUES ('SMOKE-100-05-D', 'in', 'new', 200, true, 'Smoke message', '{"smoke":"request"}', '{"smoke":"response"}')
    RETURNING id INTO xl_r1tx;

  -- Step 1: log_size_check. The jsonb text of each large body is above the cap by the length of its key and quotes.
  BEGIN
    INSERT INTO public.gnet_exchange_log (transaction_id, direction, kind, request_body)
      VALUES ('SMOKE-100-05-SIZE', 'in', 'new', jsonb_build_object('x', repeat('a', 131072)));
    RAISE EXCEPTION 'SMOKE_FAIL_122 log_size_check large request body accepted';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE '%gnet_exchange_log_request_body_size_check%' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.gnet_exchange_log (transaction_id, direction, kind, response_body)
      VALUES ('SMOKE-100-05-SIZE', 'in', 'new', jsonb_build_object('x', repeat('a', 131072)));
    RAISE EXCEPTION 'SMOKE_FAIL_122 log_size_check large response body accepted';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE '%gnet_exchange_log_response_body_size_check%' THEN RAISE; END IF;
  END;
  INSERT INTO public.gnet_exchange_log (transaction_id, direction, kind, request_body, response_body)
    VALUES ('SMOKE-100-05-SIZE', 'in', 'new', '{"x":"a"}', '{"x":"a"}');
  SELECT count(*) INTO n FROM public.gnet_exchange_log x WHERE x.transaction_id = 'SMOKE-100-05-SIZE';
  IF n <> 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_122 log_size_check small rows=%', n; END IF;
  r := r || 'log_size_check ';

  -- Step 2: erasure_scrubs_log. The erasure function itself runs, on a throwaway request that names T1 and no e-mail,
  -- phone or identity, so it reaches no other row. plpgsql binds a name only when its statement runs: this is the run.
  INSERT INTO public.erasure_requests (requested_by, email_hmac, booking_ids, status, expires_at, steps)
    VALUES (actor, repeat('0', 64), ARRAY[bk_t1], 'confirmed', now() + interval '1 hour',
            jsonb_build_object('chatwoot', '{}'::jsonb, 'espocrm', '{}'::jsonb,
                               'verify', jsonb_build_object('verified', true), 'stripe', '{}'::jsonb))
    RETURNING id INTO era;
  j := public.erasure_anonymise_person(era);
  IF (j ->> 'bookings_anonymised')::integer IS DISTINCT FROM 1
     OR (j ->> 'exchange_log_scrubbed')::integer IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 erasure_scrubs_log answer %', j;
  END IF;
  SELECT count(*) INTO n FROM public.gnet_exchange_log x
   WHERE x.id IN (xl_t1, xl_t1tx) AND x.request_body IS NULL AND x.response_body IS NULL AND x.message IS NULL;
  SELECT count(*) INTO n2 FROM public.gnet_exchange_log x
   WHERE x.id IN (xl_r1, xl_r1tx)
     AND x.request_body IS NOT NULL AND x.response_body IS NOT NULL AND x.message IS NOT NULL;
  IF n <> 2 OR n2 <> 2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 erasure_scrubs_log blank=% other_kept=%', n, n2;
  END IF;
  SELECT pg_get_functiondef('public.erasure_anonymise_person(uuid)'::regprocedure) INTO s;
  IF s NOT LIKE '%UPDATE public.gnet_exchange_log x%'
     OR s NOT LIKE '%SET request_body = NULL, response_body = NULL, message = NULL%'
     OR s NOT LIKE '%exchange_log_scrubbed%' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 erasure_scrubs_log definition text';
  END IF;
  -- An unfinished request would block the purge (referenced_elsewhere); a completed one does not.
  UPDATE public.erasure_requests e SET status = 'completed', completed_at = now() WHERE e.id = era;
  r := r || 'erasure_scrubs_log ';

  -- Setup, after the erasure (which removes some of these): a row for T1 and for R1 in every table the delete names.
  -- R1 is real, so its assignment needs a driver that is not a test driver.
  INSERT INTO public.drivers (name, email, phone)
    VALUES ('Smoke Driver Real', 'smoke-100-05-real@example.invalid', '+999000000001') RETURNING id INTO drv_real;
  INSERT INTO public.drivers (name, email, phone, is_test)
    VALUES ('Smoke Driver Test', 'smoke-100-05-test@example.invalid', '+999000000002', true) RETURNING id INTO drv_test;
  INSERT INTO public.contact_identities DEFAULT VALUES RETURNING id INTO ident;
  FOREACH b IN ARRAY ARRAY[bk_t1, bk_r1] LOOP
    INSERT INTO public.booking_passengers (booking_id, position, first_name, last_name)
      VALUES (b, 1, 'Smoke', 'Test');
    INSERT INTO public.booking_location_parts (booking_id, role, city) VALUES (b, 'pickup', 'Smoke City');
    INSERT INTO public.booking_notes (booking_id, scope, body) VALUES (b, 'trip', 'Smoke note');
    INSERT INTO public.booking_stops (booking_id, position, free_minutes) VALUES (b, 1, 0);
    INSERT INTO public.booking_status_log (booking_id, actor_type, source) VALUES (b, 'system', 'smoke_test');
    INSERT INTO public.booking_edit_audit_log (booking_id, field, old_value, new_value)
      VALUES (b, 'passengers', '1', '2');
    INSERT INTO public.driver_assignments (booking_id, driver_id)
      VALUES (b, CASE WHEN b = bk_t1 THEN drv_test ELSE drv_real END) RETURNING id INTO asg;
    INSERT INTO public.booking_stop_marks (booking_id, stop_position, assignment_id, arrived_at)
      VALUES (b, 1, asg, now());
    INSERT INTO public.gnet_partner_events (booking_id, kind, outcome, assignment_id)
      VALUES (b, 'update', 'applied', asg);
    INSERT INTO public.gnet_status_pushes (booking_id, code) VALUES (b, 'CONFIRMED') RETURNING id INTO push;
    INSERT INTO public.gnet_close_versions (booking_id, version, base_eur, total_eur, ledger_row_id)
      VALUES (b, 1, 1, 1, push);
    INSERT INTO public.booking_identity (booking_id, identity_id) VALUES (b, ident);
    INSERT INTO public.booking_manage_tokens (booking_id, token)
      VALUES (b, left(md5(b::text) || md5(b::text || 'token'), 43));
    IF to_regclass('public.booking_change_requests') IS NOT NULL THEN
      EXECUTE 'INSERT INTO public.booking_change_requests (booking_id, dedup_key) VALUES ($1, $2)'
        USING b, 'smoke-100-05:' || b::text;
    END IF;
    INSERT INTO public.integration_outbox (event_type, aggregate_type, aggregate_id, idempotency_key, status)
      VALUES ('smoke.purge', 'booking', b, 'smoke-100-05:' || b::text, 'skipped');
    INSERT INTO public.email_log (booking_id, email_type, recipient)
      VALUES (b, 'confirmed', 'smoke@example.invalid');
  END LOOP;

  -- The tables of the delete that hold a booking_id column; integration_outbox and bookings are counted by their own key.
  by_id := ARRAY[
    'gnet_exchange_log', 'email_log', 'gnet_partner_events', 'booking_stop_marks', 'driver_assignments',
    'gnet_close_versions', 'gnet_status_pushes', 'booking_passengers', 'booking_location_parts', 'booking_notes',
    'booking_stops', 'booking_status_log', 'booking_edit_audit_log', 'booking_identity', 'booking_manage_tokens',
    'gnet_bookings'
  ];
  IF to_regclass('public.booking_change_requests') IS NOT NULL THEN
    by_id := by_id || 'booking_change_requests'::text;
  END IF;
  -- Without a row in each table, "nothing is left" and "nothing of R1 is gone" would prove nothing.
  FOREACH s IN ARRAY by_id LOOP
    EXECUTE format('SELECT count(*) FROM public.%I x WHERE x.booking_id = $1', s) INTO n USING bk_t1;
    EXECUTE format('SELECT count(*) FROM public.%I x WHERE x.booking_id = $1', s) INTO n2 USING bk_r1;
    IF n < 1 OR n2 < 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_122 setup % t1=% r1=%', s, n, n2; END IF;
    r1_rows := r1_rows || jsonb_build_object(s, n2);
  END LOOP;
  SELECT count(*) INTO n FROM public.integration_outbox o WHERE o.aggregate_type = 'booking' AND o.aggregate_id = bk_t1;
  SELECT count(*) INTO n2 FROM public.integration_outbox o WHERE o.aggregate_type = 'booking' AND o.aggregate_id = bk_r1;
  IF n < 1 OR n2 < 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_122 setup integration_outbox t1=% r1=%', n, n2; END IF;
  r1_rows := r1_rows || jsonb_build_object('integration_outbox', n2);

  -- Step 3: purge_only_smoke_rows. Before ANY call of the delete: also on a database where a hold was released later,
  -- the delete must never run on a row the smoke did not create. The message carries counts, never a reference.
  listing := public.gnet_test_purge_list();
  SELECT count(*) INTO n FROM jsonb_array_elements(listing -> 'removable') AS e(entry)
   WHERE ((e.entry ->> 'reference') IN (ref_t1, ref_t2)) IS NOT TRUE;
  SELECT count(*) INTO n2 FROM jsonb_array_elements(listing -> 'blocked') AS e(entry)
   WHERE ((e.entry ->> 'reference') IN (ref_t1, ref_t2, ref_h1, ref_r1)) IS NOT TRUE;
  IF n <> 0 OR n2 <> 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_only_smoke_rows other removable=% other blocked=%', n, n2;
  END IF;
  IF listing ->> 'status' IS DISTINCT FROM 'ok' OR (listing ->> 'count')::integer IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_only_smoke_rows status=% reason=% detail=% count=%',
      listing ->> 'status', listing ->> 'reason', listing ->> 'detail', listing ->> 'count';
  END IF;
  r := r || 'purge_only_smoke_rows ';

  -- Step 4: purge_hold_keeps.
  SELECT count(*) INTO n FROM jsonb_array_elements(listing -> 'kept_as_evidence') AS e(entry)
   WHERE e.entry ->> 'reference' = ref_h1;
  SELECT count(*) INTO n2 FROM jsonb_array_elements(listing -> 'removable') AS e(entry)
   WHERE e.entry ->> 'reference' = ref_h1;
  IF n <> 1 OR n2 <> 0 THEN RAISE EXCEPTION 'SMOKE_FAIL_122 purge_hold_keeps kept=% removable=%', n, n2; END IF;
  r := r || 'purge_hold_keeps ';

  -- Step 5: purge_real_untouched_list.
  IF position(ref_r1 IN listing::text) > 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_real_untouched_list a real reservation is listed';
  END IF;
  r := r || 'purge_real_untouched_list ';

  -- Step 6: purge_list_no_pii. The account numbers are upper case SMOKE, the names are Smoke.
  IF position('Smoke' IN listing::text) > 0 OR position('999000000' IN listing::text) > 0
     OR position('example.invalid' IN listing::text) > 0 OR position('"id":' IN listing::text) > 0
     OR listing ? 'ids' OR listing ? 'partner_ids' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_list_no_pii personal data or ids in the listing';
  END IF;
  r := r || 'purge_list_no_pii ';

  -- Step 7: purge_wrong_count.
  j := public.gnet_test_purge_delete((listing ->> 'count')::integer + 1, listing ->> 'fingerprint', purger);
  SELECT count(*) INTO n FROM public.bookings bo WHERE bo.id = bk_t1;
  IF j ->> 'status' IS DISTINCT FROM 'mismatch' OR n <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_wrong_count % t1=%', j, n;
  END IF;
  r := r || 'purge_wrong_count ';

  -- Step 8: purge_wrong_fingerprint.
  j := public.gnet_test_purge_delete((listing ->> 'count')::integer, md5('smoke-100-05'), purger);
  SELECT count(*) INTO n FROM public.bookings bo WHERE bo.id = bk_t1;
  IF j ->> 'status' IS DISTINCT FROM 'mismatch' OR n <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_wrong_fingerprint % t1=%', j, n;
  END IF;
  r := r || 'purge_wrong_fingerprint ';

  -- Step 9: purge_money_stops. A captured amount on T2; the delete gets the blocked listing's own numbers.
  UPDATE public.bookings bo SET captured_amount_minor = 1 WHERE bo.id = bk_t2;
  j := public.gnet_test_purge_list();
  IF j ->> 'status' IS DISTINCT FROM 'blocked' OR j ->> 'reason' IS DISTINCT FROM 'money_trace' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_money_stops listing status=% reason=%', j ->> 'status', j ->> 'reason';
  END IF;
  j := public.gnet_test_purge_delete((j ->> 'count')::integer, j ->> 'fingerprint', purger);
  SELECT count(*) INTO n FROM public.bookings bo WHERE bo.id IN (bk_t1, bk_t2);
  IF j ->> 'status' IS DISTINCT FROM 'blocked' OR j ->> 'reason' IS DISTINCT FROM 'money_trace' OR n <> 2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_money_stops % left=%', j, n;
  END IF;
  UPDATE public.bookings bo SET captured_amount_minor = 0 WHERE bo.id = bk_t2;
  r := r || 'purge_money_stops ';

  -- Step 10: purge_unknown_column. A public table: a temporary one is outside what the scan reads.
  CREATE TABLE public.smoke_100_05_col (booking_id uuid);
  j := public.gnet_test_purge_list();
  IF j ->> 'status' IS DISTINCT FROM 'blocked' OR j ->> 'reason' IS DISTINCT FROM 'unknown_booking_column'
     OR j ->> 'detail' IS DISTINCT FROM 'smoke_100_05_col.booking_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_unknown_column listing status=% reason=% detail=%',
      j ->> 'status', j ->> 'reason', j ->> 'detail';
  END IF;
  j := public.gnet_test_purge_delete((listing ->> 'count')::integer, listing ->> 'fingerprint', purger);
  SELECT count(*) INTO n FROM public.bookings bo WHERE bo.id IN (bk_t1, bk_t2);
  IF j ->> 'status' IS DISTINCT FROM 'blocked' OR n <> 2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_unknown_column % left=%', j, n;
  END IF;
  DROP TABLE public.smoke_100_05_col;
  r := r || 'purge_unknown_column ';

  -- Step 11: purge_two_senders. The rule that keeps a booking with a row of a held or of a real sender out of a purge:
  -- a reversed order or a wrong comparison in the scan fails here. T2 gets a second GNet row, first under H.
  INSERT INTO public.gnet_bookings (booking_id, gnet_res_no, transaction_id, partner_id)
    VALUES (bk_t2, 'SMOKE-RES-100-05-B2', 'SMOKE-100-05-B2', pid_h)
    RETURNING id INTO row_b;
  j := public.gnet_test_purge_list();
  SELECT count(*) INTO n FROM jsonb_array_elements(j -> 'kept_as_evidence') AS e(entry)
   WHERE e.entry ->> 'reference' = ref_t2;
  SELECT count(*) INTO n2 FROM jsonb_array_elements(j -> 'removable') AS e(entry)
   WHERE e.entry ->> 'reference' = ref_t2;
  IF j ->> 'status' IS DISTINCT FROM 'ok' OR (j ->> 'count')::integer IS DISTINCT FROM 1 OR n <> 1 OR n2 <> 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_two_senders held status=% count=% kept=% removable=%',
      j ->> 'status', j ->> 'count', n, n2;
  END IF;
  -- The second row moves to the real sender R: T2 is in no list, and only the count says that it exists.
  UPDATE public.gnet_bookings g SET partner_id = pid_r WHERE g.id = row_b;
  j := public.gnet_test_purge_list();
  IF j ->> 'status' IS DISTINCT FROM 'ok' OR (j ->> 'count')::integer IS DISTINCT FROM 1
     OR position(ref_t2 IN j::text) > 0 OR ((j ->> 'sender_off_count')::integer >= 1) IS NOT TRUE THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_two_senders real status=% count=% listed=% sender_off_count=%',
      j ->> 'status', j ->> 'count', position(ref_t2 IN j::text) > 0, j ->> 'sender_off_count';
  END IF;
  -- Without the second row T2 is as it was before this step.
  DELETE FROM public.gnet_bookings g WHERE g.id = row_b;
  j := public.gnet_test_purge_list();
  SELECT count(*) INTO n FROM jsonb_array_elements(j -> 'removable') AS e(entry)
   WHERE e.entry ->> 'reference' = ref_t2;
  IF j ->> 'status' IS DISTINCT FROM 'ok' OR (j ->> 'count')::integer IS DISTINCT FROM 2 OR n <> 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_two_senders restored status=% count=% removable=%',
      j ->> 'status', j ->> 'count', n;
  END IF;
  r := r || 'purge_two_senders ';

  -- Step 12: purge_reference_stops. T2 is linked to the real reservation R1; the delete gets the blocked listing's own
  -- numbers.
  UPDATE public.bookings bo SET linked_booking_id = bk_r1 WHERE bo.id = bk_t2;
  j := public.gnet_test_purge_list();
  IF j ->> 'status' IS DISTINCT FROM 'blocked' OR j ->> 'reason' IS DISTINCT FROM 'referenced_elsewhere' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_reference_stops listing status=% reason=%', j ->> 'status', j ->> 'reason';
  END IF;
  j := public.gnet_test_purge_delete((j ->> 'count')::integer, j ->> 'fingerprint', purger);
  SELECT count(*) INTO n FROM public.bookings bo WHERE bo.id IN (bk_t1, bk_t2);
  IF j ->> 'status' IS DISTINCT FROM 'blocked' OR j ->> 'reason' IS DISTINCT FROM 'referenced_elsewhere' OR n <> 2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_reference_stops % left=%', j, n;
  END IF;
  UPDATE public.bookings bo SET linked_booking_id = NULL WHERE bo.id = bk_t2;
  j := public.gnet_test_purge_list();
  IF j ->> 'status' IS DISTINCT FROM 'ok' OR (j ->> 'count')::integer IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_reference_stops unlinked status=% reason=% count=%',
      j ->> 'status', j ->> 'reason', j ->> 'count';
  END IF;
  r := r || 'purge_reference_stops ';

  -- What must survive the delete: every booking that is not a test booking, by id, so that a booking another session
  -- creates meanwhile cannot disturb the check.
  real_ids := ARRAY(SELECT bo.id FROM public.bookings bo WHERE bo.is_test = false);
  SELECT count(*) INTO runs FROM public.gnet_test_purge_runs;

  -- Step 13: purge_only_smoke_rows_again, directly before the one call that is meant to delete.
  listing := public.gnet_test_purge_list();
  SELECT count(*) INTO n FROM jsonb_array_elements(listing -> 'removable') AS e(entry)
   WHERE ((e.entry ->> 'reference') IN (ref_t1, ref_t2)) IS NOT TRUE;
  n2 := jsonb_array_length(listing -> 'blocked');
  IF n <> 0 OR n2 <> 0 OR listing ->> 'status' IS DISTINCT FROM 'ok'
     OR (listing ->> 'count')::integer IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_only_smoke_rows_again other removable=% blocked=% status=% count=%',
      n, n2, listing ->> 'status', listing ->> 'count';
  END IF;
  r := r || 'purge_only_smoke_rows_again ';

  -- The delete, with the count and the fingerprint of the listing just read.
  j := public.gnet_test_purge_delete((listing ->> 'count')::integer, listing ->> 'fingerprint', purger);

  -- Step 14: purge_real_ids_kept.
  SELECT count(*) INTO n FROM unnest(real_ids) AS x(id)
   WHERE NOT EXISTS (SELECT 1 FROM public.bookings bo WHERE bo.id = x.id);
  IF NOT bk_r1 = ANY (real_ids) OR n <> 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_real_ids_kept missing=%', n;
  END IF;
  r := r || 'purge_real_ids_kept ';

  -- Step 15: purge_deletes_all.
  IF j ->> 'status' IS DISTINCT FROM 'purged' OR (j ->> 'count')::integer IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_deletes_all answer %', j;
  END IF;
  FOREACH s IN ARRAY by_id LOOP
    EXECUTE format('SELECT count(*) FROM public.%I x WHERE x.booking_id = ANY ($1)', s) INTO n USING ARRAY[bk_t1, bk_t2];
    IF n <> 0 THEN RAISE EXCEPTION 'SMOKE_FAIL_122 purge_deletes_all % rows=%', s, n; END IF;
  END LOOP;
  SELECT count(*) INTO n FROM public.bookings bo WHERE bo.id IN (bk_t1, bk_t2);
  SELECT count(*) INTO n2 FROM public.integration_outbox o
   WHERE o.aggregate_type = 'booking' AND o.aggregate_id IN (bk_t1, bk_t2);
  -- By row id and by transaction id: a row that only lost its booking link would still be there.
  SELECT count(*) INTO n3 FROM public.gnet_exchange_log x
   WHERE x.id IN (xl_t1, xl_t1tx) OR x.transaction_id IN ('SMOKE-100-05-A', 'SMOKE-100-05-B');
  IF n <> 0 OR n2 <> 0 OR n3 <> 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_deletes_all bookings=% outbox=% log_rows=%', n, n2, n3;
  END IF;
  r := r || 'purge_deletes_all ';

  -- Step 16: purge_others_kept.
  SELECT count(*) INTO n FROM public.bookings bo WHERE bo.id IN (bk_h1, bk_r1);
  SELECT count(*) INTO n2 FROM public.gnet_bookings g WHERE g.booking_id IN (bk_h1, bk_r1);
  IF n <> 2 OR n2 <> 2 THEN RAISE EXCEPTION 'SMOKE_FAIL_122 purge_others_kept bookings=% gnet=%', n, n2; END IF;
  FOREACH s IN ARRAY by_id LOOP
    EXECUTE format('SELECT count(*) FROM public.%I x WHERE x.booking_id = $1', s) INTO n USING bk_r1;
    IF n IS DISTINCT FROM (r1_rows ->> s)::integer THEN
      RAISE EXCEPTION 'SMOKE_FAIL_122 purge_others_kept % rows=% before=%', s, n, r1_rows ->> s;
    END IF;
  END LOOP;
  SELECT count(*) INTO n FROM public.integration_outbox o WHERE o.aggregate_type = 'booking' AND o.aggregate_id = bk_r1;
  SELECT count(*) INTO n2 FROM public.gnet_exchange_log x WHERE x.id IN (xl_r1, xl_r1tx);
  SELECT count(*) INTO n3 FROM public.gnet_partners p WHERE p.id IN (pid_t, pid_h, pid_r);
  IF n IS DISTINCT FROM (r1_rows ->> 'integration_outbox')::integer OR n2 <> 2 OR n3 <> 3 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_others_kept outbox=% log_rows=% senders=%', n, n2, n3;
  END IF;
  SELECT count(*) INTO n FROM public.contact_identities c WHERE c.id = ident;
  IF n <> 1 THEN RAISE EXCEPTION 'SMOKE_FAIL_122 purge_others_kept identity=%', n; END IF;
  r := r || 'purge_others_kept ';

  -- Step 17: purge_run_record.
  SELECT count(*) INTO n FROM public.gnet_test_purge_runs;
  SELECT to_jsonb(p) INTO run FROM public.gnet_test_purge_runs p WHERE p.id = (j ->> 'run_id')::uuid;
  IF n IS DISTINCT FROM runs + 1 OR run IS NULL
     OR (run ->> 'booking_count')::integer IS DISTINCT FROM 2
     OR jsonb_array_length(run -> 'booking_references') IS DISTINCT FROM 2
     OR (run -> 'booking_references' ?& ARRAY[ref_t1, ref_t2]) IS NOT TRUE
     OR run ->> 'fingerprint' IS DISTINCT FROM listing ->> 'fingerprint'
     OR run ->> 'actor' IS DISTINCT FROM purger
     OR run -> 'partner_ids' IS DISTINCT FROM jsonb_build_array(pid_t) THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_run_record written=% run=%', n - runs, run;
  END IF;
  IF position('Smoke' IN run::text) > 0 OR position('999000000' IN run::text) > 0
     OR position('example.invalid' IN run::text) > 0 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_run_record personal data in the record';
  END IF;
  r := r || 'purge_run_record ';

  -- Step 18: purge_again_nothing.
  j := public.gnet_test_purge_delete((listing ->> 'count')::integer, listing ->> 'fingerprint', purger);
  SELECT count(*) INTO n FROM public.gnet_test_purge_runs;
  IF (j ->> 'status' IN ('mismatch', 'nothing')) IS NOT TRUE OR n IS DISTINCT FROM runs + 1 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_again_nothing % written=%', j, n - runs;
  END IF;
  r := r || 'purge_again_nothing ';

  -- Step 19: purge_unknown_dependent. The LAST data step: the foreign key below locks driver_assignments until the block
  -- ends (only a writer of that table waits behind it), and the wait for it is capped. A lock_not_available error
  -- is not caught: run the smoke again. An unlisted key to the assignments is refused by the same catalogue check as one
  -- to bookings.
  PERFORM set_config('lock_timeout', '3000', true);
  CREATE TABLE public.smoke_100_05_dep (parent_id uuid REFERENCES public.driver_assignments(id));
  j := public.gnet_test_purge_list();
  IF j ->> 'status' IS DISTINCT FROM 'blocked' OR j ->> 'reason' IS DISTINCT FROM 'unknown_dependent'
     OR j ->> 'detail' IS DISTINCT FROM 'smoke_100_05_dep' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_unknown_dependent listing status=% reason=% detail=%',
      j ->> 'status', j ->> 'reason', j ->> 'detail';
  END IF;
  j := public.gnet_test_purge_delete(0, md5(''), purger);
  IF j ->> 'status' IS DISTINCT FROM 'blocked' OR j ->> 'reason' IS DISTINCT FROM 'unknown_dependent' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 purge_unknown_dependent delete %', j;
  END IF;
  r := r || 'purge_unknown_dependent ';

  -- Step 20: triggers_absent.
  SELECT count(*) INTO n FROM pg_trigger t
   WHERE NOT t.tgisinternal AND (t.tgtype::integer & 8) <> 0
     AND t.tgrelid IN ('public.bookings'::regclass, 'public.gnet_bookings'::regclass,
                       'public.driver_assignments'::regclass);
  IF n <> 0 THEN RAISE EXCEPTION 'SMOKE_FAIL_122 triggers_absent delete_triggers=%', n; END IF;
  r := r || 'triggers_absent ';

  -- Step 21: rls.
  SELECT count(*) INTO n FROM pg_class c
   WHERE c.oid = 'public.gnet_test_purge_runs'::regclass AND c.relrowsecurity;
  SELECT count(*) INTO n2 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = 'gnet_test_purge_runs';
  IF n <> 1 OR n2 <> 0
     OR has_table_privilege('anon', 'public.gnet_test_purge_runs', 'SELECT, INSERT, UPDATE, DELETE')
     OR has_table_privilege('authenticated', 'public.gnet_test_purge_runs', 'SELECT, INSERT, UPDATE, DELETE') THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 rls enabled=% policies=%', n, n2;
  END IF;
  r := r || 'rls ';

  -- Step 22: grants.
  FOREACH s IN ARRAY ARRAY[
    'public.gnet_test_purge_scan()',
    'public.gnet_test_purge_list()',
    'public.gnet_test_purge_delete(integer, text, text)',
    'public.erasure_anonymise_person(uuid)'
  ] LOOP
    IF has_function_privilege('anon', s, 'EXECUTE') OR has_function_privilege('authenticated', s, 'EXECUTE') THEN
      RAISE EXCEPTION 'SMOKE_FAIL_122 grants public role can execute %', s;
    END IF;
  END LOOP;
  FOREACH s IN ARRAY ARRAY[
    'public.gnet_test_purge_list()',
    'public.gnet_test_purge_delete(integer, text, text)',
    'public.erasure_anonymise_person(uuid)'
  ] LOOP
    IF NOT has_function_privilege('service_role', s, 'EXECUTE') THEN
      RAISE EXCEPTION 'SMOKE_FAIL_122 grants service_role cannot execute %', s;
    END IF;
  END LOOP;
  IF has_function_privilege('service_role', 'public.gnet_test_purge_scan()', 'EXECUTE') THEN
    RAISE EXCEPTION 'SMOKE_FAIL_122 grants service_role can execute the internal scan';
  END IF;
  r := r || 'grants ';

  -- Roll everything back.
  RAISE EXCEPTION 'SMOKE_OK_122 %', r;
END $$;
