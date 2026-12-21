---
phase: 99-partner-updates-cancellations
plan: 08
subsystem: ui
tags: [gnet, driver, ui, security, nextjs, supabase]

requires:
  - phase: 99-01
    provides: "gnet_partner_events with assignment_id, driver_notice and driver_seen_at (migration 116 file)"
  - phase: 99-02
    provides: "driverFieldLabels of lib/gnet-partner-change.ts"
  - phase: 94-driver-cabinet
    provides: "TripScreenForToken, the one loader of the token trip sheet and the cabinet ride"
provides:
  - "lib/gnet-partner-driver.ts: loadUnseenPartnerChange and ackPartnerChange"
  - "'Changed by partner' block with a 'Seen' button on the trip sheet and in the cabinet"
  - "Progress route action ack_partner_change, which stamps driver_seen_at"
affects: [99-09, 99-10, 99-11, 99-12]

actuals:
  tokens: 10100
  tasks: 2
  commits: 4
plan_head_before: 88df5f5129342a9e4287e31e03a6c347a8ab0499
plan_head_after: 33468486ad0ee7619e50cf015856ae5b8ba50821

tech-stack:
  added: []
  patterns:
    - "An optional read on the trip sheet fails soft: an error or a thrown client leaves the block out, never the sheet"
    - "A client-side acknowledgement is remembered by the event time, so a later change shows the block again"

key-files:
  created:
    - lib/gnet-partner-driver.ts
    - tests/driver-partner-change.test.tsx
  modified:
    - "app/(internal)/driver/trip/[token]/TripScreen.tsx"
    - "app/(internal)/driver/trip/[token]/TripScreenForToken.tsx"
    - "app/api/driver/trip/[token]/progress/route.ts"
    - lib/driver-trip-step.ts
    - tests/driver-trip-progress.test.ts

key-decisions:
  - "Seen on a completed, cancelled or no-show trip is refused with invalid_token, as the driver note is"
  - "The block sits above the passenger card, the first thing under the header"
  - "Seen has its own busy flag, so confirming never blocks a step, a stop mark or a no-show request"

patterns-established:
  - "Driver-facing partner information is labels only, taken from field names, never from stored values"

requirements-completed: []  # CHG-01 is shared with later Phase 99 plans and stays open.

coverage:
  - id: D1
    description: "'Changed by partner' block with what changed and a Seen button, on the token sheet and the cabinet ride, blocking no driver control"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/driver-partner-change.test.tsx#TripScreen: the \"Changed by partner\" block"
        status: pass
    human_judgment: true
    rationale: "Rendered in jsdom only. Its look and place on a phone screen have not been seen in a browser."
  - id: D2
    description: "The block is read only for a GNet booking on a live link of this assignment, and only fixed labels reach the browser"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/driver-partner-change.test.tsx#loadUnseenPartnerChange"
        status: pass
      - kind: unit
        ref: "tests/driver-partner-change.test.tsx#TripScreenForToken: who gets the partner change block"
        status: pass
    human_judgment: false
  - id: D3
    description: "Seen stamps driver_seen_at on the unseen applied events of the assignment taken from the token"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/driver-trip-progress.test.ts#Seen: the driver confirms a partner change (Phase 99, D-13, T-99-26)"
        status: pass
    human_judgment: true
    rationale: "Proven against a double only: migration 116 is not applied, so the read and the update have never run on the real table."

duration: 6min
completed: 2026-12-22
status: complete
---

# Phase 99 Plan 08: The driver sees a partner change and confirms it Summary

**The trip sheet and the cabinet ride now show "Changed by partner" with what changed in fixed driver words, and "Seen" stores the acknowledgement for the assignment the trip token resolves to.**

## Performance

- **Duration:** about 6 min
- **Completed:** 2026-12-21T23:20Z
- **Tasks:** 2 of 2
- **Files:** 2 created, 5 modified

## Accomplishments

- `loadUnseenPartnerChange` reads field names of the unseen, applied, driver-notice events of one assignment. Several updates before "Seen" add up in one block.
- The one trip loader calls it only for a GNet booking and only after the view-state checks. A site booking, a dead link and a reassigned link never read it.
- The block is amber, above the passenger card, and disables nothing.
- `{action: 'ack_partner_change'}` takes no other key. The route's guards are unchanged, and neither the route nor the new module queries `bookings`.

## Task Commits

1. **Task 1 (tracer): loader and block** - `5f2d9cb5` (test), `e77d6029` (security)
2. **Task 2: "Seen" acknowledgement** - `7548d405` (test), `33468486` (security)

## Verification

| Check | Result |
|---|---|
| `tests/driver-partner-change.test.tsx`, `tests/driver-trip-progress.test.ts` and 11 related driver and payment test files | 13 files, 667/667 pass |
| RED runs (`check tdd-red-evidence`, one per task) | RED_EVIDENCE_OK |
| `npx tsc --noEmit` | 25 errors, the baseline; none in the changed files |
| `npx eslint --quiet` on the 7 changed files | clean |
| `.husky/pre-commit` | pass |
| `verify` skill: types, lint, related tests, invariants | PASS |
| `verify` skill: i18n | not applicable (driver texts are hard-coded English, as planned) |
| `verify` skill: browser check | NOT RUN (no dev server for this executor, and the table is not applied) |
| Full test suite | not run (the orchestrator runs it between waves) |

Tracer gate: the Task 1 verify was re-run after its commit (198/198) before Task 2 started.

## Decisions Made

See `key-decisions` in the frontmatter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical check] A closed trip must not take a "Seen" from its link**
- **Found during:** Task 2
- **Issue:** `hasTripIdentity` does not look at the booking status, so an old link of a completed, cancelled or no-show trip could still record an acknowledgement. The note and step writes of the same route refuse such a link.
- **Fix:** `ackPartnerChange` answers 400 `invalid_token` on a terminal status, before any update.
- **Files modified:** lib/gnet-partner-driver.ts, tests/driver-trip-progress.test.ts
- **Committed in:** `7548d405`, `33468486`

---

**Total deviations:** 1 auto-fixed (Rule 2)
**Impact on plan:** One guard in line with the route's other writes. No scope change.

## Issues Encountered

- A second partner update that lands after the sheet's last 30-second refresh and before the driver presses "Seen" is marked seen with the first one, so the driver is not shown it and the office marker clears. This follows from the planned design (the request takes no key besides the action). A fix, if wanted: send the block's `at` with the action and stamp only events with `created_at <= at`.
- The executor's generic worktree rule allows commits only on `agent-*` branches. The commits are on `docs/97-context`, as the orchestrator pinned, like the earlier Phase 99 plans.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Plan 99-11 applies migrations 116 and 117. Until then the read fails on the missing table and the sheet renders without the block. Pressing "Seen" cannot happen, because there is no block.
- After the apply, a live check of the block on a phone is still owed (coverage D1 and D3).

## Self-Check: PASSED

- FOUND: lib/gnet-partner-driver.ts, tests/driver-partner-change.test.tsx, 99-08-SUMMARY.md
- FOUND commits: 5f2d9cb5, e77d6029, 7548d405, 33468486
