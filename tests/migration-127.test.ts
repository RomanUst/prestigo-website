// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { ALERT_KINDS } from '@/shared/driver-api'
import { latestFunctionDefinition, loadMigration } from './helpers/latest-migration'

// Phase 106, plan 106-01: comment-stripped text contract of migration 127. Nothing here touches a database.

const FILE = '127_driver_alerts.sql'
const sql = loadMigration(FILE)
const norm = (t: string) => t.replace(/\s+/g, ' ').trim()
const flat = norm(sql)

function table(name: string): string {
  const start = sql.indexOf(`CREATE TABLE IF NOT EXISTS public.${name} (`)
  return start < 0 ? '' : norm(sql.slice(start, sql.indexOf('\n);', start) + 3))
}

function fn(file: string, name: string): string {
  const text = loadMigration(file)
  const start = text.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  return norm(text.slice(start, text.indexOf('\n$$;', start) + 4))
}

describe('migration 127', () => {
  it('keeps one row per driver and event', () => {
    expect(table('driver_alerts')).toContain('UNIQUE (driver_id, event_key)')
  })

  it('knows exactly the kinds of the contract', () => {
    const list = /kind IN \(([^)]*)\)/.exec(table('driver_alerts'))?.[1] ?? ''
    expect(list.split(',').map((x) => x.trim().replace(/'/g, ''))).toEqual([...ALERT_KINDS])
  })

  it('has no column for a text or for personal data', () => {
    const columns = (name: string) =>
      [...sql.slice(sql.indexOf(`public.${name} (`)).split('\n);')[0].matchAll(/^ {2}([a-z_]+) +(?:uuid|text|timestamptz)/gm)].map((m) => m[1])
    expect(columns('driver_alerts')).toEqual([
      'id', 'driver_id', 'booking_id', 'assignment_id', 'kind', 'event_key', 'channel', 'created_at', 'claimed_at',
      'sent_at', 'accepted_at', 'failed_at', 'fail_code', 'seen_at', 'seen_via', 'warn_due_at', 'warned_at',
    ])
    expect(columns('driver_alert_deliveries')).toEqual([
      'id', 'alert_id', 'device_id', 'token_hash', 'ticket_id', 'state', 'error_code', 'created_at', 'checked_at',
    ])
  })

  it('goes with the booking, the assignment and the driver, and outlives the phone', () => {
    const t = table('driver_alerts')
    for (const parent of ['drivers', 'bookings', 'driver_assignments']) {
      expect(t).toContain(`REFERENCES public.${parent}(id) ON DELETE CASCADE`)
    }
    expect(table('driver_alert_deliveries')).toContain('REFERENCES public.driver_devices(id) ON DELETE SET NULL')
  })

  it('puts a push token on one phone at most', () => {
    expect(flat).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS driver_devices_push_token_key ON public.driver_devices (push_token) WHERE push_token IS NOT NULL;',
    )
  })

  it.each(['driver_alerts', 'driver_alert_deliveries'])('closes %s to the public keys', (name) => {
    expect(flat).toContain(`REVOKE ALL ON public.${name} FROM anon, authenticated;`)
    expect(flat).toContain(`ALTER TABLE public.${name} ENABLE ROW LEVEL SECURITY;`)
    for (const [op, rule] of [['SELECT', 'USING'], ['INSERT', 'WITH CHECK'], ['UPDATE', 'USING'], ['DELETE', 'USING']]) {
      expect(flat).toContain(`ON public.${name} FOR ${op} ${rule} (false);`)
    }
  })

  it('adds the table to the purge of test reservations and changes nothing else in it', () => {
    const without = (text: string, additions: Array<[string, string]>) =>
      additions.reduce((rest, [added, instead]) => {
        expect(rest.split(added).length - 1, added).toBe(1)
        return rest.replace(added, instead)
      }, text)
    const before = '126_driver_api.sql'
    expect(
      without(fn(FILE, 'gnet_test_purge_scan'), [
        ["'driver_app_actions', 'driver_alerts' ];", "'driver_app_actions' ];"],
        ["'driver_app_actions', 'driver_alerts'];", "'driver_app_actions'];"],
        ["'driver_app_actions.booking_id', 'driver_alerts.booking_id' ];", "'driver_app_actions.booking_id' ];"],
      ]),
    ).toBe(fn(before, 'gnet_test_purge_scan'))
    expect(
      without(fn(FILE, 'gnet_test_purge_delete'), [
        ['DELETE FROM public.driver_alerts da WHERE da.booking_id = ANY (v_ids); ', ''],
      ]),
    ).toBe(fn(before, 'gnet_test_purge_delete'))
    expect(latestFunctionDefinition('gnet_test_purge_scan').file).toBe(FILE)
  })

  it('closes both functions again after re-creating them', () => {
    expect(flat).toContain(
      'REVOKE EXECUTE ON FUNCTION public.gnet_test_purge_scan() FROM PUBLIC, anon, authenticated, service_role;',
    )
    expect(flat).toContain(
      'REVOKE EXECUTE ON FUNCTION public.gnet_test_purge_delete(integer, text, text) FROM PUBLIC, anon, authenticated;',
    )
    expect(flat).toContain('GRANT EXECUTE ON FUNCTION public.gnet_test_purge_delete(integer, text, text) TO service_role;')
  })
})
