// A small recording fake of the Supabase query builder for the reservation content loaders.
// It never applies filters: it returns the fixture rows as given (so the in-code filters are what is under test) and
// records every select / eq / neq / in / order call so a test can assert the query was built the way the plan demands.

export interface RecordedQuery {
  table: string
  select: string | null
  eq: Array<[string, unknown]>
  neq: Array<[string, unknown]>
  in: Array<[string, unknown[]]>
  order: Array<[string, unknown]>
}

export interface FakeTable {
  /** Rows returned for a list read. */
  rows?: Array<Record<string, unknown>>
  /** A database error returned for this table. */
  error?: { message: string } | null
}

export interface FakeReservationDb {
  client: { from: (table: string) => unknown }
  queries: RecordedQuery[]
  queriesFor: (table: string) => RecordedQuery[]
}

/**
 * `tables` maps a table name to its fixture. A `bookings` fixture with several rows is matched by `.eq('id', x)` for
 * maybeSingle reads. `select` strings are recorded so a test can assert a column was never requested.
 */
export function createFakeReservationDb(tables: Record<string, FakeTable>): FakeReservationDb {
  const queries: RecordedQuery[] = []

  const client = {
    from(table: string) {
      const rec: RecordedQuery = { table, select: null, eq: [], neq: [], in: [], order: [] }
      queries.push(rec)
      const fixture = tables[table] ?? { rows: [] }

      const resolveRows = () => {
        if (fixture.error) return { data: null, error: fixture.error }
        let rows = fixture.rows ?? []
        // The booking_id / id equality is applied so a multi-booking fixture reads like the database does; the
        // visible_to_driver / scope filters are NOT applied on purpose.
        for (const [col, val] of rec.eq) {
          if (col === 'id' || col === 'booking_id') rows = rows.filter((r) => r[col] === val)
        }
        for (const [col, vals] of rec.in) {
          if (col === 'id' || col === 'booking_id') rows = rows.filter((r) => vals.includes(r[col]))
        }
        return { data: rows, error: null }
      }

      const builder: Record<string, unknown> = {
        select(cols: string) {
          rec.select = cols
          return builder
        },
        eq(col: string, val: unknown) {
          rec.eq.push([col, val])
          return builder
        },
        neq(col: string, val: unknown) {
          rec.neq.push([col, val])
          return builder
        },
        in(col: string, vals: unknown[]) {
          rec.in.push([col, vals])
          return builder
        },
        order(col: string, opts: unknown) {
          rec.order.push([col, opts])
          return builder
        },
        maybeSingle() {
          const res = resolveRows()
          if (res.error) return Promise.resolve({ data: null, error: res.error })
          return Promise.resolve({ data: res.data?.[0] ?? null, error: null })
        },
        then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
          return Promise.resolve(resolveRows()).then(onFulfilled, onRejected)
        },
      }
      return builder
    },
  }

  return {
    client,
    queries,
    queriesFor: (table: string) => queries.filter((q) => q.table === table),
  }
}
