-- Migration 105: gnet_intake
-- Phase 95 (plan 95-01; RECV-01, RECV-02, MAP-01) - the three database calls the Farm In route makes.
--
-- Schema FILE only - applied LIVE by the orchestrator through the Supabase MCP after migration 104 (plan 95-07).
-- Additive for old code: only new functions; the still-deployed route never calls them.
--
-- What this file adds:
--   1. gnet_intake_new   exactly-once NEW. One transaction: advisory lock per GNet transaction id, replay lookup,
--                        partner resolution, bookings row, gnet_bookings row and the gnet.price outbox job. A failure
--                        anywhere rolls the whole call back, so a booking never appears and then vanishes (RECV-01).
--                        The outbox row is written in the SAME transaction, so a function interrupted after the reply
--                        still leaves a pending job the daily sweep re-publishes (RECV-02).
--   2. gnet_find_booking CANCEL lookup that waits on the same lock, so a CANCEL arriving while a NEW commits finds it.
--   3. gnet_apply_price  compare-and-set price write that never overrides a price the office agreed by hand (D-15, D-16).
--
-- Every function is SECURITY DEFINER with SET search_path = '' and is followed by REVOKE EXECUTE FROM PUBLIC, anon,
-- authenticated (SECURITY DEFINER functions get PUBLIC EXECUTE by default) and GRANT EXECUTE TO service_role.
--
-- The transaction id is matched byte-exact: the unmodified value is compared with =, so 'TX-a' and 'TX-A' are two
-- transactions. The bookings insert reads p_booking key by key into an explicit column list (no record-populating
-- helper), so a payload key can never write a column the function does not name. The generated pickup column is never
-- written: dispatch views keep the partner's wall-clock time (D-14).

-- == 1. gnet_intake_new ==============================================================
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
BEGIN
  IF p_transaction_id IS NULL OR char_length(p_transaction_id) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'gnet_intake_new: transaction id missing or too long';
  END IF;

  -- Serialise every NEW and CANCEL for this transaction id until the transaction ends.
  PERFORM pg_advisory_xact_lock(hashtextextended('gnet:farmin:' || p_transaction_id, 0));

  -- Replay: the first call already created the booking, hand its reservation back.
  SELECT g.booking_id, b.booking_reference
    INTO v_booking_id, v_ref
    FROM public.gnet_bookings g
    JOIN public.bookings b ON b.id = g.booking_id
   WHERE g.transaction_id = p_transaction_id;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'duplicate',
      'booking_id', v_booking_id,
      'booking_reference', v_ref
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

    IF v_constraint = 'gnet_bookings_gnet_res_no_key' THEN
      RETURN jsonb_build_object('status', 'res_no_conflict');
    END IF;

    RAISE;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_intake_new(text,text,text,jsonb,jsonb,text,text,text,text,text,boolean,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_intake_new(text,text,text,jsonb,jsonb,text,text,text,text,text,boolean,text,text) TO service_role;

-- == 2. gnet_find_booking ============================================================
-- CANCEL lookup. Takes the same per-transaction lock as gnet_intake_new, so a CANCEL that arrives while the matching
-- NEW is still committing waits for it and then finds the booking, instead of answering "not found" (a lost reply
-- makes GNet retry fast). Returns NULL when no booking exists for the exact transaction id.
CREATE OR REPLACE FUNCTION public.gnet_find_booking(p_transaction_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_booking_id uuid;
  v_ref        text;
BEGIN
  IF p_transaction_id IS NULL OR char_length(p_transaction_id) NOT BETWEEN 1 AND 200 THEN
    RETURN NULL;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('gnet:farmin:' || p_transaction_id, 0));

  SELECT g.booking_id, b.booking_reference
    INTO v_booking_id, v_ref
    FROM public.gnet_bookings g
    JOIN public.bookings b ON b.id = g.booking_id
   WHERE g.transaction_id = p_transaction_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object('booking_id', v_booking_id, 'booking_reference', v_ref);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_find_booking(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_find_booking(text) TO service_role;

-- == 3. gnet_apply_price =============================================================
-- Compare-and-set price write for the gnet.price job. A price the office agreed by hand (gnet_bookings.agreed_amount_eur)
-- and a booking that is already cancelled, completed or no-show are never overwritten (D-15, D-16). Answers
-- 'applied' when it wrote, 'skipped' when it left the row alone. A zero or negative amount is a bug upstream: refuse it
-- so a zero never lands as a price.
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
  v_rows integer;
BEGIN
  IF p_amount_eur IS NULL OR p_amount_eur <= 0 THEN
    RAISE EXCEPTION 'gnet_apply_price: amount_eur must be positive';
  END IF;
  IF p_amount_czk IS NULL OR p_amount_czk <= 0 THEN
    RAISE EXCEPTION 'gnet_apply_price: amount_czk must be positive';
  END IF;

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
     );

  GET DIAGNOSTICS v_rows = ROW_COUNT;

  IF v_rows > 0 THEN
    UPDATE public.gnet_bookings
       SET price_calc_state = 'done'
     WHERE booking_id = p_booking_id;
    RETURN 'applied';
  END IF;

  RETURN 'skipped';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_apply_price(uuid,double precision,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_apply_price(uuid,double precision,integer,integer) TO service_role;
