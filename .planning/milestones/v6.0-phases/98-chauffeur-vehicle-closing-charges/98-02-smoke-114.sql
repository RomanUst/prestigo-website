-- Rolled-back smoke of migration 114 (Phase 98, plan 98-02).
-- Run by the orchestrator through the Supabase MCP AFTER 114 is applied (plan 98-17).
-- Leaves nothing behind: the block ends in RAISE EXCEPTION, which rolls back every row it wrote
-- (bookings, gnet_bookings, gnet_status_pushes, gnet_close_versions, integration_outbox, status log rows).
-- Any failed check raises SMOKE_FAIL_114 <step> instead of SMOKE_OK_114.
-- Success looks like an error whose message starts with: SMOKE_OK_114
-- No real personal data: Smoke / Test / +999000000000 / example.invalid only. Throwaway GNet bookings are made through
-- gnet_intake_new (transaction ids SMOKE-98-02-A..D, account SMOKE-98-02), as the 95..97 smokes do.
-- Note: now() is constant inside one transaction, so exchange_closed_at = now() makes the 30-day edge exact.
-- What it proves (one token per rule):
--   lines_total / block_boundary / pickup_free_edge / precision / rules_null
--           the SQL recompute: amounts, the 15 / 16 minute boundary, a pickup at exactly its free minutes, numeric
--           precision (0.1 x 3 blocks), and every refused shape.
--   close_lines / bad_lines
--           the first close with lines stores version 1, total 150, extras version 1 and leaves the agreed price alone;
--           a wrong amount or a wrong block count is refused.
--   not_closed   a correction before CLOSE is delivered is refused.
--   deliver      CLOSE delivered closes the exchange; a plan on it answers exchange_closed.
--   correct_v2 / carve_out / resend_carve_out
--           the correction is version 2 on an update/CLOSE ledger row; the claim hands it out on the closed exchange;
--           "send again" resets the failed correction.
--   supersede_unsent / stays_closed
--           a newer correction supersedes the unsent one; delivering a correction never moves the exchange stamp.
--   window_over / window_exact / window_edge / resend_closed / resend_in_window
--           the 30-day boundary for the correction and for "send again".
--   narrow       another closed exchange hands out nothing; a CLOSE-closed exchange hands out no status row.
--   legacy       a trip closed without version rows gets a version-1 snapshot first.
--   versions_kept / agreed_untouched / grants_locked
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
  actor  text := '00000000-0000-0000-0000-000000000114';
  lines1 jsonb := '[
    {"kind":"pickup","position":null,"minutes":40,"free_minutes":15,"charged_minutes":25,"blocks":2,"rate_eur":12.5,"amount_eur":25},
    {"kind":"stop","position":1,"minutes":20,"free_minutes":0,"charged_minutes":20,"blocks":2,"rate_eur":12.5,"amount_eur":25}
  ]'::jsonb;
  bkA    uuid;
  bkB    uuid;
  bkC    uuid;
  bkD    uuid;
  x      uuid;
  j      jsonb;
  k      jsonb;
  rid    uuid;
  rid2   uuid;
  lt     timestamptz;
  closed0 timestamptz;
  n      integer;
  i      integer;
  s      text;
  t      timestamptz;
  num    numeric;
BEGIN
  -- Step 0: four throwaway GNet bookings, all pending, each with its gnet_bookings row.
  j := public.gnet_intake_new('SMOKE-98-02-A', 'SMOKE-RES-9802-A', 'PRG-SMK9802A', bk, '{}'::jsonb,
         'SMOKE-98-02', 'Smoke Account', 'REQ-9802', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkA := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-98-02-B', 'SMOKE-RES-9802-B', 'PRG-SMK9802B', bk, '{}'::jsonb,
         'SMOKE-98-02', 'Smoke Account', 'REQ-9802', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkB := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-98-02-C', 'SMOKE-RES-9802-C', 'PRG-SMK9802C', bk, '{}'::jsonb,
         'SMOKE-98-02', 'Smoke Account', 'REQ-9802', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkC := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-98-02-D', 'SMOKE-RES-9802-D', 'PRG-SMK9802D', bk, '{}'::jsonb,
         'SMOKE-98-02', 'Smoke Account', 'REQ-9802', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkD := (j ->> 'booking_id')::uuid;
  IF bkA IS NULL OR bkB IS NULL OR bkC IS NULL OR bkD IS NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_114 bookings %', j;
  END IF;
  r := r || 'bookings ';

  -- A and B: completed trips with the chain up to COMPLETE delivered (six rows each). A also has an agreed price.
  UPDATE public.gnet_bookings SET agreed_amount_eur = 100.00 WHERE booking_id = bkA;
  FOREACH x IN ARRAY ARRAY[bkA, bkB] LOOP
    PERFORM public.advance_booking_status(x, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
    PERFORM public.advance_booking_status(x, 'confirmed', 'completed', 'admin', actor, 'smoke_test', '{}'::jsonb);
    j := public.gnet_push_plan(x, 'COMPLETE', 'status', '{}'::jsonb);
    IF (j ->> 'planned')::integer <> 6 THEN RAISE EXCEPTION 'SMOKE_FAIL_114 complete_backfill % %', x, j; END IF;
    FOR i IN 1..6 LOOP
      j := public.gnet_push_claim(x, 120);
      PERFORM public.gnet_push_record((j -> 'row' ->> 'id')::uuid, 'delivered', NULL, 60, 5);
    END LOOP;
  END LOOP;
  r := r || 'chain_delivered ';

  -- Step 1 (lines_total): the recompute, called directly (the owner role may; service_role may not).
  -- block boundary: 15 minutes is one block, 16 minutes is two.
  num := public.gnet_close_lines_total(100, '[{"kind":"stop","position":1,"minutes":15,"free_minutes":0,"charged_minutes":15,"blocks":1,"rate_eur":12.5,"amount_eur":12.5}]'::jsonb);
  IF num IS DISTINCT FROM 112.5 THEN RAISE EXCEPTION 'SMOKE_FAIL_114 block_boundary 15 min total=%', num; END IF;
  num := public.gnet_close_lines_total(100, '[{"kind":"stop","position":1,"minutes":16,"free_minutes":0,"charged_minutes":16,"blocks":2,"rate_eur":12.5,"amount_eur":25}]'::jsonb);
  IF num IS DISTINCT FROM 125 THEN RAISE EXCEPTION 'SMOKE_FAIL_114 block_boundary 16 min total=%', num; END IF;
  IF public.gnet_close_lines_total(100, '[{"kind":"stop","position":1,"minutes":15,"free_minutes":0,"charged_minutes":15,"blocks":2,"rate_eur":12.5,"amount_eur":25}]'::jsonb) IS NOT NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_114 block_boundary 15 min as 2 blocks accepted';
  END IF;
  r := r || 'block_boundary ';

  -- a pickup at exactly its free minutes: 0 charged minutes, amount 0, the line is kept
  num := public.gnet_close_lines_total(100, '[{"kind":"pickup","position":null,"minutes":15,"free_minutes":15,"charged_minutes":0,"blocks":0,"rate_eur":12.5,"amount_eur":0}]'::jsonb);
  IF num IS DISTINCT FROM 100 THEN RAISE EXCEPTION 'SMOKE_FAIL_114 pickup_free_edge total=%', num; END IF;
  r := r || 'pickup_free_edge ';

  -- precision: 3 blocks at 0.10 is 0.30, in numeric
  num := public.gnet_close_lines_total(100, '[{"kind":"stop","position":2,"minutes":45,"free_minutes":0,"charged_minutes":45,"blocks":3,"rate_eur":0.1,"amount_eur":0.3}]'::jsonb);
  IF num IS DISTINCT FROM 100.30 THEN RAISE EXCEPTION 'SMOKE_FAIL_114 precision total=%', num; END IF;
  r := r || 'precision ';

  -- the shape rules answer NULL
  IF public.gnet_close_lines_total(100, '[{"kind":"stop","position":1,"minutes":20,"free_minutes":5,"charged_minutes":15,"blocks":1,"rate_eur":12.5,"amount_eur":12.5}]'::jsonb) IS NOT NULL
     OR public.gnet_close_lines_total(100, '[{"kind":"stop","position":null,"minutes":20,"free_minutes":0,"charged_minutes":20,"blocks":2,"rate_eur":12.5,"amount_eur":25}]'::jsonb) IS NOT NULL
     OR public.gnet_close_lines_total(100, '[{"kind":"stop","position":21,"minutes":20,"free_minutes":0,"charged_minutes":20,"blocks":2,"rate_eur":12.5,"amount_eur":25}]'::jsonb) IS NOT NULL
     OR public.gnet_close_lines_total(100, '[{"kind":"stop","position":1,"minutes":481,"free_minutes":0,"charged_minutes":481,"blocks":33,"rate_eur":1,"amount_eur":33}]'::jsonb) IS NOT NULL
     OR public.gnet_close_lines_total(100, '[{"kind":"pickup","position":1,"minutes":20,"free_minutes":15,"charged_minutes":5,"blocks":1,"rate_eur":12.5,"amount_eur":12.5}]'::jsonb) IS NOT NULL
     OR public.gnet_close_lines_total(100, '[{"kind":"pickup","position":null,"minutes":20,"free_minutes":241,"charged_minutes":0,"blocks":0,"rate_eur":12.5,"amount_eur":0}]'::jsonb) IS NOT NULL
     OR public.gnet_close_lines_total(100, '[{"kind":"wait","position":null,"minutes":20,"free_minutes":0,"charged_minutes":20,"blocks":2,"rate_eur":12.5,"amount_eur":25}]'::jsonb) IS NOT NULL
     OR public.gnet_close_lines_total(100, '[{"kind":"stop","position":1,"minutes":20,"free_minutes":0,"charged_minutes":20,"blocks":2,"rate_eur":-1,"amount_eur":-2}]'::jsonb) IS NOT NULL
     OR public.gnet_close_lines_total(100, '[{"kind":"stop","position":1,"minutes":15,"free_minutes":0,"charged_minutes":15,"blocks":1,"rate_eur":1,"amount_eur":1},{"kind":"stop","position":1,"minutes":15,"free_minutes":0,"charged_minutes":15,"blocks":1,"rate_eur":1,"amount_eur":1}]'::jsonb) IS NOT NULL
     OR public.gnet_close_lines_total(100, '[{"kind":"pickup","position":null,"minutes":0,"free_minutes":0,"charged_minutes":0,"blocks":0,"rate_eur":1,"amount_eur":0},{"kind":"pickup","position":null,"minutes":0,"free_minutes":0,"charged_minutes":0,"blocks":0,"rate_eur":1,"amount_eur":0}]'::jsonb) IS NOT NULL
     OR public.gnet_close_lines_total(100, '{"kind":"stop"}'::jsonb) IS NOT NULL
     OR public.gnet_close_lines_total(0, '[]'::jsonb) IS NOT NULL
     OR public.gnet_close_lines_total(NULL, '[]'::jsonb) IS NOT NULL
     OR public.gnet_close_lines_total(100001, '[]'::jsonb) IS NOT NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_114 rules_null a refused shape was accepted';
  END IF;
  r := r || 'rules_null ';
  IF public.gnet_close_lines_total(100, '[]'::jsonb) IS DISTINCT FROM 100 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_114 lines_total empty list';
  END IF;
  r := r || 'lines_total ';

  -- Step 2 (B, bad_lines): a wrong amount or a wrong block count is refused before anything is planned.
  j := public.gnet_close_trip_lines(bkB, 100, '[
    {"kind":"pickup","position":null,"minutes":40,"free_minutes":15,"charged_minutes":25,"blocks":2,"rate_eur":12.5,"amount_eur":30}
  ]'::jsonb, 'smoke');
  IF j ->> 'status' = 'refused' AND j ->> 'reason' = 'bad_lines' THEN NULL;
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 bad_lines amount %', j; END IF;
  j := public.gnet_close_trip_lines(bkB, 100, '[
    {"kind":"stop","position":1,"minutes":15,"free_minutes":0,"charged_minutes":15,"blocks":2,"rate_eur":12.5,"amount_eur":25}
  ]'::jsonb, 'smoke');
  SELECT count(*) INTO n FROM public.gnet_status_pushes WHERE booking_id = bkB AND code = 'CLOSE';
  SELECT count(*) INTO i FROM public.gnet_close_versions WHERE booking_id = bkB;
  IF j ->> 'status' = 'refused' AND j ->> 'reason' = 'bad_lines' AND n = 0 AND i = 0 THEN r := r || 'bad_lines ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 bad_lines blocks % close_rows=% versions=%', j, n, i; END IF;

  -- Step 3 (A, close_lines): base 100 + pickup 25 + stop 25 = 150; version 1; extras version 1; agreed price untouched.
  j := public.gnet_close_trip_lines(bkA, 100, lines1, 'smoke');
  SELECT closed_total_eur INTO num FROM public.gnet_bookings WHERE booking_id = bkA;
  SELECT count(*) INTO n FROM public.gnet_close_versions WHERE booking_id = bkA AND version = 1 AND total_eur = 150 AND base_eur = 100 AND created_by = 'smoke';
  SELECT gp.extras ->> 'version', gp.id INTO s, rid FROM public.gnet_status_pushes gp WHERE gp.booking_id = bkA AND gp.kind = 'status' AND gp.code = 'CLOSE' AND gp.state <> 'superseded';
  IF j ->> 'status' = 'planned' AND (j ->> 'version')::integer = 1 AND (j ->> 'closed_total_eur')::numeric = 150
     AND j -> 'correctable_until' = 'null'::jsonb AND num = 150 AND n = 1 AND s = '1'
     AND (SELECT ledger_row_id FROM public.gnet_close_versions WHERE booking_id = bkA AND version = 1) = rid
     AND (SELECT agreed_amount_eur FROM public.gnet_bookings WHERE booking_id = bkA) = 100.00 THEN
    r := r || 'close_lines ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 close_lines % total=% versions=% extras_version=%', j, num, n, s; END IF;

  j := public.gnet_close_trip_lines(bkA, 100, lines1, 'smoke');
  IF j ->> 'status' = 'refused' AND j ->> 'reason' = 'already_closing' THEN r := r || 'already_closing ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 already_closing %', j; END IF;

  -- Step 4 (not_closed): a correction while CLOSE is only planned is refused.
  j := public.gnet_close_correct(bkA, 110, lines1, 'smoke');
  IF j ->> 'status' = 'refused' AND j ->> 'reason' = 'not_closed' THEN r := r || 'not_closed ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 not_closed %', j; END IF;

  -- Step 5 (deliver): CLOSE delivered closes the exchange; a plan on it answers exchange_closed.
  j := public.gnet_push_claim(bkA, 120);
  IF j -> 'row' ->> 'code' IS DISTINCT FROM 'CLOSE' OR j -> 'row' ->> 'kind' IS DISTINCT FROM 'status' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_114 deliver_claim %', j;
  END IF;
  lt := (j -> 'row' ->> 'lease_until')::timestamptz;
  k := public.gnet_push_record((j -> 'row' ->> 'id')::uuid, 'delivered', NULL, 60, 5, lt);
  SELECT exchange_closed_code, exchange_closed_at INTO s, closed0 FROM public.gnet_bookings WHERE booking_id = bkA;
  j := public.gnet_push_plan(bkA, NULL, 'update', '{}'::jsonb);
  IF (k ->> 'closed')::boolean AND s = 'CLOSE' AND closed0 IS NOT NULL
     AND (j ->> 'planned')::integer = 0 AND j ->> 'reason' = 'exchange_closed' THEN r := r || 'deliver ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 deliver % % code=%', k, j, s; END IF;

  -- Step 6 (correct_v2, carve_out, resend_carve_out): version 2 on an update/CLOSE row, handed out on the closed
  -- exchange, failed, then reset by "send again".
  j := public.gnet_close_correct(bkA, 110, lines1, 'smoke');
  SELECT id, extras ->> 'version' INTO rid, s
    FROM public.gnet_status_pushes WHERE booking_id = bkA AND kind = 'update' AND code = 'CLOSE' AND state = 'pending';
  IF j ->> 'status' = 'planned' AND (j ->> 'version')::integer = 2 AND (j ->> 'closed_total_eur')::numeric = 160
     AND rid IS NOT NULL AND s = '2'
     AND (j ->> 'correctable_until')::timestamptz = closed0 + interval '30 days'
     AND j ->> 'watchdog_key' IS NOT NULL
     AND (SELECT closed_total_eur FROM public.gnet_bookings WHERE booking_id = bkA) = 160
     AND (SELECT ledger_row_id FROM public.gnet_close_versions WHERE booking_id = bkA AND version = 2) = rid THEN
    r := r || 'correct_v2 ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 correct_v2 % row=% version=%', j, rid, s; END IF;

  j := public.gnet_push_claim(bkA, 120);
  IF j -> 'row' ->> 'id' = rid::text AND j -> 'row' ->> 'kind' = 'update' AND j -> 'row' ->> 'code' = 'CLOSE'
     AND j -> 'row' -> 'extras' ->> 'version' = '2' AND j -> 'row' -> 'extras' ->> 'total_eur' = '160.00' THEN
    r := r || 'carve_out ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 carve_out %', j; END IF;
  lt := (j -> 'row' ->> 'lease_until')::timestamptz;
  k := public.gnet_push_record(rid, 'failed', 'smoke error', 60, 5, lt);
  SELECT state INTO s FROM public.gnet_status_pushes WHERE id = rid;
  IF k ->> 'state' IS DISTINCT FROM 'failed' OR s IS DISTINCT FROM 'failed' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_114 correct_failed % state=%', k, s;
  END IF;
  k := public.gnet_push_manual_resend(bkA);
  SELECT state INTO s FROM public.gnet_status_pushes WHERE id = rid;
  IF k ->> 'status' = 'queued' AND (k ->> 'reset')::integer = 1 AND s = 'pending' THEN r := r || 'resend_carve_out ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 resend_carve_out % state=%', k, s; END IF;

  -- Step 7 (supersede_unsent, stays_closed): version 3 supersedes the unsent version 2; the claim hands out version 3;
  -- delivering it leaves the exchange stamp where it was.
  j := public.gnet_close_correct(bkA, 120, lines1, 'smoke');
  SELECT state INTO s FROM public.gnet_status_pushes WHERE id = rid;
  SELECT id INTO rid2 FROM public.gnet_status_pushes
   WHERE booking_id = bkA AND kind = 'update' AND code = 'CLOSE' AND state = 'pending';
  IF j ->> 'status' = 'planned' AND (j ->> 'version')::integer = 3 AND s = 'superseded' AND rid2 IS NOT NULL AND rid2 <> rid THEN
    r := r || 'supersede_unsent ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 supersede_unsent % v2_state=% new=%', j, s, rid2; END IF;

  j := public.gnet_push_claim(bkA, 120);
  IF j -> 'row' ->> 'id' IS DISTINCT FROM rid2::text OR j -> 'row' -> 'extras' ->> 'version' IS DISTINCT FROM '3' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_114 claim_v3 %', j;
  END IF;
  lt := (j -> 'row' ->> 'lease_until')::timestamptz;
  k := public.gnet_push_record(rid2, 'delivered', NULL, 60, 5, lt);
  SELECT exchange_closed_code, exchange_closed_at INTO s, t FROM public.gnet_bookings WHERE booking_id = bkA;
  IF k ->> 'state' = 'delivered' AND NOT (k ->> 'closed')::boolean AND s = 'CLOSE' AND t = closed0
     AND (SELECT closed_total_eur FROM public.gnet_bookings WHERE booking_id = bkA) = 170 THEN
    r := r || 'stays_closed ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 stays_closed % code=% closed_at=% was=%', k, s, t, closed0; END IF;

  -- nothing is open any more on the closed exchange
  j := public.gnet_push_claim(bkA, 120);
  IF j ->> 'reason' IS DISTINCT FROM 'exchange_closed' OR j -> 'row' <> 'null'::jsonb THEN
    RAISE EXCEPTION 'SMOKE_FAIL_114 closed_empty %', j;
  END IF;
  r := r || 'closed_empty ';

  -- Step 8 (window): one second past 30 days is window_over and "send again" answers closed; exactly 30 days and 30
  -- days minus 5 seconds are accepted.
  UPDATE public.gnet_bookings SET exchange_closed_at = now() - interval '30 days' - interval '1 second' WHERE booking_id = bkA;
  j := public.gnet_close_correct(bkA, 130, lines1, 'smoke');
  IF j ->> 'status' = 'refused' AND j ->> 'reason' = 'window_over' THEN r := r || 'window_over ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 window_over %', j; END IF;
  k := public.gnet_push_manual_resend(bkA);
  IF k ->> 'status' = 'closed' THEN r := r || 'resend_closed ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 resend_closed %', k; END IF;
  SELECT count(*) INTO n FROM public.gnet_close_versions WHERE booking_id = bkA;
  IF n <> 3 THEN RAISE EXCEPTION 'SMOKE_FAIL_114 window_over_wrote versions=%', n; END IF;

  UPDATE public.gnet_bookings SET exchange_closed_at = now() - interval '30 days' WHERE booking_id = bkA;
  j := public.gnet_close_correct(bkA, 130, lines1, 'smoke');
  IF j ->> 'status' = 'planned' AND (j ->> 'version')::integer = 4 THEN r := r || 'window_exact ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 window_exact %', j; END IF;

  UPDATE public.gnet_bookings SET exchange_closed_at = now() - interval '30 days' + interval '5 seconds' WHERE booking_id = bkA;
  j := public.gnet_close_correct(bkA, 140, lines1, 'smoke');
  IF j ->> 'status' = 'planned' AND (j ->> 'version')::integer = 5 AND (j ->> 'closed_total_eur')::numeric = 190 THEN
    r := r || 'window_edge ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 window_edge %', j; END IF;
  k := public.gnet_push_manual_resend(bkA);
  IF k ->> 'status' = 'queued' OR k ->> 'status' = 'nothing' THEN r := r || 'resend_in_window ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 resend_in_window %', k; END IF;

  -- Step 9 (narrow): C is closed by CANCEL and carries a stray open update/CLOSE row; nothing is handed out and
  -- "send again" answers closed.
  PERFORM public.advance_booking_status(bkC, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  UPDATE public.gnet_bookings SET exchange_closed_at = now(), exchange_closed_code = 'CANCEL' WHERE booking_id = bkC;
  INSERT INTO public.gnet_status_pushes (booking_id, code, kind, state) VALUES (bkC, 'CLOSE', 'update', 'pending');
  j := public.gnet_push_claim(bkC, 120);
  k := public.gnet_push_manual_resend(bkC);
  SELECT state INTO s FROM public.gnet_status_pushes WHERE booking_id = bkC AND kind = 'update' AND code = 'CLOSE';
  IF j ->> 'reason' = 'exchange_closed' AND j -> 'row' = 'null'::jsonb AND k ->> 'status' = 'closed' AND s = 'pending' THEN
    r := r || 'narrow ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 narrow % % state=%', j, k, s; END IF;
  j := public.gnet_close_correct(bkC, 100, '[]'::jsonb, 'smoke');
  IF j ->> 'status' = 'refused' AND j ->> 'reason' = 'not_closed' THEN r := r || 'narrow_correct ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 narrow_correct %', j; END IF;

  -- Step 10 (legacy): D was closed by the Phase 97 flow (CLOSE delivered, closed_total_eur 99, no version rows) and a
  -- stray open status row sits on the closed exchange. The claim hands out no status row; the first correction writes
  -- the version-1 snapshot and then version 2, and the claim hands out the correction, not the stray status row.
  PERFORM public.advance_booking_status(bkD, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkD, 'confirmed', 'completed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  j := public.gnet_push_plan(bkD, 'CLOSE', 'status', '{"total_eur":"99.00"}'::jsonb);
  IF (j ->> 'planned')::integer <> 7 THEN RAISE EXCEPTION 'SMOKE_FAIL_114 d_plan_close %', j; END IF;
  UPDATE public.gnet_status_pushes SET state = 'delivered', delivered_at = now(), lease_until = NULL, next_attempt_at = NULL
   WHERE booking_id = bkD;
  UPDATE public.gnet_bookings
     SET exchange_closed_at = now(), exchange_closed_code = 'CLOSE', closed_total_eur = 99
   WHERE booking_id = bkD;
  INSERT INTO public.gnet_status_pushes (booking_id, code, kind, state) VALUES (bkD, 'NO_SHOW', 'status', 'pending');

  j := public.gnet_push_claim(bkD, 120);
  IF j ->> 'reason' = 'exchange_closed' AND j -> 'row' = 'null'::jsonb THEN r := r || 'closed_no_update_row ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 closed_no_update_row %', j; END IF;

  j := public.gnet_close_correct(bkD, 100, lines1, 'smoke');
  SELECT count(*) INTO n FROM public.gnet_close_versions
   WHERE booking_id = bkD AND version = 1 AND created_by = 'legacy' AND base_eur = 99 AND total_eur = 99
     AND lines = '[]'::jsonb
     AND ledger_row_id = (SELECT id FROM public.gnet_status_pushes WHERE booking_id = bkD AND kind = 'status' AND code = 'CLOSE');
  SELECT count(*) INTO i FROM public.gnet_close_versions WHERE booking_id = bkD AND version = 2 AND total_eur = 150;
  IF j ->> 'status' = 'planned' AND (j ->> 'version')::integer = 2 AND n = 1 AND i = 1 THEN r := r || 'legacy ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 legacy % snapshot=% v2=%', j, n, i; END IF;

  j := public.gnet_push_claim(bkD, 120);
  IF j -> 'row' ->> 'kind' = 'update' AND j -> 'row' ->> 'code' = 'CLOSE' THEN r := r || 'legacy_carve ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 legacy_carve %', j; END IF;

  -- Step 11: the history is kept and the agreed price was never written.
  SELECT count(*) INTO n FROM public.gnet_close_versions WHERE booking_id = bkA;
  IF n = 5 AND (SELECT max(version) FROM public.gnet_close_versions WHERE booking_id = bkA) = 5
     AND (SELECT agreed_amount_eur FROM public.gnet_bookings WHERE booking_id = bkA) = 100.00 THEN
    r := r || 'versions_kept agreed_untouched ';
  ELSE RAISE EXCEPTION 'SMOKE_FAIL_114 versions_kept versions=%', n; END IF;

  -- Step 12 (grants_locked): anon and authenticated call nothing; service_role calls the four RPCs but not the helper;
  -- the versions table is closed to the public roles.
  FOREACH s IN ARRAY ARRAY[
    'public.gnet_close_trip_lines(uuid, numeric, jsonb, text)',
    'public.gnet_close_correct(uuid, numeric, jsonb, text)',
    'public.gnet_push_claim(uuid, integer)',
    'public.gnet_push_manual_resend(uuid)'
  ] LOOP
    IF has_function_privilege('anon', s, 'EXECUTE')
       OR has_function_privilege('authenticated', s, 'EXECUTE')
       OR NOT has_function_privilege('service_role', s, 'EXECUTE') THEN
      RAISE EXCEPTION 'SMOKE_FAIL_114 grants_locked %', s;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.gnet_close_lines_total(numeric, jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.gnet_close_lines_total(numeric, jsonb)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.gnet_close_lines_total(numeric, jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'SMOKE_FAIL_114 grants_locked helper callable';
  END IF;
  IF has_table_privilege('anon', 'public.gnet_close_versions', 'SELECT')
     OR has_table_privilege('authenticated', 'public.gnet_close_versions', 'SELECT')
     OR has_table_privilege('anon', 'public.gnet_close_versions', 'INSERT')
     OR has_table_privilege('authenticated', 'public.gnet_close_versions', 'INSERT') THEN
    RAISE EXCEPTION 'SMOKE_FAIL_114 grants_locked versions table open';
  END IF;
  r := r || 'grants_locked ';

  -- Step 13: roll everything back.
  RAISE EXCEPTION 'SMOKE_OK_114 %', r;
END $$;
