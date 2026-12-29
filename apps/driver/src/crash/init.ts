// Starts crash reporting. Imported first by src/app/_layout.tsx, so it runs
// before any screen code.
//
// A crash report says which app version crashed on which phone model, and
// nothing about a passenger (FND-04). Two things keep it that way:
//   1. beforeSend runs every JavaScript crash event through scrubEvent;
//   2. a native crash never reaches beforeSend, so nothing is collected that
//      it could carry: no trail of console lines, requests or screens, no
//      user, no screenshot, no view tree, no memory contents.
// Rule for every later phase: never give the crash tool a user, a context, an
// extra value or a trail entry. scripts/check-release-config.mjs looks for it.
import * as Sentry from '@sentry/react-native'

import { scrubEvent } from '@shared/crash-scrub'

import { SENTRY_DSN, crashReportingState } from './config'

let started = false

export function startCrashReporting(): void {
  if (started || crashReportingState() !== 'on') return
  started = true

  Sentry.init({
    dsn: SENTRY_DSN,

    // Nothing personal is added by the tool itself.
    sendDefaultPii: false,

    // No trail: with 0 nothing is stored, in JavaScript and on the native side.
    maxBreadcrumbs: 0,
    beforeBreadcrumb: () => null,
    enableNetworkBreadcrumbs: false,
    enableNetworkEventBreadcrumbs: false,
    enableAutoBreadcrumbTracking: false,
    enableActivityLifecycleBreadcrumbs: false,
    enableAppLifecycleBreadcrumbs: false,
    enableSystemEventBreadcrumbs: false,
    enableAppComponentBreadcrumbs: false,

    // Crashes only: no sessions, no failed requests, no logs, no pictures of
    // the screen, no view tree, no memory around the crash.
    enableAutoSessionTracking: false,
    enableCaptureFailedRequests: false,
    enableLogs: false,
    attachScreenshot: false,
    attachViewHierarchy: false,
    enableMemoryIntrospection: false,

    // No tracing, no replay, no profiling: none of their options is set.

    beforeSend: event => scrubEvent(event),
  })
}

startCrashReporting()
