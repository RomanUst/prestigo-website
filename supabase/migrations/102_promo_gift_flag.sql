-- 102: promo code shown in the website holiday gift (components/HolidayGift.tsx).
-- The admin picks at most one promo code to reveal from the gift hanging on the
-- header; /api/holiday-gift returns it only while it is active and unexpired.
alter table public.promo_codes
  add column if not exists show_in_gift boolean not null default false;

-- At most one gift code at a time.
create unique index if not exists promo_codes_one_gift_idx
  on public.promo_codes (show_in_gift)
  where show_in_gift;
