/**
 * Canonical booking status transition map.
 * Used by the API route (assign/route.ts) and the UI (BookingsTable).
 *
 * API uses VALID_TRANSITIONS directly.
 * UI uses UI_TRANSITIONS which omits direct-to-completed shortcuts for
 * confirmed and assigned (those are intentionally hidden from the admin
 * dropdown — completion flows through en_route / on_location steps).
 *
 * The key set is parity-tested against BOOKING_STATUSES (lib/booking-status.ts) by
 * tests/booking-status.test.ts, and the keys with an empty array are the terminal statuses
 * (TERMINAL_BOOKING_STATUSES). Phase 87 (D-08/D-09): on_location can move on to on_board or
 * no_show, on_board completes or cancels, and no_show is terminal.
 */

export const VALID_TRANSITIONS: Record<string, string[]> = {
  unpaid:      ['confirmed', 'cancelled'],
  pending:     ['confirmed', 'cancelled'],
  confirmed:   ['assigned', 'completed', 'cancelled'],
  assigned:    ['en_route', 'cancelled', 'completed'],
  en_route:    ['on_location', 'cancelled', 'completed'],
  on_location: ['completed', 'cancelled', 'on_board', 'no_show'],
  on_board:    ['completed', 'cancelled'],
  completed:   [],
  cancelled:   [],
  no_show:     [],
}

/**
 * A partner (GNet) reservation that the office has not answered yet. It is refused with a reason through the
 * decline route (GNet is told REJECT), never cancelled: a cancel would tell the partner CANCEL for a trip that was
 * never taken. The server refuses the move (lib/booking-status-service.ts, lib/payments/cancel.ts); the screens
 * hide it with uiTransitionsFor below.
 */
export function isPendingPartnerReservation(b: { status: string; booking_source?: string | null }): boolean {
  return b.status === 'pending' && b.booking_source === 'gnet'
}

/** The message the server gives when a pending partner reservation is asked to be cancelled. */
export const PENDING_PARTNER_CANCEL_MESSAGE = 'A pending partner reservation is declined with a reason, not cancelled'

// UI subset: omit direct-to-completed shortcuts for confirmed / assigned
// so the admin is guided through the natural flow (en_route → on_location → completed).
export const UI_TRANSITIONS: Record<string, string[]> = {
  ...VALID_TRANSITIONS,
  confirmed: ['assigned', 'cancelled'],
  assigned:  ['en_route', 'cancelled'],
}

/**
 * The statuses a screen may offer for this booking: UI_TRANSITIONS, without 'cancelled' for a partner reservation
 * that is still pending (it is declined with a reason instead). Every status menu reads this, never the map itself.
 */
export function uiTransitionsFor(b: { status: string; booking_source?: string | null }): string[] {
  const targets = UI_TRANSITIONS[b.status] ?? []
  return isPendingPartnerReservation(b) ? targets.filter((s) => s !== 'cancelled') : targets
}
