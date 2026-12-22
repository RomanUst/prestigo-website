-- Migration 118: gnet_test_flag
-- Phase 100 (plans 100-01 and 100-02; CERT-01) - the database side of the test flag: a reservation of a test sender is
-- stamped at intake, the office switch marks the existing ones, and a real driver cannot be put on a test trip.
-- Decisions: D-01 (the stored truth is bookings.is_test), D-02 (the source is the sender, stamped in the intake
-- transaction), D-03 (the office switches a sender; ON marks its reservations, OFF never un-marks), D-08 and D-09 (a
-- test trip takes a test driver only, a real trip never does), D-16 (evidence hold per sender, on by default), A-09 and
-- A-10 (two new migrations; the stamp is a trigger).
--
-- Schema FILE only - applied LIVE by the orchestrator through the Supabase MCP (plan 100-26), with the rolled-back smoke
-- of plan 100-02 run right after. Applied after 116 and 117. "118" is a working number, checked again at apply time.
-- Additive for the deployed code: new columns with constant defaults, new functions and new triggers. 104-117 are not
-- edited.
--
-- What this file adds:
--   1. drivers.is_test                              the "Test driver" mark
--   2. gnet_partners.evidence_hold                  on by default; plus who switched the sender last and when
--      (test_changed_at, test_changed_by)
--   3. public.gnet_stamp_test_booking()             trigger gnet_bookings_stamp_test: the intake stamp
--
-- Rules kept here: TEXT + CHECK, never ENUM; every object name is schema qualified; SECURITY DEFINER functions set an
-- empty search_path and are never executable by PUBLIC, anon or authenticated (REVOKE after every CREATE OR REPLACE: a
-- re-created definer function gets PUBLIC EXECUTE again). No statement of this file sets bookings.is_test to false.

-- == 1. drivers.is_test ===============================================================================================
-- D-08: a test reservation takes only a driver that carries this mark; section 6 enforces it.
ALTER TABLE public.drivers
  ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;

-- == 2. gnet_partners: evidence hold and the trace of the switch ======================================================
-- D-16: evidence_hold is on by default, for every partner that exists and every partner that arrives later. Nothing in
-- Phase 100 turns it off; the release belongs to Phase 102, after GNet's sign-off.
-- test_changed_at and test_changed_by record who switched the sender last and when. They are the trace of the switch and
-- are read by nobody in this phase, so they stay out of every select.
ALTER TABLE public.gnet_partners
  ADD COLUMN IF NOT EXISTS evidence_hold boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS test_changed_at timestamptz,
  ADD COLUMN IF NOT EXISTS test_changed_by uuid;

-- == 3. gnet_stamp_test_booking: the intake stamp =====================================================================
-- D-02 and A-10. A trigger on the gnet_bookings insert, not a new version of the intake function: the intake transaction
-- is the transaction of that insert, for a NEW and for an UPDATE taken as a NEW, and a replay inserts nothing.
-- The flag is read under its own FOR KEY SHARE lock on the partner row. The foreign-key lock of the insert is taken by
-- another AFTER ROW trigger, and which of the two fires first depends only on their names. FOR KEY SHARE conflicts with
-- the FOR UPDATE of the switch (section 5) and with nothing else an intake does, so the stamp waits for a switch in
-- flight and then reads the committed flag.
-- The UPDATE touches bookings.is_test, a column no existing trigger watches: it fires no calendar, CRM, lead or status
-- trigger.
CREATE OR REPLACE FUNCTION public.gnet_stamp_test_booking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_is_test boolean;
BEGIN
  SELECT p.is_test INTO v_is_test
    FROM public.gnet_partners p
   WHERE p.id = NEW.partner_id
     FOR KEY SHARE;

  IF v_is_test THEN
    UPDATE public.bookings b
       SET is_test = true
     WHERE b.id = NEW.booking_id
       AND b.is_test = false;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_stamp_test_booking() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS gnet_bookings_stamp_test ON public.gnet_bookings;
CREATE TRIGGER gnet_bookings_stamp_test
  AFTER INSERT ON public.gnet_bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.gnet_stamp_test_booking();
