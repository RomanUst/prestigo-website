-- Migration 109: gnet_reservation_content_writers
-- Phase 96 (plan 96-01; RECV-04, RECV-05, RECV-06, RECV-07, NOTE-01, NOTE-02) - the writer for everything a GNet
-- partner sends with a reservation: several passengers, structured pickup / drop-off address parts, stops with address
-- parts, per-scope notes and the booked minutes. Migration 106 created the tables and left them without a writer.
--
-- Schema FILE only - applied LIVE by the orchestrator through the Supabase MCP (plan 96-06). Additive for the deployed
-- route: the old route sends no 'content' key in p_booking, so gnet_intake_new behaves exactly as in 108 until the new
-- route ships. The new columns have constant defaults (metadata-only), nothing is dropped except the scope CHECK that is
-- re-created one value wider.
--
-- What this file adds:
--   1. public.booking_notes   visible_to_driver (the office's "show to driver" switch), context (the GNet context of an
--                             unrecognised note), scope 'other', and a CHECK that keeps every affiliate note hidden
--   2. public.bookings        booked_minutes (the minutes the partner booked for an hourly job)
--   3. public.gnet_write_content(uuid, jsonb)   the one writer: replaces passengers, address parts and stops, upserts
--                             notes (the office's visible_to_driver decisions survive), writes booked_minutes
--   4. public.gnet_intake_new   the 108 body verbatim plus one call into the writer, in the same transaction
--   5. public.erasure_anonymise_person   the 096 body verbatim plus the removal of the new personal data
--
-- Safety rules kept here: every text is clamped with left() to the migration 106 CHECK limits and an airport code is kept
-- only when it is three capital letters, so partner text can never make a CHECK fail and roll a NEW back (the partner
-- would retry); a payload value is cast only inside a CASE branch that checked its jsonb type first; TEXT + CHECK, never
-- ENUM; every object name is schema qualified; every SECURITY DEFINER function is re-granted to service_role only.

-- == 1. booking_notes: visible_to_driver, context, scope 'other', affiliate always hidden ============================
ALTER TABLE public.booking_notes
  ADD COLUMN IF NOT EXISTS visible_to_driver boolean NOT NULL DEFAULT false;

-- The GNet context of a note the mapper could not place (comma-joined as sent, 'no context' for an empty one). Kept out of
-- the note body so the driver never sees it; it is the source of the admin caption "Other note ({CONTEXT})".
ALTER TABLE public.booking_notes
  ADD COLUMN IF NOT EXISTS context text CHECK (context IS NULL OR char_length(context) <= 200);

-- The inline CHECK of migration 106 got the default name booking_notes_scope_check. Plan 96-06 confirms the live
-- constraint name before applying (RESEARCH assumption A4).
ALTER TABLE public.booking_notes
  DROP CONSTRAINT IF EXISTS booking_notes_scope_check;
ALTER TABLE public.booking_notes
  ADD CONSTRAINT booking_notes_scope_check CHECK (scope IN ('trip', 'pickup', 'dropoff', 'stop', 'name_sign', 'driver', 'affiliate', 'other'));

-- A note from the partner's own staff (affiliate) never reaches the driver, whatever flag a caller sets.
ALTER TABLE public.booking_notes
  DROP CONSTRAINT IF EXISTS booking_notes_affiliate_hidden_check;
ALTER TABLE public.booking_notes
  ADD CONSTRAINT booking_notes_affiliate_hidden_check CHECK (scope <> 'affiliate' OR visible_to_driver = false);

-- == 2. bookings.booked_minutes ======================================================================================
-- D-14: the minutes the partner booked for an hourly job; NULL when none was sent. Capped at one week (RESEARCH A8).
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS booked_minutes integer CHECK (booked_minutes IS NULL OR booked_minutes BETWEEN 1 AND 10080);

-- == 3. gnet_write_content ===========================================================================================
-- p_content is a jsonb object, every key optional:
--   passengers      [{ first_name, middle_name, last_name, email, phone, phones }]            in the order sent
--   parts           [{ role pickup|dropoff, line, city, state, postcode, country, airport_iata, airline_code,
--                      flight_number, landmark }]
--   stops           [{ address, lat, lng, line, city, state, postcode, country, airport_iata, airline_code,
--                      flight_number, landmark }]                                              in the order sent
--   notes           [{ scope, stop_position, body, visible_to_driver, context }]
--   booked_minutes  json number or null
-- Passengers, parts and stops are replaced as a whole. Notes are upserted by (booking, scope, stop position): the body and
-- the context follow the partner, visible_to_driver is never touched on a conflict (the office's decision survives a
-- partner UPDATE); notes the partner no longer sends are removed. Stops get no waiting fee (D-12, D-13).
CREATE OR REPLACE FUNCTION public.gnet_write_content(p_booking_id uuid, p_content jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('gnet:content:' || p_booking_id::text, 0));

  IF p_content IS NULL OR jsonb_typeof(p_content) <> 'object' THEN
    RETURN;
  END IF;

  -- Passengers: position follows the order sent (1..50); a 51st is left out without failing the call.
  DELETE FROM public.booking_passengers WHERE booking_id = p_booking_id;

  IF jsonb_typeof(p_content->'passengers') = 'array' THEN
    INSERT INTO public.booking_passengers (booking_id, position, first_name, middle_name, last_name, email, phone, phones)
    SELECT p_booking_id,
           t.ord::smallint,
           NULLIF(left(btrim(t.e->>'first_name'), 100), ''),
           NULLIF(left(btrim(t.e->>'middle_name'), 100), ''),
           NULLIF(left(btrim(t.e->>'last_name'), 100), ''),
           NULLIF(left(btrim(t.e->>'email'), 200), ''),
           NULLIF(left(btrim(t.e->>'phone'), 50), ''),
           CASE WHEN jsonb_typeof(t.e->'phones') = 'array' THEN t.e->'phones' ELSE '[]'::jsonb END
      FROM jsonb_array_elements(p_content->'passengers') WITH ORDINALITY AS t(e, ord)
     WHERE t.ord <= 50
       AND jsonb_typeof(t.e) = 'object';
  END IF;

  -- Pickup and drop-off address parts: one row per role, the first non-empty element of a role wins.
  DELETE FROM public.booking_location_parts WHERE booking_id = p_booking_id;

  IF jsonb_typeof(p_content->'parts') = 'array' THEN
    INSERT INTO public.booking_location_parts (booking_id, role, line, city, state, postcode, country, airport_iata, airline_code, flight_number, landmark)
    SELECT DISTINCT ON (s.role)
           p_booking_id, s.role, s.line, s.city, s.state, s.postcode, s.country, s.airport_iata, s.airline_code, s.flight_number, s.landmark
      FROM (
        SELECT t.ord,
               lower(btrim(t.e->>'role')) AS role,
               NULLIF(left(btrim(t.e->>'line'), 500), '') AS line,
               NULLIF(left(btrim(t.e->>'city'), 200), '') AS city,
               NULLIF(left(btrim(t.e->>'state'), 200), '') AS state,
               NULLIF(left(btrim(t.e->>'postcode'), 40), '') AS postcode,
               NULLIF(left(btrim(t.e->>'country'), 100), '') AS country,
               CASE WHEN upper(btrim(t.e->>'airport_iata')) ~ '^[A-Z]{3}$' THEN upper(btrim(t.e->>'airport_iata')) END AS airport_iata,
               NULLIF(left(btrim(t.e->>'airline_code'), 10), '') AS airline_code,
               NULLIF(left(btrim(t.e->>'flight_number'), 20), '') AS flight_number,
               NULLIF(left(btrim(t.e->>'landmark'), 500), '') AS landmark
          FROM jsonb_array_elements(p_content->'parts') WITH ORDINALITY AS t(e, ord)
         WHERE jsonb_typeof(t.e) = 'object'
      ) s
     WHERE s.role IN ('pickup', 'dropoff')
       AND (s.line IS NOT NULL OR s.city IS NOT NULL OR s.state IS NOT NULL OR s.postcode IS NOT NULL OR s.country IS NOT NULL
            OR s.airport_iata IS NOT NULL OR s.airline_code IS NOT NULL OR s.flight_number IS NOT NULL OR s.landmark IS NOT NULL)
     ORDER BY s.role, s.ord;
  END IF;

  -- Stops: position follows the order sent (1..20); no waiting fee at intake. A stop note lives only in booking_notes.
  DELETE FROM public.booking_stops WHERE booking_id = p_booking_id;

  IF jsonb_typeof(p_content->'stops') = 'array' THEN
    INSERT INTO public.booking_stops (
      booking_id, position, address, lat, lng,
      wait_minutes, free_minutes, blocks, fee_per_block_eur, fee_eur,
      line, city, state, postcode, country, airport_iata, airline_code, flight_number, landmark
    )
    SELECT p_booking_id,
           t.ord::smallint,
           NULLIF(left(btrim(t.e->>'address'), 500), ''),
           CASE WHEN jsonb_typeof(t.e->'lat') = 'number' THEN
             CASE WHEN (t.e->'lat')::numeric BETWEEN -90 AND 90 THEN (t.e->'lat')::numeric::double precision END
           END,
           CASE WHEN jsonb_typeof(t.e->'lng') = 'number' THEN
             CASE WHEN (t.e->'lng')::numeric BETWEEN -180 AND 180 THEN (t.e->'lng')::numeric::double precision END
           END,
           0, 0, 0, NULL, 0,
           NULLIF(left(btrim(t.e->>'line'), 500), ''),
           NULLIF(left(btrim(t.e->>'city'), 200), ''),
           NULLIF(left(btrim(t.e->>'state'), 200), ''),
           NULLIF(left(btrim(t.e->>'postcode'), 40), ''),
           NULLIF(left(btrim(t.e->>'country'), 100), ''),
           CASE WHEN upper(btrim(t.e->>'airport_iata')) ~ '^[A-Z]{3}$' THEN upper(btrim(t.e->>'airport_iata')) END,
           NULLIF(left(btrim(t.e->>'airline_code'), 10), ''),
           NULLIF(left(btrim(t.e->>'flight_number'), 20), ''),
           NULLIF(left(btrim(t.e->>'landmark'), 500), '')
      FROM jsonb_array_elements(p_content->'stops') WITH ORDINALITY AS t(e, ord)
     WHERE t.ord <= 20
       AND jsonb_typeof(t.e) = 'object';
  END IF;

  -- Notes: the valid notes of the payload (one per scope and stop position, the first one wins) are upserted, every
  -- other note of the booking is removed. The conflict clause never assigns visible_to_driver.
  IF jsonb_typeof(p_content->'notes') = 'array' THEN
    WITH valid AS (
      SELECT DISTINCT ON (r.scope, COALESCE(r.sp, 0))
             r.scope,
             r.sp,
             r.body,
             CASE WHEN r.scope = 'affiliate' THEN false ELSE r.vis_in END AS vis,
             CASE WHEN r.scope = 'other' THEN r.ctx_in END AS ctx
        FROM (
          SELECT t.ord,
                 lower(btrim(t.e->>'scope')) AS scope,
                 CASE WHEN lower(btrim(t.e->>'scope')) = 'stop' THEN
                   CASE WHEN jsonb_typeof(t.e->'stop_position') = 'number' THEN
                     CASE WHEN trunc((t.e->'stop_position')::numeric) BETWEEN 1 AND 20 THEN trunc((t.e->'stop_position')::numeric)::integer END
                   END
                 END AS sp,
                 NULLIF(left(btrim(t.e->>'body'), 2000), '') AS body,
                 COALESCE(jsonb_typeof(t.e->'visible_to_driver') = 'boolean' AND (t.e->>'visible_to_driver') = 'true', false) AS vis_in,
                 NULLIF(left(btrim(t.e->>'context'), 200), '') AS ctx_in
            FROM jsonb_array_elements(p_content->'notes') WITH ORDINALITY AS t(e, ord)
           WHERE jsonb_typeof(t.e) = 'object'
        ) r
       WHERE r.scope IN ('trip', 'pickup', 'dropoff', 'stop', 'name_sign', 'driver', 'affiliate', 'other')
         AND r.body IS NOT NULL
         AND ((r.scope = 'stop') = (r.sp IS NOT NULL))
       ORDER BY r.scope, COALESCE(r.sp, 0), r.ord
    ),
    gone AS (
      DELETE FROM public.booking_notes bn
       WHERE bn.booking_id = p_booking_id
         AND NOT EXISTS (
           SELECT 1 FROM valid v
            WHERE v.scope = bn.scope
              AND COALESCE(v.sp, 0) = COALESCE(bn.stop_position, 0)
         )
      RETURNING bn.id
    )
    INSERT INTO public.booking_notes (booking_id, scope, stop_position, body, visible_to_driver, context)
    SELECT p_booking_id, v.scope, v.sp::smallint, v.body, v.vis, v.ctx
      FROM valid v
    ON CONFLICT (booking_id, scope, COALESCE(stop_position, 0)) DO UPDATE SET body = EXCLUDED.body, context = EXCLUDED.context;
  ELSE
    DELETE FROM public.booking_notes bn WHERE bn.booking_id = p_booking_id;
  END IF;

  -- Booked minutes: a json number from 1 to 10080 (fractions cut off), anything else clears the column.
  IF p_content ? 'booked_minutes' THEN
    UPDATE public.bookings b
       SET booked_minutes = CASE WHEN jsonb_typeof(p_content->'booked_minutes') = 'number' THEN
                              CASE WHEN trunc((p_content->'booked_minutes')::numeric) BETWEEN 1 AND 10080
                                   THEN trunc((p_content->'booked_minutes')::numeric)::integer END
                            END
     WHERE b.id = p_booking_id;
  END IF;
END;
$$;

-- A re-created SECURITY DEFINER function regains PUBLIC EXECUTE: always revoke, then grant to the service role only.
REVOKE EXECUTE ON FUNCTION public.gnet_write_content(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_write_content(uuid, jsonb) TO service_role;

-- == 4. gnet_intake_new: the 108 body plus the content call ==========================================================
-- Identical 13-argument signature. The one added block runs after the gnet_bookings insert and before the outbox job, so a
-- NEW is still exactly-once and still one database call: the content rows commit or roll back with the booking row.
CREATE OR REPLACE FUNCTION public.gnet_intake_new(
  p_transaction_id   text,
  p_gnet_res_no      text,
  p_booking_reference text,
  p_booking          jsonb,
  p_raw_payload      jsonb,
  p_account_number   text,
  p_account_name     text,
  p_requester_id     text,
  p_requested_type   text,
  p_mapped_class     text,
  p_mapping_exact    boolean,
  p_pickup_tz        text,
  p_pickup_tz_source text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_booking_id uuid;
  v_ref        text;
  v_partner    uuid;
  v_created    boolean := false;
  v_acct       text;
  v_constraint text;
  v_status     text;
BEGIN
  IF p_transaction_id IS NULL OR char_length(p_transaction_id) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'gnet_intake_new: transaction id missing or too long';
  END IF;

  -- Serialise every NEW and CANCEL for this transaction id until the transaction ends.
  PERFORM pg_advisory_xact_lock(hashtextextended('gnet:farmin:' || p_transaction_id, 0));

  -- Replay: the first call already created the booking, hand its reservation back.
  SELECT g.booking_id, b.booking_reference, b.status
    INTO v_booking_id, v_ref, v_status
    FROM public.gnet_bookings g
    JOIN public.bookings b ON b.id = g.booking_id
   WHERE g.transaction_id = p_transaction_id;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'duplicate',
      'booking_id', v_booking_id,
      'booking_reference', v_ref,
      'booking_status', v_status
    );
  END IF;

  -- Partner: the service record for a blank account, else the account's record (created once, to be reviewed).
  v_acct := NULLIF(btrim(p_account_number), '');

  IF v_acct IS NULL THEN
    SELECT p.id INTO v_partner
      FROM public.gnet_partners p
     WHERE p.account_number IS NULL;

    IF v_partner IS NULL THEN
      RAISE EXCEPTION 'gnet_intake_new: service partner record is missing';
    END IF;
  ELSE
    INSERT INTO public.gnet_partners (account_number, name, review_state, source)
    VALUES (v_acct, left(COALESCE(NULLIF(btrim(p_account_name), ''), v_acct), 200), 'to_review', 'auto')
    ON CONFLICT (account_number) WHERE account_number IS NOT NULL DO NOTHING
    RETURNING id INTO v_partner;

    IF v_partner IS NULL THEN
      SELECT p.id INTO v_partner
        FROM public.gnet_partners p
       WHERE p.account_number = v_acct;
    ELSE
      v_created := true;
    END IF;
  END IF;

  INSERT INTO public.bookings (
    booking_reference, booking_type, status, leg, trip_type, hours, booking_source,
    passengers, luggage, flight_number, special_requests, pickup_date, pickup_time,
    vehicle_class, distance_km, amount_eur, amount_czk, origin_address, destination_address,
    client_first_name, client_last_name, client_email, client_phone
  )
  VALUES (
    p_booking_reference, 'confirmed', 'pending', 'outbound', p_booking->>'trip_type',
    NULLIF(p_booking->>'hours', '')::integer, 'gnet',
    (p_booking->>'passengers')::integer, (p_booking->>'luggage')::integer,
    p_booking->>'flight_number', p_booking->>'special_requests',
    p_booking->>'pickup_date', p_booking->>'pickup_time',
    p_mapped_class, NULL, NULL, 0, p_booking->>'origin_address', p_booking->>'destination_address',
    p_booking->>'client_first_name', p_booking->>'client_last_name',
    p_booking->>'client_email', p_booking->>'client_phone'
  )
  RETURNING id INTO v_booking_id;

  INSERT INTO public.gnet_bookings (
    booking_id, gnet_res_no, transaction_id, raw_payload, partner_id, account_number,
    requester_id, requested_vehicle_type, mapped_vehicle_class, mapping_exact,
    pickup_tz, pickup_tz_source, price_calc_state
  )
  VALUES (
    v_booking_id, p_gnet_res_no, p_transaction_id, COALESCE(p_raw_payload, '{}'::jsonb), v_partner, v_acct,
    p_requester_id, p_requested_type, p_mapped_class, p_mapping_exact,
    p_pickup_tz, p_pickup_tz_source, 'pending'
  );

  -- Phase 96: reservation content (passengers, address parts, stops, notes, booked minutes) in the same transaction.
  IF p_booking ? 'content' THEN
    PERFORM public.gnet_write_content(v_booking_id, p_booking->'content');
  END IF;

  PERFORM public.outbox_enqueue(
    'gnet.price', 'booking', v_booking_id, 'gnet.price:' || v_booking_id::text, now()
  );

  RETURN jsonb_build_object(
    'status', 'created',
    'booking_id', v_booking_id,
    'booking_reference', p_booking_reference,
    'partner_id', v_partner,
    'partner_created', v_created
  );
EXCEPTION
  WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS
      v_constraint = CONSTRAINT_NAME;

    IF v_constraint IN ('gnet_bookings_partner_res_no_key', 'gnet_bookings_gnet_res_no_key') THEN
      RETURN jsonb_build_object('status', 'res_no_conflict');
    END IF;

    RAISE;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_intake_new(text,text,text,jsonb,jsonb,text,text,text,text,text,boolean,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_intake_new(text,text,text,jsonb,jsonb,text,text,text,text,text,boolean,text,text) TO service_role;

-- == 5. erasure_anonymise_person =====================================================================================
-- The 096 definition copied character for character (never from 091: its guard-bypass layout is pinned by tests), with
-- four statements added directly after the booking_stops address statement. The returned jsonb and its counters are
-- unchanged (no new keys).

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
