// Phase 94 (plan 94-01): an in-memory PostgREST stand-in for the driver cabinet tables.
// Tables: drivers, driver_login_codes, driver_sessions, driver_push_subscriptions, driver_assignments, bookings,
// fleet_vehicles (Phase 98), driver_app_actions (Phase 104), driver_devices, driver_alerts and
// driver_alert_deliveries (Phase 106).
// Supports from().select / insert / update / upsert / delete with eq, neq, in, not (in), is, gt, gte, lt, lte, order, limit,
// single, maybeSingle, a chained select() after writes, and thenable awaits. Embedded selects resolve by naming
// convention (an embed of 'drivers' joins on driver_id, 'bookings' on booking_id, 'fleet_vehicles' on vehicle_id of an
// assignment and on default_vehicle_id of a driver; '!inner' drops parent rows with no match) and return the FULL related row (column gates are asserted on the recorded select strings in `calls`).
// rpc('consume_driver_login_code') mirrors the SQL contract of migration 100. Defaults mirror migration 100.
// rpc('driver_demo_ensure') (Phase 104) only records its argument and can be told to fail: it renews nothing.
// Every later cabinet test imports this helper unchanged.

import { randomUUID } from 'node:crypto'

export type Row = Record<string, unknown>
type DbError = { code: string; message: string }
type Result = { data: unknown; error: DbError | null }

export type FakeCall = {
  table: string
  op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' | 'rpc'
  columns: string | null
  filters: string[]
}

export type FakeDriverCabinetDb = {
  tables: Record<string, Row[]>
  calls: FakeCall[]
  /** When set, every write (insert / update / upsert / delete) on that table fails with a database error. */
  failWritesOn: Set<string>
  /** When true, rpc() answers with an error instead of a result. */
  failRpc: { value: boolean }
  /**
   * driver_demo_ensure of migration 126: `asked` holds the p_full of every call, `failCode` makes it answer a database
   * error with that code, `throws` makes the call reject.
   */
  demoEnsure: { asked: unknown[]; failCode: string | null; throws: boolean }
  client: {
    from: (table: string) => unknown
    rpc: (name: string, args: Record<string, unknown>) => PromiseLike<Result>
  }
}

const nowIso = () => new Date().toISOString()

const DEFAULTS: Record<string, () => Row> = {
  drivers: () => ({
    id: randomUUID(),
    name: '',
    email: '',
    phone: '',
    default_vehicle_id: null,
    cabinet_enabled: false,
    cabinet_invited_at: null,
    // Phase 104 (migration 126): the store reviewers' demo driver.
    is_demo: false,
    created_at: nowIso(),
  }),
  driver_login_codes: () => ({
    id: randomUUID(),
    attempts: 0,
    consumed_at: null,
    created_at: nowIso(),
  }),
  driver_sessions: () => ({
    id: randomUUID(),
    // Phase 104 (migration 126): a row written without these is a web session.
    client: 'web',
    app_version: null,
    last_seen_at: null,
    created_at: nowIso(),
  }),
  driver_push_subscriptions: () => ({
    id: randomUUID(),
    created_at: nowIso(),
    updated_at: nowIso(),
  }),
  driver_assignments: () => ({
    id: randomUUID(),
    status: 'pending',
    token: randomUUID(),
    token_expires_at: null,
    token_used_at: null,
    trip_token: null,
    trip_progress: null,
    trip_note: null,
    trip_progress_updated_at: null,
    vehicle_id: null,
    released_at: null,
    created_at: nowIso(),
  }),
  bookings: () => ({
    id: randomUUID(),
    // Phase 104 (migration 126): a ride of the store reviewers.
    is_demo: false,
    created_at: nowIso(),
  }),
  // Phase 104 (migration 126): the three times have no default, the code supplies them on every claim.
  driver_app_actions: () => ({
    detail: null,
    http_status: null,
    response: null,
  }),
  driver_devices: () => ({
    id: randomUUID(),
    platform: 'ios',
    app_version: null,
    build_number: null,
    push_token: null,
    created_at: nowIso(),
    updated_at: nowIso(),
  }),
  // Phase 106 (migration 127)
  driver_alerts: () => ({
    id: randomUUID(),
    assignment_id: null,
    channel: null,
    created_at: nowIso(),
    claimed_at: nowIso(),
    sent_at: null,
    accepted_at: null,
    failed_at: null,
    fail_code: null,
    seen_at: null,
    seen_via: null,
    warn_due_at: null,
    warned_at: null,
  }),
  driver_alert_deliveries: () => ({
    id: randomUUID(),
    device_id: null,
    ticket_id: null,
    error_code: null,
    created_at: nowIso(),
    checked_at: null,
  }),
  fleet_vehicles: () => ({
    id: randomUUID(),
    color: null,
    year: null,
    active: true,
    created_at: nowIso(),
  }),
}

const UNIQUE: Record<string, string[][]> = {
  drivers: [['id']],
  driver_login_codes: [['id']],
  driver_sessions: [['id'], ['token_hash']],
  driver_push_subscriptions: [['id'], ['endpoint']],
  driver_assignments: [['id']],
  bookings: [['id']],
  fleet_vehicles: [['id']],
  driver_app_actions: [['driver_id', 'action_id']],
  driver_devices: [['id'], ['session_id'], ['push_token']],
  driver_alerts: [['id'], ['driver_id', 'event_key']],
  driver_alert_deliveries: [['id']],
}

const CASCADE_FROM_DRIVERS = [
  'driver_login_codes',
  'driver_sessions',
  'driver_push_subscriptions',
  'driver_app_actions',
  'driver_devices',
  'driver_alerts',
]

const EMBED_FK: Record<string, string> = { drivers: 'driver_id', bookings: 'booking_id', fleet_vehicles: 'vehicle_id', driver_sessions: 'session_id' }
// A driver points at its default vehicle; an assignment points at the vehicle of that assignment.
const EMBED_FK_BY_TABLE: Record<string, Record<string, string>> = { drivers: { fleet_vehicles: 'default_vehicle_id' } }

type Embed = { name: string; inner: boolean }

function parseEmbeds(columns: string | null): Embed[] {
  if (!columns) return []
  const out: Embed[] = []
  const re = /([a-z_]+)(!inner)?\(/g
  let m: RegExpExecArray | null
  while ((m = re.exec(columns)) !== null) out.push({ name: m[1], inner: Boolean(m[2]) })
  return out
}

// Columns of type jsonb whose key order matters to a test. Postgres does not keep the order an object was written in:
// jsonb gives keys back shortest first, then by bytes.
const JSONB_COLUMNS: Record<string, string[]> = { driver_app_actions: ['response'] }

function asJsonb(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(asJsonb)
  if (value === null || typeof value !== 'object') return value
  const entries = Object.entries(value as Record<string, unknown>)
  entries.sort(([a], [b]) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))
  return Object.fromEntries(entries.map(([key, item]) => [key, asJsonb(item)]))
}

function stored(table: string, row: Row): Row {
  const next = { ...row }
  for (const column of JSONB_COLUMNS[table] ?? []) {
    if (column in next) next[column] = asJsonb(next[column])
  }
  return next
}

const known = (value: unknown) => value !== null && value !== undefined
function cmp(a: unknown, b: unknown): number {
  if (a === b) return 0
  if (a === null || a === undefined) return -1
  if (b === null || b === undefined) return 1
  return (a as number | string) < (b as number | string) ? -1 : 1
}

export function createFakeDriverCabinetDb(seed: Partial<Record<string, Row[]>> = {}): FakeDriverCabinetDb {
  const tables: Record<string, Row[]> = {
    drivers: [],
    driver_login_codes: [],
    driver_sessions: [],
    driver_push_subscriptions: [],
    driver_assignments: [],
    bookings: [],
    fleet_vehicles: [],
    driver_app_actions: [],
    driver_devices: [],
    driver_alerts: [],
    driver_alert_deliveries: [],
  }
  for (const [name, rows] of Object.entries(seed)) {
    tables[name] = (rows ?? []).map((r) => ({ ...(DEFAULTS[name]?.() ?? {}), ...r }))
  }
  const calls: FakeCall[] = []
  const failWritesOn = new Set<string>()
  const failRpc = { value: false }
  const demoEnsure: FakeDriverCabinetDb['demoEnsure'] = { asked: [], failCode: null, throws: false }

  class Query {
    private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' | null = null
    private columns: string | null = null
    private filters: Array<(r: Row) => boolean> = []
    private filterLog: string[] = []
    private payload: Row | Row[] | null = null
    private conflict: string[] | null = null
    private orderBy: { col: string; asc: boolean } | null = null
    private max: number | null = null
    private mode: 'many' | 'maybe' | 'single' = 'many'
    private returning = false

    constructor(private table: string) {}

    select(columns?: string) {
      if (this.op === null) this.op = 'select'
      else this.returning = true
      this.columns = columns ?? '*'
      return this
    }
    insert(p: Row | Row[]) {
      this.op = 'insert'
      this.payload = p
      return this
    }
    update(p: Row) {
      this.op = 'update'
      this.payload = p
      return this
    }
    upsert(p: Row | Row[], opts?: { onConflict?: string }) {
      this.op = 'upsert'
      this.payload = p
      this.conflict = opts?.onConflict ? opts.onConflict.split(',').map((s) => s.trim()) : null
      return this
    }
    delete() {
      this.op = 'delete'
      return this
    }
    private add(label: string, f: (r: Row) => boolean) {
      this.filterLog.push(label)
      this.filters.push(f)
      return this
    }
    eq(col: string, val: unknown) {
      return this.add(`eq ${col}`, (r) => r[col] === val)
    }
    neq(col: string, val: unknown) {
      return this.add(`neq ${col}`, (r) => r[col] !== val)
    }
    in(col: string, vals: unknown[]) {
      return this.add(`in ${col}`, (r) => vals.includes(r[col]))
    }
    // Only .not(column, 'in', '(a,b)'). As in Postgres: NULL is in no list and not outside one either.
    not(col: string, op: string, list: string) {
      if (op !== 'in') throw new Error(`fake-driver-cabinet-db: not(${op}) is not supported`)
      const vals = list.slice(1, -1).split(',')
      return this.add(`not in ${col}`, (r) => known(r[col]) && !vals.includes(String(r[col])))
    }
    is(col: string, val: unknown) {
      return this.add(`is ${col}`, (r) => (val === null ? r[col] === null || r[col] === undefined : r[col] === val))
    }
    // As in Postgres: a comparison with NULL is never true.
    gt(col: string, val: unknown) {
      return this.add(`gt ${col}`, (r) => known(r[col]) && cmp(r[col], val) > 0)
    }
    gte(col: string, val: unknown) {
      return this.add(`gte ${col}`, (r) => known(r[col]) && cmp(r[col], val) >= 0)
    }
    lt(col: string, val: unknown) {
      return this.add(`lt ${col}`, (r) => known(r[col]) && cmp(r[col], val) < 0)
    }
    lte(col: string, val: unknown) {
      return this.add(`lte ${col}`, (r) => known(r[col]) && cmp(r[col], val) <= 0)
    }
    order(col: string, opts?: { ascending?: boolean }) {
      this.orderBy = { col, asc: opts?.ascending !== false }
      return this
    }
    limit(n: number) {
      this.max = n
      return this
    }
    maybeSingle() {
      this.mode = 'maybe'
      return this
    }
    single() {
      this.mode = 'single'
      return this
    }

    private fail(code: string): Result {
      return { data: null, error: { code, message: 'boom with secret@example.com' } }
    }

    private uniqueViolation(rows: Row[], p: Row, ignore?: Row): boolean {
      return (UNIQUE[this.table] ?? []).some((keys) =>
        // NULL never equals NULL in a unique index.
        keys.every((k) => p[k] !== undefined && p[k] !== null) && rows.some((r) => r !== ignore && keys.every((k) => r[k] === p[k])),
      )
    }

    private withEmbeds(rows: Row[]): Row[] {
      const embeds = parseEmbeds(this.columns)
      if (embeds.length === 0) return rows
      const out: Row[] = []
      for (const r of rows) {
        const next: Row = { ...r }
        let dropped = false
        for (const e of embeds) {
          const fk = EMBED_FK_BY_TABLE[this.table]?.[e.name] ?? EMBED_FK[e.name]
          const related = fk ? (tables[e.name] ?? []).find((x) => x.id === r[fk]) : undefined
          next[e.name] = related ? { ...related } : null
          if (e.inner && !related) dropped = true
        }
        if (!dropped) out.push(next)
      }
      return out
    }

    private run(): Result {
      const op = this.op ?? 'select'
      calls.push({ table: this.table, op, columns: this.columns, filters: [...this.filterLog] })
      const rows = (tables[this.table] ??= [])
      const isWrite = op !== 'select'
      if (isWrite && failWritesOn.has(this.table)) return this.fail('XX000')

      let affected: Row[] = []
      if (op === 'insert' || op === 'upsert') {
        const list = Array.isArray(this.payload) ? this.payload : [this.payload as Row]
        for (const p of list) {
          const conflictKeys = this.conflict
          const dup = conflictKeys ? rows.find((r) => conflictKeys.every((k) => r[k] === p[k])) : undefined
          if (dup && op === 'upsert') {
            Object.assign(dup, stored(this.table, p))
            affected.push(dup)
            continue
          }
          if (this.uniqueViolation(rows, p)) return this.fail('23505')
          const row = stored(this.table, { ...(DEFAULTS[this.table]?.() ?? {}), ...p })
          rows.push(row)
          affected.push(row)
        }
      } else if (op === 'update') {
        affected = rows.filter((r) => this.filters.every((f) => f(r)))
        const patch = this.payload as Row
        for (const r of affected) {
          if (this.uniqueViolation(rows, { ...r, ...patch }, r)) return this.fail('23505')
        }
        for (const r of affected) Object.assign(r, stored(this.table, patch))
      } else if (op === 'delete') {
        const keep: Row[] = []
        for (const r of rows) (this.filters.every((f) => f(r)) ? affected : keep).push(r)
        tables[this.table] = keep
        if (this.table === 'driver_sessions') {
          const gone = new Set(affected.map((r) => r.id))
          tables.driver_devices = tables.driver_devices.filter((r) => !gone.has(r.session_id))
          const left = new Set(tables.driver_devices.map((r) => r.id))
          for (const d of tables.driver_alert_deliveries) if (!left.has(d.device_id)) d.device_id = null
        }
        if (this.table === 'driver_assignments') {
          const gone = new Set(affected.map((r) => r.id))
          tables.driver_app_actions = tables.driver_app_actions.filter((r) => !gone.has(r.assignment_id))
          tables.driver_alerts = tables.driver_alerts.filter((r) => !gone.has(r.assignment_id))
        }
        if (this.table === 'drivers') {
          const gone = new Set(affected.map((r) => r.id))
          for (const child of CASCADE_FROM_DRIVERS) {
            tables[child] = (tables[child] ?? []).filter((r) => !gone.has(r.driver_id))
          }
        }
      } else {
        const indexed = rows.map((r, i) => ({ r, i })).filter(({ r }) => this.filters.every((f) => f(r)))
        if (this.orderBy) {
          const { col, asc } = this.orderBy
          indexed.sort((a, b) => (cmp(a.r[col], b.r[col]) || a.i - b.i) * (asc ? 1 : -1))
        }
        affected = indexed.map(({ r }) => r)
        affected = this.withEmbeds(affected)
        if (this.max !== null) affected = affected.slice(0, this.max)
      }

      if (isWrite && !this.returning) {
        return { data: null, error: null }
      }
      if (isWrite && this.returning) affected = this.withEmbeds(affected)

      const out = affected.map((r) => ({ ...r }))
      if (this.mode === 'many') return { data: out, error: null }
      if (this.mode === 'maybe') return { data: out[0] ?? null, error: null }
      return out.length === 1 ? { data: out[0], error: null } : this.fail('PGRST116')
    }

    then<T>(resolve: (v: Result) => T, reject?: (e: unknown) => T) {
      try {
        return Promise.resolve(this.run()).then(resolve, reject)
      } catch (e) {
        return Promise.reject(e).then(resolve, reject)
      }
    }
  }

  function rpc(name: string, args: Record<string, unknown>): PromiseLike<Result> {
    calls.push({ table: name, op: 'rpc', columns: null, filters: [] })
    const done = (r: Result): PromiseLike<Result> => Promise.resolve(r)
    if (failRpc.value) return done({ data: null, error: { code: 'XX000', message: 'rpc boom' } })
    if (name === 'driver_demo_ensure') {
      demoEnsure.asked.push(args.p_full)
      if (demoEnsure.throws) return Promise.reject(new Error('boom with secret@example.com'))
      if (demoEnsure.failCode) {
        return done({ data: null, error: { code: demoEnsure.failCode, message: 'boom with secret@example.com' } })
      }
      return done({ data: { status: 'ok', renewed: 0 }, error: null })
    }
    if (name !== 'consume_driver_login_code') {
      return done({ data: null, error: { code: '42883', message: `unknown function ${name}` } })
    }
    // Mirrors public.consume_driver_login_code of migration 100.
    const row = tables.driver_login_codes.find((r) => r.id === args.p_code_id && r.driver_id === args.p_driver_id)
    if (
      !row ||
      row.consumed_at !== null ||
      cmp(row.expires_at, nowIso()) <= 0 ||
      (row.attempts as number) >= 5
    ) {
      return done({ data: 'dead', error: null })
    }
    row.attempts = (row.attempts as number) + 1
    if (row.code_hash === args.p_code_hash) {
      row.consumed_at = nowIso()
      return done({ data: 'ok', error: null })
    }
    return done({ data: 'wrong', error: null })
  }

  return { tables, calls, failWritesOn, failRpc, demoEnsure, client: { from: (table: string) => new Query(table), rpc } }
}
