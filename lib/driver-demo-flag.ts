/**
 * Phase 104 plan 104-08 (API-08, O-2, O-4): the tolerant readers of the two demo marks and the sentence of the rule.
 *
 * The demo driver and the three demo rides are what a store reviewer signs in to. They are real rows of the live
 * database, so a reviewer's tap must not wake anybody in the office, and the office must not mix them with other test
 * trips. A demo row is always a test row, but not the other way round: a GNet certification trip is a test trip the
 * office does want to hear about.
 *
 * drivers.is_demo and bookings.is_demo exist only after migration 126. A select that names a column the database does
 * not have fails as a whole, so each mark is read by its own one-column select and never rides in a select that
 * something else depends on (the same rule as lib/gnet-test-flag-read.ts).
 *
 * A failed read means "not demo": a needless notice to the office is better than a missed one about a real passenger.
 *
 * Nothing here throws. A log line holds the tag, the row id and an error code, never a database message.
 */

// Minimal structural type of the service client, like lib/gnet-test-flag-read.ts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ServiceClient = { from: (table: string) => any }

/** What the office reads when the assign rule refuses a driver (O-2). */
export const DEMO_DRIVER_RULE_MESSAGE =
  'The demo driver takes only the three demo rides for store review, and no other driver takes them. Choose another driver.'

async function loadIsDemo(
  supabase: ServiceClient,
  table: 'drivers' | 'bookings',
  label: 'driver' | 'booking',
  id: string,
): Promise<boolean> {
  let code: string
  try {
    const { data, error } = await supabase.from(table).select('is_demo').eq('id', id).maybeSingle()
    if (!error && data) return (data as { is_demo?: unknown }).is_demo === true
    code = error ? String((error as { code?: unknown }).code ?? 'unknown') : 'no_row'
  } catch {
    code = 'exception'
  }
  console.error(`[driver-demo-flag] ${label} flag read failed ${label}=${id} code=${code}`)
  return false
}

export function loadBookingIsDemo(supabase: ServiceClient, bookingId: string): Promise<boolean> {
  return loadIsDemo(supabase, 'bookings', 'booking', bookingId)
}

export function loadDriverIsDemo(supabase: ServiceClient, driverId: string): Promise<boolean> {
  return loadIsDemo(supabase, 'drivers', 'driver', driverId)
}
