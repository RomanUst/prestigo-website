-- Migration 112: gnet_push_review_fixes
-- Phase 97 gap closure (plans 97-13 and 97-14), requirements STAT-01, STAT-02, STAT-10; review findings CR-01, WR-01,
-- WR-02, WR-03. Applied LIVE by the orchestrator through the Supabase MCP (plan 97-15); this file is the source of truth.
-- 111 is live and stays unchanged. This file only re-creates three of its functions with CREATE OR REPLACE FUNCTION
-- (gnet_push_plan, gnet_push_claim, gnet_push_record), keeps their signatures in plan 97-13, and re-states REVOKE/GRANT
-- after each (a re-created SECURITY DEFINER function regains PUBLIC EXECUTE). No table, index, type or column changes.
-- The deployed production code calls none of them, so applying this needs no coordination with a deploy.
--
-- The common cause of CR-01, WR-01 and WR-02: a row in state 'sending' took no part in the ordering rules, although
-- its message is already on the wire. Every rule of 111 not named below is carried over unchanged.

-- == 1. gnet_push_plan (CR-01) ========================================================================================
-- Step (f) changes. A row being sent is the furthest code the partner has or is receiving, so an update (a driver or
-- price change) goes behind it and repeats that code; it never repeats an older delivered code behind a later one that
-- is in flight (EN_ROUTE then ASSIGNED reaching GNet). With nothing delivered yet and CONFIRMED in flight, the update
-- is planned as CONFIRMED behind it, so a price change during the first send is not lost.
-- A sending row does not COVER an update: its message was built before the change. Rows in pending, failed or
-- exhausted still cover it, because they read the chauffeur and the price fresh when they are sent.
CREATE OR REPLACE FUNCTION public.gnet_push_plan(
  p_booking_id uuid,
  p_target     text,
  p_kind       text DEFAULT 'status',
  p_extras     jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_found     boolean;
  v_closed_at timestamptz;
  v_status    text;
  v_rank      integer;
  v_max       integer;
  v_upto      integer;
  v_code      text;
  v_planned   integer := 0;
  v_n         integer;
  v_key       text;
BEGIN
  SELECT g.exchange_closed_at INTO v_closed_at
    FROM public.gnet_bookings g
   WHERE g.booking_id = p_booking_id
     FOR UPDATE;
  v_found := FOUND;

  IF p_kind IS NULL OR p_kind NOT IN ('status', 'update') THEN
    RAISE EXCEPTION 'gnet_push_plan: unknown code';
  END IF;
  IF p_kind = 'status' AND (p_target IS NULL OR p_target NOT IN (
       'CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION', 'PASSENGER_ON_BOARD', 'COMPLETE', 'CLOSE',
       'CANCEL', 'REJECT', 'NO_SHOW')) THEN
    RAISE EXCEPTION 'gnet_push_plan: unknown code';
  END IF;

  IF NOT v_found THEN
    RETURN jsonb_build_object('planned', 0, 'reason', 'no_row', 'watchdog_key', NULL);
  END IF;
  IF v_closed_at IS NOT NULL THEN
    RETURN jsonb_build_object('planned', 0, 'reason', 'exchange_closed', 'watchdog_key', NULL);
  END IF;

  SELECT b.status INTO v_status FROM public.bookings b WHERE b.id = p_booking_id;

  IF v_status = 'cancelled' THEN
    IF NOT (p_kind = 'status' AND p_target IN ('CANCEL', 'REJECT')) THEN
      RETURN jsonb_build_object('planned', 0, 'reason', 'booking_closed', 'watchdog_key', NULL);
    END IF;
  ELSIF v_status = 'no_show' THEN
    IF NOT (p_kind = 'status' AND p_target = 'NO_SHOW') THEN
      RETURN jsonb_build_object('planned', 0, 'reason', 'booking_closed', 'watchdog_key', NULL);
    END IF;
  ELSIF v_status = 'completed' AND p_kind = 'update' THEN
    RETURN jsonb_build_object('planned', 0, 'reason', 'booking_completed', 'watchdog_key', NULL);
  END IF;

  IF p_kind = 'update' THEN
    -- (f) repeat the furthest delivered or being-sent chain code with fresh data
    SELECT s.code INTO v_code
      FROM public.gnet_status_pushes s
     WHERE s.booking_id = p_booking_id
       AND s.kind = 'status'
       AND s.state IN ('delivered', 'sending')
       AND public.gnet_push_chain_rank(s.code) BETWEEN 1 AND 6
     ORDER BY public.gnet_push_chain_rank(s.code) DESC
     LIMIT 1;
    IF v_code IS NULL THEN
      RETURN jsonb_build_object('planned', 0, 'reason', 'nothing_delivered', 'watchdog_key', NULL);
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.gnet_status_pushes s
       WHERE s.booking_id = p_booking_id
         AND s.state IN ('pending', 'failed', 'exhausted')
    ) THEN
      RETURN jsonb_build_object('planned', 0, 'reason', 'covered_by_open', 'watchdog_key', NULL);
    END IF;
    INSERT INTO public.gnet_status_pushes (booking_id, code, kind, extras)
    VALUES (p_booking_id, v_code, 'update', COALESCE(p_extras, '{}'::jsonb));
    v_planned := 1;

  ELSIF p_target IN ('CANCEL', 'REJECT') THEN
    -- (e) no back-fill; earlier undelivered rows are superseded
    IF EXISTS (
      SELECT 1 FROM public.gnet_status_pushes s
       WHERE s.booking_id = p_booking_id
         AND s.kind = 'status'
         AND s.code = p_target
         AND s.state <> 'superseded'
    ) THEN
      RETURN jsonb_build_object('planned', 0, 'reason', 'already_planned', 'watchdog_key', NULL);
    END IF;
    UPDATE public.gnet_status_pushes s
       SET state = 'superseded', lease_until = NULL, next_attempt_at = NULL
     WHERE s.booking_id = p_booking_id
       AND s.state IN ('pending', 'failed', 'exhausted');
    INSERT INTO public.gnet_status_pushes (booking_id, code, kind, extras)
    VALUES (p_booking_id, p_target, 'status', COALESCE(p_extras, '{}'::jsonb))
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_planned := v_planned + v_n;

  ELSE
    -- (d) a chain code or NO_SHOW: back-fill from the furthest planned rank
    SELECT COALESCE(max(public.gnet_push_chain_rank(s.code)), 0) INTO v_max
      FROM public.gnet_status_pushes s
     WHERE s.booking_id = p_booking_id
       AND s.kind = 'status'
       AND s.state <> 'superseded';

    IF p_target = 'NO_SHOW' THEN
      IF EXISTS (
        SELECT 1 FROM public.gnet_status_pushes s
         WHERE s.booking_id = p_booking_id
           AND s.kind = 'status'
           AND s.code = 'NO_SHOW'
           AND s.state <> 'superseded'
      ) THEN
        RETURN jsonb_build_object('planned', 0, 'reason', 'already_planned', 'watchdog_key', NULL);
      END IF;
      v_upto := 4;
    ELSE
      v_rank := public.gnet_push_chain_rank(p_target);
      IF v_rank <= v_max THEN
        RETURN jsonb_build_object('planned', 0, 'reason', 'already_planned', 'watchdog_key', NULL);
      END IF;
      v_upto := v_rank;
    END IF;

    INSERT INTO public.gnet_status_pushes (booking_id, code, kind, extras)
    SELECT p_booking_id, c.code, 'status',
           CASE WHEN c.code = p_target THEN COALESCE(p_extras, '{}'::jsonb) ELSE '{}'::jsonb END
      FROM (VALUES ('CONFIRMED'), ('ASSIGNED'), ('EN_ROUTE'), ('ON_LOCATION'),
                   ('PASSENGER_ON_BOARD'), ('COMPLETE'), ('CLOSE')) AS c(code)
     WHERE public.gnet_push_chain_rank(c.code) > v_max
       AND public.gnet_push_chain_rank(c.code) <= v_upto
     ORDER BY public.gnet_push_chain_rank(c.code)
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_planned := v_planned + v_n;

    IF p_target = 'NO_SHOW' THEN
      INSERT INTO public.gnet_status_pushes (booking_id, code, kind, extras)
      VALUES (p_booking_id, 'NO_SHOW', 'status', COALESCE(p_extras, '{}'::jsonb))
      ON CONFLICT DO NOTHING;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_planned := v_planned + v_n;
    END IF;
  END IF;

  IF v_planned > 0 THEN
    v_key := 'gnet.push:' || p_booking_id::text || ':s' || floor(extract(epoch from now()))::bigint::text;
    PERFORM public.outbox_enqueue(
      'gnet.push', 'booking', p_booking_id, v_key, now() + interval '60 seconds'
    );
    RETURN jsonb_build_object('planned', v_planned, 'reason', NULL, 'watchdog_key', v_key);
  END IF;

  RETURN jsonb_build_object('planned', 0, 'reason', 'already_planned', 'watchdog_key', NULL);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_push_plan(uuid, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_push_plan(uuid, text, text, jsonb) TO service_role;
