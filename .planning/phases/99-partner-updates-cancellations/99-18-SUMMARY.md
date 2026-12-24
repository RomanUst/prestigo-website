---
phase: 99-partner-updates-cancellations
plan: 18
subsystem: api
tags: [gap-closure, gnet, driver, email, security, zod]

requires:
  - phase: 99-08
    provides: the "Changed by partner" block, the "Seen" acknowledgement and the trip-token route variant
  - phase: 99-05
    provides: the partner cancel and class-change driver notices
provides:
  - '"Seen" stamps only the partner updates created at or before the time of the block the driver was shown'
  - a "Seen" press on a dead link refreshes the page
  - own "Trip removed" sentence for a partner class change
  - partner cancel and class-change driver e-mails without the "(Prague)" label
affects: [99-19, 99-20, deploy-day device check]

actuals:
  tokens: 4000
  tasks: 2
  commits: 4

commits: 4
plan_head_before: 41787f17ba084b9d6436e8305dd30748c0caaff5
plan_head_after: ecb4e4c02862489c0216cbe26b3f2f5f8dd9bcf6

tech-stack:
  added: []
  patterns:
    - "An acknowledgement carries the time of what was on screen and uses it only as an upper bound"

key-files:
  created:
    - tests/driver-partner-emails.test.ts
  modified:
    - lib/driver-trip-step.ts
    - lib/gnet-partner-driver.ts
    - app/api/driver/trip/[token]/progress/route.ts
    - app/(internal)/driver/trip/[token]/TripScreen.tsx
    - lib/email.ts
    - lib/fleet-release-notify.ts
    - tests/driver-trip-progress.test.ts
    - tests/driver-partner-change.test.tsx
    - tests/admin-fleet-deactivate.test.ts
    - tests/gnet-partner-notify.test.ts

key-decisions:
  - '"Seen" sends the block time (at); the server stamps only unseen applied updates with created_at <= at (owner choice 3, provisional)'
  - 'The "Trip removed" e-mail after a partner class change has its own sentence (owner choice 5, provisional)'
  - 'No "(Prague)" label in the partner cancel and class-change driver e-mails; other callers keep it (owner choice 6, provisional)'

patterns-established:
  - "lib/email.ts takes the ReleaseReason union with a type-only import, so there is no runtime cycle with lib/fleet-release-notify.ts"

requirements-completed: [CHG-01, CHG-03]

coverage:
  - id: D1
    description: '"Seen" confirms only the partner updates up to the block on screen; a later change stays unseen; strict request with no id from the body'
    requirement: CHG-01
    verification:
      - kind: unit
        ref: "tests/driver-trip-progress.test.ts#does not stamp a change that was created after the block the driver was shown"
        status: pass
      - kind: unit
        ref: "tests/driver-partner-change.test.tsx#Seen posts the action with the time of the block on screen, and the block disappears on ok"
        status: pass
    human_judgment: false
  - id: D2
    description: 'A "Seen" press on a dead link refreshes the page instead of showing a save error'
    requirement: CHG-01
    verification:
      - kind: unit
        ref: "tests/driver-partner-change.test.tsx#a link that died meanwhile refreshes the page and shows no error line"
        status: pass
    human_judgment: false
  - id: D3
    description: 'The "Trip removed" e-mail after a partner class change says why, without "(Prague)"; the vehicle switch-off text is unchanged'
    requirement: CHG-03
    verification:
      - kind: unit
        ref: "tests/driver-partner-emails.test.ts"
        status: pass
    human_judgment: false
  - id: D4
    description: 'The partner "Trip cancelled" e-mail prints the pickup without "(Prague)"; client and Prestigo cancels keep it'
    requirement: CHG-03
    verification:
      - kind: unit
        ref: "tests/driver-partner-emails.test.ts"
        status: pass
    human_judgment: false
  - id: D5
    description: '"Seen" on a real phone against the real database, including a phone that comes back from the background'
    verification: []
    human_judgment: true
    rationale: "Tests use doubles; the created_at bound has not run through PostgREST and nothing was pressed on a device"

duration: 4min
completed: 2026-12-22
status: complete
---

# Phase 99 Plan 18: Driver-side gap closure Summary

**"Seen" now carries the time of the block on screen and stamps nothing newer, and the two driver e-mails of a partner trip state the real reason and no longer claim Prague time.**

## Performance

- **Duration:** about 4 min
- **Started:** 2026-12-22T01:19:32Z
- **Completed:** 2026-12-22
- **Tasks:** 2
- **Files modified:** 11 (1 new)

## Accomplishments

- WR-05 (driver half) and UWR-03: the request is `{ action: 'ack_partner_change', at }`, strict, with `at` an ISO instant with offset. It accepts the database's own `created_at` text (six fractional digits, numeric offset).
- UIN-06 a: the update carries `kind = update`, the same filter as the loader.
- UIN-03: a 400 `invalid_token` on "Seen" refreshes the page. Every other failure keeps the existing error line.
- The class-change "Trip removed" e-mail says the partner changed the vehicle class. Subjects, push texts and the dedupe key are unchanged.

## Task Commits

1. **Task 1 (tracer): "Seen" bounded by the block** - `27b6688d` (test), `2563f240` (security)
2. **Task 2: driver e-mails of a partner trip** - `70448166` (test), `ecb4e4c0` (fix)

Tracer gate: the task 1 verify was re-run after its commit (354 passed) before task 2 started.

## Verification

- Task 1: 5 files, 354 tests passed. Task 2: 4 files, 150 tests passed. Plan verification: 6 files, 224 tests passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none in the six source files.
- `npx eslint --quiet` on the source files and the new test file: exit 0.
- No database, browser, device or real e-mail. The device check stays on the deploy-day list (99-OWNER-ACTIONS.md check 5).

## Provisional owner choices

The owner reviews these later.

- **Choice 3 (built):** send the block's time with the press and stamp nothing newer.
- **Choice 5 (built):** own sentence for the class-change "Trip removed" e-mail.
- **Choice 6 (built):** no "(Prague)" label in the partner cancel and partner class-change e-mails.
- **Where "(Prague)" stays:** an office cancel of a partner trip (lib/payments/cancel.ts) and a vehicle switch-off of a partner trip. Already recorded in 99-REVIEW-DISPOSITION.md.
- **Choice 4 (kept):** a driver who was only offered the trip gets no notice.

## Decisions Made

None beyond the plan.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] One more test file pinned the e-mail arguments**
- **Found during:** Task 2
- **Issue:** tests/gnet-partner-notify.test.ts, not in the plan's file list, asserts the exact arguments of the "Trip removed" e-mail; the new `reason` key would fail it.
- **Fix:** added `reason: 'partner_class_change'` to that assertion. The plan already allowed the same change in tests/admin-fleet-deactivate.test.ts.
- **Committed in:** `70448166`

---

**Total deviations:** 1 auto-fixed (1 blocking). **Impact on plan:** one test line, no scope change.

## Issues Encountered

The executor's per-agent branch allow-list does not cover `docs/97-context`. The orchestrator pinned this worktree and branch for sequential execution, so the commits were made there with hooks.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

No SQL and no migration in this plan. Nothing pushed or deployed.

## Self-Check: PASSED

The new test file and this summary exist; commits 27b6688d, 2563f240, 70448166 and ecb4e4c0 are present.
