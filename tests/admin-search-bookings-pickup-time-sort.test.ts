import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// The admin list shows the earliest pickup first: inside one day the bookings are ordered by pickup time, not by
// when they were created. This is the SQL contract of the migration.

const read = (name: string) =>
  readFileSync(join(process.cwd(), 'supabase/migrations', name), 'utf8')
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')

const CODE = read('120_admin_search_bookings_pickup_time_sort.sql')
const PREVIOUS = read('089_admin_search_bookings_hide_cancelled.sql')
const NINE = '(text, text, text, text, text, text, integer, integer, boolean)'

describe('migration 120: admin_search_bookings orders by pickup time inside a day', () => {
  it('pages by date then time: earliest first for pickup_asc, latest first for pickup_desc', () => {
    expect(CODE).toMatch(
      /ORDER BY\s+CASE WHEN p_sort = 'pickup_asc'\s+THEN pickup_date END ASC,\s+CASE WHEN p_sort = 'pickup_asc'\s+THEN pickup_time END ASC,\s+CASE WHEN p_sort = 'pickup_desc' THEN pickup_date END DESC,\s+CASE WHEN p_sort = 'pickup_desc' THEN pickup_time END DESC,\s+created_at DESC\s+OFFSET p_offset/,
    )
  })

  it('returns the page in the same order it was cut in', () => {
    expect(CODE).toMatch(
      /jsonb_agg\(to_jsonb\(paged\.\*\) ORDER BY\s+CASE WHEN p_sort = 'pickup_asc'\s+THEN paged\.pickup_date END ASC,\s+CASE WHEN p_sort = 'pickup_asc'\s+THEN paged\.pickup_time END ASC,\s+CASE WHEN p_sort = 'pickup_desc' THEN paged\.pickup_date END DESC,\s+CASE WHEN p_sort = 'pickup_desc' THEN paged\.pickup_time END DESC,\s+paged\.created_at DESC/,
    )
  })

  it('changes nothing but the four pickup_time lines', () => {
    const withoutTime = CODE.split('\n').filter((l) => !l.includes('pickup_time END')).join('\n')
    const previousBody = PREVIOUS.slice(PREVIOUS.indexOf('CREATE OR REPLACE FUNCTION'))
    expect(withoutTime.slice(withoutTime.indexOf('CREATE OR REPLACE FUNCTION'))).toBe(previousBody)
    expect(CODE.split('\n').filter((l) => l.includes('pickup_time END'))).toHaveLength(4)
  })

  it('keeps the signature (no DROP), SECURITY DEFINER, the pinned search_path and the service_role-only grant', () => {
    expect(CODE).not.toContain('DROP FUNCTION')
    expect(CODE).toContain('SECURITY DEFINER')
    expect(CODE).toContain("SET search_path TO 'public', 'pg_temp'")
    expect(CODE).toContain(`REVOKE EXECUTE ON FUNCTION public.admin_search_bookings${NINE} FROM PUBLIC, anon, authenticated;`)
    expect(CODE).toContain(`GRANT EXECUTE ON FUNCTION public.admin_search_bookings${NINE} TO service_role;`)
  })
})
