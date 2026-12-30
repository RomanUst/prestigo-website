/**
 * The name sign of a booking (Backlog 999.15): the board the chauffeur holds up for the passenger.
 *
 * What it says, first that exists: the office's own text (bookings.name_sign_text), the partner's name sign of a
 * GNet reservation (booking_notes scope `name_sign`), the client's name.
 *
 * The sign link (driver_assignments.sign_token) is read-only: it shows the sign and nothing else, and only while
 * that assignment is the booking's current one and the booking is not completed, cancelled or a no-show.
 */

import { z } from 'zod'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { tripLinkViewState } from '@/lib/trip-token'
import { watchReads } from '@/lib/watch-reads'
import { clientNameDisplay } from '@/lib/reservation-display'

export const NAME_SIGN_MAX = 80

export type NameSignSource = 'office' | 'partner' | 'client'
export interface NameSign {
  text: string
  source: NameSignSource
}

/** One line of plain text: no control characters, single spaces, trimmed. Empty = no text. */
export function cleanNameSign(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function resolveNameSign(input: {
  officeText: unknown
  partnerSign: unknown
  firstName: unknown
  lastName: unknown
  bookingSource: unknown
}): NameSign | null {
  const office = cleanNameSign(input.officeText)
  if (office) return { text: office.slice(0, NAME_SIGN_MAX), source: 'office' }
  const partner = cleanNameSign(input.partnerSign)
  if (partner) return { text: partner, source: 'partner' }
  const name = clientNameDisplay({
    firstName: typeof input.firstName === 'string' ? input.firstName : null,
    lastName: typeof input.lastName === 'string' ? input.lastName : null,
    bookingSource: typeof input.bookingSource === 'string' ? input.bookingSource : null,
  })
  // An erased booking keeps '-' or nothing as the name: that is no sign.
  if (name.missing || !/[\p{L}\p{N}]/u.test(name.text)) return null
  return { text: name.text, source: 'client' }
}

type Supabase = ReturnType<typeof createSupabaseServiceClient>

interface SignBookingRow {
  id: string
  status: string
  driver_id: string | null
  booking_source: string | null
  client_first_name: string | null
  client_last_name: string | null
  name_sign_text: string | null
  anonymised_at: string | null
}

const BOOKING_COLUMNS = 'id, status, driver_id, booking_source, client_first_name, client_last_name, name_sign_text, anonymised_at'

async function partnerSignOf(supabase: Supabase, bookingId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('booking_notes')
    .select('body')
    .eq('booking_id', bookingId)
    .eq('scope', 'name_sign')
    .limit(1)
  if (error) throw new Error('notes_read_failed')
  const body = (data as Array<{ body: unknown }> | null)?.[0]?.body
  return typeof body === 'string' ? body : null
}

async function signOfBooking(supabase: Supabase, booking: SignBookingRow): Promise<NameSign | null> {
  if (booking.anonymised_at) return null
  return resolveNameSign({
    officeText: booking.name_sign_text,
    partnerSign: await partnerSignOf(supabase, booking.id),
    firstName: booking.client_first_name,
    lastName: booking.client_last_name,
    bookingSource: booking.booking_source,
  })
}

/**
 * The sign behind a sign link. Null for every reason alike (unknown or malformed link, another driver now, declined,
 * finished or cancelled booking, erased booking, a failed read): the page then shows one neutral message. `onReadFailure`
 * tells a caller that must know (the driver API) that it was a failed read.
 */
export async function loadNameSignByToken(token: string, onReadFailure?: () => void): Promise<NameSign | null> {
  if (!z.string().uuid().safeParse(token).success) return null
  try {
    const client = createSupabaseServiceClient()
    const supabase = onReadFailure ? watchReads(client, onReadFailure) : client
    const { data, error } = await supabase
      .from('driver_assignments')
      .select(`driver_id, status, bookings!inner(${BOOKING_COLUMNS})`)
      .eq('sign_token', token)
      .maybeSingle()
    if (error || !data) return null
    const row = data as unknown as { driver_id: string | null; status: string | null; bookings: SignBookingRow | SignBookingRow[] | null }
    const booking = Array.isArray(row.bookings) ? (row.bookings[0] ?? null) : row.bookings
    if (!booking || !row.driver_id) return null
    const state = tripLinkViewState({
      assignmentDriverId: row.driver_id,
      bookingDriverId: booking.driver_id,
      bookingStatus: booking.status,
      assignmentStatus: row.status,
    })
    if (state !== 'active') return null
    return await signOfBooking(supabase, booking)
  } catch {
    return null
  }
}

export interface OfficeNameSign {
  /** What the sign says now; null = nothing to show. */
  shown: NameSign | null
  /** The office's own text, '' when the default is used. */
  officeText: string
  /** What the sign says without the office's text; null = nothing. */
  defaultText: string | null
  editable: boolean
}

/** The sign of a booking for the office card. Null = no such booking. Throws on a failed read. */
export async function loadNameSignForOffice(supabase: Supabase, bookingId: string): Promise<OfficeNameSign | null> {
  const { data, error } = await supabase.from('bookings').select(BOOKING_COLUMNS).eq('id', bookingId).maybeSingle()
  if (error) throw new Error('booking_read_failed')
  if (!data) return null
  const booking = data as unknown as SignBookingRow
  const shown = await signOfBooking(supabase, booking)
  const fallback = booking.anonymised_at ? null : await signOfBooking(supabase, { ...booking, name_sign_text: null })
  return {
    shown,
    officeText: cleanNameSign(booking.name_sign_text),
    defaultText: fallback?.text ?? null,
    editable: !booking.anonymised_at,
  }
}
