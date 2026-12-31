// Phase 98, plan 98-06 (D-05, 96 D-06): after a confirmed vehicle switch-off, tell every driver who lost a trip and write
// the audit rows. Phase 99 (D-09) uses the same notice when a partner changes the vehicle class; that release is already
// in the history. Runs inside after(), never throws and never changes the answer of the caller. It answers whether the
// e-mails went through, which the partner notices record on their event (CR-01). Date and time only in the messages: no vehicle, no route, no passenger data. Nothing here touches the GNet push engine: the step back to
// "confirmed" sends nothing to GNet (D-05). Logs carry ids only.

import { createSupabaseServiceClient } from '@/lib/supabase'
import { sendDriverPush } from '@/lib/driver-cabinet/push'
import { logEmail } from '@/lib/email-log'
import { sendPartnerNoticeEmail } from '@/lib/partner-notice-email'
import { sendDriverTripRemovedEmail } from '@/lib/email'
import { alertKey } from '@/lib/driver-alerts/store'
import { mayNotifyDriver } from '@/lib/gnet-test-flag-read'

/** One trip released by fleet_deactivate_vehicle (migration 113), camelCase. */
export interface ReleasedTrip {
  bookingId: string
  reference: string
  assignmentId: string
  driverId: string | null
  previousStatus: string
  pickupDate: string
  pickupTime: string
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** Maps the `released` array of the RPC answer; a row without a booking id or an assignment id is dropped. */
export function parseReleasedTrips(raw: unknown): ReleasedTrip[] {
  if (!Array.isArray(raw)) return []
  const out: ReleasedTrip[] = []
  for (const r of raw as Array<Record<string, unknown>>) {
    const bookingId = str(r?.booking_id)
    const assignmentId = str(r?.assignment_id)
    if (!bookingId || !assignmentId) continue
    out.push({
      bookingId,
      reference: str(r.booking_reference),
      assignmentId,
      driverId: str(r.driver_id) || null,
      previousStatus: str(r.previous_status),
      pickupDate: str(r.pickup_date),
      pickupTime: str(r.pickup_time),
    })
  }
  return out
}

const AUDIT_NEW_VALUE = 'Driver and vehicle removed: vehicle switched off'

/** Why the trip was taken off the driver's list. */
export type ReleaseReason = 'vehicle_off' | 'partner_class_change' | 'reassigned'

/** Fixed words only: the push carries our reference and nothing else. */
const PUSH_BODY: Record<ReleaseReason, (reference: string) => string> = {
  vehicle_off: (reference) => `${reference} was taken off your list by the office.`,
  partner_class_change: (reference) => `${reference} was taken off your list: the partner changed the vehicle class.`,
  reassigned: (reference) => `${reference} was given to another driver by the office. You do not need to go.`,
}

/** One step. False when it threw or a sender answered false. */
async function attempt(label: string, id: string, run: () => Promise<unknown>): Promise<boolean> {
  try {
    return (await run()) !== false
  } catch {
    console.error(`[fleet-release] ${label} failed ${id}`)
    return false
  }
}

export async function notifyReleasedDrivers(
  released: ReleasedTrip[],
  operatorId?: string | null,
  options: { reason?: ReleaseReason; writeAudit?: boolean } = {},
): Promise<{ complete: boolean }> {
  const { reason = 'vehicle_off', writeAudit = true } = options
  // False once a driver who should have had the e-mail may not have it. No address and a suppressed duplicate are fine.
  let complete = true
  try {
    if (!Array.isArray(released) || released.length === 0) return { complete }
    const supabase = createSupabaseServiceClient()

    // Audit: one row per released booking. A partner class change wrote its row inside gnet_apply_update.
    if (writeAudit) {
      await attempt('audit', `trips=${released.length}`, async () => {
        const { error } = await supabase.from('booking_edit_audit_log').insert(
          released.map((r) => ({
            booking_id: r.bookingId,
            field: 'fleet_release',
            old_value: r.previousStatus || null,
            new_value: AUDIT_NEW_VALUE,
            operator_id: operatorId ?? null,
          })),
        )
        if (error) console.error('[fleet-release] audit insert failed')
      })
    }

    // Drivers: id -> email (a name is read with it but never logged).
    const driverIds = [...new Set(released.map((r) => r.driverId).filter((d): d is string => Boolean(d)))]
    const emails = new Map<string, string>()
    if (driverIds.length > 0) {
      try {
        const { data, error } = await supabase.from('drivers').select('id, email, name').in('id', driverIds)
        if (error) {
          console.error('[fleet-release] drivers read failed')
          complete = false
        }
        for (const d of (data ?? []) as Array<{ id: string; email: string | null }>) {
          if (d.email) emails.set(d.id, d.email)
        }
      } catch {
        console.error('[fleet-release] drivers read failed')
        complete = false
      }
    }

    for (const r of released) {
      if (!r.driverId) continue
      const driverId = r.driverId

      // Phase 100 (D-09): a real driver on a booking that became test hears nothing about it. The trip stays released,
      // and a notice that is not owed leaves the answer complete, so no caller repeats it.
      if (!(await mayNotifyDriver(supabase, { bookingId: r.bookingId, driverId }))) {
        console.log(`[fleet-release] notice skipped booking=${r.bookingId} code=test_booking_real_driver`)
        continue
      }

      await attempt('push', `booking=${r.bookingId}`, () =>
        sendDriverPush(supabase, driverId, {
          title: 'Trip removed',
          body: PUSH_BODY[reason](r.reference),
          url: '/driver/rides',
          tag: `trip-removed-${r.bookingId}`,
          alert: {
            kind: 'trip_removed',
            bookingId: r.bookingId,
            assignmentId: r.assignmentId || null,
            eventKey: alertKey.removed(r.assignmentId),
          },
        }),
      )

      const email = emails.get(driverId)
      if (!email) continue
      const mailed = await attempt('email', `booking=${r.bookingId}`, async () => {
        const key = { bookingId: r.bookingId, emailType: `fleet_release:${r.assignmentId}`, recipient: email }
        const send = () =>
          sendDriverTripRemovedEmail({
            driverEmail: email,
            bookingReference: r.reference,
            pickupDate: r.pickupDate,
            pickupTime: r.pickupTime,
            reason,
          })
        // A partner notice may be repeated by GNet, so a failed send must not block its retry (CR-01).
        if (reason === 'partner_class_change') return sendPartnerNoticeEmail(key, send)
        if (!(await logEmail(key))) return
        return send()
      })
      if (!mailed) complete = false
    }
  } catch {
    console.error('[fleet-release] notify failed')
    complete = false
  }
  return { complete }
}
