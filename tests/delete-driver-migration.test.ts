import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { TERMINAL_BOOKING_STATUSES } from '@/lib/booking-status'

const sql = readFileSync(join(process.cwd(), 'supabase/migrations/128_delete_driver.sql'), 'utf8')
const body = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION public.delete_driver('))

describe('migration 128: delete_driver', () => {
  it('can be called by the server only', () => {
    expect(sql).toContain('REVOKE EXECUTE ON FUNCTION public.delete_driver(uuid) FROM PUBLIC, anon, authenticated;')
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.delete_driver(uuid) TO service_role;')
  })

  it('means the same finished bookings as the site', () => {
    const list = /v_closed constant text\[\] := ARRAY\[([^\]]+)\]/.exec(body)?.[1] ?? ''
    expect(list.match(/\w+/g)?.sort()).toEqual([...TERMINAL_BOOKING_STATUSES].sort())
  })

  it('asks about open rides before it changes anything', () => {
    const refusal = body.indexOf("'open_trips'")
    expect(refusal).toBeGreaterThan(-1)
    expect(body.slice(0, refusal)).not.toMatch(/^\s*(UPDATE|DELETE FROM) public\./m)
  })

  it('never deletes a ride or an assignment', () => {
    expect(sql).not.toMatch(/DELETE FROM public\.(bookings|driver_assignments|email_log)/)
  })
})
