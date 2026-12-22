-- 112: booking_change_requests (a manage-link change request on its way to Chatwoot)
--
-- A client asks for a change from the secret manage link (Phase 89, D-01). The request used to reach the operator as
-- one e-mail to MANAGER_EMAIL. It now becomes a conversation in the Chatwoot "Email info@" inbox, so the operator
-- answers the client from Chatwoot. Chatwoot is reachable only from the QStash-invoked dispatcher, and outbox rows
-- carry ids only, so the client's words need a short stop here.
--
-- Retention (this narrows T-89-53, it does not drop it): `message` is set to NULL as soon as the request is delivered
-- (to Chatwoot, or to the operator by e-mail when Chatwoot is unavailable). What stays is ids and timestamps. A row
-- goes away with its booking (ON DELETE CASCADE). The message never reaches the payment ledger, the booking or a log.
--
-- `dedup_key` = '<booking id>:<10-minute bucket>:<message hash>': a double click or a retry of the same text stores
-- one row (the second insert hits the unique key and is answered as a success).
--
-- Service-role only: RLS enabled with a deny-all policy, privileges revoked from anon / authenticated.

CREATE TABLE IF NOT EXISTS public.booking_change_requests (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id   uuid        NOT NULL REFERENCES public.bookings (id) ON DELETE CASCADE,
  dedup_key    text        NOT NULL UNIQUE CHECK (char_length(dedup_key) BETWEEN 1 AND 120),
  message      text        CHECK (message IS NULL OR char_length(message) <= 1000),
  created_at   timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);

CREATE INDEX IF NOT EXISTS booking_change_requests_booking_id_idx
  ON public.booking_change_requests (booking_id);

REVOKE ALL ON public.booking_change_requests FROM anon, authenticated;

ALTER TABLE public.booking_change_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS booking_change_requests_no_public_read ON public.booking_change_requests;
CREATE POLICY booking_change_requests_no_public_read
  ON public.booking_change_requests FOR SELECT
  USING (false);
