/**
 * Phase 100 (D-09, second guard): the tolerant readers of the two test flags and the one question every driver sender
 * asks before it sends.
 *
 * drivers.is_test exists only after migration 118. A select that names a column the database does not have fails as a
 * whole, so each flag is read by its own one-column select and never rides in a select that something else depends on.
 * No route or loader adds drivers.is_test to its own driver select; it reads it through this file.
 *
 * A failed read allows the notice. The assignment gate and the database trigger of migration 118 are the primary
 * control: a notice about a test trip to a real driver is a nuisance, a real notice that is not sent is a missed trip.
 *
 * Nothing here throws. A log line holds the tag, the row id and an error code, never a database message.
 */
import { canNotifyDriver, isTestBooking } from '@/lib/gnet-test-flag'

// Minimal structural type of the service client, like lib/driver-cabinet/push.ts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ServiceClient = { from: (table: string) => any }

/** ok false: the flag could not be read, and isTest is then false. */
export type TestFlagRead = { isTest: boolean; ok: boolean }

async function loadIsTest(
  supabase: ServiceClient,
  table: 'drivers' | 'bookings',
  label: 'driver' | 'booking',
  id: string,
): Promise<TestFlagRead> {
  let code: string
  try {
    const { data, error } = await supabase.from(table).select('is_test').eq('id', id).maybeSingle()
    if (!error && data) return { isTest: isTestBooking(data as { is_test?: unknown }), ok: true }
    code = error ? String((error as { code?: unknown }).code ?? 'unknown') : 'no_row'
  } catch {
    code = 'exception'
  }
  console.error(`[gnet-test-flag] ${label} flag read failed ${label}=${id} code=${code}`)
  return { isTest: false, ok: false }
}

export function loadDriverIsTest(supabase: ServiceClient, driverId: string): Promise<TestFlagRead> {
  return loadIsTest(supabase, 'drivers', 'driver', driverId)
}

export function loadBookingIsTest(supabase: ServiceClient, bookingId: string): Promise<TestFlagRead> {
  return loadIsTest(supabase, 'bookings', 'booking', bookingId)
}

/**
 * D-09: may this driver hear about this booking? Pass bookingIsTest when the booking row is already in hand. False only
 * when both flags are known and the booking is test while the driver is not. The driver is read only for a test booking:
 * any driver may hear about a real one (D-08 keeps the test driver's notices on test trips as they are).
 */
export async function mayNotifyDriver(
  supabase: ServiceClient,
  input: { bookingId: string; driverId: string; bookingIsTest?: boolean },
): Promise<boolean> {
  let bookingIsTest = input.bookingIsTest
  if (bookingIsTest === undefined) {
    const booking = await loadBookingIsTest(supabase, input.bookingId)
    if (!booking.ok) return true
    bookingIsTest = booking.isTest
  }
  if (!bookingIsTest) return true

  const driver = await loadDriverIsTest(supabase, input.driverId)
  if (!driver.ok) return true
  return canNotifyDriver({ bookingIsTest, driverIsTest: driver.isTest })
}
