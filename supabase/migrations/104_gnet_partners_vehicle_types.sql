-- Migration 104: gnet_partners_vehicle_types
-- Phase 95 (plan 95-01; RECV-01, RECV-02, MAP-01, MAP-02) - reliable GNet intake and partner mapping.
--
-- Schema FILE only - applied LIVE by the orchestrator through the Supabase MCP BEFORE the Farm In route that calls
-- the migration 105 functions ships (plan 95-07).
-- Additive for old code: every new column is nullable or defaulted, every new table is deny-all, nothing is dropped or
-- narrowed. The still-deployed route keeps inserting gnet_bookings rows without the snapshot columns between the
-- migration and the deploy; those rows keep partner_id NULL until the backfill below (or a later re-run) links them.
--
-- What this file adds:
--   1. public.gnet_partners         one row per GNet account number, plus ONE service record "GNet - no account"
--                                   whose account_number is NULL (D-04, D-05). review_state to_review marks a partner the
--                                   office has not looked at yet (D-01, D-03). is_test is read by Phase 100.
--   2. gnet_bookings snapshot       partner_id, account_number, requester_id, requested_vehicle_type,
--      columns                      mapped_vehicle_class, mapping_exact, pickup_tz, pickup_tz_source, price_calc_state.
--                                   price_calc_state has NO default: old-code rows stay NULL, the intake RPC writes 'pending'.
--   3. public.gnet_vehicle_types    admin-managed vehicle map seeded with the 12 rows of the retired code map (D-06, D-08).
--   4. backfill                     every existing gnet_bookings row gets a partner, a requested type, a timezone and a
--                                   finished price state (D-04, D-13). Idempotent: every statement guards on NULL.
--
-- Rules kept here: TEXT + CHECK, never ENUM; every object name is schema qualified; every table is deny-all with RLS
-- on and REVOKE ALL from anon and authenticated (migration 039 pattern); service role bypasses RLS.

-- == 1. updated_at maintenance (064 convention) =====================================
CREATE OR REPLACE FUNCTION public.gnet_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- == 2. gnet_partners ================================================================
CREATE TABLE IF NOT EXISTS public.gnet_partners (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  account_number text        CHECK (
    account_number IS NULL
    OR (char_length(account_number) BETWEEN 1 AND 100 AND account_number !~ '[\r\n]')
  ),
  name           text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  contact_name   text        CHECK (contact_name IS NULL OR char_length(contact_name) <= 200),
  contact_email  text        CHECK (contact_email IS NULL OR char_length(contact_email) <= 200),
  contact_phone  text        CHECK (contact_phone IS NULL OR char_length(contact_phone) <= 50),
  note           text        CHECK (note IS NULL OR char_length(note) <= 1000),
  review_state   text        NOT NULL DEFAULT 'to_review'
                             CHECK (review_state IN ('to_review', 'reviewed')),
  source         text        NOT NULL
                             CHECK (source IN ('auto', 'admin', 'migration')),
  is_test        boolean     NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- One partner per account number; any number of rows may have no account number in SQL terms, so the
-- second index caps the NULL group at exactly one (the service record).
CREATE UNIQUE INDEX IF NOT EXISTS gnet_partners_account_number_key
  ON public.gnet_partners (account_number)
  WHERE account_number IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS gnet_partners_single_service_record
  ON public.gnet_partners ((true))
  WHERE account_number IS NULL;

DROP TRIGGER IF EXISTS gnet_partners_set_updated_at ON public.gnet_partners;
CREATE TRIGGER gnet_partners_set_updated_at
  BEFORE UPDATE ON public.gnet_partners
  FOR EACH ROW
  EXECUTE FUNCTION public.gnet_set_updated_at();

ALTER TABLE public.gnet_partners ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gnet_partners_no_public_read ON public.gnet_partners;
CREATE POLICY gnet_partners_no_public_read
  ON public.gnet_partners FOR SELECT
  USING (false);

DROP POLICY IF EXISTS gnet_partners_no_public_insert ON public.gnet_partners;
CREATE POLICY gnet_partners_no_public_insert
  ON public.gnet_partners FOR INSERT
  WITH CHECK (false);

DROP POLICY IF EXISTS gnet_partners_no_public_update ON public.gnet_partners;
CREATE POLICY gnet_partners_no_public_update
  ON public.gnet_partners FOR UPDATE
  USING (false);

DROP POLICY IF EXISTS gnet_partners_no_public_delete ON public.gnet_partners;
CREATE POLICY gnet_partners_no_public_delete
  ON public.gnet_partners FOR DELETE
  USING (false);

REVOKE ALL ON public.gnet_partners FROM anon, authenticated;

-- The service record for bookings that arrive without an account number (D-04). Guarded, so a re-run inserts nothing.
INSERT INTO public.gnet_partners (account_number, name, review_state, source)
SELECT NULL, 'GNet - no account', 'reviewed', 'migration'
WHERE NOT EXISTS (
  SELECT 1 FROM public.gnet_partners WHERE account_number IS NULL
);

-- == 3. gnet_bookings snapshot columns ===============================================
-- What the partner asked for and how it was resolved, frozen on the booking row at intake (D-08, D-13).
ALTER TABLE public.gnet_bookings
  ADD COLUMN IF NOT EXISTS partner_id uuid REFERENCES public.gnet_partners(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS account_number text CHECK (
    account_number IS NULL
    OR (char_length(account_number) BETWEEN 1 AND 100 AND account_number !~ '[\r\n]')
  ),
  ADD COLUMN IF NOT EXISTS requester_id text CHECK (requester_id IS NULL OR char_length(requester_id) <= 200),
  ADD COLUMN IF NOT EXISTS requested_vehicle_type text CHECK (
    requested_vehicle_type IS NULL OR requested_vehicle_type ~ '^[A-Z0-9_]{1,50}$'
  ),
  ADD COLUMN IF NOT EXISTS mapped_vehicle_class text CHECK (
    mapped_vehicle_class IS NULL OR mapped_vehicle_class IN ('business', 'first_class', 'business_van')
  ),
  ADD COLUMN IF NOT EXISTS mapping_exact boolean,
  ADD COLUMN IF NOT EXISTS pickup_tz text CHECK (
    pickup_tz IS NULL OR pickup_tz ~ '^[A-Za-z0-9_+/-]{1,64}$'
  ),
  ADD COLUMN IF NOT EXISTS pickup_tz_source text CHECK (
    pickup_tz_source IS NULL OR pickup_tz_source IN ('coordinates', 'airport', 'country', 'default')
  ),
  ADD COLUMN IF NOT EXISTS price_calc_state text CHECK (price_calc_state IN ('pending', 'done', 'failed'));

CREATE INDEX IF NOT EXISTS gnet_bookings_partner_id_idx
  ON public.gnet_bookings (partner_id);
