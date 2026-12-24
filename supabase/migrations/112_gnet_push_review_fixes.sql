-- Migration 112: gnet_push_review_fixes
-- Phase 97 gap closure (plans 97-13 and 97-14), requirements STAT-01, STAT-02, STAT-10; review findings CR-01, WR-01,
-- WR-02, WR-03, IN-05. Applied LIVE by the orchestrator through the Supabase MCP (plan 97-15); this file is the source of truth.
-- 111 is live and stays unchanged. This file only re-creates three of its functions with CREATE OR REPLACE FUNCTION
-- (gnet_push_plan, gnet_push_claim, gnet_push_record) and re-states REVOKE/GRANT after each (a re-created SECURITY
-- DEFINER function regains PUBLIC EXECUTE). gnet_push_plan and gnet_push_claim keep their signatures; gnet_push_record
-- gains a sixth parameter (plan 97-14), which makes it a NEW function: the five-argument one is dropped first, so exactly
-- one gnet_push_record exists and a five-argument call resolves to it through the DEFAULT. No table, index, type or
-- column changes. The deployed production code calls none of them, so applying this needs no coordination with a deploy.
--
-- The common cause of CR-01, WR-01 and WR-02: a row in state 'sending' took no part in the ordering rules, although
-- its message is already on the wire. WR-03: a result was applied to a row whatever claim it came from, so a sender whose
-- lease had run out could overwrite the result of the sender that claimed the row after it. Every rule of 111 not named
-- below is carried over unchanged.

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

-- == 2. gnet_push_claim (WR-02) =======================================================================================
-- New: the claim reads bookings.status. For a cancelled booking every head row that is not a CANCEL or REJECT status
-- row, and is not a send in flight under a live lease, is superseded and the claim moves on to the next head. The
-- ledger is therefore safe on its own after a partner cancel even if gnet_mark_partner_cancel never ran (its stamp runs
-- best effort in after()): nothing more than a planned CANCEL or REJECT goes out for a cancelled booking. A send in
-- flight is left to finish (busy); its record then follows the WR-01 rule, or the next claim applies this one.
-- WR-03 / IN-05: the lease end is computed once (v_lease), written to the row and returned inside the row object as
-- lease_until. That value is the fence token: gnet_push_record applies a result only while the row is still sending with
-- exactly this lease_until. A NULL or non-positive lease is refused (make_interval(NULL) would write a NULL lease and
-- a row that is 'sending' for ever without ever being busy).
-- Everything else is the 111 claim: head-only, busy / not_due / exhausted / refused, lease on the claimed row.
CREATE OR REPLACE FUNCTION public.gnet_push_claim(
  p_booking_id    uuid,
  p_lease_seconds integer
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
  v_head      public.gnet_status_pushes;
  v_lease     timestamptz;
BEGIN
  SELECT g.exchange_closed_at INTO v_closed_at
    FROM public.gnet_bookings g
   WHERE g.booking_id = p_booking_id
     FOR UPDATE;
  v_found := FOUND;

  IF p_lease_seconds IS NULL OR p_lease_seconds <= 0 THEN
    RAISE EXCEPTION 'gnet_push_claim: lease must be positive';
  END IF;

  IF NOT v_found THEN
    RETURN jsonb_build_object('row', NULL, 'reason', 'no_row', 'code', NULL, 'next_attempt_at', NULL);
  END IF;
  IF v_closed_at IS NOT NULL THEN
    RETURN jsonb_build_object('row', NULL, 'reason', 'exchange_closed', 'code', NULL, 'next_attempt_at', NULL);
  END IF;

  SELECT b.status INTO v_status FROM public.bookings b WHERE b.id = p_booking_id;

  LOOP
    SELECT * INTO v_head
      FROM public.gnet_status_pushes s
     WHERE s.booking_id = p_booking_id
       AND s.state IN ('pending', 'sending', 'failed', 'exhausted', 'refused')
     ORDER BY s.seq LIMIT 1;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('row', NULL, 'reason', 'nothing_open', 'code', NULL, 'next_attempt_at', NULL);
    END IF;

    EXIT WHEN v_status IS DISTINCT FROM 'cancelled'
      OR (v_head.kind = 'status' AND v_head.code IN ('CANCEL', 'REJECT'))
      OR (v_head.state = 'sending' AND v_head.lease_until > now());

    UPDATE public.gnet_status_pushes s
       SET state = 'superseded', lease_until = NULL, next_attempt_at = NULL
     WHERE s.id = v_head.id;
  END LOOP;

  IF v_head.state = 'sending' AND v_head.lease_until > now() THEN
    RETURN jsonb_build_object('row', NULL, 'reason', 'busy', 'code', v_head.code, 'next_attempt_at', NULL);
  END IF;
  IF v_head.state = 'exhausted' THEN
    RETURN jsonb_build_object('row', NULL, 'reason', 'exhausted', 'code', v_head.code, 'next_attempt_at', NULL);
  END IF;
  IF v_head.state = 'refused' THEN
    RETURN jsonb_build_object('row', NULL, 'reason', 'refused', 'code', v_head.code, 'next_attempt_at', NULL);
  END IF;
  IF v_head.state = 'failed' AND v_head.next_attempt_at IS NOT NULL AND v_head.next_attempt_at > now() THEN
    RETURN jsonb_build_object(
      'row', NULL, 'reason', 'not_due', 'code', v_head.code, 'next_attempt_at', v_head.next_attempt_at
    );
  END IF;

  v_lease := now() + make_interval(secs => p_lease_seconds);
  UPDATE public.gnet_status_pushes s
     SET state = 'sending',
         lease_until = v_lease,
         last_attempt_at = now()
   WHERE s.id = v_head.id;

  RETURN jsonb_build_object(
    'row', jsonb_build_object(
      'id', v_head.id,
      'booking_id', v_head.booking_id,
      'seq', v_head.seq,
      'code', v_head.code,
      'kind', v_head.kind,
      'extras', v_head.extras,
      'failed_attempts', v_head.failed_attempts,
      'lease_until', v_lease
    ),
    'reason', NULL,
    'code', v_head.code,
    'next_attempt_at', NULL
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_push_claim(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_push_claim(uuid, integer) TO service_role;

-- == 3. gnet_push_record (WR-01, WR-03) ===============================================================================
-- New: a failed result for a row that still has a live CANCEL or REJECT status row with a higher seq behind it turns
-- the row into 'superseded' (failed_attempts unchanged, next_attempt_at NULL, never exhausted, the legacy last_push_*
-- summary untouched: the CANCEL or REJECT record writes it). The obsolete code is therefore never retried ahead of the
-- cancel, and the next claim hands out the CANCEL or REJECT. The drain claims again on a superseded answer. A delivered
-- or refused result is recorded as in 111.
-- WR-03: the record is tied to its claim. p_lease_until is the lease_until the claim returned. A result is applied only
-- while the row is still 'sending' AND its lease_until equals p_lease_until; otherwise nothing is changed and the answer
-- carries 'stale', true. A sender whose lease ran out and whose row was claimed again therefore cannot overwrite the new
-- claimer's result. A NULL token (the default; a direct SQL call such as the 111 smoke, never the engine) is applied only
-- while the row's own lease is still running (lease_until > now()). Every result object carries 'stale'.
-- The sixth parameter makes this a NEW function: the five-argument one is dropped first, so exactly one gnet_push_record
-- exists and a five-argument call resolves to this one. Production code does not call it yet, so the drop affects nobody.
-- Everything else is the 111 record: retry counting, exhaustion, end of the exchange, the legacy summary.
DROP FUNCTION IF EXISTS public.gnet_push_record(uuid, text, text, integer, integer);

CREATE OR REPLACE FUNCTION public.gnet_push_record(
  p_id               uuid,
  p_result           text,
  p_error            text,
  p_retry_seconds    integer,
  p_max_auto_retries integer,
  p_lease_until      timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_booking_id uuid;
  v_row        public.gnet_status_pushes;
  v_attempts   integer;
  v_exhausted  boolean := false;
  v_closed     boolean := false;
BEGIN
  IF p_result IS NULL OR p_result NOT IN ('delivered', 'failed', 'refused') THEN
    RAISE EXCEPTION 'gnet_push_record: unknown result';
  END IF;
  IF p_result = 'failed' AND (p_retry_seconds IS NULL OR p_retry_seconds < 0
                              OR p_max_auto_retries IS NULL OR p_max_auto_retries < 0) THEN
    RAISE EXCEPTION 'gnet_push_record: retry settings required';
  END IF;

  SELECT s.booking_id INTO v_booking_id FROM public.gnet_status_pushes s WHERE s.id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'gnet_push_record: unknown row';
  END IF;

  PERFORM 1
     FROM public.gnet_bookings g
    WHERE g.booking_id = v_booking_id
      FOR UPDATE;

  SELECT * INTO v_row FROM public.gnet_status_pushes s WHERE s.id = p_id;
  IF v_row.state <> 'sending'
     OR (p_lease_until IS NOT NULL AND v_row.lease_until IS DISTINCT FROM p_lease_until)
     OR (p_lease_until IS NULL AND (v_row.lease_until IS NULL OR v_row.lease_until <= now())) THEN
    RETURN jsonb_build_object(
      'state', v_row.state,
      'failed_attempts', v_row.failed_attempts,
      'exhausted', false,
      'closed', false,
      'next_attempt_at', v_row.next_attempt_at,
      'stale', true
    );
  END IF;

  IF p_result = 'failed' AND EXISTS (
    SELECT 1 FROM public.gnet_status_pushes t
     WHERE t.booking_id = v_booking_id
       AND t.kind = 'status'
       AND t.code IN ('CANCEL', 'REJECT')
       AND t.state <> 'superseded'
       AND t.seq > v_row.seq
  ) THEN
    UPDATE public.gnet_status_pushes s
       SET state = 'superseded', lease_until = NULL, next_attempt_at = NULL, last_error = left(p_error, 400)
     WHERE s.id = p_id;
    RETURN jsonb_build_object(
      'state', 'superseded',
      'failed_attempts', v_row.failed_attempts,
      'exhausted', false,
      'closed', false,
      'next_attempt_at', NULL,
      'stale', false
    );
  END IF;

  IF p_result = 'delivered' THEN
    UPDATE public.gnet_status_pushes s
       SET state = 'delivered', delivered_at = now(), lease_until = NULL,
           last_error = NULL, next_attempt_at = NULL
     WHERE s.id = p_id;

    IF v_row.kind = 'status' AND v_row.code IN ('CANCEL', 'REJECT', 'NO_SHOW', 'CLOSE') THEN
      UPDATE public.gnet_bookings g
         SET exchange_closed_at = now(), exchange_closed_code = v_row.code
       WHERE g.booking_id = v_booking_id;
      UPDATE public.gnet_status_pushes s
         SET state = 'superseded', lease_until = NULL, next_attempt_at = NULL
       WHERE s.booking_id = v_booking_id
         AND s.id <> p_id
         AND s.state IN ('pending', 'sending', 'failed', 'exhausted', 'refused');
      v_closed := true;
    END IF;

  ELSIF p_result = 'failed' THEN
    v_attempts := v_row.failed_attempts + 1;
    IF v_attempts > p_max_auto_retries THEN
      UPDATE public.gnet_status_pushes s
         SET state = 'exhausted', failed_attempts = v_attempts, last_error = left(p_error, 400),
             lease_until = NULL, next_attempt_at = NULL
       WHERE s.id = p_id;
      v_exhausted := true;
    ELSE
      UPDATE public.gnet_status_pushes s
         SET state = 'failed', failed_attempts = v_attempts, last_error = left(p_error, 400),
             lease_until = NULL, next_attempt_at = now() + make_interval(secs => p_retry_seconds)
       WHERE s.id = p_id;
    END IF;

  ELSIF p_result = 'refused' THEN
    UPDATE public.gnet_status_pushes s
       SET state = 'refused', last_error = left(p_error, 400),
           lease_until = NULL, next_attempt_at = NULL
     WHERE s.id = p_id;
  END IF;

  -- Legacy summary for the readers that are still deployed (partner-price GET, TripEditPanel).
  UPDATE public.gnet_bookings g
     SET last_push_status = v_row.code,
         last_push_error = CASE WHEN p_result = 'delivered' THEN NULL ELSE left(p_error, 400) END,
         last_pushed_at = now()
   WHERE g.booking_id = v_booking_id;

  SELECT * INTO v_row FROM public.gnet_status_pushes s WHERE s.id = p_id;
  RETURN jsonb_build_object(
    'state', v_row.state,
    'failed_attempts', v_row.failed_attempts,
    'exhausted', v_exhausted,
    'closed', v_closed,
    'next_attempt_at', v_row.next_attempt_at,
    'stale', false
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_push_record(uuid, text, text, integer, integer, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_push_record(uuid, text, text, integer, integer, timestamptz) TO service_role;
