-- Migration 117: gnet_partner_update
-- Phase 99 (plan 99-04; CHG-01) - the database side of a partner UPDATE as one decision.
-- Decisions: D-06 (a confirmed partner trip is closed to the partner from 1 hour before pickup, and from the moment the
-- driver has left), D-07 (a refused request is stored as "was -> asked for" and nothing is applied), D-08 (a changed time
-- or route keeps the assignment), D-09 (a class the assigned vehicle no longer satisfies removes driver and vehicle),
-- D-10 (new note text stays hidden, the name sign follows the partner, an agreed price survives), D-12 (the driver hears
-- only about what he can see), D-15 (one history row per changed field), D-16 (an applied change is marked for the office),
-- D-18 (an agreed or delivered price is never re-priced; the office gets a reference figure).
--
-- Schema FILE only - applied LIVE by the orchestrator through the Supabase MCP after 116 (plan 99-11), with the
-- rolled-back smoke 99-04-smoke-117.sql run right after. 110 and 116 are not edited.
--
-- gnet_apply_update keeps its signature and old answer keys (status, booking_reference, booking_status). During the short
-- window between this apply and the code deploy the old route reads a refused or unchanged answer as an unknown answer and
-- answers 503, so GNet retries.
--
-- What this file adds:
--   1. public.gnet_change_snapshot(uuid)     internal helper: the stored trip as one object of field texts
--   2. public.gnet_change_diff(jsonb, jsonb) internal helper: what differs, in a fixed order, with the driver-visible flag
--   3. public.gnet_update_write(...)         internal helper: the three writes of the 110 UPDATE, with no decision
--   4. public.gnet_apply_update(...)         re-created: locks, writes, diffs, records and answers in one transaction
--
-- Rules kept here: every object name is schema qualified; SECURITY DEFINER functions set an empty search_path and are
-- never executable by PUBLIC, anon or authenticated (REVOKE after every CREATE OR REPLACE: a re-created definer function
-- gets PUBLIC EXECUTE again).

-- == 1. gnet_change_snapshot: the stored trip as field texts ==========================================================
-- The keys are CHANGE_FIELDS of lib/gnet-partner-change.ts plus one 'note:<scope>' or 'note:stop:<n>' key per other note.
-- Every empty value is NULL. Taken before and after the real writer, so the history and the driver notice describe what
-- was stored (clamps, 50 passengers, 20 stops, note rules), not what was sent. It reads every column the writer stores,
-- so no stored change can pass without a history row: stops carry all their address parts next to the address, and
-- passenger contacts carry the further phone numbers.
CREATE OR REPLACE FUNCTION public.gnet_change_snapshot(p_booking_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_fields jsonb;
  v_notes  jsonb;
BEGIN
  SELECT jsonb_build_object(
           'pickup_date', NULLIF(b.pickup_date::text, ''),
           'pickup_time', NULLIF(b.pickup_time::text, ''),
           'trip_type', NULLIF(b.trip_type::text, ''),
           'hours', NULLIF(b.hours::text, ''),
           'booked_minutes', NULLIF(b.booked_minutes::text, ''),
           'vehicle_class', NULLIF(b.vehicle_class::text, ''),
           'requested_vehicle_type', NULLIF(g.requested_vehicle_type, ''),
           'passengers', NULLIF(b.passengers::text, ''),
           'luggage', NULLIF(b.luggage::text, ''),
           'flight_number', NULLIF(b.flight_number::text, ''),
           'origin_address', NULLIF(b.origin_address::text, ''),
           'destination_address', NULLIF(b.destination_address::text, ''),
           'pickup_parts', (
             SELECT NULLIF(concat_ws(', ', lp.line, lp.city, lp.state, lp.postcode, lp.country, lp.airport_iata,
                                     NULLIF(concat(lp.airline_code, lp.flight_number), ''), lp.landmark), '')
               FROM public.booking_location_parts lp
              WHERE lp.booking_id = b.id AND lp.role = 'pickup'
           ),
           'dropoff_parts', (
             SELECT NULLIF(concat_ws(', ', lp.line, lp.city, lp.state, lp.postcode, lp.country, lp.airport_iata,
                                     NULLIF(concat(lp.airline_code, lp.flight_number), ''), lp.landmark), '')
               FROM public.booking_location_parts lp
              WHERE lp.booking_id = b.id AND lp.role = 'dropoff'
           ),
           'stops', (
             SELECT string_agg(
                      s.position || '. ' || concat_ws(', ', s.address, NULLIF(s.line, s.address), s.city, s.state,
                        s.postcode, s.country, s.airport_iata, NULLIF(concat(s.airline_code, s.flight_number), ''),
                        NULLIF(s.landmark, s.address)),
                      '; ' ORDER BY s.position)
               FROM public.booking_stops s
              WHERE s.booking_id = b.id
           ),
           -- Coordinates as sent: pickup, drop-off, then the stops in array order.
           'route_points', NULLIF(concat_ws(' > ',
             NULLIF(concat_ws(',', g.raw_payload #>> '{locations,pickup,lat}', g.raw_payload #>> '{locations,pickup,lon}'), ''),
             NULLIF(concat_ws(',', g.raw_payload #>> '{locations,dropOff,lat}', g.raw_payload #>> '{locations,dropOff,lon}'), ''),
             (SELECT string_agg(NULLIF(concat_ws(',', t.e ->> 'lat', t.e ->> 'lon'), ''), ' > ' ORDER BY t.ord)
                FROM jsonb_array_elements(
                       CASE WHEN jsonb_typeof(g.raw_payload #> '{locations,stops}') = 'array'
                            THEN g.raw_payload #> '{locations,stops}' ELSE '[]'::jsonb END
                     ) WITH ORDINALITY AS t(e, ord))
           ), ''),
           'passenger_names', (
             SELECT string_agg(bp.position || '. ' || concat_ws(' ', bp.first_name, bp.middle_name, bp.last_name),
                               '; ' ORDER BY bp.position)
               FROM public.booking_passengers bp
              WHERE bp.booking_id = b.id
           ),
           'passenger_contacts', (
             SELECT string_agg(
                      bp.position || '. ' || concat_ws(' ', bp.email, bp.phone,
                        (SELECT string_agg(x.num, ' ' ORDER BY x.ord)
                           FROM jsonb_array_elements_text(bp.phones) WITH ORDINALITY AS x(num, ord)
                          WHERE x.num IS DISTINCT FROM bp.phone)),
                      '; ' ORDER BY bp.position)
               FROM public.booking_passengers bp
              WHERE bp.booking_id = b.id
                AND (bp.email IS NOT NULL OR bp.phone IS NOT NULL)
           ),
           'name_sign', (
             SELECT NULLIF(n.body, '')
               FROM public.booking_notes n
              WHERE n.booking_id = b.id AND n.scope = 'name_sign'
           )
         )
    INTO v_fields
    FROM public.bookings b
    LEFT JOIN public.gnet_bookings g ON g.booking_id = b.id
   WHERE b.id = p_booking_id;

  SELECT jsonb_object_agg(
           CASE WHEN n.scope = 'stop' THEN 'note:stop:' || n.stop_position::text ELSE 'note:' || n.scope END,
           NULLIF(n.body, ''))
    INTO v_notes
    FROM public.booking_notes n
   WHERE n.booking_id = p_booking_id
     AND n.scope <> 'name_sign';

  RETURN COALESCE(v_fields, '{}'::jsonb) || COALESCE(v_notes, '{}'::jsonb);
END;
$$;

-- Internal helper: called only by the definer RPC, which runs as its owner, so service_role loses EXECUTE too.
REVOKE EXECUTE ON FUNCTION public.gnet_change_snapshot(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- == 2. gnet_change_diff: what differs ================================================================================
-- [{field, old, new, driver_visible}] over the keys of both snapshots, in the CHANGE_FIELDS order, then the note slots in
-- text order. Values are compared whole and reported clamped to 1000 characters. driver_visible mirrors
-- DRIVER_VISIBLE_CHANGE_FIELDS of lib/gnet-partner-change.ts (D-12); tests/migration-117.test.ts keeps them equal.
CREATE OR REPLACE FUNCTION public.gnet_change_diff(p_before jsonb, p_after jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
           jsonb_agg(
             jsonb_build_object(
               'field', k.field,
               'old', left(p_before ->> k.field, 1000),
               'new', left(p_after ->> k.field, 1000),
               'driver_visible', k.field = ANY (ARRAY[
                 'pickup_date', 'pickup_time', 'trip_type', 'hours', 'booked_minutes', 'passengers', 'flight_number',
                 'origin_address', 'destination_address', 'pickup_parts', 'dropoff_parts', 'stops', 'passenger_names',
                 'name_sign'
               ])
             )
             ORDER BY array_position(ARRAY[
               'pickup_date', 'pickup_time', 'trip_type', 'hours', 'booked_minutes', 'vehicle_class',
               'requested_vehicle_type', 'passengers', 'luggage', 'flight_number', 'origin_address',
               'destination_address', 'pickup_parts', 'dropoff_parts', 'stops', 'route_points', 'passenger_names',
               'passenger_contacts', 'name_sign'
             ], k.field), k.field
           ),
           '[]'::jsonb
         )
    FROM (
      SELECT jsonb_object_keys(COALESCE(p_before, '{}'::jsonb)) AS field
      UNION
      SELECT jsonb_object_keys(COALESCE(p_after, '{}'::jsonb))
    ) k
   WHERE (p_before -> k.field) IS DISTINCT FROM (p_after -> k.field)
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_change_diff(jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- == 3. gnet_update_write: the writes of one UPDATE ===================================================================
-- The 110 statements: the flat columns, the content through the one writer as a partner update (rule R5: new note text
-- stays hidden, D-10), and the partner snapshot. No status guard, no price column and no price state: gnet_apply_update
-- has decided before it calls this. p_booking, p_content and p_snapshot are the objects described in 110.
CREATE OR REPLACE FUNCTION public.gnet_update_write(
  p_booking_id uuid,
  p_booking    jsonb,
  p_content    jsonb,
  p_snapshot   jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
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
   WHERE b.id = p_booking_id;

  PERFORM public.gnet_write_content(p_booking_id, p_content, true);

  UPDATE public.gnet_bookings g
     SET raw_payload            = CASE WHEN jsonb_typeof(p_snapshot->'raw_payload') = 'object' THEN p_snapshot->'raw_payload' ELSE g.raw_payload END,
         requested_vehicle_type = p_snapshot->>'requested_vehicle_type',
         mapped_vehicle_class   = p_snapshot->>'mapped_vehicle_class',
         mapping_exact          = CASE WHEN jsonb_typeof(p_snapshot->'mapping_exact') = 'boolean' THEN (p_snapshot->>'mapping_exact')::boolean ELSE g.mapping_exact END,
         pickup_tz              = p_snapshot->>'pickup_tz',
         pickup_tz_source       = p_snapshot->>'pickup_tz_source'
   WHERE g.booking_id = p_booking_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_update_write(uuid, jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- == 4. gnet_apply_update: one partner UPDATE, one locked decision ====================================================
-- Locks first (the content advisory lock, then gnet_bookings, then bookings: the order of gnet_apply_cancel and
-- gnet_decline_reservation), reads under them, writes, records what changed and builds the answer from what it wrote.
-- There is no exception handler around the writes: any error rolls the whole UPDATE back, the route answers 503 and GNet
-- retries the whole request. Nothing is planned for GNet here (D-08).
-- Answers: {status: closed} | {status: unchanged, booking_reference, booking_status} |
--   {status: updated, booking_reference, booking_status, event_id, changes,
--    assignment: {assignment_id, driver_id, assignment_status} | null, driver_notice, release, price_job, price_check,
--    pickup_moved_inside_hour}
--   with changes = [{field, old, new, driver_visible}].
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
  v_tz                text;
  v_agreed            numeric;
  v_status            text;
  v_ref               text;
  v_before            jsonb;
  v_after             jsonb;
  v_changes           jsonb;
  v_fields            text[];
  v_assignment_id     uuid;
  v_driver_id         uuid;
  v_assignment_status text;
  v_vehicle_id        uuid;
  v_driver_notice     boolean;
  v_event_id          uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('gnet:content:' || p_booking_id::text, 0));

  SELECT g.pickup_tz, g.agreed_amount_eur INTO v_tz, v_agreed
    FROM public.gnet_bookings g
   WHERE g.booking_id = p_booking_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'closed');
  END IF;

  SELECT b.status, b.booking_reference INTO v_status, v_ref
    FROM public.bookings b
   WHERE b.id = p_booking_id
     FOR UPDATE;
  -- Cancelled or finished trips are not reopened by a partner update.
  IF NOT FOUND OR v_status IN ('cancelled', 'completed', 'no_show') THEN
    RETURN jsonb_build_object('status', 'closed');
  END IF;

  v_before := public.gnet_change_snapshot(p_booking_id);
  PERFORM public.gnet_update_write(p_booking_id, p_booking, p_content, p_snapshot);
  v_after := public.gnet_change_snapshot(p_booking_id);
  v_changes := public.gnet_change_diff(v_before, v_after);

  -- Nothing changed: success, no history row, no event, no price job (a repeated UPDATE lands here).
  IF jsonb_array_length(v_changes) = 0 THEN
    RETURN jsonb_build_object('status', 'unchanged', 'booking_reference', v_ref, 'booking_status', v_status);
  END IF;

  v_fields := ARRAY(
    SELECT c.e ->> 'field' FROM jsonb_array_elements(v_changes) WITH ORDINALITY AS c(e, ord) ORDER BY c.ord
  );

  -- D-15: one history row per changed field, in the transaction of the write, all with the same changed_at.
  INSERT INTO public.booking_edit_audit_log (booking_id, field, old_value, new_value, operator_id, changed_at, source)
  SELECT p_booking_id, c.e ->> 'field', c.e ->> 'old', c.e ->> 'new', NULL, now(), 'gnet_partner'
    FROM jsonb_array_elements(v_changes) AS c(e);

  SELECT a.assignment_id, a.driver_id, a.assignment_status, a.vehicle_id
    INTO v_assignment_id, v_driver_id, v_assignment_status, v_vehicle_id
    FROM public.gnet_current_assignment(p_booking_id) a;

  -- D-12: the driver hears only about a change he can see, on a trip he has accepted.
  v_driver_notice := COALESCE(v_assignment_status = 'accepted', false) AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_changes) AS c(e) WHERE (c.e ->> 'driver_visible')::boolean
  );

  INSERT INTO public.gnet_partner_events (
    booking_id, kind, outcome, fields, driver_notice, assignment_id, driver_id, previous_status
  )
  VALUES (p_booking_id, 'update', 'applied', v_fields, v_driver_notice, v_assignment_id, v_driver_id, v_status)
  RETURNING id INTO v_event_id;

  RETURN jsonb_build_object(
    'status', 'updated',
    'booking_reference', v_ref,
    'booking_status', v_status,
    'event_id', v_event_id,
    'changes', v_changes,
    'assignment', CASE WHEN v_assignment_id IS NULL THEN NULL ELSE
      jsonb_build_object(
        'assignment_id', v_assignment_id,
        'driver_id', v_driver_id,
        'assignment_status', v_assignment_status
      ) END,
    'driver_notice', v_driver_notice,
    'release', NULL,
    'price_job', NULL,
    'price_check', false,
    'pickup_moved_inside_hour', false
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_apply_update(uuid, jsonb, jsonb, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_apply_update(uuid, jsonb, jsonb, jsonb, boolean) TO service_role;
