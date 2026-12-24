-- Rolled-back smoke of migration 112 (Phase 97, plans 97-13 and 97-14).
-- Run by the orchestrator through the Supabase MCP AFTER 112 is applied (plan 97-15).
-- Leaves nothing behind: the block ends in RAISE EXCEPTION, which rolls back every row it wrote
-- (bookings, gnet_bookings, gnet_status_pushes, integration_outbox, status log rows).
-- Any failed check raises SMOKE_FAIL_112 <step> instead of SMOKE_OK_112.
-- Success looks like an error whose message starts with: SMOKE_OK_112
-- No real personal data: Smoke / Test / +999000000000 / example.invalid only. Throwaway GNet bookings are made through
-- gnet_intake_new (transaction ids SMOKE-112-A..E, account SMOKE-112), as the 95, 96 and 97 smokes do.
-- What it proves (one token per rule):
--   CR-01   an update planned while a later code is being sent repeats that code behind it (update_repeats_sending,
--           update_behind_sending); a price change while the first CONFIRMED is being sent is planned, not dropped
--           (price_while_confirm_sending); a sending row does not cover an update, a pending row does
--           (sending_does_not_cover_pending_does).
--   WR-01   a CANCEL planned behind a row being sent waits for it (cancel_behind_sending, busy_not_superseded); when that
--           send then fails the row is superseded, not retried, and the CANCEL is next (failed_superseded_by_cancel,
--           cancel_next).
--   WR-02   a cancelled booking hands out no more chain codes, even without a planned CANCEL (claim_skips_cancelled).
--   WR-03   the claim returns its lease_until (claim_returns_lease); a record with another token changes nothing and
--           answers stale (stale_record_ignored); the record with the exact token is applied (fenced_record_applied);
--           a record without a token is applied while the row's lease runs (unfenced_in_lease) and ignored once it has
--           expired (unfenced_after_lease_ignored); exactly one gnet_push_record exists, with six arguments
--           (old_overload_dropped); the three functions are callable by service_role only (grants_locked).
--   IN-05   a NULL or zero lease is refused by the claim (bad_lease_refused).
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
  actor  text := '00000000-0000-0000-0000-000000000112';
  bkA    uuid;
  bkB    uuid;
  bkC    uuid;
  bkD    uuid;
  bkE    uuid;
  lt     timestamptz;
  j      jsonb;
  k      jsonb;
  rid    uuid;
  rid_en uuid;
  n      integer;
  s      text;
  t      timestamptz;
  seq_en bigint;
  seq_up bigint;
BEGIN
  -- Step 0: five throwaway GNet bookings, all pending, each with its gnet_bookings row.
  j := public.gnet_intake_new('SMOKE-112-A', 'SMOKE-RES-112-A', 'PRG-SMK112A', bk, '{}'::jsonb,
         'SMOKE-112', 'Smoke Account', 'REQ-112', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkA := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-112-B', 'SMOKE-RES-112-B', 'PRG-SMK112B', bk, '{}'::jsonb,
         'SMOKE-112', 'Smoke Account', 'REQ-112', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkB := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-112-C', 'SMOKE-RES-112-C', 'PRG-SMK112C', bk, '{}'::jsonb,
         'SMOKE-112', 'Smoke Account', 'REQ-112', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkC := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-112-D', 'SMOKE-RES-112-D', 'PRG-SMK112D', bk, '{}'::jsonb,
         'SMOKE-112', 'Smoke Account', 'REQ-112', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkD := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-112-E', 'SMOKE-RES-112-E', 'PRG-SMK112E', bk, '{}'::jsonb,
         'SMOKE-112', 'Smoke Account', 'REQ-112', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkE := (j ->> 'booking_id')::uuid;
  IF bkA IS NULL OR bkB IS NULL OR bkC IS NULL OR bkD IS NULL OR bkE IS NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_112 bookings %', j;
  END IF;
  r := r || 'bookings ';

  -- Step 1 (A, CR-01): CONFIRMED and ASSIGNED delivered, EN_ROUTE being sent; an update plans EN_ROUTE behind it.
  PERFORM public.advance_booking_status(bkA, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.gnet_push_plan(bkA, 'CONFIRMED', 'status', '{}'::jsonb);
  j := public.gnet_push_claim(bkA, 120);
  PERFORM public.gnet_push_record((j -> 'row' ->> 'id')::uuid, 'delivered', NULL, 60, 5);
  j := public.gnet_push_plan(bkA, 'EN_ROUTE', 'status', '{}'::jsonb);
  IF (j ->> 'planned')::integer <> 2 THEN RAISE EXCEPTION 'SMOKE_FAIL_112 a_backfill %', j; END IF;
  j := public.gnet_push_claim(bkA, 120);
  IF j -> 'row' ->> 'code' IS DISTINCT FROM 'ASSIGNED' THEN RAISE EXCEPTION 'SMOKE_FAIL_112 a_claim_assigned %', j; END IF;
  PERFORM public.gnet_push_record((j -> 'row' ->> 'id')::uuid, 'delivered', NULL, 60, 5);
  j := public.gnet_push_claim(bkA, 120);
  IF j -> 'row' ->> 'code' IS DISTINCT FROM 'EN_ROUTE' THEN RAISE EXCEPTION 'SMOKE_FAIL_112 a_claim_en_route %', j; END IF;
  rid_en := (j -> 'row' ->> 'id')::uuid;
  SELECT seq INTO seq_en FROM public.gnet_status_pushes WHERE id = rid_en;

  j := public.gnet_push_plan(bkA, NULL, 'update', '{}'::jsonb);
  SELECT code, seq INTO s, seq_up FROM public.gnet_status_pushes WHERE booking_id = bkA AND kind = 'update';
  SELECT count(*) INTO n FROM public.gnet_status_pushes WHERE booking_id = bkA AND kind = 'update';
  IF (j ->> 'planned')::integer = 1 AND n = 1 AND s = 'EN_ROUTE' AND seq_up > seq_en THEN
    r := r || 'update_repeats_sending ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_112 update_repeats_sending % rows=% code=% seq_up=% seq_en=%', j, n, s, seq_up, seq_en; END IF;

  k := public.gnet_push_record(rid_en, 'delivered', NULL, 60, 5);
  j := public.gnet_push_claim(bkA, 120);
  IF k ->> 'state' = 'delivered' AND j -> 'row' ->> 'code' = 'EN_ROUTE' AND j -> 'row' ->> 'kind' = 'update' THEN
    r := r || 'update_behind_sending ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_112 update_behind_sending % %', k, j; END IF;

  -- Step 2 (B, CR-01 second effect): a price change while the first CONFIRMED is being sent is planned.
  PERFORM public.advance_booking_status(bkB, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.gnet_push_plan(bkB, 'CONFIRMED', 'status', '{}'::jsonb);
  j := public.gnet_push_claim(bkB, 120);
  IF j -> 'row' ->> 'code' IS DISTINCT FROM 'CONFIRMED' THEN RAISE EXCEPTION 'SMOKE_FAIL_112 b_claim %', j; END IF;
  j := public.gnet_push_plan(bkB, NULL, 'update', '{}'::jsonb);
  SELECT code INTO s FROM public.gnet_status_pushes WHERE booking_id = bkB AND kind = 'update';
  IF (j ->> 'planned')::integer = 1 AND j ->> 'reason' IS DISTINCT FROM 'nothing_delivered' AND s = 'CONFIRMED' THEN
    r := r || 'price_while_confirm_sending ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_112 price_while_confirm_sending % code=%', j, s; END IF;

  j := public.gnet_push_plan(bkB, NULL, 'update', '{}'::jsonb);
  SELECT count(*) INTO n FROM public.gnet_status_pushes WHERE booking_id = bkB AND kind = 'update';
  IF (j ->> 'planned')::integer = 0 AND j ->> 'reason' = 'covered_by_open' AND n = 1 THEN
    r := r || 'sending_does_not_cover_pending_does ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_112 sending_does_not_cover_pending_does % rows=%', j, n; END IF;

  -- Step 3 (C, WR-01): CANCEL planned behind a row being sent; the send then fails; the row is superseded.
  PERFORM public.advance_booking_status(bkC, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.gnet_push_plan(bkC, 'CONFIRMED', 'status', '{}'::jsonb);
  j := public.gnet_push_claim(bkC, 120);
  PERFORM public.gnet_push_record((j -> 'row' ->> 'id')::uuid, 'delivered', NULL, 60, 5);
  PERFORM public.gnet_push_plan(bkC, 'ASSIGNED', 'status', '{}'::jsonb);
  j := public.gnet_push_claim(bkC, 120);
  IF j -> 'row' ->> 'code' IS DISTINCT FROM 'ASSIGNED' THEN RAISE EXCEPTION 'SMOKE_FAIL_112 c_claim_assigned %', j; END IF;
  rid := (j -> 'row' ->> 'id')::uuid;

  PERFORM public.advance_booking_status(bkC, 'confirmed', 'cancelled', 'admin', actor, 'smoke_test', '{}'::jsonb);
  j := public.gnet_push_plan(bkC, 'CANCEL', 'status', '{}'::jsonb);
  SELECT state INTO s FROM public.gnet_status_pushes WHERE id = rid;
  IF (j ->> 'planned')::integer = 1 AND s = 'sending' THEN r := r || 'cancel_behind_sending ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_112 cancel_behind_sending % assigned=%', j, s; END IF;

  k := public.gnet_push_claim(bkC, 120);
  SELECT state INTO s FROM public.gnet_status_pushes WHERE id = rid;
  IF k ->> 'reason' = 'busy' AND k ->> 'code' = 'ASSIGNED' AND s = 'sending' THEN r := r || 'busy_not_superseded ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_112 busy_not_superseded % assigned=%', k, s; END IF;

  k := public.gnet_push_record(rid, 'failed', 'smoke error', 60, 5);
  SELECT state, failed_attempts, next_attempt_at INTO s, n, t FROM public.gnet_status_pushes WHERE id = rid;
  IF k ->> 'state' = 'superseded' AND (k ->> 'failed_attempts')::integer = 0 AND NOT (k ->> 'exhausted')::boolean
     AND k -> 'next_attempt_at' = 'null'::jsonb AND s = 'superseded' AND n = 0 AND t IS NULL THEN
    r := r || 'failed_superseded_by_cancel ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_112 failed_superseded_by_cancel % row=%/%/%', k, s, n, t; END IF;

  j := public.gnet_push_claim(bkC, 120);
  IF j -> 'row' ->> 'code' = 'CANCEL' AND j -> 'row' ->> 'kind' = 'status' THEN r := r || 'cancel_next ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_112 cancel_next %', j; END IF;

  -- Step 4 (D, WR-02): the booking is cancelled without any CANCEL planned (a partner cancel whose stamp failed); the
  -- failed ASSIGNED, due again at once, is not handed out any more.
  PERFORM public.advance_booking_status(bkD, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.gnet_push_plan(bkD, 'CONFIRMED', 'status', '{}'::jsonb);
  j := public.gnet_push_claim(bkD, 120);
  PERFORM public.gnet_push_record((j -> 'row' ->> 'id')::uuid, 'delivered', NULL, 60, 5);
  PERFORM public.gnet_push_plan(bkD, 'ASSIGNED', 'status', '{}'::jsonb);
  j := public.gnet_push_claim(bkD, 120);
  IF j -> 'row' ->> 'code' IS DISTINCT FROM 'ASSIGNED' THEN RAISE EXCEPTION 'SMOKE_FAIL_112 d_claim_assigned %', j; END IF;
  rid := (j -> 'row' ->> 'id')::uuid;
  k := public.gnet_push_record(rid, 'failed', 'smoke error', 0, 5);
  IF k ->> 'state' IS DISTINCT FROM 'failed' THEN RAISE EXCEPTION 'SMOKE_FAIL_112 d_failed %', k; END IF;

  PERFORM public.advance_booking_status(bkD, 'confirmed', 'cancelled', 'admin', actor, 'smoke_test', '{}'::jsonb);
  j := public.gnet_push_claim(bkD, 120);
  SELECT state INTO s FROM public.gnet_status_pushes WHERE id = rid;
  SELECT count(*) INTO n FROM public.gnet_status_pushes WHERE booking_id = bkD AND code = 'CANCEL';
  IF j ->> 'reason' = 'nothing_open' AND j -> 'row' = 'null'::jsonb AND s = 'superseded' AND n = 0 THEN
    r := r || 'claim_skips_cancelled ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_112 claim_skips_cancelled % assigned=% cancel_rows=%', j, s, n; END IF;

  -- Step 5 (E, WR-03 and IN-05): the record is tied to its claim; the lease is validated; the grants are locked.
  PERFORM public.advance_booking_status(bkE, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.gnet_push_plan(bkE, 'CONFIRMED', 'status', '{}'::jsonb);
  j := public.gnet_push_claim(bkE, 120);
  rid := (j -> 'row' ->> 'id')::uuid;
  lt := (j -> 'row' ->> 'lease_until')::timestamptz;
  SELECT lease_until INTO t FROM public.gnet_status_pushes WHERE id = rid;
  IF lt IS NOT NULL AND t IS NOT DISTINCT FROM lt THEN r := r || 'claim_returns_lease ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_112 claim_returns_lease % row_lease=%', j, t; END IF;

  -- a record that presents another token (one second later) changes nothing
  k := public.gnet_push_record(rid, 'failed', 'smoke', 60, 5, lt + interval '1 second');
  SELECT state, failed_attempts INTO s, n FROM public.gnet_status_pushes WHERE id = rid;
  IF k ->> 'stale' = 'true' AND k ->> 'state' = 'sending' AND s = 'sending' AND n = 0 THEN
    r := r || 'stale_record_ignored ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_112 stale_record_ignored % row=%/%', k, s, n; END IF;

  -- the same record with the exact token is applied
  k := public.gnet_push_record(rid, 'delivered', NULL, 60, 5, lt);
  SELECT state INTO s FROM public.gnet_status_pushes WHERE id = rid;
  IF k ->> 'stale' = 'false' AND k ->> 'state' = 'delivered' AND s = 'delivered' THEN
    r := r || 'fenced_record_applied ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_112 fenced_record_applied % row=%', k, s; END IF;

  -- a five-argument call (no token) is applied while the row's own lease runs
  PERFORM public.gnet_push_plan(bkE, 'ASSIGNED', 'status', '{}'::jsonb);
  j := public.gnet_push_claim(bkE, 120);
  IF j -> 'row' ->> 'code' IS DISTINCT FROM 'ASSIGNED' THEN RAISE EXCEPTION 'SMOKE_FAIL_112 e_claim_assigned %', j; END IF;
  k := public.gnet_push_record((j -> 'row' ->> 'id')::uuid, 'delivered', NULL, 60, 5);
  IF k ->> 'state' = 'delivered' AND k ->> 'stale' = 'false' THEN r := r || 'unfenced_in_lease ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_112 unfenced_in_lease %', k; END IF;

  -- ... and ignored once that lease has expired
  PERFORM public.gnet_push_plan(bkE, 'EN_ROUTE', 'status', '{}'::jsonb);
  j := public.gnet_push_claim(bkE, 120);
  IF j -> 'row' ->> 'code' IS DISTINCT FROM 'EN_ROUTE' THEN RAISE EXCEPTION 'SMOKE_FAIL_112 e_claim_en_route %', j; END IF;
  rid := (j -> 'row' ->> 'id')::uuid;
  UPDATE public.gnet_status_pushes SET lease_until = now() - interval '1 second' WHERE id = rid;
  k := public.gnet_push_record(rid, 'failed', 'smoke', 60, 5);
  SELECT state, failed_attempts INTO s, n FROM public.gnet_status_pushes WHERE id = rid;
  IF k ->> 'stale' = 'true' AND s = 'sending' AND n = 0 THEN r := r || 'unfenced_after_lease_ignored ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_112 unfenced_after_lease_ignored % row=%/%', k, s, n; END IF;

  -- IN-05: a NULL or zero lease is refused
  BEGIN
    PERFORM public.gnet_push_claim(bkE, NULL);
    RAISE EXCEPTION 'SMOKE_FAIL_112 bad_lease_refused null lease accepted';
  EXCEPTION WHEN others THEN
    IF SQLERRM NOT LIKE 'gnet_push_claim: lease%' THEN
      RAISE EXCEPTION 'SMOKE_FAIL_112 bad_lease_refused null: %', SQLERRM;
    END IF;
  END;
  BEGIN
    PERFORM public.gnet_push_claim(bkE, 0);
    RAISE EXCEPTION 'SMOKE_FAIL_112 bad_lease_refused zero lease accepted';
  EXCEPTION WHEN others THEN
    IF SQLERRM NOT LIKE 'gnet_push_claim: lease%' THEN
      RAISE EXCEPTION 'SMOKE_FAIL_112 bad_lease_refused zero: %', SQLERRM;
    END IF;
  END;
  r := r || 'bad_lease_refused ';

  -- one gnet_push_record, with six arguments
  IF to_regprocedure('public.gnet_push_record(uuid, text, text, integer, integer)') IS NULL
     AND to_regprocedure('public.gnet_push_record(uuid, text, text, integer, integer, timestamptz)') IS NOT NULL THEN
    r := r || 'old_overload_dropped ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_112 old_overload_dropped'; END IF;

  -- anon and authenticated cannot call the three functions, service_role can
  FOREACH s IN ARRAY ARRAY[
    'public.gnet_push_plan(uuid, text, text, jsonb)',
    'public.gnet_push_claim(uuid, integer)',
    'public.gnet_push_record(uuid, text, text, integer, integer, timestamptz)'
  ] LOOP
    IF has_function_privilege('anon', s, 'EXECUTE')
       OR has_function_privilege('authenticated', s, 'EXECUTE')
       OR NOT has_function_privilege('service_role', s, 'EXECUTE') THEN
      RAISE EXCEPTION 'SMOKE_FAIL_112 grants_locked %', s;
    END IF;
  END LOOP;
  r := r || 'grants_locked ';

  -- Step 6: roll everything back.
  RAISE EXCEPTION 'SMOKE_OK_112 %', r;
END $$;
