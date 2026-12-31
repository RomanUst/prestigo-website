// Phase 106 (PUSH-04, PUSH-05; D-14): the driver has seen an alert, so the office need not be warned.
//
// The driver id comes from a session, never from a request. The first mark stays. Nothing here throws, and a log line
// holds a code only.

import type { ServiceClient } from './store'
import { MAX_LOADED_AGE_MS } from '@/shared/driver-api'

async function mark(work: PromiseLike<{ error: unknown }>): Promise<boolean> {
  try {
    const { error } = await work
    if (!error) return true
    console.error(`[driver-alerts] seen failed code=${String((error as { code?: unknown }).code ?? 'unknown')}`)
  } catch {
    console.error('[driver-alerts] seen failed code=exception')
  }
  return false
}

/** The driver tapped this alert. An alert of another driver is left alone. */
export function markAlertOpened(supabase: ServiceClient, driverId: string, alertId: string): Promise<boolean> {
  return mark(
    supabase
      .from('driver_alerts')
      .update({ seen_at: new Date().toISOString(), seen_via: 'opened' })
      .eq('id', alertId)
      .eq('driver_id', driverId)
      .is('seen_at', null),
  )
}

/**
 * These offers or trips were on the driver's screen with data read at `loadedAtMs`. An alert made after that moment is
 * about something the screen did not show yet, so it stays unseen.
 */
export async function markTripsSeen(
  supabase: ServiceClient,
  driverId: string,
  assignmentIds: string[],
  loadedAtMs: number,
): Promise<boolean> {
  if (assignmentIds.length === 0) return true
  return mark(
    supabase
      .from('driver_alerts')
      .update({ seen_at: new Date().toISOString(), seen_via: 'seen' })
      .eq('driver_id', driverId)
      .in('assignment_id', assignmentIds)
      .lte('created_at', new Date(loadedAtMs).toISOString())
      .is('seen_at', null),
  )
}

/** The age the app reports, kept between nothing and a day: a phone can not mark the future or break the date. */
export function loadedAt(nowMs: number, ageMs: number): number {
  return nowMs - Math.min(Math.max(Math.round(ageMs), 0), MAX_LOADED_AGE_MS)
}
