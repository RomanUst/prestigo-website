-- Rolled-back smoke of migration 111 (Phase 97, plan 97-01).
-- Run by the orchestrator through the Supabase MCP AFTER 111 is applied (plan 97-03).
-- Leaves nothing behind: the block ends in RAISE EXCEPTION, which rolls back every row it wrote
-- (bookings, gnet_bookings, gnet_status_pushes, integration_outbox, integration_config, status log rows).
-- Any failed check raises SMOKE_FAIL_111 <step> instead of SMOKE_OK_111.
-- Success looks like an error whose message starts with: SMOKE_OK_111
-- No real personal data: Smoke / Test / +999000000000 / example.invalid only. Throwaway GNet bookings are made through
-- gnet_intake_new (transaction ids SMOKE-97-A..F, account SMOKE-97), as the 95 and 96 smokes do.
-- What it proves: one booking's codes go CONFIRMED to EN_ROUTE in order and once each (plan_one, adjacency, step_back),
-- only the head is handed out (head_only), a failure waits for its retry time (retry_wait), the sixth failure exhausts
-- the row (cap_six), the manual re-send keeps delivered rows (resend_keeps_delivered), a decline is final (reject_final),
-- CLOSE is planned once and stores the total without touching the agreed price (close_once), a refused CANCEL is not
-- retried (cancel_refused), the partner cancel ends the exchange (partner_cancel), the sign-in alert is throttled
-- (alert_throttle) and the backfill turns the legacy summary into delivered rows (backfill).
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
  actor  text := '00000000-0000-0000-0000-000000000097';
  bkA    uuid;
  bkB    uuid;
  bkC    uuid;
  bkD    uuid;
  bkE    uuid;
  bkF    uuid;
  j      jsonb;
  k      jsonb;
  rid    uuid;
  n      integer;
  i      integer;
  s      text;
  s2     text;
  v_first  boolean;
  v_second boolean;
  t      timestamptz;
  num    numeric;
  codes  text[];
BEGIN
  -- Step 0: six throwaway GNet bookings, all pending, each with its gnet_bookings row.
  j := public.gnet_intake_new('SMOKE-97-A', 'SMOKE-RES-97-A', 'PRG-SMK97A', bk, '{}'::jsonb,
         'SMOKE-97', 'Smoke Account', 'REQ-97', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkA := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-97-B', 'SMOKE-RES-97-B', 'PRG-SMK97B', bk, '{}'::jsonb,
         'SMOKE-97', 'Smoke Account', 'REQ-97', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkB := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-97-C', 'SMOKE-RES-97-C', 'PRG-SMK97C', bk, '{}'::jsonb,
         'SMOKE-97', 'Smoke Account', 'REQ-97', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkC := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-97-D', 'SMOKE-RES-97-D', 'PRG-SMK97D', bk, '{}'::jsonb,
         'SMOKE-97', 'Smoke Account', 'REQ-97', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkD := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-97-E', 'SMOKE-RES-97-E', 'PRG-SMK97E', bk, '{}'::jsonb,
         'SMOKE-97', 'Smoke Account', 'REQ-97', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkE := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-97-F', 'SMOKE-RES-97-F', 'PRG-SMK97F', bk, '{}'::jsonb,
         'SMOKE-97', 'Smoke Account', 'REQ-97', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkF := (j ->> 'booking_id')::uuid;
  IF bkA IS NULL OR bkB IS NULL OR bkC IS NULL OR bkD IS NULL OR bkE IS NULL OR bkF IS NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_111 bookings %', j;
  END IF;
  r := r || 'bookings ';

  -- Step 1 (A): plan_one, adjacency, step_back, watchdog.
  j := public.gnet_push_plan(bkA, 'CONFIRMED', 'status', '{}'::jsonb);
  SELECT count(*) INTO n FROM public.gnet_status_pushes WHERE booking_id = bkA;
  IF (j ->> 'planned')::integer = 1 AND n = 1 THEN r := r || 'plan_one ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 plan_one % rows=%', j, n; END IF;

  j := public.gnet_push_plan(bkA, 'CONFIRMED', 'status', '{}'::jsonb);
  IF (j ->> 'planned')::integer = 0 AND j ->> 'reason' = 'already_planned' THEN r := r || 'same_code_merges ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 same_code_merges %', j; END IF;

  PERFORM public.advance_booking_status(bkA, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  j := public.gnet_push_plan(bkA, 'EN_ROUTE', 'status', '{}'::jsonb);
  SELECT array_agg(code ORDER BY seq) INTO codes FROM public.gnet_status_pushes WHERE booking_id = bkA;
  IF (j ->> 'planned')::integer = 2 AND codes = ARRAY['CONFIRMED', 'ASSIGNED', 'EN_ROUTE'] THEN r := r || 'backfill_order ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 backfill_order % codes=%', j, codes; END IF;

  j := public.gnet_push_plan(bkA, 'ASSIGNED', 'status', '{}'::jsonb);
  SELECT count(*) INTO n FROM public.gnet_status_pushes WHERE booking_id = bkA;
  IF (j ->> 'planned')::integer = 0 AND j ->> 'reason' = 'already_planned' AND n = 3 THEN r := r || 'step_back ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 step_back % rows=%', j, n; END IF;

  SELECT count(*) INTO n FROM public.integration_outbox
   WHERE aggregate_id = bkA AND event_type = 'gnet.push'
     AND idempotency_key LIKE 'gnet.push:' || bkA::text || ':s%';
  IF n >= 1 THEN r := r || 'watchdog ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 watchdog count=%', n; END IF;

  -- Step 2 (A): head_only, retry_wait.
  j := public.gnet_push_claim(bkA, 120);
  IF j -> 'row' ->> 'code' = 'CONFIRMED' THEN r := r || 'claim_head ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 claim_head %', j; END IF;
  rid := (j -> 'row' ->> 'id')::uuid;

  k := public.gnet_push_claim(bkA, 120);
  IF k ->> 'reason' = 'busy' AND k -> 'row' = 'null'::jsonb THEN r := r || 'head_only ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 head_only %', k; END IF;

  k := public.gnet_push_record(rid, 'delivered', NULL, 60, 5);
  IF k ->> 'state' = 'delivered' AND (k ->> 'closed')::boolean = false THEN r := r || 'record_delivered ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 record_delivered %', k; END IF;

  j := public.gnet_push_claim(bkA, 120);
  IF j -> 'row' ->> 'code' = 'ASSIGNED' THEN r := r || 'claim_next ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 claim_next %', j; END IF;
  rid := (j -> 'row' ->> 'id')::uuid;

  k := public.gnet_push_record(rid, 'failed', 'smoke error', 60, 5);
  t := (k ->> 'next_attempt_at')::timestamptz;
  IF k ->> 'state' = 'failed' AND (k ->> 'failed_attempts')::integer = 1 AND t > now() THEN r := r || 'failed_once ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 failed_once %', k; END IF;

  k := public.gnet_push_claim(bkA, 120);
  IF k ->> 'reason' = 'not_due' AND k ->> 'code' = 'ASSIGNED' THEN r := r || 'retry_wait ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 retry_wait %', k; END IF;

  -- Step 3 (A): five more failures; the last one exhausts the row (first attempt plus five retries = six sends).
  FOR i IN 1..5 LOOP
    UPDATE public.gnet_status_pushes SET next_attempt_at = now() - interval '1 second' WHERE id = rid;
    j := public.gnet_push_claim(bkA, 120);
    IF j -> 'row' ->> 'code' IS DISTINCT FROM 'ASSIGNED' THEN
      RAISE EXCEPTION 'SMOKE_FAIL_111 cap_six_claim i=% %', i, j;
    END IF;
    k := public.gnet_push_record(rid, 'failed', 'smoke error', 60, 5);
    IF i < 5 AND ((k ->> 'exhausted')::boolean OR k ->> 'state' <> 'failed') THEN
      RAISE EXCEPTION 'SMOKE_FAIL_111 cap_six_early i=% %', i, k;
    END IF;
  END LOOP;
  IF (k ->> 'exhausted')::boolean AND k ->> 'state' = 'exhausted' AND (k ->> 'failed_attempts')::integer = 6 THEN
    r := r || 'cap_six ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 cap_six %', k; END IF;

  k := public.gnet_push_claim(bkA, 120);
  IF k ->> 'reason' = 'exhausted' THEN r := r || 'claim_exhausted ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 claim_exhausted %', k; END IF;

  -- Step 4 (A): manual re-send resets the undelivered row, keeps the delivered one.
  j := public.gnet_push_manual_resend(bkA);
  SELECT state || '/' || failed_attempts INTO s FROM public.gnet_status_pushes WHERE booking_id = bkA AND code = 'ASSIGNED';
  SELECT count(*) INTO n FROM public.gnet_status_pushes WHERE booking_id = bkA AND code = 'CONFIRMED' AND state = 'delivered';
  IF j ->> 'status' = 'queued' AND s = 'pending/0' AND n = 1 THEN r := r || 'resend_keeps_delivered ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 resend_keeps_delivered % row=% delivered=%', j, s, n; END IF;

  -- Step 5 (B): decline, reject_final.
  j := public.gnet_decline_reservation(bkB, 'no_vehicle', 'Smoke', actor);
  SELECT status INTO s FROM public.bookings WHERE id = bkB;
  SELECT count(*) INTO n FROM public.gnet_status_pushes WHERE booking_id = bkB AND code = 'REJECT';
  IF j ->> 'status' = 'declined' AND s = 'cancelled' AND n = 1
     AND (SELECT decline_reason_code || '/' || decline_comment FROM public.gnet_bookings WHERE booking_id = bkB) = 'no_vehicle/Smoke'
     AND (SELECT declined_at FROM public.gnet_bookings WHERE booking_id = bkB) IS NOT NULL THEN
    r := r || 'declined ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 declined % status=% rows=%', j, s, n; END IF;

  j := public.gnet_decline_reservation(bkB, 'other', NULL, actor);
  IF j ->> 'status' = 'refused' AND j ->> 'reason' = 'already_declined' THEN r := r || 'decline_twice_refused ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 decline_twice_refused %', j; END IF;

  j := public.gnet_push_plan(bkB, 'EN_ROUTE', 'status', '{}'::jsonb);
  IF (j ->> 'planned')::integer = 0 AND j ->> 'reason' = 'booking_closed' THEN r := r || 'cancelled_gate ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 cancelled_gate %', j; END IF;

  j := public.gnet_push_claim(bkB, 120);
  rid := (j -> 'row' ->> 'id')::uuid;
  k := public.gnet_push_record(rid, 'delivered', NULL, 60, 5);
  SELECT exchange_closed_code INTO s FROM public.gnet_bookings WHERE booking_id = bkB;
  IF j -> 'row' ->> 'code' = 'REJECT' AND (k ->> 'closed')::boolean AND s = 'REJECT' THEN r := r || 'reject_closes ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 reject_closes % % code=%', j, k, s; END IF;

  j := public.gnet_push_plan(bkB, 'CANCEL', 'status', '{}'::jsonb);
  IF (j ->> 'planned')::integer = 0 AND j ->> 'reason' = 'exchange_closed' THEN r := r || 'reject_final ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 reject_final %', j; END IF;

  -- Step 6 (C): a completed trip with COMPLETE delivered; update refused; close stores the total; close_once.
  UPDATE public.gnet_bookings SET agreed_amount_eur = 100.00 WHERE booking_id = bkC;
  PERFORM public.advance_booking_status(bkC, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkC, 'confirmed', 'completed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  j := public.gnet_push_plan(bkC, 'COMPLETE', 'status', '{}'::jsonb);
  IF (j ->> 'planned')::integer <> 6 THEN RAISE EXCEPTION 'SMOKE_FAIL_111 complete_backfill %', j; END IF;
  FOR i IN 1..6 LOOP
    j := public.gnet_push_claim(bkC, 120);
    PERFORM public.gnet_push_record((j -> 'row' ->> 'id')::uuid, 'delivered', NULL, 60, 5);
  END LOOP;
  SELECT count(*) INTO n FROM public.gnet_status_pushes WHERE booking_id = bkC AND state = 'delivered';
  IF n = 6 THEN r := r || 'complete_delivered ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 complete_delivered delivered=%', n; END IF;

  j := public.gnet_push_plan(bkC, 'COMPLETE', 'update', '{}'::jsonb);
  IF (j ->> 'planned')::integer = 0 AND j ->> 'reason' = 'booking_completed' THEN r := r || 'update_refused_completed ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 update_refused_completed %', j; END IF;

  j := public.gnet_close_trip(bkC, 123.456);
  SELECT closed_total_eur INTO num FROM public.gnet_bookings WHERE booking_id = bkC;
  IF j ->> 'status' = 'planned' AND num = 123.46
     AND (SELECT agreed_amount_eur FROM public.gnet_bookings WHERE booking_id = bkC) = 100.00 THEN
    r := r || 'close_planned ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 close_planned % total=%', j, num; END IF;

  j := public.gnet_close_trip(bkC, 130);
  IF j ->> 'status' = 'refused' AND j ->> 'reason' = 'already_closing' THEN r := r || 'already_closing ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 already_closing %', j; END IF;

  j := public.gnet_push_claim(bkC, 120);
  k := public.gnet_push_record((j -> 'row' ->> 'id')::uuid, 'delivered', NULL, 60, 5);
  SELECT exchange_closed_code INTO s FROM public.gnet_bookings WHERE booking_id = bkC;
  IF j -> 'row' ->> 'code' = 'CLOSE' AND j -> 'row' -> 'extras' ->> 'total_eur' = '123.46'
     AND (k ->> 'closed')::boolean AND s = 'CLOSE' THEN
    r := r || 'close_once ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 close_once % % code=%', j, k, s; END IF;

  -- Step 7 (D): a CANCEL GNet refuses is not retried; the partner cancel then ends the exchange.
  PERFORM public.advance_booking_status(bkD, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.gnet_push_plan(bkD, 'CONFIRMED', 'status', '{}'::jsonb);
  j := public.gnet_push_claim(bkD, 120);
  PERFORM public.gnet_push_record((j -> 'row' ->> 'id')::uuid, 'delivered', NULL, 60, 5);
  j := public.gnet_push_plan(bkD, 'CANCEL', 'status', '{}'::jsonb);
  SELECT count(*) INTO n FROM public.gnet_status_pushes WHERE booking_id = bkD AND code = 'CANCEL';
  IF (j ->> 'planned')::integer = 1 AND n = 1 THEN r := r || 'cancel_planned ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 cancel_planned % rows=%', j, n; END IF;

  j := public.gnet_push_claim(bkD, 120);
  k := public.gnet_push_record((j -> 'row' ->> 'id')::uuid, 'refused', 'smoke refused', 60, 5);
  IF j -> 'row' ->> 'code' = 'CANCEL' AND k ->> 'state' = 'refused' AND k -> 'next_attempt_at' = 'null'::jsonb THEN
    r := r || 'cancel_refused_recorded ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 cancel_refused_recorded % %', j, k; END IF;

  k := public.gnet_push_claim(bkD, 120);
  IF k ->> 'reason' = 'refused' AND k ->> 'code' = 'CANCEL' THEN r := r || 'cancel_refused ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 cancel_refused %', k; END IF;

  -- Calls are made in separate statements: SQL does not promise a left-to-right order inside one AND.
  v_first := public.gnet_mark_partner_cancel(bkD);
  SELECT state INTO s FROM public.gnet_status_pushes WHERE booking_id = bkD AND code = 'CANCEL';
  SELECT exchange_closed_code INTO s2 FROM public.gnet_bookings WHERE booking_id = bkD;
  v_second := public.gnet_mark_partner_cancel(bkD);
  IF v_first AND s = 'superseded' AND s2 = 'PARTNER_CANCEL' AND NOT v_second THEN r := r || 'partner_cancel ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 partner_cancel first=% row=% code=% second=%', v_first, s, s2, v_second; END IF;

  -- Step 8: the sign-in alert throttle. A real alert timestamp must not decide the result (everything rolls back).
  DELETE FROM public.integration_config WHERE key = 'gnet_auth_alert_at';
  v_first := public.gnet_claim_auth_alert(3600);
  v_second := public.gnet_claim_auth_alert(3600);
  IF v_first AND NOT v_second THEN r := r || 'alert_throttle ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 alert_throttle first=% second=%', v_first, v_second; END IF;

  -- Step 9 (E, F): the backfill. E: COMPLETE without an error on a completed booking -> CONFIRMED..COMPLETE and CLOSE
  -- delivered, exchange closed by CLOSE. F: EN_ROUTE with an error -> only CONFIRMED and ASSIGNED delivered, exchange open.
  PERFORM public.advance_booking_status(bkE, 'pending', 'completed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  UPDATE public.gnet_bookings SET last_push_status = 'COMPLETE', last_push_error = NULL, last_pushed_at = now()
   WHERE booking_id = bkE;
  PERFORM public.advance_booking_status(bkF, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  UPDATE public.gnet_bookings SET last_push_status = 'EN_ROUTE', last_push_error = 'smoke error', last_pushed_at = now()
   WHERE booking_id = bkF;

  n := public.gnet_push_backfill_legacy();
  IF n < 2 THEN RAISE EXCEPTION 'SMOKE_FAIL_111 backfill touched=%', n; END IF;

  SELECT count(*) INTO n FROM public.gnet_status_pushes WHERE booking_id = bkE AND state = 'delivered';
  SELECT exchange_closed_code INTO s FROM public.gnet_bookings WHERE booking_id = bkE;
  IF n = 7 AND s = 'CLOSE' THEN r := r || 'backfill ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 backfill delivered=% code=%', n, s; END IF;

  SELECT array_agg(code ORDER BY seq) INTO codes FROM public.gnet_status_pushes WHERE booking_id = bkF AND state = 'delivered';
  IF codes = ARRAY['CONFIRMED', 'ASSIGNED']
     AND (SELECT exchange_closed_at FROM public.gnet_bookings WHERE booking_id = bkF) IS NULL THEN
    r := r || 'backfill_error_one_less ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 backfill_error_one_less codes=%', codes; END IF;

  PERFORM public.gnet_push_backfill_legacy();
  SELECT count(*) INTO n FROM public.gnet_status_pushes WHERE booking_id IN (bkE, bkF);
  IF n = 9 THEN r := r || 'backfill_idempotent ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_111 backfill_idempotent rows=%', n; END IF;

  -- Step 10: roll everything back.
  RAISE EXCEPTION 'SMOKE_OK_111 %', r;
END $$;
