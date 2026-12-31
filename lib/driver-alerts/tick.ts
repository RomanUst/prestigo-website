// Phase 106 (PUSH-02, PUSH-04, PUSH-05): what runs every 5 minutes: reminders, receipts and the warning to the office.
//
// The three steps do not know each other: one that fails is named in the answer and tried again by the next run. A run
// may repeat or overlap: a reminder has a unique event key, a receipt is read twice without harm, and a warning is
// claimed for a few minutes before its mail is sent.

import { createSupabaseServiceClient } from '@/lib/supabase'
import { sendDriverPush } from '@/lib/driver-cabinet/push'
import { sendAlertNotSeenEmail } from '@/lib/email'
import { pickTripAssignment } from '@/lib/fleet'
import { isTestBooking } from '@/lib/gnet-test-flag'
import { mayNotifyDriver } from '@/lib/gnet-test-flag-read'
import { TERMINAL_BOOKING_STATUSES } from '@/lib/booking-status'
import { getPragueTodayISO, pickupInstantMs, shiftIsoDate, wallClockInstantMs } from '@/lib/prague-date'
import type { AlertKind } from '@/shared/driver-api'
import { DEVICE_GONE, fetchReceipts } from './expo'
import { alertKey, forgetToken, type ServiceClient } from './store'
import { alertRoute } from './text'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** D-03: from 18:00 Prague time on the day before. The later hours catch up a job that did not run at 18:00. */
const EVENING_TIME = '18:00'
const EVENING_WINDOW_MS = 3 * HOUR
/** D-03: from 2 hours before the pickup. Under 1 hour a reminder that was missed is not sent any more. */
const BEFORE_MS = 2 * HOUR
const BEFORE_LATEST_MS = HOUR

/** Expo advises to ask for a receipt after 15 minutes and deletes it after 24 hours. */
const RECEIPT_AFTER_MS = 15 * MINUTE
const RECEIPT_GONE_MS = 24 * HOUR
const RECEIPTS_PER_RUN = 200

const WARNINGS_PER_RUN = 50
/** A run holds a warning this long by moving its due time. A run that died or whose mail failed is repeated after it. */
const WARNING_LEASE_MS = 4 * MINUTE
const MAIL_TIMEOUT_MS = 10_000
/** A warning this old says nothing useful: the job had not run for a day. */
const WARNING_STALE_MS = 24 * HOUR
/** D-22: a trip is over this long after its pickup. A change just before the pickup must still reach the office. */
const TRIP_OVER_MS = HOUR

const PRAGUE = 'Europe/Prague'
const AT_ONCE = 5

export interface DriverAlertsTick {
  ok: true
  reminders: number
  accepted: number
  failed: number
  warned: number
  errors: string[]
}

interface AssignmentRow {
  id: string
  booking_id: string
  driver_id: string
  status: string
  released_at: string | null
  created_at: string
  token_used_at: string | null
  trip_progress_updated_at: string | null
}

const ASSIGNMENT_COLUMNS =
  'id, booking_id, driver_id, status, released_at, created_at, token_used_at, trip_progress_updated_at'

const isTerminal = (status: unknown) => (TERMINAL_BOOKING_STATUSES as ReadonlySet<unknown>).has(status)
const iso = (ms: number) => new Date(ms).toISOString()

/** A failed read ends the step; the next run repeats it. The message is fixed: a database text may hold a value. */
function rows<T>(answer: { data: unknown; error: unknown }): T[] {
  if (answer.error) throw new Error('read failed')
  return (answer.data ?? []) as T[]
}

async function inParts<T>(items: T[], run: (item: T) => Promise<void>): Promise<void> {
  for (let from = 0; from < items.length; from += AT_ONCE) {
    await Promise.all(items.slice(from, from + AT_ONCE).map(run))
  }
}

/** False when the mail did not go out in time. */
async function inTime(mail: Promise<boolean>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms)
  })
  try {
    return await Promise.race([mail, late])
  } finally {
    clearTimeout(timer)
  }
}

async function assignmentsByBooking(supabase: ServiceClient, bookingIds: string[]): Promise<Map<string, AssignmentRow[]>> {
  const out = new Map<string, AssignmentRow[]>()
  if (bookingIds.length === 0) return out
  const list = rows<AssignmentRow>(
    await supabase.from('driver_assignments').select(ASSIGNMENT_COLUMNS).in('booking_id', bookingIds),
  )
  for (const row of list) out.set(row.booking_id, [...(out.get(row.booking_id) ?? []), row])
  return out
}

// == Reminders ========================================================================================================

interface ReminderBooking {
  id: string
  status: string
  driver_id: string | null
  pickup_date: string
  pickup_time: string
  pickup_utc: string | null
  origin_address: string | null
  destination_address: string | null
  is_demo: boolean | null
  is_test: boolean | null
}

/** The reminder this trip is due for now; null when none. `acceptedMs` is when the driver took the trip. */
export function dueReminder(
  trip: { pickupDate: string; pickupMs: number; acceptedMs: number },
  nowMs: number,
): Extract<AlertKind, 'reminder_evening' | 'reminder_2h'> | null {
  const left = trip.pickupMs - nowMs
  if (left <= BEFORE_MS && left > BEFORE_LATEST_MS) {
    // D-18: a driver who has just taken the trip knows about it.
    return trip.acceptedMs < trip.pickupMs - BEFORE_MS ? 'reminder_2h' : null
  }
  const today = getPragueTodayISO(new Date(nowMs))
  const evening = wallClockInstantMs(today, EVENING_TIME, PRAGUE)
  if (evening === null || trip.pickupDate !== shiftIsoDate(today, 1)) return null
  if (nowMs < evening || nowMs >= evening + EVENING_WINDOW_MS) return null
  return trip.acceptedMs < evening ? 'reminder_evening' : null
}

async function sendReminders(supabase: ServiceClient, nowMs: number): Promise<number> {
  const today = getPragueTodayISO(new Date(nowMs))
  const [bookings, settings] = await Promise.all([
    supabase
      .from('bookings')
      .select(
        'id, status, driver_id, pickup_date, pickup_time, pickup_utc, origin_address, destination_address, is_demo, is_test',
      )
      .in('pickup_date', [today, shiftIsoDate(today, 1)])
      .in('status', ['confirmed', 'assigned']),
    supabase.from('pricing_globals').select('notification_flags').eq('id', 1).maybeSingle(),
  ])
  // The office's own switches for reminders. Not set or not readable means on, as for the emails.
  const flags = (settings.data?.notification_flags ?? {}) as Record<string, boolean>
  const allowed = {
    reminder_evening: flags.reminder_24h !== false,
    reminder_2h: flags.reminder_2h !== false,
  }

  const trips = rows<ReminderBooking>(bookings).filter((b) => b.is_demo !== true)
  const assignments = await assignmentsByBooking(supabase, trips.map((b) => b.id))

  let sent = 0
  await inParts(trips, async (booking) => {
    const current = pickTripAssignment(assignments.get(booking.id), booking.driver_id)
    const pickupMs = pickupInstantMs(booking)
    if (!current || current.status !== 'accepted' || pickupMs === null) return
    const acceptedMs = Date.parse(current.token_used_at ?? current.created_at)
    const kind = dueReminder({ pickupDate: booking.pickup_date, pickupMs, acceptedMs }, nowMs)
    if (!kind || !allowed[kind]) return
    const bookingIsTest = isTestBooking(booking)
    if (!(await mayNotifyDriver(supabase, { bookingId: booking.id, driverId: current.driver_id, bookingIsTest }))) return

    const evening = kind === 'reminder_evening'
    const pickupAt = iso(pickupMs)
    const time = booking.pickup_time.slice(0, 5)
    const result = await sendDriverPush(supabase, current.driver_id, {
      title: evening ? 'Trip tomorrow' : 'Trip soon',
      body: `${evening ? 'Tomorrow' : 'Pickup at'} ${time}. ${alertRoute(booking.origin_address, booking.destination_address)}.`,
      url: `/driver/rides/${current.id}`,
      tag: `reminder-${current.id}`,
      alert: {
        kind,
        bookingId: booking.id,
        assignmentId: current.id,
        eventKey: evening ? alertKey.evening(current.id, pickupAt) : alertKey.twoHours(current.id, pickupAt),
      },
    })
    if (result.sent > 0) sent += 1
  })
  return sent
}

// == Receipts =========================================================================================================

interface OpenDelivery {
  id: string
  alert_id: string
  device_id: string | null
  token_hash: string
  ticket_id: string
}

async function readReceipts(supabase: ServiceClient, nowMs: number): Promise<{ accepted: number; failed: number }> {
  const now = iso(nowMs)
  const gone = iso(nowMs - RECEIPT_GONE_MS)
  const expired = await supabase
    .from('driver_alert_deliveries')
    .update({ state: 'unknown', checked_at: now })
    .eq('state', 'sent')
    .lt('created_at', gone)
  if (expired.error) throw new Error('expire failed')

  const open = rows<OpenDelivery>(
    await supabase
      .from('driver_alert_deliveries')
      .select('id, alert_id, device_id, token_hash, ticket_id')
      .eq('state', 'sent')
      .lte('created_at', iso(nowMs - RECEIPT_AFTER_MS))
      .order('created_at', { ascending: true })
      .limit(RECEIPTS_PER_RUN),
  )
  if (open.length === 0) return { accepted: 0, failed: 0 }
  const receipts = await fetchReceipts(open.map((d) => d.ticket_id))
  if (receipts === null) throw new Error('receipts unavailable')

  const accepted = open.filter((d) => receipts.get(d.ticket_id)?.ok === true)
  if (accepted.length > 0) {
    // The alert first: a run that dies between the two writes is repeated for the deliveries.
    const alerts = await supabase
      .from('driver_alerts')
      .update({ accepted_at: now })
      .in('id', [...new Set(accepted.map((d) => d.alert_id))])
      .is('accepted_at', null)
    if (alerts.error) throw new Error('accept failed')
    const done = await supabase
      .from('driver_alert_deliveries')
      .update({ state: 'accepted', checked_at: now })
      .in('id', accepted.map((d) => d.id))
    if (done.error) throw new Error('accept failed')
  }

  let failed = 0
  for (const delivery of open) {
    const receipt = receipts.get(delivery.ticket_id)
    if (!receipt || receipt.ok) continue
    failed += 1
    console.error(`[driver-alerts] not accepted alert=${delivery.alert_id} code=${receipt.code}`)
    if (receipt.code === DEVICE_GONE && delivery.device_id) {
      await forgetToken(supabase, delivery.device_id, delivery.token_hash)
    }
    const marked = await supabase
      .from('driver_alert_deliveries')
      .update({ state: 'failed', error_code: receipt.code, checked_at: now })
      .eq('id', delivery.id)
    if (marked.error) throw new Error('fail mark failed')
    // The alert failed only when no phone of the driver is left that took it or still may have.
    const left = rows<{ id: string }>(
      await supabase
        .from('driver_alert_deliveries')
        .select('id')
        .eq('alert_id', delivery.alert_id)
        .in('state', ['sent', 'accepted', 'unknown'])
        .limit(1),
    )
    if (left.length > 0) continue
    const alert = await supabase
      .from('driver_alerts')
      .update({ failed_at: now, fail_code: receipt.code })
      .eq('id', delivery.alert_id)
    if (alert.error) throw new Error('fail mark failed')
  }
  return { accepted: accepted.length, failed }
}

// == Warnings to the office ===========================================================================================

export interface DueAlert {
  id: string
  driver_id: string
  booking_id: string
  assignment_id: string | null
  kind: AlertKind
  channel: string | null
  created_at: string
  sent_at: string | null
  accepted_at: string | null
  failed_at: string | null
  warn_due_at: string
}

interface WarnedBooking {
  id: string
  status: string
  driver_id: string | null
  booking_reference: string | null
  pickup_date: string
  pickup_time: string
  pickup_utc: string | null
  is_test: boolean | null
}

export type Verdict = { do: 'warn' } | { do: 'close' } | { do: 'seen'; via: 'answered' | 'seen'; at: string }

/** What to do about an alert that nobody has marked as seen in time. */
export function judge(
  alert: DueAlert,
  booking: WarnedBooking | undefined,
  assignments: AssignmentRow[],
  nowMs: number,
): Verdict {
  const own = assignments.find((a) => a.id === alert.assignment_id)
  // Released: the office took the trip back, also when that ended an open offer. Nobody answered anything.
  if (!booking || !own || own.released_at) return { do: 'close' }
  // Any answer to an offer means that the driver saw it, also by the link in the email.
  if (alert.kind === 'offer' && own.status !== 'pending') {
    return { do: 'seen', via: 'answered', at: own.token_used_at ?? iso(nowMs) }
  }
  // A step made after the alert was made on the trip's own screen, which shows the change.
  if (own.trip_progress_updated_at && Date.parse(own.trip_progress_updated_at) > Date.parse(alert.created_at)) {
    return { do: 'seen', via: 'seen', at: own.trip_progress_updated_at }
  }
  if (isTerminal(booking.status)) return { do: 'close' }
  const pickupMs = pickupInstantMs(booking)
  if (pickupMs !== null && nowMs - pickupMs > TRIP_OVER_MS) return { do: 'close' }
  // The trip was given to another driver.
  if (pickTripAssignment(assignments, booking.driver_id)?.id !== alert.assignment_id) return { do: 'close' }
  return { do: 'warn' }
}

async function warnOffice(supabase: ServiceClient, nowMs: number): Promise<number> {
  const now = iso(nowMs)
  const stale = await supabase
    .from('driver_alerts')
    .update({ warn_due_at: null })
    .lt('created_at', iso(nowMs - WARNING_STALE_MS))
    .lte('warn_due_at', now)
    .is('seen_at', null)
    .is('warned_at', null)
  if (stale.error) throw new Error('stale failed')

  const due = rows<DueAlert>(
    await supabase
      .from('driver_alerts')
      .select('id, driver_id, booking_id, assignment_id, kind, channel, created_at, sent_at, accepted_at, failed_at, warn_due_at')
      .lte('warn_due_at', now)
      .is('seen_at', null)
      .is('warned_at', null)
      .order('warn_due_at', { ascending: true })
      .limit(WARNINGS_PER_RUN),
  )
  if (due.length === 0) return 0

  const bookingIds = [...new Set(due.map((a) => a.booking_id))]
  const [bookingRows, assignments, driverRows] = await Promise.all([
    supabase
      .from('bookings')
      .select('id, status, driver_id, booking_reference, pickup_date, pickup_time, pickup_utc, is_test')
      .in('id', bookingIds),
    assignmentsByBooking(supabase, bookingIds),
    supabase.from('drivers').select('id, name').in('id', [...new Set(due.map((a) => a.driver_id))]),
  ])
  const bookings = new Map(rows<WarnedBooking>(bookingRows).map((b) => [b.id, b]))
  const names = new Map(rows<{ id: string; name: string | null }>(driverRows).map((d) => [d.id, d.name]))

  const change = async (id: string, patch: Record<string, unknown>) =>
    rows<{ id: string }>(
      await supabase.from('driver_alerts').update(patch).eq('id', id).is('seen_at', null).is('warned_at', null).select('id'),
    ).length > 0

  let warned = 0
  let failures = 0
  await inParts(due, async (alert) => {
    try {
      const booking = bookings.get(alert.booking_id)
      const verdict = judge(alert, booking, assignments.get(alert.booking_id) ?? [], nowMs)
      if (verdict.do === 'close' || !booking) return void (await change(alert.id, { warn_due_at: null }))
      if (verdict.do === 'seen') return void (await change(alert.id, { seen_at: verdict.at, seen_via: verdict.via }))

      const held = rows<{ id: string }>(
        await supabase
          .from('driver_alerts')
          .update({ warn_due_at: iso(nowMs + WARNING_LEASE_MS) })
          .eq('id', alert.id)
          .eq('warn_due_at', alert.warn_due_at)
          .is('seen_at', null)
          .is('warned_at', null)
          .select('id'),
      )
      if (held.length === 0) return
      const mail = sendAlertNotSeenEmail({
        kind: alert.kind,
        driverName: names.get(alert.driver_id) ?? null,
        bookingReference: booking.booking_reference ?? '',
        pickupDate: booking.pickup_date,
        pickupTime: booking.pickup_time.slice(0, 5),
        minutesAgo: Math.round((nowMs - Date.parse(alert.created_at)) / MINUTE),
        state: alert.accepted_at ? 'accepted' : alert.sent_at && !alert.failed_at ? 'sent' : 'not_sent',
        channel: alert.channel === 'app' ? 'app' : 'web',
        isTest: isTestBooking(booking),
      })
      if (!(await inTime(mail, MAIL_TIMEOUT_MS))) {
        failures += 1
        return
      }
      warned += 1
      // Written after the mail, also when the driver has seen the alert meanwhile: the office did get it.
      const noted = await supabase.from('driver_alerts').update({ warned_at: now }).eq('id', alert.id)
      if (noted.error) failures += 1
    } catch {
      failures += 1
    }
  })
  if (failures > 0) throw new WarnError(warned)
  return warned
}

/** Some warnings went out and some did not. */
class WarnError extends Error {
  constructor(readonly warned: number) {
    super('some warnings failed')
  }
}

// == The run ==========================================================================================================

export async function runDriverAlertsTick(nowMs: number = Date.now()): Promise<DriverAlertsTick> {
  const out: DriverAlertsTick = { ok: true, reminders: 0, accepted: 0, failed: 0, warned: 0, errors: [] }
  const supabase = createSupabaseServiceClient() as unknown as ServiceClient
  const step = async (name: string, run: () => Promise<void>) => {
    try {
      await run()
    } catch (err) {
      if (err instanceof WarnError) out.warned = err.warned
      out.errors.push(name)
      console.error(`[driver-alerts] step failed step=${name}`)
    }
  }
  await Promise.all([
    step('reminders', async () => {
      out.reminders = await sendReminders(supabase, nowMs)
    }),
    // Receipts first, so that the warning says how far the alert got.
    step('receipts', async () => {
      Object.assign(out, await readReceipts(supabase, nowMs))
    }).then(() =>
      step('warnings', async () => {
        out.warned = await warnOffice(supabase, nowMs)
      }),
    ),
  ])
  return out
}
