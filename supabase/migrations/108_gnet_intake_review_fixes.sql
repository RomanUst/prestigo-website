-- 108_gnet_intake_review_fixes.sql
-- Phase 95 review follow-up (WR-03, WR-06). Migrations 104-107 are already live and are not edited.
--
--   1. gnet_bookings: the partner's reservation number is that partner's own numbering, so it is unique per
--      partner, not across the whole table (WR-06). NULLS NOT DISTINCT keeps the old table-wide rule for rows
--      that have no partner yet (written by the webhook version that predates partner records).
--   2. gnet_intake_new: the replay answer also carries the stored booking's status, so the webhook can refuse a
--      repeated NEW for a reservation that is cancelled or finished instead of answering success (WR-03). The
--      conflict handler matches the new constraint name (the old one is kept for safety).
--
-- CREATE OR REPLACE keeps the function's signature; SECURITY DEFINER functions get PUBLIC EXECUTE by default,
-- so the REVOKE / GRANT lines are repeated.

-- == 1. reservation number: unique per partner ========================================
ALTER TABLE public.gnet_bookings
  DROP CONSTRAINT IF EXISTS gnet_bookings_gnet_res_no_key;

ALTER TABLE public.gnet_bookings
  DROP CONSTRAINT IF EXISTS gnet_bookings_partner_res_no_key;

ALTER TABLE public.gnet_bookings
  ADD CONSTRAINT gnet_bookings_partner_res_no_key UNIQUE NULLS NOT DISTINCT (partner_id, gnet_res_no);

-- == 2. gnet_intake_new: replay carries the booking status ============================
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
