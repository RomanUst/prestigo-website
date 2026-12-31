import { NextResponse, after } from 'next/server'
import { alertDriverOfCancel } from '@/lib/driver-alerts/events'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { logEmail } from '@/lib/email-log'
import { sendStatusConfirmedEmail, sendStatusCancelledEmail, sendPostTripEmail } from '@/lib/email'
import { scheduleQStashReminder } from '@/lib/qstash'
import { deactivateBookingPaymentLink } from '@/lib/stripe-payment-links'
import { PENDING_PARTNER_CANCEL_MESSAGE, VALID_TRANSITIONS, isPendingPartnerReservation } from '@/lib/booking-transitions'
import { pushGnetForTransition } from '@/lib/gnet-push'
import { isPartnerBooking } from '@/lib/booking-status'
import { isTestBooking } from '@/lib/gnet-test-flag'
import { emitBookingCompleted } from '@/lib/booking-events'
import { buildPolicyBlockHtml } from '@/lib/payments/emails/policy-block'

/**
 * The one writer of bookings.status for admin-driven transitions
 * (Phase 87 D-01, PAYF-02). Server-only: imported by API routes, no auth of
 * its own — every caller authenticates before calling (admin session, driver
 * trip token, or a system job).
 *
 * Plan 87-01 extracted the admin PATCH status branch behaviour-preservingly;
 * plan 87-03 turned the write into a compare-and-set: bookings.status changes
 * only through the advance_booking_status RPC (migration 084) with
 * p_from = the status this service validated, so exactly one of two racing
 * writers is applied and the loser gets a 'conflict' result with the winner's
 * status and runs no side effect. The driver route (87-08) reuses this
 * unchanged; keep the names.
 */

export type StatusActor =
  | { type: 'admin'; id: string | null }
  | { type: 'driver'; id: string }
  | { type: 'system'; id: string }

/**
 * Which side effects follow a successful write.
 *  - 'full':         admin PATCH — stale payment-link clear + deactivate, flag-gated
 *                    deduped status email, 2 h QStash reminder on confirmed, GNet push
 *  - 'cancel-route': the admin cancel route — no side effect here; the route calls scheduleCancelRouteEmail
 *                    once the money step has succeeded, so the email can say what happened to the money
 *  - 'assign-route': the admin assign route — GNet push only
 *  - 'payment-engine': the card-on-file webhook / tick confirming a booking in place (Phase 88) —
 *                    no side effect at all; the payment engine sends its own ledger-keyed emails
 */
export type StatusSideEffectProfile = 'full' | 'cancel-route' | 'assign-route' | 'payment-engine'

export interface AdvanceBookingStatusInput {
  bookingId: string
  to: string
  actor: StatusActor
  /** 'admin_patch' | 'admin_cancel' | 'admin_assign' | 'driver_trip' | 'admin_no_show' */
  source: string
  profile: StatusSideEffectProfile
  /**
   * A row the caller already read. When present the service skips its own
   * select (keeps the cancel / assign call order identical to today).
   */
  current?: Record<string, unknown>
  /**
   * The status the caller believes the booking has (the admin UI sends it as
   * expected_status). When present and different from the stored status the
   * service returns 'conflict' without calling the RPC.
   */
  expectedFrom?: string
  patch?: {
    operator_notes?: string
    driver_price_czk?: number | null
    driver_id?: string
  }
}

export type AdvanceBookingStatusResult =
  | {
      ok: true
      applied: true
      previous: string
      current: string
      booking: Record<string, unknown>
    }
  | {
      ok: false
      // 'conflict': the stored status is not the one this change was validated against
      code: 'not_found' | 'invalid_transition' | 'conflict' | 'db_error' | 'price_required'
      message: string
      currentStatus?: string
    }

/** PostgREST's answer of .single() when no row matches. */
const NO_ROW_CODE = 'PGRST116'

type StatusEmailInput = Parameters<typeof sendStatusConfirmedEmail>[0]

export async function advanceBookingStatus(
  input: AdvanceBookingStatusInput,
): Promise<AdvanceBookingStatusResult> {
  const { bookingId, to, profile, patch } = input
  const supabase = createSupabaseServiceClient()

  let current = input.current
  if (!current) {
    const { data, error: fetchError } = await supabase
      .from('bookings')
      .select('*')
      .eq('id', bookingId)
      .single()

    // Only "no such row" is not_found. A read that failed says nothing about the booking, so it is db_error: a caller that
    // keeps its answer (the driver app) must not take a moment without a database for a final no.
    if (fetchError && fetchError.code !== NO_ROW_CODE) {
      return { ok: false, code: 'db_error', message: 'DB read failed' }
    }
    if (!data) {
      return { ok: false, code: 'not_found', message: 'Booking not found' }
    }
    current = data as Record<string, unknown>
  }

  const previousStatus = current.status as string

  // Stale-view guard (PAYF-02): the caller saw another status than the stored one.
  if (input.expectedFrom !== undefined && input.expectedFrom !== previousStatus) {
    return {
      ok: false,
      code: 'conflict',
      message: 'status_conflict',
      currentStatus: previousStatus,
    }
  }

  const allowed = VALID_TRANSITIONS[previousStatus] ?? []
  if (!allowed.includes(to)) {
    return {
      ok: false,
      code: 'invalid_transition',
      message: `Cannot transition from '${previousStatus}' to '${to}'`,
    }
  }

  // F-37: a partner (GNet) reservation that is still pending is refused with a reason through the decline route, which
  // tells GNet REJECT. Cancelling it here would tell the partner CANCEL for a trip that was never taken. This is the
  // single status writer, so the refusal holds for the admin PATCH, the cancel route and every later caller; it runs
  // before the RPC and any side effect. The decline route and the partner's own cancel use their own database
  // functions and are not affected.
  if (
    to === 'cancelled' &&
    isPendingPartnerReservation({ status: previousStatus, booking_source: current.booking_source as string | null })
  ) {
    return { ok: false, code: 'invalid_transition', message: PENDING_PARTNER_CANCEL_MESSAGE }
  }

  // D-16 / FI-12: a partner (GNet) booking never reaches CONFIRMED without a price, because CONFIRMED is
  // pushed to GNet. A computed amount_eur > 0 or an office-entered agreed_amount_eur > 0 is enough. This is
  // the single status writer, so the gate holds for every profile; it runs before the RPC and any side effect.
  if (to === 'confirmed' && isPartnerBooking(current as { booking_source?: string | null })) {
    if (!(Number(current.amount_eur) > 0)) {
      const { data: gnetRow, error: gnetReadError } = await supabase
        .from('gnet_bookings')
        .select('agreed_amount_eur')
        .eq('booking_id', bookingId)
        .maybeSingle()
      if (gnetReadError) {
        return { ok: false, code: 'db_error', message: 'DB read failed' }
      }
      const agreed = Number((gnetRow as { agreed_amount_eur?: unknown } | null)?.agreed_amount_eur)
      if (!(agreed > 0)) {
        return {
          ok: false,
          code: 'price_required',
          message: 'A partner booking needs a price before it can be confirmed',
        }
      }
    }
  }

  // Build the RPC patch key-by-key (mass-assignment guard; the RPC re-checks the
  // same allowlist: operator_notes, driver_price_czk, driver_id, clear_payment_link).
  const rpcPatch: Record<string, unknown> = {}
  if (profile === 'assign-route' && patch?.driver_id !== undefined) rpcPatch.driver_id = patch.driver_id
  if (profile === 'full') {
    if (patch?.operator_notes !== undefined) rpcPatch.operator_notes = patch.operator_notes
    if (patch?.driver_price_czk !== undefined) rpcPatch.driver_price_czk = patch.driver_price_czk
  }

  // CR-02: a manual transition to a terminal state (confirmed/cancelled) makes any
  // live payment link stale — the booking has left the payable state by a path other
  // than the link itself. Clear the link fields now and deactivate it in Stripe after
  // the row is updated, so a client can no longer pay a forgotten link.
  let staleLinkIdOnStatus: string | null = null
  if (
    profile === 'full' &&
    current.payment_link_id &&
    previousStatus !== to &&
    (to === 'confirmed' || to === 'cancelled')
  ) {
    staleLinkIdOnStatus = current.payment_link_id as string
    rpcPatch.clear_payment_link = true
  }

  // Compare-and-set: UPDATE ... WHERE id AND status = p_from inside one transaction;
  // the status-log trigger records the actor. Applied false = someone else moved the
  // booking first.
  const { data: rpcData, error: rpcError } = await supabase.rpc('advance_booking_status', {
    p_booking_id: bookingId,
    p_from: previousStatus,
    p_to: to,
    p_actor_type: input.actor.type,
    p_actor_id: input.actor.id ?? null,
    p_source: input.source,
    p_patch: rpcPatch,
  })

  const rpcResult = rpcData as
    | { applied?: boolean; current_status?: string | null; booking?: Record<string, unknown> | null }
    | null
    | undefined

  if (rpcError || !rpcResult || typeof rpcResult.applied !== 'boolean') {
    return { ok: false, code: 'db_error', message: 'DB update failed' }
  }

  if (!rpcResult.applied) {
    if (!rpcResult.current_status) {
      return { ok: false, code: 'not_found', message: 'Booking not found' }
    }
    return {
      ok: false,
      code: 'conflict',
      message: 'status_conflict',
      currentStatus: rpcResult.current_status,
    }
  }

  // The RPC row is authoritative (completed_at included); side effects below keep
  // using the pre-read row exactly as before.
  const booking = { ...current, ...(rpcResult.booking ?? {}) }
  const result: AdvanceBookingStatusResult = {
    ok: true,
    applied: true,
    previous: previousStatus,
    current: to,
    booking,
  }

  // D-06: exactly one completion event, only for the compare-and-set that applied the
  // move to 'completed', whoever the actor is (admin PATCH or driver). It records and
  // returns the fact; no money action here (Phase 88 consumes it, see booking-events.ts).
  if (to === 'completed') {
    const completedAt = (booking.completed_at as string | null | undefined) ?? null
    const partner = isPartnerBooking(booking as { booking_source?: string | null })
    after(() =>
      emitBookingCompleted({
        bookingId,
        completedAt,
        partner,
        actorType: input.actor.type,
        source: input.source,
      }),
    )
  }

  // 'cancel-route': no side effect at all (today's cancel route sends no email,
  // deactivates no link and pushes nothing to GNet). 'payment-engine' (Phase 88) is the same: the
  // card-flow webhook sends its own exactly-once emails, reminder and GA4 event.
  if (profile === 'cancel-route' || profile === 'payment-engine') return result

  // 'assign-route': the GNet push only. Scheduled last so the caller's next query
  // keeps its place in the call order.
  if (profile === 'assign-route') {
    if (current.booking_source === 'gnet' && previousStatus !== to) {
      after(() =>
        pushGnetForTransition({
          bookingId,
          bookingSource: current.booking_source as string | null,
          status: to,
          amountEur: current.amount_eur,
          logTag: '[assign:gnet-push]',
        }),
      )
    }
    return result
  }

  // ── profile 'full' ──

  // Phase 106: a booking without money is cancelled here and not by the cancel engine. The driver who accepted it hears
  // about it on the phone.
  if (to === 'cancelled' && previousStatus !== to) after(() => alertDriverOfCancel(supabase, bookingId))

  // CR-02: deactivate the now-cleared Stripe link (fire-and-forget; failure never
  // blocks the transition — the webhook's stale-capture alert remains the backstop).
  if (staleLinkIdOnStatus) {
    const staleId = staleLinkIdOnStatus
    after(() => deactivateBookingPaymentLink(staleId).catch(err =>
      console.error('[admin/bookings.PATCH] payment-link deactivate (status):', err)
    ))
  }

  // D-11: Only fire email when status actually changed. Partner (GNet) passengers are the
  // partner's clients: their address is the partner's or a noreply@gnet.local placeholder, so
  // no confirmed / cancelled / post-trip email goes to them (WR-03).
  // Phase 104 (O-7): nor to the client of any test booking. Only is_test stored as true counts.
  if (
    previousStatus !== to &&
    !isPartnerBooking(current as { booking_source?: string | null }) &&
    !isTestBooking(current)
  ) {
    // D-12: Check notification_flags from pricing_globals
    const { data: flagsRow } = await supabase
      .from('pricing_globals')
      .select('notification_flags')
      .eq('id', 1)
      .single()

    const flags = flagsRow?.notification_flags as Record<string, boolean> | null

    const statusToFlagKey: Record<string, string> = {
      confirmed: 'confirmed',
      cancelled: 'cancelled',
      completed: 'completed',
    }
    const flagKey = statusToFlagKey[to]

    // If flags is null, treat as all-enabled (per D-12)
    const isEnabled = !flags || flags[flagKey] !== false

    if (flagKey && isEnabled) {
      // D-15: logEmail BEFORE Resend — dedup gate
      const shouldSend = await logEmail({
        bookingId: current.id as string,
        emailType: `booking_${to}`,
        recipient: current.client_email as string,
      })

      if (shouldSend) {
        const emailBooking = current as unknown as StatusEmailInput
        // Use after() so Vercel serverless runtime keeps the promise alive
        // past the response return — void fn() was being killed on response.
        if (to === 'confirmed') {
          // Phase 89 CANC-02: box and Manage button for a booking that stored a policy ('' otherwise, mail unchanged).
          after(() => buildPolicyBlockHtml(current).catch(() => '')
            .then(policyBlockHtml => sendStatusConfirmedEmail(policyBlockHtml ? { ...emailBooking, policyBlockHtml } : emailBooking))
            .catch(err => console.error('[booking-notify] confirmed:', err))
          )
        } else if (to === 'cancelled') {
          after(() => sendStatusCancelledEmail(emailBooking).catch(err =>
            console.error('[booking-notify] cancelled:', err)
          ))
        } else if (to === 'completed') {
          after(() => sendPostTripEmail(emailBooking).catch(err =>
            console.error('[booking-notify] post-trip:', err)
          ))
        }
      }
    }
  }

  // Phase 41 D-01: Schedule 2h QStash reminder on transition to confirmed
  if (previousStatus !== to && to === 'confirmed') {
    if (current.pickup_utc) {
      const bookingIdForReminder = current.id as string
      const pickupMs = new Date(current.pickup_utc as string).getTime()
      after(() => scheduleQStashReminder(bookingIdForReminder, pickupMs))
    }
  }

  // Phase 50 — GNet status push (STATUS-01..04). Fire-and-forget per D-04;
  // guarded by booking_source per D-03; mapping per D-01 (inside the helper).
  if (current.booking_source === 'gnet' && previousStatus !== to) {
    after(() =>
      pushGnetForTransition({
        bookingId: current.id as string,
        bookingSource: current.booking_source as string | null,
        status: to,
        amountEur: current.amount_eur,
        logTag: '[gnet-status-push]',
      }),
    )
  }

  return result
}

/**
 * Maps a failed result to the admin HTTP response; null when the result is ok.
 */
export function advanceResultToResponse(
  result: AdvanceBookingStatusResult,
): NextResponse | null {
  if (result.ok) return null
  switch (result.code) {
    case 'not_found':
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
    case 'invalid_transition':
      return NextResponse.json({ error: result.message }, { status: 422 })
    case 'conflict':
      return NextResponse.json(
        { error: 'status_conflict', currentStatus: result.currentStatus },
        { status: 409 },
      )
    case 'price_required':
      return NextResponse.json({ error: 'price_required' }, { status: 422 })
    case 'db_error':
      return NextResponse.json({ error: 'DB update failed' }, { status: 500 })
  }
}

/**
 * Which cancelled email the client gets (Phase 89, D-03, D-05, D-20, UI-SPEC 8.2) and what happened to the money:
 *   free         the client cancelled in time (or an operator cancelled for the client in time)
 *   by_prestigo  Prestigo cancelled: always free, the apology wording
 *   late         the free period was over: a person decides about a fee, nothing is charged yet
 */
export interface CancelNotice {
  variant: 'free' | 'by_prestigo' | 'late'
  /** Hold released, payment refunded, or nothing was taken. */
  moneyOutcome: 'released' | 'refunded' | 'none'
  /** Minor units refunded when moneyOutcome is 'refunded' (in the booking's money currency). */
  refundMinor?: number
  /** Late only: the fee the case proposes (minor units); the sender falls back to the booking's stored policy. */
  feeMinor?: number
  /** Late only: the end of the free period (epoch ms); the sender falls back to the booking's stored policy. */
  freeUntilMs?: number | null
}

/**
 * The client's cancelled email for the cancel orchestrator, once the status change applied (and, on a free cancel,
 * after its refund or release succeeded). Rendered through the payment email renderer in the booking's language and
 * delivered once per ledger key `email:cancelled:<bookingId>`. The notification flag `cancelled` still silences it, and
 * partner passengers get none. An `unpaid` row is an abandoned checkout the client never completed, so it gets none
 * either. Phase 104 (O-7): the client of a test booking gets none; the row handed in must carry is_test. Never throws
 * into the caller: the cancel stands.
 */
export function scheduleCancelRouteEmail(
  booking: Record<string, unknown>,
  previousStatus: string,
  notice: CancelNotice,
): void {
  const recipient = booking.client_email
  if (typeof recipient !== 'string' || !recipient) return
  if (previousStatus === 'unpaid' || isPartnerBooking(booking as { booking_source?: string | null })) return
  if (isTestBooking(booking)) return

  after(async () => {
    try {
      const { data: flagsRow } = await createSupabaseServiceClient()
        .from('pricing_globals')
        .select('notification_flags')
        .eq('id', 1)
        .single()
      const flags = flagsRow?.notification_flags as Record<string, boolean> | null
      if (flags && flags.cancelled === false) return

      // Loaded when needed: the renderer pulls in the message catalogs, which the other status paths never use.
      const { sendPaymentEmail } = await import('@/lib/payments/emails/send')
      await sendPaymentEmail({
        kind: 'cancelled',
        variant: notice.variant,
        booking,
        eventKey: `email:cancelled:${String(booking.id)}`,
        moneyOutcome: notice.moneyOutcome,
        ...(notice.refundMinor !== undefined ? { refundMinor: notice.refundMinor } : {}),
        ...(notice.feeMinor !== undefined ? { feeMinor: notice.feeMinor } : {}),
        ...(typeof notice.freeUntilMs === 'number' ? { freeUntil: notice.freeUntilMs } : {}),
      })
    } catch (err) {
      console.error('[booking-notify] cancelled:', err)
    }
  })
}
