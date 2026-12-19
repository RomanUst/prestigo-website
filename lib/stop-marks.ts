import type { createSupabaseServiceClient } from '@/lib/supabase'
import type { DriverTripRecord } from '@/lib/driver-trip-step'

/**
 * Driver stop marks (Phase 98, D-15, D-16, D-26, STAT-06): the "I am at the stop" and "I left the stop"
 * taps. Server-only. The one writer is the SECURITY DEFINER RPC public.driver_mark_stop (migration 115):
 * it stamps the time with now() under the booking lock, so this module never accepts or sends a time.
 *
 * Privacy: a position is location data. It is passed to the RPC and nowhere else: it is never returned,
 * never put in an answer body and never written to a log line. The answers carry times and booleans only.
 */

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>

export type StopEvent = 'arrive' | 'leave'

export interface StopGeo {
  lat: number
  lng: number
  accuracy: number
}

export interface StopMarkBody {
  ok: true
  stop: number
  arrivedAt: string | null
  leftAt: string | null
  arrivalPosition: boolean
  leavePosition: boolean
  replay?: true
}

export type StopMarkResult =
  | { httpStatus: 200; body: StopMarkBody }
  | { httpStatus: 409; body: { error: 'not_on_board' | 'not_arrived' | 'unknown_stop' } }
  | { httpStatus: 400; body: { error: 'invalid_token' | 'Invalid payload' } }
  | { httpStatus: 500; body: { error: 'update_failed' } }

export interface DriverStopMarkView {
  position: number
  arrivedAt: string
  leftAt: string | null
  hasArrivalPosition: boolean
  hasLeavePosition: boolean
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

/**
 * D-16: the position never decides whether a mark is saved. Anything that is not
 * {lat -90..90, lng -180..180, accuracy 0..100000} made of finite numbers becomes null, and the
 * mark is still sent without a position.
 */
export function parseStopGeo(raw: unknown): StopGeo | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const { lat, lng, accuracy } = raw as Record<string, unknown>
  if (!isFiniteNumber(lat) || !isFiniteNumber(lng) || !isFiniteNumber(accuracy)) return null
  if (lat < -90 || lat > 90) return null
  if (lng < -180 || lng > 180) return null
  if (accuracy < 0 || accuracy > 100000) return null
  return { lat, lng, accuracy }
}

interface RpcMarkAnswer {
  status?: string
  reason?: string | null
  stop?: number
  arrived_at?: string | null
  left_at?: string | null
  arrived_has_position?: boolean
  left_has_position?: boolean
}

export async function markStop(input: {
  supabase: ServiceClient
  trip: DriverTripRecord
  stop: number
  event: StopEvent
  geo: StopGeo | null
}): Promise<StopMarkResult> {
  const { supabase, trip, stop, event, geo } = input

  const { data, error } = await supabase.rpc('driver_mark_stop', {
    p_assignment_id: trip.assignmentId,
    p_stop: stop,
    p_event: event,
    p_lat: geo ? geo.lat : null,
    p_lng: geo ? geo.lng : null,
    p_accuracy: geo ? geo.accuracy : null,
  })

  if (error || !data || typeof data !== 'object') {
    // Only the database error code is logged: nothing about the request body.
    console.error('[stop-marks] driver_mark_stop failed', error?.code ?? 'no_answer')
    return { httpStatus: 500, body: { error: 'update_failed' } }
  }

  const answer = data as RpcMarkAnswer

  if (answer.status === 'saved' || answer.status === 'replay') {
    const body: StopMarkBody = {
      ok: true,
      stop: typeof answer.stop === 'number' ? answer.stop : stop,
      arrivedAt: answer.arrived_at ?? null,
      leftAt: answer.left_at ?? null,
      arrivalPosition: answer.arrived_has_position === true,
      leavePosition: answer.left_has_position === true,
    }
    if (answer.status === 'replay') body.replay = true
    return { httpStatus: 200, body }
  }

  if (answer.status === 'refused') {
    switch (answer.reason) {
      case 'not_on_board':
      case 'not_arrived':
      case 'unknown_stop':
        return { httpStatus: 409, body: { error: answer.reason } }
      case 'not_driver':
        return { httpStatus: 400, body: { error: 'invalid_token' } }
      case 'bad_event':
        return { httpStatus: 400, body: { error: 'Invalid payload' } }
    }
  }

  console.error('[stop-marks] driver_mark_stop unexpected answer', String(answer.status))
  return { httpStatus: 500, body: { error: 'update_failed' } }
}

/**
 * The driver sheet's read: times and has-position booleans only, never a coordinate. An empty list on
 * any error (the sheet then shows the buttons as not yet tapped; the server still enforces the order).
 */
export async function loadStopMarksForDriver(
  supabase: ServiceClient,
  bookingId: string,
): Promise<DriverStopMarkView[]> {
  const { data, error } = await supabase
    .from('booking_stop_marks')
    .select('stop_position, arrived_at, left_at, arrived_lat, left_lat')
    .eq('booking_id', bookingId)
    .order('stop_position', { ascending: true })

  if (error || !data) return []

  return (data as unknown as Array<{
    stop_position: number
    arrived_at: string
    left_at: string | null
    arrived_lat: number | null
    left_lat: number | null
  }>).map((row) => ({
    position: row.stop_position,
    arrivedAt: row.arrived_at,
    leftAt: row.left_at,
    hasArrivalPosition: row.arrived_lat !== null && row.arrived_lat !== undefined,
    hasLeavePosition: row.left_lat !== null && row.left_lat !== undefined,
  }))
}
