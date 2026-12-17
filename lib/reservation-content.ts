import { createSupabaseServiceClient } from '@/lib/supabase'
import { pickupInstantMs } from '@/lib/prague-date'
import {
  airportLine,
  clientNameDisplay,
  clientPhoneDisplay,
  isPhoneWindowOpen,
  passengerDisplayName,
  phoneUnlockLabel,
  sortNotesForDisplay,
} from '@/lib/reservation-display'

/**
 * Phase 96 (RECV-04, RECV-05, NOTE-02): the single read path of reservation content.
 *
 * Server only. booking_passengers, booking_location_parts and booking_notes are deny-all tables (migration 106); these
 * loaders use the service client, which bypasses RLS, so the filters in this file are the ONLY access control:
 *
 *  - the DRIVER loader decides here, where the data is loaded, whether passenger phone numbers may leave the server
 *    (D-05: from pickup minus one hour). Before that the `phones` key is omitted, not emptied. It also keeps the
 *    office-only notes (affiliate, switched off, unrecognised context) and the GNet office lines out of the result;
 *  - the OFFICE loaders (admin list, calendar) return everything, with the per-note switch state.
 *
 * It lives in lib/ and NOT in lib/driver-cabinet on purpose: tests/driver-cabinet-security.test.ts forbids client
 * contact columns inside lib/driver-cabinet, and this module is shared by the trip sheet, the cabinet and the accept
 * page. Service clients are created inside each function, never at module load. Errors and logs carry booking ids and
 * fixed codes only, never a name, a phone number or a note text.
 */

// --- Types --------------------------------------------------------------------------------------------------------

export interface LocationPartsView {
  line: string | null
  city: string | null
  state: string | null
  postcode: string | null
  country: string | null
  airportIata: string | null
  airlineCode: string | null
  flightNumber: string | null
  landmark: string | null
}

export interface DriverPassenger {
  name: string | null
  /** Present only from pickup minus one hour; the key does not exist before that (D-05). */
  phones?: string[]
}

export type DriverNoteScope = 'trip' | 'pickup' | 'dropoff' | 'stop' | 'driver' | 'other'

export type DriverReservationView =
  | {
      ok: true
      isPartner: boolean
      passengers: DriverPassenger[]
      /** True when any passenger has a number, whether or not the window is open. */
      hasPhones: boolean
      /** Prague HH:MM when the numbers unlock; null when open, when there is no number or the pickup is unknown. */
      phonesUnlockAt: string | null
      nameSign: string | null
      passengerCount: number
      notes: Array<{ scope: DriverNoteScope; stopPosition: number | null; body: string }>
      airport: { pickup: string | null; dropoff: string | null }
      bookedMinutes: number | null
    }
  | { ok: false }

// --- Shared helpers -----------------------------------------------------------------------------------------------

/** Ids per `in` filter, so a long list never builds an oversized request URL. */
const ID_CHUNK = 200

type Row = Record<string, unknown>

/** A database or shape failure with a fixed code; its message never carries content. */
class ContentReadError extends Error {
  constructor(public readonly code: string) {
    super('reservation content read failed')
  }
}

const textOrNull = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)
const intOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** Phone numbers of one passenger: the jsonb array of strings, de-duplicated; the single column is the fallback. */
function collectPhones(raw: Row, bookingSource: string | null): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const add = (value: unknown) => {
    if (typeof value !== 'string') return
    const shown = clientPhoneDisplay({ phone: value, bookingSource })
    if (shown.missing) return
    if (seen.has(shown.text)) return
    seen.add(shown.text)
    out.push(shown.text)
  }
  if (Array.isArray(raw.phones)) for (const p of raw.phones) add(p)
  if (out.length === 0) add(raw.phone)
  return out
}

const NOTE_SCOPES_FOR_DRIVER: ReadonlySet<string> = new Set(['trip', 'pickup', 'dropoff', 'stop', 'driver', 'other'])

// --- Driver loader ------------------------------------------------------------------------------------------------

/**
 * Everything a driver surface may show about the people, the notes and the airport legs of one booking. The pickup
 * instant is computed here from the booking row, never taken from the caller, so a surface cannot open the phone
 * window early. Any read failure returns { ok: false } (fail closed: no phone, no note).
 */
export async function loadDriverReservationContent(input: {
  bookingId: string
  nowMs: number
}): Promise<DriverReservationView> {
  const { bookingId, nowMs } = input
  try {
    const supabase = createSupabaseServiceClient()

    // special_requests is deliberately not in this list: a GNet booking never reads it (its text can carry office-only
    // lines); a site booking reads it in a second query below.
    const bookingRes = await supabase
      .from('bookings')
      .select(
        'booking_source, pickup_utc, pickup_date, pickup_time, passengers, booked_minutes, client_first_name, client_last_name, client_phone',
      )
      .eq('id', bookingId)
      .maybeSingle()
    if (bookingRes.error || !bookingRes.data) throw new ContentReadError(bookingRes.error ? 'booking_read' : 'booking_missing')
    const booking = bookingRes.data as Row

    const bookingSource = typeof booking.booking_source === 'string' ? booking.booking_source : null
    const isPartner = bookingSource === 'gnet'

    const pickupMs = pickupInstantMs({
      pickup_utc: typeof booking.pickup_utc === 'string' ? booking.pickup_utc : null,
      pickup_date: typeof booking.pickup_date === 'string' ? booking.pickup_date : '',
      pickup_time: typeof booking.pickup_time === 'string' ? booking.pickup_time : '',
    })
    const open = isPhoneWindowOpen(pickupMs, nowMs)

    let passengerRows: Row[] = []
    let noteRows: Row[] = []
    let partRows: Row[] = []
    let siteRequest: string | null = null

    if (isPartner) {
      const passengersRes = await supabase
        .from('booking_passengers')
        .select('position, first_name, middle_name, last_name, phone, phones')
        .eq('booking_id', bookingId)
        .order('position', { ascending: true })
      if (passengersRes.error) throw new ContentReadError('passengers_read')
      passengerRows = (passengersRes.data ?? []) as Row[]

      const notesRes = await supabase
        .from('booking_notes')
        .select('scope, stop_position, body, visible_to_driver')
        .eq('booking_id', bookingId)
        .eq('visible_to_driver', true)
        .neq('scope', 'affiliate')
      if (notesRes.error) throw new ContentReadError('notes_read')
      noteRows = (notesRes.data ?? []) as Row[]

      const partsRes = await supabase
        .from('booking_location_parts')
        .select('role, airport_iata, airline_code, flight_number')
        .eq('booking_id', bookingId)
      if (partsRes.error) throw new ContentReadError('parts_read')
      partRows = (partsRes.data ?? []) as Row[]
    } else {
      const requestRes = await supabase.from('bookings').select('special_requests').eq('id', bookingId).maybeSingle()
      if (requestRes.error) throw new ContentReadError('request_read')
      siteRequest = textOrNull((requestRes.data as Row | null)?.special_requests)
    }

    // Passengers: the list when the partner sent one, else the lead client columns read through the placeholder rules.
    const passengers: DriverPassenger[] = []
    if (passengerRows.length > 0) {
      for (const row of passengerRows) {
        const name = passengerDisplayName({
          firstName: textOrNull(row.first_name),
          middleName: textOrNull(row.middle_name),
          lastName: textOrNull(row.last_name),
        })
        const passenger: DriverPassenger = { name }
        if (open) passenger.phones = collectPhones(row, bookingSource)
        passengers.push(passenger)
      }
    } else {
      const shownName = clientNameDisplay({
        firstName: textOrNull(booking.client_first_name),
        lastName: textOrNull(booking.client_last_name),
        bookingSource,
      })
      const passenger: DriverPassenger = { name: shownName.missing ? null : shownName.text }
      if (open) passenger.phones = collectPhones({ phone: booking.client_phone }, bookingSource)
      passengers.push(passenger)
    }

    // hasPhones looks at the stored numbers, independent of the gate, so the surface can say "appears at HH:MM".
    let hasPhones = false
    if (open) {
      hasPhones = passengers.some((p) => (p.phones?.length ?? 0) > 0)
    } else if (passengerRows.length > 0) {
      hasPhones = passengerRows.some((row) => collectPhones(row, bookingSource).length > 0)
    } else {
      hasPhones = collectPhones({ phone: booking.client_phone }, bookingSource).length > 0
    }

    // Notes: filtered in the query and again here, then an explicit three-key literal (never a spread row).
    let nameSign: string | null = null
    const driverNotes: Array<{ scope: DriverNoteScope; stopPosition: number | null; body: string }> = []
    const kept: Row[] = []
    for (const row of noteRows) {
      if (row.visible_to_driver !== true) continue
      const scope = typeof row.scope === 'string' ? row.scope : ''
      if (scope === 'affiliate') continue
      const body = textOrNull(row.body)
      if (!body) continue
      if (scope === 'name_sign') {
        if (nameSign === null) nameSign = body
        continue
      }
      if (!NOTE_SCOPES_FOR_DRIVER.has(scope)) continue
      kept.push({ scope, stop_position: intOrNull(row.stop_position), body })
    }
    for (const row of sortNotesForDisplay(kept as Array<Row & { scope: string; stop_position: number | null }>)) {
      driverNotes.push({
        scope: row.scope as DriverNoteScope,
        stopPosition: intOrNull(row.stop_position),
        body: String(row.body),
      })
    }
    if (!isPartner && siteRequest) driverNotes.push({ scope: 'trip', stopPosition: null, body: siteRequest })

    const airportFor = (role: 'pickup' | 'dropoff'): string | null => {
      const part = partRows.find((p) => p.role === role)
      if (!part) return null
      return airportLine({
        airportIata: textOrNull(part.airport_iata),
        airlineCode: textOrNull(part.airline_code),
        flightNumber: textOrNull(part.flight_number),
      })
    }

    const bookedCount = intOrNull(booking.passengers)
    const passengerCount = bookedCount !== null && bookedCount > 0 ? bookedCount : passengers.length

    return {
      ok: true,
      isPartner,
      passengers,
      hasPhones,
      phonesUnlockAt: !open && hasPhones ? phoneUnlockLabel(pickupMs) : null,
      nameSign,
      passengerCount,
      notes: driverNotes,
      airport: { pickup: airportFor('pickup'), dropoff: airportFor('dropoff') },
      bookedMinutes: intOrNull(booking.booked_minutes),
    }
  } catch (err) {
    const code = err instanceof ContentReadError ? err.code : 'unexpected'
    console.error(`[reservation-content] driver load failed booking=${bookingId} code=${code}`)
    return { ok: false }
  }
}
