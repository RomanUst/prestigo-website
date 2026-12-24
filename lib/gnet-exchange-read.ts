/**
 * Phase 100: the server half that reads the GNet exchange log and the evidence of a booking for the office (D-25).
 * The callers are the admin routes, after their guard. Everything is read with the service client; lib/gnet-exchange-log.ts
 * decides what a row means.
 *
 * Rules: a transaction id is partner text, so it only ever travels as the argument of eq() and never inside a filter
 * expression. Columns are named one by one, and a list never selects request_body or response_body. A log line carries a
 * tag, an id and a database code - never a database message, a body or a transaction id.
 */

import { createSupabaseServiceClient } from '@/lib/supabase'
import { getPragueTodayISO } from '@/lib/prague-date'
import {
  CANCEL_REFUSED_TEXT,
  PARTNER_REFUSAL_REASONS,
  UPDATE_REFUSED_TEXT,
  type PartnerEventRow,
  type PartnerRefusalReason,
} from '@/lib/gnet-partner-change'
import {
  bodyView,
  isErasedExchange,
  type BodyView,
  type ExchangeDirection,
  type ExchangeLogRow,
  type ExchangeRow,
} from '@/lib/gnet-exchange-log'
import { encodeCursor } from '@/lib/custom-tours/admin-store'

type Supabase = ReturnType<typeof createSupabaseServiceClient>

// == Exchange rows ====================================================================================================

const LIST_COLUMNS = 'id, booking_id, transaction_id, direction, kind, http_status, success, message, created_at'
/** Ids per request of the erased read: the ids travel in the address of the request. */
const ERASED_BATCH = 100

type StoredRow = {
  id: string
  booking_id: string | null
  transaction_id: string | null
  direction: ExchangeDirection
  kind: string
  http_status: number | null
  success: boolean | null
  message: string | null
  created_at: string
}

type Read<T> = { ok: true; data: T } | { ok: false; code: string }

function failed(error: { code?: string | null }): { ok: false; code: string } {
  return { ok: false, code: error.code || 'unknown' }
}

/** The ids whose request, answer and message are all empty (D-24), asked without reading a body. */
async function readErasedIds(supabase: Supabase, ids: string[]): Promise<Read<Set<string>>> {
  const erased = new Set<string>()
  for (let from = 0; from < ids.length; from += ERASED_BATCH) {
    const { data, error } = await supabase
      .from('gnet_exchange_log')
      .select('id')
      .in('id', ids.slice(from, from + ERASED_BATCH))
      .is('request_body', null)
      .is('response_body', null)
      .is('message', null)
    if (error) return failed(error)
    for (const row of (data ?? []) as Array<{ id: string }>) erased.add(row.id)
  }
  return { ok: true, data: erased }
}

function toExchangeRow(row: StoredRow, erased: Set<string>): ExchangeRow {
  return {
    id: row.id,
    at: row.created_at,
    direction: row.direction,
    kind: row.kind,
    transactionId: row.transaction_id,
    httpStatus: row.http_status,
    success: row.success,
    message: row.message,
    erased: erased.has(row.id),
  }
}

// == The evidence of one booking ======================================================================================

export type EvidencePartnerEvent = {
  id: string
  /** The same instant as `at` of the partner values the event wrote. */
  at: string
  kind: PartnerEventRow['kind']
  outcome: PartnerEventRow['outcome']
  reasonCode: string | null
  fields: string[]
  /** The fixed text the refusal answered with; null for anything that was not refused. */
  reasonText: string | null
}

export type EvidencePartnerValue = { at: string; field: string; oldValue: string | null; newValue: string | null }

/** null means "could not be read", which is not the same as empty. */
export type BookingEvidence = {
  logStartsOn: string | null
  exchanges: ExchangeRow[] | null
  partnerEvents: EvidencePartnerEvent[] | null
  partnerValues: EvidencePartnerValue[] | null
}

export type BookingEvidenceResult =
  | { status: 'ok'; evidence: BookingEvidence }
  | { status: 'not_found' }
  | { status: 'not_gnet' }
  | { status: 'failed' }

function logEvidenceFailure(part: string, bookingId: string, code: string): void {
  console.error(`[admin/gnet-evidence:${part}] read failed booking=${bookingId} code=${code}`)
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Oldest first, then id. The text comparison keeps the microseconds that Date drops. */
function byTimeThenId(a: StoredRow, b: StoredRow): number {
  return (
    Date.parse(a.created_at) - Date.parse(b.created_at) ||
    compareText(a.created_at, b.created_at) ||
    compareText(a.id, b.id)
  )
}

/**
 * D-22: rows of the booking, by its id and by its transaction id (a request refused before the booking existed carries
 * the latter only). One eq() read for each, merged by row id.
 */
async function readBookingExchanges(supabase: Supabase, bookingId: string): Promise<Read<ExchangeRow[]>> {
  const stored = await supabase.from('gnet_bookings').select('transaction_id').eq('booking_id', bookingId)
  if (stored.error) return failed(stored.error)
  const transactionIds = ((stored.data ?? []) as Array<{ transaction_id: string | null }>)
    .map((row) => row.transaction_id)
    .filter((value): value is string => Boolean(value))

  const reads = await Promise.all([
    supabase.from('gnet_exchange_log').select(LIST_COLUMNS).eq('booking_id', bookingId),
    ...transactionIds.map((value) =>
      supabase.from('gnet_exchange_log').select(LIST_COLUMNS).eq('transaction_id', value),
    ),
  ])

  const byId = new Map<string, StoredRow>()
  for (const read of reads) {
    if (read.error) return failed(read.error)
    for (const row of (read.data ?? []) as unknown as StoredRow[]) byId.set(row.id, row)
  }
  const rows = [...byId.values()].sort(byTimeThenId)

  const erased = await readErasedIds(supabase, rows.map((row) => row.id))
  if (!erased.ok) return erased
  return { ok: true, data: rows.map((row) => toExchangeRow(row, erased.data)) }
}

function refusalText(kind: PartnerEventRow['kind'], outcome: string, reasonCode: string | null): string | null {
  if (outcome !== 'refused' || !(PARTNER_REFUSAL_REASONS as ReadonlyArray<string>).includes(reasonCode ?? '')) return null
  const texts = kind === 'cancel' ? CANCEL_REFUSED_TEXT : UPDATE_REFUSED_TEXT
  return texts[reasonCode as PartnerRefusalReason]
}

/** A-07: every event, reviewed or not - the summary loaded with the booking holds the unreviewed ones only. */
async function readPartnerEvents(supabase: Supabase, bookingId: string): Promise<Read<EvidencePartnerEvent[]>> {
  const { data, error } = await supabase
    .from('gnet_partner_events')
    .select('id, kind, outcome, reason_code, fields, created_at')
    .eq('booking_id', bookingId)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
  if (error) return failed(error)
  type Stored = Pick<PartnerEventRow, 'id' | 'kind' | 'outcome' | 'reason_code' | 'fields' | 'created_at'>
  return {
    ok: true,
    data: ((data ?? []) as Stored[]).map((row) => ({
      id: row.id,
      at: row.created_at,
      kind: row.kind,
      outcome: row.outcome,
      reasonCode: row.reason_code,
      fields: row.fields ?? [],
      reasonText: refusalText(row.kind, row.outcome, row.reason_code),
    })),
  }
}

/** The old and new values the partner's requests wrote into the change history. */
async function readPartnerValues(supabase: Supabase, bookingId: string): Promise<Read<EvidencePartnerValue[]>> {
  const { data, error } = await supabase
    .from('booking_edit_audit_log')
    .select('field, old_value, new_value, changed_at')
    .eq('booking_id', bookingId)
    .eq('source', 'gnet_partner')
    .order('changed_at', { ascending: true })
  if (error) return failed(error)
  type Stored = { field: string; old_value: string | null; new_value: string | null; changed_at: string }
  return {
    ok: true,
    data: ((data ?? []) as Stored[]).map((row) => ({
      at: row.changed_at,
      field: row.field,
      oldValue: row.old_value,
      newValue: row.new_value,
    })),
  }
}

/** D-31: the Prague day of the oldest row of the whole log; null while the log is empty. */
async function readLogStart(supabase: Supabase): Promise<Read<string | null>> {
  const { data, error } = await supabase
    .from('gnet_exchange_log')
    .select('created_at')
    .order('created_at', { ascending: true })
    .limit(1)
  if (error) return failed(error)
  const oldest = ((data ?? []) as Array<{ created_at: string }>)[0]
  return { ok: true, data: oldest ? getPragueTodayISO(new Date(oldest.created_at)) : null }
}

/**
 * Everything GNet asks to see for one booking (D-27). Each part is read on its own: a failed one is null and logged, so
 * the others still show. Partner events and values need migration 116; before it they read as null.
 */
export async function loadBookingEvidence(bookingId: string): Promise<BookingEvidenceResult> {
  const supabase = createSupabaseServiceClient()

  const booking = await supabase.from('bookings').select('id, booking_source').eq('id', bookingId).maybeSingle()
  if (booking.error) {
    logEvidenceFailure('booking', bookingId, booking.error.code || 'unknown')
    return { status: 'failed' }
  }
  if (!booking.data) return { status: 'not_found' }
  if (booking.data.booking_source !== 'gnet') return { status: 'not_gnet' }

  const [exchanges, partnerEvents, partnerValues, logStartsOn] = await Promise.all([
    readBookingExchanges(supabase, bookingId),
    readPartnerEvents(supabase, bookingId),
    readPartnerValues(supabase, bookingId),
    readLogStart(supabase),
  ])

  const orNull = <T>(part: string, read: Read<T>): T | null => {
    if (read.ok) return read.data
    logEvidenceFailure(part, bookingId, read.code)
    return null
  }

  return {
    status: 'ok',
    evidence: {
      logStartsOn: orNull('log_start', logStartsOn),
      exchanges: orNull('exchanges', exchanges),
      partnerEvents: orNull('partner_events', partnerEvents),
      partnerValues: orNull('partner_values', partnerValues),
    },
  }
}

// == One exchange with its bodies =====================================================================================

export type ExchangeBodiesResult =
  | { status: 'ok'; request: BodyView; answer: BodyView }
  | { status: 'not_found' }
  | { status: 'failed' }

/**
 * The only read that returns a body, and it returns one row. The stored values were redacted (and, without a booking,
 * scrubbed) when they were written; they are passed on as data, untouched.
 */
export async function loadExchangeBodies(id: string): Promise<ExchangeBodiesResult> {
  const { data, error } = await createSupabaseServiceClient()
    .from('gnet_exchange_log')
    .select('request_body, response_body, message')
    .eq('id', id)
    .maybeSingle()
  if (error) {
    console.error(`[admin/gnet-exchange-log:one] read failed id=${id} code=${error.code || 'unknown'}`)
    return { status: 'failed' }
  }
  if (!data) return { status: 'not_found' }

  const erased = isErasedExchange(data)
  return { status: 'ok', request: bodyView(data.request_body, erased), answer: bodyView(data.response_body, erased) }
}

// == The paged log ====================================================================================================

export const EXCHANGE_PAGE_SIZE = 50

/** The decoded cursor: the time and id of the last row already shown, both checked against a pattern by the caller. */
export type ExchangeCursor = { createdAt: string; id: string }

export type ExchangePageResult =
  | { status: 'ok'; rows: ExchangeLogRow[]; nextCursor: string | null }
  | { status: 'failed' }

function pageFailed(part: 'page' | 'erased' | 'bookings', code: string): { status: 'failed' } {
  console.error(`[admin/gnet-exchange-log:${part}] read failed code=${code}`)
  return { status: 'failed' }
}

/** The booking reference of each listed booking, by booking id. */
async function readReferences(supabase: Supabase, bookingIds: string[]): Promise<Read<Map<string, string>>> {
  if (bookingIds.length === 0) return { ok: true, data: new Map() }
  const { data, error } = await supabase.from('bookings').select('id, booking_reference').in('id', bookingIds)
  if (error) return failed(error)
  const rows = (data ?? []) as Array<{ id: string; booking_reference: string }>
  return { ok: true, data: new Map(rows.map((row) => [row.id, row.booking_reference])) }
}

/**
 * D-30: 50 exchanges a page, newest first, by keyset on (created_at, id), with or without a booking. The search is an
 * exact match on purpose: a transaction id is partner text and only ever travels as the argument of eq(). The keyset
 * expression is the one filter string here; `cursor` must come from decodeCursor, which admits a timestamp and a uuid
 * and nothing else.
 */
export async function loadExchangePage({
  cursor,
  transactionId,
  unlinkedOnly,
}: {
  cursor: ExchangeCursor | null
  transactionId: string | null
  unlinkedOnly: boolean
}): Promise<ExchangePageResult> {
  const supabase = createSupabaseServiceClient()

  let query = supabase
    .from('gnet_exchange_log')
    .select(LIST_COLUMNS)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    // One more than a page: it only says that older rows exist.
    .limit(EXCHANGE_PAGE_SIZE + 1)
  if (transactionId) query = query.eq('transaction_id', transactionId)
  if (unlinkedOnly) query = query.is('booking_id', null)
  if (cursor) {
    const { createdAt, id } = cursor
    query = query.or(`created_at.lt."${createdAt}",and(created_at.eq."${createdAt}",id.lt."${id}")`)
  }

  const { data, error } = await query
  if (error) return pageFailed('page', error.code || 'unknown')
  const found = (data ?? []) as unknown as StoredRow[]
  const page = found.slice(0, EXCHANGE_PAGE_SIZE)

  const bookingIds = [...new Set(page.map((row) => row.booking_id).filter((id): id is string => Boolean(id)))]
  const [erased, references] = await Promise.all([
    readErasedIds(supabase, page.map((row) => row.id)),
    readReferences(supabase, bookingIds),
  ])
  if (!erased.ok) return pageFailed('erased', erased.code)
  if (!references.ok) return pageFailed('bookings', references.code)

  const last = page[page.length - 1]
  return {
    status: 'ok',
    rows: page.map((row) => ({
      ...toExchangeRow(row, erased.data),
      bookingReference: (row.booking_id && references.data.get(row.booking_id)) || null,
    })),
    nextCursor: found.length > EXCHANGE_PAGE_SIZE && last ? encodeCursor(last.created_at, last.id) : null,
  }
}
