-- 124: a name sign for every booking (Backlog 999.15).
--
-- 1. bookings.name_sign_text: the office's own text for the sign. NULL = the default (the partner's name sign of a
--    GNet reservation, else the client's name).
-- 2. driver_assignments.sign_token: an unguessable, read-only link to the sign of that assignment. It opens the sign
--    and nothing else, so the driver can open it on a tablet without the trip link (which may write).
-- 3. An erased booking keeps no sign text: the trigger clears it whenever anonymised_at is set.
--
-- No function is replaced, no grant changes. Rollback: drop the trigger, the function, the index and the two columns.

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS name_sign_text text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bookings_name_sign_text_len') THEN
    ALTER TABLE public.bookings
      ADD CONSTRAINT bookings_name_sign_text_len
      CHECK (name_sign_text IS NULL OR char_length(name_sign_text) BETWEEN 1 AND 80);
  END IF;
END $$;

ALTER TABLE public.driver_assignments
  ADD COLUMN IF NOT EXISTS sign_token uuid NOT NULL DEFAULT gen_random_uuid();

CREATE UNIQUE INDEX IF NOT EXISTS driver_assignments_sign_token_key
  ON public.driver_assignments (sign_token);

CREATE OR REPLACE FUNCTION public.bookings_clear_name_sign_when_erased()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.anonymised_at IS NOT NULL THEN
    NEW.name_sign_text := NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.bookings_clear_name_sign_when_erased() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS bookings_clear_name_sign_when_erased ON public.bookings;
CREATE TRIGGER bookings_clear_name_sign_when_erased
  BEFORE INSERT OR UPDATE ON public.bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.bookings_clear_name_sign_when_erased();
