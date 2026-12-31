-- Migration 127: driver_alerts
-- Phase 106 (plan 106-01; PUSH-04, PUSH-05, PUSH-06, PUSH-07) - what the server remembers about alerts to drivers.
--
-- Schema FILE only: it is applied after 126, with the owner's yes, before the code of Phase 106 is deployed. Additive
-- for the deployed code: two new tables, one new index and the two purge functions of 126 with the new table added.
--
-- What this file adds:
--   1. public.driver_alerts             one row per event and driver: the claim that stops a second alert, and its states
--   2. public.driver_alert_deliveries   one row per phone the alert was sent to: the ticket of Expo and its receipt
--   3. driver_devices_push_token_key    a push token belongs to at most one phone row
--   4. public.gnet_test_purge_scan() and public.gnet_test_purge_delete(...)   126 plus the table of section 1
--
-- Neither table holds a title, a text, a name, a phone number or a push token.
--
-- Rollback: re-create both functions of section 4 from 126, then drop the index and the two tables.
--
-- Rules kept here: TEXT + CHECK, never ENUM; every object name is schema qualified; new tables are closed to anon and
-- authenticated; SECURITY DEFINER functions set an empty search_path and are never executable by PUBLIC, anon or
-- authenticated (REVOKE after every CREATE OR REPLACE: a re-created definer function gets PUBLIC EXECUTE again).

-- == 1. driver_alerts =================================================================================================
--   event_key    names the event, for example 'offer:<assignment id>'. UNIQUE with the driver: one alert per event
--   claimed_at   when this attempt began. A row without sent_at may be taken over by one later attempt
--   channel      'app', 'web' or 'none' (the driver could not be reached by an alert)
--   sent_at      Expo, or the browser's push service, took the message
--   accepted_at  Apple or Google took it (a receipt); it does not say that the phone showed it
--   failed_at    no phone could be served; fail_code is the code of the service, never its text
--   seen_at      the driver opened the alert, had the offer or trip on the screen, or answered the offer
--   warn_due_at  when the office is to be warned if it is still unseen; NULL = no warning for this alert
--   warned_at    when the office was warned
CREATE TABLE IF NOT EXISTS public.driver_alerts (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id      uuid        NOT NULL REFERENCES public.drivers(id) ON DELETE CASCADE,
  booking_id     uuid        NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  assignment_id  uuid        NULL REFERENCES public.driver_assignments(id) ON DELETE CASCADE,
  kind           text        NOT NULL
    CONSTRAINT driver_alerts_kind_check CHECK (kind IN (
      'offer', 'trip_changed', 'vehicle_changed', 'trip_cancelled', 'trip_removed', 'reminder_evening', 'reminder_2h'
    )),
  event_key      text        NOT NULL
    CONSTRAINT driver_alerts_event_key_check CHECK (char_length(event_key) BETWEEN 1 AND 200),
  channel        text        NULL
    CONSTRAINT driver_alerts_channel_check CHECK (channel IN ('app', 'web', 'none')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  claimed_at     timestamptz NOT NULL DEFAULT now(),
  sent_at        timestamptz NULL,
  accepted_at    timestamptz NULL,
  failed_at      timestamptz NULL,
  fail_code      text        NULL
    CONSTRAINT driver_alerts_fail_code_check CHECK (fail_code ~ '^[A-Za-z0-9_]{1,40}$'),
  seen_at        timestamptz NULL,
  seen_via       text        NULL
    CONSTRAINT driver_alerts_seen_via_check CHECK (seen_via IN ('opened', 'seen', 'answered')),
  warn_due_at    timestamptz NULL,
  warned_at      timestamptz NULL,
  CONSTRAINT driver_alerts_seen_pair_check CHECK ((seen_at IS NULL) = (seen_via IS NULL)),
  CONSTRAINT driver_alerts_driver_event_key UNIQUE (driver_id, event_key)
);

CREATE INDEX IF NOT EXISTS driver_alerts_booking_idx
  ON public.driver_alerts (booking_id, created_at DESC);
CREATE INDEX IF NOT EXISTS driver_alerts_assignment_idx
  ON public.driver_alerts (assignment_id);
CREATE INDEX IF NOT EXISTS driver_alerts_warning_idx
  ON public.driver_alerts (warn_due_at)
  WHERE warn_due_at IS NOT NULL AND warned_at IS NULL AND seen_at IS NULL;

REVOKE ALL ON public.driver_alerts FROM anon, authenticated;
ALTER TABLE public.driver_alerts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS driver_alerts_no_public_read ON public.driver_alerts;
CREATE POLICY driver_alerts_no_public_read
  ON public.driver_alerts FOR SELECT
  USING (false);
DROP POLICY IF EXISTS driver_alerts_no_public_insert ON public.driver_alerts;
CREATE POLICY driver_alerts_no_public_insert
  ON public.driver_alerts FOR INSERT
  WITH CHECK (false);
DROP POLICY IF EXISTS driver_alerts_no_public_update ON public.driver_alerts;
CREATE POLICY driver_alerts_no_public_update
  ON public.driver_alerts FOR UPDATE
  USING (false);
DROP POLICY IF EXISTS driver_alerts_no_public_delete ON public.driver_alerts;
CREATE POLICY driver_alerts_no_public_delete
  ON public.driver_alerts FOR DELETE
  USING (false);

-- == 2. driver_alert_deliveries =======================================================================================
--   ticket_id    Expo's id of the message; its receipt is read with it and exists for 24 hours only
--   token_hash   SHA-256 of the push token the message went to, so that a late receipt about an old token can not
--                remove the new token of the same phone
--   state        'sent' (Expo took it), 'accepted' (Apple or Google took it), 'failed', 'unknown' (no receipt in time)
-- The phone row goes with its session at sign-out; the history stays, without the phone.
CREATE TABLE IF NOT EXISTS public.driver_alert_deliveries (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id    uuid        NOT NULL REFERENCES public.driver_alerts(id) ON DELETE CASCADE,
  device_id   uuid        NULL REFERENCES public.driver_devices(id) ON DELETE SET NULL,
  token_hash  text        NOT NULL
    CONSTRAINT driver_alert_deliveries_token_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  ticket_id   text        NULL
    CONSTRAINT driver_alert_deliveries_ticket_check CHECK (char_length(ticket_id) BETWEEN 1 AND 100),
  state       text        NOT NULL
    CONSTRAINT driver_alert_deliveries_state_check CHECK (state IN ('sent', 'accepted', 'failed', 'unknown')),
  error_code  text        NULL
    CONSTRAINT driver_alert_deliveries_error_check CHECK (error_code ~ '^[A-Za-z0-9_]{1,40}$'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  checked_at  timestamptz NULL
);

CREATE INDEX IF NOT EXISTS driver_alert_deliveries_alert_idx
  ON public.driver_alert_deliveries (alert_id);
CREATE INDEX IF NOT EXISTS driver_alert_deliveries_device_idx
  ON public.driver_alert_deliveries (device_id);
CREATE INDEX IF NOT EXISTS driver_alert_deliveries_open_idx
  ON public.driver_alert_deliveries (created_at)
  WHERE state = 'sent';

REVOKE ALL ON public.driver_alert_deliveries FROM anon, authenticated;
ALTER TABLE public.driver_alert_deliveries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS driver_alert_deliveries_no_public_read ON public.driver_alert_deliveries;
CREATE POLICY driver_alert_deliveries_no_public_read
  ON public.driver_alert_deliveries FOR SELECT
  USING (false);
DROP POLICY IF EXISTS driver_alert_deliveries_no_public_insert ON public.driver_alert_deliveries;
CREATE POLICY driver_alert_deliveries_no_public_insert
  ON public.driver_alert_deliveries FOR INSERT
  WITH CHECK (false);
DROP POLICY IF EXISTS driver_alert_deliveries_no_public_update ON public.driver_alert_deliveries;
CREATE POLICY driver_alert_deliveries_no_public_update
  ON public.driver_alert_deliveries FOR UPDATE
  USING (false);
DROP POLICY IF EXISTS driver_alert_deliveries_no_public_delete ON public.driver_alert_deliveries;
CREATE POLICY driver_alert_deliveries_no_public_delete
  ON public.driver_alert_deliveries FOR DELETE
  USING (false);

-- == 3. a push token belongs to one phone =============================================================================
-- A phone that changed hands keeps its token. The code takes the token away from every other row before it writes it;
-- this index makes sure of it. public.driver_devices is empty until Phase 106.
CREATE UNIQUE INDEX IF NOT EXISTS driver_devices_push_token_key
  ON public.driver_devices (push_token)
  WHERE push_token IS NOT NULL;

-- == 4. the purge of GNet test reservations learns the new table ======================================================
-- public.driver_alerts references a booking and an assignment, and the scan refuses every purge on a database that has
-- such a table it does not know. Both functions are copied from migration 126 with these additions and no other change:
--   scan    'driver_alerts' among the children of a booking and of an assignment, and
--           'driver_alerts.booking_id' among the booking columns
--   delete  the rows of the removed bookings, before the actions of the app and the assignments
-- A later migration that re-creates either one must start from the text below.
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
    'gnet_partner_events',
    'driver_app_actions',
    'driver_alerts'
  ];
  v_assignment_children text[] := ARRAY['booking_stop_marks', 'gnet_partner_events', 'driver_app_actions', 'driver_alerts'];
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
    'gnet_partner_events.booking_id',
    'driver_app_actions.booking_id',
    'driver_alerts.booking_id'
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

-- Internal, as in 122 and 126: called only by definer functions, which run as their owner, so service_role has no EXECUTE.
REVOKE EXECUTE ON FUNCTION public.gnet_test_purge_scan() FROM PUBLIC, anon, authenticated, service_role;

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

  DELETE FROM public.driver_alerts da WHERE da.booking_id = ANY (v_ids);

  DELETE FROM public.driver_app_actions aa WHERE aa.booking_id = ANY (v_ids);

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
