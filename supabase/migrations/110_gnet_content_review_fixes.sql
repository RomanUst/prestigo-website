-- Migration 110: gnet_content_review_fixes
-- Phase 96 gap closure (plan 96-19; review findings CR-01, WR-06, WR-07, WR-10; requirements NOTE-01, NOTE-02, RECV-04,
-- RECV-05, RECV-06, RECV-07). Migration 109 is live and is NOT edited: everything here is a re-creation or an addition.
--
-- Schema FILE only - applied LIVE by the orchestrator through the Supabase MCP (plan 96-24). Additive for the deployed
-- production code: the deployed route sends no 'content' key and never calls the writer, and gnet_intake_new (not
-- re-created here) calls gnet_write_content with two arguments, which resolve to the new third argument's default.
--
-- What this file does:
--   1. public.gnet_write_content(uuid, jsonb, boolean DEFAULT false)   CR-01: the office's "show to driver" decision
--                             follows the note TEXT, not the slot (D-08, D-10). The two-argument function is dropped.
--   2. public.gnet_apply_update   WR-06: a partner UPDATE (flat columns, content, stale-price reset, snapshot) in ONE
--                             database transaction instead of four HTTP round trips
--   3. public.admin_set_note_visibility   WR-10: one note's switch and its audit row in one transaction, refused when
--                             the text changed after the office read it
--   4. public.erasure_booking_ids   WR-07: erasure also finds bookings where the person is passenger 2..n
--
-- Safety rules kept here: TEXT + CHECK, never ENUM; every object name is schema qualified; every function is SECURITY
-- DEFINER with an empty search_path; DROP + CREATE (and CREATE OR REPLACE) of such a function can re-grant PUBLIC
-- EXECUTE, so every function is REVOKEd from PUBLIC, anon, authenticated again and GRANTed to service_role only
-- (erasure_booking_ids: granted to nobody, an internal helper of the definer erasure functions).

-- == 1. gnet_write_content: the visibility decision follows the text (CR-01) ==========================================
-- Rules, applied to each valid incoming note and judged against the notes the booking holds BEFORE the call (one
-- snapshot, because the statement below is a single SQL statement with data-modifying CTEs):
--   R1 scope affiliate   hidden (D-09; the CHECK booking_notes_affiliate_hidden_check says the same)
--   R2 scope name_sign   the incoming flag (the mapper sends true): D-02 shows the name sign to the driver and it has no
--                        office switch, so a partner UPDATE never hides it
--   R3 the same slot (scope + stop position) already holds the identical body: keep that row's flag (D-08, the 109
--                        behaviour for unchanged text, so a partner re-sending the same text never resets the office)
--   R4 otherwise another note row of the booking holds the identical body: keep that text's decision, hidden when any such
--                        row is hidden (D-08: the decision follows the text across slots, for example a stop shift)
--   R5 otherwise, on a partner UPDATE (p_partner_update true): hidden. Covers changed text, a new note, a note sent
--                        again after it was dropped and a stop note moved by a stop removal. D-09 fixes the defaults
--                        "when a reservation arrives" and D-10 says nothing unrecognised reaches the driver by default;
--                        neither covers text that appears or changes on an UPDATE, so the safest reading is taken.
--                        OPEN QUESTION Q1 for the owner: should new trip/pickup/drop-off/stop/driver text reach the driver
--                        at once (the D-09 default) or only after the office switches it on (planned here)? Changing the
--                        answer later is this one CASE branch plus its smoke token.
--   R6 otherwise (a first write: NEW through gnet_intake_new, the D-11 backfill and its refresh, which call with two
--                        arguments): the incoming flag, i.e. the D-09/D-10 defaults the mapper produces.
-- Everything except the notes statement is the 109 body unchanged.
DROP FUNCTION IF EXISTS public.gnet_write_content(uuid, jsonb);

CREATE OR REPLACE FUNCTION public.gnet_write_content(p_booking_id uuid, p_content jsonb, p_partner_update boolean DEFAULT false)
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
  -- other note of the booking is removed. The flag is decided per note by rules R1 to R6 above: cur is the booking's
  -- notes before this statement, decided adds the flag, gone removes what the partner no longer sends.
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
    cur AS (
      SELECT bn0.scope, COALESCE(bn0.stop_position, 0)::integer AS pos, bn0.body, bn0.visible_to_driver
        FROM public.booking_notes bn0
       WHERE bn0.booking_id = p_booking_id
    ),
    decided AS (
      SELECT v.scope, v.sp, v.body, v.ctx,
             CASE
               -- R1: the partner's own staff note never reaches the driver
               WHEN v.scope = 'affiliate' THEN false
               -- R2: the name sign has no office switch (D-02), it always follows the partner
               WHEN v.scope = 'name_sign' THEN v.vis
               -- R3: the same slot already holds this exact text: the office's decision stands
               WHEN EXISTS (
                 SELECT 1 FROM cur c
                  WHERE c.scope = v.scope AND c.pos = COALESCE(v.sp, 0) AND c.body = v.body
               ) THEN (
                 SELECT c.visible_to_driver FROM cur c
                  WHERE c.scope = v.scope AND c.pos = COALESCE(v.sp, 0) AND c.body = v.body
               )
               -- R4: the booking holds this text in another slot: that decision follows the text, hidden if any copy is
               WHEN EXISTS (SELECT 1 FROM cur c WHERE c.body = v.body) THEN (
                 SELECT bool_and(c.visible_to_driver) FROM cur c WHERE c.body = v.body
               )
               -- R5: text the booking did not hold before a partner UPDATE waits for the office (open question Q1)
               WHEN p_partner_update THEN false
               -- R6: a first write keeps the D-09/D-10 defaults the mapper sends
               ELSE v.vis
             END AS vis
        FROM valid v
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
    SELECT p_booking_id, d.scope, d.sp::smallint, d.body, d.vis, d.ctx
      FROM decided d
    ON CONFLICT (booking_id, scope, COALESCE(stop_position, 0)) DO UPDATE SET body = EXCLUDED.body, context = EXCLUDED.context, visible_to_driver = EXCLUDED.visible_to_driver;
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

-- The DROP + CREATE regained PUBLIC EXECUTE: revoke it, then grant to the service role only.
REVOKE EXECUTE ON FUNCTION public.gnet_write_content(uuid, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_write_content(uuid, jsonb, boolean) TO service_role;

-- == 2. gnet_apply_update: one transactional partner UPDATE (WR-06) ===================================================
-- Until now the route made four separate calls (flat columns, content, stale-price reset, snapshot), so a failure in the
-- middle left the booking half updated. This function runs all four in one transaction: any failure raises and rolls the
-- whole call back (no exception handler on purpose), the route answers 503 and GNet retries the whole UPDATE. The
-- pg_net request that the bookings_gcal_sync trigger queues is sent only when the transaction commits, so the office
-- calendar reads the new passengers and notes.
--
-- p_booking keys are named as the bookings columns: pickup_date, pickup_time, vehicle_class, trip_type, hours (json
-- number or null), luggage (number), flight_number (string or null), origin_address, destination_address, passengers
-- (number), client_first_name, client_last_name, client_email, client_phone. special_requests is always set to NULL.
-- p_content is the 96-01 content object. p_snapshot keys: raw_payload (object), requested_vehicle_type,
-- mapped_vehicle_class, mapping_exact (boolean), pickup_tz, pickup_tz_source.
-- Answers {status: closed} when no open booking matched (missing, cancelled, completed, no_show), else
-- {status: updated, booking_reference, booking_status}.
CREATE OR REPLACE FUNCTION public.gnet_apply_update(
  p_booking_id  uuid,
  p_booking     jsonb,
  p_content     jsonb,
  p_snapshot    jsonb,
  p_needs_price boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ref    text;
  v_status text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('gnet:content:' || p_booking_id::text, 0));

  UPDATE public.bookings b
     SET pickup_date         = p_booking->>'pickup_date',
         pickup_time         = p_booking->>'pickup_time',
         vehicle_class       = p_booking->>'vehicle_class',
         trip_type           = p_booking->>'trip_type',
         hours               = CASE WHEN jsonb_typeof(p_booking->'hours') = 'number' THEN trunc((p_booking->'hours')::numeric)::integer END,
         luggage             = CASE WHEN jsonb_typeof(p_booking->'luggage') = 'number' THEN trunc((p_booking->'luggage')::numeric)::integer END,
         flight_number       = p_booking->>'flight_number',
         special_requests    = NULL,
         origin_address      = p_booking->>'origin_address',
         destination_address = p_booking->>'destination_address',
         passengers          = CASE WHEN jsonb_typeof(p_booking->'passengers') = 'number' THEN trunc((p_booking->'passengers')::numeric)::integer END,
         client_first_name   = p_booking->>'client_first_name',
         client_last_name    = p_booking->>'client_last_name',
         client_email        = p_booking->>'client_email',
         client_phone        = p_booking->>'client_phone'
   WHERE b.id = p_booking_id
     AND b.status NOT IN ('cancelled', 'completed', 'no_show')
  RETURNING b.booking_reference, b.status INTO v_ref, v_status;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'closed');
  END IF;

  PERFORM public.gnet_write_content(p_booking_id, p_content, true);

  -- The stored figure belongs to the trip as it was before this update: while the booking waits for the office it is
  -- cleared. A booking the office already confirmed keeps its amount.
  IF COALESCE(p_needs_price, false) AND v_status = 'pending' THEN
    UPDATE public.bookings
       SET amount_eur = NULL, amount_czk = 0, distance_km = NULL
     WHERE id = p_booking_id
       AND status = 'pending';
  END IF;

  UPDATE public.gnet_bookings g
     SET raw_payload            = CASE WHEN jsonb_typeof(p_snapshot->'raw_payload') = 'object' THEN p_snapshot->'raw_payload' ELSE g.raw_payload END,
         requested_vehicle_type = p_snapshot->>'requested_vehicle_type',
         mapped_vehicle_class   = p_snapshot->>'mapped_vehicle_class',
         mapping_exact          = CASE WHEN jsonb_typeof(p_snapshot->'mapping_exact') = 'boolean' THEN (p_snapshot->>'mapping_exact')::boolean ELSE g.mapping_exact END,
         pickup_tz              = p_snapshot->>'pickup_tz',
         pickup_tz_source       = p_snapshot->>'pickup_tz_source',
         price_calc_state       = CASE WHEN COALESCE(p_needs_price, false) THEN 'pending' ELSE g.price_calc_state END
   WHERE g.booking_id = p_booking_id;

  RETURN jsonb_build_object(
    'status', 'updated',
    'booking_reference', v_ref,
    'booking_status', v_status
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_apply_update(uuid, jsonb, jsonb, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_apply_update(uuid, jsonb, jsonb, jsonb, boolean) TO service_role;

-- == 3. admin_set_note_visibility: the switch and its audit row in one transaction (WR-10) ============================
-- The route used to update the note and then insert the audit row in two calls and only logged a failed audit insert.
-- Here both happen in one function with no exception handler, so an audit failure raises and the flag change rolls back.
-- The note is read FOR UPDATE under the same advisory lock the writer takes, so a concurrent partner UPDATE is
-- serialised with it; p_expected_body is the text the office saw: when the stored text differs (the partner changed it
-- meanwhile) nothing is written and the answer is 'changed' (CR-01 stale-text guard).
-- The affiliate note and the name sign cannot be switched here (answer not_found).
-- Answers: {status: not_found} | {status: changed} | {status: unchanged, visible_to_driver} |
--          {status: updated, old_value: on|off, new_value: on|off}.
-- The audit field is note_visibility:{scope} or note_visibility:stop:{n}, values 'on' / 'off' (read by the change history).
CREATE OR REPLACE FUNCTION public.admin_set_note_visibility(
  p_booking_id    uuid,
  p_scope         text,
  p_stop_position integer,
  p_expected_body text,
  p_visible       boolean,
  p_operator_id   uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id    uuid;
  v_body  text;
  v_old   boolean;
  v_field text;
BEGIN
  IF p_booking_id IS NULL
     OR p_visible IS NULL
     OR p_scope IS NULL
     OR p_scope NOT IN ('trip', 'pickup', 'dropoff', 'stop', 'driver', 'other')
     OR ((p_scope = 'stop') <> (p_stop_position IS NOT NULL)) THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('gnet:content:' || p_booking_id::text, 0));

  SELECT bn.id, bn.body, bn.visible_to_driver
    INTO v_id, v_body, v_old
    FROM public.booking_notes bn
   WHERE bn.booking_id = p_booking_id
     AND bn.scope = p_scope
     AND COALESCE(bn.stop_position, 0) = COALESCE(p_stop_position, 0)
     FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  IF v_body IS DISTINCT FROM p_expected_body THEN
    RETURN jsonb_build_object('status', 'changed');
  END IF;

  IF v_old = p_visible THEN
    RETURN jsonb_build_object('status', 'unchanged', 'visible_to_driver', v_old);
  END IF;

  UPDATE public.booking_notes
     SET visible_to_driver = p_visible
   WHERE id = v_id;

  v_field := CASE WHEN p_scope = 'stop' THEN 'note_visibility:stop:' || p_stop_position::text ELSE 'note_visibility:' || p_scope END;

  INSERT INTO public.booking_edit_audit_log (booking_id, field, old_value, new_value, operator_id)
  VALUES (
    p_booking_id,
    v_field,
    CASE WHEN v_old THEN 'on' ELSE 'off' END,
    CASE WHEN p_visible THEN 'on' ELSE 'off' END,
    p_operator_id
  );

  RETURN jsonb_build_object(
    'status', 'updated',
    'old_value', CASE WHEN v_old THEN 'on' ELSE 'off' END,
    'new_value', CASE WHEN p_visible THEN 'on' ELSE 'off' END
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_set_note_visibility(uuid, text, integer, text, boolean, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_note_visibility(uuid, text, integer, text, boolean, uuid) TO service_role;

-- == 4. erasure_booking_ids: passengers 2..n (WR-07) ==================================================================
-- The 075 body with its three conditions kept whole, plus two branches inside the same parenthesis: a booking_passengers
-- row whose normalised email is one of the person's emails, or whose phone (or any element of phones[]) is one of the
-- identity's phones that phone_flags does not mark shared (the same rule erasure_confirm uses). A NULL identity matches
-- no phone. The signature is unchanged, so erasure_scope (the preview count), erasure_confirm (the frozen scope) and
-- erasure_anonymise_person (v_ids) all pick the passenger matches up without being re-created; erasure_anonymise_person
-- already deletes every passenger, address part and note row of those bookings (109).
-- OPEN QUESTION Q3 (information): a match on a non-lead passenger erases the personal data of the WHOLE booking (the lead
-- passenger's name, contacts, addresses, notes and raw payload go too), because the person's data can also sit in the
-- free-text notes, the name sign and the raw payload, which cannot be scrubbed per passenger reliably. The booking keeps
-- its accounting data as today.
CREATE OR REPLACE FUNCTION public.erasure_booking_ids(p_identity uuid, p_user uuid, p_emails text[])
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(array_agg(DISTINCT b.id), '{}'::uuid[])
    FROM public.bookings b
   WHERE b.anonymised_at IS NULL
     AND (
       b.id IN (SELECT bi.booking_id FROM public.booking_identity bi WHERE bi.identity_id = p_identity)
       OR public.identity_normalize_email(b.client_email) = ANY (p_emails)
       OR (p_user IS NOT NULL AND b.user_id = p_user)
       OR b.id IN (
         SELECT bp.booking_id FROM public.booking_passengers bp
          WHERE public.identity_normalize_email(bp.email) = ANY (p_emails)
       )
       OR b.id IN (
         SELECT bp.booking_id
           FROM public.booking_passengers bp
           JOIN public.identity_phones ip ON ip.identity_id = p_identity
           LEFT JOIN public.phone_flags f ON f.phone = ip.phone
          WHERE (f.phone IS NULL OR f.shared = false)
            AND (
              public.identity_normalize_phone(bp.phone) = ip.phone
              OR ip.phone IN (
                SELECT public.identity_normalize_phone(pe)
                  FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(bp.phones) = 'array' THEN bp.phones ELSE '[]'::jsonb END) AS pe
              )
            )
       )
     );
$$;

-- Internal helper of the definer erasure functions: executable by nobody (the 075 posture).
REVOKE EXECUTE ON FUNCTION public.erasure_booking_ids(uuid, uuid, text[]) FROM PUBLIC, anon, authenticated;
