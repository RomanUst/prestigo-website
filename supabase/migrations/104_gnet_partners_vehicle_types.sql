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

-- == 4. gnet_vehicle_types (MAP-02) ==================================================
-- The admin-managed vehicle map (D-06). is_exact false marks a substitution: the booking is still created, the office
-- sees which class stands in for the type that was asked for (D-08).
CREATE TABLE IF NOT EXISTS public.gnet_vehicle_types (
  gnet_type     text        PRIMARY KEY CHECK (gnet_type ~ '^[A-Z0-9_]{1,50}$'),
  vehicle_class text        NOT NULL CHECK (vehicle_class IN ('business', 'first_class', 'business_van')),
  is_exact      boolean     NOT NULL DEFAULT false,
  note          text        CHECK (note IS NULL OR char_length(note) <= 200),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS gnet_vehicle_types_set_updated_at ON public.gnet_vehicle_types;
CREATE TRIGGER gnet_vehicle_types_set_updated_at
  BEFORE UPDATE ON public.gnet_vehicle_types
  FOR EACH ROW
  EXECUTE FUNCTION public.gnet_set_updated_at();

ALTER TABLE public.gnet_vehicle_types ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gnet_vehicle_types_no_public_read ON public.gnet_vehicle_types;
CREATE POLICY gnet_vehicle_types_no_public_read
  ON public.gnet_vehicle_types FOR SELECT
  USING (false);

DROP POLICY IF EXISTS gnet_vehicle_types_no_public_insert ON public.gnet_vehicle_types;
CREATE POLICY gnet_vehicle_types_no_public_insert
  ON public.gnet_vehicle_types FOR INSERT
  WITH CHECK (false);

DROP POLICY IF EXISTS gnet_vehicle_types_no_public_update ON public.gnet_vehicle_types;
CREATE POLICY gnet_vehicle_types_no_public_update
  ON public.gnet_vehicle_types FOR UPDATE
  USING (false);

DROP POLICY IF EXISTS gnet_vehicle_types_no_public_delete ON public.gnet_vehicle_types;
CREATE POLICY gnet_vehicle_types_no_public_delete
  ON public.gnet_vehicle_types FOR DELETE
  USING (false);

REVOKE ALL ON public.gnet_vehicle_types FROM anon, authenticated;

-- The 12 rows of the code map this table replaces. The three exact codes are our own classes; the other nine are the
-- nearest class for a GNet code we do not run (D-08). ON CONFLICT keeps a re-run from touching an admin's edits.
INSERT INTO public.gnet_vehicle_types (gnet_type, vehicle_class, is_exact) VALUES
  ('SEDAN',            'business',     true),
  ('SEDAN_LUX',        'first_class',  true),
  ('VAN_MINI_LUXURY',  'business_van', true),
  ('SEDAN_CORP',       'business',     false),
  ('SEDAN_HYBRID',     'business',     false),
  ('SEDAN_ECONOMY',    'business',     false),
  ('VAN_MINI',         'business_van', false),
  ('VAN_MINI_ECONOMY', 'business_van', false),
  ('VAN_CORP',         'business_van', false),
  ('SUV',              'business_van', false),
  ('SUV_LUX',          'business_van', false),
  ('SUV_CORP',         'business_van', false)
ON CONFLICT (gnet_type) DO NOTHING;

-- == 5. Backfill (D-04, D-13) ========================================================
-- Idempotent: every statement only touches rows that are still unlinked or NULL, so a re-run changes nothing.
-- Backfilled partners are 'reviewed' (the office already works these accounts) and carry no email.

-- (1) One partner per distinct, well-formed account number found in the stored payloads.
INSERT INTO public.gnet_partners (account_number, name, review_state, source)
SELECT DISTINCT ON (s.acct) s.acct, left(COALESCE(s.nm, s.acct), 200), 'reviewed', 'migration'
FROM (
  SELECT btrim(g.raw_payload -> 'account' ->> 'accountNumber')               AS acct,
         NULLIF(btrim(g.raw_payload -> 'account' ->> 'accountName'), '')      AS nm,
         g.created_at                                                         AS created_at
  FROM public.gnet_bookings g
) s
WHERE s.acct <> ''
  AND char_length(s.acct) <= 100
  AND s.acct !~ '[\r\n]'
ORDER BY s.acct, s.created_at
ON CONFLICT (account_number) WHERE account_number IS NOT NULL DO NOTHING;

-- (2) Link each unlinked row to the partner of its trimmed account number.
UPDATE public.gnet_bookings gb
   SET partner_id = p.id, account_number = p.account_number
  FROM public.gnet_partners p
 WHERE p.account_number = btrim(gb.raw_payload -> 'account' ->> 'accountNumber')
   AND gb.partner_id IS NULL;

-- (3) Everything still unlinked (no account, or a malformed one) goes to the service record.
UPDATE public.gnet_bookings
   SET partner_id = (SELECT id FROM public.gnet_partners WHERE account_number IS NULL)
 WHERE partner_id IS NULL;

-- (4) Requested type from the stored payload, class and exactness from the vehicle-type table.
UPDATE public.gnet_bookings gb
   SET requested_vehicle_type = t.req,
       mapped_vehicle_class   = vt.vehicle_class,
       mapping_exact          = vt.is_exact
  FROM (
    SELECT g.id, upper(btrim(g.raw_payload ->> 'preferredVehicleType')) AS req
    FROM public.gnet_bookings g
  ) t
  LEFT JOIN public.gnet_vehicle_types vt ON vt.gnet_type = t.req
 WHERE gb.requested_vehicle_type IS NULL
   AND gb.id = t.id
   AND t.req ~ '^[A-Z0-9_]{1,50}$';

-- (5) Old rows were always read as Prague wall-clock time.
UPDATE public.gnet_bookings
   SET pickup_tz = 'Europe/Prague', pickup_tz_source = 'default'
 WHERE pickup_tz IS NULL;

-- (6) Old rows were priced inline by the route, so their price state is finished.
UPDATE public.gnet_bookings
   SET price_calc_state = 'done'
 WHERE price_calc_state IS NULL;
