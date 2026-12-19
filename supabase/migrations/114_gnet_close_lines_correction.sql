-- Migration 114: gnet_close_lines_correction
-- Phase 98 (plan 98-02), requirement STAT-06. Decisions: D-17, D-18, D-19 (the closing total is base plus charge lines
-- and is recomputed in SQL), D-21 (a delivered CLOSE can be corrected for 30 days, one kind of message passes the closed
-- exchange), D-22 (every close is kept as a version), D-28 (this is migration 114; 111 and 112 are live and are not edited).
-- Applied LIVE by the orchestrator through the Supabase MCP (plan 98-17); this file is the source of truth.
-- 111 and 112 are live and not edited. gnet_push_claim (last defined in 112) and gnet_push_manual_resend (last defined in
-- 111) are re-created with CREATE OR REPLACE FUNCTION and keep their signatures; every other rule of theirs is copied
-- character for character. gnet_push_record and gnet_push_plan are NOT touched: 112 closes the exchange only when a
-- delivered row is of kind 'status', so a delivered correction (kind 'update') never moves exchange_closed_at or
-- exchange_closed_code. The two-argument gnet_close_trip(uuid, numeric) of 111 stays as it is, so a mixed deploy window
-- with Phase 97 code is harmless.
--
-- What this file adds
--   1. public.gnet_close_versions            one row per CLOSE sent (version 1 = first close, n+1 = each correction)
--   2. public.gnet_close_lines_total         internal: recomputes every charge line and the total from the raw minutes
--   3. public.gnet_close_trip_lines          first close with lines (CLOSE planned through gnet_push_plan, version 1)
--   4. public.gnet_close_correct             corrected CLOSE inside 30 days of the delivered one (version n+1)
--   5. public.gnet_push_claim                re-created: on an exchange closed by CLOSE only a CLOSE correction is handed out
--   6. public.gnet_push_manual_resend        re-created: "send again" works for a failed correction inside 30 days
--
-- Why a correction is an 'update' row: gnet_status_pushes_once forbids a second live status row for CLOSE, and
-- gnet_push_plan refuses a closed exchange by design (97 D-17). The correction RPC therefore inserts its own row of kind
-- 'update' with code CLOSE and extras {version, total_eur}; the claim and the manual re-send let exactly that kind of row
-- through an exchange closed by CLOSE (D-21, the one exception to 97 D-17) and for no other closed exchange.
-- Conventions: TEXT + CHECK never ENUM, schema-qualified names, SECURITY DEFINER with an empty search_path, service_role
-- only. Supabase default privileges hand EXECUTE to service_role on every new public function, so the internal helper
-- is also REVOKEd from service_role; a re-created definer function regains PUBLIC EXECUTE, so every REVOKE/GRANT is
-- restated after its CREATE OR REPLACE.

-- == 1. gnet_close_versions ===========================================================================================
-- One row per CLOSE that was planned: the base price the office confirmed, the charge lines it typed (lines with amount 0
-- are kept so a later correction still has the typed minutes, they are never sent) and the total. ledger_row_id points at
-- the ledger row that carried this version to GNet. ON DELETE CASCADE with the booking, SET NULL with the ledger row.
-- Deny-all RLS copied from 107 / 111: only the service role (which bypasses RLS) touches it.
CREATE TABLE IF NOT EXISTS public.gnet_close_versions (
  id            uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id    uuid          NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  version       integer       NOT NULL CHECK (version >= 1),
  base_eur      numeric(10,2) NOT NULL CHECK (base_eur > 0 AND base_eur <= 100000),
  lines         jsonb         NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(lines) = 'array'),
  total_eur     numeric(10,2) NOT NULL CHECK (total_eur > 0 AND total_eur <= 100000),
  created_at    timestamptz   NOT NULL DEFAULT now(),
  created_by    text          CHECK (created_by IS NULL OR char_length(created_by) <= 254),
  ledger_row_id uuid          REFERENCES public.gnet_status_pushes(id) ON DELETE SET NULL,
  CONSTRAINT gnet_close_versions_booking_version_key UNIQUE (booking_id, version)
);

CREATE INDEX IF NOT EXISTS gnet_close_versions_booking_idx
  ON public.gnet_close_versions (booking_id, version DESC);

ALTER TABLE public.gnet_close_versions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gnet_close_versions_no_public_read ON public.gnet_close_versions;
CREATE POLICY gnet_close_versions_no_public_read
  ON public.gnet_close_versions FOR SELECT
  USING (false);

DROP POLICY IF EXISTS gnet_close_versions_no_public_insert ON public.gnet_close_versions;
CREATE POLICY gnet_close_versions_no_public_insert
  ON public.gnet_close_versions FOR INSERT
  WITH CHECK (false);

DROP POLICY IF EXISTS gnet_close_versions_no_public_update ON public.gnet_close_versions;
CREATE POLICY gnet_close_versions_no_public_update
  ON public.gnet_close_versions FOR UPDATE
  USING (false);

DROP POLICY IF EXISTS gnet_close_versions_no_public_delete ON public.gnet_close_versions;
CREATE POLICY gnet_close_versions_no_public_delete
  ON public.gnet_close_versions FOR DELETE
  USING (false);

REVOKE ALL ON public.gnet_close_versions FROM anon, authenticated;

-- == 2. gnet_close_lines_total ========================================================================================
-- The defence for D-19: the browser never supplies an amount, and even the server-built lines are recomputed here.
-- One line: {kind 'pickup'|'stop', position null|1..20, minutes, free_minutes, charged_minutes, blocks, rate_eur,
-- amount_eur}. A stop has free_minutes 0 and a position (unique, 1..20); the pickup has no position and 0..240 free
-- minutes; at most one pickup; minutes 0..480; at most 21 lines. charged_minutes = greatest(0, minutes - free_minutes),
-- blocks = ceil(charged_minutes / 15.0), amount_eur = round(blocks * rate_eur, 2) (numeric, no float). Returns
-- round(p_base, 2) + sum(amount_eur), or NULL when anything disagrees or the total is outside (0, 100000].
CREATE OR REPLACE FUNCTION public.gnet_close_lines_total(
  p_base  numeric,
  p_lines jsonb
)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_line     jsonb;
  v_kind     text;
  v_pos      integer;
  v_seen     integer[] := ARRAY[]::integer[];
  v_pickups  integer := 0;
  v_minutes  numeric;
  v_free     numeric;
  v_charged  numeric;
  v_blocks   integer;
  v_rate     numeric;
  v_amount   numeric;
  v_sum      numeric := 0;
  v_total    numeric;
BEGIN
  IF p_base IS NULL OR round(p_base, 2) <= 0 OR round(p_base, 2) > 100000 THEN
    RETURN NULL;
  END IF;
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) > 21 THEN
    RETURN NULL;
  END IF;

  FOR v_line IN SELECT e.value FROM jsonb_array_elements(p_lines) AS e(value) LOOP
    IF jsonb_typeof(v_line) <> 'object' THEN
      RETURN NULL;
    END IF;
    v_kind := CASE WHEN jsonb_typeof(v_line -> 'kind') = 'string' THEN v_line ->> 'kind' ELSE NULL END;
    IF v_kind IS NULL OR v_kind NOT IN ('pickup', 'stop') THEN
      RETURN NULL;
    END IF;

    IF jsonb_typeof(v_line -> 'minutes') IS DISTINCT FROM 'number'
       OR jsonb_typeof(v_line -> 'free_minutes') IS DISTINCT FROM 'number'
       OR jsonb_typeof(v_line -> 'charged_minutes') IS DISTINCT FROM 'number'
       OR jsonb_typeof(v_line -> 'blocks') IS DISTINCT FROM 'number'
       OR jsonb_typeof(v_line -> 'rate_eur') IS DISTINCT FROM 'number'
       OR jsonb_typeof(v_line -> 'amount_eur') IS DISTINCT FROM 'number' THEN
      RETURN NULL;
    END IF;

    v_minutes := (v_line ->> 'minutes')::numeric;
    v_free    := (v_line ->> 'free_minutes')::numeric;
    v_rate    := (v_line ->> 'rate_eur')::numeric;
    IF v_minutes <> trunc(v_minutes) OR v_minutes < 0 OR v_minutes > 480 THEN
      RETURN NULL;
    END IF;
    IF v_free <> trunc(v_free) OR v_free < 0 THEN
      RETURN NULL;
    END IF;
    IF v_rate < 0 OR v_rate > 100000 THEN
      RETURN NULL;
    END IF;

    IF v_kind = 'pickup' THEN
      IF v_line -> 'position' IS NOT NULL AND jsonb_typeof(v_line -> 'position') <> 'null' THEN
        RETURN NULL;
      END IF;
      IF v_free > 240 THEN
        RETURN NULL;
      END IF;
      v_pickups := v_pickups + 1;
      IF v_pickups > 1 THEN
        RETURN NULL;
      END IF;
    ELSE
      IF jsonb_typeof(v_line -> 'position') IS DISTINCT FROM 'number' THEN
        RETURN NULL;
      END IF;
      IF (v_line ->> 'position')::numeric <> trunc((v_line ->> 'position')::numeric)
         OR (v_line ->> 'position')::numeric < 1 OR (v_line ->> 'position')::numeric > 20 THEN
        RETURN NULL;
      END IF;
      v_pos := (v_line ->> 'position')::integer;
      IF v_pos = ANY (v_seen) THEN
        RETURN NULL;
      END IF;
      v_seen := v_seen || v_pos;
      IF v_free <> 0 THEN
        RETURN NULL;
      END IF;
    END IF;

    v_charged := greatest(0, v_minutes - v_free);
    v_blocks  := ceil(v_charged / 15.0)::integer;
    v_amount  := round(v_blocks * v_rate, 2);

    IF (v_line ->> 'charged_minutes')::numeric <> v_charged
       OR (v_line ->> 'blocks')::numeric <> v_blocks
       OR (v_line ->> 'amount_eur')::numeric <> v_amount THEN
      RETURN NULL;
    END IF;

    v_sum := v_sum + v_amount;
  END LOOP;

  v_total := round(p_base, 2) + v_sum;
  IF v_total <= 0 OR v_total > 100000 THEN
    RETURN NULL;
  END IF;
  RETURN v_total;
EXCEPTION
  WHEN data_exception THEN
    RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_close_lines_total(numeric, jsonb) FROM PUBLIC, anon, authenticated;
-- Supabase default privileges also hand EXECUTE to service_role on every new public function; this helper is called only
-- by the two definer functions below (which run as its owner), so service_role loses it too.
REVOKE EXECUTE ON FUNCTION public.gnet_close_lines_total(numeric, jsonb) FROM service_role;

-- == 3. gnet_close_trip_lines =========================================================================================
-- The office closes a completed partner trip with charge lines (D-17..D-19). The gates are those of gnet_close_trip
-- (111): no GNet row, exchange over, bad amounts, booking not completed, a CLOSE already on its way. The total is
-- recomputed from base and lines in SQL; the browser never supplies an amount. CLOSE is planned through gnet_push_plan
-- with extras {version 1, total_eur}; version 1 is stored linked to that ledger row and the total goes into
-- gnet_bookings.closed_total_eur. The agreed partner price is never written (D-19, 97 D-22).
CREATE OR REPLACE FUNCTION public.gnet_close_trip_lines(
  p_booking_id uuid,
  p_base_eur   numeric,
  p_lines      jsonb,
  p_actor      text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_closed_at timestamptz;
  v_status    text;
  v_total     numeric;
  v_plan      jsonb;
  v_ledger    uuid;
BEGIN
  SELECT g.exchange_closed_at INTO v_closed_at
    FROM public.gnet_bookings g
   WHERE g.booking_id = p_booking_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_gnet', 'version', NULL, 'closed_total_eur', NULL,
                              'correctable_until', NULL, 'watchdog_key', NULL);
  END IF;
  IF v_closed_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'exchange_closed', 'version', NULL, 'closed_total_eur', NULL,
                              'correctable_until', NULL, 'watchdog_key', NULL);
  END IF;

  v_total := public.gnet_close_lines_total(p_base_eur, p_lines);
  IF v_total IS NULL THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'bad_lines', 'version', NULL, 'closed_total_eur', NULL,
                              'correctable_until', NULL, 'watchdog_key', NULL);
  END IF;

  SELECT b.status INTO v_status FROM public.bookings b WHERE b.id = p_booking_id;
  IF v_status IS DISTINCT FROM 'completed' THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_completed', 'version', NULL, 'closed_total_eur', NULL,
                              'correctable_until', NULL, 'watchdog_key', NULL);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.gnet_status_pushes s
     WHERE s.booking_id = p_booking_id
       AND s.kind = 'status'
       AND s.code = 'CLOSE' AND s.state <> 'superseded'
  ) THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'already_closing', 'version', NULL, 'closed_total_eur', NULL,
                              'correctable_until', NULL, 'watchdog_key', NULL);
  END IF;

  v_plan := public.gnet_push_plan(
    p_booking_id, 'CLOSE', 'status', jsonb_build_object('version', 1, 'total_eur', v_total::text)
  );
  IF COALESCE((v_plan ->> 'planned')::integer, 0) = 0 THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', v_plan ->> 'reason', 'version', NULL, 'closed_total_eur', NULL,
                              'correctable_until', NULL, 'watchdog_key', NULL);
  END IF;

  SELECT s.id INTO v_ledger
    FROM public.gnet_status_pushes s
   WHERE s.booking_id = p_booking_id
     AND s.kind = 'status'
     AND s.code = 'CLOSE'
     AND s.state <> 'superseded';

  INSERT INTO public.gnet_close_versions (booking_id, version, base_eur, lines, total_eur, created_by, ledger_row_id)
  VALUES (p_booking_id, 1, round(p_base_eur, 2), p_lines, v_total, left(p_actor, 254), v_ledger);

  UPDATE public.gnet_bookings g
     SET closed_total_eur = v_total
   WHERE g.booking_id = p_booking_id;

  RETURN jsonb_build_object(
    'status', 'planned',
    'reason', NULL,
    'version', 1,
    'closed_total_eur', v_total,
    'correctable_until', NULL,
    'watchdog_key', v_plan ->> 'watchdog_key'
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_close_trip_lines(uuid, numeric, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_close_trip_lines(uuid, numeric, jsonb, text) TO service_role;

-- == 4. gnet_close_correct ============================================================================================
-- The corrected CLOSE (D-21, D-22). Refused unless the exchange was closed by CLOSE (not_closed) and no more than 30 days
-- have passed since it was closed (window_over; a correction at exactly closed_at + 30 days is still accepted). Inside
-- the booking lock: any correction row not yet delivered is superseded (only the newest version goes out), a legacy
-- closed trip with no version row first gets a version-1 snapshot (base = closed_total_eur, else the agreed price, no
-- lines, created_by 'legacy'), then version n+1 and one ledger row (kind 'update', code CLOSE, state pending, extras
-- {version, total_eur}) are inserted, closed_total_eur follows, and a gnet.push watchdog is enqueued. gnet_push_plan is not
-- called: it refuses a closed exchange by design. The row is handed out by the carve-out of gnet_push_claim below.
CREATE OR REPLACE FUNCTION public.gnet_close_correct(
  p_booking_id uuid,
  p_base_eur   numeric,
  p_lines      jsonb,
  p_actor      text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_closed_at     timestamptz;
  v_closed_code   text;
  v_closed_total  numeric;
  v_agreed        numeric;
  v_until         timestamptz;
  v_total         numeric;
  v_next          integer;
  v_legacy_base   numeric;
  v_legacy_ledger uuid;
  v_ledger        uuid;
  v_key           text;
BEGIN
  SELECT g.exchange_closed_at, g.exchange_closed_code, g.closed_total_eur, g.agreed_amount_eur
    INTO v_closed_at, v_closed_code, v_closed_total, v_agreed
    FROM public.gnet_bookings g
   WHERE g.booking_id = p_booking_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_gnet', 'version', NULL, 'closed_total_eur', NULL,
                              'correctable_until', NULL, 'watchdog_key', NULL);
  END IF;
  IF v_closed_at IS NULL OR v_closed_code IS DISTINCT FROM 'CLOSE' THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_closed', 'version', NULL, 'closed_total_eur', NULL,
                              'correctable_until', NULL, 'watchdog_key', NULL);
  END IF;
  v_until := v_closed_at + interval '30 days';
  IF now() > v_closed_at + interval '30 days' THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'window_over', 'version', NULL, 'closed_total_eur', NULL,
                              'correctable_until', v_until, 'watchdog_key', NULL);
  END IF;

  v_total := public.gnet_close_lines_total(p_base_eur, p_lines);
  IF v_total IS NULL THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'bad_lines', 'version', NULL, 'closed_total_eur', NULL,
                              'correctable_until', v_until, 'watchdog_key', NULL);
  END IF;

  SELECT max(v.version) INTO v_next FROM public.gnet_close_versions v WHERE v.booking_id = p_booking_id;
  IF v_next IS NULL THEN
    -- A trip closed with the Phase 97 two-argument gnet_close_trip has no version row: snapshot it as version 1.
    v_legacy_base := COALESCE(v_closed_total, v_agreed);
    IF v_legacy_base IS NULL OR v_legacy_base <= 0 OR v_legacy_base > 100000 THEN
      RETURN jsonb_build_object('status', 'refused', 'reason', 'bad_lines', 'version', NULL, 'closed_total_eur', NULL,
                                'correctable_until', v_until, 'watchdog_key', NULL);
    END IF;
    SELECT s.id INTO v_legacy_ledger
      FROM public.gnet_status_pushes s
     WHERE s.booking_id = p_booking_id
       AND s.kind = 'status'
       AND s.code = 'CLOSE'
       AND s.state = 'delivered'
     ORDER BY s.seq DESC
     LIMIT 1;
    INSERT INTO public.gnet_close_versions (booking_id, version, base_eur, lines, total_eur, created_by, ledger_row_id)
    VALUES (p_booking_id, 1, round(v_legacy_base, 2), '[]'::jsonb, round(v_legacy_base, 2), 'legacy', v_legacy_ledger);
    v_next := 2;
  ELSE
    v_next := v_next + 1;
  END IF;

  UPDATE public.gnet_status_pushes s
     SET state = 'superseded', lease_until = NULL, next_attempt_at = NULL
   WHERE s.booking_id = p_booking_id
     AND s.kind = 'update'
     AND s.code = 'CLOSE'
     AND s.state IN ('pending', 'failed', 'exhausted', 'refused');

  INSERT INTO public.gnet_status_pushes (booking_id, code, kind, state, extras)
  VALUES (p_booking_id, 'CLOSE', 'update', 'pending',
          jsonb_build_object('version', v_next, 'total_eur', v_total::text))
  RETURNING id INTO v_ledger;

  INSERT INTO public.gnet_close_versions (booking_id, version, base_eur, lines, total_eur, created_by, ledger_row_id)
  VALUES (p_booking_id, v_next, round(p_base_eur, 2), p_lines, v_total, left(p_actor, 254), v_ledger);

  UPDATE public.gnet_bookings g
     SET closed_total_eur = v_total
   WHERE g.booking_id = p_booking_id;

  v_key := 'gnet.push:' || p_booking_id::text || ':s' || floor(extract(epoch from now()))::bigint::text;
  PERFORM public.outbox_enqueue(
    'gnet.push', 'booking', p_booking_id, v_key, now() + interval '60 seconds'
  );

  RETURN jsonb_build_object(
    'status', 'planned',
    'reason', NULL,
    'version', v_next,
    'closed_total_eur', v_total,
    'correctable_until', v_until,
    'watchdog_key', v_key
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_close_correct(uuid, numeric, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_close_correct(uuid, numeric, jsonb, text) TO service_role;

-- == 5. gnet_push_claim (D-21 carve-out) ==============================================================================
-- The 112 claim, copied character for character, with one narrow exception to 97 D-17. An exchange closed with any code
-- other than CLOSE still answers exchange_closed. An exchange closed with CLOSE hands out only open rows of kind 'update'
-- and code CLOSE (a CLOSE correction from gnet_close_correct); with no such row it answers exchange_closed, not
-- nothing_open. Nothing else passes a closed exchange.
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
  v_closed_code text;
  v_correction_only boolean := false;
  v_status    text;
  v_head      public.gnet_status_pushes;
  v_lease     timestamptz;
BEGIN
  SELECT g.exchange_closed_at, g.exchange_closed_code INTO v_closed_at, v_closed_code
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
    IF v_closed_code IS DISTINCT FROM 'CLOSE' THEN
      RETURN jsonb_build_object('row', NULL, 'reason', 'exchange_closed', 'code', NULL, 'next_attempt_at', NULL);
    END IF;
    v_correction_only := true;
  END IF;

  SELECT b.status INTO v_status FROM public.bookings b WHERE b.id = p_booking_id;

  LOOP
    SELECT * INTO v_head
      FROM public.gnet_status_pushes s
     WHERE s.booking_id = p_booking_id
       AND s.state IN ('pending', 'sending', 'failed', 'exhausted', 'refused')
       AND (NOT v_correction_only OR (s.kind = 'update' AND s.code = 'CLOSE'))
     ORDER BY s.seq LIMIT 1;
    IF NOT FOUND THEN
      IF v_correction_only THEN
        RETURN jsonb_build_object('row', NULL, 'reason', 'exchange_closed', 'code', NULL, 'next_attempt_at', NULL);
      END IF;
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

-- == 6. gnet_push_manual_resend (D-21, D-12 carve-out) ================================================================
-- The 111 "send again", copied character for character, with the same narrow exception. An exchange closed with a code
-- other than CLOSE, or closed by CLOSE more than 30 days ago, still answers status closed. Inside the window an exchange
-- closed by CLOSE resets and counts only rows of kind 'update' and code CLOSE: a failed, exhausted or refused correction
-- (or one whose lease ran out) goes back to pending with a fresh attempt budget; delivered rows are never touched.
CREATE OR REPLACE FUNCTION public.gnet_push_manual_resend(p_booking_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_closed_at timestamptz;
  v_closed_code text;
  v_correction_only boolean := false;
  v_reset     integer;
  v_pending   integer;
  v_open      integer;
  v_key       text;
BEGIN
  SELECT g.exchange_closed_at, g.exchange_closed_code INTO v_closed_at, v_closed_code
    FROM public.gnet_bookings g
   WHERE g.booking_id = p_booking_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'no_row', 'reset', 0, 'open', 0, 'watchdog_key', NULL);
  END IF;
  IF v_closed_at IS NOT NULL THEN
    IF v_closed_code IS DISTINCT FROM 'CLOSE' OR now() > v_closed_at + interval '30 days' THEN
      RETURN jsonb_build_object('status', 'closed', 'reset', 0, 'open', 0, 'watchdog_key', NULL);
    END IF;
    v_correction_only := true;
  END IF;

  UPDATE public.gnet_status_pushes s
     SET state = 'pending', failed_attempts = 0, next_attempt_at = NULL, lease_until = NULL, last_error = NULL
   WHERE s.booking_id = p_booking_id
     AND (s.state IN ('failed', 'exhausted', 'refused')
          OR (s.state = 'sending' AND (s.lease_until IS NULL OR s.lease_until <= now())))
     AND (NOT v_correction_only OR (s.kind = 'update' AND s.code = 'CLOSE'));
  GET DIAGNOSTICS v_reset = ROW_COUNT;

  SELECT count(*) FILTER (WHERE s.state = 'pending'),
         count(*) FILTER (WHERE s.state IN ('pending', 'sending', 'failed', 'exhausted', 'refused'))
    INTO v_pending, v_open
    FROM public.gnet_status_pushes s
   WHERE s.booking_id = p_booking_id
     AND (NOT v_correction_only OR (s.kind = 'update' AND s.code = 'CLOSE'));

  IF v_reset = 0 AND v_pending = 0 THEN
    RETURN jsonb_build_object('status', 'nothing', 'reset', 0, 'open', v_open, 'watchdog_key', NULL);
  END IF;

  v_key := 'gnet.push:' || p_booking_id::text || ':s' || floor(extract(epoch from now()))::bigint::text;
  PERFORM public.outbox_enqueue(
    'gnet.push', 'booking', p_booking_id, v_key, now() + interval '60 seconds'
  );
  RETURN jsonb_build_object('status', 'queued', 'reset', v_reset, 'open', v_open, 'watchdog_key', v_key);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_push_manual_resend(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_push_manual_resend(uuid) TO service_role;
