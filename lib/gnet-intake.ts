/**
 * Phase 95 (plan 95-12): the database side of the GNet Farm In NEW path.
 * Server module. It must stay light: no static import of lib/email, pricing or Google code,
 * so the webhook answers fast (Pitfall 9). Nothing here logs a passenger, account or address.
 *
 *  - lookupReplay  answers a repeated NEW from the stored booking (replay-first, RECV-01)
 *  - runIntake     one gnet_intake_new call: partner, booking, gnet row and price job in one transaction
 *  - intakeSuccess the one success reply GNet receives for a NEW (unpriced, RECV-02)
 *  - findBookingForCancel  CANCEL lookup that waits on the intake's advisory lock (RECV-01)
 */
import type { createSupabaseServiceClient } from '@/lib/supabase'

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>

export type ReplayLookup =
  | { ok: true; hit: { bookingId: string; bookingReference: string; status: string | null } | null }
  | { ok: false }

/**
 * The booking already stored for this GNet transaction id, if any. The id is matched exactly as sent.
 * `{ ok: false }` means the lookup itself failed (not "no booking"): the caller must not create one.
 */
export async function lookupReplay(supabase: ServiceClient, transactionId: string): Promise<ReplayLookup> {
  try {
    const { data, error } = await supabase
      .from('gnet_bookings')
      .select('booking_id, bookings(booking_reference, status)')
      .eq('transaction_id', transactionId)
      .maybeSingle()
    if (error) {
      console.error(`[gnet-farmin] replay lookup failed code=${error.code ?? 'unknown'}`)
      return { ok: false }
    }
    if (!data) return { ok: true, hit: null }

    const row = data as { booking_id?: unknown; bookings?: unknown }
    // PostgREST embeds the parent row as an object; tolerate a one-element array as well.
    const parent = Array.isArray(row.bookings) ? row.bookings[0] : row.bookings
    const reference = (parent as { booking_reference?: unknown } | null | undefined)?.booking_reference
    if (typeof row.booking_id !== 'string' || typeof reference !== 'string' || reference === '') {
      console.error('[gnet-farmin] replay lookup returned an unreadable row')
      return { ok: false }
    }
    const status = (parent as { status?: unknown } | null | undefined)?.status
    return {
      ok: true,
      hit: { bookingId: row.booking_id, bookingReference: reference, status: typeof status === 'string' ? status : null },
    }
  } catch {
    console.error('[gnet-farmin] replay lookup threw')
    return { ok: false }
  }
}

/** Mirrors the parameters of gnet_intake_new (migration 105). */
export interface IntakeInput {
  transactionId: string
  gnetResNo: string
  bookingReference: string
  /** Keys read by the function: trip_type, hours, passengers, luggage, flight_number, special_requests,
   *  pickup_date, pickup_time, origin_address, destination_address, client_first_name, client_last_name,
   *  client_email, client_phone. No price, distance, status or class: the function sets those. */
  booking: Record<string, unknown>
  rawPayload: unknown
  /** Already trimmed; empty string selects the service record. At most 100 characters, no line break. */
  accountNumber: string
  accountName: string
  requesterId: string | null
  requestedType: string
  mappedClass: string
  mappingExact: boolean
  pickupTz: string
  pickupTzSource: string
}

export type IntakeResult =
  | { status: 'created'; bookingId: string; bookingReference: string; partnerId: string | null; partnerCreated: boolean }
  | { status: 'duplicate'; bookingId: string; bookingReference: string; bookingStatus: string | null }
  | { status: 'res_no_conflict' }
  | { status: 'error' }

/** One gnet_intake_new call. Never throws; a malformed answer counts as an error, never as success. */
export async function runIntake(supabase: ServiceClient, input: IntakeInput): Promise<IntakeResult> {
  try {
    const { data, error } = await supabase.rpc('gnet_intake_new', {
      p_transaction_id: input.transactionId,
      p_gnet_res_no: input.gnetResNo,
      p_booking_reference: input.bookingReference,
      p_booking: input.booking,
      p_raw_payload: input.rawPayload,
      p_account_number: input.accountNumber,
      p_account_name: input.accountName,
      p_requester_id: input.requesterId,
      p_requested_type: input.requestedType,
      p_mapped_class: input.mappedClass,
      p_mapping_exact: input.mappingExact,
      p_pickup_tz: input.pickupTz,
      p_pickup_tz_source: input.pickupTzSource,
    })
    if (error) {
      console.error(`[gnet-farmin] intake rpc failed code=${error.code ?? 'unknown'}`)
      return { status: 'error' }
    }

    const result = data as {
      status?: unknown
      booking_id?: unknown
      booking_reference?: unknown
      booking_status?: unknown
      partner_id?: unknown
      partner_created?: unknown
    } | null
    const status = result?.status
    if (status === 'res_no_conflict') return { status: 'res_no_conflict' }
    if (
      (status === 'created' || status === 'duplicate') &&
      typeof result?.booking_id === 'string' &&
      typeof result?.booking_reference === 'string' &&
      result.booking_reference !== ''
    ) {
      if (status === 'duplicate') {
        return {
          status: 'duplicate',
          bookingId: result.booking_id,
          bookingReference: result.booking_reference,
          // Present from migration 108 on; null when the function predates it.
          bookingStatus: typeof result.booking_status === 'string' ? result.booking_status : null,
        }
      }
      return {
        status: 'created',
        bookingId: result.booking_id,
        bookingReference: result.booking_reference,
        partnerId: typeof result.partner_id === 'string' ? result.partner_id : null,
        partnerCreated: result.partner_created === true,
      }
    }
    console.error('[gnet-farmin] intake rpc answered an unexpected shape')
    return { status: 'error' }
  } catch {
    console.error('[gnet-farmin] intake rpc threw')
    return { status: 'error' }
  }
}

/** GNet's unpriced success reply keeps the totalAmount key with an empty string; the price follows with CONFIRMED. */
export function intakeSuccess(reservationId: string, transactionId: string): Response {
  return Response.json(
    { success: true, reservationId, totalAmount: '', transactionId },
    { status: 200 },
  )
}

/** A booking in one of these states is over: a repeated NEW is not answered as if it were still booked (WR-03). */
const CLOSED_BOOKING_STATUSES = new Set(['cancelled', 'completed', 'no_show'])
export function isClosedBookingStatus(status: string | null | undefined): boolean {
  return typeof status === 'string' && CLOSED_BOOKING_STATUSES.has(status)
}

export type CancelLookup = { ok: true; bookingId: string | null } | { ok: false }

/**
 * The booking behind a GNet transaction id for a CANCEL, through gnet_find_booking. The function takes the same
 * advisory lock as gnet_intake_new, so a CANCEL that arrives while the matching NEW is still committing waits for it
 * and finds the booking instead of answering "No matching reservation" (a lost reply makes GNet retry fast).
 * `{ ok: true, bookingId: null }` means no booking exists; `{ ok: false }` means the lookup itself failed.
 */
export async function findBookingForCancel(supabase: ServiceClient, transactionId: string): Promise<CancelLookup> {
  try {
    const { data, error } = await supabase.rpc('gnet_find_booking', { p_transaction_id: transactionId })
    if (error) {
      console.error(`[gnet-farmin] cancel lookup failed code=${error.code ?? 'unknown'}`)
      return { ok: false }
    }
    if (data === null || data === undefined) return { ok: true, bookingId: null }
    const bookingId = (data as { booking_id?: unknown }).booking_id
    if (typeof bookingId !== 'string' || bookingId === '') {
      console.error('[gnet-farmin] cancel lookup returned an unreadable row')
      return { ok: false }
    }
    return { ok: true, bookingId }
  } catch {
    console.error('[gnet-farmin] cancel lookup threw')
    return { ok: false }
  }
}
