-- Migration 123: driver_position
-- Phase 101 (plan 101-01; STAT-08) - the driver's position is passed on to GNet while he is on the way to the pickup.
-- Decisions: D-13 (one database function takes the whole decision: identity, source, window and pacing), D-15 (only the
-- trip's own current driver), D-17 (at most one accepted position per assignment per 10 seconds), D-26 (no coordinate is
-- stored on our side: the server passes the position to GNet and forgets it), D-34 (one new migration; delivery-fact
-- columns on driver_assignments and the functions; no earlier migration is edited and no function is re-created).
--
-- Schema FILE only - applied LIVE by plan 101-11, after 116, 117, 121 and 122, with the rolled-back smoke of plan 101-02
-- run right after. Additive for the deployed code: nine new columns and new functions; no existing object changes.
--
-- What this file adds:
--   1. public.driver_assignments   nine gps_ columns: timestamps, one counter and two short code texts
--   2. public.driver_position_report(...)   the gate: may this trip's position be sent now?
--
-- Why the facts live on the assignment row and not on gnet_bookings: the status push functions lock the gnet_bookings row,
-- and a position every 30 seconds must neither wait for them nor make them wait. The purge of test reservations already
-- covers driver_assignments, so no purge list changes (no new table, no foreign key, no booking id column).
-- Nothing here can hold a coordinate, and no function takes one.
--
-- Rules kept here: TEXT + CHECK, never ENUM; every object name is schema qualified; a SECURITY DEFINER function sets an
-- empty search_path and is executable by service_role only (REVOKE FROM PUBLIC, anon, authenticated after every CREATE
-- OR REPLACE: a re-created definer function gets PUBLIC EXECUTE again).

-- == 1. delivery facts on the assignment ===============================================================================
--   gps_last_received_at    a position last passed the gate (also the pacing stamp)
--   gps_last_delivered_at   GNet last accepted a position
--   gps_first_delivered_at  GNet accepted the first one
--   gps_delivered_count     how many reached GNet
--   gps_last_error(_at)     last failure code and its time
--   gps_first_refused_at    GNet refused a position for the first time
--   gps_phone_state(_at)    last state the phone reported and since when
ALTER TABLE public.driver_assignments
  ADD COLUMN IF NOT EXISTS gps_last_received_at timestamptz,
  ADD COLUMN IF NOT EXISTS gps_last_delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS gps_first_delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS gps_delivered_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gps_last_error text,
  ADD COLUMN IF NOT EXISTS gps_last_error_at timestamptz,
  ADD COLUMN IF NOT EXISTS gps_first_refused_at timestamptz,
  ADD COLUMN IF NOT EXISTS gps_phone_state text,
  ADD COLUMN IF NOT EXISTS gps_phone_state_at timestamptz;

ALTER TABLE public.driver_assignments DROP CONSTRAINT IF EXISTS driver_assignments_gps_delivered_count_check;
ALTER TABLE public.driver_assignments
  ADD CONSTRAINT driver_assignments_gps_delivered_count_check
  CHECK (gps_delivered_count >= 0);

ALTER TABLE public.driver_assignments DROP CONSTRAINT IF EXISTS driver_assignments_gps_last_error_check;
ALTER TABLE public.driver_assignments
  ADD CONSTRAINT driver_assignments_gps_last_error_check
  CHECK (gps_last_error IS NULL OR gps_last_error ~ '^[a-z0-9_]{1,40}$');

ALTER TABLE public.driver_assignments DROP CONSTRAINT IF EXISTS driver_assignments_gps_phone_state_check;
ALTER TABLE public.driver_assignments
  ADD CONSTRAINT driver_assignments_gps_phone_state_check
  CHECK (gps_phone_state IS NULL OR gps_phone_state IN ('sharing', 'denied', 'unavailable'));

-- == 2. driver_position_report ========================================================================================
-- Asked by the route once per report, before anything is sent. p_kind is 'position' (the phone has a fix and wants it
-- sent) or 'denied' / 'unavailable' (the phone says why it is not sharing). The answer is {status, reason}:
--   refused  not this driver's call (bad_kind, not_driver)
--   closed   stop sharing for this trip (not_gnet, exchange_closed, outside_window, later_planned)
--   noted    the phone's state was taken (denied, unavailable); no reason
--   wait     try again later (en_route_pending: EN_ROUTE has not reached GNet yet; paced)
--   accepted send it now: also assignment_id, booking_id, transaction_id and renew_allowed, for the server only
-- The checks run in this order: bad_kind, not_driver, not_gnet, exchange_closed, outside_window, later_planned, noted,
-- en_route_pending, paced, accepted. The test flag of a booking or a driver plays no part (100 D-04).
--   * the caller passes the TRIP TOKEN: an unknown token and a wrong driver get the same answer;
--   * there is NO time parameter and NO coordinate parameter: the function never sees a position;
--   * NO lock is taken on bookings: a position arrives every 30 seconds and must never queue behind a status change or
--     make one wait. The only row lock is the short one of the pacing UPDATE on this assignment, and lock_timeout makes
--     that wait fail after one second instead of queueing;
--   * renew_allowed (A-01) is false while the last error of this assignment is http_401 and younger than 15 minutes. It
--     is read before this call writes anything.
CREATE OR REPLACE FUNCTION public.driver_position_report(p_trip_token uuid, p_kind text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '1s'
AS $$
DECLARE
  v_assignment uuid;
  v_booking    uuid;
  v_a_driver   uuid;
  v_a_status   text;
  v_a_released timestamptz;
  v_err        text;
  v_err_at     timestamptz;
  v_status     text;
  v_b_driver   uuid;
  v_source     text;
  v_rows       integer;
  v_tx         text;
  v_closed     boolean;
  v_n          integer;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('position', 'denied', 'unavailable') THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'bad_kind');
  END IF;

  SELECT a.id, a.booking_id, a.driver_id, a.status, a.released_at, a.gps_last_error, a.gps_last_error_at
    INTO v_assignment, v_booking, v_a_driver, v_a_status, v_a_released, v_err, v_err_at
    FROM public.driver_assignments a
   WHERE a.trip_token = p_trip_token;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_driver');
  END IF;

  -- An assignment without a booking, or whose booking is gone, finds no row here.
  SELECT b.status, b.driver_id, b.booking_source
    INTO v_status, v_b_driver, v_source
    FROM public.bookings b
   WHERE b.id = v_booking;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_driver');
  END IF;

  -- The identity rule of migration 115 (D-15).
  IF v_a_status IS NOT DISTINCT FROM 'declined'
     OR v_a_released IS NOT NULL
     OR v_a_driver IS NULL
     OR v_a_driver IS DISTINCT FROM v_b_driver THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_driver');
  END IF;

  -- The window (D-10, D-11). Positions exist for GNet trips only; a site or manual booking is answered and nothing is
  -- written about it (D-33).
  IF v_source IS DISTINCT FROM 'gnet' THEN
    RETURN jsonb_build_object('status', 'closed', 'reason', 'not_gnet');
  END IF;

  -- A-10: gnet_bookings.booking_id is not unique. Zero or several GNet rows are refused, never guessed. The exchange
  -- must be open (the "nothing after the end" rule of Phase 97).
  SELECT count(*), min(g.transaction_id), bool_or(g.exchange_closed_at IS NOT NULL)
    INTO v_rows, v_tx, v_closed
    FROM public.gnet_bookings g
   WHERE g.booking_id = v_booking;
  IF v_rows <> 1 OR v_closed THEN
    RETURN jsonb_build_object('status', 'closed', 'reason', 'exchange_closed');
  END IF;

  IF v_status IS NULL OR v_status NOT IN ('en_route', 'on_location') THEN
    RETURN jsonb_build_object('status', 'closed', 'reason', 'outside_window');
  END IF;

  -- D-11: once a later code was planned for GNet the window stays closed, also when dispatch moves the status back.
  -- "A code outside the first four" covers PASSENGER_ON_BOARD, COMPLETE and CLOSE and also a planned CANCEL, REJECT or
  -- NO_SHOW whose delivery has not closed the exchange yet. There is deliberately NO condition on the row's state: a row
  -- of a later code becomes superseded only after a cancel or a close, when the window must stay closed anyway.
  -- The ledger is only read here (D-23).
  IF EXISTS (
    SELECT 1 FROM public.gnet_status_pushes s
     WHERE s.booking_id = v_booking AND s.kind = 'status'
       AND s.code NOT IN ('CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION')
  ) THEN
    RETURN jsonb_build_object('status', 'closed', 'reason', 'later_planned');
  END IF;

  -- D-28: why the phone is not sharing. It stands before the EN_ROUTE check, so dispatch learns "permission refused"
  -- while EN_ROUTE is still on its way to GNet. Written only on a change; it never counts as a position.
  IF p_kind <> 'position' THEN
    UPDATE public.driver_assignments a
       SET gps_phone_state = p_kind,
           gps_phone_state_at = now()
     WHERE a.id = v_assignment
       AND a.gps_phone_state IS DISTINCT FROM p_kind;
    RETURN jsonb_build_object('status', 'noted');
  END IF;

  -- Nothing before EN_ROUTE, seen from GNet: the code must be delivered, not only planned.
  IF NOT EXISTS (
    SELECT 1 FROM public.gnet_status_pushes s
     WHERE s.booking_id = v_booking AND s.kind = 'status' AND s.code = 'EN_ROUTE' AND s.state = 'delivered'
  ) THEN
    RETURN jsonb_build_object('status', 'wait', 'reason', 'en_route_pending');
  END IF;

  -- D-17: one conditional UPDATE, so two requests at the same moment cannot both pass.
  UPDATE public.driver_assignments a
     SET gps_last_received_at = now(),
         gps_phone_state = 'sharing',
         gps_phone_state_at = CASE WHEN a.gps_phone_state IS DISTINCT FROM 'sharing' THEN now() ELSE a.gps_phone_state_at END
   WHERE a.id = v_assignment
     AND (a.gps_last_received_at IS NULL OR a.gps_last_received_at <= now() - interval '10 seconds');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    RETURN jsonb_build_object('status', 'wait', 'reason', 'paced');
  END IF;

  RETURN jsonb_build_object(
    'status', 'accepted',
    'reason', NULL,
    'assignment_id', v_assignment,
    'booking_id', v_booking,
    'transaction_id', v_tx,
    'renew_allowed', NOT COALESCE(v_err = 'http_401' AND v_err_at > now() - interval '15 minutes', false)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.driver_position_report(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.driver_position_report(uuid, text) TO service_role;
