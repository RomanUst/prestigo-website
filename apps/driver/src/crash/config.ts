// The address crash reports are sent to. It is public by design: it only lets
// the app send reports. It belongs to the project prestigo-driver in
// Sentry's EU region. Keep this line in this exact form, on one
// line: scripts/check-release-config.mjs reads it as text.
export const SENTRY_DSN = 'https://6403aee6beb46cb35d8c12e83f7ca89b@o4512687478603776.ingest.de.sentry.io/4512687488499792'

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
