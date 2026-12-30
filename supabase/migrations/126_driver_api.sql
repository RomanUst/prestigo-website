-- Migration 126: driver_api
-- Phase 104 (plans 104-03 and 104-05; API-01, API-02) - what the driver app's API needs in the database.
--
-- Schema FILE only - applied to staging by plan 104-13 and to production by plan 104-15, before the code is deployed.
-- Additive for the deployed code: three new columns on driver_sessions, each with a default or nullable, so the web
-- cabinet keeps inserting and reading its sessions as it does today.
--
-- What this file adds:
--   1. public.driver_sessions   client ('web' or 'app'), app_version, last_seen_at
--
-- The app gets no session table of its own: disable and sign-out end web and app sessions with the code that exists.
--
-- Rules kept here: TEXT + CHECK, never ENUM; every object name is schema qualified.

-- == 1. which kind of client holds the session =========================================================================
--   client         'web' (the cabinet cookie) or 'app' (the bearer token)
--   app_version    version of the app that used the session last, for the update prompt only
--   last_seen_at   when the app's session was last extended (sliding expiry); it serves session validity only
ALTER TABLE public.driver_sessions
  ADD COLUMN IF NOT EXISTS client text NOT NULL DEFAULT 'web',
  ADD COLUMN IF NOT EXISTS app_version text,
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;

ALTER TABLE public.driver_sessions DROP CONSTRAINT IF EXISTS driver_sessions_client_check;
ALTER TABLE public.driver_sessions
  ADD CONSTRAINT driver_sessions_client_check
  CHECK (client IN ('web', 'app'));

ALTER TABLE public.driver_sessions DROP CONSTRAINT IF EXISTS driver_sessions_app_version_check;
ALTER TABLE public.driver_sessions
  ADD CONSTRAINT driver_sessions_app_version_check
  CHECK (app_version IS NULL OR app_version ~ '^[0-9.]{1,20}$');
