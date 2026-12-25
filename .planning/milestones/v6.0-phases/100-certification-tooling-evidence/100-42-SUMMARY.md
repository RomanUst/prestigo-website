---
phase: 100-certification-tooling-evidence
plan: 42
subsystem: ui
tags: [gap-closure, gnet, admin-ui, test-flag, static-scan, evidence, security, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-37: the list answer carries testFilterFallback when the database could not apply the test filter"
  - phase: 100-certification-tooling-evidence
    provides: "plans 100-39 and 100-41: the evidence section and the assignment dialog as they stand"
provides:
  - "The bookings list shows 'Test filter unavailable' when the database could not filter (SWR-04, screen half)"
  - "The admin-only scan walks the import graph from the four driver roots and pins the log table and route names in code (UWR-05)"
  - "Evidence item 4 tells an unread assigned vehicle from 'not chosen'; item 2 says when the address parts were not read"
affects: [100-26, 100-27]

estimate:
  tokens: 70000
  tasks: 2
actuals:
  tokens: 8416
  tasks: 2
  commits: 5
commits: 5
plan_head_before: 4d37ebe88ded0a3d6a6578e463cb431fd6468cb6
plan_head_after: f105d8922dd2ea68a003d1634de863b1f6eea37e

tech-stack:
  added: []
  patterns:
    - "A static rule about what code may reach is tested on the import graph, with the file reader injected so that a synthetic graph proves the walk"

key-files:
  created: []
  modified:
    - components/admin/BookingsTable.tsx
    - lib/gnet-test-flag.ts
    - tests/bookings-test-filter.test.tsx
    - tests/driver-trip-test-mark.test.tsx
    - lib/fleet-vehicle.ts
    - components/admin/bookingTypes.ts
    - components/admin/gnet/GnetEvidenceSection.tsx
    - tests/fleet-vehicle.test.ts
    - tests/gnet-evidence-section.test.tsx

key-decisions:
  - "The sign of an unavailable test filter stands once under the filter bar, follows the flag of the last good answer and is cleared on 'With test' (provisional owner copy)"
  - "The closure of the driver roots includes type-only imports; comments are removed with the TypeScript printer before the names are checked"
  - "A failed vehicle read is marked with trip_vehicle_unread on rows with a driver; trip_vehicle stays null for every existing reader"

patterns-established: []

requirements-completed: [CERT-01, CERT-02]

coverage:
  - id: D1
    description: "The list says when the database could not apply the test filter"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/bookings-test-filter.test.tsx#BookingsTable: the test filter is unavailable (SWR-04)"
        status: pass
    human_judgment: false
  - id: D2
    description: "No chain of imports from driver code reaches the evidence, exchange list, log panel or read module; the log names are pinned"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/driver-trip-test-mark.test.tsx#the exchange log and the evidence are admin only (T14, D-25)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Evidence items 2 and 4 say 'could not read' instead of dropping the parts or stating 'not chosen'"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-evidence-section.test.tsx#GnetEvidenceSection: could not read is not \"none\""
        status: pass
      - kind: unit
        ref: "tests/fleet-vehicle.test.ts#attachTripVehicles"
        status: pass
    human_judgment: false
  - id: D4
    description: "Place of the sign at 1280px and 375px in both themes"
    requirement: CERT-01
    verification: []
    human_judgment: true
    rationale: "No dev server or browser for executors"
  - id: D5
    description: "The four new sentences"
    requirement: CERT-02
    verification: []
    human_judgment: true
    rationale: "Provisional copy for the owner"

duration: 8min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 42: Honest test filter and a driver-code scan that follows imports Summary

**The bookings list now says when the database could not apply the test filter, the admin-only rule is tested across indirect imports from driver code, and the GNet evidence no longer states "not chosen" for a vehicle it could not read.**

No database and no browser were used.

## Performance

- **Duration:** about 8 min
- **Started:** 2026-12-22T20:20:04Z
- **Completed:** 2026-12-22T20:28:00Z
- **Tasks:** 2, plus the orchestrator's follow-up fix
- **Files modified:** 9

## Task Commits

1. **Task 1 (tracer): the sign** - `95ccb7dd` (test, 8 cases red), `8eb11080` (fix)
2. **Task 2: the import-graph scan** - `e31fe19f` (test only; its 7 synthetic cases were run red before the walker was written)
3. **Follow-up fix** - `5a736058` (test, 3 cases red), `f105d892` (fix)

Tracer gate: the verify of Task 1 is automated only; it passed, so Task 2 followed without a checkpoint.

## Accomplishments

- `Test filter unavailable` stands under the filter chips, in both layouts, when the answer carries `testFilterFallback: true`. It goes with the next answer without the key and at once on `With test`. The query, the chips, the poll and the KPI cards are unchanged.
- `importClosure` walks from 61 files of the four driver roots and reaches **159 files**. None of them is the evidence section, the exchange list, the log panel or the read module. A synthetic graph and one added import on the real graph show that the walk reports the chain.

## The allow-list of the name pins

One entry:

| File | May name | Reason |
|------|----------|--------|
| `lib/gnet-exchange-writer.ts` | `gnet_exchange_log` | The one writer of the log table. The driver's step reaches it through the push engine; it never reads for him. |

`/api/admin/gnet/exchange-log` and `/gnet-evidence` appear in code in no file of the closure. The test compares the found pairs with the list exactly, so a new name fails and so does a stale entry.

## Follow-up fix (orchestrator)

Both parts are done; three source files, inside the limit.

1. **Item 4.** `attachTripVehicles` adds `trip_vehicle_unread: true` to a row with a driver when the read failed (`loadCurrentVehicles` got an optional `onReadFailed` callback; its return value is unchanged and it has no other caller). `trip_vehicle` stays null, so the list, the board, the booking view and the push block read and print what they did before. The evidence section shows `Could not read the assigned vehicle. Reload the bookings list.` instead of `Assigned vehicle: not chosen.`
2. **Item 2.** When the reservation content was not read, item 2 keeps the flat pickup and drop-off and the stops with their own parts, and adds `Could not read the structured address parts of the pickup and drop-off. Reload the bookings list.`

Callers of `attachTripVehicles`: the list route and the dispatch route, neither changed. The panel replaces its row on a refetch (`syncRows`), so the mark does not outlive the next good read.

## Provisional owner choices

New sentences, exactly as built:

1. Sign heading: `Test filter unavailable`
2. Sign sentence: `The database could not filter by test bookings. The rows on this page are filtered; the page count includes every booking. Reload the page to try again.`
3. Evidence item 4: `Could not read the assigned vehicle. Reload the bookings list.`
4. Evidence item 2: `Could not read the structured address parts of the pickup and drop-off. Reload the bookings list.`

The sign's heading uses the warning token (`--status-warn-fg`), the sentence the muted text colour.

## Deviations from Plan

**1. [Plan text differed from the code] The path to the writer**
- **Found during:** Task 2
- **Issue:** the plan says the driver's step reaches the writer through the status service and the push engine. The shortest chain is `TripCompleted.tsx -> lib/driver-trip-step.ts -> lib/gnet-push.ts -> lib/gnet-exchange-writer.ts`.
- **Fix:** the case pins what matters: in the closure only `lib/gnet-push.ts` imports the writer.
- **Committed in:** `e31fe19f`

**2. Two cases added beyond the plan:** one added import on the real graph is reported with its chain (Task 2), and a failed background refresh keeps the rows and the sign (Task 1).

No source file was changed by Task 2, and the scan found no offender.

## Declared limits

- **Outside the evidence section a failed vehicle read still reads as "no vehicle"**, unchanged by instruction: the list and board show `No vehicle` / the booked class, and the GNet push block of the same booking view prints `Vehicle: not chosen. GNet has no vehicle details.` That last line can be in a picture taken for GNet. The new `trip_vehicle_unread` mark is there for a later fix.
- A booking without `driver_id` is not asked about, so its item 4 reads `not chosen` as before. Since Phase 97 every driver change writes `driver_id`; a legacy assignment on a booking without one would not be seen.
- The scan starts from the four roots of the plan. A layout above the driver pages (`app/(internal)/layout.tsx`) is not a root, and a dynamic import built from a template string is not followed.
- The sign stays during a visible load error after a flagged answer (the plan asks for "keeps what was on screen").

## Verification

- Task 1: 12 files, 400 tests passed; `tests/BookingsTable.test.tsx` 119 passed, 2 failed (the two known cancel-dialog cases). `verify` skill before `8eb11080`: PASS (browser skipped).
- Task 2: 3 files, 110 tests passed.
- Follow-up: every test file that mentions the changed modules, `attachTripVehicles` or `trip_vehicle`, plus the scan and the colour test: 26 files, 967 passed, the same 2 known failures. The list and dispatch route tests, push engine and filter tests: 4 files, 258 passed.
- `npx tsc --noEmit`: 25 errors, the baseline, all under `tests/`. ESLint clean on the changed files.
- The full suite was not run here (the orchestrator runs it between waves).

## TDD Gate Compliance

Task 1 and the follow-up have a failing `test(100-42)` commit before their `fix(100-42)` commit. Task 2 changes a test only and has one `test(100-42)` commit, as the plan asks.

## Left for a browser (deploy day)

- The sign at 1280px and 375px, in both admin themes. It shows only when the database cannot filter, so it may need a forced answer.

## Threats

T-100-167 and T-100-168 are mitigated as planned. No new surface outside the threat model.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

This is the last plan of the gap-closure round. 100-26 (live apply) and 100-27 (owner actions) follow.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The nine changed files and this summary exist; commits 95ccb7dd, 8eb11080, e31fe19f, 5a736058 and f105d892 exist.
