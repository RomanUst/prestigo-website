/**
 * Phase 97: the vocabulary of the GNet status push, in one place.
 *
 * Pure, no I/O, no Next or server imports: importable from client components, the push engine,
 * the admin routes and the tests alike. Shared by the engine, the admin routes, the admin
 * screens and the SQL parity test (plan 97-04): the code lists in migration 111 must equal the
 * lists below.
 */

import { BOOKING_STATUS_LABELS } from '@/lib/booking-status'

/** The seven codes of the forward chain, in order. */
export const GNET_CHAIN_CODES = [
  'CONFIRMED',
  'ASSIGNED',
  'EN_ROUTE',
  'ON_LOCATION',
  'PASSENGER_ON_BOARD',
  'COMPLETE',
  'CLOSE',
] as const

/** Codes after which GNet accepts nothing more on the reservation. */
export const GNET_TERMINAL_CODES = ['CANCEL', 'REJECT', 'NO_SHOW', 'CLOSE'] as const

/** Every code a push can carry: the chain, then the three exits off the chain. */
export const GNET_PUSH_CODES = [...GNET_CHAIN_CODES, 'CANCEL', 'REJECT', 'NO_SHOW'] as const

export type GnetPushCode = (typeof GNET_PUSH_CODES)[number]

/** Position in the chain (CONFIRMED 1 .. CLOSE 7); null for a code off the chain. */
export function gnetChainRank(code: string): number | null {
  const i = (GNET_CHAIN_CODES as readonly string[]).indexOf(code)
  return i === -1 ? null : i + 1
}

export function isGnetChainCode(code: unknown): code is (typeof GNET_CHAIN_CODES)[number] {
  return typeof code === 'string' && (GNET_CHAIN_CODES as readonly string[]).includes(code)
}

export function isGnetTerminalCode(code: unknown): code is (typeof GNET_TERMINAL_CODES)[number] {
  return typeof code === 'string' && (GNET_TERMINAL_CODES as readonly string[]).includes(code)
}

/** The agreed price travels with the chain codes only; CANCEL, REJECT and NO_SHOW carry none. */
export function isGnetPriceBearing(code: string): boolean {
  return isGnetChainCode(code)
}

/** A failed push is retried by the engine this many times, then waits for the office. */
export const GNET_PUSH_MAX_AUTO_RETRIES = 5
/** Delay between two automatic retries of the same message. */
export const GNET_PUSH_RETRY_SECONDS = 60
/**
 * How long a claimed ledger row is ours before another worker may take it. It must cover the longest possible send,
 * GNET_STATUS_PUSH_MAX_MS in lib/gnet-client.ts (102 s), plus the Supabase reads of the send context:
 * tests/gnet-push-state.test.ts pins lease >= worst case + 30 s. It only decides when a crashed send may be claimed
 * again; the retry cadence is GNET_PUSH_RETRY_SECONDS (D-10), and a result of a send whose lease did run out is
 * ignored by the database (migration 112, p_lease_until).
 */
export const GNET_PUSH_LEASE_SECONDS = 150
/** Pause between two messages of one reservation, so GNet sees them in order. */
export const GNET_PUSH_SEND_GAP_MS = 1000
/**
 * The watchdog looks for stuck rows this often.
 * Paired value: the same 60 seconds is written as `interval '60 seconds'` in gnet_push_plan (migration 112) and in
 * gnet_push_manual_resend (migration 111). Change them together.
 */
export const GNET_PUSH_WATCHDOG_SECONDS = 60
/** Sign-in failures are alerted at most once per this window. */
export const GNET_AUTH_ALERT_WINDOW_SECONDS = 3600
/** Every price on the wire names its currency explicitly (D-18). */
export const GNET_PRICE_CURRENCY = 'EUR'

/** Reasons the office can pick when it declines a reservation (D-02). */
export const DECLINE_REASON_CODES = [
  'no_vehicle',
  'outside_area',
  'class_unavailable',
  'too_late',
  'other',
] as const

export type GnetDeclineReason = (typeof DECLINE_REASON_CODES)[number]

/** What the partner reads: one English phrase per reason. */
export const DECLINE_REASONS: Record<GnetDeclineReason, string> = {
  no_vehicle: 'We have no vehicle available for the requested time.',
  outside_area: 'The trip is outside our service area.',
  class_unavailable: 'The requested vehicle class is not available.',
  too_late: 'The reservation reached us too late to serve it.',
  other: 'We are unable to serve this reservation.',
}

/** What the office reads: one short label per reason. */
export const DECLINE_REASON_LABELS: Record<GnetDeclineReason, string> = {
  no_vehicle: 'No car available',
  outside_area: 'Outside our service area',
  class_unavailable: 'Requested class not available',
  too_late: 'Received too late',
  other: 'Other reason',
}

/** The office comment is cut to this many characters. */
export const DECLINE_COMMENT_MAX = 300

/**
 * Make the office comment safe to send as plain text: control characters out (CR, LF and tab
 * become one space first), runs of whitespace collapsed, trimmed, cut to DECLINE_COMMENT_MAX.
 * Anything that is not a string, or is empty afterwards, gives null.
 */
export function sanitizeDeclineComment(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const cleaned = raw
    .replace(/[\r\n\t]+/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, DECLINE_COMMENT_MAX)
    .trim()
  return cleaned === '' ? null : cleaned
}

/**
 * providerNote for a decline: the fixed phrase of the picked reason, then one space and the
 * office comment when there is one (D-02). The partner never gets a reason the office did not pick.
 */
export function declineProviderNote(code: GnetDeclineReason, comment: string | null): string {
  const phrase = DECLINE_REASONS[code]
  const note = sanitizeDeclineComment(comment)
  return note ? `${phrase} ${note}` : phrase
}

/** D-21: a corrected CLOSE is accepted for this many days after the exchange was closed by CLOSE (migration 114). */
export const CLOSE_CORRECTION_WINDOW_DAYS = 30

/**
 * What the admin screens read about the status exchange of one partner booking (plan 97-08). Built
 * server-side from the ledger (lib/gnet-booking-info.ts summarizeGnetPush), rendered by the booking
 * view, the list and the board. Plain data, client-safe.
 */
export interface GnetPushSummary {
  /** Highest chain code (CONFIRMED .. CLOSE) whose status row was delivered. */
  furthestDelivered: GnetPushCode | null
  /** The most recent delivery, any code. */
  lastDelivered: { code: GnetPushCode; at: string } | null
  /** The head open row when it is failed or exhausted. */
  failed: {
    code: GnetPushCode
    at: string | null
    error: string | null
    nextAttemptAt: string | null
    retriesLeft: number
    exhausted: boolean
  } | null
  /** GNet refused our CANCEL (D-19): the partner must cancel on their side. */
  refusedCancel: { at: string | null; error: string | null } | null
  /** Rows still to deliver: pending, sending, failed, exhausted, refused. */
  waiting: number
  /** The exchange is over (D-17). `code` can be PARTNER_CANCEL. */
  exchangeClosed: { code: string | null; at: string } | null
  declined: { reasonCode: GnetDeclineReason; comment: string | null; at: string } | null
  /** A completed trip whose exchange is still open: the office decides when to close it (D-13). */
  awaitingClose: boolean
  /** A CLOSE row that is not superseded exists. */
  closeRequested: boolean
  /** The total the Close trip dialog starts with (D-14). */
  closePrefillEur: number | null
  /**
   * waiting > 0 and either the exchange is open, or it was closed by CLOSE, the window is still open and every open row
   * is a CLOSE correction (D-21).
   */
  canResend: boolean
  /** D-21: the instant a corrected CLOSE can still be sent (exchange closed by CLOSE + 30 days); null when not closed by CLOSE. */
  correctableUntil: string | null
  /** D-21: the exchange was closed by CLOSE and now is before correctableUntil. */
  correctionOpen: boolean
}

// == Display helpers (plan 97-08): pure text and markers the admin screens share ===================================

// Own copy of the booking-status to chain-code map (lib/gnet-client.ts is server-side, this module is not). CANCEL,
// NO_SHOW and the pre-confirmation statuses are off the chain and have no entry.
const BOOKING_STATUS_TO_CHAIN_CODE: Record<string, (typeof GNET_CHAIN_CODES)[number]> = {
  confirmed: 'CONFIRMED',
  assigned: 'ASSIGNED',
  en_route: 'EN_ROUTE',
  on_location: 'ON_LOCATION',
  on_board: 'PASSENGER_ON_BOARD',
  completed: 'COMPLETE',
}

/**
 * D-05: 'Partner has <CODE>, we show <Status label>', only when the furthest delivered chain code is ahead of the
 * booking's own code. CLOSE is the office's closing step, not a trip step, so it never counts. Null when there is
 * nothing to say (partner level, behind, nothing delivered, or the booking status is off the chain).
 */
export function partnerVersusOursLine(furthestDelivered: string | null | undefined, bookingStatus: string): string | null {
  if (!furthestDelivered || furthestDelivered === 'CLOSE') return null
  const partnerRank = gnetChainRank(furthestDelivered)
  const ownCode = BOOKING_STATUS_TO_CHAIN_CODE[bookingStatus]
  const ownRank = ownCode ? gnetChainRank(ownCode) : null
  if (partnerRank === null || ownRank === null || partnerRank <= ownRank) return null
  const label = (BOOKING_STATUS_LABELS as Record<string, string>)[bookingStatus] ?? bookingStatus
  return `Partner has ${furthestDelivered}, we show ${label}`
}

function isoDate(iso: string): string {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? iso : new Date(t).toISOString().slice(0, 10)
}

/** D-17: the sentence for a closed exchange. The caller may pass its own date formatter (default: ISO date). */
export function exchangeClosedLine(
  closed: { code: string | null; at: string },
  formatDate: (iso: string) => string = isoDate,
): string {
  const prefix = 'Exchange with the partner is closed: '
  const date = formatDate(closed.at)
  return closed.code ? `${prefix}last code ${closed.code}, ${date}` : `${prefix}no code was sent, ${date}`
}

/** D-19: GNet refused our CANCEL; only the partner can end the trip now. */
export const REFUSED_CANCEL_TEXT = 'GNet refused the cancel. The partner must cancel the trip on their side.'

export type GnetPushMarkerKind = 'push_failed' | 'cancel_refused' | 'awaiting_close' | 'declined'

export const GNET_PUSH_MARKER_LABELS: Record<GnetPushMarkerKind, string> = {
  push_failed: 'GNet push failed',
  cancel_refused: 'GNet refused cancel',
  awaiting_close: 'Awaiting close',
  declined: 'Declined by us',
}

/** The list and board markers of one booking, in display order. No summary means no markers. */
export function gnetPushMarkers(push: GnetPushSummary | null | undefined): GnetPushMarkerKind[] {
  if (!push) return []
  const markers: GnetPushMarkerKind[] = []
  if (push.failed) markers.push('push_failed')
  if (push.refusedCancel) markers.push('cancel_refused')
  if (push.awaitingClose) markers.push('awaiting_close')
  if (push.declined) markers.push('declined')
  return markers
}
