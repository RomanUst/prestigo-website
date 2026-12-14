-- Migration 107: gnet_fleet_exchange_log
-- Phase 95 (plan 95-02; RECV-01, MAP-02) - storage shapes for the fleet directory, the GNet exchange log and the
-- booking test flag.
--
-- Schema FILE only - applied LIVE by the orchestrator through the Supabase MCP (plan 95-07).
-- NO WRITER EXISTS YET. Fleet screens and the ASSIGNED / vehicle push arrive in Phase 98. Exchange-log writers, the
-- test-flag filtering of stats, calendar and driver alerts, the purge command and the coverage of the exchange log by
-- the erasure functions arrive in Phase 100. The exchange log must never store Authorization headers or tokens: it has
-- no column for them and the Phase 100 writer strips them from request and response bodies.
-- Additive for old code: every new column is nullable or defaulted, every new table is deny-all, nothing is dropped.
--
-- What this file adds:
--   1. public.fleet_vehicles            make, model, colour, plate (unique), year. Named fleet_vehicles, not vehicles,
--                                       to stay distinct from drivers.vehicle_info and drivers.vehicle_plate.
--   2. driver_assignments.vehicle_id    the vehicle an assignment uses; ON DELETE SET NULL
--   3. public.gnet_exchange_log         every message exchanged with GNet, in or out
--   4. bookings.is_test                 constant default false: a metadata-only add, no table rewrite
--
-- Rules kept here: TEXT + CHECK, never ENUM; every object name is schema qualified; every table is deny-all with RLS
-- on and REVOKE ALL from anon and authenticated (migration 039 pattern); service role bypasses RLS.

-- == 1. fleet_vehicles ===============================================================
CREATE TABLE IF NOT EXISTS public.fleet_vehicles (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  make          text        NOT NULL CHECK (char_length(make) BETWEEN 1 AND 60),
  model         text        NOT NULL CHECK (char_length(model) BETWEEN 1 AND 60),
  color         text        CHECK (color IS NULL OR char_length(color) <= 40),
  plate         text        NOT NULL CHECK (char_length(plate) BETWEEN 1 AND 20),
  year          smallint    CHECK (year IS NULL OR year BETWEEN 1990 AND 2100),
  vehicle_class text        CHECK (vehicle_class IS NULL OR vehicle_class IN ('business', 'first_class', 'business_van')),
  active        boolean     NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fleet_vehicles_plate_key UNIQUE (plate)
);

-- gnet_set_updated_at() is defined in migration 104 and is shared; it is not redefined here.
DROP TRIGGER IF EXISTS fleet_vehicles_set_updated_at ON public.fleet_vehicles;
CREATE TRIGGER fleet_vehicles_set_updated_at
  BEFORE UPDATE ON public.fleet_vehicles
  FOR EACH ROW
  EXECUTE FUNCTION public.gnet_set_updated_at();

ALTER TABLE public.fleet_vehicles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fleet_vehicles_no_public_read ON public.fleet_vehicles;
CREATE POLICY fleet_vehicles_no_public_read
  ON public.fleet_vehicles FOR SELECT
  USING (false);

DROP POLICY IF EXISTS fleet_vehicles_no_public_insert ON public.fleet_vehicles;
CREATE POLICY fleet_vehicles_no_public_insert
  ON public.fleet_vehicles FOR INSERT
  WITH CHECK (false);

DROP POLICY IF EXISTS fleet_vehicles_no_public_update ON public.fleet_vehicles;
CREATE POLICY fleet_vehicles_no_public_update
  ON public.fleet_vehicles FOR UPDATE
  USING (false);

DROP POLICY IF EXISTS fleet_vehicles_no_public_delete ON public.fleet_vehicles;
CREATE POLICY fleet_vehicles_no_public_delete
  ON public.fleet_vehicles FOR DELETE
  USING (false);

REVOKE ALL ON public.fleet_vehicles FROM anon, authenticated;

-- == 2. driver_assignments.vehicle_id ================================================
ALTER TABLE public.driver_assignments
  ADD COLUMN IF NOT EXISTS vehicle_id uuid REFERENCES public.fleet_vehicles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS driver_assignments_vehicle_id_idx
  ON public.driver_assignments (vehicle_id);

-- == 3. gnet_exchange_log ============================================================
-- The booking link is SET NULL, not CASCADE: the log of what GNet sent outlives a deleted booking until the
-- Phase 100 purge command removes it.
CREATE TABLE IF NOT EXISTS public.gnet_exchange_log (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id     uuid        REFERENCES public.bookings(id) ON DELETE SET NULL,
  transaction_id text        CHECK (transaction_id IS NULL OR char_length(transaction_id) <= 200),
  direction      text        NOT NULL CHECK (direction IN ('in', 'out')),
  kind           text        NOT NULL CHECK (kind ~ '^[a-z_]{1,40}$'),
  http_status    integer,
  success        boolean,
  message        text        CHECK (message IS NULL OR char_length(message) <= 1000),
  request_body   jsonb,
  response_body  jsonb,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS gnet_exchange_log_booking_created_idx
  ON public.gnet_exchange_log (booking_id, created_at);

CREATE INDEX IF NOT EXISTS gnet_exchange_log_transaction_idx
  ON public.gnet_exchange_log (transaction_id);

ALTER TABLE public.gnet_exchange_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gnet_exchange_log_no_public_read ON public.gnet_exchange_log;
CREATE POLICY gnet_exchange_log_no_public_read
  ON public.gnet_exchange_log FOR SELECT
  USING (false);

DROP POLICY IF EXISTS gnet_exchange_log_no_public_insert ON public.gnet_exchange_log;
CREATE POLICY gnet_exchange_log_no_public_insert
  ON public.gnet_exchange_log FOR INSERT
  WITH CHECK (false);

DROP POLICY IF EXISTS gnet_exchange_log_no_public_update ON public.gnet_exchange_log;
CREATE POLICY gnet_exchange_log_no_public_update
  ON public.gnet_exchange_log FOR UPDATE
  USING (false);

DROP POLICY IF EXISTS gnet_exchange_log_no_public_delete ON public.gnet_exchange_log;
CREATE POLICY gnet_exchange_log_no_public_delete
  ON public.gnet_exchange_log FOR DELETE
  USING (false);

REVOKE ALL ON public.gnet_exchange_log FROM anon, authenticated;

-- == 4. bookings.is_test =============================================================
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;
