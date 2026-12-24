import { createSupabaseServiceClient } from '@/lib/supabase'
import {
  CLOSE_CORRECTION_WINDOW_DAYS,
  DECLINE_REASON_CODES,
  GNET_PUSH_CODES,
  GNET_PUSH_MAX_AUTO_RETRIES,
  gnetChainRank,
  type GnetDeclineReason,
  type GnetPushCode,
  type GnetPushSummary,
} from '@/lib/gnet-push-state'
import { summarizePartnerChanges, type GnetPartnerChangeSummary, type PartnerEventRow } from '@/lib/gnet-partner-change'
import { loadPositionSummaries, type GnetPositionSummary } from '@/lib/gnet-position-info'
import { isGnetPositionEnabled } from '@/lib/gnet-position-rules'

/**
 * What an operator needs to see on a GNet booking: the partner's requested type, the class it maps to, whether that
 * mapping is exact, the price calculation state and the partner account. Read from the intake snapshot
 * (gnet_bookings), never from raw_payload, and without the pickup zone columns (D-11, D-14).
 */
export interface AdminBookingGnet {
  requested_vehicle_type: string | null
  mapped_vehicle_class: string | null
  mapping_exact: boolean | null
  price_calc_state: 'pending' | 'done' | 'failed' | null
  partner: {
    id: string
    name: string
    account_number: string | null
    review_state: 'to_review' | 'reviewed'
    /** True when the partner row has no account number (a service record, not a real partner account). */
    is_service_record: boolean
    /**
     * Phase 100 (D-12): the partner is flagged as a test sender. Optional so rows and fixtures without it keep
     * compiling; missing means not a test sender.
     */
    is_test?: boolean
  } | null
  /**
   * Phase 97: the status exchange with the partner (what is delivered, what failed, what waits). Optional so rows and
   * fixtures without it keep compiling; missing and null both mean "no summary". Null when the ledger read failed.
   */
  push?: GnetPushSummary | null
  /**
   * Phase 99 (D-05, D-07, D-13, D-16, D-17, D-18): what the partner changed, cancelled or was refused, and what the
   * office and the driver have not seen yet. Display data; optional like `push`, and null when the events read failed.
   */
  partner_changes?: GnetPartnerChangeSummary | null
  /**
   * Phase 101 (D-30): whether the driver's position reaches GNet, worked out when the list is read. Absent while the
   * feature is switched off (and when the summary itself failed). Display data.
   */
  position?: GnetPositionSummary
}

interface GnetRow {
  booking_id: string
  requested_vehicle_type: string | null
  mapped_vehicle_class: string | null
  mapping_exact: boolean | null
  price_calc_state: AdminBookingGnet['price_calc_state']
  exchange_closed_at?: string | null
  exchange_closed_code?: string | null
  declined_at?: string | null
  decline_reason_code?: string | null
  decline_comment?: string | null
  closed_total_eur?: number | string | null
  agreed_amount_eur?: number | string | null
  reference_amount_eur?: number | string | null
  reference_calc_state?: string | null
  partner: GnetPartnerRow | GnetPartnerRow[] | null
}

interface GnetPartnerRow {
  id: string
  name: string
  account_number: string | null
  review_state: 'to_review' | 'reviewed'
  is_test?: boolean | null
}

// Explicit column list: no raw_payload, no pickup_tz / pickup_tz_source, no passenger data (T-95-19).
const GNET_INFO_SELECT =
  'booking_id, requested_vehicle_type, mapped_vehicle_class, mapping_exact, price_calc_state, ' +
  'exchange_closed_at, exchange_closed_code, declined_at, decline_reason_code, decline_comment, ' +
  'closed_total_eur, agreed_amount_eur, reference_amount_eur, reference_calc_state, ' +
  'partner:gnet_partners(id, name, account_number, review_state, is_test)'

/**
 * The only part of a failure that reaches the log: the database error code, 'unknown' without one. Database error text
 * can carry partner data or schema detail, so it is never printed; a thrown error is logged as 'exception'.
 */
function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null | undefined)?.code
  return typeof code === 'string' && code !== '' ? code : 'unknown'
}

/**
 * Adds `gnet` to every booking_source 'gnet' row with one query for the whole list. Site and manual rows are returned
 * untouched. Display enrichment must never break the list: on any failure the rows come back unchanged and the log
 * carries a step name and a code only.
 */
export async function attachGnetInfo<
  T extends {
    id: string
    booking_source?: string | null
    status?: string | null
    amount_eur?: number | string | null
    driver_id?: string | null
  },
>(
  rows: T[],
): Promise<Array<T & { gnet?: AdminBookingGnet }>> {
  const ids = rows.filter((row) => row.booking_source === 'gnet').map((row) => row.id)
  if (ids.length === 0) return rows

  let data: GnetRow[] | null
  try {
    const supabase = createSupabaseServiceClient()
    const res = await supabase.from('gnet_bookings').select(GNET_INFO_SELECT).in('booking_id', ids)
    if (res.error) {
      console.error(`[gnet-booking-info] read failed code=${errorCode(res.error)}`)
      return rows
    }
    data = (res.data as unknown as GnetRow[] | null) ?? []
  } catch {
    console.error('[gnet-booking-info] read failed code=exception')
    return rows
  }

  // One query each for the ledger and the partner events of every GNet booking on the page. A failed read leaves only
  // its own summary null and the rest intact.
  const [ledgerByBooking, eventsByBooking] = await Promise.all([readLedgerRows(ids), readPartnerEvents(ids)])
  const bookingById = new Map(rows.map((row) => [row.id, row] as const))

  const byBooking = new Map<string, AdminBookingGnet>()
  for (const r of data) {
    const p = Array.isArray(r.partner) ? (r.partner[0] ?? null) : r.partner
    const own = bookingById.get(r.booking_id)
    const ledgerRows = ledgerByBooking === null ? null : (ledgerByBooking.get(r.booking_id) ?? [])
    byBooking.set(r.booking_id, {
      requested_vehicle_type: r.requested_vehicle_type ?? null,
      mapped_vehicle_class: r.mapped_vehicle_class ?? null,
      mapping_exact: r.mapping_exact ?? null,
      price_calc_state: r.price_calc_state ?? null,
      partner: p
        ? {
            id: p.id,
            name: p.name,
            account_number: p.account_number ?? null,
            review_state: p.review_state,
            is_service_record: p.account_number === null || p.account_number === undefined,
            is_test: p.is_test === true,
          }
        : null,
      push:
        ledgerRows === null
          ? null
          : summarizeGnetPush({
              rows: ledgerRows,
              gnet: {
                exchange_closed_at: r.exchange_closed_at ?? null,
                exchange_closed_code: r.exchange_closed_code ?? null,
                declined_at: r.declined_at ?? null,
                decline_reason_code: r.decline_reason_code ?? null,
                decline_comment: r.decline_comment ?? null,
                closed_total_eur: r.closed_total_eur ?? null,
                agreed_amount_eur: r.agreed_amount_eur ?? null,
              },
              booking: { status: own?.status ?? '', amount_eur: own?.amount_eur ?? null },
            }),
      partner_changes:
        eventsByBooking === null
          ? null
          : summarizePartnerChanges(eventsByBooking.get(r.booking_id) ?? [], {
              referenceAmountEur: r.reference_amount_eur ?? null,
              referenceState: r.reference_calc_state ?? null,
              bookingStatus: own?.status ?? null,
              bookingDriverId: own?.driver_id ?? null,
            }),
    })
  }

  // Phase 101 (D-30): with the switch off nothing below runs. The summary is display data: whatever it throws, the rows
  // stay as they are.
  if (isGnetPositionEnabled()) {
    try {
      // The map above keeps one record per booking; a booking with two must be told apart (A-10).
      const recordsOf = new Map<string, number>()
      for (const r of data) recordsOf.set(r.booking_id, (recordsOf.get(r.booking_id) ?? 0) + 1)
      const summaries = await loadPositionSummaries(
        data.map((r) => {
          const own = bookingById.get(r.booking_id)
          return {
            bookingId: r.booking_id,
            status: own?.status ?? null,
            driverId: own?.driver_id ?? null,
            exchangeClosed: Boolean(r.exchange_closed_at),
            gnetRows: recordsOf.get(r.booking_id) ?? 1,
            ledger: ledgerByBooking === null ? null : (ledgerByBooking.get(r.booking_id) ?? []),
          }
        }),
        createSupabaseServiceClient(),
      )
      for (const [bookingId, summary] of summaries) {
        const gnet = byBooking.get(bookingId)
        if (gnet) gnet.position = summary
      }
    } catch {
      console.error('[gnet-booking-info] position summary failed code=exception')
    }
  }

  return rows.map((row) => {
    const gnet = byBooking.get(row.id)
    return gnet ? { ...row, gnet } : row
  })
}

// == Phase 97: the status push summary ================================================================================

/** One gnet_status_pushes row as the summary reads it (explicit columns, never extras). */
export interface GnetLedgerSummaryRow {
  seq: number
  code: string
  kind: string
  state: string
  failed_attempts: number
  last_error: string | null
  last_attempt_at: string | null
  next_attempt_at: string | null
  delivered_at: string | null
}

/** The gnet_bookings columns the summary needs. */
export interface GnetPushStateColumns {
  exchange_closed_at: string | null
  exchange_closed_code: string | null
  declined_at: string | null
  decline_reason_code: string | null
  decline_comment: string | null
  closed_total_eur: number | string | null
  agreed_amount_eur: number | string | null
}

const OPEN_STATES = new Set(['pending', 'sending', 'failed', 'exhausted', 'refused'])
const ERROR_MAX = 200

const LEDGER_COLUMNS =
  'booking_id, seq, code, kind, state, failed_attempts, last_error, last_attempt_at, next_attempt_at, delivered_at'
const PUSH_STATE_COLUMNS =
  'exchange_closed_at, exchange_closed_code, declined_at, decline_reason_code, decline_comment, closed_total_eur, agreed_amount_eur'

function isPushCode(code: string): code is GnetPushCode {
  return (GNET_PUSH_CODES as readonly string[]).includes(code)
}

function cut(text: string | null | undefined): string | null {
  if (typeof text !== 'string' || text === '') return null
  return text.slice(0, ERROR_MAX)
}

function positiveNumber(value: unknown): number | null {
  const n = Number(value)
  return value !== null && value !== undefined && Number.isFinite(n) && n > 0 ? n : null
}

function reasonOrOther(code: string | null): GnetDeclineReason {
  return (DECLINE_REASON_CODES as readonly string[]).includes(code ?? '') ? (code as GnetDeclineReason) : 'other'
}

/**
 * Pure: the push summary of one booking from its ledger rows (any order), its gnet_bookings state columns and its
 * booking status and amount. Free-text errors are cut to 200 characters; nothing here reads raw_payload or extras.
 */
export function summarizeGnetPush(input: {
  rows: GnetLedgerSummaryRow[]
  gnet: GnetPushStateColumns
  booking: { status: string; amount_eur: number | string | null }
  /** The clock of the correction window (D-21); defaults to Date.now(). */
  nowMs?: number
}): GnetPushSummary {
  const rows = [...input.rows].sort((a, b) => a.seq - b.seq)
  const { gnet, booking } = input

  let furthestDelivered: GnetPushCode | null = null
  let furthestRank = 0
  let lastDelivered: GnetPushSummary['lastDelivered'] = null
  for (const row of rows) {
    if (row.state !== 'delivered' || !isPushCode(row.code)) continue
    if (row.delivered_at) lastDelivered = { code: row.code, at: row.delivered_at }
    if (row.kind !== 'status') continue
    const rank = gnetChainRank(row.code)
    if (rank !== null && rank > furthestRank) {
      furthestRank = rank
      furthestDelivered = row.code
    }
  }

  const open = rows.filter((row) => OPEN_STATES.has(row.state))
  const head = open[0]
  const failed: GnetPushSummary['failed'] =
    head && (head.state === 'failed' || head.state === 'exhausted') && isPushCode(head.code)
      ? {
          code: head.code,
          at: head.last_attempt_at,
          error: cut(head.last_error),
          nextAttemptAt: head.next_attempt_at,
          retriesLeft: Math.max(0, GNET_PUSH_MAX_AUTO_RETRIES + 1 - head.failed_attempts),
          exhausted: head.state === 'exhausted',
        }
      : null

  const refused = rows.find((row) => row.code === 'CANCEL' && row.state === 'refused')
  const refusedCancel = refused ? { at: refused.last_attempt_at, error: cut(refused.last_error) } : null

  const exchangeOpen = !gnet.exchange_closed_at
  const waiting = open.length
  const closeRequested = rows.some((row) => row.kind === 'status' && row.code === 'CLOSE' && row.state !== 'superseded')
  const awaitingClose = booking.status === 'completed' && exchangeOpen

  // D-21: an exchange closed by CLOSE can be corrected for 30 days (the window of migration 114, inclusive).
  let correctableUntil: string | null = null
  if (gnet.exchange_closed_at && gnet.exchange_closed_code === 'CLOSE') {
    const closedMs = Date.parse(gnet.exchange_closed_at)
    if (Number.isFinite(closedMs)) {
      correctableUntil = new Date(closedMs + CLOSE_CORRECTION_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString()
    }
  }
  const nowMs = input.nowMs ?? Date.now()
  const correctionOpen = correctableUntil !== null && nowMs <= Date.parse(correctableUntil)
  const onlyCloseCorrections = open.length > 0 && open.every((row) => row.kind === 'update' && row.code === 'CLOSE')

  return {
    furthestDelivered,
    lastDelivered,
    failed,
    refusedCancel,
    waiting,
    exchangeClosed: gnet.exchange_closed_at
      ? { code: gnet.exchange_closed_code ?? null, at: gnet.exchange_closed_at }
      : null,
    declined: gnet.declined_at
      ? {
          reasonCode: reasonOrOther(gnet.decline_reason_code),
          comment: gnet.decline_comment ?? null,
          at: gnet.declined_at,
        }
      : null,
    awaitingClose,
    closeRequested,
    closePrefillEur: positiveNumber(gnet.agreed_amount_eur) ?? positiveNumber(booking.amount_eur),
    canResend: waiting > 0 && (exchangeOpen || (correctionOpen && onlyCloseCorrections)),
    correctableUntil,
    correctionOpen,
  }
}

/**
 * The push summary of one booking, fresh from the database (the answer of the office actions). Null on any read
 * failure or when the booking is not a GNet booking: a summary is display data and never breaks an answer.
 */
export async function loadGnetPushSummary(bookingId: string): Promise<GnetPushSummary | null> {
  try {
    const supabase = createSupabaseServiceClient()
    const [ledger, gnet, booking] = await Promise.all([
      supabase.from('gnet_status_pushes').select(LEDGER_COLUMNS).eq('booking_id', bookingId),
      supabase.from('gnet_bookings').select(PUSH_STATE_COLUMNS).eq('booking_id', bookingId).maybeSingle(),
      supabase.from('bookings').select('status, amount_eur').eq('id', bookingId).maybeSingle(),
    ])
    if (ledger.error || gnet.error || booking.error || !gnet.data || !booking.data) {
      const code = errorCode(ledger.error ?? gnet.error ?? booking.error)
      console.error(`[gnet-booking-info] push summary read failed booking=${bookingId} code=${code}`)
      return null
    }
    return summarizeGnetPush({
      rows: (ledger.data as unknown as GnetLedgerSummaryRow[] | null) ?? [],
      gnet: gnet.data as unknown as GnetPushStateColumns,
      booking: booking.data as unknown as { status: string; amount_eur: number | string | null },
    })
  } catch {
    console.error(`[gnet-booking-info] push summary failed booking=${bookingId} code=exception`)
    return null
  }
}

/** The ledger rows of many bookings in one query, grouped by booking. Null on any failure (logged by code only). */
async function readLedgerRows(bookingIds: string[]): Promise<Map<string, GnetLedgerSummaryRow[]> | null> {
  try {
    const supabase = createSupabaseServiceClient()
    const res = await supabase.from('gnet_status_pushes').select(LEDGER_COLUMNS).in('booking_id', bookingIds)
    if (res.error) {
      console.error(`[gnet-booking-info] push ledger read failed code=${errorCode(res.error)}`)
      return null
    }
    const grouped = new Map<string, GnetLedgerSummaryRow[]>()
    for (const row of (res.data as unknown as Array<GnetLedgerSummaryRow & { booking_id: string }> | null) ?? []) {
      const list = grouped.get(row.booking_id) ?? []
      list.push(row)
      grouped.set(row.booking_id, list)
    }
    return grouped
  } catch {
    console.error('[gnet-booking-info] push ledger read failed code=exception')
    return null
  }
}

// == Phase 99: the partner change summary =============================================================================

// Explicit columns: field names and flags only. The table holds no values, and nothing here reads raw_payload.
const PARTNER_EVENT_COLUMNS =
  'id, booking_id, kind, outcome, reason_code, fields, driver_notice, assignment_removed, price_check, ' +
  'pickup_moved_inside_hour, created_at, reviewed_at, driver_seen_at, driver_id, ' +
  'assignment:driver_assignments(status, released_at)'
// What can still put a mark on a booking: not reviewed, a partner cancel (kept for good, D-17), or a change the driver
// was told about and has not seen (D-13 outlives "Reviewed").
// Declared: it still loads unseen driver events of finished bookings (the mark is hidden); a status condition can narrow it.
const PARTNER_EVENT_FILTER =
  'reviewed_at.is.null,outcome.eq.cancelled,and(driver_notice.is.true,driver_seen_at.is.null)'

/** The partner events of many bookings in one query, grouped by booking. Null on any failure (logged by code only). */
async function readPartnerEvents(bookingIds: string[]): Promise<Map<string, PartnerEventRow[]> | null> {
  try {
    const supabase = createSupabaseServiceClient()
    const res = await supabase
      .from('gnet_partner_events')
      .select(PARTNER_EVENT_COLUMNS)
      .in('booking_id', bookingIds)
      .or(PARTNER_EVENT_FILTER)
      .order('created_at', { ascending: false })
    if (res.error) {
      console.error(`[gnet-booking-info] partner events read failed code=${errorCode(res.error)}`)
      return null
    }
    const grouped = new Map<string, PartnerEventRow[]>()
    for (const row of (res.data as unknown as Array<PartnerEventRow & { booking_id: string }> | null) ?? []) {
      const list = grouped.get(row.booking_id) ?? []
      list.push(row)
      grouped.set(row.booking_id, list)
    }
    return grouped
  } catch {
    console.error('[gnet-booking-info] partner events read failed code=exception')
    return null
  }
}

/**
 * The partner change summary of one booking, fresh from the database (the answer of "Reviewed"). Null on any read
 * failure or when the booking is not a GNet booking: a summary is display data and never breaks an answer.
 */
export async function loadPartnerChangeSummary(bookingId: string): Promise<GnetPartnerChangeSummary | null> {
  const failed = (code: string): null => {
    console.error(`[gnet-booking-info] partner summary read failed booking=${bookingId} code=${code}`)
    return null
  }
  try {
    const supabase = createSupabaseServiceClient()
    const [events, gnet, booking] = await Promise.all([
      readPartnerEvents([bookingId]),
      supabase
        .from('gnet_bookings')
        .select('reference_amount_eur, reference_calc_state')
        .eq('booking_id', bookingId)
        .maybeSingle(),
      supabase.from('bookings').select('status, driver_id').eq('id', bookingId).maybeSingle(),
    ])
    // A failed events read has logged its own code already.
    if (events === null || gnet.error || booking.error || !gnet.data || !booking.data) {
      return failed(errorCode(gnet.error ?? booking.error))
    }
    const reference = gnet.data as unknown as {
      reference_amount_eur: number | string | null
      reference_calc_state: string | null
    }
    const trip = booking.data as unknown as { status: string | null; driver_id: string | null }
    return summarizePartnerChanges(events.get(bookingId) ?? [], {
      referenceAmountEur: reference.reference_amount_eur,
      referenceState: reference.reference_calc_state,
      bookingStatus: trip.status,
      bookingDriverId: trip.driver_id,
    })
  } catch {
    return failed('exception')
  }
}
