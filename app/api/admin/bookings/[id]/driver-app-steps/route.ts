import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { DRIVER_STEPS, DRIVER_STEP_TARGET, type DriverStep } from '@/lib/booking-status'

// Phase 104 plan 104-10 (API-06, O-9): the steps of one booking that were made in the driver app, each with the moment of
// the tap and the moment it reached the server. Evidence for the office only: waiting and no-show count from the
// server's own clock, and nothing here decides anything.
//
// Which rows of public.driver_app_actions (migration 126, lib/driver-api/replay.ts) are steps the app made:
//   2xx without a replay mark        this action made the step, also after a failure that was repeated
//   2xx with a replay mark, or a     this action changed nothing
//   refusal given in the first run
//   no answer, or any answer of a    the first attempt may have changed the status before it failed, but the office or
//   take-over that did not make      the web cabinet may have made the step as well: it counts when booking_status_log
//   the change itself                holds this driver's entry for this step, written while that attempt was running
//
// "Could not be read" is never told as "no steps": the actions that cannot be read are a 503, and steps shown without the
// status log carry incomplete true. Only a table that is not there yet (before migration 126) is an empty list.

export interface AppStep {
  kind: 'step' | 'request_no_show'
  /** The step for kind 'step', null for a no-show request. */
  step: DriverStep | null
  tappedAt: string
  receivedAt: string
}

// A run makes its change within seconds of the arrival. One that hung for longer than 30 is left out: a missing line is
// better than one for a step that was made elsewhere. The seconds before the arrival cover a difference between the
// clocks of the server and the database.
const LOG_BEFORE_MS = 5_000
const LOG_AFTER_MS = 30_000

/** The two codes of "the table is not there": Postgres and PostgREST. */
const NO_TABLE_CODES = ['42P01', 'PGRST205']

const NO_STORE = { 'Cache-Control': 'no-store' }
const idSchema = z.string().uuid()

interface ActionRow {
  kind: AppStep['kind']
  detail: string | null
  driver_id: string
  tapped_at: string
  received_at: string
  claimed_at: string
  action_id: string
  http_status: number | null
  response: { replay?: unknown } | null
}

interface LogRow {
  event: string
  to_status: string | null
  actor_type: string
  actor_id: string | null
  created_at: string
}

const stepOf = (row: ActionRow): DriverStep | null =>
  row.kind === 'step' ? (DRIVER_STEPS.find((step) => step === row.detail) ?? null) : null

/** One driver's one step: repeated attempts share it. */
const stepKey = (row: ActionRow) => `${row.driver_id}|${row.kind}|${row.detail ?? ''}`

/**
 * A take-over that did not make the change itself. Only such a one leaves claimed_at later than received_at: a run that
 * made the change writes its own arrival into both (runOnce), and a released claim has 1970 and no answer.
 */
const foundByTakeover = (row: ActionRow) => Date.parse(row.claimed_at) > Date.parse(row.received_at)

const answeredDone = (row: ActionRow) =>
  row.http_status !== null && row.http_status >= 200 && row.http_status < 300 && row.response?.replay !== true

const madeByItsAnswer = (row: ActionRow) => answeredDone(row) && !foundByTakeover(row)

const mayHaveActed = (row: ActionRow) =>
  row.http_status === null || (foundByTakeover(row) && (row.http_status >= 400 || answeredDone(row)))

function loggedForAttempt(row: ActionRow, log: LogRow[]): boolean {
  const arrived = Date.parse(row.received_at)
  const step = stepOf(row)
  return log.some((entry) => {
    if (entry.actor_type !== 'driver' || entry.actor_id !== row.driver_id) return false
    // A no-show entry carries the status 'on_location' too, so the event decides what an entry is about.
    const about =
      row.kind === 'request_no_show'
        ? entry.event === 'no_show_requested'
        : step !== null && entry.event === 'status_change' && entry.to_status === DRIVER_STEP_TARGET[step]
    const after = Date.parse(entry.created_at) - arrived
    return about && after >= -LOG_BEFORE_MS && after <= LOG_AFTER_MS
  })
}

const byArrival = (a: ActionRow, b: ActionRow) =>
  Date.parse(a.received_at) - Date.parse(b.received_at) || (a.action_id < b.action_id ? -1 : 1)

/** Attempts without a good answer whose step has none either: only these need the status log. */
function openAttempts(rows: ActionRow[]): ActionRow[] {
  const answered = new Set(rows.filter(madeByItsAnswer).map(stepKey))
  return rows.filter((row) => mayHaveActed(row) && !answered.has(stepKey(row)))
}

function appSteps(rows: ActionRow[], log: LogRow[]): AppStep[] {
  const earliest = new Map<string, ActionRow>()
  for (const row of openAttempts(rows).sort(byArrival)) {
    if (!earliest.has(stepKey(row)) && loggedForAttempt(row, log)) earliest.set(stepKey(row), row)
  }
  return [...rows.filter(madeByItsAnswer), ...earliest.values()].sort(byArrival).map((row) => ({
    kind: row.kind,
    step: stepOf(row),
    tappedAt: row.tapped_at,
    receivedAt: row.received_at,
  }))
}

const codeOf = (error: unknown) => (error as { code?: string } | null)?.code ?? 'unknown'

interface StepsRead {
  steps: AppStep[]
  /** The status log could not be read, so a step may be missing. */
  incomplete?: true
}

/** Null when the actions could not be read. */
async function readSteps(bookingId: string): Promise<StepsRead | null> {
  const supabase = createSupabaseServiceClient()
  const { data, error } = await supabase
    .from('driver_app_actions')
    .select('kind, detail, driver_id, tapped_at, received_at, claimed_at, action_id, http_status, response')
    .eq('booking_id', bookingId)
    .in('kind', ['step', 'request_no_show'])
  if (error) {
    console.error(`[driver-app-steps] actions read failed booking=${bookingId} code=${codeOf(error)}`)
    return NO_TABLE_CODES.includes(codeOf(error)) ? { steps: [] } : null
  }
  const rows = (data ?? []) as ActionRow[]
  if (openAttempts(rows).length === 0) return { steps: appSteps(rows, []) }

  const log = await supabase
    .from('booking_status_log')
    .select('event, to_status, actor_type, actor_id, created_at')
    .eq('booking_id', bookingId)
    .eq('actor_type', 'driver')
  if (log.error) {
    console.error(`[driver-app-steps] log read failed booking=${bookingId} code=${codeOf(log.error)}`)
    return { steps: appSteps(rows, []), incomplete: true }
  }
  return { steps: appSteps(rows, (log.data ?? []) as LogRow[]) }
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { id: bookingId } = await params
  if (!idSchema.safeParse(bookingId).success) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  let read: StepsRead | null = null
  try {
    read = await readSteps(bookingId)
  } catch {
    console.error(`[driver-app-steps] read failed booking=${bookingId} code=exception`)
  }
  if (!read) return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: NO_STORE })
  return NextResponse.json(read, { headers: NO_STORE })
}
