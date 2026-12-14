-- Rolled-back smoke of migrations 104 and 105 (Phase 95, plan 95-01).
-- Run by the orchestrator through the Supabase MCP AFTER 104 and 105 are applied (plan 95-07).
-- Leaves nothing behind: the block ends in RAISE EXCEPTION, which rolls back every row it wrote
-- (bookings, gnet_bookings, gnet_partners, integration_outbox). Any failed check raises
-- SMOKE_FAIL_105 <step> instead of SMOKE_OK_105.
-- Success looks like an error whose message starts with: SMOKE_OK_105
DO $$
DECLARE
  r        text := '';
  bk       jsonb := jsonb_build_object(
    'trip_type', 'transfer', 'passengers', 2, 'luggage', 1,
    'pickup_date', '2099-01-01', 'pickup_time', '10:00',
    'origin_address', 'Smoke A', 'destination_address', 'Smoke B',
    'client_first_name', 'Smoke', 'client_last_name', 'Test',
    'client_email', 'smoke@example.invalid', 'client_phone', '+420000000000'
  );
  a1       jsonb;  -- SMOKE-95-A, first call
  a2       jsonb;  -- SMOKE-95-A, replay
  lower_a  jsonb;  -- SMOKE-95-a, case differs
  b1       jsonb;  -- SMOKE-95-B, other account
  c1       jsonb;  -- SMOKE-95-C, blank account
  d1       jsonb;  -- SMOKE-95-D, reservation number of SMOKE-95-A
  applied  text;   -- gnet_apply_price answer
  svc_id   uuid;
  n        integer;
BEGIN
  -- Test 1: first NEW creates the booking and a to_review partner for an unknown account.
  a1 := public.gnet_intake_new('SMOKE-95-A', 'SMOKE-RES-A', 'PRG-SMK95A', bk, '{}'::jsonb,
          'SMOKE-ACC-1', 'Smoke Account One', 'REQ-1', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  IF a1 ->> 'status' = 'created' AND (a1 ->> 'partner_created')::boolean THEN
    r := r || 'created_partner_created ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_105 first_call %', a1;
  END IF;

  IF (SELECT review_state || '/' || source FROM public.gnet_partners WHERE id = (a1 ->> 'partner_id')::uuid) = 'to_review/auto' THEN
    r := r || 'partner_to_review_auto ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_105 partner_state';
  END IF;

  -- Test 2: replay of the same transaction id returns the first booking, adds no row.
  a2 := public.gnet_intake_new('SMOKE-95-A', 'SMOKE-RES-A', 'PRG-SMK95A-2', bk, '{}'::jsonb,
          'SMOKE-ACC-1', 'Smoke Account One', 'REQ-1', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  IF a2 ->> 'status' = 'duplicate'
     AND a2 ->> 'booking_id' = a1 ->> 'booking_id'
     AND a2 ->> 'booking_reference' = 'PRG-SMK95A' THEN
    r := r || 'duplicate_same_booking ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_105 duplicate %', a2;
  END IF;

  SELECT count(*) INTO n FROM public.bookings WHERE booking_reference IN ('PRG-SMK95A', 'PRG-SMK95A-2');
  IF n = 1 THEN r := r || 'one_booking_row '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_105 booking_rows=%', n; END IF;

  -- Test 3: the transaction id is byte-exact, so a different case is a second transaction.
  -- It also reuses SMOKE-ACC-1: the partner already exists, so partner_created is false.
  lower_a := public.gnet_intake_new('SMOKE-95-a', 'SMOKE-RES-Aa', 'PRG-SMK95AA', bk, '{}'::jsonb,
          'SMOKE-ACC-1', 'Smoke Account One', 'REQ-1', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  IF lower_a ->> 'status' = 'created'
     AND lower_a ->> 'booking_id' <> a1 ->> 'booking_id'
     AND NOT (lower_a ->> 'partner_created')::boolean
     AND lower_a ->> 'partner_id' = a1 ->> 'partner_id' THEN
    r := r || 'byte_exact_key_second_tx_same_partner ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_105 byte_exact %', lower_a;
  END IF;

  -- Test 4: a second account number resolves to a second partner.
  b1 := public.gnet_intake_new('SMOKE-95-B', 'SMOKE-RES-B', 'PRG-SMK95B', bk, '{}'::jsonb,
          'SMOKE-ACC-2', NULL, 'REQ-2', 'SEDAN_LUX', 'first_class', true, 'Europe/Prague', 'default');
  IF b1 ->> 'status' = 'created' AND b1 ->> 'partner_id' <> a1 ->> 'partner_id' THEN
    r := r || 'two_accounts_two_partners ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_105 second_partner %', b1;
  END IF;

  -- Test 5: a blank account lands on the one service record, which is not re-created.
  SELECT id INTO svc_id FROM public.gnet_partners WHERE account_number IS NULL;
  c1 := public.gnet_intake_new('SMOKE-95-C', 'SMOKE-RES-C', 'PRG-SMK95C', bk, '{}'::jsonb,
          '   ', NULL, NULL, 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  IF c1 ->> 'status' = 'created'
     AND c1 ->> 'partner_id' = svc_id::text
     AND NOT (c1 ->> 'partner_created')::boolean THEN
    r := r || 'blank_account_service_record ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_105 service_record %', c1;
  END IF;

  SELECT count(*) INTO n FROM public.gnet_partners WHERE account_number IS NULL;
  IF n = 1 THEN r := r || 'one_service_record '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_105 service_records=%', n; END IF;

  -- Test 6: the gnet.price job is pending in the outbox for the first booking.
  IF EXISTS (
    SELECT 1 FROM public.integration_outbox
     WHERE idempotency_key = 'gnet.price:' || (a1 ->> 'booking_id')
       AND event_type = 'gnet.price' AND aggregate_type = 'booking' AND status = 'pending'
  ) THEN
    r := r || 'outbox_pending ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_105 outbox_row';
  END IF;

  -- Test 7: the bookings row is unpriced, pending and from GNet.
  IF EXISTS (
    SELECT 1 FROM public.bookings
     WHERE id = (a1 ->> 'booking_id')::uuid
       AND amount_eur IS NULL AND amount_czk = 0 AND distance_km IS NULL
       AND status = 'pending' AND booking_source = 'gnet'
  ) THEN
    r := r || 'booking_unpriced_pending ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_105 booking_row';
  END IF;

  -- Test 8: the vehicle-type table holds the 12 retired-map rows, 3 of them exact.
  SELECT count(*) INTO n FROM public.gnet_vehicle_types;
  IF n = 12 THEN r := r || 'vehicle_types_12 '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_105 vehicle_types=%', n; END IF;
  SELECT count(*) INTO n FROM public.gnet_vehicle_types WHERE is_exact;
  IF n = 3 THEN r := r || 'vehicle_types_exact_3 '; ELSE RAISE EXCEPTION 'SMOKE_FAIL_105 exact_types=%', n; END IF;

  -- Test 9: gnet_find_booking finds the first booking and answers NULL for an unknown transaction.
  IF (public.gnet_find_booking('SMOKE-95-A') ->> 'booking_id') = a1 ->> 'booking_id' THEN
    r := r || 'find_booking_hit ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_105 find_hit';
  END IF;
  IF public.gnet_find_booking('SMOKE-95-NONE') IS NULL THEN
    r := r || 'find_booking_miss_null ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_105 find_miss';
  END IF;

  -- Test 10: gnet_apply_price writes the price on an open booking without an agreed amount ...
  -- The call and the read-back are separate statements: sub-selects in the same expression as the call
  -- would read the snapshot taken before the function wrote.
  applied := public.gnet_apply_price((a1 ->> 'booking_id')::uuid, 12.5, 120, 3000);
  IF applied = 'applied'
     AND (SELECT amount_eur FROM public.bookings WHERE id = (a1 ->> 'booking_id')::uuid) = 120
     AND (SELECT price_calc_state FROM public.gnet_bookings WHERE booking_id = (a1 ->> 'booking_id')::uuid) = 'done' THEN
    r := r || 'price_applied ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_105 price_applied';
  END IF;

  -- ... and leaves a booking with an agreed amount alone.
  UPDATE public.gnet_bookings SET agreed_amount_eur = 100 WHERE booking_id = (b1 ->> 'booking_id')::uuid;
  applied := public.gnet_apply_price((b1 ->> 'booking_id')::uuid, 12.5, 120, 3000);
  IF applied = 'skipped'
     AND (SELECT amount_eur FROM public.bookings WHERE id = (b1 ->> 'booking_id')::uuid) IS NULL THEN
    r := r || 'agreed_price_skipped ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_105 agreed_skipped';
  END IF;

  -- Test 11: a different transaction id with the reservation number of SMOKE-95-A is a res_no conflict, no row left.
  d1 := public.gnet_intake_new('SMOKE-95-D', 'SMOKE-RES-A', 'PRG-SMK95D', bk, '{}'::jsonb,
       'SMOKE-ACC-1', 'Smoke Account One', 'REQ-1', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  IF d1 ->> 'status' = 'res_no_conflict'
     AND NOT EXISTS (SELECT 1 FROM public.bookings WHERE booking_reference = 'PRG-SMK95D') THEN
    r := r || 'res_no_conflict ';
  ELSE
    RAISE EXCEPTION 'SMOKE_FAIL_105 res_no_conflict';
  END IF;

  RAISE EXCEPTION 'SMOKE_OK_105 %', r;
END $$;
