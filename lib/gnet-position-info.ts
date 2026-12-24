/**
 * Phase 101 (D-30, D-31, A-09): what dispatch can know about the position feed of a partner trip. Server module.
 *
 * A summary is worked out when a list is read, from the delivery facts on the driver's assignment row and the ledger
 * rows the list already holds. No scheduler and no stored state decides it. The facts hold no coordinate (D-26).
 *
 * The delivery-fact columns exist only after migration 123. A select that names a column the database does not have
 * fails as a whole, so they are read by the one select of this file and added to no other select.
 */
import { pickCurrentAssignment } from '@/lib/fleet'
import { isPositionWindowStatus } from '@/lib/gnet-position-rules'

// Minimal structural type of the service client, like lib/gnet-test-flag-read.ts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ServiceClient = { from: (table: string) => any }

/** The one read of the delivery facts: what pickCurrentAssignment needs, and the facts the summary reads. */
const POSITION_FACTS_SELECT =
  'booking_id, driver_id, status, released_at, created_at, ' +
  'gps_last_delivered_at, gps_delivered_count, gps_last_error, gps_last_error_at, gps_phone_state'

/** A position that reached GNet at most this long ago is "arriving"; silence longer than this is "none" (D-30). */
export const POSITION_SILENT_AFTER_MS = 120_000

export type GnetPositionState =
  | 'not_started'
  | 'waiting'
  | 'arriving'
  | 'none'
  | 'not_shared'
  | 'ended'
  | 'unknown'

export interface GnetPositionSummary {
  state: GnetPositionState
  /** Set when state is waiting: for EN_ROUTE to reach GNet, or for the first position of the phone. */
  waitingFor: 'en_route' | 'first_position' | null
  /** When the last position reached GNet. */
  lastDeliveredAt: string | null
  /** How many positions reached GNet on the current assignment. */
  deliveredCount: number
  /** Whole minutes without a position at GNet; set when state is none, null otherwise. */
  silentMinutes: number | null
  /** Why the phone is not sharing, by its last word; set when state is not_shared, null otherwise. */
  phoneState: 'denied' | 'unavailable' | null
  /** The last failure code, only while no position has reached GNet after it. */
  errorCode: string | null
}

/** One gnet_status_pushes row as the window rule reads it. */
export interface PositionLedgerRow {
  code: string
  kind: string
  state: string
  delivered_at: string | null
}

/** The delivery facts of one assignment. Times, one counter and two short codes; no coordinate exists (D-26). */
export interface PositionFacts {
  gps_last_delivered_at: string | null
  gps_delivered_count: number | null
  gps_last_error: string | null
  gps_last_error_at: string | null
  gps_phone_state: string | null
  /** When the assignment the facts belong to started: that driver got the trip then. */
  created_at: string | null
}

export type PositionWindow =
  | { state: 'not_started' | 'waiting' | 'ended' | 'unknown' }
  | { state: 'open'; enRouteAt: string | null }

/** One GNet booking of a page, from what the list already holds. */
export interface PositionPageRow {
  bookingId: string
  status: string | null
  driverId: string | null
  exchangeClosed: boolean
  /** How many GNet records the page holds for this booking. */
  gnetRows: number
  /** Null when the ledger could not be read. */
  ledger: PositionLedgerRow[] | null
}

interface PositionFactsRow extends PositionFacts {
  booking_id: string
  driver_id: string
  status: string | null
  released_at: string | null
  created_at: string
}

/** The status codes a ledger may hold while the window is open: the later-code check of migration 123. */
export const POSITION_EARLY_CODES = ['CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION'] as const

const NOT_STARTED_STATUSES = new Set(['unpaid', 'pending', 'confirmed', 'assigned'])
const ENDED_STATUSES = new Set(['on_board', 'completed', 'cancelled', 'no_show'])

/**
 * Pure: the window of one booking, read the way the database gate reads it (driver_position_report, migration 123).
 * A later code closes it in ANY state of its row, superseded included: the gate does the same.
 */
export function positionWindow(input: {
  status: string | null
  exchangeClosed: boolean
  ledger: PositionLedgerRow[] | null
}): PositionWindow {
  const { status, exchangeClosed, ledger } = input
  if (status !== null && NOT_STARTED_STATUSES.has(status)) return { state: 'not_started' }
  if (status !== null && ENDED_STATUSES.has(status)) return { state: 'ended' }
  if (!isPositionWindowStatus(status)) return { state: 'unknown' }

  if (exchangeClosed) return { state: 'ended' }
  if (ledger === null) return { state: 'unknown' }
  const steps = ledger.filter((row) => row.kind === 'status')
  if (steps.some((row) => !(POSITION_EARLY_CODES as readonly string[]).includes(row.code))) return { state: 'ended' }
  const enRoute = steps.find((row) => row.code === 'EN_ROUTE' && row.state === 'delivered')
  return enRoute ? { state: 'open', enRouteAt: enRoute.delivered_at } : { state: 'waiting' }
}

function emptySummary(state: GnetPositionState): GnetPositionSummary {
  return {
    state,
    waitingFor: null,
    lastDeliveredAt: null,
    deliveredCount: 0,
    silentMinutes: null,
    phoneState: null,
    errorCode: null,
  }
}

/** The instant of a stored time; a time that cannot be parsed reads as absent. */
function instant(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

function wholeCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

/**
 * Pure: what dispatch can read about one booking. `facts` is the row of the current assignment, null when the booking
 * has none (nothing was delivered yet) and 'unreadable' when it could not be read, which is never shown as silence.
 * The clock is the server's.
 *
 * "not shared" follows the stored phone state alone. The gate writes 'sharing' with every position it accepts, so
 * 'denied' or 'unavailable' still standing means no position was accepted after that report. The delivery stamp says
 * nothing about it: it is written when the relay ends, after the phone got its answer, and can be younger than a report
 * the phone sent in between.
 */
export function summarizeGnetPosition(input: {
  window: PositionWindow
  facts: PositionFacts | null | 'unreadable'
  nowMs?: number
}): GnetPositionSummary {
  const { window, facts, nowMs = Date.now() } = input
  if (window.state === 'waiting') return { ...emptySummary('waiting'), waitingFor: 'en_route' }
  if (window.state !== 'open') return emptySummary(window.state)
  if (facts === 'unreadable') return emptySummary('unknown')

  const deliveredMs = instant(facts?.gps_last_delivered_at)
  /** Is this stored moment newer than the last delivery, or is there no delivery at all? */
  const afterDelivery = (value: unknown): boolean => {
    if (deliveredMs === null) return true
    const ms = instant(value)
    return ms !== null && ms > deliveredMs
  }
  const summary: GnetPositionSummary = {
    ...emptySummary('unknown'),
    lastDeliveredAt: deliveredMs === null ? null : (facts?.gps_last_delivered_at ?? null),
    deliveredCount: wholeCount(facts?.gps_delivered_count),
    errorCode: facts?.gps_last_error && afterDelivery(facts.gps_last_error_at) ? facts.gps_last_error : null,
  }

  const phone = facts?.gps_phone_state
  if (phone === 'denied' || phone === 'unavailable') {
    return { ...summary, state: 'not_shared', phoneState: phone }
  }
  if (deliveredMs !== null && nowMs - deliveredMs <= POSITION_SILENT_AFTER_MS) {
    return { ...summary, state: 'arriving' }
  }

  // The silence counts from the latest of the last delivery, EN_ROUTE and the start of the current assignment, so a
  // phone has its first two minutes: also the phone of a driver put on a trip that is already on its way.
  const since = [deliveredMs, instant(window.enRouteAt), instant(facts?.created_at)].filter(
    (ms): ms is number => ms !== null,
  )
  if (since.length === 0) return summary
  const silentMs = nowMs - Math.max(...since)
  if (silentMs <= POSITION_SILENT_AFTER_MS) return { ...summary, state: 'waiting', waitingFor: 'first_position' }
  return { ...summary, state: 'none', silentMinutes: Math.floor(silentMs / 60_000) }
}

/**
 * The one read of the facts, with its own try. Null when it could not be made (before migration 123 the database
 * answers 42703): the caller then says "unknown" instead of pretending that nothing arrived. A log line holds the tag
 * and a database code, never a message, a row or an id.
 */
async function readFacts(supabase: ServiceClient, bookingIds: string[]): Promise<PositionFactsRow[] | null> {
  let code: string
  try {
    const { data, error } = await supabase
      .from('driver_assignments')
      .select(POSITION_FACTS_SELECT)
      .in('booking_id', bookingIds)
    if (!error) return (data as PositionFactsRow[] | null) ?? []
    const raw = (error as { code?: unknown }).code
    code = typeof raw === 'string' && raw !== '' ? raw : 'unknown'
  } catch {
    code = 'exception'
  }
  console.error(`[gnet-position-info] read failed code=${code}`)
  return null
}

/**
 * The summaries of the GNet bookings of one page, by booking id. At most ONE read, and only when at least one booking
 * is inside the window.
 */
export async function loadPositionSummaries(
  rows: PositionPageRow[],
  supabase: ServiceClient,
  nowMs: number = Date.now(),
): Promise<Map<string, GnetPositionSummary>> {
  const summaries = new Map<string, GnetPositionSummary>()
  const open: Array<{ row: PositionPageRow; window: PositionWindow }> = []
  for (const row of rows) {
    // A-10: the gate refuses a booking with several GNet records, so inside the window nothing is claimed for it.
    const window: PositionWindow =
      row.gnetRows > 1 && isPositionWindowStatus(row.status) ? { state: 'unknown' } : positionWindow(row)
    if (window.state === 'open') open.push({ row, window })
    else summaries.set(row.bookingId, summarizeGnetPosition({ window, facts: null, nowMs }))
  }
  if (open.length === 0) return summaries

  const rowsOfFacts = await readFacts(
    supabase,
    open.map(({ row }) => row.bookingId),
  )

  for (const { row, window } of open) {
    let facts: PositionFacts | null | 'unreadable' = 'unreadable'
    if (rowsOfFacts !== null) {
      // The select carries no assignment id; pickCurrentAssignment uses one only to break a tie of two equal instants.
      const own = rowsOfFacts.filter((f) => f.booking_id === row.bookingId).map((f) => ({ ...f, id: '' }))
      facts = pickCurrentAssignment(own, row.driverId)
    }
    summaries.set(row.bookingId, summarizeGnetPosition({ window, facts, nowMs }))
  }
  return summaries
}
