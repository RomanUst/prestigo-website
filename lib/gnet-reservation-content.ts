// Phase 96: pure mapper from one parsed GNet Farm In payload to the reservation content object that
// public.gnet_write_content (migration 109) stores. No I/O, no clock, no server imports.
// Every text is clamped by Unicode code points to the migration 106 CHECK limits, so the database never refuses it.

import type { GnetPayload } from '@/lib/gnet-farmin-schema'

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
  notes: ContentNote[]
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

// ── Notes (NOTE-01, D-09, D-10) ────────────────────────────────────────────

/** ASCII-only upper-casing: 'driver ' and 'Driver' match DRIVER, a dotless i never turns into one. */
function asciiUpper(text: string): string {
  return text.replace(/[a-z]/g, (c) => c.toUpperCase())
}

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
  add(pickupNotes, pickup?.specialInstructions)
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
    notes: notesOf(payload),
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
