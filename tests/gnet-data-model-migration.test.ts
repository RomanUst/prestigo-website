// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { loadMigration } from './helpers/latest-migration'

// Phase 95 plan 95-02: comment-stripped text contract for migrations 106 (passengers, location parts, notes,
// booking_stops extension) and 107 (fleet directory, exchange log, test flag).
// The live proof is the rolled-back smoke 95-02-smoke-106-107.sql, run by the orchestrator (plan 95-07).

// A missing file yields '' so every assertion fails on its expectation instead of crashing the suite.
function tryLoad(name: string): string {
  try {
    return loadMigration(name)
  } catch {
    return ''
  }
}

// Raw text including the header comments, for the "no writer yet" statements.
function tryRaw(name: string): string {
  try {
    return readFileSync(join(process.cwd(), 'supabase', 'migrations', name), 'utf8')
  } catch {
    return ''
  }
}

const m106 = tryLoad('106_gnet_reservation_content.sql')
const m107 = tryLoad('107_gnet_fleet_exchange_log.sql')

/** Text of one CREATE TABLE statement, up to the closing ");" at line start. */
function tableBody(sql: string, table: string): string {
  const start = sql.indexOf(`CREATE TABLE IF NOT EXISTS public.${table} (`)
  if (start === -1) return ''
  const end = sql.indexOf('\n);', start)
  return end === -1 ? '' : sql.slice(start, end)
}

function expectDenyAll(sql: string, table: string) {
  expect(sql).toMatch(new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`))
  expect(sql).toMatch(new RegExp(`ON public\\.${table} FOR SELECT\\s+USING \\(false\\)`))
  expect(sql).toMatch(new RegExp(`ON public\\.${table} FOR INSERT\\s+WITH CHECK \\(false\\)`))
  expect(sql).toMatch(new RegExp(`ON public\\.${table} FOR UPDATE\\s+USING \\(false\\)`))
  expect(sql).toMatch(new RegExp(`ON public\\.${table} FOR DELETE\\s+USING \\(false\\)`))
  expect(sql).toMatch(new RegExp(`REVOKE ALL ON public\\.${table} FROM anon, authenticated`))
}

/** Column definition lines of a CREATE TABLE body that are NOT NULL without a DEFAULT. */
function notNullWithoutDefault(body: string): string[] {
  return body
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /\bNOT NULL\b/.test(l) && !/\bDEFAULT\b/.test(l) && !/^CONSTRAINT/.test(l))
    .map((l) => l.split(/\s+/)[0])
}

describe('106_gnet_reservation_content.sql - booking_passengers', () => {
  it('creates the table, cascading on booking delete, one position per booking', () => {
    expect(m106).toMatch(/CREATE TABLE IF NOT EXISTS public\.booking_passengers/)
    const body = tableBody(m106, 'booking_passengers')
    expect(body).toMatch(/booking_id\s+uuid\s+NOT NULL REFERENCES public\.bookings\(id\) ON DELETE CASCADE/)
    expect(body).toMatch(/position\s+smallint\s+NOT NULL CHECK \(position BETWEEN 1 AND 50\)/)
    expect(body).toMatch(/CONSTRAINT booking_passengers_booking_position_key UNIQUE \(booking_id, position\)/)
  })

  it('keeps phones as a jsonb array with an empty default', () => {
    const body = tableBody(m106, 'booking_passengers')
    expect(body).toMatch(/phones\s+jsonb\s+NOT NULL DEFAULT '\[\]'::jsonb CHECK \(jsonb_typeof\(phones\) = 'array'\)/)
  })

  it('is deny-all', () => {
    expectDenyAll(m106, 'booking_passengers')
  })
})

describe('106_gnet_reservation_content.sql - booking_location_parts', () => {
  it('creates the table with a pickup/dropoff role, cascading, one row per role', () => {
    expect(m106).toMatch(/CREATE TABLE IF NOT EXISTS public\.booking_location_parts/)
    const body = tableBody(m106, 'booking_location_parts')
    expect(body).toMatch(/booking_id\s+uuid\s+NOT NULL REFERENCES public\.bookings\(id\) ON DELETE CASCADE/)
    expect(body).toMatch(/role\s+text\s+NOT NULL CHECK \(role IN \('pickup', 'dropoff'\)\)/)
    expect(body).toMatch(/CONSTRAINT booking_location_parts_booking_role_key UNIQUE \(booking_id, role\)/)
  })

  it('checks the airport code as three capital letters', () => {
    const body = tableBody(m106, 'booking_location_parts')
    expect(body).toMatch(/airport_iata\s+text\s+CHECK \(airport_iata IS NULL OR airport_iata ~ '\^\[A-Z\]\{3\}\$'\)/)
    expect(body).toMatch(/airline_code/)
    expect(body).toMatch(/flight_number/)
  })

  it('is deny-all', () => {
    expectDenyAll(m106, 'booking_location_parts')
  })
})

describe('106_gnet_reservation_content.sql - booking_notes', () => {
  it('creates the table with the seven scopes, cascading on booking delete', () => {
    expect(m106).toMatch(/CREATE TABLE IF NOT EXISTS public\.booking_notes/)
    const body = tableBody(m106, 'booking_notes')
    expect(body).toMatch(/booking_id\s+uuid\s+NOT NULL REFERENCES public\.bookings\(id\) ON DELETE CASCADE/)
    expect(body).toMatch(
      /scope\s+text\s+NOT NULL CHECK \(scope IN \('trip', 'pickup', 'dropoff', 'stop', 'name_sign', 'driver', 'affiliate'\)\)/,
    )
    expect(body).toMatch(/body\s+text\s+NOT NULL CHECK \(char_length\(body\) BETWEEN 1 AND 2000\)/)
  })

  it('ties stop_position to the stop scope and caps it at 20', () => {
    const body = tableBody(m106, 'booking_notes')
    expect(body).toMatch(/stop_position\s+smallint\s+CHECK \(stop_position IS NULL OR stop_position BETWEEN 1 AND 20\)/)
    expect(body).toMatch(/CHECK \(\(scope = 'stop'\) = \(stop_position IS NOT NULL\)\)/)
  })

  it('has one note per booking, scope and stop position', () => {
    expect(m106).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS booking_notes_scope_key\s+ON public\.booking_notes \(booking_id, scope, COALESCE\(stop_position, 0\)\)/,
    )
  })

  it('is deny-all', () => {
    expectDenyAll(m106, 'booking_notes')
  })
})

describe('106_gnet_reservation_content.sql - booking_stops extension', () => {
  it('adds the address-part columns and a note to the existing table instead of a second stops table', () => {
    expect(m106).toMatch(/ALTER TABLE public\.booking_stops\s+ADD COLUMN IF NOT EXISTS line\s+text/)
    for (const col of ['city', 'state', 'postcode', 'country', 'airport_iata', 'airline_code', 'flight_number', 'landmark', 'note']) {
      expect(m106).toMatch(new RegExp(`ADD COLUMN IF NOT EXISTS ${col}\\s+text`))
    }
    expect(m106).not.toMatch(/CREATE TABLE IF NOT EXISTS public\.booking_stops/)
  })

  it('widens the position CHECK from 1..5 to 1..20', () => {
    expect(m106).toMatch(/DROP CONSTRAINT IF EXISTS booking_stops_position_check/)
    expect(m106).toMatch(/ADD CONSTRAINT booking_stops_position_check\s+CHECK \(position BETWEEN 1 AND 20\)/)
  })
})

describe('106_gnet_reservation_content.sql - old code keeps working', () => {
  it('declares no NOT NULL column without a default beyond the structural ones', () => {
    const allowed = new Set(['id', 'booking_id', 'position', 'role', 'scope', 'body', 'created_at'])
    for (const table of ['booking_passengers', 'booking_location_parts', 'booking_notes']) {
      const offenders = notNullWithoutDefault(tableBody(m106, table)).filter((c) => !allowed.has(c))
      expect(offenders).toEqual([])
    }
    // created_at carries a default in every table, so it never needs the allowance
    expect(m106).not.toMatch(/ADD COLUMN IF NOT EXISTS \w+\s+\w+\s+NOT NULL(?! DEFAULT)/)
  })

  it('states in the header that no writer exists yet', () => {
    const raw = tryRaw('106_gnet_reservation_content.sql')
    expect(raw).toMatch(/NO WRITER EXISTS YET/)
    expect(raw).toMatch(/Phase 96/)
  })
})

describe('107_gnet_fleet_exchange_log.sql - fleet_vehicles', () => {
  it('creates the directory with a unique plate', () => {
    expect(m107).toMatch(/CREATE TABLE IF NOT EXISTS public\.fleet_vehicles/)
    const body = tableBody(m107, 'fleet_vehicles')
    expect(body).toMatch(/make\s+text\s+NOT NULL/)
    expect(body).toMatch(/model\s+text\s+NOT NULL/)
    expect(body).toMatch(/color\s+text/)
    expect(body).toMatch(/plate\s+text\s+NOT NULL/)
    expect(body).toMatch(/year\s+smallint\s+CHECK \(year IS NULL OR year BETWEEN 1990 AND 2100\)/)
    expect(body).toMatch(/CONSTRAINT fleet_vehicles_plate_key UNIQUE \(plate\)/)
    expect(body).toMatch(/vehicle_class IN \('business', 'first_class', 'business_van'\)/)
  })

  it('reuses the shared updated_at trigger function of migration 104 without redefining it', () => {
    expect(m107).toMatch(/EXECUTE FUNCTION public\.gnet_set_updated_at\(\)/)
    expect(m107).not.toMatch(/CREATE OR REPLACE FUNCTION public\.gnet_set_updated_at/)
  })

  it('is deny-all', () => {
    expectDenyAll(m107, 'fleet_vehicles')
  })
})

describe('107_gnet_fleet_exchange_log.sql - driver_assignments.vehicle_id', () => {
  it('adds a nullable vehicle link that is cleared when the vehicle is deleted', () => {
    expect(m107).toMatch(
      /ALTER TABLE public\.driver_assignments\s+ADD COLUMN IF NOT EXISTS vehicle_id uuid REFERENCES public\.fleet_vehicles\(id\) ON DELETE SET NULL/,
    )
    expect(m107).toMatch(/CREATE INDEX IF NOT EXISTS driver_assignments_vehicle_id_idx\s+ON public\.driver_assignments \(vehicle_id\)/)
  })
})

describe('107_gnet_fleet_exchange_log.sql - gnet_exchange_log', () => {
  it('creates the log with an in/out direction and a restricted kind', () => {
    expect(m107).toMatch(/CREATE TABLE IF NOT EXISTS public\.gnet_exchange_log/)
    const body = tableBody(m107, 'gnet_exchange_log')
    expect(body).toMatch(/booking_id\s+uuid\s+REFERENCES public\.bookings\(id\) ON DELETE SET NULL/)
    expect(body).toMatch(/direction\s+text\s+NOT NULL CHECK \(direction IN \('in', 'out'\)\)/)
    expect(body).toMatch(/kind\s+text\s+NOT NULL CHECK \(kind ~ '\^\[a-z_\]\{1,40\}\$'\)/)
    expect(body).toMatch(/request_body\s+jsonb/)
    expect(body).toMatch(/response_body\s+jsonb/)
  })

  it('has the booking and transaction lookup indexes', () => {
    expect(m107).toMatch(/gnet_exchange_log_booking_created_idx\s+ON public\.gnet_exchange_log \(booking_id, created_at\)/)
    expect(m107).toMatch(/gnet_exchange_log_transaction_idx\s+ON public\.gnet_exchange_log \(transaction_id\)/)
  })

  it('declares no column that could hold an Authorization header or a token', () => {
    const body = tableBody(m107, 'gnet_exchange_log')
    const columns = body
      .split('\n')
      .slice(1)
      .map((l) => l.trim().split(/\s+/)[0].toLowerCase())
      .filter((c) => /^[a-z_]+$/.test(c))
    expect(columns.length).toBeGreaterThan(5)
    for (const c of columns) {
      expect(c).not.toMatch(/authorization|token/)
    }
  })

  it('is deny-all', () => {
    expectDenyAll(m107, 'gnet_exchange_log')
  })
})

describe('107_gnet_fleet_exchange_log.sql - bookings.is_test', () => {
  it('adds the test flag as a constant default so old code and old rows keep working', () => {
    expect(m107).toMatch(/ALTER TABLE public\.bookings\s+ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false/)
  })
})

describe('107_gnet_fleet_exchange_log.sql - old code keeps working', () => {
  it('declares no NOT NULL column without a default beyond the structural ones', () => {
    const allowed = new Set(['id', 'make', 'model', 'plate', 'direction', 'kind'])
    for (const table of ['fleet_vehicles', 'gnet_exchange_log']) {
      const offenders = notNullWithoutDefault(tableBody(m107, table)).filter((c) => !allowed.has(c))
      expect(offenders).toEqual([])
    }
  })

  it('states in the header which phase brings each writer', () => {
    const raw = tryRaw('107_gnet_fleet_exchange_log.sql')
    expect(raw).toMatch(/NO WRITER EXISTS YET/)
    expect(raw).toMatch(/Phase 98/)
    expect(raw).toMatch(/Phase 100/)
    expect(raw).toMatch(/Authorization headers or tokens/)
  })
})
