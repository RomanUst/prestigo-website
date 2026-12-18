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
