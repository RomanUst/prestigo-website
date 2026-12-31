// Phase 104 plan 104-03 (API-02, API-07): the settings of the driver API.
//
// Server-only. The minimum app version is not in shared/: the app would bake it in (research, version signalling).

import { readEnv } from '@/lib/env'

/** O-1: an app session ends this long after its last use. */
export const APP_SESSION_IDLE_MS = 90 * 24 * 60 * 60 * 1000

/** A session is extended (one write) only when its last extension is older than this. */
export const APP_SESSION_TOUCH_MS = 60 * 60 * 1000

/**
 * The rate-limit keys a signed-in route may hand to requireAppDriver. Each one, and its '#session' twin, is in
 * LIMITS of lib/rate-limit.ts: a key that is not there allows everything (tests/driver-api-security.test.ts).
 */
export const DRIVER_API_LIMIT_KEYS = [
  '/api/driver/v1/read',
  '/api/driver/v1/offers/respond',
  '/api/driver/v1/trips/actions',
  '/api/driver/v1/trips/position',
  '/api/driver/v1/device',
  '/api/driver/v1/alerts/seen',
  '/api/driver/v1/help',
  '/api/driver/v1/account-deletion',
] as const

export type DriverApiLimitKey = (typeof DRIVER_API_LIMIT_KEYS)[number]

const VERSION = /^\d+\.\d+\.\d+$/
const FIRST_VERSION = '1.0.0'

function minVersion(name: string): string {
  const value = readEnv(name)
  return value !== undefined && VERSION.test(value) ? value : FIRST_VERSION
}

/**
 * The oldest app versions still supported (O-8): told to the app, never enforced here. No value, or one that is not
 * three numbers with dots, means the first version.
 */
export function minAppVersions(): { ios: string; android: string } {
  return { ios: minVersion('DRIVER_APP_MIN_IOS'), android: minVersion('DRIVER_APP_MIN_ANDROID') }
}
