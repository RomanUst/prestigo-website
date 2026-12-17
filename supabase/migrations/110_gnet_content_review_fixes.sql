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
