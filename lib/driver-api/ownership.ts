// Phase 104 plan 104-06 (API-03): what the signed-in driver may read and act on.
//
// The driver id always comes from the session, never from the request. Read only.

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

/** Placeholder, the behaviour follows. */
export async function findOwnedAssignment(
  _supabase: ServiceClient,
  _driverId: string,
  _assignmentId: string,
): Promise<OwnedLookup> {
  return { kind: 'none' }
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
