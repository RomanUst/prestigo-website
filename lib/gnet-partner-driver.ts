// Phase 99, plan 99-08 (D-12, D-13): what the assigned driver is told after a partner (GNet) changed his trip.
//
// Server-only, no auth of its own: the caller passes an assignment it has already resolved from the trip token. Every
// query goes to gnet_partner_events and never to bookings. The driver gets fixed labels only, never a value: the table
// holds field names and flags, and only driver-visible names turn into words (driverFieldLabels).

import type { createSupabaseServiceClient } from '@/lib/supabase'
import { driverFieldLabels } from '@/lib/gnet-partner-change'
import { TERMINAL_BOOKING_STATUSES } from '@/lib/booking-status'
import type { DriverTripRecord } from '@/lib/driver-trip-step'

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>

export interface UnseenPartnerChange {
  /** Driver words for what changed, each once. */
  labels: string[]
  /** created_at of the newest unseen event. */
  at: string
}

/** Only the database error code is logged: nothing about the trip or the database text. */
function logFailure(step: 'load' | 'ack', code: string | undefined): void {
  console.error(`[gnet-partner-driver] ${step} failed`, code ?? 'no_answer')
}

/**
 * The unseen applied partner updates of one assignment as one block: several updates before "Seen" add up. Null when
 * there is nothing the driver can see. A failed read is also null, so the trip sheet always renders.
 */
export async function loadUnseenPartnerChange(
  supabase: ServiceClient,
  assignmentId: string,
): Promise<UnseenPartnerChange | null> {
  try {
    const { data, error } = await supabase
      .from('gnet_partner_events')
      .select('fields, created_at')
      .eq('assignment_id', assignmentId)
      .eq('kind', 'update')
      .eq('outcome', 'applied')
      .eq('driver_notice', true)
      .is('driver_seen_at', null)

    if (error || !data) {
      logFailure('load', error?.code)
      return null
    }

    const rows = data as Array<{ fields: string[] | null; created_at: string }>
    const labels = driverFieldLabels(rows.flatMap((row) => row.fields ?? []))
    if (labels.length === 0) return null
    const at = rows.map((row) => row.created_at).reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a))
    return { labels, at }
  } catch {
    logFailure('load', 'exception')
    return null
  }
}

export type AckPartnerChangeResult =
  | { httpStatus: 200; body: { ok: true; seen: number } }
  | { httpStatus: 400; body: { error: 'invalid_token' } }
  | { httpStatus: 500; body: { error: 'update_failed' } }

/**
 * "Seen" (D-13): one press confirms the unseen applied updates of the trip's assignment up to the block on screen.
 * `at` is the time of that block (the newest event in it): a change created later was never shown and stays unseen.
 * The assignment id comes only from the record the route resolved live from the token (T-99-26); the caller has
 * already checked hasTripIdentity. A closed trip takes no writes from its link, as with the driver note.
 */
export async function ackPartnerChange(input: {
  supabase: ServiceClient
  trip: DriverTripRecord
  /** Validated ISO instant from the request. Only an upper bound on created_at. */
  at: string
}): Promise<AckPartnerChangeResult> {
  const { supabase, trip, at } = input

  if ((TERMINAL_BOOKING_STATUSES as ReadonlySet<string>).has(trip.booking.status)) {
    return { httpStatus: 400, body: { error: 'invalid_token' } }
  }

  const { data, error } = await supabase
    .from('gnet_partner_events')
    .update({ driver_seen_at: new Date().toISOString() })
    .eq('assignment_id', trip.assignmentId)
    .eq('kind', 'update')
    .eq('outcome', 'applied')
    .eq('driver_notice', true)
    .is('driver_seen_at', null)
    .lte('created_at', at)
    .select('id')

  if (error || !data) {
    logFailure('ack', error?.code)
    return { httpStatus: 500, body: { error: 'update_failed' } }
  }

  return { httpStatus: 200, body: { ok: true, seen: data.length } }
}
