---
phase: 100-certification-tooling-evidence
plan: 08
subsystem: api
tags: [gnet, stats, google-calendar, test-flag, security]

requires:
  - phase: 93-day-trips-custom-tours
    provides: bookings.is_test (migration 107, live)
provides:
  - main statistics route without test reservations (eight filtered queries, pinned by a source test)
  - office calendar that never gets an event of a test reservation
  - optional test calendar (GOOGLE_CALENDAR_TEST_ID) for test reservations
affects: [100-02 stats sub-tabs, 100-05 purge, 100-26 apply and deploy, 100-27 owner actions]

actuals:
  tokens: 4800
  tasks: 3
  commits: 6

commits: 6
plan_head_before: b23892c372797ee46313fbca48dd5873aab9a6a1
plan_head_after: 65c16b8aa5a4412dd6e9b4ca6f217a56c7df58b8

tech-stack:
  added: []
  patterns:
    - "Each bookings query of the main statistics route carries its own eq('is_test', false); a source test fails on a query without it"
    - "The calendar sync picks the calendar of a booking from the stored is_test boolean only; a test reservation has no path that writes to the office calendar"

key-files:
  created:
    - tests/admin-stats-main.test.ts
  modified:
    - app/api/admin/stats/route.ts
    - lib/google-calendar.ts
    - tests/google-calendar-sync.test.ts

key-decisions:
  - "D-07: a GOOGLE_CALENDAR_TEST_ID that names the office calendar (ignoring case and surrounding blanks) counts as not set"
  - "D-07: the calendar result of a test reservation carries reason test_booking (removed or nothing to remove) or test_calendar (written to the test calendar)"

patterns-established:
  - "A missing booking row is deleted from the office calendar and, when configured, from the test calendar too"

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "Today's KPIs, month revenue, both breakdowns and the 12-month series leave out test reservations; the route answers 401 and 403 before any query"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/admin-stats-main.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "A test reservation is only ever deleted from the office calendar; a booking that is not test syncs as before"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/google-calendar-sync.test.ts#a test reservation and the office calendar (100-08)"
        status: pass
    human_judgment: false
  - id: D3
    description: "With GOOGLE_CALENDAR_TEST_ID set, test reservations are mirrored to that calendar and removed from it; without it, mirrored nowhere"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/google-calendar-sync.test.ts#the optional test calendar (100-08)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Real Google Calendar behaviour after deploy: flagged reservations disappear from the office calendar, and appear in the test calendar if one is configured"
    requirement: CERT-01
    verification: []
    human_judgment: true
    rationale: "Google and the database trigger are mocked in the tests; this needs migration 118 applied, the code deployed and, for the test calendar, a shared calendar"

duration: 4min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 08: Statistics and Office Calendar Exclusion Summary

**The main statistics route filters `is_test = false` on all eight of its booking queries, and the calendar sync only ever deletes the office event of a test reservation, mirroring it to an optional `GOOGLE_CALENDAR_TEST_ID` calendar when one is set.**

## Performance

- **Duration:** about 4 min
- **Started:** 2026-12-22T05:13:19Z
- **Completed:** 2026-12-22T05:16:58Z (code and checks; this summary follows)
- **Tasks:** 3
- **Files:** 4 (1 created, 3 modified)

## Accomplishments

- `app/api/admin/stats/route.ts`: eight queries, eight `.eq('is_test', false)`. `tests/admin-stats-main.test.ts` is the first test of this route (source pin, recording query double, 401 and 403, answer shape).
- `lib/google-calendar.ts`: the booking read selects `is_test`; a test reservation gets the office DELETE (404 and 410 accepted) and no office insert or update, whatever its status.
- Optional test calendar: same service account, same event builder, same event id. A test-calendar failure throws with the same message as an office one and never falls back to the office calendar.
- Both changes read only `bookings.is_test` (migration 107, live), so they are safe before 118 is applied.
- The status list `gnet_partner_set_test` (118) uses to queue the re-sync was compared with `CALENDAR_ACTIVE_STATUSES`: same seven statuses, so completed and no-show events are removed too.

## Task Commits

1. **Task 1 (tracer): statistics filter** - `1932daca` (test), `e1016c73` (security)
2. **Task 2: no office event for a test reservation** - `1d29cdd9` (test), `da6d939d` (security)
3. **Task 3: optional test calendar, missing row cleans both** - `a7e1db0a` (test), `65c16b8a` (security)

Tracer gate (interactive, end-of-phase, automated verify only): re-run passed before Task 2.

TDD RED was observed for each task: 3, 5 and 7 failing cases. Cases that passed at RED are guards on behaviour that must not change.

## Verification

- `npx vitest run tests/admin-stats-main.test.ts tests/admin-stats-routes.test.ts tests/google-calendar-sync.test.ts`: 133 passed.
- Also `tests/booking-status-parity.test.ts` and `tests/gnet-farmin.test.ts` (they reference the calendar module): passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none in the touched files. ESLint on the four files: clean.
- `verify` gate on the plan diff: PASS (types, lint, related tests, no hard-coded prices, no i18n or UI changes, so no browser check).

## Provisional owner choices

- **D-07 (owner choice 2):** nothing in the office calendar; a separate test calendar only when its id is configured. Setting name `GOOGLE_CALENDAR_TEST_ID`.
- **Chosen during execution:** a test id equal to the office calendar id is ignored, so a mistyped setting cannot put robot bookings into the office calendar.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] A test-calendar setting that names the office calendar is ignored**
- **Found during:** Task 3
- **Issue:** With `GOOGLE_CALENDAR_TEST_ID` equal to `GOOGLE_CALENDAR_ID`, test reservations would have been written into the office calendar.
- **Fix:** `getConfig()` treats that value as not set; one test case added.
- **Files modified:** lib/google-calendar.ts, tests/google-calendar-sync.test.ts
- **Commits:** `a7e1db0a`, `65c16b8a`

**Total deviations:** 1 auto-fixed. No scope change.

## Issues Encountered

- The `verify` skill was run once over the whole plan diff after the code commits, not before each one; the same checks (tests, type check, lint) were run per task.

## Known Stubs

None.

## User Setup Required

Optional, only if the owner wants the Phase 99 calendar checks on robot bookings (for plan 100-27):

1. Create a second Google calendar and share it with the service account e-mail (`GOOGLE_CALENDAR_SA_EMAIL`) with "Make changes to events".
2. Set `GOOGLE_CALENDAR_TEST_ID` to its id in Vercel (project `prestigo-site`, Production) and redeploy.

`.env.example` was not changed (project rule: no `.env*` files in commits); the setting is documented in the header of `lib/google-calendar.ts`.

## Next Phase Readiness

- The purge (100-05) can rely on a calendar call for a removed booking cleaning both calendars.
- Nothing is pushed or deployed.

## Self-Check: PASSED

The four code and test files and this summary exist; commits `1932daca`, `e1016c73`, `1d29cdd9`, `da6d939d`, `a7e1db0a` and `65c16b8a` exist.
