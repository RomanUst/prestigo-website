// Phase 99, plan 99-16 (CR-01): the partner notices that were never sent.
//
// A partner request can commit while its answer is lost. GNet then repeats it and is told nothing changed, so the first
// request's notices would never go out. The route calls this on those answers: every event of the booking without
// notified_at is rebuilt from the stored rows and handed to the same notice functions as a first answer, which keeps the
// masking, the driver's field list and the dedupe keys identical.
//
// Server-only. Runs only inside after() and never throws. An event that cannot be rebuilt from complete reads stays
// unsent for the next repeat. Events older than 1 hour are never sent late, and there is no sweep. Logs carry ids and
// codes only, never partner or database text.

import { createSupabaseServiceClient } from '@/lib/supabase'
import { notifyPartnerCancel } from '@/lib/gnet-partner-notify'
import { PARTNER_REFUSAL_REASONS, type PartnerCancelOutcome, type PartnerRefusalReason } from '@/lib/gnet-partner-change'

export const CATCHUP_WINDOW_MS = 60 * 60 * 1000
export const CATCHUP_LIMIT = 5

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>

/** A gnet_partner_events row (migration 116): names and flags, never values. */
export interface PartnerEventRow {
  id: string
  kind: string
  outcome: string
  reason_code: string | null
  fields: string[] | null
  driver_notice: boolean
  assignment_id: string | null
  driver_id: string | null
  assignment_removed: boolean
  price_check: boolean
  pickup_moved_inside_hour: boolean
  previous_status: string | null
  created_at: string
}

export interface PartnerBookingRow {
  booking_reference: string
  status: string
  pickup_date: string | null
  pickup_time: string | null
}

const EVENT_COLUMNS =
  'id, kind, outcome, reason_code, fields, driver_notice, assignment_id, driver_id, assignment_removed, price_check, ' +
  'pickup_moved_inside_hour, previous_status, created_at'

const isReason = (v: string | null): v is PartnerRefusalReason =>
  (PARTNER_REFUSAL_REASONS as ReadonlyArray<unknown>).includes(v)

/** The answer gnet_apply_cancel gave for this event, or null when the rows do not say enough. */
export function rebuildCancelOutcome(
  event: PartnerEventRow,
  booking: PartnerBookingRow,
  assignmentStatus: string | null,
): PartnerCancelOutcome | null {
  if (!event.previous_status) return null
  const trip = {
    reference: booking.booking_reference,
    eventId: event.id,
    pickupDate: booking.pickup_date ?? '',
    pickupTime: booking.pickup_time ?? '',
  }
  if (event.outcome === 'refused') {
    if (!isReason(event.reason_code)) return null
    return { status: 'refused', reason: event.reason_code, bookingStatus: event.previous_status, ...trip }
  }
  if (event.outcome !== 'cancelled') return null
  const assignment =
    event.assignment_id && assignmentStatus
      ? { assignmentId: event.assignment_id, driverId: event.driver_id, assignmentStatus }
      : null
  return { status: 'cancelled', previousStatus: event.previous_status, assignment, ...trip }
}

const logFailure = (what: string, ids: string, code: string | undefined) =>
  console.error(`[gnet-partner-notice-catchup] ${what} failed ${ids} code=${code ?? 'unknown'}`)

/** The status of the event's assignment as it is now; null without one. Undefined when it cannot be read. */
async function readAssignmentStatus(
  supabase: ServiceClient,
  bookingId: string,
  assignmentId: string | null,
): Promise<string | null | undefined> {
  if (!assignmentId) return null
  const { data, error } = await supabase.from('driver_assignments').select('status').eq('id', assignmentId).maybeSingle()
  if (error) {
    logFailure('assignment read', `booking=${bookingId}`, error.code)
    return undefined
  }
  return (data as { status?: string } | null)?.status ?? null
}

async function sendEvent(
  supabase: ServiceClient,
  bookingId: string,
  event: PartnerEventRow,
  booking: PartnerBookingRow,
): Promise<void> {
  if (event.kind !== 'cancel') return
  const status = await readAssignmentStatus(supabase, bookingId, event.assignment_id)
  if (status === undefined) return
  const outcome = rebuildCancelOutcome(event, booking, status)
  if (!outcome) return logFailure('rebuild', `booking=${bookingId} event=${event.id}`, 'incomplete_row')
  await notifyPartnerCancel({ bookingId, outcome })
}

/** Sends the notices of the booking's recent events that have no notified_at, oldest first. */
export async function notifyPendingPartnerEvents(bookingId: string): Promise<void> {
  const id = `booking=${bookingId}`
  try {
    const supabase = createSupabaseServiceClient()
    const { data: events, error: eventsError } = await supabase
      .from('gnet_partner_events')
      .select(EVENT_COLUMNS)
      .eq('booking_id', bookingId)
      .is('notified_at', null)
      .gte('created_at', new Date(Date.now() - CATCHUP_WINDOW_MS).toISOString())
      .order('created_at', { ascending: true })
      .limit(CATCHUP_LIMIT)
    if (eventsError) return logFailure('events read', id, eventsError.code)
    const pending = (events ?? []) as unknown as PartnerEventRow[]
    if (pending.length === 0) return

    const { data: booking, error: bookingError } = await supabase
      .from('bookings')
      .select('booking_reference, status, pickup_date, pickup_time')
      .eq('id', bookingId)
      .maybeSingle()
    if (bookingError) return logFailure('booking read', id, bookingError.code)
    if (!booking) return

    // One after another: the driver hears the events in the order they happened.
    for (const event of pending) {
      try {
        await sendEvent(supabase, bookingId, event, booking as PartnerBookingRow)
      } catch {
        logFailure('event', `${id} event=${event.id}`, 'thrown')
      }
    }
  } catch {
    logFailure('catch-up', id, 'thrown')
  }
}
