-- Migration 122: gnet_purge_exchange_log
-- Phase 100 (plans 100-03, 100-04 and 100-05; CERT-01 and CERT-02) - the database side of the exchange log's limits, of
-- GDPR erasure reaching it and of the purge of test reservations.
-- Decisions: D-14 (a purge matches only a test reservation of a test sender and stops on any trace of money), D-15
-- (the listing carries no personal data), D-16 (evidence hold per sender), D-17 (fail closed, a record of each run),
-- D-20 (bodies are capped in size), D-23 (log rows are kept as long as the booking exists, no cleanup by age), D-24
-- (erasure blanks the bodies and the message of an erased booking's log rows), A-04, A-09 and A-12.
--
-- Schema FILE only - applied LIVE by the orchestrator through the Supabase MCP (plan 100-26), with the rolled-back smoke
-- of plan 100-05 run right after. It is applied after 116, 117 and 121. "122" is a working number, checked again at
-- apply time.
-- Additive for the deployed code: the log table is still empty, so its constraints and index are instant; the run
-- table and the purge functions are new and the deployed code calls none of them. 104-117 and 120 are not edited.
--
-- What this file adds:
--   1. gnet_exchange_log_request_body_size_check and gnet_exchange_log_response_body_size_check, and the index
--      gnet_exchange_log_created_idx for the log tab
--   2. public.erasure_anonymise_person(uuid)  re-created: erasure blanks the log rows of an erased booking (D-24)
--   3. public.gnet_test_purge_runs            one row per purge run, without personal data (D-17)
--   4. public.gnet_test_purge_scan()          internal: the one place that decides what a purge may remove
--   5. public.gnet_test_purge_list()          the listing the owner reads; it removes nothing (D-15)
--   6. public.gnet_test_purge_delete(integer, text, text)  the one removal: locked, re-scanned and tied to the listing
--                                             by count and fingerprint (D-14, D-17, D-18)
--
-- Rules kept here: TEXT + CHECK, never ENUM; every object name is schema qualified; SECURITY DEFINER functions set an
-- empty search_path and are never executable by PUBLIC, anon or authenticated (REVOKE after every CREATE OR REPLACE: a
-- re-created definer function gets PUBLIC EXECUTE again). The deny-all policies migration 107 put on the log table stay
-- as they are.

-- == 1. gnet_exchange_log: size caps and the time index ===============================================================
-- D-20: the database has its own cap because the request size guard of the route trusts a header and passes a request
-- without it. The writer therefore measures the body itself (plan 100-06), and the table refuses anything larger
-- whatever the writer does.
-- The CHECK below is the limit. The writer's cap of 64000 bytes of compact JSON makes hitting it rare, not impossible:
-- the jsonb text form adds a space after every colon and comma, and a number such as 1e308 is stored with all its
-- digits. A row the CHECK refuses is simply not stored, which D-21 accepts.
-- Each constraint is added NOT VALID and validated by a second statement in a block of its own. The table is empty
-- today, so both statements are instant. The split only matters if a row above the limit exists when the file is applied:
-- the constraint then still refuses every new row, and the file completes instead of being rolled back as a whole.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
     WHERE c.conname = 'gnet_exchange_log_request_body_size_check'
       AND c.conrelid = 'public.gnet_exchange_log'::regclass
  ) THEN
    ALTER TABLE public.gnet_exchange_log
      ADD CONSTRAINT gnet_exchange_log_request_body_size_check
      CHECK (request_body IS NULL OR octet_length(request_body::text) <= 131072) NOT VALID;
  END IF;

  BEGIN
    ALTER TABLE public.gnet_exchange_log VALIDATE CONSTRAINT gnet_exchange_log_request_body_size_check;
  EXCEPTION WHEN check_violation THEN
    -- An older row is above the limit: the constraint stays not validated.
    NULL;
  END;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
     WHERE c.conname = 'gnet_exchange_log_response_body_size_check'
       AND c.conrelid = 'public.gnet_exchange_log'::regclass
  ) THEN
    ALTER TABLE public.gnet_exchange_log
      ADD CONSTRAINT gnet_exchange_log_response_body_size_check
      CHECK (response_body IS NULL OR octet_length(response_body::text) <= 131072) NOT VALID;
  END IF;

  BEGIN
    ALTER TABLE public.gnet_exchange_log VALIDATE CONSTRAINT gnet_exchange_log_response_body_size_check;
  EXCEPTION WHEN check_violation THEN
    -- An older row is above the limit: the constraint stays not validated.
    NULL;
  END;
END
$$;

-- The log tab lists exchanges by time, with or without a booking.
CREATE INDEX IF NOT EXISTS gnet_exchange_log_created_idx
  ON public.gnet_exchange_log (created_at DESC, id DESC);

-- == 2. erasure_anonymise_person =====================================================================================
-- D-24: the 115 definition copied character for character, with three insertions: one counter, one statement directly
-- after the one that empties gnet_bookings.raw_payload, and one statement that adds the returned key
-- exchange_log_scrubbed (a statement of its own, so every statement of the earlier bodies stays verbatim). The log rows
-- stay (time, direction, kind and HTTP status are kept); their bodies and message are blanked.
-- A row without a booking is not reachable here, which is why the writer stores such a row without passenger values
-- (A-04, plan 100-06).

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
  n_xlog    integer := 0;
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

  -- Phase 100 (D-24): the exchange log holds the same partner data, by booking id or by the booking's transaction id.
  UPDATE public.gnet_exchange_log x
     SET request_body = NULL, response_body = NULL, message = NULL
   WHERE (x.booking_id = ANY (v_ids)
          OR x.transaction_id IN (SELECT g.transaction_id FROM public.gnet_bookings g WHERE g.booking_id = ANY (v_ids)))
     AND (x.request_body IS NOT NULL OR x.response_body IS NOT NULL OR x.message IS NOT NULL);
  GET DIAGNOSTICS n_xlog = ROW_COUNT;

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

  v_counts := v_counts || jsonb_build_object(
    'exchange_log_scrubbed', n_xlog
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

-- == 3. gnet_test_purge_runs: one row per purge run ===================================================================
-- D-17: who, when, how many and which references - nothing about a passenger. A booking reference is not personal data.
-- The row is written by the delete of plan 100-05 in the same transaction as the removal.
-- Service role only: RLS with no policy denies every row, and the public keys hold no table rights either (the form of
-- migration 116).
CREATE TABLE IF NOT EXISTS public.gnet_test_purge_runs (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  ran_at             timestamptz NOT NULL DEFAULT now(),
  actor              text        NOT NULL
    CONSTRAINT gnet_test_purge_runs_actor_check CHECK (char_length(actor) BETWEEN 1 AND 200),
  partner_ids        uuid[]      NOT NULL,
  booking_count      integer     NOT NULL
    CONSTRAINT gnet_test_purge_runs_booking_count_check CHECK (booking_count >= 0),
  booking_references text[]      NOT NULL,
  fingerprint        text        NOT NULL
);

ALTER TABLE public.gnet_test_purge_runs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.gnet_test_purge_runs FROM anon, authenticated;

-- == 4. gnet_test_purge_scan: what a purge may remove =================================================================
-- The single source of the match: the listing (section 5) and the delete (plan 100-05) both read it, so they can never
-- disagree. A booking is removable only when it passes all five parts:
--   1. it is a test booking;
--   2. it came from GNet;
--   3. it has a gnet_bookings row;
--   4. the sender of that row is a test sender now;
--   5. the sender's evidence hold is off.
-- The hold is per sender and on by default (migration 121), and nothing in Phase 100 turns it off: a reservation that
-- passes parts 1 to 4 under a held sender, the gnettest reservations among them, is listed as kept as evidence and can
-- never be removable in this phase (D-16). gnet_bookings.booking_id is not unique, so a booking with a second row is
-- judged by all of them: a row of a sender that is not a test sender takes it out, and a held sender keeps it.
-- The answer carries references, account numbers, statuses and dates - no passenger or contact value (D-15). The
-- fingerprint orders by id, never by a time: rows written in one transaction share their time.
-- STABLE: one snapshot for everything it reads, and a statement that writes would raise.
--
-- One suspicious booking stops the whole run instead of being removed or skipped (D-14): the answer is blocked, with the
-- reason of the first blocked row in id order, and the delete removes nothing.
--   money_trace          a row in a payment table, a Stripe or link id, a payment state, a captured amount, a paid date,
--                        an invoice number or a quote. A partner booking is created with payment_state 'none', captured
--                        amount 0 and no Stripe id, so a clean robot reservation trips none of these; one that does is
--                        not a robot reservation any more and a person has to look. The partner price is not money
--                        taken: every robot run has one.
--   referenced_elsewhere chat_leads.converted_booking_id, erasure_requests.booking_ids (a request that is not completed;
--                        a failed one counts) or bookings.linked_booking_id, in either direction. None of the three is
--                        handled by a cascade, so removing the booking would leave a record pointing at nothing.
--   too_many             more than 500 removable bookings. The set is all or nothing: there is no partial batch.
--
-- Before any row is read, three catalogue checks refuse a database whose shape this function does not fully know
-- (D-17). The first failure ends the scan: status blocked, nothing removable.
--   unknown_dependent       a foreign key to bookings, gnet_bookings or driver_assignments from a table outside the list
--                           of that parent. Half of the known dependants cascade, so without this check a new cascading
--                           table would be emptied without anyone knowing.
--   unknown_booking_column  a column named like a booking id that is not a listed table.column. Without this check a
--                           table that holds a booking id with no foreign key would be left with orphans.
--   unknown_delete_trigger  a trigger that fires on DELETE on one of the three tables. Every trigger there fires on
--                           insert or update today: the delete of plan 100-05 queues the calendar call and removes the
--                           outbox jobs itself, and a DELETE trigger would change what a purge does.
-- The lists are literal: what production had on 2026-12-22 plus gnet_partner_events of migration 116. A table added to
-- them must either block a run above or be deleted by the delete of plan 100-05. Catalogue answers carry names only.
-- A new table that references a booking, a GNet row or an assignment must be added to these lists and must either block
-- a run or be deleted by the delete (section 6). Until then the scan refuses every run on a database that has the table,
-- and tests/migration-122.test.ts fails on the migration that creates it.
--
-- sender_off_count: the test reservations from GNet with a row of a sender that is not a test sender now. After a sender
-- is switched off its test reservations are in no list and cannot be removed; the count tells the owner that they exist.
-- Switching the sender on lists them again, and the restore of migration 121 turns them back into real reservations. The
-- condition is the complement of the candidate rule: a candidate needs every row to belong to a test sender. In the
-- blocked answer of the three catalogue checks the 0 means "not counted", not "none": that answer is built before any
-- row is read, and the owner's script prints nothing for 0, so no false sentence appears.
CREATE OR REPLACE FUNCTION public.gnet_test_purge_scan()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_removable   jsonb;
  v_kept        jsonb;
  v_blocked     jsonb;
  v_ids         uuid[];
  v_partner_ids uuid[];
  v_count       integer;
  v_sender_off  integer;
  v_fingerprint text;
  v_status      text := 'ok';
  v_reason      text;
  v_detail      text;
  v_refused     jsonb;
  v_booking_children    text[] := ARRAY[
    'booking_change_requests',
    'booking_edit_audit_log',
    'booking_extra_charges',
    'booking_fee_cases',
    'booking_identity',
    'booking_location_parts',
    'booking_manage_tokens',
    'booking_notes',
    'booking_passengers',
    'booking_payment_consents',
    'booking_payment_events',
    'booking_payment_notes',
    'booking_status_log',
    'booking_stop_marks',
    'booking_stops',
    'bookings',
    'driver_assignments',
    'email_log',
    'gnet_bookings',
    'gnet_close_versions',
    'gnet_exchange_log',
    'gnet_status_pushes',
    'gnet_partner_events'
  ];
  v_assignment_children text[] := ARRAY['booking_stop_marks', 'gnet_partner_events'];
  v_gnet_children       text[] := ARRAY[]::text[];
  v_booking_columns     text[] := ARRAY[
    'booking_change_requests.booking_id',
    'booking_edit_audit_log.booking_id',
    'booking_extra_charges.booking_id',
    'booking_fee_cases.booking_id',
    'booking_identity.booking_id',
    'booking_location_parts.booking_id',
    'booking_manage_tokens.booking_id',
    'booking_notes.booking_id',
    'booking_passengers.booking_id',
    'booking_payment_consents.booking_id',
    'booking_payment_events.booking_id',
    'booking_payment_notes.booking_id',
    'booking_status_log.booking_id',
    'booking_stop_marks.booking_id',
    'booking_stops.booking_id',
    'bookings.linked_booking_id',
    'chat_leads.converted_booking_id',
    'driver_assignments.booking_id',
    'email_log.booking_id',
    'erasure_requests.booking_ids',
    'gnet_bookings.booking_id',
    'gnet_close_versions.booking_id',
    'gnet_exchange_log.booking_id',
    'gnet_status_pushes.booking_id',
    'gnet_partner_events.booking_id'
  ];
BEGIN
  v_refused := jsonb_build_object(
    'status', 'blocked',
    'removable', '[]'::jsonb,
    'kept_as_evidence', '[]'::jsonb,
    'blocked', '[]'::jsonb,
    'count', 0,
    'sender_off_count', 0,
    'fingerprint', md5(''),
    'ids', '[]'::jsonb,
    'partner_ids', '[]'::jsonb
  );

  SELECT CASE WHEN n.nspname = 'public' THEN child.relname::text
              ELSE n.nspname::text || '.' || child.relname::text END
    INTO v_detail
    FROM pg_catalog.pg_constraint f
    JOIN pg_catalog.pg_class child ON child.oid = f.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = child.relnamespace
   WHERE f.contype = 'f'
     AND (
          (f.confrelid = 'public.bookings'::regclass
            AND NOT (n.nspname = 'public' AND child.relname::text = ANY (v_booking_children)))
       OR (f.confrelid = 'public.driver_assignments'::regclass
            AND NOT (n.nspname = 'public' AND child.relname::text = ANY (v_assignment_children)))
       OR (f.confrelid = 'public.gnet_bookings'::regclass
            AND NOT (n.nspname = 'public' AND child.relname::text = ANY (v_gnet_children)))
     )
   ORDER BY 1
   LIMIT 1;
  IF v_detail IS NOT NULL THEN
    RETURN v_refused || jsonb_build_object('reason', 'unknown_dependent', 'detail', v_detail);
  END IF;

  SELECT c.relname::text || '.' || a.attname::text
    INTO v_detail
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relkind IN ('r', 'p')
     AND a.attnum > 0
     AND NOT a.attisdropped
     AND a.attname::text ~ '(^|_)booking_ids?$'
     AND NOT ((c.relname::text || '.' || a.attname::text) = ANY (v_booking_columns))
   ORDER BY 1
   LIMIT 1;
  IF v_detail IS NOT NULL THEN
    RETURN v_refused || jsonb_build_object('reason', 'unknown_booking_column', 'detail', v_detail);
  END IF;

  SELECT t.tgname::text
    INTO v_detail
    FROM pg_catalog.pg_trigger t
   WHERE NOT t.tgisinternal
     AND (t.tgtype::integer & 8) <> 0
     AND (t.tgrelid = 'public.bookings'::regclass
          OR t.tgrelid = 'public.gnet_bookings'::regclass
          OR t.tgrelid = 'public.driver_assignments'::regclass)
   ORDER BY 1
   LIMIT 1;
  IF v_detail IS NOT NULL THEN
    RETURN v_refused || jsonb_build_object('reason', 'unknown_delete_trigger', 'detail', v_detail);
  END IF;

  SELECT (count(*))::integer
    INTO v_sender_off
    FROM public.bookings b
   WHERE b.is_test = true
     AND b.booking_source = 'gnet'
     AND EXISTS (
           SELECT 1
             FROM public.gnet_bookings g
             LEFT JOIN public.gnet_partners p ON p.id = g.partner_id
            WHERE g.booking_id = b.id
              AND p.is_test IS NOT TRUE
         );

  WITH candidate AS (
    SELECT DISTINCT ON (b.id)
           b.id,
           b.booking_reference,
           b.status,
           b.pickup_date,
           b.created_at,
           p.id AS partner_id,
           p.account_number,
           p.evidence_hold
      FROM public.bookings b
      JOIN public.gnet_bookings g ON g.booking_id = b.id
      JOIN public.gnet_partners p ON p.id = g.partner_id
     WHERE b.is_test = true
       AND b.booking_source = 'gnet'
       AND p.is_test = true
       AND NOT EXISTS (
             SELECT 1
               FROM public.gnet_bookings g2
               LEFT JOIN public.gnet_partners p2 ON p2.id = g2.partner_id
              WHERE g2.booking_id = b.id
                AND p2.is_test IS NOT TRUE
           )
     ORDER BY b.id, p.evidence_hold DESC
  ),
  judged AS (
    SELECT c.id,
           c.partner_id,
           (c.evidence_hold = false) AS released,
           c.booking_reference AS reference,
           jsonb_build_object(
             'reference',   c.booking_reference,
             'partner',     c.account_number,
             'status',      c.status,
             'pickup_date', c.pickup_date,
             'created_on',  c.created_at::date
           ) AS entry,
           CASE
             WHEN c.evidence_hold IS NOT FALSE THEN NULL
             WHEN (
                  EXISTS (SELECT 1 FROM public.booking_payment_events x WHERE x.booking_id = c.id)
               OR EXISTS (SELECT 1 FROM public.booking_payment_consents x WHERE x.booking_id = c.id)
               OR EXISTS (SELECT 1 FROM public.booking_extra_charges x WHERE x.booking_id = c.id)
               OR EXISTS (SELECT 1 FROM public.booking_fee_cases x WHERE x.booking_id = c.id)
               OR EXISTS (SELECT 1 FROM public.booking_payment_notes x WHERE x.booking_id = c.id)
               OR bk.payment_intent_id IS NOT NULL
               OR bk.stripe_customer_id IS NOT NULL
               OR bk.stripe_payment_method_id IS NOT NULL
               OR bk.setup_intent_id IS NOT NULL
               OR bk.hold_payment_intent_id IS NOT NULL
               OR bk.payment_link_id IS NOT NULL
               OR bk.recovery_link_id IS NOT NULL
               OR bk.payment_state IS DISTINCT FROM 'none'
               OR bk.captured_amount_minor > 0
               OR bk.paid_at IS NOT NULL
               OR bk.invoice_number IS NOT NULL
               OR bk.quote_id IS NOT NULL
             ) THEN 'money_trace'
             WHEN (
                  EXISTS (SELECT 1 FROM public.chat_leads l WHERE l.converted_booking_id = c.id)
               OR EXISTS (SELECT 1 FROM public.erasure_requests e WHERE c.id = ANY (e.booking_ids) AND e.status <> 'completed')
               OR bk.linked_booking_id IS NOT NULL
               OR EXISTS (SELECT 1 FROM public.bookings o WHERE o.linked_booking_id = c.id)
             ) THEN 'referenced_elsewhere'
           END AS block_reason
      FROM candidate c
      JOIN public.bookings bk ON bk.id = c.id
  )
  SELECT COALESCE(jsonb_agg(b.entry ORDER BY b.id) FILTER (WHERE b.released AND b.block_reason IS NULL), '[]'::jsonb),
         COALESCE(jsonb_agg(b.entry ORDER BY b.id) FILTER (WHERE b.released IS NOT TRUE), '[]'::jsonb),
         COALESCE(jsonb_agg(jsonb_build_object('reference', b.reference, 'reason', b.block_reason) ORDER BY b.id) FILTER (WHERE b.block_reason IS NOT NULL), '[]'::jsonb),
         COALESCE(array_agg(b.id ORDER BY b.id) FILTER (WHERE b.released AND b.block_reason IS NULL), '{}'::uuid[]),
         COALESCE(array_agg(DISTINCT b.partner_id) FILTER (WHERE b.released AND b.block_reason IS NULL), '{}'::uuid[]),
         (count(*) FILTER (WHERE b.released AND b.block_reason IS NULL))::integer,
         md5(COALESCE(string_agg(b.id::text, ',' ORDER BY b.id) FILTER (WHERE b.released AND b.block_reason IS NULL), ''))
    INTO v_removable, v_kept, v_blocked, v_ids, v_partner_ids, v_count, v_fingerprint
    FROM judged b;

  IF jsonb_array_length(v_blocked) > 0 THEN
    v_status := 'blocked';
    v_reason := v_blocked -> 0 ->> 'reason';
  ELSIF v_count > 500 THEN
    v_status := 'blocked';
    v_reason := 'too_many';
  END IF;

  RETURN jsonb_build_object(
    'status', v_status,
    'reason', v_reason,
    'detail', v_detail,
    'removable', v_removable,
    'kept_as_evidence', v_kept,
    'blocked', v_blocked,
    'count', v_count,
    'sender_off_count', v_sender_off,
    'fingerprint', v_fingerprint,
    'ids', to_jsonb(v_ids),
    'partner_ids', to_jsonb(v_partner_ids)
  );
END;
$$;

-- Internal: called only by the definer functions of this file, which run as their owner, so service_role loses EXECUTE
-- too.
REVOKE EXECUTE ON FUNCTION public.gnet_test_purge_scan() FROM PUBLIC, anon, authenticated, service_role;

-- == 5. gnet_test_purge_list: the listing =============================================================================
-- D-15: what the owner's script prints. The scan's answer without the booking ids and the partner ids. It removes
-- nothing.
CREATE OR REPLACE FUNCTION public.gnet_test_purge_list()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.gnet_test_purge_scan() - 'ids' - 'partner_ids';
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_test_purge_list() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_test_purge_list() TO service_role;

-- == 6. gnet_test_purge_delete: the one removal =======================================================================
-- Called by the owner's script only (scripts/gnet-test-purge.sh, plan 100-25), never by a route: there is no purge
-- button (D-15). The caller passes the count and the fingerprint of the listing it has just read, and a name for the
-- run record.
--
-- Lock order: one advisory lock (one purge at a time), then the repo rule, GNet rows first and bookings second: the
-- released test senders, their gnet_bookings rows, their test bookings in id order. A reservation that arrives for one
-- of these senders meanwhile waits at the partner row, and a cancel or an update of one of these trips waits at its
-- rows. The scan runs after the locks, in a statement of its own, so what is compared with the caller's numbers is a
-- state nobody else can change any more.
--
-- Answers. Only 'purged' removed anything.
--   {status: 'invalid'}                     an argument is NULL, or the actor is blank or longer than 200 characters
--   {status: 'blocked', reason, detail}     the scan refuses the run (section 4)
--   {status: 'nothing'}                     no removable booking
--   {status: 'mismatch', count}             the set is not the one the caller listed
--   {status: 'purged', count, run_id}
--
-- The order of the removal. The exchange log goes first, by booking id and by the bookings' transaction ids (read before
-- gnet_bookings is emptied): its booking link is SET NULL on delete, so removing the booking first would leave the bodies
-- behind with no link. email_log and driver_assignments are removed by name for the same reason. Partner events and stop
-- marks go before the assignments they point at, close versions before the status pushes. booking_change_requests is
-- reached through EXECUTE because the table is not in every database this file is applied to.
-- The money tables are never touched: a booking with a row there blocks the run, so their RESTRICT keys never fire. The
-- contact identity, the CRM lead and the chat contact stay (A-05): deleting an identity could take a real person's chat
-- history with it; only the booking's own link row goes.
-- No trigger fires when a booking is deleted, so this function removes the pending outbox jobs itself and queues one
-- calendar call per removed booking (the webhook finds no row and deletes a leftover event).
-- A booking count that differs from the scan raises, and the whole transaction is rolled back.
CREATE OR REPLACE FUNCTION public.gnet_test_purge_delete(
  p_expected_count integer,
  p_fingerprint    text,
  p_actor          text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_scan        jsonb;
  v_count       integer;
  v_ids         uuid[];
  v_partner_ids uuid[];
  v_refs        text[];
  v_tx          text[];
  v_deleted     integer;
  v_run_id      uuid;
  v_id          uuid;
BEGIN
  IF p_expected_count IS NULL OR p_fingerprint IS NULL OR p_actor IS NULL
     OR btrim(p_actor) = '' OR char_length(p_actor) > 200 THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('gnet:test-purge', 0));

  PERFORM p.id
     FROM public.gnet_partners p
    WHERE p.is_test = true
      AND p.evidence_hold = false
    ORDER BY p.id
      FOR UPDATE;

  PERFORM g.id
     FROM public.gnet_bookings g
     JOIN public.gnet_partners p ON p.id = g.partner_id
    WHERE p.is_test = true
      AND p.evidence_hold = false
    ORDER BY g.booking_id
      FOR UPDATE OF g;

  PERFORM b.id
     FROM public.bookings b
    WHERE b.is_test = true
      AND b.id IN (SELECT g.booking_id
                     FROM public.gnet_bookings g
                     JOIN public.gnet_partners p ON p.id = g.partner_id
                    WHERE p.is_test = true
                      AND p.evidence_hold = false)
    ORDER BY b.id
      FOR UPDATE;

  v_scan := public.gnet_test_purge_scan();

  IF v_scan ->> 'status' IS DISTINCT FROM 'ok' THEN
    RETURN jsonb_build_object('status', 'blocked', 'reason', v_scan ->> 'reason', 'detail', v_scan ->> 'detail');
  END IF;

  v_count := (v_scan ->> 'count')::integer;
  IF v_count = 0 THEN
    RETURN jsonb_build_object('status', 'nothing');
  END IF;

  IF v_count IS DISTINCT FROM p_expected_count OR (v_scan ->> 'fingerprint') IS DISTINCT FROM p_fingerprint THEN
    RETURN jsonb_build_object('status', 'mismatch', 'count', v_count);
  END IF;

  v_ids := ARRAY(SELECT x.id::uuid FROM jsonb_array_elements_text(v_scan -> 'ids') AS x(id));
  v_partner_ids := ARRAY(SELECT x.id::uuid FROM jsonb_array_elements_text(v_scan -> 'partner_ids') AS x(id));
  v_refs := ARRAY(SELECT e.entry ->> 'reference' FROM jsonb_array_elements(v_scan -> 'removable') AS e(entry));
  v_tx := ARRAY(SELECT g.transaction_id FROM public.gnet_bookings g WHERE g.booking_id = ANY (v_ids));

  -- A row that is linked to another booking stays, even when it carries one of these transaction ids.
  DELETE FROM public.gnet_exchange_log x
   WHERE x.booking_id = ANY (v_ids)
      OR (x.booking_id IS NULL AND x.transaction_id = ANY (v_tx));

  DELETE FROM public.integration_outbox o
   WHERE o.aggregate_type = 'booking'
     AND o.aggregate_id = ANY (v_ids);

  DELETE FROM public.email_log l WHERE l.booking_id = ANY (v_ids);

  DELETE FROM public.gnet_partner_events pe WHERE pe.booking_id = ANY (v_ids);

  DELETE FROM public.booking_stop_marks m WHERE m.booking_id = ANY (v_ids);

  DELETE FROM public.driver_assignments d WHERE d.booking_id = ANY (v_ids);

  DELETE FROM public.gnet_close_versions cv WHERE cv.booking_id = ANY (v_ids);

  DELETE FROM public.gnet_status_pushes sp WHERE sp.booking_id = ANY (v_ids);

  DELETE FROM public.booking_passengers bp WHERE bp.booking_id = ANY (v_ids);

  DELETE FROM public.booking_location_parts lp WHERE lp.booking_id = ANY (v_ids);

  DELETE FROM public.booking_notes bn WHERE bn.booking_id = ANY (v_ids);

  DELETE FROM public.booking_stops bs WHERE bs.booking_id = ANY (v_ids);

  DELETE FROM public.booking_status_log sl WHERE sl.booking_id = ANY (v_ids);

  DELETE FROM public.booking_edit_audit_log a WHERE a.booking_id = ANY (v_ids);

  DELETE FROM public.booking_identity bi WHERE bi.booking_id = ANY (v_ids);

  DELETE FROM public.booking_manage_tokens mt WHERE mt.booking_id = ANY (v_ids);

  IF to_regclass('public.booking_change_requests') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.booking_change_requests r WHERE r.booking_id = ANY ($1)' USING v_ids;
  END IF;

  DELETE FROM public.gnet_bookings g WHERE g.booking_id = ANY (v_ids);

  DELETE FROM public.bookings b WHERE b.id = ANY (v_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted IS DISTINCT FROM v_count THEN
    RAISE EXCEPTION 'purge_count_drift';
  END IF;

  INSERT INTO public.gnet_test_purge_runs (actor, partner_ids, booking_count, booking_references, fingerprint)
  VALUES (p_actor, v_partner_ids, v_count, v_refs, v_scan ->> 'fingerprint')
  RETURNING id INTO v_run_id;

  FOREACH v_id IN ARRAY v_ids LOOP
    PERFORM public.gcal_sync_post(v_id);
  END LOOP;

  RETURN jsonb_build_object('status', 'purged', 'count', v_count, 'run_id', v_run_id);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_test_purge_delete(integer, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_test_purge_delete(integer, text, text) TO service_role;
