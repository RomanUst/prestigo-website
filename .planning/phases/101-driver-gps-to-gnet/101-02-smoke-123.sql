-- Rolled-back smoke of migration 123 (Phase 101, plans 101-02 and 101-15).
-- Run by plan 101-11 on the live database, AFTER migrations 116, 117, 121, 122 and 123 are applied.
-- Leaves nothing behind: the block ends in RAISE EXCEPTION, which rolls back every row it wrote (partners, bookings,
-- gnet_bookings, ledger rows, drivers, driver_assignments, status log, outbox rows) and every queued pg_net call,
-- calendar calls included.
-- Any failed check raises SMOKE_FAIL_123 <token> instead of SMOKE_OK_123 (the fixtures: SMOKE_FAIL_123 setup).
-- Success looks like an error whose message starts with: SMOKE_OK_123
-- No real reference, name or phone: Smoke / Test / +999000000000 / example.invalid only. Throwaway GNet bookings are made
-- through gnet_intake_new (transaction ids SMOKE-101-02-A, -N, -W, -T; accounts SMOKE-101-02-R and SMOKE-101-02-T), as
-- the 95..99 smokes do. No existing sender is switched: the test sender is a throwaway one, flagged when it is created.
-- It changes a throwaway assignment's status and release stamp, which wakes the calendar trigger for throwaway rows only.
-- One transaction: now() is constant, so nothing here waits and no check compares two times.
-- What it proves (one token per rule):
--   columns_present        the ten gps_ columns with their types and the three named constraints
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
--   accepted_first         with EN_ROUTE delivered a position is accepted with the ids, the transaction id and
--                          renew_allowed true; the stamp is set and the phone state reads sharing
--   paced_second           the same call again waits, paced
--   paced_inside_floor     a stamp 9 seconds old still waits
--   accepted_after_backdate
--                          a stamp 11 seconds old is accepted
--   on_location_accepted   status on_location is inside the window
--   phone_state_noted      "no position" is noted; the next accepted position reads sharing again
--   result_delivered_first the first delivery answers first_delivered true and sets both stamps
--   result_delivered_counts
--                          the second one is counted and is not first
--   result_refused_first   the first 4xx answers first_refused true and is stored
--   result_refused_once    the next 4xx is stored and is not first
--   slot_busy_not_refused  a slot collision is no refusal
--   bad_error_code         a free text and a missing code are stored as unknown
--   renew_cooldown         a 401 starts a pause of 15 minutes; later codes are stored in turn and leave the pause as it
--                          is; renew_allowed is false
--   pause_not_extended     a further 401 inside a running pause is stored and does not move its end
--   renew_after_pause      after the end of the pause a renewal is allowed, and the next 401 starts a new pause
--   result_delivered_with_401
--                          a delivery that needed a sign-in is counted and starts the same pause; a 403 inside it is
--                          stored as the last error
--   result_unknown_assignment
--                          an unknown assignment answers not_found; a NULL outcome writes nothing
--   test_trip_accepted     a test reservation with a test driver is accepted like a real one (D-32)
--   later_planned_closed   PASSENGER_ON_BOARD planned closes the window
--   status_moved_back_still_closed
--                          the booking reaches on_board (asserted) and moves back to en_route: still closed (D-11)
--   superseded_later_still_closed
--                          the later row superseded: still closed
--   no_trigger_on_gps      no trigger of driver_assignments watches a gps_ column, so a position wakes nothing
--   grants                 anon and authenticated execute neither function; service_role executes both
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
  bkT    uuid;
  drv1   uuid;
  drv2   uuid;
  drvT   uuid;
  asgA   uuid;
  asgT   uuid;
  tokA   uuid;
  tokS   uuid;
  tokN   uuid;
  tokW   uuid;
  tokT   uuid;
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
    VALUES ('Smoke Driver One', 'smoke-one-101-02@example.invalid', '+999000000021') RETURNING id INTO drv1;
  INSERT INTO public.drivers (name, email, phone)
    VALUES ('Smoke Driver Two', 'smoke-two-101-02@example.invalid', '+999000000022') RETURNING id INTO drv2;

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
       ('gps_phone_state_at', 'timestamp with time zone'),
       ('gps_renew_paused_until', 'timestamp with time zone')
     );
  SELECT count(*) INTO n2 FROM pg_constraint k
   WHERE k.conrelid = 'public.driver_assignments'::regclass AND k.contype = 'c'
     AND k.conname IN ('driver_assignments_gps_delivered_count_check',
                       'driver_assignments_gps_last_error_check',
                       'driver_assignments_gps_phone_state_check');
  IF n <> 10 OR n2 <> 3 THEN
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

  -- Second pair (D-32): a test driver and the test reservation T of a second sender that is flagged from the start. The
  -- stamp trigger of migration 121 marks T when its GNet row is inserted. The first sender is never switched.
  INSERT INTO public.gnet_partners (account_number, name, source, is_test)
    VALUES ('SMOKE-101-02-T', 'Smoke Test Account', 'admin', true);
  j := public.gnet_intake_new('SMOKE-101-02-T', 'SMOKE-RES-101-02-T', 'PRG-SMK101T', bk, '{}'::jsonb,
         'SMOKE-101-02-T', 'Smoke Test Account', 'REQ-101-02', 'SEDAN', 'business', true, 'Europe/Prague', 'default');
  bkT := (j ->> 'booking_id')::uuid;
  IF bkT IS NULL
     OR (SELECT b.is_test FROM public.bookings b WHERE b.id = bkT) IS DISTINCT FROM true
     OR (SELECT b.is_test FROM public.bookings b WHERE b.id = bkA) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 setup test reservation %', j;
  END IF;
  INSERT INTO public.drivers (name, email, phone, is_test)
    VALUES ('Smoke Driver Test', 'smoke-test-101-02@example.invalid', '+999000000023', true) RETURNING id INTO drvT;
  PERFORM public.advance_booking_status(bkT, 'pending', 'en_route', 'admin', actor, 'smoke_test',
            jsonb_build_object('driver_id', drvT));
  INSERT INTO public.driver_assignments (booking_id, driver_id, status)
    VALUES (bkT, drvT, 'accepted') RETURNING id, trip_token INTO asgT, tokT;
  INSERT INTO public.gnet_status_pushes (booking_id, code, state, delivered_at)
    VALUES (bkT, 'EN_ROUTE', 'delivered', now());

  -- Step: accepted_first. EN_ROUTE of A reaches GNet.
  UPDATE public.gnet_status_pushes s SET state = 'delivered', delivered_at = now()
   WHERE s.booking_id = bkA AND s.kind = 'status' AND s.code = 'EN_ROUTE';
  j := public.driver_position_report(tokA, 'position');
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
  IF j ->> 'status' IS DISTINCT FROM 'accepted'
     OR (j ->> 'assignment_id')::uuid IS DISTINCT FROM asgA
     OR (j ->> 'booking_id')::uuid IS DISTINCT FROM bkA
     OR j ->> 'transaction_id' IS DISTINCT FROM 'SMOKE-101-02-A'
     OR (j ->> 'renew_allowed')::boolean IS DISTINCT FROM true
     OR m.gps_last_received_at IS NULL OR m.gps_phone_state IS DISTINCT FROM 'sharing' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 accepted_first answer % state=%', j, m.gps_phone_state;
  END IF;
  r := r || 'accepted_first ';

  -- Step: paced_second. now() has not moved.
  j := public.driver_position_report(tokA, 'position');
  IF j ->> 'status' IS DISTINCT FROM 'wait' OR j ->> 'reason' IS DISTINCT FROM 'paced' OR j ? 'transaction_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 paced_second answer %', j;
  END IF;
  r := r || 'paced_second ';

  -- Step: paced_inside_floor.
  UPDATE public.driver_assignments a SET gps_last_received_at = now() - interval '9 seconds' WHERE a.id = asgA;
  j := public.driver_position_report(tokA, 'position');
  IF j ->> 'status' IS DISTINCT FROM 'wait' OR j ->> 'reason' IS DISTINCT FROM 'paced' OR j ? 'transaction_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 paced_inside_floor answer %', j;
  END IF;
  r := r || 'paced_inside_floor ';

  -- Step: accepted_after_backdate.
  UPDATE public.driver_assignments a SET gps_last_received_at = now() - interval '11 seconds' WHERE a.id = asgA;
  j := public.driver_position_report(tokA, 'position');
  IF j ->> 'status' IS DISTINCT FROM 'accepted' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 accepted_after_backdate answer %', j;
  END IF;
  r := r || 'accepted_after_backdate ';

  -- Step: on_location_accepted. The planned ON_LOCATION code does not close the window.
  PERFORM public.advance_booking_status(bkA, 'en_route', 'on_location', 'admin', actor, 'smoke_test', '{}'::jsonb);
  INSERT INTO public.gnet_status_pushes (booking_id, code) VALUES (bkA, 'ON_LOCATION');
  UPDATE public.driver_assignments a SET gps_last_received_at = now() - interval '11 seconds' WHERE a.id = asgA;
  j := public.driver_position_report(tokA, 'position');
  IF (SELECT b.status FROM public.bookings b WHERE b.id = bkA) IS DISTINCT FROM 'on_location'
     OR j ->> 'status' IS DISTINCT FROM 'accepted' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 on_location_accepted answer %', j;
  END IF;
  r := r || 'on_location_accepted ';

  -- Step: phone_state_noted.
  j := public.driver_position_report(tokA, 'unavailable');
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
  IF j ->> 'status' IS DISTINCT FROM 'noted' OR m.gps_phone_state IS DISTINCT FROM 'unavailable' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 phone_state_noted answer % state=%', j, m.gps_phone_state;
  END IF;
  UPDATE public.driver_assignments a SET gps_last_received_at = now() - interval '11 seconds' WHERE a.id = asgA;
  j := public.driver_position_report(tokA, 'position');
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
  IF j ->> 'status' IS DISTINCT FROM 'accepted' OR m.gps_phone_state IS DISTINCT FROM 'sharing' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 phone_state_noted sharing again % state=%', j, m.gps_phone_state;
  END IF;
  r := r || 'phone_state_noted ';

  -- Step: result_delivered_first.
  j := public.driver_position_result(asgA, true, NULL);
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
  IF j ->> 'status' IS DISTINCT FROM 'recorded'
     OR (j ->> 'first_delivered')::boolean IS DISTINCT FROM true
     OR (j ->> 'first_refused')::boolean IS DISTINCT FROM false
     OR m.gps_delivered_count IS DISTINCT FROM 1
     OR m.gps_last_delivered_at IS NULL OR m.gps_first_delivered_at IS NULL OR m.gps_last_error IS NOT NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 result_delivered_first answer % count=% error=%',
      j, m.gps_delivered_count, m.gps_last_error;
  END IF;
  r := r || 'result_delivered_first ';

  -- Step: result_delivered_counts.
  j := public.driver_position_result(asgA, true, NULL);
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
  IF (j ->> 'first_delivered')::boolean IS DISTINCT FROM false
     OR m.gps_delivered_count IS DISTINCT FROM 2 OR m.gps_first_delivered_at IS NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 result_delivered_counts answer % count=%', j, m.gps_delivered_count;
  END IF;
  r := r || 'result_delivered_counts ';

  -- Step: result_refused_first.
  j := public.driver_position_result(asgA, false, 'http_403');
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
  IF (j ->> 'first_refused')::boolean IS DISTINCT FROM true
     OR (j ->> 'first_delivered')::boolean IS DISTINCT FROM false
     OR m.gps_last_error IS DISTINCT FROM 'http_403' OR m.gps_last_error_at IS NULL
     OR m.gps_first_refused_at IS NULL OR m.gps_delivered_count IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 result_refused_first answer % error=% count=%',
      j, m.gps_last_error, m.gps_delivered_count;
  END IF;
  r := r || 'result_refused_first ';

  -- Step: result_refused_once.
  j := public.driver_position_result(asgA, false, 'http_404');
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
  IF (j ->> 'first_refused')::boolean IS DISTINCT FROM false OR m.gps_last_error IS DISTINCT FROM 'http_404' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 result_refused_once answer % error=%', j, m.gps_last_error;
  END IF;
  r := r || 'result_refused_once ';

  -- Step: slot_busy_not_refused, on T: no refusal of this assignment was recorded before.
  j := public.driver_position_result(asgT, false, 'slot_busy');
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgT;
  IF j ->> 'status' IS DISTINCT FROM 'recorded' OR (j ->> 'first_refused')::boolean IS DISTINCT FROM false
     OR m.gps_first_refused_at IS NOT NULL OR m.gps_last_error IS DISTINCT FROM 'slot_busy' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 slot_busy_not_refused answer % error=%', j, m.gps_last_error;
  END IF;
  r := r || 'slot_busy_not_refused ';

  -- Step: bad_error_code.
  j := public.driver_position_result(asgA, false, 'GNet says: NO, sorry!');
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
  IF (j ->> 'first_refused')::boolean IS DISTINCT FROM false OR m.gps_last_error IS DISTINCT FROM 'unknown' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 bad_error_code answer % error=%', j, m.gps_last_error;
  END IF;
  j := public.driver_position_result(asgT, false, NULL);
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgT;
  IF (j ->> 'first_refused')::boolean IS DISTINCT FROM false OR m.gps_last_error IS DISTINCT FROM 'unknown'
     OR m.gps_first_refused_at IS NOT NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 bad_error_code missing code answer % error=%', j, m.gps_last_error;
  END IF;
  r := r || 'bad_error_code ';

  -- Step: renew_cooldown (A-01). A 401 starts the pause; later codes move the last error on and leave the pause alone.
  j := public.driver_position_result(asgA, false, 'http_401');
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
  IF m.gps_last_error IS DISTINCT FROM 'http_401'
     OR m.gps_renew_paused_until IS DISTINCT FROM now() + interval '15 minutes' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 renew_cooldown 401 error=% paused_until=%',
      m.gps_last_error, m.gps_renew_paused_until;
  END IF;
  FOREACH s IN ARRAY ARRAY['slot_busy', 'timeout', 'http_403'] LOOP
    j := public.driver_position_result(asgA, false, s);
    SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
    IF m.gps_last_error IS DISTINCT FROM s
       OR m.gps_renew_paused_until IS DISTINCT FROM now() + interval '15 minutes' THEN
      RAISE EXCEPTION 'SMOKE_FAIL_123 renew_cooldown after % error=% paused_until=%',
        s, m.gps_last_error, m.gps_renew_paused_until;
    END IF;
  END LOOP;
  UPDATE public.driver_assignments a SET gps_last_received_at = now() - interval '11 seconds' WHERE a.id = asgA;
  j := public.driver_position_report(tokA, 'position');
  IF j ->> 'status' IS DISTINCT FROM 'accepted' OR (j ->> 'renew_allowed')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 renew_cooldown answer %', j;
  END IF;
  r := r || 'renew_cooldown ';

  -- Step: pause_not_extended. The pause now ends in 5 minutes (it began ten minutes ago); a further 401 leaves its end.
  UPDATE public.driver_assignments a SET gps_renew_paused_until = now() + interval '5 minutes' WHERE a.id = asgA;
  j := public.driver_position_result(asgA, false, 'http_401');
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
  IF m.gps_last_error IS DISTINCT FROM 'http_401'
     OR m.gps_renew_paused_until IS DISTINCT FROM now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 pause_not_extended error=% paused_until=%',
      m.gps_last_error, m.gps_renew_paused_until;
  END IF;
  UPDATE public.driver_assignments a SET gps_last_received_at = now() - interval '11 seconds' WHERE a.id = asgA;
  j := public.driver_position_report(tokA, 'position');
  IF j ->> 'status' IS DISTINCT FROM 'accepted' OR (j ->> 'renew_allowed')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 pause_not_extended answer %', j;
  END IF;
  r := r || 'pause_not_extended ';

  -- Step: renew_after_pause. The pause ended a second ago; the next 401 starts a new one.
  UPDATE public.driver_assignments a
     SET gps_renew_paused_until = now() - interval '1 second', gps_last_received_at = now() - interval '11 seconds'
   WHERE a.id = asgA;
  j := public.driver_position_report(tokA, 'position');
  IF j ->> 'status' IS DISTINCT FROM 'accepted' OR (j ->> 'renew_allowed')::boolean IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 renew_after_pause answer %', j;
  END IF;
  j := public.driver_position_result(asgA, false, 'http_401');
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
  IF m.gps_renew_paused_until IS DISTINCT FROM now() + interval '15 minutes' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 renew_after_pause no new pause paused_until=%', m.gps_renew_paused_until;
  END IF;
  UPDATE public.driver_assignments a SET gps_last_received_at = now() - interval '11 seconds' WHERE a.id = asgA;
  j := public.driver_position_report(tokA, 'position');
  IF j ->> 'status' IS DISTINCT FROM 'accepted' OR (j ->> 'renew_allowed')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 renew_after_pause next report %', j;
  END IF;
  r := r || 'renew_after_pause ';

  -- Step: result_delivered_with_401. The repeat after a new sign-in was accepted: counted, and the pause starts. A 403
  -- inside that pause is stored as the last error all the same.
  UPDATE public.driver_assignments a SET gps_renew_paused_until = NULL WHERE a.id = asgA;
  SELECT a.gps_delivered_count INTO n FROM public.driver_assignments a WHERE a.id = asgA;
  j := public.driver_position_result(asgA, true, 'http_401');
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
  IF j ->> 'status' IS DISTINCT FROM 'recorded'
     OR (j ->> 'first_delivered')::boolean IS DISTINCT FROM false
     OR (j ->> 'first_refused')::boolean IS DISTINCT FROM false
     OR m.gps_delivered_count IS DISTINCT FROM n + 1 OR m.gps_last_error IS DISTINCT FROM 'http_401'
     OR m.gps_renew_paused_until IS DISTINCT FROM now() + interval '15 minutes' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 result_delivered_with_401 answer % count=% error=% paused_until=%',
      j, m.gps_delivered_count, m.gps_last_error, m.gps_renew_paused_until;
  END IF;
  UPDATE public.driver_assignments a SET gps_last_received_at = now() - interval '11 seconds' WHERE a.id = asgA;
  j := public.driver_position_report(tokA, 'position');
  IF j ->> 'status' IS DISTINCT FROM 'accepted' OR (j ->> 'renew_allowed')::boolean IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 result_delivered_with_401 next report %', j;
  END IF;
  j := public.driver_position_result(asgA, false, 'http_403');
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
  IF m.gps_last_error IS DISTINCT FROM 'http_403'
     OR m.gps_renew_paused_until IS DISTINCT FROM now() + interval '15 minutes' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 result_delivered_with_401 later 403 error=% paused_until=%',
      m.gps_last_error, m.gps_renew_paused_until;
  END IF;
  r := r || 'result_delivered_with_401 ';

  -- Step: result_unknown_assignment. Also: without an outcome nothing is written.
  j := public.driver_position_result(gen_random_uuid(), true, NULL);
  IF j IS DISTINCT FROM jsonb_build_object('status', 'not_found', 'first_delivered', false, 'first_refused', false) THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 result_unknown_assignment answer %', j;
  END IF;
  SELECT a.gps_delivered_count, a.gps_last_error INTO n, s FROM public.driver_assignments a WHERE a.id = asgA;
  j := public.driver_position_result(asgA, NULL, 'http_404');
  SELECT * INTO m FROM public.driver_assignments a WHERE a.id = asgA;
  IF j IS DISTINCT FROM jsonb_build_object('status', 'invalid')
     OR m.gps_delivered_count IS DISTINCT FROM n OR m.gps_last_error IS DISTINCT FROM s THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 result_unknown_assignment no outcome % error=%', j, m.gps_last_error;
  END IF;
  r := r || 'result_unknown_assignment ';

  -- Step: test_trip_accepted (D-32: the test flag plays no part).
  j := public.driver_position_report(tokT, 'position');
  IF j ->> 'status' IS DISTINCT FROM 'accepted'
     OR (j ->> 'assignment_id')::uuid IS DISTINCT FROM asgT
     OR (j ->> 'booking_id')::uuid IS DISTINCT FROM bkT
     OR j ->> 'transaction_id' IS DISTINCT FROM 'SMOKE-101-02-T' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 test_trip_accepted answer %', j;
  END IF;
  r := r || 'test_trip_accepted ';

  -- The three D-11 steps come last: from here on A accepts no position again.
  -- Step: later_planned_closed.
  PERFORM public.advance_booking_status(bkA, 'on_location', 'en_route', 'admin', actor, 'smoke_test', '{}'::jsonb);
  INSERT INTO public.gnet_status_pushes (booking_id, code) VALUES (bkA, 'PASSENGER_ON_BOARD');
  j := public.driver_position_report(tokA, 'position');
  IF (SELECT b.status FROM public.bookings b WHERE b.id = bkA) IS DISTINCT FROM 'en_route'
     OR j ->> 'status' IS DISTINCT FROM 'closed' OR j ->> 'reason' IS DISTINCT FROM 'later_planned'
     OR j ? 'transaction_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 later_planned_closed answer %', j;
  END IF;
  r := r || 'later_planned_closed ';

  -- Step: status_moved_back_still_closed. The office moves the booking on and back in dispatch.
  PERFORM public.advance_booking_status(bkA, 'en_route', 'on_board', 'admin', actor, 'smoke_test', '{}'::jsonb);
  SELECT b.status INTO s FROM public.bookings b WHERE b.id = bkA;
  IF s IS DISTINCT FROM 'on_board' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 status_moved_back_still_closed status=%', s;
  END IF;
  PERFORM public.advance_booking_status(bkA, 'on_board', 'en_route', 'admin', actor, 'smoke_test', '{}'::jsonb);
  j := public.driver_position_report(tokA, 'position');
  IF (SELECT b.status FROM public.bookings b WHERE b.id = bkA) IS DISTINCT FROM 'en_route'
     OR j ->> 'status' IS DISTINCT FROM 'closed' OR j ->> 'reason' IS DISTINCT FROM 'later_planned'
     OR j ? 'transaction_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 status_moved_back_still_closed answer %', j;
  END IF;
  r := r || 'status_moved_back_still_closed ';

  -- Step: superseded_later_still_closed.
  UPDATE public.gnet_status_pushes s SET state = 'superseded'
   WHERE s.booking_id = bkA AND s.kind = 'status' AND s.code = 'PASSENGER_ON_BOARD';
  GET DIAGNOSTICS n = ROW_COUNT;
  j := public.driver_position_report(tokA, 'position');
  IF n <> 1 OR j ->> 'status' IS DISTINCT FROM 'closed' OR j ->> 'reason' IS DISTINCT FROM 'later_planned'
     OR j ? 'transaction_id' THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 superseded_later_still_closed rows=% answer %', n, j;
  END IF;
  r := r || 'superseded_later_still_closed ';

  -- Step: no_trigger_on_gps. Every own trigger that fires on UPDATE (tgtype bit 16) has a column list without a gps_
  -- column. Internal foreign-key triggers have no list and are left out. n counts those triggers, so the check is not
  -- empty; n2 counts the ones without a list; s names a watched gps_ column.
  SELECT count(*), count(*) FILTER (WHERE t.tgattr::text = '') INTO n, n2
    FROM pg_trigger t
   WHERE t.tgrelid = 'public.driver_assignments'::regclass
     AND NOT t.tgisinternal AND (t.tgtype::integer & 16) <> 0;
  SELECT string_agg(t.tgname::text || '.' || a.attname::text, ', ') INTO s
    FROM pg_trigger t
    JOIN pg_attribute a ON a.attrelid = t.tgrelid AND a.attnum = ANY (t.tgattr)
   WHERE t.tgrelid = 'public.driver_assignments'::regclass
     AND NOT t.tgisinternal AND (t.tgtype::integer & 16) <> 0
     AND a.attname LIKE 'gps\_%';
  IF n < 1 OR n2 <> 0 OR s IS NOT NULL THEN
    RAISE EXCEPTION 'SMOKE_FAIL_123 no_trigger_on_gps triggers=% without_list=% gps=%', n, n2, s;
  END IF;
  r := r || 'no_trigger_on_gps ';

  -- Step: grants.
  FOREACH s IN ARRAY ARRAY[
    'public.driver_position_report(uuid, text)',
    'public.driver_position_result(uuid, boolean, text)'
  ] LOOP
    IF has_function_privilege('anon', s, 'EXECUTE')
       OR has_function_privilege('authenticated', s, 'EXECUTE')
       OR NOT has_function_privilege('service_role', s, 'EXECUTE') THEN
      RAISE EXCEPTION 'SMOKE_FAIL_123 grants %', s;
    END IF;
  END LOOP;
  r := r || 'grants ';

  -- Roll everything back.
  RAISE EXCEPTION 'SMOKE_OK_123 %', r;
END $$;
