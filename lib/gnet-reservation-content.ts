// Phase 96: pure mapper from one parsed GNet Farm In payload to the reservation content object that
// public.gnet_write_content (migration 109) stores. No I/O, no clock, no server imports.
// Every text is clamped by Unicode code points to the migration 106 CHECK limits, so the database never refuses it.

import type { GnetPayload } from '@/lib/gnet-farmin-schema'
import { isAirportLocation, parseCoordinates, type GnetLocationLike } from '@/lib/gnet-location'

/** Limits of migration 106 (and the clamps inside gnet_write_content); pinned to the SQL by the 96-07 contract test. */
export const CONTENT_LIMITS = {
  passengers: 50,
  phonesPerPassenger: 10,
  name: 100,
  email: 200,
  phone: 50,
  line: 500,
  city: 200,
  state: 200,
  postcode: 40,
  country: 100,
  airlineCode: 10,
  flightNumber: 20,
  landmark: 500,
  noteBody: 2000,
  context: 200,
  stops: 20,
  bookedMinutesMax: 10080,
} as const

/** What a booking row gets when the partner sent no passenger value; display honesty is plan 96-03. */
export const GNET_CLIENT_PLACEHOLDERS = {
  firstName: 'GNet',
  lastName: 'Partner',
  email: 'noreply@gnet.local',
  phone: 'unknown',
} as const

export type ContentPassenger = {
  first_name: string | null
  middle_name: string | null
  last_name: string | null
  email: string | null
  phone: string | null
  phones: string[]
}

/** The nine address parts shared by a leg (booking_location_parts) and a stop (booking_stops). */
export type ContentPartFields = {
  line: string | null
  city: string | null
  state: string | null
  postcode: string | null
  country: string | null
  airport_iata: string | null
  airline_code: string | null
  flight_number: string | null
  landmark: string | null
}

export type ContentPart = ContentPartFields & { role: 'pickup' | 'dropoff' }

export type ContentStop = ContentPartFields & {
  address: string | null
  lat: number | null
  lng: number | null
}

/** Scopes of booking_notes (migration 109 CHECK booking_notes_scope_check), in the order the CHECK lists them. */
export const NOTE_SCOPES = ['trip', 'pickup', 'dropoff', 'stop', 'name_sign', 'driver', 'affiliate', 'other'] as const
export type NoteScope = (typeof NOTE_SCOPES)[number]

export type ContentNote = {
  scope: NoteScope
  /** A json number 1..20 for scope stop, null for every other scope. */
  stop_position: number | null
  body: string
  visible_to_driver: boolean
  /** The GNet context(s) as sent, only for scope other (`no context` for an empty one). */
  context: string | null
}

export type ReservationContent = {
  passengers: ContentPassenger[]
  parts: ContentPart[]
  stops: ContentStop[]
  notes: ContentNote[]
  /** Exact booked minutes of an hourly hire, else null (D-14). */
  booked_minutes: number | null
}

type Rec = Record<string, unknown>

function asRecord(value: unknown): Rec | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : null
}

/** Same set as stripUnsafeText in lib/gnet-farmin-schema.ts: NUL and lone surrogates never reach the database. */
const UNSAFE_TEXT = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/**
 * Text as stored: non-strings give null; NUL and lone surrogates removed; CRLF and CR become LF; ends trimmed;
 * clamped to `max` Unicode code points (a surrogate pair is never split); '' gives null.
 * No case folding, no normalisation, no inner whitespace collapse.
 */
export function clampText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = value.replace(UNSAFE_TEXT, '').replace(/\r\n?/g, '\n').trim()
  if (text === '') return null
  const points = Array.from(text)
  const clamped = points.length > max ? points.slice(0, max).join('').trim() : text
  return clamped === '' ? null : clamped
}

function phonesOf(passenger: Rec): string[] {
  const candidates: unknown[] = [passenger.phoneNumber]
  if (Array.isArray(passenger.phones)) {
    for (const item of passenger.phones) {
      const row = asRecord(item)
      candidates.push(row ? row.number : typeof item === 'string' ? item : undefined)
    }
  }
  const phones: string[] = []
  for (const candidate of candidates) {
    const phone = clampText(candidate, CONTENT_LIMITS.phone)
    if (phone === null || phones.includes(phone)) continue
    phones.push(phone)
    if (phones.length >= CONTENT_LIMITS.phonesPerPassenger) break
  }
  return phones
}

function passengersOf(payload: GnetPayload): ContentPassenger[] {
  const list = Array.isArray(payload.passengers) ? payload.passengers : []
  const out: ContentPassenger[] = []
  for (const item of list.slice(0, CONTENT_LIMITS.passengers)) {
    const passenger = asRecord(item) ?? {}
    const phones = phonesOf(passenger)
    out.push({
      first_name: clampText(passenger.firstName, CONTENT_LIMITS.name),
      middle_name: clampText(passenger.middleName, CONTENT_LIMITS.name),
      last_name: clampText(passenger.lastName, CONTENT_LIMITS.name),
      email: clampText(passenger.email, CONTENT_LIMITS.email),
      phone: phones[0] ?? null,
      phones,
    })
  }
  return out
}

// ── Address parts and stops (RECV-05, D-12) ────────────────────────────────

/** ASCII-only upper-casing: 'driver ' and 'Driver' match DRIVER, a dotless i never turns into one. */
function asciiUpper(text: string): string {
  return text.replace(/[a-z]/g, (c) => c.toUpperCase())
}

const NO_PARTS: ContentPartFields = {
  line: null,
  city: null,
  state: null,
  postcode: null,
  country: null,
  airport_iata: null,
  airline_code: null,
  flight_number: null,
  landmark: null,
}

function partsOf(location: Rec): ContentPartFields {
  const airport = isAirportLocation(location as GnetLocationLike)
  const street = [clampText(location.address1, CONTENT_LIMITS.line), clampText(location.address2, CONTENT_LIMITS.line)]
    .filter((value): value is string => value !== null)
    .join(', ')
  // An airport leg's address is the IATA code, not a street line.
  const line = clampText(street, CONTENT_LIMITS.line) ?? (airport ? null : clampText(location.address, CONTENT_LIMITS.line))
  const iataCandidate = airport ? clampText(location.address, CONTENT_LIMITS.line) : null
  const iata = iataCandidate !== null ? asciiUpper(iataCandidate) : null
  const flight = asRecord(location.flightInfo)
  return {
    line,
    city: clampText(location.city, CONTENT_LIMITS.city),
    state: clampText(location.state, CONTENT_LIMITS.state),
    postcode: clampText(location.zipCode, CONTENT_LIMITS.postcode),
    country: clampText(location.country, CONTENT_LIMITS.country),
    airport_iata: iata !== null && /^[A-Z]{3}$/.test(iata) ? iata : null,
    airline_code: clampText(flight?.airlineCode, CONTENT_LIMITS.airlineCode),
    flight_number: clampText(flight?.flightNumber, CONTENT_LIMITS.flightNumber),
    landmark: clampText(location.landmark, CONTENT_LIMITS.landmark),
  }
}

function hasAnyPart(parts: ContentPartFields): boolean {
  return (Object.keys(NO_PARTS) as Array<keyof ContentPartFields>).some((key) => parts[key] !== null)
}

function legPartsOf(payload: GnetPayload): ContentPart[] {
  const locations = asRecord(payload.locations) ?? {}
  const out: ContentPart[] = []
  for (const [role, key] of [['pickup', 'pickup'], ['dropoff', 'dropOff']] as const) {
    const location = asRecord(locations[key])
    if (!location) continue
    const parts = partsOf(location)
    if (hasAnyPart(parts)) out.push({ role, ...parts })
  }
  return out
}

function stopsOf(payload: GnetPayload): ContentStop[] {
  const locations = asRecord(payload.locations) ?? {}
  const list = Array.isArray(locations.stops) ? locations.stops : []
  // Array order is the order sent; stopNumber is ignored (RESEARCH A3).
  return list.slice(0, CONTENT_LIMITS.stops).map((item) => {
    const stop = asRecord(item) ?? {}
    const point = parseCoordinates(stop as GnetLocationLike)
    return {
      address: clampText(stop.address, CONTENT_LIMITS.line) ?? clampText(stop.landmark, CONTENT_LIMITS.landmark),
      lat: point?.lat ?? null,
      lng: point?.lng ?? null,
      ...partsOf(stop),
    }
  })
}

/**
 * Exact minutes of an hourly hire (D-14): only for runType HOURLY, a positive totalTripDuration truncated to an
 * integer and capped at 10080; zero, negative or non-numeric gives null. The price keeps using whole hours.
 */
export function bookedMinutesOf(payload: GnetPayload): number | null {
  if (typeof payload.runType !== 'string' || payload.runType.toUpperCase() !== 'HOURLY') return null
  const minutes = Math.trunc(Number(payload.totalTripDuration))
  if (!Number.isFinite(minutes) || minutes < 1) return null
  return Math.min(minutes, CONTENT_LIMITS.bookedMinutesMax)
}

// ── Notes (NOTE-01, D-09, D-10) ────────────────────────────────────────────

/**
 * Which scope a partner note context belongs to, and whether the driver sees it by default.
 * DRIVER -> driver (visible), AFFILIATE -> affiliate (hidden, the database forces it), anything else or empty ->
 * other (hidden until the office switches it on).
 */
export function noteScopeOf(context: unknown): { scope: 'driver' | 'affiliate' | 'other'; visible: boolean } {
  const key = typeof context === 'string' ? asciiUpper(context.trim()) : ''
  if (key === 'DRIVER') return { scope: 'driver', visible: true }
  if (key === 'AFFILIATE') return { scope: 'affiliate', visible: false }
  return { scope: 'other', visible: false }
}

const NOTE_PART_MAX = 10_000

/**
 * GNet `meetAndGreet` of a leg, as the driver and the office read it. GNet sends the text 'True' (meet the passenger
 * inside) or 'False' (curbside); a missing or any other value is no instruction and gives null.
 */
export function meetAndGreetLine(value: unknown, leg: 'pickup' | 'dropoff'): string | null {
  const key = typeof value === 'boolean' ? asciiUpper(String(value)) : typeof value === 'string' ? asciiUpper(value.trim()) : ''
  if (key === 'TRUE') {
    return leg === 'pickup'
      ? 'Meet & greet: yes. Meet the passenger inside (arrivals hall or baggage claim) with the name sign.'
      : 'Meet & greet: yes. Walk the passenger inside at the drop-off.'
  }
  if (key === 'FALSE') {
    return leg === 'pickup'
      ? 'Meet & greet: no. Curbside pickup, wait with the car.'
      : 'Meet & greet: no. Curbside drop-off.'
  }
  return null
}

const NAME_SIGN_URL_MAX = 500

/** The partner's ready-made name sign (`namesignURL`): one http(s) address without spaces, else null. */
export function nameSignUrlLine(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const url = value.trim()
  if (url.length > NAME_SIGN_URL_MAX || !/^https?:\/\/[^\s<>"']+$/i.test(url)) return null
  return `Name sign file from the partner: ${url}`
}

/** Scopes the partner's text is visible to the driver by default; the office can switch all but name_sign off. */
const VISIBLE_SCOPES: ReadonlySet<NoteScope> = new Set(['trip', 'pickup', 'dropoff', 'stop', 'driver', 'name_sign'])

function notesOf(payload: GnetPayload): ContentNote[] {
  const locations = asRecord(payload.locations) ?? {}
  const pickup = asRecord(locations.pickup)
  const dropOff = asRecord(locations.dropOff)
  const stops = Array.isArray(locations.stops) ? locations.stops.slice(0, CONTENT_LIMITS.stops) : []

  const trip: string[] = []
  const pickupNotes: string[] = []
  const dropoffNotes: string[] = []
  const stopNotes: string[][] = stops.map(() => [])
  const nameSign: string[] = []
  const driver: string[] = []
  const affiliate: string[] = []
  const other: string[] = []
  const otherContexts: string[] = []

  const add = (bucket: string[], raw: unknown) => {
    const text = clampText(raw, NOTE_PART_MAX)
    if (text !== null) bucket.push(text)
  }

  add(trip, payload.specialInstructions)
  // The fixed lines come first so a long partner text can never push them past the note limit.
  add(pickupNotes, meetAndGreetLine(pickup?.meetAndGreet, 'pickup'))
  add(pickupNotes, nameSignUrlLine(payload.namesignURL))
  add(pickupNotes, pickup?.specialInstructions)
  add(dropoffNotes, meetAndGreetLine(dropOff?.meetAndGreet, 'dropoff'))
  add(dropoffNotes, dropOff?.specialInstructions)
  stops.forEach((stop, i) => add(stopNotes[i], asRecord(stop)?.specialInstructions))

  for (const item of Array.isArray(payload.notes) ? payload.notes : []) {
    const note = asRecord(item)
    if (!note) continue
    const message = clampText(note.message, NOTE_PART_MAX)
    if (message === null) continue
    const { scope } = noteScopeOf(note.context)
    if (scope === 'driver') driver.push(message)
    else if (scope === 'affiliate') affiliate.push(message)
    else {
      other.push(message)
      const context = clampText(note.context, CONTENT_LIMITS.context) ?? 'no context'
      if (!otherContexts.includes(context)) otherContexts.push(context)
    }
  }

  const passengers = Array.isArray(payload.passengers) ? payload.passengers : []
  for (const item of passengers) add(driver, asRecord(item)?.commentsForDriver)
  for (const item of passengers) add(other, asRecord(item)?.commentsForDispatcher)

  add(nameSign, payload.namesignInstructions)

  const out: ContentNote[] = []
  const push = (scope: NoteScope, parts: string[], stopPosition: number | null = null, context: string | null = null) => {
    const body = clampText(parts.join('\n'), CONTENT_LIMITS.noteBody)
    if (body === null) return
    out.push({
      scope,
      stop_position: stopPosition,
      body,
      visible_to_driver: VISIBLE_SCOPES.has(scope),
      context,
    })
  }
  push('trip', trip)
  push('pickup', pickupNotes)
  push('dropoff', dropoffNotes)
  stopNotes.forEach((parts, i) => push('stop', parts, i + 1))
  push('driver', driver)
  push('affiliate', affiliate)
  push('other', other, null, clampText(otherContexts.join(', '), CONTENT_LIMITS.context))
  push('name_sign', nameSign)
  return out
}

/** Pure: one parsed Farm In payload in, the content object of the 96-01 contract out. */
export function buildReservationContent(payload: GnetPayload): ReservationContent {
  return {
    passengers: passengersOf(payload),
    parts: legPartsOf(payload),
    stops: stopsOf(payload),
    notes: notesOf(payload),
    booked_minutes: bookedMinutesOf(payload),
  }
}

/** The bookings.client_* columns: the lead (first) passenger, each missing value replaced by its placeholder. */
export function leadPassengerColumns(content: Pick<ReservationContent, 'passengers'>): {
  client_first_name: string
  client_last_name: string
  client_email: string
  client_phone: string
} {
  const lead = content.passengers[0]
  return {
    client_first_name: lead?.first_name ?? GNET_CLIENT_PLACEHOLDERS.firstName,
    client_last_name: lead?.last_name ?? GNET_CLIENT_PLACEHOLDERS.lastName,
    client_email: lead?.email ?? GNET_CLIENT_PLACEHOLDERS.email,
    client_phone: lead?.phone ?? GNET_CLIENT_PLACEHOLDERS.phone,
  }
}
