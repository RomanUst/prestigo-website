-- Migration 106: gnet_reservation_content
-- Phase 95 (plan 95-02; RECV-01, MAP-02) - storage shapes for the reservation content a GNet partner sends:
-- several passengers, structured pickup / drop-off address parts, per-field notes and address parts on stops.
--
-- Schema FILE only - applied LIVE by the orchestrator through the Supabase MCP (plan 95-07).
-- NO WRITER EXISTS YET. Passenger, location-part and note writers, and the extension of the erasure functions
-- (erasure_anonymise_person and friends, which must cover these three PII tables), arrive in Phase 96. Until then the
-- tables stay empty and nothing reads them.
-- Additive for old code: every new table is deny-all, no new column is NOT NULL without a default, nothing is dropped
-- (the one replaced CHECK on booking_stops.position is only widened from 1..5 to 1..20).
--
-- What this file adds:
--   1. public.booking_passengers      several passengers per booking, ordered by position, phones as a jsonb array
--   2. public.booking_location_parts  pickup and drop-off address parts, airport code, airline, flight number
--   3. public.booking_notes           one note per scope: trip, pickup, dropoff, stop, name_sign, driver, affiliate
--   4. public.booking_stops           address-part columns and a note added to the existing table (no second stops
--                                     table); position widened to 1..20 to match the Farm In payload cap.
--                                     Partner stops are written with free_minutes 0: partner trips take no waiting fee.
--
-- Rules kept here: TEXT + CHECK, never ENUM; every object name is schema qualified; every table is deny-all with RLS
-- on and REVOKE ALL from anon and authenticated (migration 039 pattern); service role bypasses RLS.

-- == 1. booking_passengers ===========================================================
CREATE TABLE IF NOT EXISTS public.booking_passengers (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id  uuid        NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  position    smallint    NOT NULL CHECK (position BETWEEN 1 AND 50),
  first_name  text        CHECK (first_name IS NULL OR char_length(first_name) <= 100),
  middle_name text        CHECK (middle_name IS NULL OR char_length(middle_name) <= 100),
  last_name   text        CHECK (last_name IS NULL OR char_length(last_name) <= 100),
  email       text        CHECK (email IS NULL OR char_length(email) <= 200),
  phone       text        CHECK (phone IS NULL OR char_length(phone) <= 50),
  phones      jsonb       NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(phones) = 'array'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_passengers_booking_position_key UNIQUE (booking_id, position)
);

CREATE INDEX IF NOT EXISTS booking_passengers_booking_id_idx
  ON public.booking_passengers (booking_id);

ALTER TABLE public.booking_passengers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS booking_passengers_no_public_read ON public.booking_passengers;
CREATE POLICY booking_passengers_no_public_read
  ON public.booking_passengers FOR SELECT
  USING (false);

DROP POLICY IF EXISTS booking_passengers_no_public_insert ON public.booking_passengers;
CREATE POLICY booking_passengers_no_public_insert
  ON public.booking_passengers FOR INSERT
  WITH CHECK (false);

DROP POLICY IF EXISTS booking_passengers_no_public_update ON public.booking_passengers;
CREATE POLICY booking_passengers_no_public_update
  ON public.booking_passengers FOR UPDATE
  USING (false);

DROP POLICY IF EXISTS booking_passengers_no_public_delete ON public.booking_passengers;
CREATE POLICY booking_passengers_no_public_delete
  ON public.booking_passengers FOR DELETE
  USING (false);

REVOKE ALL ON public.booking_passengers FROM anon, authenticated;

-- == 2. booking_location_parts =======================================================
CREATE TABLE IF NOT EXISTS public.booking_location_parts (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id    uuid        NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  role          text        NOT NULL CHECK (role IN ('pickup', 'dropoff')),
  line          text        CHECK (line IS NULL OR char_length(line) <= 500),
  city          text        CHECK (city IS NULL OR char_length(city) <= 200),
  state         text        CHECK (state IS NULL OR char_length(state) <= 200),
  postcode      text        CHECK (postcode IS NULL OR char_length(postcode) <= 40),
  country       text        CHECK (country IS NULL OR char_length(country) <= 100),
  airport_iata  text        CHECK (airport_iata IS NULL OR airport_iata ~ '^[A-Z]{3}$'),
  airline_code  text        CHECK (airline_code IS NULL OR char_length(airline_code) <= 10),
  flight_number text        CHECK (flight_number IS NULL OR char_length(flight_number) <= 20),
  landmark      text        CHECK (landmark IS NULL OR char_length(landmark) <= 500),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_location_parts_booking_role_key UNIQUE (booking_id, role)
);

CREATE INDEX IF NOT EXISTS booking_location_parts_booking_id_idx
  ON public.booking_location_parts (booking_id);

ALTER TABLE public.booking_location_parts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS booking_location_parts_no_public_read ON public.booking_location_parts;
CREATE POLICY booking_location_parts_no_public_read
  ON public.booking_location_parts FOR SELECT
  USING (false);

DROP POLICY IF EXISTS booking_location_parts_no_public_insert ON public.booking_location_parts;
CREATE POLICY booking_location_parts_no_public_insert
  ON public.booking_location_parts FOR INSERT
  WITH CHECK (false);

DROP POLICY IF EXISTS booking_location_parts_no_public_update ON public.booking_location_parts;
CREATE POLICY booking_location_parts_no_public_update
  ON public.booking_location_parts FOR UPDATE
  USING (false);

DROP POLICY IF EXISTS booking_location_parts_no_public_delete ON public.booking_location_parts;
CREATE POLICY booking_location_parts_no_public_delete
  ON public.booking_location_parts FOR DELETE
  USING (false);

REVOKE ALL ON public.booking_location_parts FROM anon, authenticated;

-- == 3. booking_notes ================================================================
-- One row per (booking, scope); a stop note also carries the stop position, any other scope must not.
CREATE TABLE IF NOT EXISTS public.booking_notes (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id    uuid        NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  scope         text        NOT NULL CHECK (scope IN ('trip', 'pickup', 'dropoff', 'stop', 'name_sign', 'driver', 'affiliate')),
  stop_position smallint    CHECK (stop_position IS NULL OR stop_position BETWEEN 1 AND 20),
  body          text        NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_notes_scope_position_check CHECK ((scope = 'stop') = (stop_position IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS booking_notes_scope_key
  ON public.booking_notes (booking_id, scope, COALESCE(stop_position, 0));

CREATE INDEX IF NOT EXISTS booking_notes_booking_id_idx
  ON public.booking_notes (booking_id);

ALTER TABLE public.booking_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS booking_notes_no_public_read ON public.booking_notes;
CREATE POLICY booking_notes_no_public_read
  ON public.booking_notes FOR SELECT
  USING (false);

DROP POLICY IF EXISTS booking_notes_no_public_insert ON public.booking_notes;
CREATE POLICY booking_notes_no_public_insert
  ON public.booking_notes FOR INSERT
  WITH CHECK (false);

DROP POLICY IF EXISTS booking_notes_no_public_update ON public.booking_notes;
CREATE POLICY booking_notes_no_public_update
  ON public.booking_notes FOR UPDATE
  USING (false);

DROP POLICY IF EXISTS booking_notes_no_public_delete ON public.booking_notes;
CREATE POLICY booking_notes_no_public_delete
  ON public.booking_notes FOR DELETE
  USING (false);

REVOKE ALL ON public.booking_notes FROM anon, authenticated;

-- == 4. booking_stops: address parts, note, wider position ===========================
ALTER TABLE public.booking_stops
  ADD COLUMN IF NOT EXISTS line          text CHECK (line IS NULL OR char_length(line) <= 500),
  ADD COLUMN IF NOT EXISTS city          text CHECK (city IS NULL OR char_length(city) <= 200),
  ADD COLUMN IF NOT EXISTS state         text CHECK (state IS NULL OR char_length(state) <= 200),
  ADD COLUMN IF NOT EXISTS postcode      text CHECK (postcode IS NULL OR char_length(postcode) <= 40),
  ADD COLUMN IF NOT EXISTS country       text CHECK (country IS NULL OR char_length(country) <= 100),
  ADD COLUMN IF NOT EXISTS airport_iata  text CHECK (airport_iata IS NULL OR airport_iata ~ '^[A-Z]{3}$'),
  ADD COLUMN IF NOT EXISTS airline_code  text CHECK (airline_code IS NULL OR char_length(airline_code) <= 10),
  ADD COLUMN IF NOT EXISTS flight_number text CHECK (flight_number IS NULL OR char_length(flight_number) <= 20),
  ADD COLUMN IF NOT EXISTS landmark      text CHECK (landmark IS NULL OR char_length(landmark) <= 500),
  ADD COLUMN IF NOT EXISTS note          text CHECK (note IS NULL OR char_length(note) <= 2000);

-- The inline CHECK in migration 089 got the default name booking_stops_position_check (plan 95-07 confirms it live
-- before applying). Replace it with 1..20 so a Farm In payload with up to 20 stops fits.
ALTER TABLE public.booking_stops
  DROP CONSTRAINT IF EXISTS booking_stops_position_check;
ALTER TABLE public.booking_stops
  ADD CONSTRAINT booking_stops_position_check
  CHECK (position BETWEEN 1 AND 20);
