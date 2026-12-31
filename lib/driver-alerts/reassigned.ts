// Phase 106 (owner's decision of 2026-12-31): the office gave an accepted trip to another driver. The driver who had
// accepted it is told on the phone and by email, or he may still come to the pickup.
//
// Made for after(): it reads what is true once the assign request is done, never throws and changes no answer.

import { createSupabaseServiceClient } from '@/lib/supabase'
import { notifyReleasedDrivers } from '@/lib/fleet-release-notify'
import { pickTripAssignment } from '@/lib/fleet'
import { pickupInstantMs } from '@/lib/prague-date'
import { OLD_TRIP_MS } from './events'

interface AssignmentRow {
  id: string
  driver_id: string
  status: string
  released_at: string | null
  created_at: string
}

/**
 * `previousDriverId` is bookings.driver_id as it was before the new assignment; empty for a trip that was assigned
 * before it was confirmed. Nothing is sent when he had not accepted, or when the trip is his after all: the same driver
 * was assigned again, or the write to the booking failed.
 */
export async function notifyPreviousDriver(input: {
  bookingId: string
  newAssignmentId: string
  previousDriverId: string | null
}): Promise<void> {
  const { bookingId, newAssignmentId, previousDriverId } = input
  try {
    const supabase = createSupabaseServiceClient()
    const [booking, assignments] = await Promise.all([
      supabase
        .from('bookings')
        .select('id, status, driver_id, booking_reference, pickup_date, pickup_time, pickup_utc')
        .eq('id', bookingId)
        .maybeSingle(),
      supabase
        .from('driver_assignments')
        .select('id, booking_id, driver_id, status, released_at, created_at')
        .eq('booking_id', bookingId),
    ])
    if (booking.error || assignments.error) throw new Error('read failed')
    if (!booking.data) return
    const row = booking.data
    const rows = (assignments.data ?? []) as AssignmentRow[]

    // Only what was there before this assignment: a later one has its own call.
    const added = rows.find((a) => a.id === newAssignmentId)
    if (!added) return
    const before = rows.filter((a) => a.id !== added.id && Date.parse(a.created_at) <= Date.parse(added.created_at))
    const previous = pickTripAssignment(before, previousDriverId)
    if (!previous || previous.status !== 'accepted') return
    if (pickTripAssignment(rows, row.driver_id)?.driver_id === previous.driver_id) return

    const pickupMs = pickupInstantMs(row)
    if (pickupMs !== null && Date.now() - pickupMs > OLD_TRIP_MS) return

    await notifyReleasedDrivers(
      [
        {
          bookingId,
          reference: String(row.booking_reference ?? ''),
          assignmentId: previous.id,
          driverId: previous.driver_id,
          previousStatus: String(row.status ?? ''),
          pickupDate: String(row.pickup_date ?? ''),
          pickupTime: String(row.pickup_time ?? '').slice(0, 5),
        },
      ],
      null,
      { reason: 'reassigned', writeAudit: false },
    )
  } catch {
    console.error(`[driver-alerts] previous driver notice failed booking=${bookingId}`)
  }
}
