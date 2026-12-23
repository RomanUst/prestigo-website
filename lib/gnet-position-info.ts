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
  'gps_last_delivered_at, gps_delivered_count, gps_last_error, gps_last_error_at, gps_phone_state, gps_phone_state_at'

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
  /** When the last position reached GNet. */
  lastDeliveredAt: string | null
  /** How many positions reached GNet on the current assignment. */
  deliveredCount: number
}

/** One gnet_status_pushes row as the window rule reads it. */
export interface PositionLedgerRow {
  code: string
  kind: string
  state: string
  delivered_at: string | null
}

/** One GNet booking of a page, from what the list already holds. */
export interface PositionPageRow {
  bookingId: string
  status: string | null
  driverId: string | null
  exchangeClosed: boolean
  /** Null when the ledger could not be read. */
  ledger: PositionLedgerRow[] | null
}

interface PositionFactsRow {
  booking_id: string
  driver_id: string
  status: string | null
  released_at: string | null
  created_at: string
  gps_last_delivered_at: string | null
  gps_delivered_count: number | null
}

const NOT_STARTED_STATUSES = new Set(['unpaid', 'pending', 'confirmed', 'assigned'])
const ENDED_STATUSES = new Set(['on_board', 'completed', 'cancelled', 'no_show'])

function emptySummary(state: GnetPositionState): GnetPositionSummary {
  return { state, lastDeliveredAt: null, deliveredCount: 0 }
}

/** The state of a row whose window is not open, or null when the facts of the assignment are needed. */
function closedState(row: PositionPageRow): GnetPositionState | null {
  if (row.status !== null && NOT_STARTED_STATUSES.has(row.status)) return 'not_started'
  if (row.status !== null && ENDED_STATUSES.has(row.status)) return 'ended'
  return isPositionWindowStatus(row.status) ? null : 'unknown'
}

function summarizeOpen(facts: PositionFactsRow | null, nowMs: number): GnetPositionSummary {
  const lastDeliveredAt = facts?.gps_last_delivered_at ?? null
  if (lastDeliveredAt !== null && nowMs - Date.parse(lastDeliveredAt) <= POSITION_SILENT_AFTER_MS) {
    return { state: 'arriving', lastDeliveredAt, deliveredCount: facts?.gps_delivered_count ?? 0 }
  }
  return emptySummary('unknown')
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
  const open: PositionPageRow[] = []
  for (const row of rows) {
    const state = closedState(row)
    if (state === null) open.push(row)
    else summaries.set(row.bookingId, emptySummary(state))
  }
  if (open.length === 0) return summaries

  const { data } = await supabase
    .from('driver_assignments')
    .select(POSITION_FACTS_SELECT)
    .in(
      'booking_id',
      open.map((row) => row.bookingId),
    )
  const facts = (data as PositionFactsRow[] | null) ?? []

  for (const row of open) {
    // The select carries no assignment id; pickCurrentAssignment uses one only to break a tie of two equal instants.
    const own = facts.filter((f) => f.booking_id === row.bookingId).map((f) => ({ ...f, id: '' }))
    summaries.set(row.bookingId, summarizeOpen(pickCurrentAssignment(own, row.driverId), nowMs))
  }
  return summaries
}
