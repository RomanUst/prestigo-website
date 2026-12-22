---
phase: 100-certification-tooling-evidence
plan: 40
subsystem: ui
tags: [gap-closure, gnet, admin-ui, test-flag, security, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-37 (POST { restore: true }, testTotal, reservationsToRestore, withTestDriverCount)"
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-16 (the Test sender switch and its confirm step)"
provides:
  - "After a lost answer the Test sender switch reads the state and says done, nothing changed, or could not confirm"
  - "The restore question: after switching off, and from a partner that is already off, behind the typed account number"
  - "The total of TEST reservations after a repeated switch, and one line under a list cut at 200"
affects: [100-26, 100-27, 100-41, 100-42]

estimate:
  tokens: 90000
  tasks: 3
actuals:
  tokens: 11600
  tasks: 3
  commits: 6
commits: 6
plan_head_before: c45cbd34647cf136df82cd6f1433fb559f4e042c
plan_head_after: 4c6d821d81e03cc49f092d1f5e8ceef7856318d2

tech-stack:
  added: []
  patterns:
    - "After a write with an unknown outcome the screen reads the state once before it says anything"
    - "A destructive follow-up question has its own button (own React key) behind a typed confirmation"

key-files:
  created: []
  modified:
    - components/admin/gnet/GnetPartnerForm.tsx
    - components/admin/gnet/GnetPartnersPanel.tsx
    - tests/admin-gnet-partners-page.test.tsx

key-decisions:
  - "The restore is offered right after switching off and from the form of a partner that is off; the default answer leaves the reservations TEST (provisional owner choice)"
  - "The restore question has no title of its own: the window title goes back to Edit partner"
  - "After an outcome the screen could not confirm, the Partners rows are read again when the window closes"

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "The switch claims Nothing was changed only when proven; otherwise done or could not confirm (UWR-04)"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "tests/admin-gnet-partners-page.test.tsx#Test sender confirm step (S6)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The restore question, its two entry points, the typed confirmation and the truthful outcomes (WR-02, screen half)"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "tests/admin-gnet-partners-page.test.tsx#Restoring the TEST reservations of a sender (WR-02)"
        status: pass
    human_judgment: true
    rationale: "Look and fit at 375px, focus in a real browser, the screen reader and a call against migration 121 were not checked."
  - id: D3
    description: "A switch ON that marked nothing names the total; a list cut at 200 says so (SIN-09, UIN-04)"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "tests/admin-gnet-partners-page.test.tsx#Test sender confirm step (S6)"
        status: pass
      - kind: unit
        ref: "tests/admin-gnet-partners-page.test.tsx#Test sender sentences (plural forms)"
        status: pass
    human_judgment: false

duration: 9min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 40: The Test sender switch tells the truth and has a way back Summary

**After a lost answer the switch reads the state before it says anything, a sender marked by mistake can be restored from the screen behind the typed account number, a repeated switch names the true total and a cut list says that it is cut (UWR-04, WR-02 screen half, SIN-09, UIN-04).**

**No browser and no database were used.** Migration 121 is applied nowhere; every request was tested against a fetch double.

## Performance

- **Duration:** about 9 min
- **Started:** 2026-12-22T19:57Z (approximate)
- **Completed:** 2026-12-22T20:06Z
- **Tasks:** 3
- **Files modified:** 3

## Task Commits

1. **Task 1 (tracer): unknown outcome** - `8133277e` (test, 13 cases red), `d32a70fd` (security)
2. **Task 2: the restore question** - `803f76db` (test, 23 cases red), `89e443e8` (security)
3. **Task 3: true total and cut list** - `ec4d773b` (test, 7 cases red), `4c6d821d` (security)

Tracer gate: the verify of Task 1 is automated only and `human_verify_mode` is end-of-phase; it passed again after its commit, so Task 2 followed without a checkpoint. The implementation commits carry `security(100-40):` as the plan says, not `feat`.

## Accomplishments

- A thrown request or a status of 500 or above leads to one read of the preview: the switch counts as done, nothing was changed, or the change could not be confirmed.
- The restore question opens after a successful switch off (when there is something to restore) and from a new control under the switch of a partner that is off. The danger button needs the exact account number, is disabled while a test driver is assigned, and sends one request.
- The announcement after a switch that marked nothing gives the partner's number of TEST reservations; a list of real drivers cut at 200 says so.

## Provisional owner choices

Every sentence below is provisional copy, exactly as built.

**Replaced contract sentences**

| Was (UI contract S6) | Is now |
|---|---|
| `On. New reservations from this partner arrive marked TEST. Turning it off does not unmark reservations that are already TEST.` | `On. New reservations from this partner arrive marked TEST. Turning it off affects only new reservations; restoring the marked ones to real is a separate step.` |
| `This cannot be undone here. Turning the switch off later only affects new reservations.` | `Turning the switch off later affects only new reservations. Restoring the marked ones to real is a separate step.` |

The contract sentence `Could not change the test sender setting. Nothing was changed. Try again.` is unchanged but is now shown only when it is proven.

**New sentences**

- `Could not confirm the change. Close this window and check the partner before trying again.`
- `{n} reservations of this partner are still marked TEST.` / `1 reservation of this partner is still marked TEST.`
- `If you restore them, these {n} reservations will count in revenue statistics, appear in the office calendar and take real drivers again.` / `If you restore it, this 1 reservation will count in revenue statistics, appear in the office calendar and take real drivers again.`
- `Restore them only if this partner was marked as a test sender by mistake. If this is the certification test sender, leave them TEST. Switching the sender on again marks them TEST again.`
- `Account number of this partner: {account number}`
- `Type the account number to restore`
- `Leave them TEST`
- `Also restore its {n} reservations to real` / `Also restore its 1 reservation to real`; while it runs `Restoring...`
- `{n} of them have a test driver assigned. Change the driver first.` / `1 of them has a test driver assigned. Change the driver first.`
- `This partner has no reservations marked TEST.`
- `Restore TEST reservations to real...`
- `This partner is a test sender again. Turn the switch off first.`
- `{n} reservations of {name} restored to real.` / `1 reservation of {name} restored to real.`
- `{name} is now a test sender. {n} reservations of this partner are marked TEST.` / `{name} is now a test sender. 1 reservation of this partner is marked TEST.`
- `The first 200 are listed.`

**Placement and behaviour**

1. The restore is the second step of switching a sender off, and a text control under the switch of a partner that is off. The safe answer is the focused button and keeps them TEST (D-03 stays the default).
2. The typed account number is a guard of the screen only. Nothing typed is sent; the route still accepts `{ restore: true }` without it.
3. The window title over the restore question is `Edit partner` (the plan gave no title).
4. With nothing to restore the only button reads `Keep as it is` (an existing string).
5. A restore refused with another 4xx (404, expired session) shows the existing `Could not change the test sender setting...` sentence.

## Checks left for a browser

For the deploy-day list of plan 100-27:

- The restore question at 375px and 1280px: paragraphs, the account number field, the long danger button wrapping.
- Focus on `Leave them TEST` after switching off, and back to the switch on closing.
- The announcements (switch off, restore, repeated switch) with a screen reader.
- The text control under the switch: look and tap size.
- Against migration 121: open the restore question of a partner that is off (read-only) before restoring anything.

## Decisions Made

See `key-decisions`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] "Check the partner" led to a stale row**
- **Found during:** Task 1
- **Issue:** the panel read the partners only on mount and after nothing else. After "Close this window and check the partner" the row and the reopened form still showed the old state.
- **Fix:** after a could-not-confirm outcome (and after `still_test`) the rows are read again when the window closes, without the loading row. A failed read shows the existing load error.
- **Files modified:** components/admin/gnet/GnetPartnersPanel.tsx, components/admin/gnet/GnetPartnerForm.tsx, tests/admin-gnet-partners-page.test.tsx
- **Committed in:** `d32a70fd` (test in `8133277e`)

**Total deviations:** 1 auto-fixed. No scope change.

Note: Task 3 changed one assertion of Task 1 as planned: after a lost answer that turns out to have happened, the announcement now gives the total from the state read, not the bare sentence.

## Verification

- `npx vitest run` on `admin-gnet-partners-page`, `admin-gnet-partner-test`, `admin-no-hardcoded-colors`, `admin-gnet-exchange-log-panel`, `admin-gnet-partners`, `booking-detail-panel`, `gnet-booking-vehicle-line`, `driver-trip-test-mark`: 8 files, 415 tests passed.
- `npx tsc --noEmit`: 25 errors, the baseline, all under tests/. `npx eslint --quiet` on the three changed files: clean.
- `verify` skill: PASS for types, lint, related tests and invariants; no i18n in scope; browser check skipped.
- The full suite was not run here (the orchestrator runs it between waves).

## Declared limits

- **A time-out while the database is still working:** the state read does not wait for the switch's lock, so it can see the old state and say "Nothing was changed" although the write lands a moment later. Trying again is safe (turning on again marks only what is still unmarked).
- **Counts before the switch off:** the number in the question was read when the step opened; the announcement after a restore gives the real number. If it was 0 then, no question follows; the control under the switch covers that.
- **Restore that could not be confirmed:** the chip cannot show it. Opening the restore question again shows how many are still TEST.
- **After "a test driver is assigned":** the button stays disabled until the question is opened again.
- **Cut list:** the line about finished trips still looks only at the 200 listed rows.

## Threats

T-100-161 to T-100-164 are mitigated as planned and each has a test case. No package was installed. No new surface outside the threat model.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Plan 100-26: the switch and the restore need migration 121.
- Plan 100-27: the owner page must say not to restore the reservations of `gnettest`; if it happens, switching the sender on again marks them TEST.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The three changed files and this summary exist; commits 8133277e, d32a70fd, 803f76db, 89e443e8, ec4d773b and 4c6d821d exist.
