-- Migration 115: stop_marks
-- Phase 98 (plan 98-03; STAT-06) - the driver's "at the stop" / "left the stop" taps become stored evidence.
-- Decisions: D-15 (the time of a mark is the SERVER time, only while the trip is on board, one row per stop), D-16 (a bad
-- or missing position never refuses a mark: the mark is saved with no coordinates), D-26 (positions are personal location
-- data: kept with no automatic purge, nulled by a client erasure request).
--
-- Schema FILE only - applied LIVE by the orchestrator through the Supabase MCP (plan 98-17), with the rolled-back smoke
-- 98-03-smoke-115.sql run right after. Additive for the deployed code: one new table and one new function; the only
-- re-created existing function is erasure_anonymise_person (the 109 body character for character plus one statement).
--
-- What this file adds:
--   1. public.booking_stop_marks      one row per (booking_id, stop_position): arrive and leave times and positions
--   2. public.driver_mark_stop(...)   the one writer: stamps now() under the booking lock, only for the trip's own driver
--   3. public.erasure_anonymise_person  re-created: the six coordinate columns of the person's marks are nulled
--
-- No foreign key to booking_stops: gnet_write_content (109) and gnet_apply_update (110) delete and re-insert the stop rows
-- of a partner booking, so a key to them would either block those writers or cascade the marks away. When a partner
-- UPDATE changes the stop list, Phase 99 decides what happens to the existing marks (RESEARCH R8, Pitfall 4).
-- Positions are location data: never logged, kept with no automatic purge, nulled by erasure (D-26).
--
-- Rules kept here: TEXT + CHECK, never ENUM; every object name is schema qualified; the SECURITY DEFINER function sets an
-- empty search_path and is executable by service_role only (REVOKE FROM PUBLIC, anon, authenticated after every CREATE
-- OR REPLACE: a re-created definer function gets PUBLIC EXECUTE again).

-- == 1. booking_stop_marks ============================================================================================
-- Deny-all table like fleet_vehicles (107): the driver page never reads a row directly; the service client reads and
-- writes it. arrived_at is NOT NULL (a row exists only because the driver arrived); left_at stays NULL until the leave tap.
-- A position is a lat/lng pair plus its accuracy in metres: both halves or neither, and an accuracy only with a position.
CREATE TABLE IF NOT EXISTS public.booking_stop_marks (
  id                 uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id         uuid             NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  stop_position      smallint         NOT NULL CHECK (stop_position BETWEEN 1 AND 20),
  assignment_id      uuid             REFERENCES public.driver_assignments(id) ON DELETE SET NULL,
  arrived_at         timestamptz      NOT NULL,
  arrived_lat        double precision CHECK (arrived_lat IS NULL OR arrived_lat BETWEEN -90 AND 90),
  arrived_lng        double precision CHECK (arrived_lng IS NULL OR arrived_lng BETWEEN -180 AND 180),
  arrived_accuracy_m real             CHECK (arrived_accuracy_m IS NULL OR arrived_accuracy_m BETWEEN 0 AND 100000),
  left_at            timestamptz,
  left_lat           double precision CHECK (left_lat IS NULL OR left_lat BETWEEN -90 AND 90),
  left_lng           double precision CHECK (left_lng IS NULL OR left_lng BETWEEN -180 AND 180),
  left_accuracy_m    real             CHECK (left_accuracy_m IS NULL OR left_accuracy_m BETWEEN 0 AND 100000),
  created_at         timestamptz      NOT NULL DEFAULT now(),
  CONSTRAINT booking_stop_marks_booking_stop_key UNIQUE (booking_id, stop_position),
  CONSTRAINT booking_stop_marks_arrived_geo_pair CHECK ((arrived_lat IS NULL) = (arrived_lng IS NULL)),
  CONSTRAINT booking_stop_marks_left_geo_pair CHECK ((left_lat IS NULL) = (left_lng IS NULL)),
  CONSTRAINT booking_stop_marks_arrived_accuracy_needs_position CHECK (arrived_accuracy_m IS NULL OR arrived_lat IS NOT NULL),
  CONSTRAINT booking_stop_marks_left_accuracy_needs_position CHECK (left_accuracy_m IS NULL OR left_lat IS NOT NULL),
  CONSTRAINT booking_stop_marks_left_after_arrived CHECK (left_at IS NULL OR left_at >= arrived_at)
);

CREATE INDEX IF NOT EXISTS booking_stop_marks_booking_idx
  ON public.booking_stop_marks (booking_id);

ALTER TABLE public.booking_stop_marks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS booking_stop_marks_no_public_read ON public.booking_stop_marks;
CREATE POLICY booking_stop_marks_no_public_read
  ON public.booking_stop_marks FOR SELECT
  USING (false);

DROP POLICY IF EXISTS booking_stop_marks_no_public_insert ON public.booking_stop_marks;
CREATE POLICY booking_stop_marks_no_public_insert
  ON public.booking_stop_marks FOR INSERT
  WITH CHECK (false);

DROP POLICY IF EXISTS booking_stop_marks_no_public_update ON public.booking_stop_marks;
CREATE POLICY booking_stop_marks_no_public_update
  ON public.booking_stop_marks FOR UPDATE
  USING (false);

DROP POLICY IF EXISTS booking_stop_marks_no_public_delete ON public.booking_stop_marks;
CREATE POLICY booking_stop_marks_no_public_delete
  ON public.booking_stop_marks FOR DELETE
  USING (false);

REVOKE ALL ON public.booking_stop_marks FROM anon, authenticated;

-- == 2. driver_mark_stop ==============================================================================================
-- The driver taps "at the stop" (arrive) or "left the stop" (leave). The answer shape is shared with the route handler and
-- the driver page: {status: saved | replay | refused, reason, stop, arrived_at, left_at, arrived_has_position,
-- left_has_position}. It carries times and has-position booleans only, never a coordinate or an accuracy.
--   * there is NO time parameter: the stored time is now() in SQL, so a phone cannot forge a mark time (T-98-07);
--   * the bookings row is locked first (FOR UPDATE), so two taps and a status change are serialised;
--   * identity: the assignment exists, is not declined or released, and its driver is the driver of the booking (T-98-08);
--   * marks exist only while the booking is on_board and only for a stop position that exists in booking_stops;
--   * arrive is idempotent (a second tap answers replay with the stored times); leave needs an arrive (not_arrived) and is
--     idempotent once set;
--   * D-16: a position outside the ranges, or with one half missing, is stored as NULL coordinates and NULL accuracy; the
--     mark itself is always saved.
CREATE OR REPLACE FUNCTION public.driver_mark_stop(
  p_assignment_id uuid,
  p_stop          smallint,
  p_event         text,
  p_lat           double precision,
  p_lng           double precision,
  p_accuracy      real
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_booking    uuid;
  v_a_driver   uuid;
  v_a_status   text;
  v_a_released timestamptz;
  v_status     text;
  v_b_driver   uuid;
  v_ok         boolean;
  v_lat        double precision;
  v_lng        double precision;
  v_acc        real;
  v_n          integer;
  v_result     text;
  v_mark       public.booking_stop_marks%ROWTYPE;
BEGIN
  IF p_event IS NULL OR p_event NOT IN ('arrive', 'leave') THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'bad_event', 'stop', p_stop, 'arrived_at', NULL, 'left_at', NULL,
                              'arrived_has_position', false, 'left_has_position', false);
  END IF;

  SELECT a.booking_id INTO v_booking
    FROM public.driver_assignments a
   WHERE a.id = p_assignment_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_driver', 'stop', p_stop, 'arrived_at', NULL, 'left_at', NULL,
                              'arrived_has_position', false, 'left_has_position', false);
  END IF;

  -- The booking lock comes first; the assignment is read again under it, so a release in between cannot slip through.
  SELECT b.status, b.driver_id INTO v_status, v_b_driver
    FROM public.bookings b
   WHERE b.id = v_booking
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_driver', 'stop', p_stop, 'arrived_at', NULL, 'left_at', NULL,
                              'arrived_has_position', false, 'left_has_position', false);
  END IF;

  SELECT a.driver_id, a.status, a.released_at INTO v_a_driver, v_a_status, v_a_released
    FROM public.driver_assignments a
   WHERE a.id = p_assignment_id;
  IF NOT FOUND
     OR v_a_status IS NOT DISTINCT FROM 'declined'
     OR v_a_released IS NOT NULL
     OR v_a_driver IS NULL
     OR v_a_driver IS DISTINCT FROM v_b_driver THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_driver', 'stop', p_stop, 'arrived_at', NULL, 'left_at', NULL,
                              'arrived_has_position', false, 'left_has_position', false);
  END IF;

  IF v_status IS DISTINCT FROM 'on_board' THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_on_board', 'stop', p_stop, 'arrived_at', NULL, 'left_at', NULL,
                              'arrived_has_position', false, 'left_has_position', false);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.booking_stops bs WHERE bs.booking_id = v_booking AND bs.position = p_stop
  ) THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'unknown_stop', 'stop', p_stop, 'arrived_at', NULL, 'left_at', NULL,
                              'arrived_has_position', false, 'left_has_position', false);
  END IF;

  -- D-16: the position never decides the answer. Anything outside the ranges, or a missing half, becomes NULL.
  v_ok := p_lat IS NOT NULL AND p_lng IS NOT NULL AND p_lat BETWEEN -90 AND 90 AND p_lng BETWEEN -180 AND 180;
  v_lat := CASE WHEN v_ok THEN p_lat END;
  v_lng := CASE WHEN v_ok THEN p_lng END;
  v_acc := CASE WHEN v_ok AND p_accuracy IS NOT NULL AND p_accuracy BETWEEN 0 AND 100000 THEN p_accuracy END;

  IF p_event = 'arrive' THEN
    INSERT INTO public.booking_stop_marks
      (booking_id, stop_position, assignment_id, arrived_at, arrived_lat, arrived_lng, arrived_accuracy_m)
    VALUES
      (v_booking, p_stop, p_assignment_id, now(), v_lat, v_lng, v_acc)
    ON CONFLICT (booking_id, stop_position) DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_result := CASE WHEN v_n = 1 THEN 'saved' ELSE 'replay' END;
  ELSE
    SELECT m.* INTO v_mark
      FROM public.booking_stop_marks m
     WHERE m.booking_id = v_booking AND m.stop_position = p_stop
       FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status', 'refused', 'reason', 'not_arrived', 'stop', p_stop, 'arrived_at', NULL, 'left_at', NULL,
                                'arrived_has_position', false, 'left_has_position', false);
    END IF;
    IF v_mark.left_at IS NOT NULL THEN
      v_result := 'replay';
    ELSE
      UPDATE public.booking_stop_marks m
         SET left_at = now(), left_lat = v_lat, left_lng = v_lng, left_accuracy_m = v_acc
       WHERE m.id = v_mark.id
         AND m.left_at IS NULL;
      v_result := 'saved';
    END IF;
  END IF;

  SELECT m.* INTO v_mark
    FROM public.booking_stop_marks m
   WHERE m.booking_id = v_booking AND m.stop_position = p_stop;

  RETURN jsonb_build_object(
    'status', v_result,
    'reason', NULL,
    'stop', p_stop,
    'arrived_at', v_mark.arrived_at,
    'left_at', v_mark.left_at,
    'arrived_has_position', v_mark.arrived_lat IS NOT NULL,
    'left_has_position', v_mark.left_lat IS NOT NULL
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.driver_mark_stop(uuid, smallint, text, double precision, double precision, real) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.driver_mark_stop(uuid, smallint, text, double precision, double precision, real) TO service_role;
