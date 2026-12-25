---
phase: 100-certification-tooling-evidence
plan: 23
subsystem: ui
tags: [gnet, admin-ui, exchange-log, security, xss, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-exchange-log.ts (100-06): exchangeResult, exchangeKindLabel, the markers, ExchangeRow, BodyView"
  - phase: 100-certification-tooling-evidence
    provides: "GET /api/admin/gnet/exchange-log/[id] (100-22): the two body views of one exchange"
provides:
  - "GnetExchangeList: the exchange in time order, with caption, count, empty states and footer"
  - "GnetExchangeEntry: one exchange with JSON on demand and Copy JSON; bodies as text only"
  - "formatExchangeTime, formatExchangeDate, pragueDay in components/admin/gnet/pushTime.ts"
affects: [100-24, 100-27, 100-29]

estimate:
  tokens: 60000
  tasks: 2
actuals:
  tokens: 8967
  tasks: 2
  commits: 4
commits: 4
plan_head_before: 93c5836fee51782a635c55ee5a40868b6d44f1c6
plan_head_after: bda64aa960ddfff934603394c29a4677048f9f90

tech-stack:
  added: []
  patterns:
    - "A stored body has one way to the page: the text child of a pre"
    - "Bodies are asked for per exchange, both at once, only when a JSON is first opened"

key-files:
  created:
    - components/admin/gnet/GnetExchangeList.tsx
    - tests/gnet-exchange-list.test.tsx
  modified:
    - components/admin/gnet/pushTime.ts

key-decisions:
  - "A body the server stores as a string (a long GNet answer cut to text) is shown as that string, not as a quoted JSON string"
  - "GnetExchangeList takes an optional bookingCreatedAt so that a booking made since the log started is not called older than the log"
  - "The list takes rows as null for 'could not be read' and shows that line itself"
  - "The client uses row.erased from the read API; isErasedExchange takes database column names and stays server side"

patterns-established:
  - "Exchange times are Prague time built from formatToParts, so the text does not depend on the browser's date connector"

requirements-completed: [CERT-02]

coverage:
  - id: D1
    description: "One list, oldest first, one entry per exchange with time, kind, both lines, status, result and message"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-list.test.tsx#GnetExchangeList: one list, oldest first (T22)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Erased row, three empty states, unreadable log, fixed footer, Prague time for any browser zone"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-exchange-list.test.tsx"
        status: pass
    human_judgment: false
  - id: D3
    description: "JSON on demand with one request per exchange, body states, legends, retry"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-list.test.tsx#GnetExchangeEntry: JSON on demand"
        status: pass
    human_judgment: false
  - id: D4
    description: "Markup or script text in a body, message or kind creates no element; no raw-HTML prop"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-list.test.tsx#creates no element from markup or script text in a body (T20)"
        status: pass
      - kind: unit
        ref: "tests/gnet-exchange-list.test.tsx#uses no raw-HTML prop"
        status: pass
    human_judgment: false
  - id: D5
    description: "Look and keyboard path of the entry and the JSON box; Copy JSON on the production origin in Chrome and Safari"
    requirement: CERT-02
    verification: []
    human_judgment: true
    rationale: "No browser was available and no screen mounts the viewer yet; the clipboard is a test double here"

duration: 4min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 23: Exchange list viewer Summary

**One admin viewer shows a stored GNet exchange line by line in Prague time, opens both bodies with one request, renders them only as text inside a pre and copies exactly that text.**

## Performance

- **Duration:** about 4 min
- **Started:** 2026-12-22T15:52:15Z
- **Completed:** 2026-12-22T15:56:31Z
- **Tasks:** 2
- **Files:** 3 (2 created, 1 changed)

## Accomplishments

- The exchange reads in the order it happened: one entry per stored exchange, two lines, status, result chip, message.
- Hostile text cannot run: a body with an `img` error handler or a `script` tag stays text.
- Copy JSON writes the text on screen, and exists only beside it.

No screen mounts the viewer yet: plan 100-29 (booking view) and plan 100-24 (log tab) do.

## Task Commits

1. **Task 1 (tracer): the list and one entry** - `3ce36eaa` (test), `99719e76` (security)
2. **Task 2: JSON on demand and Copy JSON** - `ec5f2390` (test), `bda64aa9` (security)

Tracer gate: the Task 1 verify was re-run after its commit (43 of 43 passed) before Task 2.

## Exported components and props (for plans 100-24 and 100-29)

From `components/admin/gnet/GnetExchangeList.tsx`:

```ts
export interface GnetExchangeListProps {
  rows: ExchangeRow[] | null          // null = "Could not read the exchange log."
  logStartsOn: string | null          // 'YYYY-MM-DD'; null = the log has no row
  idSuffix: string                    // data-testid="gnet-exchange-list-{idSuffix}"
  bookingCreatedAt?: string | null    // pass booking.created_at, see below
}
export function GnetExchangeList(props: GnetExchangeListProps)

export interface GnetExchangeEntryProps {
  row: ExchangeRow
  defaultOpen?: boolean               // both boxes open on mount, one request at once
}
export function GnetExchangeEntry(props: GnetExchangeEntryProps)   // renders an <li>
```

- **100-29:** pass `bookingCreatedAt={booking.created_at}`. Without it an empty list always says "this booking is older", which is wrong for a booking made after the log started. The list shows its own caption, count line, empty texts, unreadable line and footer: do not repeat them in item 8.
- **100-24:** wrap the entry in a list in the detail row, for example `<ol style={{ listStyle: 'none', margin: 0, padding: 0 }}><GnetExchangeEntry row={row} defaultOpen /></ol>`. A row of `ExchangeLogRow` fits the prop. Key the detail by `row.id`.
- Test ids: `gnet-exchange-{rowId}`, `gnet-exchange-json-{rowId}-request` and `-answer`; box region ids `gnet-exchange-box-{rowId}-request` and `-answer`.

From `components/admin/gnet/pushTime.ts`: `formatExchangeTime(iso)` ("22 Dec 2026, 14:30:05"), `formatExchangeDate(iso)` ("22 Dec 2026"), `pragueDay(iso)` ("2026-12-22"). All Prague time, the input given back when it is not a date.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] Third empty text and the unreadable-log line**
- **Found during:** Task 1
- **Issue:** The plan's props (rows, log start day, id suffix) cannot tell "older than the log" from "newer than the log"; the UI contract has both texts, and showing "this booking is older" for a new booking is false.
- **Fix:** Optional `bookingCreatedAt`; a booking made on the first day of the log or later gets "No exchange recorded for this booking." with the best-effort note. Without the prop the behaviour is the plan's. `rows: null` shows "Could not read the exchange log.".
- **Committed in:** `99719e76` (the day comparison was corrected in `bda64aa9`: it first parsed formatted dates, which fails for "Sept")

**2. [Rule 2 - Missing Critical] `defaultOpen` on the entry**
- **Found during:** Task 2
- **Issue:** The log tab (S12) shows the same entry with both boxes open; the entry had no way to start open.
- **Fix:** The prop above, with two tests.
- **Committed in:** `bda64aa9`

**3. [Rule 1 - Bug] A body stored as text is shown as text**
- **Found during:** Task 2 (hand-over note from plan 100-14)
- **Issue:** `JSON.stringify` of a string body (a cut GNet answer, an HTML error page) would show one quoted line with escapes.
- **Fix:** A string value is the text of the pre as it is; everything else is `JSON.stringify(value, null, 2)`.
- **Committed in:** `bda64aa9`

---

**Total deviations:** 3 auto-fixed (2 missing critical, 1 bug).
**Impact on plan:** Same three files; no new string outside the UI contract.

## TDD Gate Compliance

Each task has a `test(100-23)` commit before its `security(100-23)` commit. Task 1 RED ran against throwaway stubs that were never committed (17 of 17 failed); Task 2 RED ran against the Task 1 component (14 new cases failed, 19 passed). The implementation commits carry `security(100-23):` instead of `feat`, as the plan asks.

## Verification

- `npx vitest run tests/gnet-exchange-list.test.tsx tests/admin-no-hardcoded-colors.test.ts tests/driver-trip-test-mark.test.tsx tests/driver-cabinet-isolation.test.ts`: 79 passed.
- Tests that use the push-time helpers or the blocks importing them (including `tests/gnet-partner-marker.test.tsx`): 83 passed.
- `npx tsc --noEmit`: 25 errors (baseline), none in the three files. `npx eslint --quiet`: clean.

## Provisional owner choices

UI choice 13 (the exchange list), built as recommended:

1. Exchange times show the year and the seconds, Prague time, under one caption; one time per exchange.
2. Result words `OK`, `Refused`, `Error` for our answers and `OK`, `Failed`, `No answer` for GNet's; a refusal is amber.
3. A JSON is loaded when it is opened; there is no "copy all". The markers `[redacted]` and `[not stored]` are explained under the box.

Choices made here:

4. A booking made on the same Prague day the log started is not called older than the log.
5. A body kept as text is shown as it was received, without quotes or escapes.

## Left to check in a browser (deploy day, plan 100-27)

- The entry and the JSON box in both admin themes, and at 375px: lines wrap, nothing is cut, the box scrolls inside 320px.
- Copy JSON on the production origin in Chrome and Safari; the pasted text is the full JSON.
- Keyboard path: Show JSON, the JSON box, Copy JSON; focus rings visible. A screen reader may not announce the `aria-label` of the `pre` (a generic element); the buttons carry full names.

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Plans 100-24 and 100-29 can mount the viewer. They should re-run `tests/driver-trip-test-mark.test.tsx` (the static scan) after mounting.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The three files, the summary and the four task commits exist.
