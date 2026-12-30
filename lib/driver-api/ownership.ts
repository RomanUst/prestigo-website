// Phase 104 plan 104-06 (API-03): what the signed-in driver may read and act on.
//
// The driver id always comes from the session, never from the request. Read only. The trip token it returns stays on the
// server: no answer of the API holds it.

import { newestAssignmentByBooking } from '@/lib/driver-cabinet/assignments'

// Minimal structural type of the service client: the tests pass an in-memory stand-in.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ServiceClient = { from: (table: string) => any }

export interface OwnedAssignment {
  assignmentId: string
  bookingId: string
  status: string
  tripToken: string
}

export type OwnedLookup = { kind: 'ok'; owned: OwnedAssignment } | { kind: 'none' } | { kind: 'error' }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface OwnedRow {
  id: string
  status: string
  booking_id: string
  trip_token: string | null
}

/**
 * This driver's assignment, when it is the newest one of its booking.
 *
 * 'none' is one answer for a malformed id (no query is made), an unknown one, another driver's and a superseded one.
 * 'error' means we could not check, also when the newest-assignment read does not know the booking just read.
 *
 * The status of the assignment and of the booking is not judged here: a completed trip must still accept a cash
 * confirmation and a repeated last step. Each caller judges the status itself.
 */
export async function findOwnedAssignment(
  supabase: ServiceClient,
  driverId: string,
  assignmentId: string,
): Promise<OwnedLookup> {
  if (!UUID_RE.test(assignmentId)) return { kind: 'none' }

  try {
    const { data, error } = await supabase
      .from('driver_assignments')
      .select('id, driver_id, status, booking_id, trip_token')
      .eq('id', assignmentId)
      .eq('driver_id', driverId)
      .maybeSingle()
    if (error) return { kind: 'error' }
    const row = data as OwnedRow | null
    if (!row) return { kind: 'none' }

    const newest = (await newestAssignmentByBooking(supabase, [row.booking_id])).get(row.booking_id)
    if (newest === undefined) return { kind: 'error' }
    if (newest !== row.id) return { kind: 'none' }

    return {
      kind: 'ok',
      owned: { assignmentId: row.id, bookingId: row.booking_id, status: row.status, tripToken: row.trip_token ?? '' },
    }
  } catch {
    return { kind: 'error' }
  }
}

/**
 * Whether this driver's assignments can be read at all. The cabinet's list loaders answer an empty list when the
 * database fails, which is fine for a page and dangerous for an app that keeps a copy: the routes ask this before they
 * send an empty result, and answer 503 on false.
 */
export async function canReadAssignments(supabase: ServiceClient, driverId: string): Promise<boolean> {
  try {
    const { error } = await supabase.from('driver_assignments').select('id').eq('driver_id', driverId).limit(1)
    return !error
  } catch {
    return false
  }
}
