// The address crash reports are sent to. It is public by design: it only lets
// the app send reports. It is empty until the owner's Sentry project exists;
// plan 103-07 writes the real one. Keep this line in this exact form, on one
// line: scripts/check-release-config.mjs reads it as text.
export const SENTRY_DSN = ''

export type CrashReportingState = 'on' | 'off'

// key @ host / project number. The key and the project are not judged here.
const DSN_SHAPE = /^https:\/\/[^\s@/]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)\/\d+$/

// Crash reporting is on only for an https address in Sentry's EU region
// (host ends in .de.sentry.io). Anything else, the empty text included, is off.
export function crashReportingState(dsn: string = SENTRY_DSN): CrashReportingState {
  const match = DSN_SHAPE.exec(dsn)
  if (match === null) return 'off'
  return match[1].toLowerCase().endsWith('.de.sentry.io') ? 'on' : 'off'
}
