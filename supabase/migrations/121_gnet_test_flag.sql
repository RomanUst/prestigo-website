-- Migration 121: gnet_test_flag
-- Phase 100 (plans 100-01 and 100-02; CERT-01) - the database side of the test flag: a reservation of a test sender is
-- stamped at intake, the office switch marks the existing ones, and a real driver cannot be put on a test trip.
-- Plan 100-31 adds the repair for a sender marked test by mistake.
-- Decisions: D-01 (the stored truth is bookings.is_test), D-02 (the source is the sender, stamped in the intake
-- transaction), D-03 (the office switches a sender; ON marks its reservations, OFF never un-marks), D-08 and D-09 (a
-- test trip takes a test driver only, a real trip never does), D-16 (evidence hold per sender, on by default), A-09 and
-- A-10 (two new migrations; the stamp is a trigger).
--
-- Schema FILE only - applied LIVE by the orchestrator through the Supabase MCP (plan 100-26), with the rolled-back smoke
-- of plan 100-02 run right after. Applied after 116, 117 and the live 120.
-- "121" is a working number, checked again at apply time.
-- Additive for the deployed code: new columns with constant defaults, new functions and new triggers, and two live
-- functions re-created verbatim plus one clause each (sections 7 and 8). Their bases are 084 for the statistics
-- function and 120 for the list function. 104-117, 120 and 084 are not edited.
--
-- What this file adds:
--   1. drivers.is_test                              the "Test driver" mark
--   2. gnet_partners.evidence_hold                  on by default; plus who switched the sender last and when
--      (test_changed_at, test_changed_by)
--   3. public.gnet_stamp_test_booking()             trigger gnet_bookings_stamp_test: the intake stamp
--   4. public.gnet_partner_test_preview(uuid)       read-only counts for the confirm step of the switch
--   5. public.gnet_partner_set_test(...)            the sender switch: one locked decision
--  5b. public.gnet_partner_restore_real(uuid, uuid) the repair: a sender marked test by mistake gets its reservations
--      back as real ones, after it is switched off (refused in every doubtful case)
--   6. public.driver_assignments_test_rule()        trigger of the same name: test trip and test driver go together
--   7. public.stats_trips()                         084 plus one clause: the statistics leave test reservations out
--   8. public.admin_search_bookings(...)            120 plus p_test: the test filter of the admin list
--
-- Rules kept here: TEXT + CHECK, never ENUM; every object name is schema qualified; SECURITY DEFINER functions set an
-- empty search_path and are never executable by PUBLIC, anon or authenticated (REVOKE after every CREATE OR REPLACE: a
-- re-created definer function gets PUBLIC EXECUTE again). The one exception to the empty search_path is section 8.
-- Only public.gnet_partner_restore_real (section 5b) sets bookings.is_test to false.

-- == 1. drivers.is_test ===============================================================================================
-- D-08: a test reservation takes only a driver that carries this mark; section 6 enforces it.
ALTER TABLE public.drivers
  ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;

-- == 2. gnet_partners: evidence hold and the trace of the switch ======================================================
-- D-16: evidence_hold is on by default, for every partner that exists and every partner that arrives later. Nothing in
-- Phase 100 turns it off; the release belongs to Phase 102, after GNet's sign-off.
-- test_changed_at and test_changed_by record who switched the sender last and when. They are the trace of the switch and
-- are read by nobody in this phase, so they stay out of every select.
ALTER TABLE public.gnet_partners
  ADD COLUMN IF NOT EXISTS evidence_hold boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS test_changed_at timestamptz,
  ADD COLUMN IF NOT EXISTS test_changed_by uuid;

-- == 3. gnet_stamp_test_booking: the intake stamp =====================================================================
-- D-02 and A-10. A trigger on the gnet_bookings insert, not a new version of the intake function: the intake transaction
-- is the transaction of that insert, for a NEW and for an UPDATE taken as a NEW, and a replay inserts nothing.
-- The flag is read under its own FOR KEY SHARE lock on the partner row. The foreign-key lock of the insert is taken by
-- another AFTER ROW trigger, and which of the two fires first depends only on their names. FOR KEY SHARE conflicts with
-- the FOR UPDATE of the switch (section 5) and with nothing else an intake does, so the stamp waits for a switch in
-- flight and then reads the committed flag.
-- The UPDATE touches bookings.is_test, a column no existing trigger watches: it fires no calendar, CRM, lead or status
-- trigger.
CREATE OR REPLACE FUNCTION public.gnet_stamp_test_booking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_is_test boolean;
BEGIN
  SELECT p.is_test INTO v_is_test
    FROM public.gnet_partners p
   WHERE p.id = NEW.partner_id
     FOR KEY SHARE;

  IF v_is_test THEN
    UPDATE public.bookings b
       SET is_test = true
     WHERE b.id = NEW.booking_id
       AND b.is_test = false;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_stamp_test_booking() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS gnet_bookings_stamp_test ON public.gnet_bookings;
CREATE TRIGGER gnet_bookings_stamp_test
  AFTER INSERT ON public.gnet_bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.gnet_stamp_test_booking();

-- == 4. gnet_partner_test_preview: what the confirm step shows ========================================================
-- D-03. Read-only. "Live assignment" is decided by public.gnet_current_assignment of migration 116, not restated here: a
-- definer function may call that internal helper. with_real_driver lists the reservations whose current driver is not a
-- test driver, as reference, status and pickup date only: no name, phone or address. The list holds at most 200 entries;
-- with_real_driver_count is the full number.
-- Every count is over bookings of source gnet, the only ones the switch marks (plan 100-31, IN-05).
-- reservations_to_restore is what the restore of section 5b would un-mark and with_test_driver_count how many of those
-- would block it: the same candidate rule as there. Its "no other test sender" condition keeps the number meaningful
-- while this sender is still on: it shows what a restore would do once the sender is off.
-- Answer: {status: 'ok', is_service_record, is_test, reservations_total, reservations_to_mark, with_real_driver_count,
-- with_real_driver: [{reference, status, pickup_date}], reservations_to_restore, with_test_driver_count} or
-- {status: 'not_found'}.
CREATE OR REPLACE FUNCTION public.gnet_partner_test_preview(p_partner_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account text;
  v_is_test boolean;
  v_total   integer := 0;
  v_to_mark integer := 0;
  v_real    integer := 0;
  v_list    jsonb := '[]'::jsonb;
  v_to_restore       integer := 0;
  v_with_test_driver integer := 0;
BEGIN
  SELECT p.account_number, p.is_test INTO v_account, v_is_test
    FROM public.gnet_partners p
   WHERE p.id = p_partner_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  SELECT count(*), count(*) FILTER (WHERE b.is_test = false)
    INTO v_total, v_to_mark
    FROM public.bookings b
   WHERE b.booking_source = 'gnet'
     AND b.id IN (SELECT g.booking_id FROM public.gnet_bookings g WHERE g.partner_id = p_partner_id);

  SELECT count(*),
         COALESCE(
           jsonb_agg(
             jsonb_build_object('reference', h.booking_reference, 'status', h.status, 'pickup_date', h.pickup_date)
             ORDER BY h.booking_reference
           ) FILTER (WHERE h.rn <= 200),
           '[]'::jsonb
         )
    INTO v_real, v_list
    FROM (
      SELECT b.booking_reference, b.status, b.pickup_date,
             row_number() OVER (ORDER BY b.booking_reference, b.id) AS rn
        FROM public.bookings b
       CROSS JOIN LATERAL public.gnet_current_assignment(b.id) c
        JOIN public.drivers d ON d.id = c.driver_id
       WHERE b.booking_source = 'gnet'
         AND b.id IN (SELECT g.booking_id FROM public.gnet_bookings g WHERE g.partner_id = p_partner_id)
         AND d.is_test = false
    ) h;

  SELECT count(*) INTO v_to_restore
    FROM public.bookings b
   WHERE b.is_test = true
     AND b.booking_source = 'gnet'
     AND b.id IN (SELECT g.booking_id FROM public.gnet_bookings g WHERE g.partner_id = p_partner_id)
     AND NOT EXISTS (SELECT 1
                       FROM public.gnet_bookings o
                       JOIN public.gnet_partners q ON q.id = o.partner_id
                      WHERE o.booking_id = b.id
                        AND o.partner_id <> p_partner_id
                        AND q.is_test = true);

  SELECT count(*) INTO v_with_test_driver
    FROM public.bookings b
   CROSS JOIN LATERAL public.gnet_current_assignment(b.id) c
    JOIN public.drivers d ON d.id = c.driver_id
   WHERE b.is_test = true
     AND b.booking_source = 'gnet'
     AND b.id IN (SELECT g.booking_id FROM public.gnet_bookings g WHERE g.partner_id = p_partner_id)
     AND NOT EXISTS (SELECT 1
                       FROM public.gnet_bookings o
                       JOIN public.gnet_partners q ON q.id = o.partner_id
                      WHERE o.booking_id = b.id
                        AND o.partner_id <> p_partner_id
                        AND q.is_test = true)
     AND d.is_test = true;

  RETURN jsonb_build_object(
    'status', 'ok',
    'is_service_record', v_account IS NULL,
    'is_test', v_is_test,
    'reservations_total', v_total,
    'reservations_to_mark', v_to_mark,
    'with_real_driver_count', v_real,
    'with_real_driver', v_list,
    'reservations_to_restore', v_to_restore,
    'with_test_driver_count', v_with_test_driver
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_partner_test_preview(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_partner_test_preview(uuid) TO service_role;

-- == 5. gnet_partner_set_test: the sender switch ======================================================================
-- D-03 and D-07. The partner row is locked FOR UPDATE, not updated straight away: the intake stamp (section 3) takes
-- FOR KEY SHARE on the same row and the two conflict. Either the switch waits for the reservation in flight and then
-- marks it, or the reservation waits and its stamp trigger reads the committed flag.
-- The service record (no account number) can never be a test sender. ON marks every reservation of the partner that is
-- not marked yet, also when the partner is on already (repair path), and queues one calendar re-sync for each marked
-- booking in a calendar-active status, so its office event is removed. The status list is the one of the live
-- notify_booking_gcal_sync (migration 084). OFF writes the partner row only and affects future reservations: a
-- reservation never goes from test back to real here.
-- ON locks the bookings it is going to mark in id order before it updates them: the order the vehicle switch-off and the
-- purge use, so two office actions on the same trips cannot deadlock. A booking of another source is never marked,
-- because the purge could never list it. test_total is the number of test reservations of the sender after the call, so
-- a repeated switch says how many reservations are test instead of a bare marked 0.
-- p_actor is the operator's auth user id, taken from the session by the admin route.
-- Answer: {status: 'on', marked, test_total} | {status: 'off', marked: 0} |
-- {status: 'service_record' | 'not_found' | 'invalid', marked: 0}.
CREATE OR REPLACE FUNCTION public.gnet_partner_set_test(
  p_partner_id uuid,
  p_is_test boolean,
  p_actor uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  active constant text[] := ARRAY['confirmed','assigned','en_route','on_location','on_board','completed','no_show'];
  v_account text;
  v_marked  integer := 0;
  v_test_total integer := 0;
  r         record;
BEGIN
  IF p_is_test IS NULL OR p_actor IS NULL THEN
    RETURN jsonb_build_object('status', 'invalid', 'marked', 0);
  END IF;

  SELECT p.account_number INTO v_account
    FROM public.gnet_partners p
   WHERE p.id = p_partner_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found', 'marked', 0);
  END IF;
  IF v_account IS NULL THEN
    RETURN jsonb_build_object('status', 'service_record', 'marked', 0);
  END IF;

  UPDATE public.gnet_partners p
     SET is_test = p_is_test,
         test_changed_at = now(),
         test_changed_by = p_actor
   WHERE p.id = p_partner_id;

  IF NOT p_is_test THEN
    RETURN jsonb_build_object('status', 'off', 'marked', 0);
  END IF;

  PERFORM b.id
     FROM public.bookings b
    WHERE b.is_test = false
      AND b.booking_source = 'gnet'
      AND b.id IN (SELECT g.booking_id FROM public.gnet_bookings g WHERE g.partner_id = p_partner_id)
    ORDER BY b.id
      FOR UPDATE;

  FOR r IN
    UPDATE public.bookings b
       SET is_test = true
     WHERE b.is_test = false
       AND b.booking_source = 'gnet'
       AND b.id IN (SELECT g.booking_id FROM public.gnet_bookings g WHERE g.partner_id = p_partner_id)
    RETURNING b.id, b.status
  LOOP
    v_marked := v_marked + 1;
    IF r.status = ANY (active) THEN
      PERFORM public.gcal_sync_post(r.id);
    END IF;
  END LOOP;

  SELECT count(*) INTO v_test_total
    FROM public.bookings b
   WHERE b.is_test = true
     AND b.booking_source = 'gnet'
     AND b.id IN (SELECT g.booking_id FROM public.gnet_bookings g WHERE g.partner_id = p_partner_id);

  RETURN jsonb_build_object('status', 'on', 'marked', v_marked, 'test_total', v_test_total);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_partner_set_test(uuid, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_partner_set_test(uuid, boolean, uuid) TO service_role;

-- == 5b. gnet_partner_restore_real: the repair for a sender marked test by mistake ====================================
-- Plan 100-31 (WR-02). D-03's default is unchanged: the switch itself still un-marks nothing. This is a separate,
-- explicit step for one whole sender; there is still no control for a single reservation (D-05).
-- It is refused while the sender is still a test sender, so it can never race the intake stamp: the partner row is
-- locked FOR UPDATE and the stamp of section 3 waits for it. It refuses the whole call while a test driver has the
-- current assignment of one of the reservations, because a real trip never keeps a test driver (D-09). That refusal is
-- no protection for a test sender's reservations without such an assignment, and a restore on the true test sender is
-- undone by switching it on again. It never touches the service record, the evidence hold, a booking of another source
-- or a booking that another test sender also holds.
-- Order: the partner row, then the reservations in id order. Each restored reservation in a calendar-active status gets
-- one calendar re-sync (the list of the switch), so its office event comes back. The trace of the switch is written only
-- when something was restored.
-- p_actor is the operator's auth user id, taken from the session by the admin route.
-- Answer: {status: 'restored', restored} | {status: 'still_test', restored: 0} |
-- {status: 'test_driver_assigned', restored: 0, with_test_driver} |
-- {status: 'service_record' | 'not_found' | 'invalid', restored: 0}.
CREATE OR REPLACE FUNCTION public.gnet_partner_restore_real(
  p_partner_id uuid,
  p_actor uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  active constant text[] := ARRAY['confirmed','assigned','en_route','on_location','on_board','completed','no_show'];
  v_account          text;
  v_is_test          boolean;
  v_with_test_driver integer := 0;
  v_restored         integer := 0;
  r                  record;
BEGIN
  IF p_actor IS NULL THEN
    RETURN jsonb_build_object('status', 'invalid', 'restored', 0);
  END IF;

  SELECT p.account_number, p.is_test INTO v_account, v_is_test
    FROM public.gnet_partners p
   WHERE p.id = p_partner_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found', 'restored', 0);
  END IF;
  IF v_account IS NULL THEN
    RETURN jsonb_build_object('status', 'service_record', 'restored', 0);
  END IF;
  IF v_is_test IS DISTINCT FROM false THEN
    RETURN jsonb_build_object('status', 'still_test', 'restored', 0);
  END IF;

  PERFORM b.id
     FROM public.bookings b
    WHERE b.is_test = true
      AND b.booking_source = 'gnet'
      AND b.id IN (SELECT g.booking_id FROM public.gnet_bookings g WHERE g.partner_id = p_partner_id)
      AND NOT EXISTS (SELECT 1
                        FROM public.gnet_bookings o
                        JOIN public.gnet_partners q ON q.id = o.partner_id
                       WHERE o.booking_id = b.id
                         AND o.partner_id <> p_partner_id
                         AND q.is_test = true)
    ORDER BY b.id
      FOR UPDATE;

  SELECT count(*) INTO v_with_test_driver
    FROM public.bookings b
   CROSS JOIN LATERAL public.gnet_current_assignment(b.id) c
    JOIN public.drivers d ON d.id = c.driver_id
   WHERE b.is_test = true
     AND b.booking_source = 'gnet'
     AND b.id IN (SELECT g.booking_id FROM public.gnet_bookings g WHERE g.partner_id = p_partner_id)
     AND NOT EXISTS (SELECT 1
                       FROM public.gnet_bookings o
                       JOIN public.gnet_partners q ON q.id = o.partner_id
                      WHERE o.booking_id = b.id
                        AND o.partner_id <> p_partner_id
                        AND q.is_test = true)
     AND d.is_test = true;
  IF v_with_test_driver > 0 THEN
    RETURN jsonb_build_object('status', 'test_driver_assigned', 'restored', 0, 'with_test_driver', v_with_test_driver);
  END IF;

  FOR r IN
    UPDATE public.bookings b
       SET is_test = false
     WHERE b.is_test = true
       AND b.booking_source = 'gnet'
       AND b.id IN (SELECT g.booking_id FROM public.gnet_bookings g WHERE g.partner_id = p_partner_id)
       AND NOT EXISTS (SELECT 1
                         FROM public.gnet_bookings o
                         JOIN public.gnet_partners q ON q.id = o.partner_id
                        WHERE o.booking_id = b.id
                          AND o.partner_id <> p_partner_id
                          AND q.is_test = true)
    RETURNING b.id, b.status
  LOOP
    v_restored := v_restored + 1;
    IF r.status = ANY (active) THEN
      PERFORM public.gcal_sync_post(r.id);
    END IF;
  END LOOP;

  IF v_restored > 0 THEN
    UPDATE public.gnet_partners p
       SET test_changed_at = now(),
           test_changed_by = p_actor
     WHERE p.id = p_partner_id;
  END IF;

  RETURN jsonb_build_object('status', 'restored', 'restored', v_restored);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_partner_restore_real(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_partner_restore_real(uuid, uuid) TO service_role;

-- == 6. driver_assignments_test_rule: a test trip takes a test driver, a real trip never does =========================
-- D-08 and D-09, both directions. The rule is checked when an assignment is written, not when a flag changes: a real
-- driver who was already on a reservation when its sender was flagged stays assigned (A-06), and the send-time guard of
-- plans 100-09 to 100-15 keeps him silent. A NULL booking_id or driver_id, or a row that is not found, passes: an
-- assignment whose booking was removed keeps a NULL link.
-- The smokes of 116 and 117 insert drivers and bookings that are both not test, so they still pass.
-- The message is fixed and holds no row data. The error code is check_violation (23514), so the smoke can catch exactly
-- this refusal and the assign route can tell it from any other database error.
CREATE OR REPLACE FUNCTION public.driver_assignments_test_rule()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_booking_test boolean;
  v_driver_test  boolean;
BEGIN
  SELECT b.is_test INTO v_booking_test
    FROM public.bookings b
   WHERE b.id = NEW.booking_id;

  SELECT d.is_test INTO v_driver_test
    FROM public.drivers d
   WHERE d.id = NEW.driver_id;

  IF v_booking_test <> v_driver_test THEN
    RAISE EXCEPTION 'test_driver_rule' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.driver_assignments_test_rule() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS driver_assignments_test_rule ON public.driver_assignments;
CREATE TRIGGER driver_assignments_test_rule
  BEFORE INSERT OR UPDATE OF driver_id, booking_id
  ON public.driver_assignments
  FOR EACH ROW
  EXECUTE FUNCTION public.driver_assignments_test_rule();

-- == 7. stats_trips: no test reservation in the statistics ============================================================
-- D-06. The 084 definition verbatim plus exactly one clause, b.is_test = false, after the status list.
-- stats_conversion, stats_customers and stats_b2b read their trips only from this function, and the one other branch of
-- stats_conversion, abandoned checkouts, can never match a partner booking (it needs an unpaid online booking). One
-- clause here therefore covers all three statistics sub-tabs. The direct queries of the main statistics route have
-- their own filter (plan 100-08).
CREATE OR REPLACE FUNCTION public.stats_trips()
RETURNS TABLE (
  booking_id     uuid,
  person_key     text,
  user_id        uuid,
  booking_source text,
  lead_channel   text,
  created_at     timestamptz,
  pickup_date    text,
  amount_eur     integer,
  anonymised     boolean,
  client_name    text,
  client_email   text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    b.id,
    CASE
      WHEN b.anonymised_at IS NOT NULL THEN NULL
      ELSE COALESCE(bi.identity_id::text, 'e:' || public.identity_normalize_email(b.client_email))
    END,
    b.user_id,
    b.booking_source,
    b.lead_channel,
    b.created_at,
    b.pickup_date,
    COALESCE(
      b.amount_eur,
      CASE
        WHEN b.trip_type = 'round_trip'
         AND (b.outbound_amount_czk IS NOT NULL OR b.return_amount_czk IS NOT NULL)
        THEN round((COALESCE(b.outbound_amount_czk, 0) + COALESCE(b.return_amount_czk, 0)) * 0.04)::integer
        ELSE round(b.amount_czk * 0.04)::integer
      END
    ),
    b.anonymised_at IS NOT NULL,
    btrim(b.client_first_name || ' ' || b.client_last_name),
    b.client_email
  FROM public.bookings b
  LEFT JOIN public.booking_identity bi ON bi.booking_id = b.id
  WHERE b.leg IS DISTINCT FROM 'return'
    AND b.status IN ('confirmed', 'assigned', 'en_route', 'on_location', 'on_board', 'completed')
    AND b.is_test = false;
$$;

REVOKE EXECUTE ON FUNCTION public.stats_trips() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stats_trips() TO service_role;

-- == 8. admin_search_bookings: the test filter of the admin list ======================================================
-- D-13 and A-01. The base is the LIVE definition of migration 120 (089 plus the pickup-time order inside a day). To it
-- are added one new last argument, p_test, and one clause in the WHERE that both the total count and the page read:
-- 'hide' keeps is_test = false, 'only' keeps is_test = true, NULL or any other value filters nothing. The deployed
-- callers name eight or nine arguments and keep resolving.
-- A new argument is a new signature, so the nine-argument form is dropped first: leaving both would make a call
-- ambiguous. A re-created definer function gets PUBLIC EXECUTE back, so it is revoked again.
-- search_path is not empty here: it is kept exactly as 120 has it, because the body is copied unchanged.
-- A later migration that re-defines this function must start from this text, never from 120 or an older file.
-- This section stays last in the file.
DROP FUNCTION IF EXISTS public.admin_search_bookings(text, text, text, text, text, text, integer, integer, boolean);

CREATE OR REPLACE FUNCTION public.admin_search_bookings(
  p_query      text    DEFAULT NULL::text,
  p_start_date text    DEFAULT NULL::text,
  p_end_date   text    DEFAULT NULL::text,
  p_trip_type  text    DEFAULT NULL::text,
  p_status     text    DEFAULT NULL::text,
  p_sort       text    DEFAULT 'created_desc'::text,
  p_offset     integer DEFAULT 0,
  p_limit      integer DEFAULT 20,
  p_hide_cancelled boolean DEFAULT false,
  p_test text DEFAULT NULL
)
 RETURNS TABLE(rows jsonb, total_count bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_like TEXT;
BEGIN
  IF p_limit  IS NULL OR p_limit  < 1   THEN p_limit  := 20;  END IF;
  IF p_limit  > 100                     THEN p_limit  := 100; END IF;
  IF p_offset IS NULL OR p_offset < 0   THEN p_offset := 0;   END IF;

  IF p_query IS NULL OR length(trim(p_query)) = 0 THEN
    v_like := NULL;
  ELSE
    v_like := '%' || trim(p_query) || '%';
  END IF;

  RETURN QUERY
  WITH filtered AS (
    SELECT b.*
    FROM public.bookings b
    WHERE (p_start_date IS NULL OR b.pickup_date >= p_start_date)
      AND (p_end_date   IS NULL OR b.pickup_date <= p_end_date)
      AND (p_trip_type  IS NULL OR b.trip_type = p_trip_type)
      AND (p_status     IS NULL OR b.status = p_status)
      AND (
        NOT COALESCE(p_hide_cancelled, false)
        OR b.status <> 'cancelled'
        OR b.fee_case_status = 'pending'
      )
      AND (
        (p_test IS DISTINCT FROM 'hide' OR b.is_test = false)
        AND (p_test IS DISTINCT FROM 'only' OR b.is_test = true)
      )
      AND (
        v_like IS NULL
        OR b.client_first_name ILIKE v_like
        OR b.client_last_name  ILIKE v_like
        OR b.booking_reference ILIKE v_like
        OR b.client_email ILIKE v_like
      )
  ),
  counted AS (
    SELECT count(*)::bigint AS c FROM filtered
  ),
  paged AS (
    SELECT *
    FROM filtered
    ORDER BY
      CASE WHEN p_sort = 'pickup_asc'  THEN pickup_date END ASC,
      CASE WHEN p_sort = 'pickup_asc'  THEN pickup_time END ASC,
      CASE WHEN p_sort = 'pickup_desc' THEN pickup_date END DESC,
      CASE WHEN p_sort = 'pickup_desc' THEN pickup_time END DESC,
      created_at DESC
    OFFSET p_offset
    LIMIT  p_limit
  )
  SELECT
    COALESCE(jsonb_agg(to_jsonb(paged.*) ORDER BY
      CASE WHEN p_sort = 'pickup_asc'  THEN paged.pickup_date END ASC,
      CASE WHEN p_sort = 'pickup_asc'  THEN paged.pickup_time END ASC,
      CASE WHEN p_sort = 'pickup_desc' THEN paged.pickup_date END DESC,
      CASE WHEN p_sort = 'pickup_desc' THEN paged.pickup_time END DESC,
      paged.created_at DESC
    ), '[]'::jsonb) AS rows,
    (SELECT c FROM counted) AS total_count
  FROM paged;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_search_bookings(text, text, text, text, text, text, integer, integer, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_search_bookings(text, text, text, text, text, text, integer, integer, boolean, text) TO service_role;
