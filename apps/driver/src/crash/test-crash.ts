// Test crashes for the diagnostics screen (test builds only).
//
// Before it crashes, the app behaves the way careless code would: it writes
// made-up passenger data to the console and into a request that fails. Every
// piece carries the word CANARY. scripts/check-crash-events.mjs then reads the
// reports that arrived and fails if the word is anywhere in them. The tag
// test_crash tells that script which reports are test crashes and of which kind.
//
// Nothing here is real: the host canary.invalid can never exist (the .invalid
// ending is reserved), so the request fails on the phone and reaches nobody.
import * as Sentry from '@sentry/react-native'
import Constants from 'expo-constants'

export type CrashKind = 'js' | 'native'

const MARKER_TEXT =
  'passenger CANARY Testname, pickup CANARY Street 12, phone CANARY +420 000 000 000, link /driver/trip/CANARYTOKEN'
const MARKER_URL =
  'https://canary.invalid/driver/trip/CANARYTOKEN?name=CANARY%20Testname&street=CANARY%20Street%2012&phone=%2B420000000000'

// How long the failing request gets before the crash, at most.
const REQUEST_WAIT_MS = 1500

// The switch in app.json (extra.testCrash). Phase 107 turns it off for the store build.
export function testCrashEnabled(): boolean {
  return Constants.expoConfig?.extra?.testCrash === true
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function plantMarkers(): Promise<void> {
  console.log(MARKER_TEXT)
  const request = fetch(MARKER_URL, { method: 'POST', body: MARKER_TEXT }).then(
    () => undefined,
    () => undefined,
  )
  await Promise.race([request, wait(REQUEST_WAIT_MS)])
}

// Crashes the app on purpose. Does nothing unless extra.testCrash is true.
export async function causeCrash(kind: CrashKind): Promise<void> {
  if (!testCrashEnabled()) return

  Sentry.setTag('test_crash', kind)
  await plantMarkers()

  if (kind === 'native') {
    Sentry.nativeCrash()
    return
  }

  // Thrown from a timer, outside React's own handlers, so it is a real
  // unhandled error and not something an error boundary shows.
  setTimeout(() => {
    throw new Error(MARKER_TEXT)
  }, 0)
}
