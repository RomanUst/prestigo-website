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

-- == 3. erasure_anonymise_person =====================================================================================
-- The 109 definition (the last one: 110 to 114 do not re-create it) copied character for character, with one statement
-- added directly after the booking_stops address statement. The returned jsonb and its counters are unchanged (no new
-- keys). Only the six coordinate columns are nulled: the arrive and leave times stay as accounting evidence.

CREATE OR REPLACE FUNCTION public.erasure_anonymise_person(p_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  r         record;
  v_ids     uuid[];
  v_emails  text[];
  v_phones  text[];
  n_book    integer := 0;
  n_audit   integer := 0;
  n_mail    integer := 0;
  n_gnet    integer := 0;
  n_notes   integer := 0;
  n_inq     integer := 0;
  n_ql      integer := 0;
  n_ident   integer := 0;
  v_counts  jsonb;
  n_consent integer := 0;
  n_token   integer := 0;
  n_pnote   integer := 0;
  n_case    integer := 0;
  n_stripe  integer := 0;
  n_stops   integer := 0;
  n_extra   integer := 0;
  v_quote_ids         uuid[];
  n_quotes_deleted    integer := 0;
  n_quotes_anonymised integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('identity', 0));

  SELECT * INTO r FROM public.erasure_requests e WHERE e.id = p_request_id FOR UPDATE;
  IF NOT FOUND OR r.status NOT IN ('confirmed', 'running') THEN
    RAISE EXCEPTION 'erasure_anonymise_person: request is not active';
  END IF;

  IF r.steps -> 'supabase' IS NOT NULL THEN
    RETURN (r.steps -> 'supabase') - 'done_at';
  END IF;

  -- Supabase is last: the CRM and chat steps must be done and verified first.
  IF r.steps -> 'chatwoot' IS NULL
     OR r.steps -> 'espocrm' IS NULL
     OR COALESCE(r.steps -> 'verify' ->> 'verified', 'false') <> 'true' THEN
    RAISE EXCEPTION 'erasure_anonymise_person: CRM steps are not finished';
  END IF;

  -- Phase 89: the Stripe Customer is deleted (saga step 'stripe') while the Stripe ids are still on the
  -- bookings. Anonymising first would orphan the Customer, so the order is enforced here as well.
  IF r.steps -> 'stripe' IS NULL THEN
    RAISE EXCEPTION 'erasure_anonymise_person: stripe step is not finished';
  END IF;

  v_emails := r.subject_emails;
  v_ids := ARRAY(
    SELECT DISTINCT x
      FROM unnest(r.booking_ids || public.erasure_booking_ids(r.identity_id, r.user_id, v_emails)) AS x
  );
  v_phones := ARRAY(
    SELECT DISTINCT x
      FROM unnest(
             r.subject_phones
             || ARRAY(SELECT p.phone FROM public.identity_phones p WHERE p.identity_id = r.identity_id)
           ) AS x
  );

  -- D-08: bookings keep date, amount, vehicle class, reference and invoice data; personal data goes.
  UPDATE public.bookings b
     SET client_first_name   = '',
         client_last_name    = '',
         client_email        = 'erased-' || b.id::text || '@erased.invalid',
         client_phone        = '',
         special_requests    = NULL,
         operator_notes      = NULL,
         origin_address      = NULL,
         origin_lat          = NULL,
         origin_lng          = NULL,
         destination_address = NULL,
         destination_lat     = NULL,
         destination_lng     = NULL,
         flight_number       = NULL,
         flight_iata         = NULL,
         user_id             = NULL,
         anonymised_at       = now()
   WHERE b.id = ANY (v_ids)
     AND b.anonymised_at IS NULL;
  GET DIAGNOSTICS n_book = ROW_COUNT;

  -- 096: the description of a tour booking made from a quote can hold the visitor's wishes; it goes too.
  UPDATE public.bookings b
     SET tour_description = NULL
   WHERE b.id = ANY (v_ids)
     AND b.tour_description IS NOT NULL;

  -- Residual copies of the same data. Edit-audit rows keep the field name and the accounting values
  -- (price, status, schedule); every other old/new value is wiped.
  UPDATE public.booking_edit_audit_log a
     SET old_value = NULL, new_value = NULL
   WHERE a.booking_id = ANY (v_ids)
     AND (a.old_value IS NOT NULL OR a.new_value IS NOT NULL)
     AND a.field NOT IN (
       'amount_czk', 'amount_eur', 'outbound_amount_czk', 'return_amount_czk', 'driver_price_czk',
       'status', 'vehicle_class', 'pickup_date', 'pickup_time', 'return_date', 'passengers',
       'luggage', 'hours', 'distance_km'
     );
  GET DIAGNOSTICS n_audit = ROW_COUNT;

  UPDATE public.email_log l
     SET recipient = 'erased@erased.invalid'
   WHERE (l.booking_id = ANY (v_ids) OR public.identity_normalize_email(l.recipient) = ANY (v_emails))
     AND l.recipient <> 'erased@erased.invalid';
  GET DIAGNOSTICS n_mail = ROW_COUNT;

  UPDATE public.gnet_bookings g
     SET raw_payload = '{}'::jsonb, last_push_error = NULL
   WHERE g.booking_id = ANY (v_ids)
     AND (g.raw_payload <> '{}'::jsonb OR g.last_push_error IS NOT NULL);
  GET DIAGNOSTICS n_gnet = ROW_COUNT;

  UPDATE public.driver_assignments d
     SET trip_note = NULL
   WHERE d.booking_id = ANY (v_ids)
     AND d.trip_note IS NOT NULL;
  GET DIAGNOSTICS n_notes = ROW_COUNT;

  -- Phase 89 (88 D-23, T-89-15): the payment flow's own personal data. Consent rows stay (the wording, its
  -- hash and the acceptance time are accounting evidence); only the network identifiers go.
  UPDATE public.booking_payment_consents pc
     SET ip = NULL, user_agent = NULL
   WHERE pc.booking_id = ANY (v_ids)
     AND (pc.ip IS NOT NULL OR pc.user_agent IS NOT NULL);
  GET DIAGNOSTICS n_consent = ROW_COUNT;

  -- The manage-booking link dies with the person.
  DELETE FROM public.booking_manage_tokens mt
   WHERE mt.booking_id = ANY (v_ids);
  GET DIAGNOSTICS n_token = ROW_COUNT;

  -- Operator free text about cash decisions.
  DELETE FROM public.booking_payment_notes pn
   WHERE pn.booking_id = ANY (v_ids);
  GET DIAGNOSTICS n_pnote = ROW_COUNT;

  -- Fee cases keep kind, amounts, status and dates; the free text and the evidence pack go.
  UPDATE public.booking_fee_cases fc
     SET reason = NULL, contact_note = NULL, evidence = '{}'::jsonb
   WHERE fc.booking_id = ANY (v_ids)
     AND (fc.reason IS NOT NULL OR fc.contact_note IS NOT NULL OR fc.evidence <> '{}'::jsonb);
  GET DIAGNOSTICS n_case = ROW_COUNT;

  -- Phase 91: the addresses of the extra stops are location data like the pickup and drop-off above; the stop rows
  -- stay (position, wait and the price snapshot are accounting history). The operator's free text on an extra charge goes.
  UPDATE public.booking_stops bs
     SET address = NULL, lat = NULL, lng = NULL
   WHERE bs.booking_id = ANY (v_ids)
     AND (bs.address IS NOT NULL OR bs.lat IS NOT NULL OR bs.lng IS NOT NULL);
  GET DIAGNOSTICS n_stops = ROW_COUNT;

  -- Phase 98 (D-26): stop-mark positions are location data of the trip; times stay as accounting evidence.
  UPDATE public.booking_stop_marks m
     SET arrived_lat = NULL, arrived_lng = NULL, arrived_accuracy_m = NULL,
         left_lat = NULL, left_lng = NULL, left_accuracy_m = NULL
   WHERE m.booking_id = ANY (v_ids)
     AND (m.arrived_lat IS NOT NULL OR m.left_lat IS NOT NULL);

  -- Phase 96 (migration 106 obligation): the passengers, address parts and notes a GNet partner sent are personal data
  -- of the booking, and so are the address parts and the note of its stops. The rows go; the booking and stop rows stay.
  DELETE FROM public.booking_passengers bp WHERE bp.booking_id = ANY (v_ids);

  DELETE FROM public.booking_location_parts lp WHERE lp.booking_id = ANY (v_ids);

  DELETE FROM public.booking_notes bn WHERE bn.booking_id = ANY (v_ids);

  UPDATE public.booking_stops bs
     SET line = NULL, city = NULL, state = NULL, postcode = NULL, country = NULL,
         airport_iata = NULL, airline_code = NULL, flight_number = NULL, landmark = NULL, note = NULL
   WHERE bs.booking_id = ANY (v_ids)
     AND (bs.line IS NOT NULL OR bs.city IS NOT NULL OR bs.state IS NOT NULL OR bs.postcode IS NOT NULL
          OR bs.country IS NOT NULL OR bs.airport_iata IS NOT NULL OR bs.airline_code IS NOT NULL
          OR bs.flight_number IS NOT NULL OR bs.landmark IS NOT NULL OR bs.note IS NOT NULL);

  UPDATE public.booking_extra_charges ec
     SET description = NULL
   WHERE ec.booking_id = ANY (v_ids)
     AND ec.description IS NOT NULL;
  GET DIAGNOSTICS n_extra = ROW_COUNT;

  -- Stripe ids only where the payment is finished (T-89-16): a live hold or an open fee case still needs them.
  UPDATE public.bookings sb
     SET stripe_customer_id       = NULL,
         stripe_payment_method_id = NULL,
         setup_intent_id          = NULL,
         hold_payment_intent_id   = NULL,
         recovery_link_url        = NULL
   WHERE sb.id = ANY (v_ids)
     AND sb.payment_state IN ('captured', 'released', 'cash_settled')
     AND (sb.stripe_customer_id IS NOT NULL
          OR sb.stripe_payment_method_id IS NOT NULL
          OR sb.setup_intent_id IS NOT NULL
          OR sb.hold_payment_intent_id IS NOT NULL
          OR sb.recovery_link_url IS NOT NULL);
  GET DIAGNOSTICS n_stripe = ROW_COUNT;

  -- Phase 92 (D-19, T-92-37): the personal data of the person's quotes. The guards of 091 section 8 let this
  -- transaction through (and only this one) while prestigo.quote_erasure is 'on'.
  PERFORM set_config('prestigo.quote_erasure', 'on', true);
  v_quote_ids := public.erasure_quote_ids(v_emails, r.subject_phones, v_ids);

  -- A quote that never took money and never became a booking is deleted with everything under it (versions, lines,
  -- stops, links, events, acceptances and documents cascade).
  DELETE FROM public.quotes dq
   WHERE dq.id = ANY (v_quote_ids)
     AND dq.paid_at IS NULL
     AND dq.remainder_paid_at IS NULL
     AND dq.deposit_refunded_minor = 0
     AND dq.remainder_refunded_minor = 0
     AND dq.deposit_payment_intent_id IS NULL
     AND dq.remainder_payment_intent_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.bookings qb WHERE qb.quote_id = dq.id)
     AND NOT EXISTS (SELECT 1 FROM public.quote_acceptances qa WHERE qa.quote_id = dq.id AND qa.payment_intent_id IS NOT NULL);
  GET DIAGNOSTICS n_quotes_deleted = ROW_COUNT;

  -- Every other quote of the person is anonymised in place: amounts, dates, references and the ledgers stay
  -- (accounting history); addresses, coordinates, free text, the client fields and the network identifiers go.
  UPDATE public.quote_version_line_stops qs
     SET address = NULL, lat = NULL, lng = NULL
   WHERE qs.line_id IN (
           SELECT ql.id
             FROM public.quote_version_lines ql
             JOIN public.quote_versions qv ON qv.id = ql.version_id
            WHERE qv.quote_id = ANY (v_quote_ids)
         )
     AND (qs.address IS NOT NULL OR qs.lat IS NOT NULL OR qs.lng IS NOT NULL);

  -- origin_address is NOT NULL (1 to 500 characters): it gets a fixed placeholder, everything else is nulled.
  UPDATE public.quote_version_lines ql
     SET origin_address      = 'erased',
         origin_lat          = NULL,
         origin_lng          = NULL,
         destination_address = NULL,
         destination_lat     = NULL,
         destination_lng     = NULL,
         flight_number       = NULL,
         special_requests    = NULL
   WHERE ql.version_id IN (SELECT qv.id FROM public.quote_versions qv WHERE qv.quote_id = ANY (v_quote_ids))
     AND (ql.origin_address <> 'erased' OR ql.origin_lat IS NOT NULL OR ql.origin_lng IS NOT NULL
          OR ql.destination_address IS NOT NULL OR ql.destination_lat IS NOT NULL OR ql.destination_lng IS NOT NULL
          OR ql.flight_number IS NOT NULL OR ql.special_requests IS NOT NULL);

  -- 096: the client description of a line is free text; it goes. The tour title (an operator headline) stays.
  UPDATE public.quote_version_lines ql
     SET description = NULL
   WHERE ql.version_id IN (SELECT qv.id FROM public.quote_versions qv WHERE qv.quote_id = ANY (v_quote_ids))
     AND ql.description IS NOT NULL;

  UPDATE public.quote_versions qv
     SET billing_note = NULL
   WHERE qv.quote_id = ANY (v_quote_ids)
     AND qv.billing_note IS NOT NULL;

  UPDATE public.quote_acceptances qa
     SET ip = NULL, user_agent = NULL
   WHERE qa.quote_id = ANY (v_quote_ids)
     AND (qa.ip IS NOT NULL OR qa.user_agent IS NOT NULL);

  -- The secret link and the stored PDF (it carries the client's name and the trip addresses) are deleted.
  DELETE FROM public.quote_links qk
   WHERE qk.quote_id = ANY (v_quote_ids);

  DELETE FROM public.quote_documents qd
   WHERE qd.version_id IN (SELECT qv.id FROM public.quote_versions qv WHERE qv.quote_id = ANY (v_quote_ids));

  -- The Stripe ids go where no money is in flight (the saga step 'stripe' has already deleted the Customer).
  UPDATE public.quotes sq
     SET stripe_customer_id       = NULL,
         stripe_payment_method_id = NULL,
         updated_at               = now()
   WHERE sq.id = ANY (v_quote_ids)
     AND NOT (
          (sq.status = 'accepted' AND sq.deposit_payment_intent_id IS NOT NULL)
       OR (sq.remainder_payment_intent_id IS NOT NULL AND sq.remainder_paid_at IS NULL AND sq.cancelled_at IS NULL)
        )
     AND (sq.stripe_customer_id IS NOT NULL OR sq.stripe_payment_method_id IS NOT NULL);

  UPDATE public.quotes aq
     SET client_first_name = '-',
         client_last_name  = '-',
         client_email      = 'erased-' || aq.id::text || '@erased.invalid',
         client_phone      = NULL,
         user_id           = NULL,
         source_inquiry_id = NULL,
         anonymised_at     = now(),
         updated_at        = now()
   WHERE aq.id = ANY (v_quote_ids)
     AND aq.anonymised_at IS NULL;
  GET DIAGNOSTICS n_quotes_anonymised = ROW_COUNT;

  PERFORM set_config('prestigo.quote_erasure', 'off', true);

  -- Contact forms and quote requests of the person's emails are removed, not kept.
  DELETE FROM public.inquiries i
   WHERE i.id = ANY (r.inquiry_ids)
      OR COALESCE(i.email_normalized, public.identity_normalize_email(i.email)) = ANY (v_emails);
  GET DIAGNOSTICS n_inq = ROW_COUNT;

  DELETE FROM public.quote_leads q
   WHERE public.identity_normalize_email(q.email) = ANY (v_emails);
  GET DIAGNOSTICS n_ql = ROW_COUNT;

  -- The identity rows (emails, phones, booking links cascade).
  IF r.identity_id IS NOT NULL THEN
    DELETE FROM public.contact_identities c WHERE c.id = r.identity_id;
    GET DIAGNOSTICS n_ident = ROW_COUNT;
  END IF;

  -- Automatic "shared" flags for the person's numbers, when no other identity holds the number.
  DELETE FROM public.phone_flags f
   WHERE f.phone = ANY (v_phones)
     AND f.source = 'auto'
     AND NOT EXISTS (SELECT 1 FROM public.identity_phones p WHERE p.phone = f.phone);

  v_counts := jsonb_build_object(
    'bookings_anonymised', n_book,
    'inquiries_deleted', n_inq,
    'quote_leads_deleted', n_ql,
    'audit_values_scrubbed', n_audit,
    'email_log_scrubbed', n_mail,
    'gnet_payloads_scrubbed', n_gnet,
    'trip_notes_scrubbed', n_notes,
    'identity_deleted', n_ident
  );

  v_counts := v_counts || jsonb_build_object(
    'consents_scrubbed', n_consent,
    'manage_tokens_deleted', n_token,
    'payment_notes_deleted', n_pnote,
    'fee_cases_scrubbed', n_case,
    'stripe_ids_cleared', n_stripe
  );

  v_counts := v_counts || jsonb_build_object(
    'stops_scrubbed', n_stops,
    'extra_descriptions_scrubbed', n_extra
  );

  v_counts := v_counts || jsonb_build_object(
    'quotes_deleted', n_quotes_deleted,
    'quotes_anonymised', n_quotes_anonymised
  );

  UPDATE public.erasure_requests e
     SET steps  = e.steps || jsonb_build_object('supabase', v_counts || jsonb_build_object('done_at', now())),
         status = 'running'
   WHERE e.id = p_request_id;

  RETURN v_counts;
END;
$$;

-- A re-created SECURITY DEFINER function regains PUBLIC EXECUTE: revoke again, grant to the service role only.
REVOKE EXECUTE ON FUNCTION public.erasure_anonymise_person(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.erasure_anonymise_person(uuid) TO service_role;
