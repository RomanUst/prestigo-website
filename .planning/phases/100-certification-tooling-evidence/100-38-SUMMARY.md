---
phase: 100-certification-tooling-evidence
plan: 38
subsystem: ui
tags: [gap-closure, gnet, admin-ui, exchange-log, error-boundary, security, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "GnetExchangeList (100-23), GnetExchangeLogPanel (100-24), lib/gnet-exchange-log.ts (100-34 to 100-36)"
provides:
  - "isExchangeRow, isExchangeLogRow and isBodyView in the pure exchange-log module"
  - "AdminSectionBoundary, the error boundary of one admin section; the Exchange log tab is wrapped in it"
  - "An own empty state for search plus 'Only requests without a booking'"
affects: [100-39, 100-27]

estimate:
  tokens: 90000
  tasks: 3
actuals:
  tokens: 5068
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 028b1695cd510e3aba8f63be9cb8bb2c3bdc540d
plan_head_after: bd68b177afbebf52bffad68bbd0c1fa05ffad686

tech-stack:
  added: []
  patterns:
    - "An admin screen checks each element of a list answer on receipt, with a guard of the pure module"
    - "A render fault is held by AdminSectionBoundary around one section, never by a route-level error screen"

key-files:
  created:
    - components/admin/AdminSectionBoundary.tsx
    - tests/admin-section-boundary.test.tsx
  modified:
    - lib/gnet-exchange-log.ts
    - components/admin/gnet/GnetExchangeList.tsx
    - components/admin/gnet/GnetExchangeLogPanel.tsx
    - app/(internal)/admin/(dashboard)/gnet/exchange-log/page.tsx
    - tests/gnet-exchange-list.test.tsx
    - tests/admin-gnet-exchange-log-panel.test.tsx

key-decisions:
  - "isExchangeRow checks every value an entry prints, not only id, time, kind and direction: an object in message or transactionId would throw too"
  - "The boundary retries only a fault that was already on screen when resetKey changed"
  - "All cases of the log panel test that render 50 rows have the 15-second time-out, not only the two the review named"

patterns-established:
  - "In a test that renders a long table, find a button by its text: a role query over the whole table is the slow part"

requirements-completed: [CERT-02]

coverage:
  - id: D1
    description: "A page of the log with one bad row reads as a load error; an older bad page keeps the rows on screen"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/admin-gnet-exchange-log-panel.test.tsx (UWR-03 cases)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The three guards, and a body answer without its value or byte count shown as 'Could not load this JSON.'"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-list.test.tsx#the guards of an answer (UWR-03)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Search plus the checkbox no longer denies an exchange that exists"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/admin-gnet-exchange-log-panel.test.tsx#the empty state of each filter combination (UWR-06)"
        status: pass
    human_judgment: false
  - id: D4
    description: "A render fault in the Exchange log tab stays in the tab, with a fixed line and a code-only log"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/admin-section-boundary.test.tsx"
        status: pass
    human_judgment: false
  - id: D5
    description: "Look of the fallback line in both themes, and the JSON box with a screen reader"
    requirement: CERT-02
    verification: []
    human_judgment: true
    rationale: "No browser or screen reader was used"
  - id: D6
    description: "The five new sentences"
    requirement: CERT-02
    verification: []
    human_judgment: true
    rationale: "Provisional copy for the owner"

duration: 13min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 38: Exchange list and log tab after code review Summary

**Log answers are now checked element by element on receipt, a render fault in the Exchange log tab stays in the tab behind AdminSectionBoundary, and the combined filter no longer says an exchange does not exist.**

## Performance

- **Duration:** about 13 min
- **Completed:** 2026-12-22T19:55:40Z
- **Tasks:** 3
- **Files modified:** 8 (2 new)

## Accomplishments

- UWR-03 (log tab): `readPage` accepts a page only when every row passes `isExchangeLogRow`. A bad first page shows the load error, a bad older page shows the older-rows error and keeps what is on screen.
- UWR-03 (list): a body answer is read through `isBodyView`; `json` without a value and `too_large` without a number of bytes show the existing load error.
- UWR-06: a fourth empty state for search plus checkbox.
- UWR-08: the full-page cases use a lighter fixture, find buttons by text and have a 15-second time-out.
- UIN-07: the JSON box is a named group. No live region and no id added.

## Task Commits

1. **Task 1 (tracer): guards, reader, list** - `9002d41d` (test), `2ae28a37` (security)
2. **Task 2: combined empty state, slow cases** - `5534c8cb` (test), `73c1418e` (fix)
3. **Task 3: AdminSectionBoundary and its mount** - `00dec033` (test), `bd68b177` (security)

Tracer gate: the Task 1 verify set was run before its commit with a longer time-out (707 of 707), because of the load on the machine; the same files passed again at the default time-out after Task 3.

## Interface for plan 100-39

`components/admin/AdminSectionBoundary.tsx`, **default export**, a client component:

| Prop | Type | Use |
|------|------|-----|
| `children` | `React.ReactNode` | The section |
| `resetKey` | `string \| number`, optional | When it changes while the fallback is on screen, the children are tried again. 100-39 passes the booking id |

Without a fault it renders the children with no element of its own. The fallback is `p data-testid="admin-section-fault"`. The log line is `[admin/section-boundary] code=render_fault`.

Guards in `lib/gnet-exchange-log.ts`: `isExchangeRow(value: unknown)` requires `id`, `at`, `kind` (text), `direction` (`in`/`out`), `transactionId` and `message` (text or null), `httpStatus` (number or null), `success` (boolean or null), `erased` (boolean). The test fixtures of the evidence section already have all of them.

**The booking view's list is not checked yet:** `GnetExchangeList` still trusts its `rows` prop. 100-39 checks the rows with `isExchangeRow` where the evidence answer arrives, as planned.

## Tests and checks

- The 10 test files that name the changed modules: 849 passed.
- The parallel-load set of Task 2 (10 component files): 535 passed, at the default time-out.
- `npx tsc --noEmit`: 25 errors, the baseline, all under tests/.
- `npx eslint --quiet` on the changed files: clean.
- With a load average of 50 to 150 (the full suite running beside), 5-second time-outs appeared: the slow panel cases before Task 2, and once `tests/driver-trip-test-mark.test.tsx > trip sheet loader (S9) > selects bookings.is_test and no other new column`. That case is not touched by this plan; it passed with a longer time-out and in the later runs. Under a heavier load it can time out again.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] The row guard checks all printed values**
- **Found during:** Task 1
- **Issue:** with only id, time, kind and direction checked, an object in `message` or `transactionId` would still throw during render.
- **Fix:** `isExchangeRow` also checks the four nullable values and `erased`.
- **Files modified:** lib/gnet-exchange-log.ts, tests/gnet-exchange-list.test.tsx
- **Committed in:** `2ae28a37`

**2. [Rule 1 - Bug] More than the two named test cases were near the time-out**
- **Found during:** Task 2
- **Issue:** `keeps the rows and the button when an older page fails` also timed out (5721 ms), and `reads Loading... and is disabled` took 4737 ms.
- **Fix:** every case that renders a full page got the lighter fixture and the 15-second time-out (six cases).
- **Files modified:** tests/admin-gnet-exchange-log-panel.test.tsx
- **Committed in:** `73c1418e`

---

**Total deviations:** 2 auto-fixed. No file outside the plan's list.

## TDD Gate Compliance

Each task has a `test(100-38)` commit that failed before its code commit: Task 1, 39 failing cases (one of them the old time-out); Task 2, 2 failing cases; Task 3, the test file could not load without the component.

## Provisional owner choices

New sentences, as built:

1. Empty state heading (search plus checkbox): `No request without a booking has this transaction ID`
2. Empty state body: `The match is exact. Untick "Only requests without a booking" to see an exchange that became a booking.`
3. Boundary line: `This part could not be shown. Reload the page.`
4. Legend under a JSON: `[not stored] is a value we do not keep for a request without a booking or for an erased booking: passenger and contact details, addresses, notes and fields we do not know.`
5. Helper above the log, last sentence: `A request that did not become a booking is kept without passenger details, addresses and notes.`

## Left for a browser (deploy day)

- The fallback line in the light and the dark theme (it cannot be provoked without a fault; a look at the style is enough).
- The keyboard path over a JSON box with a screen reader: it should announce the group and its name.
- The new empty state on the Exchange log tab: search a booked transaction id with the checkbox ticked.

## Declared limits

- React reports a caught render error to the browser console on its own, with its message. The boundary's own line carries a code only; the screen shows none of it. Not checked in a browser.
- The boundary holds render faults only, not faults in event handlers or in a promise.

## Issues Encountered

None besides the time-outs under load described above.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- **100-39:** wrap the evidence section in `AdminSectionBoundary` with the booking id as `resetKey`; check the exchange rows with `isExchangeRow`.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The eight files of this plan and the six task commits exist.
