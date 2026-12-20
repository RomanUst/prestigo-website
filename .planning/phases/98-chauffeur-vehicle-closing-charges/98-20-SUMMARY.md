---
phase: 98-chauffeur-vehicle-closing-charges
plan: 20
subsystem: fleet-assignment
tags: [gap-closure, security, fleet, assignment, driver-offer, admin-ui]
status: complete

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: migration 113 fleet_deactivate_vehicle (live): releases the newest live row (status declined + released_at), clears bookings.driver_id
provides:
  - respondByToken refuses a released or declined row with the uniform invalid_token and guards the update with is(released_at, null) (WR-03)
  - getAcceptedDriver skips released rows
  - assignment read answers assignment null when the newest row is released (WR-01)
  - Change driver offers Keep the current vehicle only for an active vehicle
affects: [98-VERIFICATION gap 2 / truth 7]

requirements-completed: [STAT-05, STAT-07]

actuals:
  tokens: 9000
  tasks: 2
  commits: 2
plan_head_before: 06101568e3f932f22876fdbff7899f4936441367
plan_head_after: dc5eed571aafc2a360a66e8bf093eaff8c0ad0f2

tech-stack:
  added: []
  patterns:
    - "A released assignment row (status declined + released_at) is read-side invisible: token path refuses it, office read answers null, accepted-driver helper skips it"
    - "The assignment read keeps 'newest row' and nulls it when released; it never filters released rows out (fleet_deactivate_vehicle releases only the newest live row)"

key-files:
  created: []
  modified:
    - lib/driver-offer.ts
    - lib/email.ts
    - app/api/admin/bookings/[id]/assignment/route.ts
    - components/admin/AssignDriverDialog.tsx
    - tests/driver-offer.test.ts
    - tests/admin-assignment.test.ts
    - tests/driver-accept-email.test.ts
    - tests/email.test.ts
    - tests/assign-driver-dialog.test.tsx
    - tests/DriverAssignmentSection.test.tsx

key-decisions:
  - "Token path treats status 'declined' as final even with released_at empty (defensive); the same uniform invalid_token answer is used, so no oracle"
  - "No migration, no change to respondBySession, the response route or the effects (read-side TypeScript only)"
---

# Phase 98 Plan 20: Switch-off flow closed (WR-03, WR-01) Summary

A driver taken off a trip by a vehicle switch-off can no longer accept or decline through his old emailed link, and after the switch-off the booking panel reads Not assigned with Assign driver instead of showing the removed driver and dead car.

## What was done

- **Task 1 (tracer, security), commit ae78c5ff:** `respondByToken` selects `released_at` and answers `invalid_token` (same as unknown, used, expired) when the row is released or its status is `declined`. The guarded update now carries `.is('released_at', null)` after `.is('token_used_at', null)`, so a release between read and write leaves no row and the lost-race answer `used` is returned. `getAcceptedDriver` accepts an optional `released_at` and skips released rows. Tests first: released row for accept and decline (row stays declined + released, no update, no sender call), defensive declined row without `released_at`, race case (release written between read and update), updated filter list `['eq id', 'gt token_expires_at', 'is token_used_at', 'is released_at']`, route 400 case through `POST /api/driver/respond` (admin-assignment and driver-accept-email), `getAcceptedDriver` cases.
- **Task 2, commit dc5eed57:** the assignment GET selects `released_at` and answers `assignment: null` (booking facts unchanged) when the newest row has it set; query shape (eq booking_id, order created_at desc, limit 1, maybeSingle) unchanged. A driver-declined newest row with `released_at` empty is still returned. `canKeep` in `AssignDriverDialog` now also requires `current.vehicle.active === true`. DriverAssignmentSection needs no code change. Tests: released read, driver-declined read, three dialog cases (site booking with no usable default, site booking with usable new default, partner booking falls to Choose another vehicle with the primary disabled; confirmed to fail without the fix), section case (Not assigned, no Copy Trip Link / Change vehicle / Change driver, released driver selectable in the dialog).

## Verification

- `npx vitest run tests/driver-offer.test.ts tests/admin-assignment.test.ts tests/driver-accept-email.test.ts tests/driver-response-page.test.tsx tests/email.test.ts tests/driver-cabinet-offers.test.ts` : 6 files, 187 tests passed (Task 1).
- `npx vitest run tests/admin-assignment.test.ts tests/assign-driver-dialog.test.tsx tests/DriverAssignmentSection.test.tsx tests/admin-no-hardcoded-colors.test.ts` : 4 files, 118 tests passed (Task 2).
- Neighbours: `tests/driver-cabinet-security.test.ts tests/admin-bookings-cancel.test.ts tests/cron-reminder-24h.test.ts tests/cron-reminder-2h.test.ts tests/google-calendar*.test.ts` 5 files / 190 passed; `tests/admin-driver-cabinet-ui.test.tsx tests/booking-detail-panel.test.tsx` 2 files / 128 passed.
- `npx eslint --quiet` on the changed source and test files: clean. `npx tsc --noEmit | grep -cE "^(app|lib|components)/"` prints 0.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Update-chain mocks needed one more `.is` link**
- **Found during:** Task 1 (as the plan's plan-check predicted)
- **Issue:** the added `.is('released_at', null)` broke the `update -> eq -> gt -> is -> select -> single` mocks in tests/admin-assignment.test.ts (Tests 9, 10, 14) and tests/driver-accept-email.test.ts.
- **Fix:** nested a second `is` in those mocks; added an `updateCalls` counter to the driver-accept-email state for the released-row case. No other test file mocks that chain (grep of `tests/` for `respondToOffer`, `api/driver/respond`, `getAcceptedDriver`, the assignment GET and the dialog).
- **Files modified:** tests/admin-assignment.test.ts, tests/driver-accept-email.test.ts
- **Commit:** ae78c5ff

The `verify` skill was not invoked as a separate skill run (it lives in the stale checkout); its equivalent scoped checks (targeted vitest, eslint, tsc filter for app/lib/components) were run before each commit.

## Known Stubs

None.

## Threat Flags

None. T-98-48 to T-98-51 are mitigated as planned (uniform invalid_token, released_at guard on the update, released-aware getAcceptedDriver and read, Keep only for an active vehicle).

## Open items

- Re-test of the 'Trip removed' push after this fix, IN-01, IN-02, IN-03, IN-05 (needs migration 116) and the human / deploy-day checks of 98-VERIFICATION.md remain deferred, as the plan states.
- No SQL needed; nothing PENDING for ORCHESTRATOR_MCP_REQUIRED.

## Self-Check: PASSED

- Commits ae78c5ff and dc5eed57 exist on docs/97-context.
- All ten files_modified paths exist and carry the described changes.
