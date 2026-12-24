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
-- rolled-back smoke 99-04-smoke-117.sql run right after. The files 105, 110 and 116 are not edited: the functions of 105
-- and 110 that change are re-created here.
--
-- gnet_apply_update keeps its signature and old answer keys (status, booking_reference, booking_status). During the short
-- window between this apply and the code deploy the old route reads a refused or unchanged answer as an unknown answer and
-- answers 503, so GNet retries.
--
-- p_snapshot may carry one key next to the 110 list: pickup_in_past (boolean; a missing key means false). It is not part
-- of the stored trip: only gnet_apply_update reads it, after the refusal rule, and answers past.
--
-- The price job of an UPDATE is queued here, in the transaction of the write (integration_outbox), and no longer by the
-- route: a request that committed and whose answer was lost still leaves its job. The route only publishes the key this
-- function answers; a repeated UPDATE gets the key of the job that is still open and publishes it again.
--
-- The threshold is judged on the stored pickup in gnet_bookings.pickup_tz, never on bookings.pickup_utc. The office
-- calendar needs nothing here: the write sets the columns bookings_gcal_sync already watches (D-14).
--
-- What this file adds:
--   1. public.gnet_change_snapshot(uuid)     internal helper: the stored trip as one object of field texts
--   2. public.gnet_change_diff(jsonb, jsonb) internal helper: what differs, in a fixed order, with the driver-visible flag
--   3. public.gnet_update_write(...)         internal helper: the three writes of the 110 UPDATE, with no decision
--   4. public.gnet_apply_update(...)         re-created: locks, decides, writes or refuses, records, queues the price job
--                                            and answers in one transaction (refusal D-06/D-07, class release D-09,
--                                            price lock D-18, past pickup after the refusal, one trace for a repeated
--                                            refused request)
--   5. public.gnet_apply_price(...)          re-created from 105: locks gnet_bookings first and writes no price once the
--                                            office has confirmed; answers applied, skipped or locked (D-18)
--
-- Rules kept here: every object name is schema qualified; SECURITY DEFINER functions set an empty search_path and are
-- never executable by PUBLIC, anon or authenticated (REVOKE after every CREATE OR REPLACE: a re-created definer function
-- gets PUBLIC EXECUTE again).

-- == 1. gnet_change_snapshot: the stored trip as field texts ==========================================================
-- The keys are CHANGE_FIELDS of lib/gnet-partner-change.ts plus one 'note:<scope>' or 'note:stop:<n>' key per other note.
-- Every empty value is NULL. Taken before and after the real writer, so the history and the driver notice describe what
-- was stored (clamps, 50 passengers, 20 stops, note rules), not what was sent. It reads the trip fields and the pickup
-- zone: stops carry all their address parts next to the address, and passenger contacts carry the further phone numbers.
-- Stored but not compared: mapped_vehicle_class, mapping_exact, pickup_tz_source, the client_* columns, the context of a
-- note and the parts of raw_payload other than the coordinates. A request that differs only there is answered unchanged.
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
           'pickup_tz', NULLIF(g.pickup_tz, ''),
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
                      s.position::text || '. ' || concat_ws(', ', s.address, NULLIF(s.line, s.address), s.city, s.state,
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
             SELECT string_agg(bp.position::text || '. ' || concat_ws(' ', bp.first_name, bp.middle_name, bp.last_name),
                               '; ' ORDER BY bp.position)
               FROM public.booking_passengers bp
              WHERE bp.booking_id = b.id
           ),
           'passenger_contacts', (
             SELECT string_agg(
                      bp.position::text || '. ' || concat_ws(' ', bp.email, bp.phone,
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
                 'pickup_date', 'pickup_time', 'pickup_tz', 'trip_type', 'hours', 'booked_minutes', 'passengers',
                 'flight_number', 'origin_address', 'destination_address', 'pickup_parts', 'dropoff_parts', 'stops',
                 'passenger_names', 'name_sign'
               ])
             )
             ORDER BY array_position(ARRAY[
               'pickup_date', 'pickup_time', 'pickup_tz', 'trip_type', 'hours', 'booked_minutes', 'vehicle_class',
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
-- gnet_decline_reservation; driver_assignments is touched only after them), reads status, pickup and clock under them,
-- decides, writes and builds the answer from what it wrote, so the Farm In reply can never claim a state dispatch does
-- not have. The threshold is gnet_partner_refusal of migration 116, the same rule as the cancel, judged on the STORED
-- pickup in gnet_bookings.pickup_tz. There is one exception handler, for the dry run of a refused request; every other
-- error rolls the whole UPDATE back, the route answers 503 and GNet retries the whole request. Nothing is planned for
-- GNet here (D-08, D-09).
-- A refused request that repeats the newest refused one (same reason, fields and asked values, unreviewed, younger than
-- 10 minutes) writes nothing and answers refused with the id of the event already there (WR-06).
-- Answers: {status: closed} | {status: unchanged, booking_reference, booking_status, price_key} |
--   {status: past, booking_reference, booking_status} (p_snapshot.pickup_in_past is true and the trip is still open to
--   the partner; nothing is written) |
--   {status: refused, reason, booking_reference, booking_status, event_id, changes} |
--   {status: updated, booking_reference, booking_status, event_id, changes,
--    assignment: {assignment_id, driver_id, assignment_status} | null, driver_notice,
--    release: {booking_id, booking_reference, assignment_id, driver_id, previous_status, pickup_date, pickup_time} | null,
--    price_job: 'reprice' | 'reference' | null, price_key, price_check, pickup_moved_inside_hour}
--   with changes = [{field, old, new, driver_visible}]. booking_status is the status after the call; the release carries
--   the status and the pickup the removed driver knew. price_key is the outbox key to publish: in an updated answer the
--   job this call queued (null exactly when price_job is null); in an unchanged answer the newest gnet.price job of the
--   booking that is still pending or processing, or null.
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
  v_booking_status    text;
  v_ref               text;
  v_date              text;
  v_time              text;
  v_reason            text;
  v_before            jsonb;
  v_after             jsonb;
  v_changes           jsonb;
  v_fields            text[];
  v_assignment_id     uuid;
  v_driver_id         uuid;
  v_assignment_status text;
  v_vehicle_id        uuid;
  v_vehicle_class     text;
  v_adv               jsonb;
  v_release           jsonb;
  v_driver_notice     boolean;
  v_locked            boolean;
  v_price_job         text;
  v_open_key          text;
  v_price_key         text;
  v_price_sec         bigint;
  v_price_check       boolean := false;
  v_moved_inside_hour boolean := false;
  v_event_id          uuid;
  v_last_id           uuid;
  v_last_reason       text;
  v_last_fields       text[];
  v_last_reviewed_at  timestamptz;
  v_last_created_at   timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('gnet:content:' || p_booking_id::text, 0));

  SELECT g.pickup_tz, g.agreed_amount_eur INTO v_tz, v_agreed
    FROM public.gnet_bookings g
   WHERE g.booking_id = p_booking_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'closed');
  END IF;

  SELECT b.status, b.booking_reference, b.pickup_date::text, b.pickup_time::text
    INTO v_status, v_ref, v_date, v_time
    FROM public.bookings b
   WHERE b.id = p_booking_id
     FOR UPDATE;
  -- Cancelled or finished trips are not reopened by a partner update.
  IF NOT FOUND OR v_status IN ('cancelled', 'completed', 'no_show') THEN
    RETURN jsonb_build_object('status', 'closed');
  END IF;
  v_booking_status := v_status;

  -- The price job that is still open, read once under the row locks. Both unchanged answers hand it back, so a retry of
  -- an UPDATE whose publish was lost publishes it again. Rows written in one transaction share created_at: the key breaks
  -- the tie, so every call answers the same row.
  SELECT o.idempotency_key INTO v_open_key
    FROM public.integration_outbox o
   WHERE o.event_type = 'gnet.price'
     AND o.aggregate_type = 'booking'
     AND o.aggregate_id = p_booking_id
     AND o.status IN ('pending', 'processing')
   ORDER BY o.created_at DESC, o.idempotency_key DESC
   LIMIT 1;

  -- D-06: a pending or unpaid booking answers NULL at any time; confirmed and assigned from 1 hour before pickup, and a
  -- trip the driver has left for, do not.
  v_reason := public.gnet_partner_refusal(v_status, v_date, v_time, v_tz, now());

  -- D-07: refused. The real writer runs in a sub-transaction that is always rolled back, so "asked for" is exactly what
  -- would have been stored (clamps, note rules) and nothing of it is kept: not the columns, not the content, not the
  -- payload, not the queued calendar call. Only the plpgsql variables survive.
  IF v_reason IS NOT NULL THEN
    v_before := public.gnet_change_snapshot(p_booking_id);
    BEGIN
      PERFORM public.gnet_update_write(p_booking_id, p_booking, p_content, p_snapshot);
      v_after := public.gnet_change_snapshot(p_booking_id);
      RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = 'gnet_dry_run';
    EXCEPTION WHEN SQLSTATE 'P0099' THEN
      NULL;
    END;
    v_changes := public.gnet_change_diff(v_before, v_after);

    -- A request that asks for nothing new is not a refused change.
    IF jsonb_array_length(v_changes) = 0 THEN
      RETURN jsonb_build_object('status', 'unchanged', 'booking_reference', v_ref, 'booking_status', v_status, 'price_key', v_open_key);
    END IF;

    v_fields := ARRAY(
      SELECT c.e ->> 'field' FROM jsonb_array_elements(v_changes) WITH ORDINALITY AS c(e, ord) ORDER BY c.ord
    );

    -- WR-06. A repeat of a refused request nobody has reviewed is the same request (a lost answer makes GNet repeat it),
    -- so for 10 minutes it writes no second event and no second rows. The same means the same reason, the same fields and
    -- the same asked values: another asked value is a new request, so the office always reads the latest "asked for". The
    -- earlier rows are found by the instant they share with their event (changed_at = created_at, both now() of one call).
    SELECT e.id, e.reason_code, e.fields, e.reviewed_at, e.created_at
      INTO v_last_id, v_last_reason, v_last_fields, v_last_reviewed_at, v_last_created_at
      FROM public.gnet_partner_events e
     WHERE e.booking_id = p_booking_id
       AND e.kind = 'update'
       AND e.outcome = 'refused'
     ORDER BY e.created_at DESC, e.id DESC
     LIMIT 1;

    IF v_last_id IS NOT NULL
       AND v_last_reason = v_reason
       AND v_last_fields = v_fields
       AND v_last_reviewed_at IS NULL
       AND v_last_created_at > now() - interval '10 minutes'
       AND NOT EXISTS (
         SELECT 1 FROM jsonb_array_elements(v_changes) AS c(e)
          WHERE NOT EXISTS (
            SELECT 1 FROM public.booking_edit_audit_log h
             WHERE h.booking_id = p_booking_id
               AND h.source = 'gnet_partner'
               AND h.field = 'partner_request:' || (c.e ->> 'field')
               AND h.changed_at = v_last_created_at
               AND h.new_value IS NOT DISTINCT FROM (c.e ->> 'new')
          )
       ) THEN
      v_event_id := v_last_id;
    ELSE
      INSERT INTO public.booking_edit_audit_log (booking_id, field, old_value, new_value, operator_id, changed_at, source)
      SELECT p_booking_id, 'partner_request:' || (c.e ->> 'field'), c.e ->> 'old', c.e ->> 'new', NULL, now(), 'gnet_partner'
        FROM jsonb_array_elements(v_changes) AS c(e);

      SELECT a.assignment_id, a.driver_id INTO v_assignment_id, v_driver_id
        FROM public.gnet_current_assignment(p_booking_id) a;

      INSERT INTO public.gnet_partner_events (
        booking_id, kind, outcome, reason_code, fields, previous_status, assignment_id, driver_id
      )
      VALUES (p_booking_id, 'update', 'refused', v_reason, v_fields, v_status, v_assignment_id, v_driver_id)
      RETURNING id INTO v_event_id;
    END IF;

    RETURN jsonb_build_object(
      'status', 'refused',
      'reason', v_reason,
      'booking_reference', v_ref,
      'booking_status', v_status,
      'event_id', v_event_id,
      'changes', v_changes
    );
  END IF;

  -- WR-01. The route computes pickup_in_past on the wall clock of the pickup location and sends it next to raw_payload. It
  -- is read only here, after the refusal rule: a trip that is closed to the partner was already answered above (D-06,
  -- D-07). Only the JSON true counts, and the comparison is jsonb with jsonb, so no value of the key can raise. Declared
  -- consequence of this order: an identical resend on a still-open booking whose pickup has passed in the meantime is
  -- answered past and not unchanged (nothing is diffed here), which is what the route answers today.
  IF p_snapshot -> 'pickup_in_past' = 'true'::jsonb THEN
    RETURN jsonb_build_object('status', 'past', 'booking_reference', v_ref, 'booking_status', v_status);
  END IF;

  -- Applied. A change of time or route keeps the assignment and the status (D-08); note text new to the booking arrives
  -- hidden and the name sign follows the partner, both through the one content writer (D-10).
  v_before := public.gnet_change_snapshot(p_booking_id);
  PERFORM public.gnet_update_write(p_booking_id, p_booking, p_content, p_snapshot);
  v_after := public.gnet_change_snapshot(p_booking_id);
  v_changes := public.gnet_change_diff(v_before, v_after);

  -- Nothing changed: success, no history row, no event, no price job (a repeated UPDATE lands here).
  IF jsonb_array_length(v_changes) = 0 THEN
    RETURN jsonb_build_object('status', 'unchanged', 'booking_reference', v_ref, 'booking_status', v_status, 'price_key', v_open_key);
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

  -- D-09: a new class the assigned vehicle does not satisfy removes driver and vehicle, the statements of
  -- fleet_deactivate_vehicle (113) for one booking. The step back goes through the single status writer. A class change
  -- cannot reach a started trip: that UPDATE was refused above. A vehicle that still fits keeps the assignment.
  IF v_assignment_id IS NOT NULL AND v_vehicle_id IS NOT NULL AND 'vehicle_class' = ANY (v_fields) THEN
    SELECT v.vehicle_class INTO v_vehicle_class FROM public.fleet_vehicles v WHERE v.id = v_vehicle_id;
    IF NOT public.gnet_vehicle_class_allows(v_after ->> 'vehicle_class', v_vehicle_class) THEN
      IF v_status = 'assigned' THEN
        v_adv := public.advance_booking_status(
          p_booking_id, 'assigned', 'confirmed', 'system', NULL, 'gnet_partner_update',
          jsonb_build_object('driver_id', NULL)
        );
        IF COALESCE((v_adv ->> 'applied')::boolean, false) IS NOT TRUE THEN
          RAISE EXCEPTION 'gnet_apply_update: booking % changed', p_booking_id;
        END IF;
        v_booking_status := 'confirmed';
      ELSE
        UPDATE public.bookings SET driver_id = NULL WHERE id = p_booking_id AND driver_id IS NOT NULL;
      END IF;

      UPDATE public.driver_assignments SET status = 'declined', released_at = now() WHERE id = v_assignment_id;

      INSERT INTO public.booking_edit_audit_log (booking_id, field, old_value, new_value, operator_id, changed_at, source)
      VALUES (p_booking_id, 'fleet_release', v_status, 'Driver and vehicle removed: vehicle class changed by the partner',
              NULL, now(), 'gnet_partner');

      v_release := jsonb_build_object(
        'booking_id', p_booking_id,
        'booking_reference', v_ref,
        'assignment_id', v_assignment_id,
        'driver_id', v_driver_id,
        'previous_status', v_status,
        'pickup_date', v_date,
        'pickup_time', v_time
      );
    END IF;
  END IF;

  -- D-12: the driver hears only about a change he can see, on a trip he has accepted and still holds.
  v_driver_notice := v_release IS NULL AND COALESCE(v_assignment_status = 'accepted', false) AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_changes) AS c(e) WHERE (c.e ->> 'driver_visible')::boolean
  );

  -- D-18. A price is locked once it is agreed by hand, once the office has confirmed (any status after pending and
  -- unpaid), or once CONFIRMED was delivered to the partner. The status is tested next to the delivered row because the
  -- push plan runs after the status write and can fail, so the row can be missing while the booking is confirmed. After
  -- that the amount moves only by the office's hand: a changed route, class or duration only asks for a reference figure
  -- and sets the price check, and a changed date or time alone asks for nothing. An unlocked booking is always re-priced.
  IF v_fields && ARRAY['pickup_date', 'pickup_time', 'trip_type', 'hours', 'booked_minutes', 'vehicle_class', 'origin_address', 'destination_address', 'pickup_parts', 'dropoff_parts', 'stops', 'route_points'] THEN
    v_locked := COALESCE(v_agreed, 0) > 0 OR v_status NOT IN ('pending', 'unpaid') OR EXISTS (
      SELECT 1 FROM public.gnet_status_pushes p
       WHERE p.booking_id = p_booking_id AND p.code = 'CONFIRMED' AND p.state = 'delivered'
    );
    IF v_locked THEN
      IF v_fields && ARRAY['trip_type', 'hours', 'booked_minutes', 'vehicle_class', 'origin_address', 'destination_address', 'pickup_parts', 'dropoff_parts', 'stops', 'route_points'] THEN
        v_price_job := 'reference';
        v_price_check := true;
      END IF;
    ELSE
      v_price_job := 'reprice';
      -- The stored figure belongs to the trip as it was: while the booking waits for the office it is cleared.
      UPDATE public.bookings
         SET amount_eur = NULL, amount_czk = 0, distance_km = NULL
       WHERE id = p_booking_id
         AND status = 'pending';
      UPDATE public.gnet_bookings SET price_calc_state = 'pending' WHERE booking_id = p_booking_id;
    END IF;

    -- The job is queued in this transaction: the answer can be lost, the row cannot. A key is one second of one kind (u
    -- re-price, c reference); a taken second (outbox_enqueue answers false) moves to the next one. With no key free the
    -- whole UPDATE rolls back and GNet retries it.
    IF v_price_job IS NOT NULL THEN
      v_price_sec := floor(extract(epoch FROM clock_timestamp()))::bigint;
      FOR i IN 0..9 LOOP
        v_price_key := 'gnet.price:' || p_booking_id::text || CASE WHEN v_price_job = 'reference' THEN ':c' ELSE ':u' END || (v_price_sec + i)::text;
        EXIT WHEN public.outbox_enqueue('gnet.price', 'booking', p_booking_id, v_price_key, now());
        v_price_key := NULL;
      END LOOP;
      IF v_price_key IS NULL THEN
        RAISE EXCEPTION 'gnet_apply_update: price job of booking % not queued', p_booking_id;
      END IF;
      -- The old reference figure is cleared, so a failed run does not leave it standing; only the job of this key may
      -- write the new one.
      IF v_price_job = 'reference' THEN
        UPDATE public.gnet_bookings
           SET reference_amount_eur = NULL, reference_calc_state = 'pending', reference_job_key = v_price_key
         WHERE booking_id = p_booking_id;
      END IF;
    END IF;
  END IF;

  -- The stored trip was still open, so the change stands; the office is told when the new pickup is inside the hour.
  IF v_fields && ARRAY['pickup_date', 'pickup_time', 'pickup_tz'] THEN
    v_moved_inside_hour := COALESCE(public.gnet_partner_refusal('confirmed', v_after ->> 'pickup_date', v_after ->> 'pickup_time', p_snapshot ->> 'pickup_tz', now()) = 'too_close', false);
  END IF;

  INSERT INTO public.gnet_partner_events (
    booking_id, kind, outcome, fields, driver_notice, assignment_id, driver_id, previous_status,
    assignment_removed, price_check, pickup_moved_inside_hour
  )
  VALUES (p_booking_id, 'update', 'applied', v_fields, v_driver_notice, v_assignment_id, v_driver_id, v_status,
          v_release IS NOT NULL, v_price_check, v_moved_inside_hour)
  RETURNING id INTO v_event_id;

  RETURN jsonb_build_object(
    'status', 'updated',
    'booking_reference', v_ref,
    'booking_status', v_booking_status,
    'event_id', v_event_id,
    'changes', v_changes,
    'assignment', CASE WHEN v_assignment_id IS NULL OR v_release IS NOT NULL THEN NULL ELSE
      jsonb_build_object(
        'assignment_id', v_assignment_id,
        'driver_id', v_driver_id,
        'assignment_status', v_assignment_status
      ) END,
    'driver_notice', v_driver_notice,
    'release', v_release,
    'price_job', v_price_job,
    'price_key', v_price_key,
    'price_check', v_price_check,
    'pickup_moved_inside_hour', v_moved_inside_hour
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_apply_update(uuid, jsonb, jsonb, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_apply_update(uuid, jsonb, jsonb, jsonb, boolean) TO service_role;

-- == 5. gnet_apply_price: the price write of the gnet.price job =======================================================
-- The 105 function with the same signature, two more conditions and one more answer. The gnet_bookings row is locked
-- first, as in every GNet function: the 105 body took bookings and then gnet_bookings, the reverse of gnet_apply_update
-- and gnet_apply_cancel, so a partner request and the price job of one booking could deadlock. After the office has
-- confirmed, or once CONFIRMED was delivered, the amount moves only by the office's hand: a job queued before that
-- answers locked and writes nothing. skipped is every other untouched row (agreed price, closed booking, no booking).
CREATE OR REPLACE FUNCTION public.gnet_apply_price(
  p_booking_id  uuid,
  p_distance_km double precision,
  p_amount_eur  integer,
  p_amount_czk  integer
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_booking_id uuid;
  v_rows       integer;
BEGIN
  IF p_amount_eur IS NULL OR p_amount_eur <= 0 THEN
    RAISE EXCEPTION 'gnet_apply_price: amount_eur must be positive';
  END IF;
  IF p_amount_czk IS NULL OR p_amount_czk <= 0 THEN
    RAISE EXCEPTION 'gnet_apply_price: amount_czk must be positive';
  END IF;

  SELECT g.booking_id INTO v_booking_id
    FROM public.gnet_bookings g
   WHERE g.booking_id = p_booking_id
     FOR UPDATE;

  UPDATE public.bookings b
     SET distance_km = p_distance_km,
         amount_eur  = p_amount_eur,
         amount_czk  = p_amount_czk
   WHERE b.id = p_booking_id
     AND b.status NOT IN ('cancelled', 'completed', 'no_show')
     AND EXISTS (
       SELECT 1 FROM public.gnet_bookings g
        WHERE g.booking_id = b.id
          AND g.agreed_amount_eur IS NULL
     )
     AND b.status IN ('pending', 'unpaid')
     AND NOT EXISTS (
       SELECT 1 FROM public.gnet_status_pushes p
        WHERE p.booking_id = b.id AND p.code = 'CONFIRMED' AND p.state = 'delivered'
     );

  GET DIAGNOSTICS v_rows = ROW_COUNT;

  IF v_rows > 0 THEN
    UPDATE public.gnet_bookings
       SET price_calc_state = 'done'
     WHERE booking_id = p_booking_id;
    RETURN 'applied';
  END IF;

  IF EXISTS (
       SELECT 1 FROM public.bookings b
        WHERE b.id = p_booking_id
          AND b.status NOT IN ('pending', 'unpaid', 'cancelled', 'completed', 'no_show')
     ) OR EXISTS (
       SELECT 1 FROM public.gnet_status_pushes p
        WHERE p.booking_id = p_booking_id AND p.code = 'CONFIRMED' AND p.state = 'delivered'
     ) THEN
    RETURN 'locked';
  END IF;

  RETURN 'skipped';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_apply_price(uuid, double precision, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_apply_price(uuid, double precision, integer, integer) TO service_role;
