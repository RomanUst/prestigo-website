// Phase 99, plans 99-05 (partner CANCEL) and 99-09 (partner UPDATE): the notices that follow a partner request.
//
// Server-only. Runs only inside after(), never throws and never changes the answer GNet got. A driver message carries
// the reference, the date and the time, and for a change the pickup, drop-off, stops and the names of what changed: no
// passenger name, phone, e-mail, note, vehicle class or amount (96 D-06, D-11). Logs carry ids and codes only, never
// partner or database text.
//
// Plan 99-16 (CR-01): when every step of a notice went through, its gnet_partner_events row is stamped notified_at. A
// step with nothing to do (no accepted driver, no address, no MANAGER_EMAIL, a duplicate of an e-mail that was accepted)
// went through; a step that threw, could not read what it needed, had its e-mail refused by the sender or was suppressed
// without an accepted e-mail on record did not (lib/partner-notice-email.ts). An unstamped event is sent again by
// lib/gnet-partner-notice-catchup.ts when GNet repeats the request.
//
// Phase 100 (D-09, send-time guard): a driver who is not a test driver gets neither push nor e-mail about a test
// reservation. A notice the rule blocks is not owed, so it went through: the event is stamped and nothing sends it later.
// The removed driver's notice has the same rule inside lib/fleet-release-notify.ts.

import { createSupabaseServiceClient } from '@/lib/supabase'
import { sendDriverPush } from '@/lib/driver-cabinet/push'
import { alertKey } from '@/lib/driver-alerts/store'
import { sendPartnerNoticeEmail } from '@/lib/partner-notice-email'
import {
  sendDriverCancelledEmail,
  sendDriverPartnerChangeEmail,
  sendGnetPartnerChangeAlert,
  type GnetPartnerChangeAlert,
} from '@/lib/email'
import { loadStopsByBookingIds } from '@/lib/booking-stops'
import { notifyReleasedDrivers } from '@/lib/fleet-release-notify'
import { loadBookingIsTest, mayNotifyDriver } from '@/lib/gnet-test-flag-read'
import {
  driverFieldLabels,
  officeFieldLabel,
  NOTE_FIELD_PREFIX,
  type PartnerCancelOutcome,
  type PartnerChange,
  type PartnerUpdateOutcome,
} from '@/lib/gnet-partner-change'

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>
type CancelledOutcome = Extract<PartnerCancelOutcome, { status: 'cancelled' }>
type UpdatedOutcome = Extract<PartnerUpdateOutcome, { status: 'updated' }>

interface DriverContact {
  email: string | null
  name: string | null
}

/**
 * One notice step. A failure is logged by label and id and never stops the other steps. False when the step threw or
 * answered false (an e-mail that is not on record as accepted).
 */
async function attempt(label: string, id: string, run: () => Promise<unknown>): Promise<boolean> {
  try {
    return (await run()) !== false
  } catch {
    console.error(`[gnet-partner-notify] ${label} failed ${id}`)
    return false
  }
}

/** A failed read throws: the step did not go through, which is not the same as a driver without an address. */

async function readDriver(supabase: ServiceClient, driverId: string): Promise<DriverContact | null> {
  const { data, error } = await supabase.from('drivers').select('email, name').eq('id', driverId).maybeSingle()
  if (error) {
    console.error(`[gnet-partner-notify] driver read failed code=${error.code ?? 'unknown'}`)
    throw new Error('driver read failed')
  }
  return (data as DriverContact | null) ?? null
}

/** The driver's permanent trip link, or null: the email is still sent, without the button. */
async function readTripUrl(supabase: ServiceClient, assignmentId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('driver_assignments')
    .select('trip_token')
    .eq('id', assignmentId)
    .maybeSingle()
  if (error) {
    console.error(`[gnet-partner-notify] trip link read failed code=${error.code ?? 'unknown'}`)
    return null
  }
  const token = (data as { trip_token?: string | null } | null)?.trip_token
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com').trim().replace(/\/+$/, '')
  return token ? `${siteUrl}/driver/trip/${token}` : null
}

/**
 * The office mail, at most once per 10 minutes per booking and email type. Without MANAGER_EMAIL there is nothing to
 * deduplicate and nobody to send to: the sender logs that the alert was not sent. False only when the mail was not
 * accepted, now or by the earlier call the email log remembers. A test reservation is marked for the subject (D-11).
 */
async function alertOffice(
  bookingId: string,
  emailType: string,
  data: GnetPartnerChangeAlert,
  isTest: boolean,
): Promise<boolean> {
  const alert: GnetPartnerChangeAlert = isTest ? { ...data, isTest } : data
  const manager = process.env.MANAGER_EMAIL
  if (!manager) {
    await sendGnetPartnerChangeAlert(alert)
    return true
  }
  return sendPartnerNoticeEmail({ bookingId, emailType, recipient: manager }, () => sendGnetPartnerChangeAlert(alert))
}

/** Every notice of the event went through: record it, so no repeat of the request sends it again. */
async function stampNotified(bookingId: string, eventId: string): Promise<void> {
  const failed = (code: string) =>
    console.error(`[gnet-partner-notify] notified stamp failed booking=${bookingId} code=${code}`)
  try {
    const { error } = await createSupabaseServiceClient()
      .from('gnet_partner_events')
      .update({ notified_at: new Date().toISOString() })
      .eq('id', eventId)
      .is('notified_at', null)
    if (error) failed(error.code ?? 'unknown')
  } catch {
    failed('thrown')
  }
}

/**
 * The driver of the current assignment, by name, for the office. Null only when the trip had no driver: a name that
 * cannot be read is said so, never reported as "no driver".
 */
async function driverNameForOffice(bookingId: string, driverId: string | null | undefined): Promise<string | null> {
  if (!driverId) return null
  let name: string | null | undefined
  await attempt('driver name', `booking=${bookingId}`, async () => {
    name = (await readDriver(createSupabaseServiceClient(), driverId))?.name
  })
  return name || 'name not available, open the booking'
}

/** bookings.is_test by its own tolerant read; false when it cannot be read (a failed read allows the notice). */
async function readBookingIsTest(bookingId: string): Promise<boolean> {
  return (await loadBookingIsTest(createSupabaseServiceClient(), bookingId)).isTest
}

/** The rule of every driver send of this file. False leaves one log line with the booking id and a code. */
async function driverMayHear(
  supabase: ServiceClient,
  input: { bookingId: string; driverId: string; bookingIsTest: boolean },
): Promise<boolean> {
  if (await mayNotifyDriver(supabase, input)) return true
  console.log(`[gnet-partner-notify] driver notice skipped booking=${input.bookingId} code=test_booking_real_driver`)
  return false
}

/**
 * D-11, D-14: the driver who accepted the trip is told at once, by push and by the existing "Trip cancelled" email. A
 * driver who was only offered the trip is not told: the offer page reads the live status.
 */
async function tellDriverOfCancel(
  bookingId: string,
  outcome: CancelledOutcome,
  bookingIsTest: boolean,
): Promise<boolean> {
  const assignment = outcome.assignment
  if (assignment?.assignmentStatus !== 'accepted' || !assignment.driverId) return true
  const driverId = assignment.driverId
  const supabase = createSupabaseServiceClient()
  const id = `booking=${bookingId}`
  if (!(await driverMayHear(supabase, { bookingId, driverId, bookingIsTest }))) return true

  const pushed = await attempt('driver push', id, () =>
    sendDriverPush(supabase, driverId, {
      title: 'Trip cancelled',
      body: `${outcome.reference} on ${outcome.pickupDate} at ${outcome.pickupTime} was cancelled by the partner. You do not need to go.`,
      url: '/driver/rides',
      tag: `partner-cancel-${bookingId}`,
      alert: {
        kind: 'trip_cancelled',
        bookingId,
        assignmentId: assignment.assignmentId,
        eventKey: alertKey.cancel(assignment.assignmentId),
      },
    }),
  )

  const mailed = await attempt('driver email', id, async () => {
    const email = (await readDriver(supabase, driverId))?.email
    if (!email) return
    const tripUrl = await readTripUrl(supabase, assignment.assignmentId)
    // The same key as the office cancel, so the driver never gets two cancel mails within 10 minutes.
    return sendPartnerNoticeEmail({ bookingId, emailType: 'driver_cancelled', recipient: email }, () =>
      sendDriverCancelledEmail({
        driverEmail: email,
        bookingReference: outcome.reference,
        pickupDate: outcome.pickupDate,
        pickupTime: outcome.pickupTime,
        tripUrl,
        cancelledBy: 'partner',
      }),
    )
  })
  return pushed && mailed
}

/**
 * The notices of one partner CANCEL: the accepted driver and the office (D-17), or, on a refused cancel, the office only
 * and urgently (D-05). A replay and the other outcomes tell nobody. Stamps the event when every step went through.
 */
export async function notifyPartnerCancel(input: {
  bookingId: string
  outcome: PartnerCancelOutcome
}): Promise<{ complete: boolean }> {
  const { bookingId, outcome } = input
  const id = `booking=${bookingId}`
  let complete = true
  try {
    const tellsSomeone = outcome.status === 'refused' || outcome.status === 'cancelled'
    const isTest = tellsSomeone && (await readBookingIsTest(bookingId))
    if (outcome.status === 'refused') {
      complete = await attempt('office alert', id, () =>
        alertOffice(bookingId, 'partner_cancel_refused', {
          kind: 'cancel_refused',
          bookingReference: outcome.reference,
          reason: outcome.reason,
          bookingStatus: outcome.bookingStatus,
          pickupDate: outcome.pickupDate,
          pickupTime: outcome.pickupTime,
        }, isTest),
      )
    }
    if (outcome.status === 'cancelled') {
      // The driver first: he may be about to leave. Neither part can stop the other.
      const driverTold = await attempt('driver notice', id, () => tellDriverOfCancel(bookingId, outcome, isTest))
      const officeTold = await attempt('office alert', id, async () =>
        alertOffice(bookingId, 'partner_cancelled', {
          kind: 'cancelled',
          bookingReference: outcome.reference,
          driverName: await driverNameForOffice(bookingId, outcome.assignment?.driverId),
          previousStatus: outcome.previousStatus,
          pickupDate: outcome.pickupDate,
          pickupTime: outcome.pickupTime,
        }, isTest),
      )
      complete = driverTold && officeTold
    }
    if (complete && tellsSomeone) {
      await stampNotified(bookingId, outcome.eventId)
    }
  } catch {
    console.error(`[gnet-partner-notify] cancel notice failed ${id}`)
    complete = false
  }
  return { complete }
}

interface TripDetails {
  pickup_date: string | null
  pickup_time: string | null
  origin_address: string | null
  destination_address: string | null
}

/** The trip as it is stored now, or null when there is none. A failed read throws. */
async function readTripDetails(supabase: ServiceClient, bookingId: string): Promise<TripDetails | null> {
  const { data, error } = await supabase
    .from('bookings')
    .select('pickup_date, pickup_time, origin_address, destination_address')
    .eq('id', bookingId)
    .maybeSingle()
  if (error) {
    console.error(`[gnet-partner-notify] trip read failed code=${error.code ?? 'unknown'}`)
    throw new Error('trip read failed')
  }
  return (data as TripDetails | null) ?? null
}

/** The stop addresses in trip order. A failed read is said so: a driver must never think the stops are gone. */
async function readStopAddresses(bookingId: string): Promise<string[]> {
  try {
    const stops = (await loadStopsByBookingIds([bookingId])).get(bookingId) ?? []
    return stops.map(
      (stop) =>
        stop.address ||
        [stop.parts?.line, stop.parts?.landmark, stop.parts?.city, stop.parts?.country].filter(Boolean).join(', ') ||
        `Stop ${stop.position}: open the trip`,
    )
  } catch {
    console.error(`[gnet-partner-notify] stops read failed booking=${bookingId}`)
    return ['Open the trip to see the stops']
  }
}

/**
 * D-08, D-11, D-12: the driver who accepted the trip and still holds it is told what changed, by push and by the "Trip
 * changed" email. Only changes he can see count, and only their names travel in the push. A driver who was only offered
 * the trip is not told: the offer page reads the live trip.
 */
async function tellDriverOfChange(
  bookingId: string,
  outcome: UpdatedOutcome,
  bookingIsTest: boolean,
): Promise<boolean> {
  const assignment = outcome.assignment
  if (!outcome.driverNotice || assignment?.assignmentStatus !== 'accepted' || !assignment.driverId) return true
  const labels = driverFieldLabels(outcome.changes.filter((c) => c.driverVisible).map((c) => c.field))
  if (labels.length === 0) return true
  const driverId = assignment.driverId
  const supabase = createSupabaseServiceClient()
  const id = `booking=${bookingId}`
  if (!(await driverMayHear(supabase, { bookingId, driverId, bookingIsTest }))) return true

  const pushed = await attempt('driver push', id, () =>
    sendDriverPush(supabase, driverId, {
      title: 'Trip changed',
      body: `${outcome.reference}: ${labels.join(', ')} changed. Open the trip.`,
      url: `/driver/rides/${assignment.assignmentId}`,
      tag: `partner-change-${outcome.eventId}`,
      alert: {
        kind: 'trip_changed',
        bookingId,
        assignmentId: assignment.assignmentId,
        eventKey: alertKey.partnerChange(outcome.eventId),
      },
    }),
  )

  const mailed = await attempt('driver email', id, async () => {
    const email = (await readDriver(supabase, driverId))?.email
    if (!email) return
    // Without the trip there are no new details to show; the push and the "Changed by partner" block still tell him.
    const trip = await readTripDetails(supabase, bookingId)
    if (!trip?.pickup_date || !trip.pickup_time) return
    const tripUrl = await readTripUrl(supabase, assignment.assignmentId)
    const stops = await readStopAddresses(bookingId)
    const { pickup_date: pickupDate, pickup_time: pickupTime } = trip
    const key = { bookingId, emailType: `driver_partner_change:${outcome.eventId}`, recipient: email }
    return sendPartnerNoticeEmail(key, () =>
      sendDriverPartnerChangeEmail({
        driverEmail: email,
        bookingReference: outcome.reference,
        pickupDate,
        pickupTime,
        originAddress: trip.origin_address ?? '',
        destinationAddress: trip.destination_address,
        stops,
        changed: labels,
        tripUrl,
      }),
    )
  })
  return pushed && mailed
}

const CONTACTS_MASKED = 'changed (open the booking)'
const CONTACT_REMOVED = '[contact, open the booking]'
const EMAIL_IN_TEXT = /[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+/g
// A number with a leading + and at least 7 digits, or 9 digits and more; a date such as 2099-05-10 has 8.
const PHONE_IN_TEXT = /\+\d[\d\s().-]{5,}\d|\b\d(?:[\s().-]?\d){8,}\b/g

/** Free text the partner types about people and may put a phone number or an e-mail into. */
function isFreeTextField(field: string): boolean {
  return field.startsWith(NOTE_FIELD_PREFIX) || field === 'name_sign' || field === 'passenger_names'
}

const withoutContacts = (value: string | null): string | null =>
  value === null ? null : value.replace(EMAIL_IN_TEXT, CONTACT_REMOVED).replace(PHONE_IN_TEXT, CONTACT_REMOVED)

/** One change as the office mail prints it. A phone number or an e-mail never travels in it (D-14). */
function officeChange(change: PartnerChange): { label: string; old: string | null; new: string | null } {
  const label = officeFieldLabel(change.field)
  if (change.field === 'passenger_contacts') return { label, old: null, new: CONTACTS_MASKED }
  if (isFreeTextField(change.field)) return { label, old: withoutContacts(change.old), new: withoutContacts(change.new) }
  return { label, old: change.old, new: change.new }
}

/**
 * The notices of one partner UPDATE: the accepted driver (D-11), a driver removed by a class change (D-09) and the office
 * (D-16), or, on a refused update, the office only with what was asked for (D-07). An unchanged or closed answer tells
 * nobody. Stamps the event when every step went through.
 */
export async function notifyPartnerUpdate(input: {
  bookingId: string
  outcome: PartnerUpdateOutcome
}): Promise<{ complete: boolean }> {
  const { bookingId, outcome } = input
  const id = `booking=${bookingId}`
  let complete = true
  try {
    const tellsSomeone = outcome.status === 'refused' || outcome.status === 'updated'
    const isTest = tellsSomeone && (await readBookingIsTest(bookingId))
    if (outcome.status === 'refused') {
      complete = await attempt('office alert', id, () =>
        alertOffice(bookingId, `partner_update_refused:${outcome.eventId}`, {
          kind: 'update_refused',
          bookingReference: outcome.reference,
          reason: outcome.reason,
          bookingStatus: outcome.bookingStatus,
          changes: outcome.changes.map(officeChange),
        }, isTest),
      )
    }
    if (outcome.status === 'updated') {
      // The drivers first: one of them may be about to leave. No part can stop another.
      const driverTold = await attempt('driver notice', id, () => tellDriverOfChange(bookingId, outcome, isTest))
      const release = outcome.release
      let releaseTold = true
      if (release) {
        // gnet_apply_update wrote the history row of the release.
        releaseTold = await attempt('release notice', id, async () => {
          const options = { reason: 'partner_class_change', writeAudit: false } as const
          return (await notifyReleasedDrivers([release], null, options)).complete
        })
      }
      const officeTold = await attempt('office alert', id, async () => {
        const driverId = outcome.assignment?.driverId ?? release?.driverId
        // The office is not told that a driver heard what the rule held back from him.
        const owed = outcome.driverNotice || release !== null
        const held =
          isTest &&
          owed &&
          !!driverId &&
          !(await mayNotifyDriver(createSupabaseServiceClient(), { bookingId, driverId, bookingIsTest: isTest }))
        return alertOffice(bookingId, `partner_changed:${outcome.eventId}`, {
          kind: 'updated',
          bookingReference: outcome.reference,
          changes: outcome.changes.map(officeChange),
          driverName: await driverNameForOffice(bookingId, driverId),
          driverNotified: outcome.driverNotice && !held,
          driverHeldAsTest: held || undefined,
          assignmentRemoved: release !== null,
          priceCheck: outcome.priceCheck,
          pickupMovedInsideHour: outcome.pickupMovedInsideHour,
        }, isTest)
      })
      complete = driverTold && releaseTold && officeTold
    }
    if (complete && tellsSomeone) {
      await stampNotified(bookingId, outcome.eventId)
    }
  } catch {
    console.error(`[gnet-partner-notify] update notice failed ${id}`)
    complete = false
  }
  return { complete }
}
