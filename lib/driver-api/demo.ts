// Phase 104 plan 104-11 (API-08; O-2, O-3): the sign-in of the store reviewers and their three rides.
//
// Apple's and Google's reviewers have no mailbox of ours, so one address and one fixed 8-digit code open the one demo
// driver (drivers.is_demo, is_test). Both live only in the server settings DRIVER_DEMO_EMAIL and DRIVER_DEMO_CODE.
// Without both, or with a code that is not eight digits, the demo sign-in is off and the address is an ordinary one.
// The office switches it off without a change of settings: Disable at the demo driver ends every session and no new one
// can be opened.
//
// Server-only. Neither the address nor the code is ever logged.

import { timingSafeEqual } from 'node:crypto'
import { readEnv } from '@/lib/env'
import { normalizeDriverEmail, sha256Hex } from '@/lib/driver-cabinet/auth'

// Minimal structural type of the service client: the tests pass an in-memory stand-in.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ServiceClient = { from: (table: string) => any; rpc: (name: string, args: Record<string, unknown>) => any }

export interface DemoCredentials {
  email: string
  code: string
}

const EIGHT_DIGITS = /^\d{8}$/

let malformedCodeLogged = false

/** The two settings, read on every call; null while the demo sign-in is off. The address comes back normalized. */
export function demoCredentials(): DemoCredentials | null {
  const email = readEnv('DRIVER_DEMO_EMAIL')
  const code = readEnv('DRIVER_DEMO_CODE')
  if (code !== undefined && !EIGHT_DIGITS.test(code)) {
    if (!malformedCodeLogged) {
      malformedCodeLogged = true
      console.error('[driver-api/demo] DRIVER_DEMO_CODE is not eight digits, the demo sign-in is off')
    }
    return null
  }
  return email !== undefined && code !== undefined ? { email: normalizeDriverEmail(email), code } : null
}

/** Whether this is the demo address, in any letter case. False while the demo sign-in is off. */
export function isDemoAddress(email: string): boolean {
  return demoCredentials()?.email === normalizeDriverEmail(email)
}

/** Digests have one length, so the comparison takes the same time whatever was typed. */
function sameCode(typed: string, expected: string): boolean {
  return timingSafeEqual(Buffer.from(sha256Hex(typed), 'hex'), Buffer.from(sha256Hex(expected), 'hex'))
}

const errorCode = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : 'unknown'
}

/**
 * The demo driver, when the address and the code are the demo ones and he may sign in: marked demo and test, enabled,
 * and stored under the demo address. Every miss is the same null. No other driver can come out of this, whatever the
 * settings say. 'unavailable' when the driver could not be read: the code was right, so it must not be called wrong.
 */
export async function verifyDemoCode(
  supabase: ServiceClient,
  input: { email: string; code: string },
): Promise<{ driverId: string } | null | 'unavailable'> {
  const demo = demoCredentials()
  if (!demo || normalizeDriverEmail(input.email) !== demo.email || !sameCode(input.code, demo.code)) return null

  try {
    const { data, error } = await supabase
      .from('drivers')
      .select('id, email')
      .eq('is_demo', true)
      .eq('is_test', true)
      .eq('cabinet_enabled', true)
      .maybeSingle()
    if (error) {
      console.error(`[driver-api/demo] driver read failed reason=${errorCode(error)}`)
      return 'unavailable'
    }
    const driver = data as { id: string; email: string | null } | null
    if (!driver?.email || normalizeDriverEmail(driver.email) !== demo.email) return null
    return { driverId: driver.id }
  } catch {
    console.error('[driver-api/demo] driver read failed reason=thrown')
    return 'unavailable'
  }
}

/**
 * Renews the demo rides (public.driver_demo_ensure, migration 126). full = true at a demo sign-in: every ride that is
 * not fresh. full = false on the list reads: only a ride that went stale more than 12 hours after it was made, so that a
 * finished ride does not come back under the reviewer's finger.
 *
 * Never throws: a reviewer who sees yesterday's rides is better off than one who cannot sign in. The function gives up
 * after 2 seconds of waiting for a lock.
 */
export async function ensureDemoRides(supabase: ServiceClient, { full }: { full: boolean }): Promise<void> {
  let reason: string
  try {
    const { data, error } = await supabase.rpc('driver_demo_ensure', { p_full: full })
    const status = (data as { status?: unknown } | null)?.status
    if (!error && status === 'ok') return
    reason = error ? errorCode(error) : status === 'no_driver' ? 'no_driver' : 'bad_answer'
  } catch {
    reason = 'thrown'
  }
  console.error(`[driver-api/demo] renewal failed code=${reason}`)
}
