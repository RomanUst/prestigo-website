-- Migration 103: gnet_bookings.agreed_amount_eur
-- The price agreed with the GNet partner, with cents (bookings.amount_eur is an integer).
-- Set by the office in the admin; sent to GNet as totalAmount from CONFIRMED on (lib/gnet-push.ts).
-- NULL = nothing agreed by hand; the push then falls back to bookings.amount_eur.

ALTER TABLE public.gnet_bookings
  ADD COLUMN IF NOT EXISTS agreed_amount_eur numeric(10,2)
  CHECK (agreed_amount_eur IS NULL OR agreed_amount_eur > 0);
