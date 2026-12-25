-- 125: invoices issued from the admin (Backlog 999.13).
--
-- 1. invoice_settings: the seller block printed on every invoice (one row, edited in the admin).
-- 2. invoice_counters: the last number of each year of the site series (P2026-0001, ...).
-- 3. invoices + invoice_lines: an issued invoice is a frozen document: its seller block, buyer block, lines, VAT per
--    line and totals are stored as issued and never recomputed. The PDF is stored beside it (bytea), like quote_documents.
-- 4. invoice_issue(payload, operator): takes the next number of the year and writes the invoice and its lines in ONE
--    transaction, so the series has no gap; it also puts the number on the bookings the lines name (only where none is set).
--
-- Rules:
--  - A line points at a booking by `source_ref` (no foreign key) and keeps the booking reference as text. An invoice is
--    a tax document and outlives the booking row; the GNet test purge (migration 122) therefore sees no new dependent.
--  - Money is integer minor units; a line stores the total the client pays, the VAT rate the office chose, and the base
--    and VAT taken out of that total.
--  - Admin only: RLS on with no policy, nothing granted to anon or authenticated; the function runs for service_role.
--
-- Rollback: drop function invoice_issue, tables invoice_lines, invoices, invoice_counters, invoice_settings.

CREATE TABLE IF NOT EXISTS public.invoice_settings (
  id                smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  seller_name       text NOT NULL DEFAULT '',
  seller_address    text NOT NULL DEFAULT '',
  seller_company_id text NOT NULL DEFAULT '',
  seller_vat_id     text NOT NULL DEFAULT '',
  bank_name         text NOT NULL DEFAULT '',
  bank_account      text NOT NULL DEFAULT '',
  iban              text NOT NULL DEFAULT '',
  swift             text NOT NULL DEFAULT '',
  due_days          integer NOT NULL DEFAULT 14 CHECK (due_days BETWEEN 0 AND 120),
  footer_note       text NOT NULL DEFAULT '',
  updated_at        timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.invoice_settings (id, seller_name, seller_address, seller_company_id)
VALUES (1, 'chelautotrans s.r.o.', E'Spojovací 685\n267 16 Vysoký Újezd\nCzech Republic', '05650801')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.invoice_counters (
  series_year integer PRIMARY KEY CHECK (series_year BETWEEN 2020 AND 2100),
  last_no     integer NOT NULL DEFAULT 0 CHECK (last_no >= 0)
);

CREATE TABLE IF NOT EXISTS public.invoices (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number           text NOT NULL UNIQUE,
  series_year      integer NOT NULL,
  series_no        integer NOT NULL CHECK (series_no > 0),
  issue_date       date NOT NULL,
  supply_date      date NOT NULL,
  due_date         date NOT NULL,
  currency         text NOT NULL CHECK (currency IN ('eur', 'czk')),
  payment_status   text NOT NULL CHECK (payment_status IN ('paid', 'unpaid')),
  seller           jsonb NOT NULL,
  buyer_name       text NOT NULL CHECK (char_length(buyer_name) BETWEEN 1 AND 200),
  buyer_address    text NOT NULL DEFAULT '',
  buyer_company_id text NOT NULL DEFAULT '',
  buyer_vat_id     text NOT NULL DEFAULT '',
  buyer_email      text NOT NULL DEFAULT '',
  note             text NOT NULL DEFAULT '',
  total_minor      bigint NOT NULL CHECK (total_minor >= 0),
  base_minor       bigint NOT NULL CHECK (base_minor >= 0),
  vat_minor        bigint NOT NULL CHECK (vat_minor >= 0),
  pdf              bytea,
  pdf_sha256       text,
  sent_at          timestamptz,
  sent_to          text,
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (series_year, series_no),
  CHECK (base_minor + vat_minor = total_minor)
);

CREATE TABLE IF NOT EXISTS public.invoice_lines (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id        uuid NOT NULL REFERENCES public.invoices (id) ON DELETE RESTRICT,
  position          integer NOT NULL CHECK (position BETWEEN 1 AND 100),
  description       text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 500),
  booking_reference text,
  source_ref        uuid,
  total_minor       bigint NOT NULL CHECK (total_minor >= 0),
  vat_rate          numeric(5, 2) NOT NULL CHECK (vat_rate >= 0 AND vat_rate <= 50),
  base_minor        bigint NOT NULL CHECK (base_minor >= 0),
  vat_minor         bigint NOT NULL CHECK (vat_minor >= 0),
  UNIQUE (invoice_id, position),
  CHECK (base_minor + vat_minor = total_minor)
);

CREATE INDEX IF NOT EXISTS invoices_created_at_idx ON public.invoices (created_at DESC);
CREATE INDEX IF NOT EXISTS invoice_lines_source_ref_idx ON public.invoice_lines (source_ref) WHERE source_ref IS NOT NULL;

ALTER TABLE public.invoice_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_lines    ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_settings, public.invoice_counters, public.invoices, public.invoice_lines FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.invoice_issue(p_payload jsonb, p_operator uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_issue   date := (p_payload->>'issue_date')::date;
  v_year    integer := extract(year FROM v_issue)::integer;
  v_no      integer;
  v_number  text;
  v_id      uuid;
  v_line    jsonb;
  v_pos     integer := 0;
  v_count   integer := jsonb_array_length(coalesce(p_payload->'lines', '[]'::jsonb));
BEGIN
  IF v_count < 1 OR v_count > 100 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'bad_lines');
  END IF;

  -- The next number of the year, taken under the row lock of that year: two issues at once queue here.
  INSERT INTO public.invoice_counters AS c (series_year, last_no)
  VALUES (v_year, 1)
  ON CONFLICT (series_year) DO UPDATE SET last_no = c.last_no + 1
  RETURNING c.last_no INTO v_no;

  v_number := 'P' || v_year::text || '-' || lpad(v_no::text, 4, '0');

  INSERT INTO public.invoices (
    number, series_year, series_no, issue_date, supply_date, due_date, currency, payment_status, seller,
    buyer_name, buyer_address, buyer_company_id, buyer_vat_id, buyer_email, note,
    total_minor, base_minor, vat_minor, created_by
  ) VALUES (
    v_number, v_year, v_no, v_issue, (p_payload->>'supply_date')::date, (p_payload->>'due_date')::date,
    p_payload->>'currency', p_payload->>'payment_status', p_payload->'seller',
    p_payload->>'buyer_name', coalesce(p_payload->>'buyer_address', ''), coalesce(p_payload->>'buyer_company_id', ''),
    coalesce(p_payload->>'buyer_vat_id', ''), coalesce(p_payload->>'buyer_email', ''), coalesce(p_payload->>'note', ''),
    (p_payload->>'total_minor')::bigint, (p_payload->>'base_minor')::bigint, (p_payload->>'vat_minor')::bigint, p_operator
  ) RETURNING id INTO v_id;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_payload->'lines') LOOP
    v_pos := v_pos + 1;
    INSERT INTO public.invoice_lines (
      invoice_id, position, description, booking_reference, source_ref, total_minor, vat_rate, base_minor, vat_minor
    ) VALUES (
      v_id, v_pos, v_line->>'description', nullif(v_line->>'booking_reference', ''),
      nullif(v_line->>'source_ref', '')::uuid, (v_line->>'total_minor')::bigint, (v_line->>'vat_rate')::numeric,
      (v_line->>'base_minor')::bigint, (v_line->>'vat_minor')::bigint
    );
    -- The booking shows the invoice it is on. A number set earlier (by hand, or by a quote) is left alone.
    IF nullif(v_line->>'source_ref', '') IS NOT NULL THEN
      UPDATE public.bookings
         SET invoice_number = v_number
       WHERE id = (v_line->>'source_ref')::uuid
         AND (invoice_number IS NULL OR invoice_number = '');
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'number', v_number);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.invoice_issue(jsonb, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.invoice_issue(jsonb, uuid) TO service_role;
