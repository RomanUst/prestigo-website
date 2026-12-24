/**
 * An in-memory public.email_log for the partner notice tests: the operations lib/email-log.ts and
 * lib/partner-notice-email.ts make (select ... limit, insert, delete), with the filters applied for real, so a test can
 * run the real logEmail and see what the next request would find. sent_at is the database default: now.
 */
export interface EmailLogRow {
  id: string
  booking_id: string | null
  email_type: string
  recipient: string
  sent_at: string
}

type Failure = 'answer' | 'throw'

export function emailLogDouble() {
  const rows: EmailLogRow[] = []
  const state = {
    rows,
    /** Set to make every operation of that kind fail. */
    failing: {} as { select?: Failure; insert?: Failure; delete?: Failure },
    /** Every send counts as accepted, for tests that only need the log to have suppressed one. */
    acceptAll: false,
    table,
  }

  const failure = (kind: 'select' | 'insert' | 'delete') => {
    if (state.failing[kind] === 'throw') throw new Error('secret row text')
    return state.failing[kind] ? { data: null, error: { code: 'XX200', message: 'secret row text' } } : null
  }

  function filtered(kind: 'select' | 'delete') {
    const filters: Array<(row: EmailLogRow) => boolean> = []
    const field = (row: EmailLogRow, column: string) => row[column as keyof EmailLogRow]
    const run = () => {
      const failed = failure(kind)
      if (failed) return failed
      if (kind === 'select' && state.acceptAll) return { data: [{ id: 'log-accepted' }], error: null }
      const matched = rows.filter((row) => filters.every((matches) => matches(row)))
      if (kind === 'delete') for (const row of matched) rows.splice(rows.indexOf(row), 1)
      return { data: matched.map((row) => ({ ...row })), error: null }
    }
    const builder = {
      eq(column: string, value: unknown) {
        filters.push((row) => field(row, column) === value)
        return builder
      },
      is(column: string, value: unknown) {
        filters.push((row) => (field(row, column) ?? null) === value)
        return builder
      },
      gte(column: string, value: string) {
        filters.push((row) => String(field(row, column)) >= value)
        return builder
      },
      limit: async () => run(),
      then: (resolve: (answer: unknown) => unknown, reject: (error: unknown) => unknown) =>
        new Promise((done) => done(run())).then(resolve, reject),
    }
    return builder
  }

  function table() {
    return {
      select: () => filtered('select'),
      delete: () => filtered('delete'),
      insert: async (row: Pick<EmailLogRow, 'booking_id' | 'email_type' | 'recipient'>) => {
        const failed = failure('insert')
        if (failed) return failed
        rows.push({ ...row, id: `log-${rows.length + 1}`, sent_at: new Date().toISOString() })
        return { error: null }
      },
    }
  }

  return state
}
