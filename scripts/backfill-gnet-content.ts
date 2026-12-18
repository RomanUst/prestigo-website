// Phase 96 D-11: statement generator for the re-parse of stored GNet payloads.
//
// Unfinished GNet bookings were stored before reservation content existed. Their raw_payload still holds everything
// the partner sent. This script turns those payloads into guarded `SELECT public.gnet_write_content(...)` statements
// through the SAME mapper the Farm In route uses (buildReservationContent), so there is no second, drifting mapping.
//
// THE SCRIPT NEVER CONNECTS TO A DATABASE AND NEVER READS ENVIRONMENT FILES. The orchestrator (Supabase MCP holder)
// exports rows, this script turns them into SQL, the orchestrator runs the SQL with the MCP. No service key is needed.
//
// Exported files hold passenger names and phones: keep them in the session scratchpad, NEVER inside the repo, and
// delete every one of them afterwards. The summary printed to stderr lists booking ids and reasons only.
//
// Before the production deploy (plan 96-14, steps 1-3):
//   1. npx tsx scripts/backfill-gnet-content.ts --print-select
//      Run the printed SELECT with execute_sql and save the JSON rows to <scratchpad>/rows.json.
//   2. npx tsx scripts/backfill-gnet-content.ts --input <scratchpad>/rows.json              (dry-run summary, no SQL)
//   3. npx tsx scripts/backfill-gnet-content.ts --input <scratchpad>/rows.json --emit-sql   (the statements)
//      Run the statements with execute_sql, one at a time or in batches of at most 20, stopping at the first error.
//
// Right after the production deploy (plan 96-14, post-deploy list). The still-deployed old route keeps accepting and
// updating GNet bookings after the backfill and writes their notes only into special_requests, so the old text is
// cleared only after those bookings were refreshed, on the SAME exported file:
//   P1. npx tsx scripts/backfill-gnet-content.ts --print-post-deploy-select
//       Run the SELECT, save the rows to a NEW file (the first select no longer returns backfilled bookings).
//   P2. npx tsx scripts/backfill-gnet-content.ts --refresh --input <file> [--emit-sql]
//       Same mapper and literal as the backfill, with the refresh guard: the booking is gnet and open AND
//       (special_requests IS NOT NULL OR no passenger and no note rows). The office's note switches survive,
//       because the note upsert in gnet_write_content (96-01) updates body and context only.
//   P3. npx tsx scripts/backfill-gnet-content.ts --clear-legacy --input <same file>
//       One UPDATE setting special_requests NULL for the ids of that file that were planned (a skipped booking is
//       never cleared), and only where content rows already exist. Run it only after P2 was applied.
//
// Flags: --print-select, --print-post-deploy-select, --input <file>, --emit-sql, --refresh, --clear-legacy.

import { readFileSync } from 'node:fs'
import { buildReservationContent } from '../lib/gnet-reservation-content'
import { GnetPayloadSchema, stripUnsafeText } from '../lib/gnet-farmin-schema'
import { isClosedBookingStatus } from '../lib/gnet-intake'

/** The statuses of a finished booking, as a SQL list; kept in step with isClosedBookingStatus by a test. */
export const CLOSED_STATUS_SQL = `'cancelled', 'completed', 'no_show'`

const NO_CONTENT_ROWS = (id: string) =>
  `NOT EXISTS (SELECT 1 FROM public.booking_passengers p WHERE p.booking_id = ${id}) AND NOT EXISTS (SELECT 1 FROM public.booking_notes n WHERE n.booking_id = ${id})`

/** The rows the pre-deploy backfill needs: open GNet bookings without passenger and note rows. */
export const BACKFILL_SELECT_SQL = `SELECT b.id AS booking_id, b.status, g.raw_payload
FROM public.bookings b
JOIN public.gnet_bookings g ON g.booking_id = b.id
WHERE b.booking_source = 'gnet'
  AND b.status NOT IN (${CLOSED_STATUS_SQL})
  AND NOT EXISTS (SELECT 1 FROM public.booking_passengers p WHERE p.booking_id = b.id)
  AND NOT EXISTS (SELECT 1 FROM public.booking_notes n WHERE n.booking_id = b.id)
ORDER BY b.pickup_date, b.pickup_time;`

/**
 * The rows the post-deploy refresh needs: open GNet bookings that still carry the old combined text, or still have no
 * passenger and no note rows (accepted by the old route after the backfill).
 */
export const POST_DEPLOY_SELECT_SQL = `SELECT b.id AS booking_id, b.status, g.raw_payload
FROM public.bookings b
JOIN public.gnet_bookings g ON g.booking_id = b.id
WHERE b.booking_source = 'gnet'
  AND b.status NOT IN (${CLOSED_STATUS_SQL})
  AND (
    b.special_requests IS NOT NULL
    OR (
      NOT EXISTS (SELECT 1 FROM public.booking_passengers p WHERE p.booking_id = b.id)
      AND NOT EXISTS (SELECT 1 FROM public.booking_notes n WHERE n.booking_id = b.id)
    )
  )
ORDER BY b.pickup_date, b.pickup_time;`

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

/**
 * A SQL string literal: wrapped in single quotes with every single quote doubled. This is exact under
 * standard_conforming_strings = on (the Postgres default since 9.1), where a backslash, `$` and `--` inside a
 * quoted literal mean nothing. A NUL cannot be stored in text, so it is refused instead of passed on.
 */
export function sqlLiteral(text: string): string {
  if (text.includes('\u0000')) throw new Error('NUL in SQL literal')
  return `'${text.replace(/'/g, "''")}'`
}

export type SkipReason = 'bad_id' | 'closed' | 'payload_invalid'
export type BackfillPlan = {
  statements: string[]
  touched: string[]
  skipped: Array<{ id: string | null; reason: SkipReason }>
}
export type PlanMode = 'backfill' | 'refresh'

function guardOf(id: string, mode: PlanMode): string {
  const uuid = `'${id}'::uuid`
  const open = `b.id = ${uuid} AND b.booking_source = 'gnet' AND b.status NOT IN (${CLOSED_STATUS_SQL})`
  if (mode === 'refresh') {
    return `WHERE EXISTS (SELECT 1 FROM public.bookings b WHERE ${open} AND (b.special_requests IS NOT NULL OR (${NO_CONTENT_ROWS(uuid)})))`
  }
  return `WHERE EXISTS (SELECT 1 FROM public.bookings b WHERE ${open}) AND ${NO_CONTENT_ROWS(uuid)}`
}

/**
 * Pure: exported rows `{ booking_id, status, raw_payload }` in, guarded statements out. Never throws on a bad row;
 * a row that cannot be planned is skipped with a reason. Same rows in, same statements out.
 */
export function planBackfill(rows: unknown[], options: { mode?: PlanMode } = {}): BackfillPlan {
  const mode: PlanMode = options.mode ?? 'backfill'
  const plan: BackfillPlan = { statements: [], touched: [], skipped: [] }
  for (const row of Array.isArray(rows) ? rows : []) {
    const record = row !== null && typeof row === 'object' && !Array.isArray(row) ? (row as Record<string, unknown>) : {}
    const rawId = record.booking_id
    if (!isUuid(rawId)) {
      plan.skipped.push({ id: null, reason: 'bad_id' })
      continue
    }
    const id = rawId.toLowerCase()
    if (typeof record.status === 'string' && isClosedBookingStatus(record.status)) {
      plan.skipped.push({ id, reason: 'closed' })
      continue
    }
    const raw = record.raw_payload
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      plan.skipped.push({ id, reason: 'payload_invalid' })
      continue
    }
    try {
      const parsed = GnetPayloadSchema.safeParse(stripUnsafeText(raw))
      if (!parsed.success) {
        plan.skipped.push({ id, reason: 'payload_invalid' })
        continue
      }
      const content = buildReservationContent(parsed.data)
      plan.statements.push(
        `SELECT public.gnet_write_content('${id}'::uuid, ${sqlLiteral(JSON.stringify(content))}::jsonb) ${guardOf(id, mode)};`,
      )
      if (!plan.touched.includes(id)) plan.touched.push(id)
    } catch {
      plan.skipped.push({ id, reason: 'payload_invalid' })
    }
  }
  return plan
}

/**
 * One UPDATE that clears the old combined text for the given ids: only GNet, open bookings that already have
 * passenger, note or location-part rows. Null for an empty list; throws on an id that is not a UUID.
 */
export function clearLegacyStatement(ids: string[]): string | null {
  if (ids.length === 0) return null
  for (const id of ids) {
    if (!isUuid(id)) throw new Error('invalid booking id')
  }
  const list = ids.map((id) => `'${id.toLowerCase()}'::uuid`).join(', ')
  return (
    `UPDATE public.bookings SET special_requests = NULL ` +
    `WHERE id IN (${list}) AND booking_source = 'gnet' AND status NOT IN (${CLOSED_STATUS_SQL}) AND special_requests IS NOT NULL ` +
    `AND (EXISTS (SELECT 1 FROM public.booking_passengers p WHERE p.booking_id = bookings.id) ` +
    `OR EXISTS (SELECT 1 FROM public.booking_notes n WHERE n.booking_id = bookings.id) ` +
    `OR EXISTS (SELECT 1 FROM public.booking_location_parts l WHERE l.booking_id = bookings.id));`
  )
}

/** The clear statement for the ids of one exported file that were actually planned (a skipped row is never cleared). */
export function clearLegacyForRows(rows: unknown[]): string | null {
  return clearLegacyStatement(planBackfill(rows).touched)
}

// ── CLI ────────────────────────────────────────────────────────────────────

/** The exported file: a JSON array of rows, or an object holding the array under `rows`/`data`. */
function readRows(file: string): unknown[] {
  const text = readFileSync(file, 'utf8')
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    // An MCP answer can wrap the array in text; take the outermost array.
    const start = text.indexOf('[')
    const end = text.lastIndexOf(']')
    if (start < 0 || end <= start) throw new Error('input file holds no JSON array')
    parsed = JSON.parse(text.slice(start, end + 1))
  }
  if (typeof parsed === 'string') parsed = JSON.parse(parsed)
  if (Array.isArray(parsed)) return parsed
  if (parsed !== null && typeof parsed === 'object') {
    const inner = (parsed as Record<string, unknown>).rows ?? (parsed as Record<string, unknown>).data
    if (Array.isArray(inner)) return inner
  }
  throw new Error('input file holds no row array')
}

/** The CLI body; exported so a test can drive it. Returns the exit code. */
export function main(argv: string[]): number {
  const flag = (name: string) => argv.includes(name)
  const err = (line: string) => process.stderr.write(`${line}\n`)

  if (flag('--print-select')) {
    process.stdout.write(`${BACKFILL_SELECT_SQL}\n`)
    return 0
  }
  if (flag('--print-post-deploy-select')) {
    process.stdout.write(`${POST_DEPLOY_SELECT_SQL}\n`)
    return 0
  }

  const inputIndex = argv.indexOf('--input')
  const file = inputIndex >= 0 ? argv[inputIndex + 1] : undefined
  if (!file || file.startsWith('--')) {
    err('usage: backfill-gnet-content.ts (--print-select | --print-post-deploy-select | --input <file> [--refresh] [--emit-sql] [--clear-legacy])')
    return 2
  }
  const rows = readRows(file)

  if (flag('--clear-legacy')) {
    const statement = clearLegacyForRows(rows)
    if (statement === null) err('nothing to clear')
    else process.stdout.write(`${statement}\n`)
    return 0
  }

  const mode: PlanMode = flag('--refresh') ? 'refresh' : 'backfill'
  const plan = planBackfill(rows, { mode })
  err(`mode=${mode} rows=${rows.length} statements=${plan.statements.length} skipped=${plan.skipped.length}`)
  for (const skip of plan.skipped) err(`skipped id=${skip.id ?? 'none'} reason=${skip.reason}`)
  err(`touched=${plan.touched.join(',')}`)
  if (flag('--emit-sql')) process.stdout.write(`${plan.statements.join('\n')}${plan.statements.length ? '\n' : ''}`)
  else err('dry run: no SQL printed (add --emit-sql)')
  return 0
}

// Runs only when the file itself is the entry point; importing it from a test executes nothing.
if (/backfill-gnet-content\.[cm]?[jt]s$/.test(process.argv[1] ?? '')) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    process.stderr.write(`backfill-gnet-content failed: ${error instanceof Error ? error.message : 'unknown error'}\n`)
    process.exitCode = 1
  }
}
