import { createSupabaseServiceClient } from '@/lib/supabase'
import {
  pushGnetStatus,
  prestigoToGnetStatus,
  type GnetChauffeur,
  type GnetPushDetails,
  type GnetVehicle,
} from '@/lib/gnet-client'

type SvcClient = ReturnType<typeof createSupabaseServiceClient>

// Fleet model per own vehicle class; which GNet types map to which class lives in the gnet_vehicle_types table.
const MODEL_BY_CLASS: Record<string, string> = {
  business: 'E-Class',
  first_class: 'S-Class',
  business_van: 'V-Class',
}

// The whole fleet is black.
const FLEET_COLOUR = 'Black'

// drivers.vehicle_info is free text; it is sent as the plate only when it looks like one.
const PLATE_RE = /^[A-Z0-9][A-Z0-9 -]{3,11}$/i

/**
 * Driver and vehicle for the push, read fresh so a just-assigned driver is included.
 * Best effort: any failure returns what is known and the status still goes out.
 */
async function loadPushDetails(
  svc: SvcClient,
  bookingId: string,
  gnetRow: { transaction_id?: string | null; raw_payload?: unknown },
): Promise<GnetPushDetails> {
  const details: GnetPushDetails = { transactionId: gnetRow.transaction_id ?? null }
  try {
    const { data: booking } = await svc
      .from('bookings')
      .select('booking_reference, vehicle_class, driver_id')
      .eq('id', bookingId)
      .maybeSingle()
    if (!booking) return details
    details.providerResNo = (booking.booking_reference as string | null) ?? null

    const vehicle: GnetVehicle = {}
    const gnetType = (gnetRow.raw_payload as { preferredVehicleType?: unknown } | null)?.preferredVehicleType
    if (typeof gnetType === 'string' && gnetType) vehicle.vehicleType = gnetType
    const model = MODEL_BY_CLASS[booking.vehicle_class as string]
    if (model) {
      vehicle.make = 'Mercedes-Benz'
      vehicle.model = model
      vehicle.vColor = FLEET_COLOUR
    }

    if (booking.driver_id) {
      const { data: driver } = await svc
        .from('drivers')
        .select('id, name, phone, vehicle_info')
        .eq('id', booking.driver_id as string)
        .maybeSingle()
      if (driver) {
        const [firstName, ...rest] = String(driver.name ?? '').trim().split(/\s+/)
        const chauffeur: GnetChauffeur = { chauffeurId: String(driver.id) }
        if (firstName) chauffeur.firstName = firstName
        if (rest.length) chauffeur.lastName = rest.join(' ')
        if (driver.phone) chauffeur.phoneNumber = String(driver.phone)
        details.chauffeur = chauffeur
        const info = typeof driver.vehicle_info === 'string' ? driver.vehicle_info.trim() : ''
        if (info && PLATE_RE.test(info)) vehicle.plateNo = info
        // Vehicle goes out together with the driver, never before one is assigned.
        if (Object.keys(vehicle).length) details.vehicle = vehicle
      }
    }
  } catch {
    // keep what we have
  }
  return details
}

/**
 * Single GNet status push (Phase 87 D-04). Before this helper the same block
 * existed twice: the admin PATCH status branch and the driver-assign route.
 *
 * Fire-and-forget by contract: the caller schedules it inside after(), and it
 * never throws into the request — a failed push is logged and recorded on
 * gnet_bookings (last_push_error), never surfaced to the admin (STATUS-02).
 *
 * Idempotent per status (D-04, DRV-05): claim-then-push. One conditional
 * update of gnet_bookings sets last_push_status = X, last_push_error = null,
 * last_pushed_at = now WHERE booking_id = id AND (last_push_status IS NULL OR
 * last_push_status <> X OR last_push_error IS NOT NULL), and GNet is called
 * only when that update claimed a row. A repeat of the same status after a
 * success claims nothing and sends nothing; after a failure (error set,
 * status kept at X) the next call claims again and retries.
 *
 * Delivery semantics: at-most-once per status across a crash. The claim
 * commits before the GNet call, so a process that dies between the claim and
 * the recorded outcome leaves last_push_status = X with last_push_error null
 * and that status is never retried (the booking's next status still reaches
 * GNet). The reverse order (push, then record) would duplicate on retry,
 * which D-04 forbids.
 *
 * X comes only from the fixed prestigoToGnetStatus map, so the or-filter
 * string never contains user input.
 *
 * Returns without any query when the booking is not a GNet booking or the
 * Prestigo status has no GNet equivalent (prestigoToGnetStatus returns null).
 *
 * logTag keeps today's two console prefixes: '[gnet-status-push]' for the
 * status service, '[assign:gnet-push]' for the assign route.
 */
export async function pushGnetForTransition(input: {
  bookingId: string
  bookingSource: string | null
  status: string
  amountEur: unknown
  logTag: string
  /**
   * 'status' (default): a status transition. 'update': a driver or agreed-price change; the current
   * status goes out again even when it was already pushed. Plan 97-04 makes 'update' repeat the
   * furthest code GNet already has (D-08, D-21).
   */
  kind?: 'status' | 'update'
}): Promise<void> {
  const { bookingId, bookingSource, status, amountEur, logTag, kind = 'status' } = input
  const force = kind === 'update'

  if (bookingSource !== 'gnet') return
  const gnetStatus = prestigoToGnetStatus(status)
  if (!gnetStatus) return

  try {
    // D-05: use the service client inside after() — the session client may be gone
    const svcSupabase = createSupabaseServiceClient()

    const nowIso = new Date().toISOString()
    const claimBase = svcSupabase
      .from('gnet_bookings')
      .update({ last_push_status: gnetStatus, last_push_error: null, last_pushed_at: nowIso })
      .eq('booking_id', bookingId)
    const claim = force
      ? claimBase
      : claimBase.or(`last_push_status.is.null,last_push_status.neq.${gnetStatus},last_push_error.not.is.null`)
    const { data: claimed, error: claimErr } = await claim.select(
      'id, gnet_res_no, transaction_id, raw_payload, agreed_amount_eur',
    )

    if (claimErr) {
      console.error(`${logTag} claim failed`, { bookingId, gnetStatus, error: claimErr.message })
      return
    }

    const gnetRow = claimed?.[0]
    if (!gnetRow) {
      // Nothing claimed: either already pushed (silent) or no row at all (log).
      const { data: existing } = await svcSupabase
        .from('gnet_bookings')
        .select('id')
        .eq('booking_id', bookingId)
        .maybeSingle()
      if (!existing) {
        // booking_source === 'gnet' but no gnet_bookings row — log and exit
        console.error(`${logTag} no gnet_bookings row for`, bookingId)
      }
      return
    }

    // STATUS-01: push the mapped status
    try {
      // The price is the one agreed with the partner: it goes out from CONFIRMED on,
      // never with a cancellation (the farm-in reply carries no price either).
      // The office's agreed figure (with cents) wins over the booking's whole-number amount.
      const agreed = Number((gnetRow as { agreed_amount_eur?: unknown }).agreed_amount_eur)
      const amount = Number.isFinite(agreed) && agreed > 0 ? agreed : Number(amountEur)
      const totalAmount =
        gnetStatus !== 'CANCEL' && gnetStatus !== 'NO_SHOW' && Number.isFinite(amount) && amount > 0 ? amount.toFixed(2) : null
      const details = await loadPushDetails(svcSupabase, bookingId, gnetRow)
      await pushGnetStatus(gnetRow.gnet_res_no, gnetStatus, totalAmount, details)
      // GNet closes a finished trip with a separate CLOSE carrying the final charge:
      // one all-inclusive line, so the lines add up to the total.
      if (gnetStatus === 'COMPLETE') {
        const fees = totalAmount
          ? [{ type: 'CHARGE', code: 'base', description: 'Transfer, all inclusive', fee: totalAmount, currency: 'EUR' }]
          : null
        await pushGnetStatus(gnetRow.gnet_res_no, 'CLOSE', totalAmount, { ...details, fees })
      }
    } catch (err) {
      // STATUS-02: never block admin — swallow, log and record the error.
      // last_push_status stays X (STATUS-03) so the next call retries.
      const pushError = err instanceof Error ? err.message : String(err)
      console.error(`${logTag} failed`, {
        bookingId,
        gnetResNo: gnetRow.gnet_res_no,
        gnetStatus,
        error: pushError,
      })
      const { error: auditErr } = await svcSupabase
        .from('gnet_bookings')
        .update({ last_push_error: pushError })
        .eq('id', gnetRow.id)
      if (auditErr) {
        console.error(`${logTag} audit update failed`, {
          bookingId,
          gnetResNo: gnetRow.gnet_res_no,
          error: auditErr.message,
        })
      }
    }
  } catch (err) {
    // Never block the caller
    console.error(`${logTag} unexpected error`, {
      bookingId,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}
