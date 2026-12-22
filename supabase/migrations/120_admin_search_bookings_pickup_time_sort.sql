-- Migration 120: admin_search_bookings orders by the pickup time inside a day
--
-- The pickup sorts ordered by pickup_date only, so the bookings of one day came out in the order they were
-- created (newest first) and the admin list looked shuffled: a 09:00 pickup could sit below an 18:00 one.
-- Now 'pickup_asc' is date, then time, earliest first (the working queue: Future, the board and the calendar
-- range); 'pickup_desc' is date, then time, latest first (Past, All, last N days). created_at DESC stays the
-- last tie-break and the only key of 'created_desc'.
--
-- pickup_time is text 'HH:MM' (24 h, zero padded), so the text order is the time order.
--
-- Only the two ORDER BY sites change. Same nine-argument signature, so CREATE OR REPLACE keeps the existing
-- grants; the REVOKE / GRANT below repeat 089 and change nothing. Everything else is the 089 text.
--
-- Applied LIVE by the orchestrator via the Supabase MCP (no migrations are auto-pushed in this repo).

CREATE OR REPLACE FUNCTION public.admin_search_bookings(
  p_query      text    DEFAULT NULL::text,
  p_start_date text    DEFAULT NULL::text,
  p_end_date   text    DEFAULT NULL::text,
  p_trip_type  text    DEFAULT NULL::text,
  p_status     text    DEFAULT NULL::text,
  p_sort       text    DEFAULT 'created_desc'::text,
  p_offset     integer DEFAULT 0,
  p_limit      integer DEFAULT 20,
  p_hide_cancelled boolean DEFAULT false
)
 RETURNS TABLE(rows jsonb, total_count bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_like TEXT;
BEGIN
  IF p_limit  IS NULL OR p_limit  < 1   THEN p_limit  := 20;  END IF;
  IF p_limit  > 100                     THEN p_limit  := 100; END IF;
  IF p_offset IS NULL OR p_offset < 0   THEN p_offset := 0;   END IF;

  IF p_query IS NULL OR length(trim(p_query)) = 0 THEN
    v_like := NULL;
  ELSE
    v_like := '%' || trim(p_query) || '%';
  END IF;

  RETURN QUERY
  WITH filtered AS (
    SELECT b.*
    FROM public.bookings b
    WHERE (p_start_date IS NULL OR b.pickup_date >= p_start_date)
      AND (p_end_date   IS NULL OR b.pickup_date <= p_end_date)
      AND (p_trip_type  IS NULL OR b.trip_type = p_trip_type)
      AND (p_status     IS NULL OR b.status = p_status)
      AND (
        NOT COALESCE(p_hide_cancelled, false)
        OR b.status <> 'cancelled'
        OR b.fee_case_status = 'pending'
      )
      AND (
        v_like IS NULL
        OR b.client_first_name ILIKE v_like
        OR b.client_last_name  ILIKE v_like
        OR b.booking_reference ILIKE v_like
        OR b.client_email ILIKE v_like
      )
  ),
  counted AS (
    SELECT count(*)::bigint AS c FROM filtered
  ),
  paged AS (
    SELECT *
    FROM filtered
    ORDER BY
      CASE WHEN p_sort = 'pickup_asc'  THEN pickup_date END ASC,
      CASE WHEN p_sort = 'pickup_asc'  THEN pickup_time END ASC,
      CASE WHEN p_sort = 'pickup_desc' THEN pickup_date END DESC,
      CASE WHEN p_sort = 'pickup_desc' THEN pickup_time END DESC,
      created_at DESC
    OFFSET p_offset
    LIMIT  p_limit
  )
  SELECT
    COALESCE(jsonb_agg(to_jsonb(paged.*) ORDER BY
      CASE WHEN p_sort = 'pickup_asc'  THEN paged.pickup_date END ASC,
      CASE WHEN p_sort = 'pickup_asc'  THEN paged.pickup_time END ASC,
      CASE WHEN p_sort = 'pickup_desc' THEN paged.pickup_date END DESC,
      CASE WHEN p_sort = 'pickup_desc' THEN paged.pickup_time END DESC,
      paged.created_at DESC
    ), '[]'::jsonb) AS rows,
    (SELECT c FROM counted) AS total_count
  FROM paged;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.admin_search_bookings(text, text, text, text, text, text, integer, integer, boolean) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.admin_search_bookings(text, text, text, text, text, text, integer, integer, boolean) TO service_role;
