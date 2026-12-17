// Phase 96: the single source of the reservation display rules.
//
// Pure and client-safe: no React, no Next, no Supabase. The admin panel, the dispatch board and
// list, the driver screens, the office calendar and the server loader all read these helpers, so
// they can never disagree on a string or on when a phone number may be shown (D-04, D-05).

import { formatPragueTime } from '@/lib/prague-calendar'

// ─── Phone window (D-05) ────────────────────────────────────────────────────────────────────────

/** A driver sees passenger phone numbers from one hour before pickup. */
export const PHONE_LEAD_MS = 60 * 60 * 1000

/**
 * True exactly when the pickup instant is known and now is at or past pickup minus one hour.
 * Fails closed: a missing or non-finite pickup never opens the window (T-96-08).
 */
export function isPhoneWindowOpen(pickupMs: number | null, nowMs: number): boolean {
  if (typeof pickupMs !== 'number' || !Number.isFinite(pickupMs)) return false
  if (!Number.isFinite(nowMs)) return false
  return nowMs >= pickupMs - PHONE_LEAD_MS
}

/** Prague wall clock HH:MM of pickup minus one hour; null when the pickup is unknown. */
export function phoneUnlockLabel(pickupMs: number | null): string | null {
  if (typeof pickupMs !== 'number' || !Number.isFinite(pickupMs)) return null
  return formatPragueTime(pickupMs - PHONE_LEAD_MS)
}

/** The one muted line shown instead of the numbers before the window opens. */
export function phoneHintText(unlockAt: string): string {
  return `Phone appears at ${unlockAt}, one hour before pickup.`
}

export const NO_PHONE_TEXT = 'No phone number was given. Contact the office.'
export const LOAD_FAILED_TEXT = 'Passenger details could not be loaded. Contact the office.'

// ─── Honest placeholders (D-04) ─────────────────────────────────────────────────────────────────

export const NAME_NOT_GIVEN = 'Name not given'
export const PHONE_NOT_GIVEN = 'Phone not given'
export const EMAIL_NOT_GIVEN = 'Email not given'
