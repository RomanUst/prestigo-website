/**
 * Phase 97: the vocabulary of the GNet status push, in one place.
 *
 * Pure, no I/O, no Next or server imports: importable from client components, the push engine,
 * the admin routes and the tests alike. Shared by the engine, the admin routes, the admin
 * screens and the SQL parity test (plan 97-04): the code lists in migration 111 must equal the
 * lists below.
 */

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
/** How long a claimed ledger row is ours before another worker may take it. */
export const GNET_PUSH_LEASE_SECONDS = 45
/** Pause between two messages of one reservation, so GNet sees them in order. */
export const GNET_PUSH_SEND_GAP_MS = 1000
/** The watchdog looks for stuck rows this often. */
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
  /** waiting > 0 and the exchange is open. */
  canResend: boolean
}
