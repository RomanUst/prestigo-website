// Crash event filter of the driver app. Not written yet: tests/driver-crash-scrub.test.ts
// describes it, the next commit fills it in. Nothing uses this file so far.
export function scrubEvent<T>(event: T): T {
  return event
}
