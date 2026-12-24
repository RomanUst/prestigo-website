-- Migration 111: gnet_status_pushes
-- Phase 97 — Reliable status delivery (plan 97-01), requirements STAT-01, STAT-02, STAT-09, STAT-10.
-- Applied LIVE by the orchestrator through the Supabase MCP (plan 97-03); this file is the source of truth.
-- Additive: the deployed code keeps writing gnet_bookings.last_push_status / last_push_error / last_pushed_at and never
-- reads anything created here, so the deploy window needs no coordination. gnet_push_record keeps those three columns
-- up to date as a denormalised summary for the old readers.
--
-- What it adds
--   1. gnet_bookings: exchange_closed_at, exchange_closed_code, declined_at, decline_reason_code, decline_comment,
--      closed_total_eur.
--   2. public.gnet_status_pushes: one ledger row per (booking, code) plus append-only 'update' rows. The partial unique
--      index gnet_status_pushes_once makes a second live status row for one code impossible.
--   3. public.gnet_push_chain_rank(text): CONFIRMED 1 .. CLOSE 7, NULL for the terminal codes.
--   4. public.gnet_push_plan(...): decides, under a FOR UPDATE lock of the booking's gnet_bookings row, which rows to add.
--   5. public.gnet_push_claim(...): hands out only the head (lowest seq) of the booking's undelivered rows.
--   6. public.gnet_push_record(...): records one send result: retry counting, exhaustion, end of the exchange.
--   7-11. decline, close, manual re-send, partner cancel, sign-in alert throttle (added with the next tasks).
--   12. gnet_push_backfill_legacy(): fills the ledger for the existing bookings (added with the last task).
--
-- Why in Postgres: only the database can serialise the many Vercel instances that push for one booking at once. Every
-- ordering and once-only rule lives here; TypeScript only sends what the claim hands out.
-- Conventions: TEXT + CHECK never ENUM, schema-qualified names, SECURITY DEFINER with an empty search_path, service_role
-- only (a re-created SECURITY DEFINER function regains PUBLIC EXECUTE, so every function is re-REVOKEd), IF NOT EXISTS /
-- CREATE OR REPLACE everywhere so a re-apply is harmless.

-- == 1. gnet_bookings: exchange, decline and close columns ============================================================
-- exchange_closed_at is set when CANCEL, REJECT, NO_SHOW or CLOSE is delivered (D-17) or the partner cancelled
-- (PARTNER_CANCEL); from then on nothing is planned or sent for the booking. decline_* and declined_at record the
-- office's decline of a received reservation (D-01..D-04); closed_total_eur is the total confirmed in the close dialog
-- and never overwrites the agreed partner price (D-22). A CHECK on a NULL column value passes, so no IS NULL OR is needed
-- in the two list checks.
ALTER TABLE public.gnet_bookings
  ADD COLUMN IF NOT EXISTS exchange_closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS exchange_closed_code text,
  ADD COLUMN IF NOT EXISTS declined_at timestamptz,
  ADD COLUMN IF NOT EXISTS decline_reason_code text,
  ADD COLUMN IF NOT EXISTS decline_comment text,
  ADD COLUMN IF NOT EXISTS closed_total_eur numeric(10,2);

ALTER TABLE public.gnet_bookings DROP CONSTRAINT IF EXISTS gnet_bookings_exchange_closed_code_check;
ALTER TABLE public.gnet_bookings
  ADD CONSTRAINT gnet_bookings_exchange_closed_code_check
  CHECK (exchange_closed_code IN (
    'CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION', 'PASSENGER_ON_BOARD', 'COMPLETE', 'CLOSE',
    'CANCEL', 'REJECT', 'NO_SHOW', 'PARTNER_CANCEL'
  ));

ALTER TABLE public.gnet_bookings DROP CONSTRAINT IF EXISTS gnet_bookings_decline_reason_code_check;
ALTER TABLE public.gnet_bookings
  ADD CONSTRAINT gnet_bookings_decline_reason_code_check
  CHECK (decline_reason_code IN ('no_vehicle', 'outside_area', 'class_unavailable', 'too_late', 'other'));

ALTER TABLE public.gnet_bookings DROP CONSTRAINT IF EXISTS gnet_bookings_decline_comment_check;
ALTER TABLE public.gnet_bookings
  ADD CONSTRAINT gnet_bookings_decline_comment_check
  CHECK (decline_comment IS NULL OR char_length(decline_comment) <= 300);

ALTER TABLE public.gnet_bookings DROP CONSTRAINT IF EXISTS gnet_bookings_closed_total_eur_check;
ALTER TABLE public.gnet_bookings
  ADD CONSTRAINT gnet_bookings_closed_total_eur_check
  CHECK (closed_total_eur IS NULL OR (closed_total_eur > 0 AND closed_total_eur <= 100000));

-- == 2. gnet_status_pushes: the per-code delivery ledger ==============================================================
-- One row per (booking, code) for the status codes, plus append-only 'update' rows (a repeat of the furthest delivered
-- chain code with fresh chauffeur and price data, D-08/D-21). seq is the global send order. failed_attempts counts failed
-- sends of this row. last_error is free text from the partner call (not the outbox last_error code). ON DELETE CASCADE:
-- the rows are derived from the booking and carry no personal data (Phase 100 removal of test bookings needs it).
CREATE TABLE IF NOT EXISTS public.gnet_status_pushes (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id       uuid        NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  seq              bigint      GENERATED ALWAYS AS IDENTITY,
  code             text        NOT NULL,
  kind             text        NOT NULL DEFAULT 'status',
  state            text        NOT NULL DEFAULT 'pending',
  failed_attempts  integer     NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  last_error       text        CHECK (last_error IS NULL OR char_length(last_error) <= 400),
  last_attempt_at  timestamptz,
  next_attempt_at  timestamptz,
  delivered_at     timestamptz,
  lease_until      timestamptz,
  extras           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gnet_status_pushes_code_check
    CHECK (code IN (
      'CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION', 'PASSENGER_ON_BOARD', 'COMPLETE', 'CLOSE',
      'CANCEL', 'REJECT', 'NO_SHOW'
    )),
  CONSTRAINT gnet_status_pushes_state_check
    CHECK (state IN ('pending', 'sending', 'delivered', 'failed', 'exhausted', 'refused', 'superseded')),
  CONSTRAINT gnet_status_pushes_kind_check
    CHECK (kind IN ('status', 'update'))
);

CREATE INDEX IF NOT EXISTS gnet_status_pushes_booking_seq_idx
  ON public.gnet_status_pushes (booking_id, seq);

-- "Each code reaches GNet once": the database refuses a second live status row for one code (D-05, D-07).
CREATE UNIQUE INDEX IF NOT EXISTS gnet_status_pushes_once
  ON public.gnet_status_pushes (booking_id, code)
  WHERE kind = 'status' AND state <> 'superseded';

-- RLS lockdown, copied from 039: service role only; anon and authenticated cannot read or write.
ALTER TABLE public.gnet_status_pushes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gnet_status_pushes_no_public_read ON public.gnet_status_pushes;
CREATE POLICY gnet_status_pushes_no_public_read
  ON public.gnet_status_pushes FOR SELECT
  USING (false);

DROP POLICY IF EXISTS gnet_status_pushes_no_public_insert ON public.gnet_status_pushes;
CREATE POLICY gnet_status_pushes_no_public_insert
  ON public.gnet_status_pushes FOR INSERT
  WITH CHECK (false);

DROP POLICY IF EXISTS gnet_status_pushes_no_public_update ON public.gnet_status_pushes;
CREATE POLICY gnet_status_pushes_no_public_update
  ON public.gnet_status_pushes FOR UPDATE
  USING (false);

DROP POLICY IF EXISTS gnet_status_pushes_no_public_delete ON public.gnet_status_pushes;
CREATE POLICY gnet_status_pushes_no_public_delete
  ON public.gnet_status_pushes FOR DELETE
  USING (false);

REVOKE ALL ON public.gnet_status_pushes FROM anon, authenticated;

-- == 3. gnet_push_chain_rank ==========================================================================================
-- The order of the chain codes. CANCEL, REJECT and NO_SHOW are not part of the chain (NULL).
CREATE OR REPLACE FUNCTION public.gnet_push_chain_rank(p_code text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE p_code
    WHEN 'CONFIRMED' THEN 1
    WHEN 'ASSIGNED' THEN 2
    WHEN 'EN_ROUTE' THEN 3
    WHEN 'ON_LOCATION' THEN 4
    WHEN 'PASSENGER_ON_BOARD' THEN 5
    WHEN 'COMPLETE' THEN 6
    WHEN 'CLOSE' THEN 7
    ELSE NULL
  END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_push_chain_rank(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_push_chain_rank(text) TO service_role;

-- == 4. gnet_push_plan ================================================================================================
-- Decides what goes to GNet for one dispatch step. The first statement locks the booking's gnet_bookings row FOR UPDATE:
-- that is the per-booking mutex, so two concurrent pushes for assigned and en_route plan one after the other and the
-- second sees the first's rows. Rules, in order:
--   (a) no gnet_bookings row: nothing (no_row).            (b) exchange already closed: nothing (exchange_closed).
--   (c) booking status gate: cancelled allows only CANCEL/REJECT, no_show only NO_SHOW, completed refuses kind 'update'.
--   (d) a chain code or NO_SHOW: a target at or below the furthest planned rank plans nothing (step back, replay, double
--       click: D-05, D-07); otherwise every missing chain row up to the target is inserted pending in chain order
--       (back-fill, D-06). NO_SHOW back-fills at most to ON_LOCATION and then adds the NO_SHOW row (D-16).
--   (e) CANCEL / REJECT: no back-fill (GNet accepts both from BOOKING_REQUEST or CONFIRMED); pending, failed and exhausted
--       rows are superseded, sending rows finish and the claim keeps the new row behind them.
--   (f) kind 'update': one row repeating the furthest delivered chain code (never CLOSE), only when nothing is waiting
--       (D-08, D-21).
-- Every insert enqueues one gnet.push outbox row, available after 60 seconds, as the retry and crash watchdog (STAT-10).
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
    -- (f) repeat the furthest delivered chain code with fresh data
    SELECT s.code INTO v_code
      FROM public.gnet_status_pushes s
     WHERE s.booking_id = p_booking_id
       AND s.kind = 'status'
       AND s.state = 'delivered'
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

-- == 5. gnet_push_claim ===============================================================================================
-- Hands out at most ONE row: the head, the lowest-seq row of the booking whose state is pending, sending, failed,
-- exhausted or refused. A later row never overtakes an undelivered earlier one (head-of-line blocking is intended:
-- FI-10, D-12). A pending row, a retry-due failed row and a sending row whose lease expired are claimed: state sending,
-- lease_until = now() + p_lease_seconds. Anything else answers with a reason and no row.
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
  v_head      public.gnet_status_pushes;
BEGIN
  SELECT g.exchange_closed_at INTO v_closed_at
    FROM public.gnet_bookings g
   WHERE g.booking_id = p_booking_id
     FOR UPDATE;
  v_found := FOUND;

  IF NOT v_found THEN
    RETURN jsonb_build_object('row', NULL, 'reason', 'no_row', 'code', NULL, 'next_attempt_at', NULL);
  END IF;
  IF v_closed_at IS NOT NULL THEN
    RETURN jsonb_build_object('row', NULL, 'reason', 'exchange_closed', 'code', NULL, 'next_attempt_at', NULL);
  END IF;

  SELECT * INTO v_head
    FROM public.gnet_status_pushes s
   WHERE s.booking_id = p_booking_id
     AND s.state IN ('pending', 'sending', 'failed', 'exhausted', 'refused')
   ORDER BY s.seq LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('row', NULL, 'reason', 'nothing_open', 'code', NULL, 'next_attempt_at', NULL);
  END IF;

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

  UPDATE public.gnet_status_pushes s
     SET state = 'sending',
         lease_until = now() + make_interval(secs => p_lease_seconds),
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
      'failed_attempts', v_head.failed_attempts
    ),
    'reason', NULL,
    'code', v_head.code,
    'next_attempt_at', NULL
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_push_claim(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_push_claim(uuid, integer) TO service_role;

-- == 6. gnet_push_record ==============================================================================================
-- Records the result of one send for a row that is still 'sending'; any other state returns the current state untouched
-- (a late or duplicate record changes nothing). Results:
--   delivered: state delivered. When the row is a status row of CANCEL, REJECT, NO_SHOW or CLOSE the exchange ends in the
--              same transaction: gnet_bookings.exchange_closed_at/_code are set and every other open row is superseded (D-17).
--   failed:    failed_attempts + 1. Up to p_max_auto_retries failures the row is failed with next_attempt_at = now() +
--              p_retry_seconds; the next failure (first attempt plus p_max_auto_retries retries) makes it exhausted and
--              returns exhausted = true exactly once (D-10, D-20).
--   refused:   state refused, no next attempt: a CANCEL GNet refuses is never retried automatically (D-19).
-- The legacy summary (last_push_status/_error/_pushed_at) is refreshed so the still-deployed reader keeps working.
CREATE OR REPLACE FUNCTION public.gnet_push_record(
  p_id               uuid,
  p_result           text,
  p_error            text,
  p_retry_seconds    integer,
  p_max_auto_retries integer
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
  IF v_row.state <> 'sending' THEN
    RETURN jsonb_build_object(
      'state', v_row.state,
      'failed_attempts', v_row.failed_attempts,
      'exhausted', false,
      'closed', false,
      'next_attempt_at', v_row.next_attempt_at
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
    'next_attempt_at', v_row.next_attempt_at
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_push_record(uuid, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_push_record(uuid, text, text, integer, integer) TO service_role;

-- == 7. gnet_decline_reservation ======================================================================================
-- The office declines a received reservation that is still pending (D-01..D-04, STAT-09). One transaction: the booking
-- moves pending -> cancelled through the one status writer (source admin_gnet_decline, the status log records the actor),
-- the decline columns are stored, and one REJECT row is planned. Nothing is written before advance_booking_status
-- applied, so a lost race leaves no half-declined booking. A decline is final: any second decline is refused.
-- The comment is stored as plain text (trimmed, at most 300 characters); the partner-facing sentence is composed in
-- TypeScript (plan 97-02 declineProviderNote).
CREATE OR REPLACE FUNCTION public.gnet_decline_reservation(
  p_booking_id  uuid,
  p_reason_code text,
  p_comment     text,
  p_actor_id    text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_closed_at   timestamptz;
  v_declined_at timestamptz;
  v_status      text;
  v_ref         text;
  v_adv         jsonb;
  v_plan        jsonb;
BEGIN
  SELECT g.exchange_closed_at, g.declined_at INTO v_closed_at, v_declined_at
    FROM public.gnet_bookings g
   WHERE g.booking_id = p_booking_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_gnet', 'booking_reference', NULL, 'watchdog_key', NULL);
  END IF;
  IF v_closed_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'exchange_closed', 'booking_reference', NULL, 'watchdog_key', NULL);
  END IF;
  IF v_declined_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'already_declined', 'booking_reference', NULL, 'watchdog_key', NULL);
  END IF;
  IF p_reason_code IS NULL OR p_reason_code NOT IN ('no_vehicle', 'outside_area', 'class_unavailable', 'too_late', 'other') THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'bad_reason', 'booking_reference', NULL, 'watchdog_key', NULL);
  END IF;

  SELECT b.status, b.booking_reference INTO v_status, v_ref
    FROM public.bookings b WHERE b.id = p_booking_id FOR UPDATE;
  IF v_status IS DISTINCT FROM 'pending' THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_pending', 'booking_reference', v_ref, 'watchdog_key', NULL);
  END IF;

  v_adv := public.advance_booking_status(p_booking_id, 'pending', 'cancelled', 'admin', p_actor_id, 'admin_gnet_decline', '{}'::jsonb);
  IF COALESCE((v_adv ->> 'applied')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_pending', 'booking_reference', v_ref, 'watchdog_key', NULL);
  END IF;

  UPDATE public.gnet_bookings g
     SET declined_at = now(),
         decline_reason_code = p_reason_code,
         decline_comment = NULLIF(left(btrim(p_comment), 300), '')
   WHERE g.booking_id = p_booking_id;

  v_plan := public.gnet_push_plan(p_booking_id, 'REJECT', 'status', jsonb_build_object('reason_code', p_reason_code));

  RETURN jsonb_build_object(
    'status', 'declined',
    'reason', NULL,
    'booking_reference', v_ref,
    'watchdog_key', v_plan ->> 'watchdog_key'
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_decline_reservation(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_decline_reservation(uuid, text, text, text) TO service_role;

-- == 8. gnet_close_trip ===============================================================================================
-- The office closes a completed partner trip (D-13, D-14, D-22). The total confirmed in the dialog goes into its own
-- column closed_total_eur; the agreed partner price is left alone. Plans one CLOSE row carrying the total. Refused when
-- the exchange is over, the total is not a positive amount up to 100000, the booking is not completed, or a CLOSE is
-- already on its way.
CREATE OR REPLACE FUNCTION public.gnet_close_trip(
  p_booking_id uuid,
  p_total_eur  numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_closed_at timestamptz;
  v_status    text;
  v_plan      jsonb;
BEGIN
  SELECT g.exchange_closed_at INTO v_closed_at
    FROM public.gnet_bookings g
   WHERE g.booking_id = p_booking_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_gnet', 'closed_total_eur', NULL, 'watchdog_key', NULL);
  END IF;
  IF v_closed_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'exchange_closed', 'closed_total_eur', NULL, 'watchdog_key', NULL);
  END IF;
  IF p_total_eur IS NULL OR round(p_total_eur, 2) <= 0 OR round(p_total_eur, 2) > 100000 THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'bad_total', 'closed_total_eur', NULL, 'watchdog_key', NULL);
  END IF;

  SELECT b.status INTO v_status FROM public.bookings b WHERE b.id = p_booking_id;
  IF v_status IS DISTINCT FROM 'completed' THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_completed', 'closed_total_eur', NULL, 'watchdog_key', NULL);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.gnet_status_pushes s
     WHERE s.booking_id = p_booking_id
       AND s.kind = 'status'
       AND s.code = 'CLOSE' AND s.state <> 'superseded'
  ) THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'already_closing', 'closed_total_eur', NULL, 'watchdog_key', NULL);
  END IF;

  v_plan := public.gnet_push_plan(
    p_booking_id, 'CLOSE', 'status', jsonb_build_object('total_eur', round(p_total_eur, 2)::text)
  );
  IF COALESCE((v_plan ->> 'planned')::integer, 0) = 0 THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', v_plan ->> 'reason', 'closed_total_eur', NULL, 'watchdog_key', NULL);
  END IF;

  UPDATE public.gnet_bookings g
     SET closed_total_eur = round(p_total_eur, 2)
   WHERE g.booking_id = p_booking_id;

  RETURN jsonb_build_object(
    'status', 'planned',
    'reason', NULL,
    'closed_total_eur', round(p_total_eur, 2),
    'watchdog_key', v_plan ->> 'watchdog_key'
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_close_trip(uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_close_trip(uuid, numeric) TO service_role;

-- == 9. gnet_push_manual_resend =======================================================================================
-- "Send again" (D-12): every undelivered code goes out again, in order, and a delivered row is never touched. Failed,
-- exhausted and refused rows (a refused CANCEL included: D-19 forbids only automatic retries) and sending rows whose lease
-- expired are set back to pending with a fresh attempt budget. A fresh watchdog is enqueued so a failed manual attempt
-- gets its own automatic retries.
CREATE OR REPLACE FUNCTION public.gnet_push_manual_resend(p_booking_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_closed_at timestamptz;
  v_reset     integer;
  v_pending   integer;
  v_open      integer;
  v_key       text;
BEGIN
  SELECT g.exchange_closed_at INTO v_closed_at
    FROM public.gnet_bookings g
   WHERE g.booking_id = p_booking_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'no_row', 'reset', 0, 'open', 0, 'watchdog_key', NULL);
  END IF;
  IF v_closed_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'closed', 'reset', 0, 'open', 0, 'watchdog_key', NULL);
  END IF;

  UPDATE public.gnet_status_pushes s
     SET state = 'pending', failed_attempts = 0, next_attempt_at = NULL, lease_until = NULL, last_error = NULL
   WHERE s.booking_id = p_booking_id
     AND (s.state IN ('failed', 'exhausted', 'refused')
          OR (s.state = 'sending' AND (s.lease_until IS NULL OR s.lease_until <= now())));
  GET DIAGNOSTICS v_reset = ROW_COUNT;

  SELECT count(*) FILTER (WHERE s.state = 'pending'),
         count(*) FILTER (WHERE s.state IN ('pending', 'sending', 'failed', 'exhausted', 'refused'))
    INTO v_pending, v_open
    FROM public.gnet_status_pushes s
   WHERE s.booking_id = p_booking_id;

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

-- == 10. gnet_mark_partner_cancel =====================================================================================
-- The partner cancelled on their side (Farm In CANCEL branch, plan 97-05): the exchange is over without anything of ours
-- being delivered. Stamps PARTNER_CANCEL on an open exchange and supersedes the open rows (D-17). Returns true when it
-- closed the exchange, false when it was already closed or the booking has no gnet_bookings row.
CREATE OR REPLACE FUNCTION public.gnet_mark_partner_cancel(p_booking_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_closed_at timestamptz;
BEGIN
  SELECT g.exchange_closed_at INTO v_closed_at
    FROM public.gnet_bookings g
   WHERE g.booking_id = p_booking_id
     FOR UPDATE;
  IF NOT FOUND OR v_closed_at IS NOT NULL THEN
    RETURN false;
  END IF;

  UPDATE public.gnet_bookings g
     SET exchange_closed_at = now(), exchange_closed_code = 'PARTNER_CANCEL'
   WHERE g.booking_id = p_booking_id
     AND g.exchange_closed_at IS NULL;

  UPDATE public.gnet_status_pushes s
     SET state = 'superseded', lease_until = NULL, next_attempt_at = NULL
   WHERE s.booking_id = p_booking_id
     AND s.state IN ('pending', 'sending', 'failed', 'exhausted', 'refused');

  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_mark_partner_cancel(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_mark_partner_cancel(uuid) TO service_role;

-- == 11. gnet_claim_auth_alert ========================================================================================
-- Throttle for the "GNet refused our sign-in" operator email (D-11): a compare-and-set on one integration_config row, so
-- many instances send at most one alert per window. Returns true when this call won the window.
CREATE OR REPLACE FUNCTION public.gnet_claim_auth_alert(p_window_seconds integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_key text;
BEGIN
  IF p_window_seconds IS NULL OR p_window_seconds <= 0 THEN
    RAISE EXCEPTION 'gnet_claim_auth_alert: window must be positive';
  END IF;

  INSERT INTO public.integration_config AS ic (key, value, updated_at)
  VALUES ('gnet_auth_alert_at', now()::text, now())
  ON CONFLICT (key) DO UPDATE
     SET value = EXCLUDED.value, updated_at = now()
   WHERE ic.updated_at < now() - make_interval(secs => p_window_seconds)
  RETURNING ic.key INTO v_key;

  RETURN v_key IS NOT NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_claim_auth_alert(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_claim_auth_alert(integer) TO service_role;

-- == 12. gnet_push_backfill_legacy ====================================================================================
-- The old engine stored one value, last_push_status (the code it claimed), plus last_push_error. This turns that summary
-- into truthful ledger rows for every gnet_bookings row that has an open exchange and no ledger row yet, so the next
-- transition neither re-sends a code GNet already has nor shows a false "awaiting close" (RESEARCH Pitfall 4).
--   * a chain code keeps its rank when last_push_error is empty, one rank less when an error is set (the claimed code
--     did not arrive); delivered rows 1..rank are inserted;
--   * COMPLETE with no error also counts CLOSE as delivered (the old engine sent CLOSE in the same call): rank 7;
--   * CANCEL or NO_SHOW with no error is one delivered row and ends the exchange;
--   * a booking that is already completed, cancelled or no_show gets exchange_closed_at = last_pushed_at (or now), the
--     closing code being the highest delivered code or NULL.
-- Safe to run again at any time: it only fills bookings the new engine has never touched (plan 97-03 runs it once more
-- after the deploy for bookings created in between). Returns the number of gnet_bookings rows it wrote to.
CREATE OR REPLACE FUNCTION public.gnet_push_backfill_legacy()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r             record;
  v_rank        integer;
  v_wrote       boolean;
  v_stamp       boolean;
  v_closed_code text;
  v_touched     integer := 0;
BEGIN
  FOR r IN
    SELECT g.booking_id, g.last_push_status, g.last_push_error, g.last_pushed_at, b.status AS booking_status
      FROM public.gnet_bookings g
      JOIN public.bookings b ON b.id = g.booking_id
     WHERE g.exchange_closed_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM public.gnet_status_pushes p WHERE p.booking_id = g.booking_id
       )
     ORDER BY g.created_at
       FOR UPDATE OF g
  LOOP
    v_wrote := false;
    v_closed_code := NULL;
    v_rank := public.gnet_push_chain_rank(r.last_push_status);

    IF v_rank IS NOT NULL THEN
      IF r.last_push_error IS NOT NULL THEN
        v_rank := v_rank - 1;
      ELSIF r.last_push_status = 'COMPLETE' THEN
        v_rank := 7;
      END IF;
      IF v_rank >= 1 THEN
        INSERT INTO public.gnet_status_pushes (booking_id, code, kind, state, delivered_at)
        SELECT r.booking_id, c.code, 'status', 'delivered', COALESCE(r.last_pushed_at, now())
          FROM (VALUES ('CONFIRMED'), ('ASSIGNED'), ('EN_ROUTE'), ('ON_LOCATION'),
                       ('PASSENGER_ON_BOARD'), ('COMPLETE'), ('CLOSE')) AS c(code)
         WHERE public.gnet_push_chain_rank(c.code) <= v_rank
         ORDER BY public.gnet_push_chain_rank(c.code)
        ON CONFLICT DO NOTHING;
        v_wrote := true;
        IF v_rank = 7 THEN
          v_closed_code := 'CLOSE';
        END IF;
      END IF;
    ELSIF r.last_push_status IN ('CANCEL', 'NO_SHOW') AND r.last_push_error IS NULL THEN
      INSERT INTO public.gnet_status_pushes (booking_id, code, kind, state, delivered_at)
      VALUES (r.booking_id, r.last_push_status, 'status', 'delivered', COALESCE(r.last_pushed_at, now()))
      ON CONFLICT DO NOTHING;
      v_wrote := true;
      v_closed_code := r.last_push_status;
    END IF;

    v_stamp := v_closed_code IS NOT NULL OR r.booking_status IN ('completed', 'cancelled', 'no_show');
    IF v_stamp THEN
      IF v_closed_code IS NULL THEN
        SELECT p.code INTO v_closed_code
          FROM public.gnet_status_pushes p
         WHERE p.booking_id = r.booking_id AND p.state = 'delivered'
         ORDER BY p.seq DESC
         LIMIT 1;
      END IF;
      UPDATE public.gnet_bookings g
         SET exchange_closed_at = COALESCE(r.last_pushed_at, now()),
             exchange_closed_code = v_closed_code
       WHERE g.booking_id = r.booking_id
         AND g.exchange_closed_at IS NULL;
    END IF;

    IF v_wrote OR v_stamp THEN
      v_touched := v_touched + 1;
    END IF;
  END LOOP;

  RETURN v_touched;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_push_backfill_legacy() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_push_backfill_legacy() TO service_role;

-- One run at apply time (25 production rows). Plan 97-03 runs it again after the deploy.
SELECT public.gnet_push_backfill_legacy();
