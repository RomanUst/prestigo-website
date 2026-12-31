// Phase 105 plan 105-13 (APP-11): a driver asks to have his account deleted.
//
// The request is one row of the outbox, which holds ids only. The dispatcher mails the office (driver-deletion-alert.ts)
// and the drivers list of the admin shows the same row as a mark. The account itself is not touched: the office decides.

import {
  dispatchAfterResponse,
  driverDeletionKey,
  enqueueOutboxEventOutcome,
  DRIVER_DELETION_EVENT,
} from '@/lib/outbox'

// Minimal structural type of the service client: the tests pass an in-memory stand-in.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ServiceClient = { from: (table: string) => any }

/** A request older than this no longer swallows a new one: the office hears of it again. */
export const DELETION_REPEAT_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Hands the driver's request to the office, once. A repeat within 30 days answers the time of the first request and
 * sends nothing. Two taps at the same moment meet at the key, which is the same for the whole day. null when it could
 * not be stored: the driver must not be told that the office has it.
 */
export async function requestDriverDeletion(
  supabase: ServiceClient,
  driverId: string,
  nowMs: number,
): Promise<{ requestedAt: string } | null> {
  const { data, error } = await supabase
    .from('integration_outbox')
    .select('created_at')
    .eq('event_type', DRIVER_DELETION_EVENT)
    .eq('aggregate_id', driverId)
    .gte('created_at', new Date(nowMs - DELETION_REPEAT_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) return null
  const open = data as { created_at: string } | null
  if (open) return { requestedAt: new Date(open.created_at).toISOString() }

  const key = driverDeletionKey(driverId, nowMs)
  const outcome = await enqueueOutboxEventOutcome({
    eventType: DRIVER_DELETION_EVENT,
    aggregateType: 'driver',
    aggregateId: driverId,
    idempotencyKey: key,
  })
  if (outcome === 'error') return null
  if (outcome === 'inserted') dispatchAfterResponse(key)
  return { requestedAt: new Date(nowMs).toISOString() }
}

/** Driver id -> time of the newest request, for the mark in the admin. null when the requests could not be read. */
export async function loadDriverDeletionRequests(supabase: ServiceClient): Promise<Map<string, string> | null> {
  try {
    const { data, error } = await supabase
      .from('integration_outbox')
      .select('aggregate_id, created_at')
      .eq('event_type', DRIVER_DELETION_EVENT)
      .order('created_at', { ascending: true })
    if (error || !Array.isArray(data)) return null
    // Oldest first, so the newest one of a driver stays.
    return new Map((data as Array<{ aggregate_id: string; created_at: string }>).map((r) => [r.aggregate_id, r.created_at]))
  } catch {
    return null
  }
}
