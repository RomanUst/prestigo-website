// Phase 96: the single source of the reservation display rules.
//
// Pure and client-safe: no React, no Next, no Supabase. The admin panel, the dispatch board and
// list, the driver screens, the office calendar and the server loader all read these helpers, so
// they can never disagree on a string or on when a phone number may be shown (D-04, D-05).

import { formatPragueTime } from '@/lib/prague-calendar'
import { VEHICLE_CONFIG } from '@/types/booking'
import { VEHICLE_CLASS_LABELS } from '@/lib/panel-dto'

// ─── Phone window (D-05) ────────────────────────────────────────────────────────────────────────

/** A driver sees passenger phone numbers from one hour before pickup. */
export const PHONE_LEAD_MS = 60 * 60 * 1000

/**
 * How long the numbers stay visible after the booked end of the trip (pickup + booked duration), for a trip whose
 * status is never closed (WR-02). Open question Q2: D-05 says "until the trip ends", which the system knows only by
 * status; a different cap is this one constant.
 */
export const PHONE_TRAIL_MS = 12 * 60 * 60 * 1000

/**
 * True exactly when the pickup instant is known and now is from pickup minus one hour until pickup + booked duration
 * + PHONE_TRAIL_MS (D-05: "until the trip ends"). bookedMinutes is the booked duration of an hourly hire; a missing,
 * negative or non-finite value counts as 0. The status of the booking closes the window earlier (the driver loader
 * checks it). Fails closed: a missing or non-finite pickup never opens the window (T-96-08).
 */
export function isPhoneWindowOpen(pickupMs: number | null, nowMs: number, bookedMinutes: number = 0): boolean {
  if (typeof pickupMs !== 'number' || !Number.isFinite(pickupMs)) return false
  if (!Number.isFinite(nowMs)) return false
  const booked = typeof bookedMinutes === 'number' && Number.isFinite(bookedMinutes) && bookedMinutes > 0 ? bookedMinutes : 0
  return nowMs >= pickupMs - PHONE_LEAD_MS && nowMs <= pickupMs + booked * 60_000 + PHONE_TRAIL_MS
}

/** Prague wall clock HH:MM of pickup minus one hour; null when the pickup is unknown. */
export function phoneUnlockLabel(pickupMs: number | null): string | null {
  if (typeof pickupMs !== 'number' || !Number.isFinite(pickupMs)) return null
  return formatPragueTime(pickupMs - PHONE_LEAD_MS)
}

/** The one muted line shown instead of the numbers before the window opens. */
export function phoneHintText(unlockAt: string): string {
  return `Phone appears at ${unlockAt}, one hour before pickup.`
}

export const NO_PHONE_TEXT = 'No phone number was given. Contact the office.'
export const LOAD_FAILED_TEXT = 'Passenger details could not be loaded. Contact the office.'

// ─── Honest placeholders (D-04) ─────────────────────────────────────────────────────────────────

export const NAME_NOT_GIVEN = 'Name not given'
export const PHONE_NOT_GIVEN = 'Phone not given'
export const EMAIL_NOT_GIVEN = 'Email not given'

type Maybe = string | null | undefined

function clean(v: Maybe): string {
  return typeof v === 'string' ? v.trim() : ''
}

export type DisplayValue = { text: string; missing: boolean }

/**
 * Storage placeholders written for a GNet booking that carries no real passenger data:
 * first name GNet, last name Partner, phone 'unknown', email @gnet.local. They are placeholders
 * only on a GNet booking; a site booking shows its values unchanged. Never shown as real data.
 */
const GNET_FIRST_NAME_PLACEHOLDER = 'gnet'
const GNET_LAST_NAME_PLACEHOLDER = 'partner'
const GNET_PHONE_PLACEHOLDER = 'unknown'
const GNET_EMAIL_SUFFIX = '@gnet.local'

function isGnet(bookingSource: Maybe): boolean {
  return bookingSource === 'gnet'
}

export function clientNameDisplay(input: {
  firstName: Maybe
  lastName: Maybe
  bookingSource: Maybe
}): DisplayValue {
  let first = clean(input.firstName)
  let last = clean(input.lastName)
  if (isGnet(input.bookingSource)) {
    if (first.toLowerCase() === GNET_FIRST_NAME_PLACEHOLDER) first = ''
    if (last.toLowerCase() === GNET_LAST_NAME_PLACEHOLDER) last = ''
  }
  const text = [first, last].filter(Boolean).join(' ')
  return text ? { text, missing: false } : { text: NAME_NOT_GIVEN, missing: true }
}

export function clientPhoneDisplay(input: { phone: Maybe; bookingSource: Maybe }): DisplayValue {
  const phone = clean(input.phone)
  if (phone === '' || (isGnet(input.bookingSource) && phone.toLowerCase() === GNET_PHONE_PLACEHOLDER)) {
    return { text: PHONE_NOT_GIVEN, missing: true }
  }
  return { text: phone, missing: false }
}

export function clientEmailDisplay(input: { email: Maybe; bookingSource: Maybe }): DisplayValue {
  const email = clean(input.email)
  if (email === '' || (isGnet(input.bookingSource) && email.toLowerCase().endsWith(GNET_EMAIL_SUFFIX))) {
    return { text: EMAIL_NOT_GIVEN, missing: true }
  }
  return { text: email, missing: false }
}

// ─── Passengers ─────────────────────────────────────────────────────────────────────────────────

/** First, middle and last joined by single spaces; null when every part is empty. */
export function passengerDisplayName(input: {
  firstName: Maybe
  middleName: Maybe
  lastName: Maybe
}): string | null {
  const text = [clean(input.firstName), clean(input.middleName), clean(input.lastName)]
    .filter(Boolean)
    .join(' ')
  return text === '' ? null : text
}

/** Lead passenger name plus ' +N' when several people travel (N = max(rows, count) - 1). */
export function leadPassengerLabel(input: {
  passengers: ReadonlyArray<{ name: string | null }>
  passengerCount: number
  fallbackName?: string | null
}): string {
  const lead = clean(input.passengers[0]?.name) || clean(input.fallbackName) || NAME_NOT_GIVEN
  const count = Number.isFinite(input.passengerCount) ? input.passengerCount : 0
  const extra = Math.max(input.passengers.length, count) - 1
  return extra > 0 ? `${lead} +${extra}` : lead
}

/**
 * The passenger count a driver sees (WR-05, D-03): the larger of the stated count and the listed passenger rows, so
 * five listed passengers with a stated count of 1 read 5, consistent with leadPassengerLabel. 0 when neither is usable.
 */
export function effectivePassengerCount(stated: number | null | undefined, rows: number | null | undefined): number {
  const s = typeof stated === 'number' && Number.isFinite(stated) && stated > 0 ? stated : 0
  const r = typeof rows === 'number' && Number.isFinite(rows) && rows > 0 ? rows : 0
  return Math.max(s, r)
}

export function passengerCountLabel(n: number): string {
  return n === 1 ? '1 passenger' : `${n} passengers`
}

/** '{N} passengers, {M} named.' when more people travel than rows carry a name; else null. */
export function countMismatchLabel(count: number, named: number): string | null {
  return count > named ? `${count} passengers, ${named} named.` : null
}

// ─── Seat limit (D-03) ──────────────────────────────────────────────────────────────────────────

export const OVER_CAPACITY_LABEL = 'Over seat limit'

/** GNet booking whose passenger count exceeds the seats of the live vehicle class. */
export function isOverCapacity(input: {
  bookingSource: Maybe
  vehicleClass: Maybe
  passengerCount: number | null | undefined
}): boolean {
  if (!isGnet(input.bookingSource)) return false
  const config = VEHICLE_CONFIG.find(v => v.key === input.vehicleClass)
  if (!config) return false
  const count = input.passengerCount
  if (typeof count !== 'number' || !Number.isFinite(count)) return false
  return count > config.maxPassengers
}

export function overCapacityHelper(passengerCount: number, vehicleClass: string): string {
  const label = VEHICLE_CLASS_LABELS[vehicleClass] ?? vehicleClass
  const seats = VEHICLE_CONFIG.find(v => v.key === vehicleClass)?.maxPassengers
  const seatText = seats === undefined ? '?' : String(seats)
  return `More passengers than seats: ${passengerCount} passengers, ${label} seats ${seatText}. The reservation is accepted. Change the class or decline it by hand.`
}

// ─── Booked duration (D-14, RECV-07) ────────────────────────────────────────────────────────────

/** '45 min', '2 h', '2 h 30 min' from exactly the stored minutes; null for none or non-positive. */
export function formatBookedDuration(minutes: number | null | undefined): string | null {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) return null
  const total = Math.round(minutes)
  if (total <= 0) return null
  if (total < 60) return `${total} min`
  const h = Math.floor(total / 60)
  const m = total % 60
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

/** 'Priced as 3 h.' only when the booked minutes are not a whole number of hours. */
export function pricedAsHelper(input: {
  bookedMinutes: number | null | undefined
  hours: number | null | undefined
}): string | null {
  const { bookedMinutes, hours } = input
  if (typeof bookedMinutes !== 'number' || !Number.isFinite(bookedMinutes) || bookedMinutes <= 0) return null
  if (typeof hours !== 'number' || !Number.isFinite(hours) || hours <= 0) return null
  if (Math.round(bookedMinutes) % 60 === 0) return null
  return `Priced as ${hours} h.`
}

// ─── Airport line (D-15) ────────────────────────────────────────────────────────────────────────

/** 'PRG · LH 1234'. Airline code '00' reads 'FBO'. Each missing piece is skipped with its separator. */
export function airportLine(input: {
  airportIata: Maybe
  airlineCode: Maybe
  flightNumber: Maybe
}): string | null {
  const iata = clean(input.airportIata)
  const rawAirline = clean(input.airlineCode)
  const airline = rawAirline === '00' ? 'FBO' : rawAirline
  const flight = clean(input.flightNumber)
  const group = [airline, flight].filter(Boolean).join(' ')
  if (iata && group) return `${iata} \u00b7 ${group}`
  return iata || group || null
}

// ─── Notes (NOTE-01) ────────────────────────────────────────────────────────────────────────────

/**
 * Scopes of booking_notes. Kept as a local runtime array (this module is client-safe and built
 * in parallel with lib/gnet-reservation-content.ts); plan 96-07's contract test cross-checks it
 * against NOTE_SCOPES.
 */
export const DISPLAY_NOTE_SCOPES = [
  'trip',
  'pickup',
  'dropoff',
  'stop',
  'name_sign',
  'driver',
  'affiliate',
  'other',
] as const
export type DisplayNoteScope = (typeof DISPLAY_NOTE_SCOPES)[number]

export function noteCaption(
  scope: DisplayNoteScope,
  stopPosition: number | null | undefined,
  audience: 'office' | 'driver',
  context?: string | null,
): string {
  switch (scope) {
    case 'trip':
      return 'Trip note'
    case 'pickup':
      return 'Pickup note'
    case 'dropoff':
      return 'Drop-off note'
    case 'stop':
      return typeof stopPosition === 'number' ? `Stop ${stopPosition} note` : 'Stop note'
    case 'name_sign':
      return 'Name sign'
    case 'driver':
      return 'Driver note'
    case 'affiliate':
      return 'Affiliate note'
    case 'other':
    default:
      // The context is office information; the driver never sees it.
      if (audience === 'driver') return 'Other note'
      return `Other note (${clean(context) || 'no context'})`
  }
}

/** Display order of notes; name_sign is not a note row (it sits in the passengers block). */
export const NOTE_DISPLAY_ORDER = ['trip', 'pickup', 'dropoff', 'stop', 'driver', 'other', 'affiliate'] as const

type SortableNote = {
  scope: string
  stop_position?: number | null
  stopPosition?: number | null
}

/** Stable sort into NOTE_DISPLAY_ORDER, stops by position; scopes outside the order go last. */
export function sortNotesForDisplay<T extends SortableNote>(notes: ReadonlyArray<T>): T[] {
  const rank = (n: T): number => {
    const i = (NOTE_DISPLAY_ORDER as ReadonlyArray<string>).indexOf(n.scope)
    return i === -1 ? NOTE_DISPLAY_ORDER.length : i
  }
  const position = (n: T): number => n.stop_position ?? n.stopPosition ?? 0
  return notes
    .map((note, index) => ({ note, index }))
    .sort((a, b) => {
      const byScope = rank(a.note) - rank(b.note)
      if (byScope !== 0) return byScope
      if (a.note.scope === 'stop') {
        const byPos = position(a.note) - position(b.note)
        if (byPos !== 0) return byPos
      }
      return a.index - b.index
    })
    .map(x => x.note)
}
