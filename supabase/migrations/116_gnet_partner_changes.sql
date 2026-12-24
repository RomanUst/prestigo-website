-- Migration 116: gnet_partner_changes
-- Phase 99 (plan 99-01; CHG-01, CHG-02, CHG-03) - the database side of a partner CANCEL and the schema the later Phase 99
-- plans build on.
-- Decisions: D-01 (a confirmed partner trip is closed to the partner from 1 hour before pickup), D-02 (and from the moment
-- the driver has left), D-03 (a booking the office has not confirmed is cancellable at any time), D-04 (finished and
-- already cancelled bookings keep today's answers), D-05 (a refused cancel changes nothing and tells only the office),
-- D-15 (partner requests appear in the booking's edit history), D-17 (an accepted cancel keeps the driver to name). Also
-- the schema later plans use: D-09 (class rule), D-16 ("Reviewed") and D-18 (reference figure).
--
-- Schema FILE only - applied LIVE by the orchestrator through the Supabase MCP (plan 99-11), with the rolled-back smoke
-- 99-01-smoke-116.sql run right after.
-- Additive for the deployed code: one new table, nullable columns and new functions only. 104-115 are live and not
-- edited.
-- The threshold is judged on the stored pickup in gnet_bookings.pickup_tz, never on bookings.pickup_utc.
--
-- What this file adds:
--   1. booking_edit_audit_log.source          who wrote a history row ('gnet_partner'); office rows stay NULL
--   2. gnet_bookings.reference_amount_eur     the newly computed reference figure next to an agreed price, with the state
--      and job key of its run                 (reference_calc_state, reference_job_key)
--   3. public.gnet_partner_events             one row per partner request that did something (office and driver markers,
--                                             and notified_at for the notices)
--   4. public.gnet_partner_refusal(...)       internal helper: the one threshold rule
--   5. public.gnet_current_assignment(uuid)   internal helper: the pickTripAssignment rule of lib/fleet.ts
--   6. public.gnet_apply_cancel(uuid)         one partner CANCEL decided, written and answered in one transaction
--   7. public.gnet_vehicle_class_allows(...)  internal helper: the SQL mirror of the class rule of lib/fleet.ts
--   8. public.gnet_partner_mark_reviewed(...) the office "Reviewed" press on the listed events, audited in the same
--                                             transaction
--
-- Rules kept here: TEXT + CHECK, never ENUM; every object name is schema qualified; SECURITY DEFINER functions set an
-- empty search_path and are never executable by PUBLIC, anon or authenticated (REVOKE after every CREATE OR REPLACE: a
-- re-created definer function gets PUBLIC EXECUTE again).

-- == 1. booking_edit_audit_log.source =================================================================================
-- D-15: partner rows carry 'gnet_partner' (operator_id stays NULL); office rows stay NULL.
ALTER TABLE public.booking_edit_audit_log
  ADD COLUMN IF NOT EXISTS source text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
     WHERE c.conname = 'booking_edit_audit_log_source_check'
       AND c.conrelid = 'public.booking_edit_audit_log'::regclass
  ) THEN
    ALTER TABLE public.booking_edit_audit_log
      ADD CONSTRAINT booking_edit_audit_log_source_check CHECK (source IS NULL OR source ~ '^[a-z_]{1,40}$');
  END IF;
END
$$;

-- == 2. gnet_bookings: the reference figure and its run ===============================================================
-- D-18: after a price was agreed, a change of route, class or duration never re-prices it. The newly computed reference
-- figure is stored here for the office; the agreed price is not touched.
ALTER TABLE public.gnet_bookings
  ADD COLUMN IF NOT EXISTS reference_amount_eur integer
    CONSTRAINT gnet_bookings_reference_amount_eur_check CHECK (reference_amount_eur IS NULL OR reference_amount_eur > 0);

-- The state of the reference run (pending while it is queued, done with the figure, failed when it gave up) and the
-- outbox key of the newest run, so an older run can never overwrite a newer one (UWR-05, IN-02).
ALTER TABLE public.gnet_bookings
  ADD COLUMN IF NOT EXISTS reference_calc_state text
    CONSTRAINT gnet_bookings_reference_calc_state_check
      CHECK (reference_calc_state IS NULL OR reference_calc_state IN ('pending', 'done', 'failed'));

ALTER TABLE public.gnet_bookings
  ADD COLUMN IF NOT EXISTS reference_job_key text
    CONSTRAINT gnet_bookings_reference_job_key_check
      CHECK (reference_job_key IS NULL OR char_length(reference_job_key) BETWEEN 1 AND 120);

-- == 3. gnet_partner_events ===========================================================================================
-- One row per partner request that did something: field names and flags only, never values. Old and new values live in
-- booking_edit_audit_log, whose erasure scrub blanks them, so this table holds nothing to erase.
CREATE TABLE IF NOT EXISTS public.gnet_partner_events (
  id                        uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id                uuid        NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  kind                      text        NOT NULL,
  outcome                   text        NOT NULL,
  reason_code               text,
  fields                    text[]      NOT NULL DEFAULT '{}',
  driver_notice             boolean     NOT NULL DEFAULT false,
  assignment_id             uuid        REFERENCES public.driver_assignments(id) ON DELETE SET NULL,
  driver_id                 uuid        REFERENCES public.drivers(id) ON DELETE SET NULL,
  assignment_removed        boolean     NOT NULL DEFAULT false,
  price_check               boolean     NOT NULL DEFAULT false,
  pickup_moved_inside_hour  boolean     NOT NULL DEFAULT false,
  previous_status           text,
  created_at                timestamptz NOT NULL DEFAULT now(),
  reviewed_at               timestamptz,
  reviewed_by               uuid,
  driver_seen_at            timestamptz,
  -- Stamped by the notice code once every notice of the event was sent; a retry of the partner or a later sweep sends
  -- what is missing (CR-01). SQL never writes it.
  notified_at               timestamptz,
  CONSTRAINT gnet_partner_events_kind_check CHECK (kind IN ('update', 'cancel')),
  CONSTRAINT gnet_partner_events_outcome_check CHECK (outcome IN ('applied', 'refused', 'cancelled')),
  CONSTRAINT gnet_partner_events_reason_check CHECK (reason_code IS NULL OR reason_code IN ('too_close', 'in_progress')),
  CONSTRAINT gnet_partner_events_refused_has_reason CHECK ((outcome = 'refused') = (reason_code IS NOT NULL)),
  CONSTRAINT gnet_partner_events_update_not_cancelled CHECK (NOT (kind = 'update' AND outcome = 'cancelled')),
  CONSTRAINT gnet_partner_events_cancel_not_applied CHECK (NOT (kind = 'cancel' AND outcome = 'applied'))
);

CREATE INDEX IF NOT EXISTS gnet_partner_events_booking_idx
  ON public.gnet_partner_events (booking_id, created_at DESC);

CREATE INDEX IF NOT EXISTS gnet_partner_events_unreviewed_idx
  ON public.gnet_partner_events (booking_id)
  WHERE reviewed_at IS NULL;

CREATE INDEX IF NOT EXISTS gnet_partner_events_unnotified_idx
  ON public.gnet_partner_events (booking_id)
  WHERE notified_at IS NULL;

-- Service role only: RLS with no policy denies every row, and the public keys hold no table rights either.
ALTER TABLE public.gnet_partner_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.gnet_partner_events FROM anon, authenticated;

-- == 4. gnet_partner_refusal: the one threshold rule ==================================================================
-- NULL = the partner may still cancel or change the trip. 'in_progress' = the driver has left (D-02), or a status this
-- rule does not know (fail closed). 'too_close' = confirmed or assigned from exactly 1 hour before pickup (D-01), the
-- pickup read in the pickup's own zone; a zone that is NULL, blank or unknown to PostgreSQL is judged as Europe/Prague,
-- and a pickup that cannot be read is 'too_close'. It never raises, so no stored text can turn a request into a permanent
-- 503.
-- The zone is tested with one AT TIME ZONE call (IN-05): the zone text comes only from our own resolver
-- (lib/gnet-pickup-timezone.ts), the check costs one call instead of a listing of every zone file, and zone names are
-- matched without regard to letter case. It is looser about one thing: AT TIME ZONE also accepts POSIX-style zone strings
-- (for example XYZ5) and zone abbreviations that an exact match against the zone names refused. This is latent, because
-- the resolver emits IANA names only, and a name such as 'Mars/Olympus' is still refused.
-- Shared by gnet_apply_cancel and gnet_apply_update (migration 117). The clock is a parameter so the smoke can prove the
-- exact second.
CREATE OR REPLACE FUNCTION public.gnet_partner_refusal(
  p_status      text,
  p_pickup_date text,
  p_pickup_time text,
  p_pickup_tz   text,
  p_now         timestamptz
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tz     text := 'Europe/Prague';
  v_pickup timestamptz;
BEGIN
  -- D-03: nothing was promised and nobody was sent.
  IF p_status IN ('pending', 'unpaid') THEN
    RETURN NULL;
  END IF;

  IF p_status IN ('en_route', 'on_location', 'on_board') THEN
    RETURN 'in_progress';
  END IF;

  IF p_status IN ('confirmed', 'assigned') THEN
    IF NULLIF(btrim(p_pickup_tz), '') IS NOT NULL THEN
      BEGIN
        PERFORM now() AT TIME ZONE p_pickup_tz;
        v_tz := p_pickup_tz;
      EXCEPTION WHEN others THEN
        -- Europe/Prague stays.
        NULL;
      END;
    END IF;
    BEGIN
      v_pickup := ((NULLIF(btrim(p_pickup_date), '') || ' ' || NULLIF(btrim(p_pickup_time), ''))::timestamp)
                    AT TIME ZONE v_tz;
    EXCEPTION WHEN others THEN
      RETURN 'too_close';
    END;
    -- A missing date or time gives a NULL instant without raising: that is unreadable too.
    IF v_pickup IS NULL OR p_now >= v_pickup - interval '1 hour' THEN
      RETURN 'too_close';
    END IF;
    RETURN NULL;
  END IF;

  RETURN 'in_progress';
END;
$$;

-- Internal helper: called only by the definer RPCs, which run as its owner, so service_role loses EXECUTE too.
REVOKE EXECUTE ON FUNCTION public.gnet_partner_refusal(text, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated, service_role;

-- == 5. gnet_current_assignment: the trip's current assignment ========================================================
-- The pickTripAssignment rule of lib/fleet.ts. With a booking driver: that driver's newest row that is neither declined
-- nor released. Without one (a pending or unpaid booking assigned through the assign route keeps driver_id empty): the
-- newest row of the whole booking, and only when that row is itself live, so an older live row of an earlier driver never
-- comes back. No row when there is no current assignment.
CREATE OR REPLACE FUNCTION public.gnet_current_assignment(p_booking_id uuid)
RETURNS TABLE (
  assignment_id     uuid,
  driver_id         uuid,
  assignment_status text,
  vehicle_id        uuid
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_driver uuid;
BEGIN
  SELECT b.driver_id INTO v_driver FROM public.bookings b WHERE b.id = p_booking_id;

  IF v_driver IS NOT NULL THEN
    RETURN QUERY
      SELECT a.id, a.driver_id, a.status::text, a.vehicle_id
        FROM public.driver_assignments a
       WHERE a.booking_id = p_booking_id
         AND a.driver_id = v_driver
         AND a.status <> 'declined'
         AND a.released_at IS NULL
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT 1;
  ELSE
    RETURN QUERY
      SELECT n.id, n.driver_id, n.status::text, n.vehicle_id
        FROM (
          SELECT a.id, a.driver_id, a.status, a.vehicle_id, a.released_at
            FROM public.driver_assignments a
           WHERE a.booking_id = p_booking_id
           ORDER BY a.created_at DESC, a.id DESC
           LIMIT 1
        ) n
       WHERE n.status <> 'declined'
         AND n.released_at IS NULL;
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_current_assignment(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- == 6. gnet_apply_cancel: one partner CANCEL, one locked decision ====================================================
-- Locks first (the content advisory lock of the UPDATE writer, then gnet_bookings, then bookings), reads status and clock
-- under them, writes, and builds the answer from what it wrote, so the Farm In reply can never claim a state dispatch
-- does not have (CHG-02). bookings.status moves only through advance_booking_status. A partner CANCEL sends nothing to
-- GNet (97 D-17) and starts no money path.
-- A repeat of a refusal nobody has reviewed is the same request (a lost answer makes GNet repeat it), so for 10 minutes it
-- leaves one event and one history row and answers with that event's id; a new reason, a reviewed event or a later request
-- is recorded again (WR-06).
-- Answers: {status: not_gnet} | {status: finished, booking_reference} | {status: replay, booking_reference} |
--   {status: refused, reason, booking_reference, booking_status, event_id, pickup_date, pickup_time} |
--   {status: cancelled, booking_reference, previous_status, event_id, pickup_date, pickup_time,
--    assignment: {assignment_id, driver_id, assignment_status} | null}.
CREATE OR REPLACE FUNCTION public.gnet_apply_cancel(p_booking_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tz                text;
  v_status            text;
  v_ref               text;
  v_date              text;
  v_time              text;
  v_reason            text;
  v_assignment_id     uuid;
  v_driver_id         uuid;
  v_assignment_status text;
  v_event_id          uuid;
  v_adv               jsonb;
  v_last_id           uuid;
  v_last_reason       text;
  v_last_reviewed_at  timestamptz;
  v_last_created_at   timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('gnet:content:' || p_booking_id::text, 0));

  SELECT g.pickup_tz INTO v_tz
    FROM public.gnet_bookings g
   WHERE g.booking_id = p_booking_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_gnet');
  END IF;

  SELECT b.status, b.booking_reference, b.pickup_date::text, b.pickup_time::text
    INTO v_status, v_ref, v_date, v_time
    FROM public.bookings b
   WHERE b.id = p_booking_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_gnet');
  END IF;

  -- D-04: a finished trip is never rewritten and leaves no history row.
  IF v_status IN ('completed', 'no_show') THEN
    RETURN jsonb_build_object('status', 'finished', 'booking_reference', v_ref);
  END IF;

  -- A repeat (or a cancel after our own): close the exchange if it is still open, nothing else.
  IF v_status = 'cancelled' THEN
    PERFORM public.gnet_mark_partner_cancel(p_booking_id);
    RETURN jsonb_build_object('status', 'replay', 'booking_reference', v_ref);
  END IF;

  v_reason := public.gnet_partner_refusal(v_status, v_date, v_time, v_tz, now());

  -- Read before any write: the driver to tell and to name.
  SELECT c.assignment_id, c.driver_id, c.assignment_status
    INTO v_assignment_id, v_driver_id, v_assignment_status
    FROM public.gnet_current_assignment(p_booking_id) c;

  -- D-05: refused. The status stays, the office gets the marker and the history row, the driver nothing.
  IF v_reason IS NOT NULL THEN
    SELECT e.id, e.reason_code, e.reviewed_at, e.created_at
      INTO v_last_id, v_last_reason, v_last_reviewed_at, v_last_created_at
      FROM public.gnet_partner_events e
     WHERE e.booking_id = p_booking_id
       AND e.kind = 'cancel'
       AND e.outcome = 'refused'
     ORDER BY e.created_at DESC, e.id DESC
     LIMIT 1;

    -- WR-06: a repeat of a refusal nobody has reviewed writes nothing and answers with the event already there.
    IF v_last_id IS NOT NULL
       AND v_last_reason = v_reason
       AND v_last_reviewed_at IS NULL
       AND v_last_created_at > now() - interval '10 minutes' THEN
      v_event_id := v_last_id;
    ELSE
      INSERT INTO public.gnet_partner_events (
        booking_id, kind, outcome, reason_code, previous_status, assignment_id, driver_id
      )
      VALUES (p_booking_id, 'cancel', 'refused', v_reason, v_status, v_assignment_id, v_driver_id)
      RETURNING id INTO v_event_id;

      INSERT INTO public.booking_edit_audit_log (booking_id, field, old_value, new_value, operator_id, source)
      VALUES (
        p_booking_id,
        'partner_cancel_refused', v_status,
        CASE WHEN v_reason = 'too_close'
             THEN 'refused: pickup less than 1 hour away'
             ELSE 'refused: driver on the way or trip in progress' END,
        NULL, 'gnet_partner'
      );
    END IF;

    RETURN jsonb_build_object(
      'status', 'refused',
      'reason', v_reason,
      'booking_reference', v_ref,
      'booking_status', v_status,
      'event_id', v_event_id,
      'pickup_date', v_date,
      'pickup_time', v_time
    );
  END IF;

  v_adv := public.advance_booking_status(
    p_booking_id, v_status, 'cancelled', 'system', NULL, 'gnet_partner_cancel', '{}'::jsonb
  );
  IF COALESCE((v_adv ->> 'applied')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'gnet_apply_cancel: booking % changed', p_booking_id;
  END IF;

  -- The exchange is over in the same transaction: open ledger rows are superseded, nothing goes back to GNet.
  PERFORM public.gnet_mark_partner_cancel(p_booking_id);

  INSERT INTO public.booking_edit_audit_log (booking_id, field, old_value, new_value, operator_id, source)
  VALUES (p_booking_id, 'partner_cancel', v_status, 'cancelled', NULL, 'gnet_partner');

  INSERT INTO public.gnet_partner_events (
    booking_id, kind, outcome, previous_status, assignment_id, driver_id
  )
  VALUES (p_booking_id, 'cancel', 'cancelled', v_status, v_assignment_id, v_driver_id)
  RETURNING id INTO v_event_id;

  RETURN jsonb_build_object(
    'status', 'cancelled',
    'booking_reference', v_ref,
    'previous_status', v_status,
    'event_id', v_event_id,
    'pickup_date', v_date,
    'pickup_time', v_time,
    'assignment', CASE WHEN v_assignment_id IS NULL THEN NULL ELSE
      jsonb_build_object(
        'assignment_id', v_assignment_id,
        'driver_id', v_driver_id,
        'assignment_status', v_assignment_status
      ) END
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_apply_cancel(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_apply_cancel(uuid) TO service_role;

-- == 7. gnet_vehicle_class_allows: the class rule =====================================================================
-- SQL mirror of ALLOWED_VEHICLE_CLASSES of lib/fleet.ts (98 D-07: the booked class or an upgrade, never a downgrade).
-- tests/migration-116.test.ts keeps the two equal. Used by the D-09 release of migration 117. A NULL or unknown class on
-- either side is false, so a classless row never carries a booking.
CREATE OR REPLACE FUNCTION public.gnet_vehicle_class_allows(p_booking_class text, p_vehicle_class text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE p_booking_class
    WHEN 'business' THEN COALESCE(p_vehicle_class IN ('business', 'first_class', 'business_van'), false)
    WHEN 'first_class' THEN COALESCE(p_vehicle_class IN ('first_class'), false)
    WHEN 'business_van' THEN COALESCE(p_vehicle_class IN ('business_van'), false)
    ELSE false
  END
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_vehicle_class_allows(text, text) FROM PUBLIC, anon, authenticated, service_role;

-- == 8. gnet_partner_mark_reviewed: the office "Reviewed" press =======================================================
-- D-16: one press clears the partner events that were on the operator's screen (changed, refused cancel, refused update,
-- price check), named by p_event_ids, so a request that arrived after the screen was loaded stays open. The booking id
-- still scopes the write: an id of another booking does nothing. The driver's own "Seen" state is not touched. The audit
-- row is written in the same transaction with no exception handler, so a failed audit insert rolls the stamp back. With
-- nothing to review it writes nothing.
-- Answers: {status: 'reviewed', count} | {status: 'nothing', count: 0}. Never carries partner data.
CREATE OR REPLACE FUNCTION public.gnet_partner_mark_reviewed(
  p_booking_id uuid,
  p_operator_id uuid,
  p_event_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  IF p_event_ids IS NULL OR cardinality(p_event_ids) = 0 THEN
    RETURN jsonb_build_object('status', 'nothing', 'count', 0);
  END IF;

  UPDATE public.gnet_partner_events e
     SET reviewed_at = now(),
         reviewed_by = p_operator_id
   WHERE e.booking_id = p_booking_id
     AND e.reviewed_at IS NULL
     AND e.id = ANY (p_event_ids);
  GET DIAGNOSTICS v_count = ROW_COUNT;

  IF v_count = 0 THEN
    RETURN jsonb_build_object('status', 'nothing', 'count', 0);
  END IF;

  INSERT INTO public.booking_edit_audit_log (booking_id, field, old_value, new_value, operator_id, source)
  VALUES (p_booking_id, 'partner_reviewed', NULL, v_count::text, p_operator_id, NULL);

  RETURN jsonb_build_object('status', 'reviewed', 'count', v_count);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_partner_mark_reviewed(uuid, uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_partner_mark_reviewed(uuid, uuid, uuid[]) TO service_role;
