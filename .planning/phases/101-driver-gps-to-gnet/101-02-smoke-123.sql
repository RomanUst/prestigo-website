-- Rolled-back smoke of migration 123 (Phase 101, plan 101-02).
-- Run by plan 101-11 on the live database, AFTER migrations 116, 117, 121, 122 and 123 are applied.
-- Leaves nothing behind: the block ends in RAISE EXCEPTION, which rolls back every row it wrote (partners, bookings,
-- gnet_bookings, ledger rows, drivers, driver_assignments, status log, outbox rows) and every queued pg_net call,
-- calendar calls included.
-- Any failed check raises SMOKE_FAIL_123 <token> instead of SMOKE_OK_123 (the fixtures: SMOKE_FAIL_123 setup).
-- Success looks like an error whose message starts with: SMOKE_OK_123
-- No real reference, name or phone: Smoke / Test / +999000000000 / example.invalid only. Throwaway GNet bookings are made
-- through gnet_intake_new (transaction ids SMOKE-101-02-A, -N, -W; account SMOKE-101-02-R), as the 95..99 smokes do.
-- It changes a throwaway assignment's status and release stamp, which wakes the calendar trigger for throwaway rows only.
-- One transaction: now() is constant, so nothing here waits and no check compares two times.
-- What it proves (one token per rule):
--   columns_present        the nine gps_ columns with their types and the three named constraints
--   bad_kind               a kind outside the three, and NULL, are refused bad_kind
--   unknown_token          a random trip token is refused not_driver
--   declined_refused       a declined assignment is refused not_driver
--   released_refused       a released assignment is refused not_driver
--   replaced_driver_refused
--                          the booking's driver is another one: refused not_driver
--   no_booking_refused     an assignment without a booking is refused not_driver. When booking_id is NOT NULL on this
--                          database the case cannot exist and the token is appended without the update
--   not_gnet_closed        a site booking in en_route answers closed not_gnet
--   no_gnet_row_closed     a GNet booking without a GNet row answers closed exchange_closed
--   two_gnet_rows_closed   a booking with two GNet rows answers closed exchange_closed
--   exchange_closed        a closed exchange answers closed exchange_closed
--   before_en_route_closed status assigned answers closed outside_window
--   en_route_pending_wait  EN_ROUTE planned but not delivered answers wait en_route_pending and stamps nothing
--   phone_state_noted_while_pending
--                          "permission refused" is noted while EN_ROUTE is pending; no position stamp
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
  actor  text := '00000000-0000-0000-0000-000000000101';
  bkA    uuid;
  bkS    uuid;
  bkN    uuid;
  bkW    uuid;
  drv1   uuid;
  drv2   uuid;
  asgA   uuid;
  tokA   uuid;
  tokS   uuid;
  tokN   uuid;
  tokW   uuid;
  j      jsonb;
  m      public.driver_assignments%ROWTYPE;
  n      integer;
  n2     integer;
  s      text;
BEGIN
  -- Fixtures. A: the GNet reservation of every positive step. N and W are two more GNet reservations; the one GNet row
  -- of N then moves to W, so N has none and W has two. S: a site booking. Nothing here is test.
  j := public.gnet_intake_new('SMOKE-101-02-A', 'SMOKE-RES-101-02-A', 'PRG-SMK101A', bk, '{}'::jsonb,
         'SMOKE-101-02-R', 'Smoke Account', 'REQ-101-02', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkA := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-101-02-N', 'SMOKE-RES-101-02-N', 'PRG-SMK101N', bk, '{}'::jsonb,
         'SMOKE-101-02-R', 'Smoke Account', 'REQ-101-02', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkN := (j ->> 'booking_id')::uuid;
  j := public.gnet_intake_new('SMOKE-101-02-W', 'SMOKE-RES-101-02-W', 'PRG-SMK101W', bk, '{}'::jsonb,
         'SMOKE-101-02-R', 'Smoke Account', 'REQ-101-02', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkW := (j ->> 'booking_id')::uuid;
  UPDATE public.gnet_bookings g SET booking_id = bkW WHERE g.booking_id = bkN;

  INSERT INTO public.bookings (
    booking_reference, booking_type, status, leg, trip_type, booking_source,
    passengers, luggage, pickup_date, pickup_time, vehicle_class, amount_eur, amount_czk,
    origin_address, destination_address, client_first_name, client_last_name, client_email, client_phone
  )
  VALUES (
    'PRG-SMK101S', 'confirmed', 'pending', 'outbound', 'transfer', 'manual',
    2, 1, '2099-01-01', '10:00', 'business', 0, 0,
    'Smoke A', 'Smoke B', 'Smoke', 'Test', 'smoke@example.invalid', '+999000000000'
  )
  RETURNING id INTO bkS;
  IF bkA IS NULL OR bkN IS NULL OR bkW IS NULL OR bkS IS NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 setup bookings %', j;
  END IF;

  INSERT INTO public.drivers (name, email, phone)
    VALUES ('Smoke Driver One', 'smoke-one-101-02@example.invalid', '+999000000000') RETURNING id INTO drv1;
  INSERT INTO public.drivers (name, email, phone)
    VALUES ('Smoke Driver Two', 'smoke-two-101-02@example.invalid', '+999000000000') RETURNING id INTO drv2;

  -- A: confirmed, then assigned to drv1. S: en_route with drv1. N and W: drv1.
  PERFORM public.advance_booking_status(bkA, 'pending', 'confirmed', 'admin', actor, 'smoke_test', '{}'::jsonb);
  PERFORM public.advance_booking_status(bkA, 'confirmed', 'assigned', 'admin', actor, 'smoke_test',
            jsonb_build_object('driver_id', drv1));
  PERFORM public.advance_booking_status(bkS, 'pending', 'en_route', 'admin', actor, 'smoke_test',
            jsonb_build_object('driver_id', drv1));
  UPDATE public.bookings b SET driver_id = drv1 WHERE b.id IN (bkN, bkW);

  -- One assignment per booking; later steps change it and set it back.
  INSERT INTO public.driver_assignments (booking_id, driver_id, status)
    VALUES (bkA, drv1, 'accepted') RETURNING id, trip_token INTO asgA, tokA;
  INSERT INTO public.driver_assignments (booking_id, driver_id, status)
    VALUES (bkS, drv1, 'accepted') RETURNING trip_token INTO tokS;
  INSERT INTO public.driver_assignments (booking_id, driver_id, status)
    VALUES (bkN, drv1, 'accepted') RETURNING trip_token INTO tokN;
  INSERT INTO public.driver_assignments (booking_id, driver_id, status)
    VALUES (bkW, drv1, 'accepted') RETURNING trip_token INTO tokW;
  IF tokA IS NULL OR tokS IS NULL OR tokN IS NULL OR tokW IS NULL
     OR (SELECT b.status FROM public.bookings b WHERE b.id = bkA) IS DISTINCT FROM 'assigned'
     OR (SELECT b.status FROM public.bookings b WHERE b.id = bkS) IS DISTINCT FROM 'en_route' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 setup assignments and statuses';
  END IF;

  -- Step: columns_present.
  SELECT count(*) INTO n FROM information_schema.columns c
   WHERE c.table_schema = 'public' AND c.table_name = 'driver_assignments'
     AND (c.column_name::text, c.data_type::text) IN (
       ('gps_last_received_at', 'timestamp with time zone'),
       ('gps_last_delivered_at', 'timestamp with time zone'),
       ('gps_first_delivered_at', 'timestamp with time zone'),
       ('gps_delivered_count', 'integer'),
       ('gps_last_error', 'text'),
       ('gps_last_error_at', 'timestamp with time zone'),
       ('gps_first_refused_at', 'timestamp with time zone'),
       ('gps_phone_state', 'text'),
       ('gps_phone_state_at', 'timestamp with time zone')
     );
  SELECT count(*) INTO n2 FROM pg_constraint k
   WHERE k.conrelid = 'public.driver_assignments'::regclass AND k.contype = 'c'
     AND k.conname IN ('driver_assignments_gps_delivered_count_check',
                       'driver_assignments_gps_last_error_check',
                       'driver_assignments_gps_phone_state_check');
  IF n <> 9 OR n2 <> 3 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 columns_present columns=% constraints=%', n, n2;
  END IF;
  r := r || 'columns_present ';

  -- Step: bad_kind.
  j := public.driver_position_report(tokA, 'arrive');
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'bad_kind' OR j ? 'transaction_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 bad_kind answer %', j;
  END IF;
  j := public.driver_position_report(tokA, NULL);
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'bad_kind' OR j ? 'transaction_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 bad_kind null answer %', j;
  END IF;
  r := r || 'bad_kind ';

  -- Step: unknown_token.
  j := public.driver_position_report(gen_random_uuid(), 'position');
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'not_driver' OR j ? 'transaction_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 unknown_token answer %', j;
  END IF;
  r := r || 'unknown_token ';

  -- Step: declined_refused.
  UPDATE public.driver_assignments a SET status = 'declined' WHERE a.id = asgA;
  j := public.driver_position_report(tokA, 'position');
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'not_driver' OR j ? 'transaction_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 declined_refused answer %', j;
  END IF;
  UPDATE public.driver_assignments a SET status = 'accepted' WHERE a.id = asgA;
  r := r || 'declined_refused ';

  -- Step: released_refused.
  UPDATE public.driver_assignments a SET released_at = now() WHERE a.id = asgA;
  j := public.driver_position_report(tokA, 'position');
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'not_driver' OR j ? 'transaction_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 released_refused answer %', j;
  END IF;
  UPDATE public.driver_assignments a SET released_at = NULL WHERE a.id = asgA;
  r := r || 'released_refused ';

  -- Step: replaced_driver_refused.
  UPDATE public.bookings b SET driver_id = drv2 WHERE b.id = bkA;
  j := public.driver_position_report(tokA, 'position');
  IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'not_driver' OR j ? 'transaction_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 replaced_driver_refused answer %', j;
  END IF;
  UPDATE public.bookings b SET driver_id = drv1 WHERE b.id = bkA;
  r := r || 'replaced_driver_refused ';

  -- Step: no_booking_refused. The base table has no migration file, so the nullability is read, not assumed.
  SELECT c.is_nullable::text INTO s FROM information_schema.columns c
   WHERE c.table_schema = 'public' AND c.table_name = 'driver_assignments' AND c.column_name = 'booking_id';
  IF s IS NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 no_booking_refused no booking_id column';
  END IF;
  IF s = 'YES' THEN
    UPDATE public.driver_assignments a SET booking_id = NULL WHERE a.id = asgA;
    j := public.driver_position_report(tokA, 'position');
    IF j ->> 'status' IS DISTINCT FROM 'refused' OR j ->> 'reason' IS DISTINCT FROM 'not_driver' OR j ? 'transaction_id' THEN
      RAISE EXCEPTION 'SMOKE_FAIL_123 no_booking_refused answer %', j;
    END IF;
    UPDATE public.driver_assignments a SET booking_id = bkA WHERE a.id = asgA;
  END IF;
  r := r || 'no_booking_refused ';

  -- Step: not_gnet_closed. S is en_route, so only its source can be the reason.
  j := public.driver_position_report(tokS, 'position');
  IF j ->> 'status' IS DISTINCT FROM 'closed' OR j ->> 'reason' IS DISTINCT FROM 'not_gnet' OR j ? 'transaction_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 not_gnet_closed answer %', j;
  END IF;
  r := r || 'not_gnet_closed ';

  -- Step: no_gnet_row_closed.
  SELECT count(*) INTO n FROM public.gnet_bookings g WHERE g.booking_id = bkN;
  j := public.driver_position_report(tokN, 'position');
  IF n <> 0 OR j ->> 'status' IS DISTINCT FROM 'closed' OR j ->> 'reason' IS DISTINCT FROM 'exchange_closed'
     OR j ? 'transaction_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 no_gnet_row_closed rows=% answer %', n, j;
  END IF;
  r := r || 'no_gnet_row_closed ';

  -- Step: two_gnet_rows_closed.
  SELECT count(*) INTO n FROM public.gnet_bookings g WHERE g.booking_id = bkW;
  j := public.driver_position_report(tokW, 'position');
  IF n <> 2 OR j ->> 'status' IS DISTINCT FROM 'closed' OR j ->> 'reason' IS DISTINCT FROM 'exchange_closed'
     OR j ? 'transaction_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 two_gnet_rows_closed rows=% answer %', n, j;
  END IF;
  r := r || 'two_gnet_rows_closed ';

  -- Step: exchange_closed. A has exactly one GNet row; it is closed and opened again.
  SELECT count(*) INTO n FROM public.gnet_bookings g WHERE g.booking_id = bkA;
  UPDATE public.gnet_bookings g SET exchange_closed_at = now(), exchange_closed_code = 'PARTNER_CANCEL'
   WHERE g.booking_id = bkA;
  j := public.driver_position_report(tokA, 'position');
  IF n <> 1 OR j ->> 'status' IS DISTINCT FROM 'closed' OR j ->> 'reason' IS DISTINCT FROM 'exchange_closed'
     OR j ? 'transaction_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 exchange_closed rows=% answer %', n, j;
  END IF;
  UPDATE public.gnet_bookings g SET exchange_closed_at = NULL, exchange_closed_code = NULL WHERE g.booking_id = bkA;
  r := r || 'exchange_closed ';

  -- Step: before_en_route_closed.
  j := public.driver_position_report(tokA, 'position');
  IF j ->> 'status' IS DISTINCT FROM 'closed' OR j ->> 'reason' IS DISTINCT FROM 'outside_window' OR j ? 'transaction_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 before_en_route_closed answer %', j;
  END IF;
  r := r || 'before_en_route_closed ';

  -- Step: en_route_pending_wait. The earlier codes are delivered; they must not close the window.
  PERFORM public.advance_booking_status(bkA, 'assigned', 'en_route', 'admin', actor, 'smoke_test', '{}'::jsonb);
  INSERT INTO public.gnet_status_pushes (booking_id, code, state, delivered_at)
    VALUES (bkA, 'CONFIRMED', 'delivered', now()), (bkA, 'ASSIGNED', 'delivered', now());
  INSERT INTO public.gnet_status_pushes (booking_id, code) VALUES (bkA, 'EN_ROUTE');
  j := public.driver_position_report(tokA, 'position');
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
  IF j ->> 'status' IS DISTINCT FROM 'wait' OR j ->> 'reason' IS DISTINCT FROM 'en_route_pending'
     OR j ? 'transaction_id' OR m.gps_last_received_at IS NOT NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 en_route_pending_wait answer % stamp=%', j, m.gps_last_received_at;
  END IF;
  r := r || 'en_route_pending_wait ';

  -- Step: phone_state_noted_while_pending.
  j := public.driver_position_report(tokA, 'denied');
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
  IF j ->> 'status' IS DISTINCT FROM 'noted' OR j ? 'transaction_id'
     OR m.gps_phone_state IS DISTINCT FROM 'denied' OR m.gps_phone_state_at IS NULL
     OR m.gps_last_received_at IS NOT NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 phone_state_noted_while_pending answer % state=% stamp=%',
      j, m.gps_phone_state, m.gps_last_received_at;
  END IF;
  r := r || 'phone_state_noted_while_pending ';

  -- Roll everything back.
  RAISE EXCEPTION 'SMOKE_OK_123 %', r;
END $$;
