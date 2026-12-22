-- Migration 119: gnet_purge_exchange_log
-- Phase 100 (plans 100-03, 100-04 and 100-05; CERT-01 and CERT-02) - the database side of the exchange log's limits, of
-- GDPR erasure reaching it and of the purge of test reservations.
-- Decisions: D-20 (bodies are capped in size), D-23 (log rows are kept as long as the booking exists, no cleanup by
-- age), D-24 (erasure blanks the bodies and the message of an erased booking's log rows), A-04 and A-09.
--
-- Schema FILE only - applied LIVE by the orchestrator through the Supabase MCP (plan 100-26), with the rolled-back smoke
-- of plan 100-05 run right after. It is applied after 116, 117 and 118. "119" is a working number, checked again at
-- apply time.
-- Additive for the deployed code: the log table is still empty, so its constraints and index are instant. 104-118 are
-- not edited.
--
-- What this file adds:
--   1. gnet_exchange_log_request_body_size_check and gnet_exchange_log_response_body_size_check, and the index
--      gnet_exchange_log_created_idx for the log tab
--
-- Rules kept here: TEXT + CHECK, never ENUM; every object name is schema qualified; SECURITY DEFINER functions set an
-- empty search_path and are never executable by PUBLIC, anon or authenticated (REVOKE after every CREATE OR REPLACE: a
-- re-created definer function gets PUBLIC EXECUTE again). The deny-all policies migration 107 put on the log table stay
-- as they are.

-- == 1. gnet_exchange_log: size caps and the time index ===============================================================
-- D-20: the database has its own cap because the request size guard of the route trusts a header and passes a request
-- without it. The writer therefore measures the body itself (plan 100-06), and the table refuses anything larger
-- whatever the writer does.
-- The CHECK below is the limit. The writer's cap of 64000 bytes of compact JSON makes hitting it rare, not impossible:
-- the jsonb text form adds a space after every colon and comma, and a number such as 1e308 is stored with all its
-- digits. A row the CHECK refuses is simply not stored, which D-21 accepts.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
     WHERE c.conname = 'gnet_exchange_log_request_body_size_check'
       AND c.conrelid = 'public.gnet_exchange_log'::regclass
  ) THEN
    ALTER TABLE public.gnet_exchange_log
      ADD CONSTRAINT gnet_exchange_log_request_body_size_check
      CHECK (request_body IS NULL OR octet_length(request_body::text) <= 131072);
  END IF;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
     WHERE c.conname = 'gnet_exchange_log_response_body_size_check'
       AND c.conrelid = 'public.gnet_exchange_log'::regclass
  ) THEN
    ALTER TABLE public.gnet_exchange_log
      ADD CONSTRAINT gnet_exchange_log_response_body_size_check
      CHECK (response_body IS NULL OR octet_length(response_body::text) <= 131072);
  END IF;
END
$$;

-- The log tab lists exchanges by time, with or without a booking.
CREATE INDEX IF NOT EXISTS gnet_exchange_log_created_idx
  ON public.gnet_exchange_log (created_at DESC, id DESC);
