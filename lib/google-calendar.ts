// Google Calendar sync for accepted bookings.
//
// Every booking in an "accepted" status (confirmed and onward) is mirrored as
// one event in the operator's Google Calendar; any other status removes it.
// Auth is a Google service account (JWT bearer flow, signed with node:crypto —
// no googleapis dependency). The target calendar must be shared with the
// service account email with "Make changes to events".
//
// Event IDs are derived from the booking UUID, so sync is idempotent: no
// bookkeeping column, and concurrent syncs of one booking cannot duplicate.
//
// Env: GOOGLE_CALENDAR_ID, GOOGLE_CALENDAR_SA_EMAIL, GOOGLE_CALENDAR_SA_KEY
// (PEM private key; literal "\n" sequences are accepted).
// Optional: GOOGLE_CALENDAR_TEST_ID, a second calendar shared with the same
// service account. A test reservation (bookings.is_test) is never an event in
// the operator's calendar; it is mirrored to this one when set, else nowhere.
// A missing booking row is removed from both, since it may have been a test one.

import { createSign } from 'crypto'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { formatVehicleLabel } from '@/lib/email'
import { pickTripAssignment, vehicleLabel } from '@/lib/fleet'
import { loadStopsSafe } from '@/lib/booking-stops'
import { loadReservationContentSafe, type OfficeReservationContent } from '@/lib/reservation-content'
import {
  NAME_NOT_GIVEN,
  PHONE_NOT_GIVEN,
  clientEmailDisplay,
  clientNameDisplay,
  clientPhoneDisplay,
  formatBookedDuration,
  noteCaption,
  passengerDisplayName,
} from '@/lib/reservation-display'
import { CALENDAR_ACTIVE_STATUSES, type BookingStatus } from '@/lib/booking-status'
import { estimateDurationMinutes } from '@/lib/trip-duration'

// D-02: one shared set (confirmed through completed, plus on_board and no_show, which keep their event).
export { CALENDAR_ACTIVE_STATUSES }

// Phase 90: the estimate moved to a client-safe module; re-exported unchanged for existing importers.
export { estimateDurationMinutes } from '@/lib/trip-duration'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const API_BASE = 'https://www.googleapis.com/calendar/v3'
const SCOPE = 'https://www.googleapis.com/auth/calendar.events'
const TIME_ZONE = 'Europe/Prague'

interface CalendarConfig {
  calendarId: string
  /** Phase 100 (D-07): the calendar of test reservations; null when not set, blank, or the office calendar itself. */
  testCalendarId: string | null
  email: string
  privateKey: string
}

function getConfig(): CalendarConfig | null {
  const calendarId = process.env.GOOGLE_CALENDAR_ID
  const email = process.env.GOOGLE_CALENDAR_SA_EMAIL
  const key = process.env.GOOGLE_CALENDAR_SA_KEY
  if (!calendarId || !email || !key) return null
  const testId = process.env.GOOGLE_CALENDAR_TEST_ID?.trim() || null
  // The office calendar named as the test calendar would put robot bookings into it, so it counts as not set.
  const testCalendarId = testId && testId.toLowerCase() !== calendarId.trim().toLowerCase() ? testId : null
  return { calendarId, testCalendarId, email, privateKey: key.replace(/\\n/g, '\n') }
}

export function isCalendarSyncConfigured(): boolean {
  return getConfig() !== null
}

// Google event IDs: base32hex chars (0-9, a-v), 5–1024 long. UUID hex fits.
export function calendarEventId(bookingId: string): string {
  return `pb${bookingId.replace(/-/g, '').toLowerCase()}`
}

// ── Auth ────────────────────────────────────────────────────────────────────

let cachedToken: { value: string; expiresAt: number } | null = null

function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url')
}

async function getAccessToken(cfg: CalendarConfig): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value

  const now = Math.floor(Date.now() / 1000)
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = base64url(
    JSON.stringify({ iss: cfg.email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 })
  )
  const signer = createSign('RSA-SHA256')
  signer.update(`${header}.${claims}`)
  const assertion = `${header}.${claims}.${base64url(signer.sign(cfg.privateKey))}`

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  })
  if (!res.ok) throw new Error(`Google token exchange failed: ${res.status}`)
  const json = (await res.json()) as { access_token: string; expires_in: number }
  cachedToken = { value: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 }
  return json.access_token
}

// ── Event building ──────────────────────────────────────────────────────────

export interface CalendarBooking {
  id: string
  booking_reference: string
  status: string
  booking_source?: string | null
  trip_type: string | null
  leg: string | null
  pickup_utc: string
  hours: number | null
  distance_km: number | null
  origin_address: string
  destination_address: string | null
  vehicle_class: string
  passengers: number | null
  luggage: number | null
  client_first_name: string | null
  client_last_name: string | null
  client_phone: string | null
  client_email: string | null
  flight_number: string | null
  terminal: string | null
  special_requests: string | null
  operator_notes: string | null
  extra_child_seat: boolean | null
  extra_meet_greet: boolean | null
  driver_name?: string
  /** Phase 98 (D-02, D-07): the full label of the fleet vehicle on the current assignment; absent when the trip has none. Office only. */
  car_label?: string
  /** Phase 91 (STOP-05): the airport landing kept beside the pickup; null / absent for a booking without one. */
  landing?: { date: string; time: string; offsetMin: number } | null
  /** Phase 91 (STOP-04): the stored stops in order; absent or empty for a booking without stops. */
  stops?: Array<{ position: number; address: string | null; waitMinutes: number }>
  /** Phase 93 (TRIP-04): a tour booking's EN title snapshot; `hours` is then the whole time at the destination. */
  tour_title?: string | null
  /** Phase 93: the tour's drive minutes one way, for the event length; absent = the default estimate below. */
  drive_minutes_each_way?: number | null
  /** Phase 96 (D-07): the full office reservation of a GNet booking; null / absent writes the event without the labelled lines. */
  reservation?: OfficeReservationContent | null
  /** Phase 96: the stored booked minutes of a partner booking (exact, not rounded to hours). */
  booked_minutes?: number | null
}

/** One-way drive minutes assumed for a tour whose drive time could not be read (the event is a window, not a promise). */
export const TOUR_DRIVE_ESTIMATE_MIN = 60

/** The tour title when this booking is a tour with one to show, else null. */
function tourTitleOf(b: CalendarBooking): string | null {
  return b.trip_type === 'tour' && b.tour_title ? b.tour_title : null
}

/** Event length of a tour: the drive there and back plus the hours at the destination (never 0 minutes or 1 hour). */
function tourDurationMinutes(b: CalendarBooking): number {
  const drive = typeof b.drive_minutes_each_way === 'number' && b.drive_minutes_each_way > 0 ? b.drive_minutes_each_way : TOUR_DRIVE_ESTIMATE_MIN
  const hours = b.hours && b.hours > 0 ? b.hours : 0
  return 2 * drive + 60 * hours
}

/** Order of the note lines in the office calendar (UI-SPEC "Office calendar event"). It differs from the admin order. */
const CALENDAR_NOTE_ORDER = ['trip', 'pickup', 'dropoff', 'stop', 'driver', 'affiliate'] as const

/** True when the content has anything to show; an empty read keeps the event as it was (the Client notes line stays). */
function hasReservationContent(r: OfficeReservationContent | null | undefined): r is OfficeReservationContent {
  return !!r && (r.passengers.length > 0 || r.nameSign !== null || r.notes.length > 0)
}

/** The notes in calendar order: stops by position, every other or unrecognised scope last, stable inside a scope. */
function sortNotesForCalendar(notes: OfficeReservationContent['notes']): OfficeReservationContent['notes'] {
  const rank = (scope: string): number => {
    const i = (CALENDAR_NOTE_ORDER as ReadonlyArray<string>).indexOf(scope)
    return i === -1 ? CALENDAR_NOTE_ORDER.length : i
  }
  return notes
    .map((note, index) => ({ note, index }))
    .sort((a, b) => {
      const byScope = rank(a.note.scope) - rank(b.note.scope)
      if (byScope !== 0) return byScope
      if (a.note.scope === 'stop') {
        const byPos = (a.note.stopPosition ?? 0) - (b.note.stopPosition ?? 0)
        if (byPos !== 0) return byPos
      }
      return a.index - b.index
    })
    .map((x) => x.note)
}

/**
 * Partner and client text is untrusted (WR-08, D-07): a line break inside one value is followed by two spaces, so the
 * value can never start a line that imitates a labelled line such as 'Driver:' or 'Operator notes:'. Every kind of
 * line break is covered (CRLF, CR, LF, NEL, U+2028, U+2029), and all of them become one LF.
 */
function indentLines(value: string): string {
  return value.replace(/\r\n|[\r\n\u0085\u2028\u2029]/g, '\n  ')
}

/**
 * Google renders the description field as HTML, so '<' and '>' become '&lt;' and '&gt;' and no partner or client
 * text can form a link or formatting. '&' is deliberately left as typed: without '<' no markup can form, and escaping
 * it would show '&amp;' in 'Meet & greet' wherever the description is read as text. None of the fixed labels
 * contains either character, so this runs once over the whole joined description.
 */
function escapeMarkup(text: string): string {
  return text.replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * Phase 96 (D-07): the labelled office lines of a GNet reservation. The calendar is office-only, so it carries the
 * affiliate note and unrecognised notes in full. Partner text is plain text only: every partner value has its
 * continuation lines indented (indentLines) and the whole description is escaped once in buildCalendarEvent.
 * Each line is written only when it has content.
 */
function reservationLines(b: CalendarBooking, r: OfficeReservationContent): string[] {
  const lines: string[] = []
  const count = Math.max(b.passengers ?? 0, r.passengers.length)
  if (r.passengers.length > 0) {
    lines.push(`Passengers (${count}):`)
    for (const p of r.passengers) {
      const name = indentLines(
        passengerDisplayName({ firstName: p.firstName, middleName: p.middleName, lastName: p.lastName }) ?? NAME_NOT_GIVEN,
      )
      const phones = p.phones.length > 0 ? indentLines(p.phones.join(', ')) : PHONE_NOT_GIVEN
      lines.push(`- ${name}, ${phones}`)
    }
  }
  if (r.nameSign) lines.push(`${noteCaption('name_sign', null, 'office')}: ${indentLines(r.nameSign)}`)
  const duration = formatBookedDuration(b.booked_minutes ?? (b.hours && b.hours > 0 ? b.hours * 60 : null))
  if (duration) lines.push(`Duration: ${duration}`)
  for (const n of sortNotesForCalendar(r.notes)) {
    const known = (CALENDAR_NOTE_ORDER as ReadonlyArray<string>).includes(n.scope)
    const caption = known
      ? noteCaption(n.scope as (typeof CALENDAR_NOTE_ORDER)[number], n.stopPosition, 'office')
      : `Other (${indentLines(n.context?.trim() || 'no context')}) note`
    lines.push(`${caption}: ${indentLines(n.body)}`)
  }
  return lines
}

export function buildCalendarEvent(b: CalendarBooking) {
  const start = new Date(b.pickup_utc)
  const tourTitle = tourTitleOf(b)
  const end = new Date(start.getTime() + (tourTitle ? tourDurationMinutes(b) : estimateDurationMinutes(b)) * 60_000)
  const client = b.booking_source === 'gnet'
    ? clientNameDisplay({ firstName: b.client_first_name, lastName: b.client_last_name, bookingSource: b.booking_source }).text
    : [b.client_first_name, b.client_last_name].filter(Boolean).join(' ')
  const tourLabel = tourTitle ? `Day trip: ${tourTitle} (${b.hours ?? '?'} h)` : null
  const route = b.destination_address
    ? `${indentLines(b.origin_address)} → ${indentLines(b.destination_address)}`
    : `${indentLines(b.origin_address)} (${b.hours ?? '?'} h)`
  const legLabel = b.leg === 'return' ? ' · return' : ''

  const extras = [b.extra_meet_greet && 'Meet & greet', b.extra_child_seat && 'Child seat']
    .filter(Boolean)
    .join(', ')
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com'
  // A GNet booking with reservation content gets labelled lines and no combined 'Client notes:' text (D-07).
  const reservation = hasReservationContent(b.reservation) ? b.reservation : null
  const reservationBlock = reservation ? reservationLines(b, reservation) : []
  // D-04: a GNet booking's storage placeholders (GNet / Partner / unknown / @gnet.local) read as honest "not given" text.
  const isGnetBooking = b.booking_source === 'gnet'
  const shownEmail = isGnetBooking ? clientEmailDisplay({ email: b.client_email, bookingSource: b.booking_source }).text : b.client_email
  const shownPhone = isGnetBooking ? clientPhoneDisplay({ phone: b.client_phone, bookingSource: b.booking_source }).text : b.client_phone

  const lines = [
    `Booking: ${b.booking_reference}${legLabel}`,
    `Status: ${b.status}`,
    tourLabel ? tourLabel : `Route: ${route}`,
    tourLabel ? `Pickup and return: ${indentLines(b.origin_address)}` : null,
    b.landing ? `Landing ${b.landing.time} (pickup +${b.landing.offsetMin} min)` : null,
    ...(b.stops ?? []).map(
      (s) =>
        `Stop ${s.position}: ${s.address ? indentLines(s.address) : 'pinned on the map'}${s.waitMinutes > 0 ? ` (wait ${s.waitMinutes} min)` : ''}`,
    ),
    `Vehicle: ${formatVehicleLabel(b.vehicle_class)}`,
    b.car_label ? `Car: ${indentLines(b.car_label)}` : null,
    `Passengers: ${b.passengers ?? '-'} · Luggage: ${b.luggage ?? '-'}`,
    b.flight_number ? `Flight: ${indentLines(b.flight_number)}${b.terminal ? ` (T${indentLines(b.terminal)})` : ''}` : null,
    extras ? `Extras: ${extras}` : null,
    '',
    `Client: ${indentLines(client) || '-'}`,
    shownPhone ? `Phone: ${indentLines(shownPhone)}` : null,
    shownEmail ? `Email: ${indentLines(shownEmail)}` : null,
    `Driver: ${b.driver_name ?? 'not assigned'}`,
    ...(reservation ? [] : [b.special_requests ? `\nClient notes: ${indentLines(b.special_requests)}` : null]),
    ...(reservationBlock.length > 0 ? ['', ...reservationBlock] : []),
    b.operator_notes ? `Operator notes: ${indentLines(b.operator_notes)}` : null,
    '',
    `${siteUrl}/admin/bookings`,
  ].filter((l): l is string => typeof l === 'string')

  return {
    summary: `${b.booking_source === 'gnet' ? 'GNet' : 'Prestigo'}: ${b.booking_reference}${legLabel}${tourLabel ? ` · ${tourLabel}` : ''} · ${client || 'Client'} · ${formatVehicleLabel(b.vehicle_class)}`,
    location: b.origin_address,
    description: escapeMarkup(lines.join('\n')),
    start: { dateTime: start.toISOString(), timeZone: TIME_ZONE },
    end: { dateTime: end.toISOString(), timeZone: TIME_ZONE },
    status: 'confirmed',
    // Completed and no-show trips stay on the calendar but turn grey (colorId 8 = Graphite).
    colorId: b.status === 'completed' || b.status === 'no_show' ? '8' : undefined,
  }
}

// ── Sync ────────────────────────────────────────────────────────────────────

export type CalendarSyncResult =
  | { action: 'upserted' | 'deleted' | 'skipped'; reason?: string }

/** Deletes one event. 404 (never created) and 410 (already deleted) count as done, and give false. */
async function deleteEvent(url: string, headers: Record<string, string>): Promise<boolean> {
  const res = await fetch(url, { method: 'DELETE', headers })
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    throw new Error(`Calendar delete failed: ${res.status}`)
  }
  return res.ok
}

export async function syncBookingToCalendar(bookingId: string): Promise<CalendarSyncResult> {
  const cfg = getConfig()
  if (!cfg) return { action: 'skipped', reason: 'not_configured' }

  const supabase = createSupabaseServiceClient()
  const { data: row, error } = await supabase
    .from('bookings')
    .select(`
      id, booking_reference, status, booking_source, trip_type, leg, pickup_utc, hours, distance_km,
      tour_id, tour_title, booked_minutes, origin_address, destination_address, vehicle_class, passengers, luggage,
      client_first_name, client_last_name, client_phone, client_email,
      flight_number, terminal, special_requests, operator_notes,
      extra_child_seat, extra_meet_greet, landing_date, landing_time, pickup_offset_min,
      driver_id, is_test,
      driver_assignments!left(id, status, driver_id, created_at, released_at, drivers(name, email), fleet_vehicles(make, model, color, plate))
    `)
    .eq('id', bookingId)
    .maybeSingle()

  if (error) throw new Error(`Booking lookup failed: ${error.message}`)

  const token = await getAccessToken(cfg)
  const eventsUrlOf = (calendarId: string) => `${API_BASE}/calendars/${encodeURIComponent(calendarId)}/events`
  const officeEventsUrl = eventsUrlOf(cfg.calendarId)
  const testEventsUrl = cfg.testCalendarId ? eventsUrlOf(cfg.testCalendarId) : null
  const eventId = calendarEventId(bookingId)
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

  // D-07: a test reservation never has an office event, whatever its status. Only the stored boolean decides.
  const isTest = (row as { is_test?: boolean | null } | null)?.is_test === true
  const isActive =
    row && CALENDAR_ACTIVE_STATUSES.has(row.status as BookingStatus) && row.pickup_utc

  // The calendar this booking's event lives in. For a test reservation the office event is removed first, and the rest
  // of the sync works on the test calendar only, or ends here when there is none.
  let eventUrl = officeEventsUrl
  let removed = false
  if (isTest) {
    removed = await deleteEvent(`${officeEventsUrl}/${eventId}`, headers)
    if (!testEventsUrl) return { action: removed ? 'deleted' : 'skipped', reason: 'test_booking' }
    eventUrl = testEventsUrl
  }

  if (!isActive) {
    if (await deleteEvent(`${eventUrl}/${eventId}`, headers)) removed = true
    // A missing row (purged) may have been a test reservation, so the test calendar is cleaned too.
    if (!row && testEventsUrl && (await deleteEvent(`${testEventsUrl}/${eventId}`, headers))) removed = true
    const reason = isTest ? 'test_booking' : removed ? undefined : 'no_event'
    return { action: removed ? 'deleted' : 'skipped', reason }
  }

  const assignments = (row.driver_assignments ?? []) as Array<{
    id: string
    status: string
    driver_id: string
    created_at: string
    released_at?: string | null
    drivers?: unknown
    fleet_vehicles?: unknown
  }>
  // Phase 98 (D-02, D-05; 98-21 WR-04): one current assignment feeds the driver line AND the car line, so the event
  // never names driver A with the car of driver B, and after a switch-off it names neither the released driver nor an
  // older driver's row. A vehicle change re-syncs through the booking trigger.
  const currentAssignment = pickTripAssignment(assignments, (row as unknown as { driver_id?: string | null }).driver_id)
  const currentDriver = currentAssignment?.drivers as { name?: string } | null | undefined
  const driverName = currentDriver?.name
    ? currentAssignment?.status === 'accepted'
      ? `${currentDriver.name} (accepted)`
      : currentAssignment?.status === 'pending'
        ? `${currentDriver.name} (awaiting acceptance)`
        : undefined
    : undefined

  // The office event names the fleet vehicle of the current assignment (any status: the office sees the car the moment
  // it is chosen).
  const embeddedCar = currentAssignment?.fleet_vehicles
  const car = (Array.isArray(embeddedCar) ? embeddedCar[0] : embeddedCar) as
    | { make: string; model: string; color: string | null; plate: string }
    | undefined
    | null
  const carLabel = car ? vehicleLabel(car) || undefined : undefined

  // Phase 91 (STOP-04, STOP-05): the landing and the stops go into the description. A stops read that fails never blocks
  // the sync: the event is written without the stop lines.
  let stops: NonNullable<CalendarBooking['stops']> = []
  try {
    stops = (await loadStopsSafe(bookingId)).map((s) => ({
      position: s.position,
      address: s.address,
      waitMinutes: s.waitMinutes,
    }))
  } catch {
    stops = []
  }
  const landingRow = row as unknown as {
    landing_date: string | null
    landing_time: string | null
    pickup_offset_min: number | null
  }
  const landing =
    landingRow.landing_date && landingRow.landing_time && typeof landingRow.pickup_offset_min === 'number'
      ? { date: landingRow.landing_date, time: landingRow.landing_time, offsetMin: landingRow.pickup_offset_min }
      : null
  // Phase 93 (TRIP-04): a tour's event covers the drive too, so its drive time is read; a failed read never blocks the sync
  // (the event then uses the default estimate).
  let driveMinutes: number | null = null
  const tourRow = row as unknown as { trip_type: string | null; tour_id?: string | null }
  if (tourRow.trip_type === 'tour' && tourRow.tour_id) {
    try {
      const { data: tour } = await supabase
        .from('tours')
        .select('drive_minutes_each_way')
        .eq('id', tourRow.tour_id)
        .maybeSingle()
      const minutes = (tour as { drive_minutes_each_way?: unknown } | null)?.drive_minutes_each_way
      driveMinutes = typeof minutes === 'number' && Number.isFinite(minutes) ? minutes : null
    } catch {
      driveMinutes = null
    }
  }
  // Phase 96 (D-07): a GNet booking carries the full office reservation. loadReservationContentSafe returns null on a
  // failed read, and the event is then written with the existing fields only; the sync never fails on it.
  let reservation: OfficeReservationContent | null = null
  if ((row as unknown as { booking_source?: string | null }).booking_source === 'gnet') {
    try {
      reservation = await loadReservationContentSafe(bookingId)
    } catch {
      reservation = null
    }
  }
  const body = buildCalendarEvent({
    ...(row as unknown as CalendarBooking),
    driver_name: driverName,
    car_label: carLabel,
    landing,
    stops,
    drive_minutes_each_way: driveMinutes,
    reservation,
  })

  const upserted: CalendarSyncResult = isTest ? { action: 'upserted', reason: 'test_calendar' } : { action: 'upserted' }

  // PUT restores a previously deleted (cancelled) event with the same ID too.
  const put = await fetch(`${eventUrl}/${eventId}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(body),
  })
  if (put.ok) return upserted
  if (put.status !== 404) throw new Error(`Calendar update failed: ${put.status}`)

  const insert = await fetch(eventUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ id: eventId, ...body }),
  })
  if (!insert.ok) throw new Error(`Calendar insert failed: ${insert.status}`)
  return upserted
}
