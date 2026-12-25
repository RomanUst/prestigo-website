---
phase: 100-certification-tooling-evidence
plan: 24
subsystem: ui
tags: [gnet, admin-ui, exchange-log, keyset, security, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "GET /api/admin/gnet/exchange-log and /[id] (100-22): the paged log and the two body views of one exchange"
  - phase: 100-certification-tooling-evidence
    provides: "GnetExchangeEntry and formatExchangeTime (100-23)"
  - phase: 100-certification-tooling-evidence
    provides: "the Test sender state of the GNet section and its partners page test (100-16)"
provides:
  - "Admin tab 'Exchange log' at /admin/gnet/exchange-log: newest first, search, unlinked filter, paging, row JSON, read only"
  - "RESULT_FAMILY and NO_HTTP_ANSWER exported from GnetExchangeList"
affects: [100-26, 100-27, 100-29]

estimate:
  tokens: 60000
  tasks: 2
actuals:
  tokens: 12162
  tasks: 2
  commits: 4
commits: 4
plan_head_before: a4fe103d260c60137fafdd96452f33b8a3336108
plan_head_after: d291a142e7a2eb76ce864581fe48d2c253e53bd0

tech-stack:
  added: []
  patterns:
    - "A list page numbers its requests; the answer of a replaced one is dropped, and the same address is not sent twice while it runs"
    - "A row detail stays mounted once opened and is only hidden, so its bodies are asked for once"

key-files:
  created:
    - "app/(internal)/admin/(dashboard)/gnet/exchange-log/page.tsx"
    - components/admin/gnet/GnetExchangeLogPanel.tsx
    - tests/admin-gnet-exchange-log-panel.test.tsx
  modified:
    - components/admin/gnet/GnetTabs.tsx
    - "app/(internal)/admin/(dashboard)/gnet/layout.tsx"
    - components/admin/gnet/GnetExchangeList.tsx
    - tests/admin-gnet-partners-page.test.tsx

key-decisions:
  - "The GNet section subtitle now names the exchange log, as the UI contract says; so the layout file changed"
  - "A refresh that fails keeps the rows on screen; a failed load with another filter shows no rows of the old one"
  - "The filter controls stay enabled while a page loads: a newer choice replaces the running request"

requirements-completed: [CERT-02]

coverage:
  - id: D1
    description: "Third tab, page and table with time, direction and kind, transaction id, booking link or 'No booking', answer (T26)"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "npx vitest run tests/admin-gnet-exchange-log-panel.test.tsx tests/admin-gnet-partners-page.test.tsx"
        status: pass
    human_judgment: false
  - id: D2
    description: "Loading, load error with retry, three empty states; transaction id and message are text only"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/admin-gnet-exchange-log-panel.test.tsx#GnetExchangeLogPanel: states"
        status: pass
    human_judgment: false
  - id: D3
    description: "Exact search on submit only (T27), unlinked filter, Refresh log, Show 50 older, one request per press"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/admin-gnet-exchange-log-panel.test.tsx#GnetExchangeLogPanel: search by transaction id (T27)"
        status: pass
      - kind: unit
        ref: "tests/admin-gnet-exchange-log-panel.test.tsx#GnetExchangeLogPanel: Show 50 older"
        status: pass
    human_judgment: false
  - id: D4
    description: "Show JSON adds a detail row with the shared entry and both boxes, bodies asked once per row"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/admin-gnet-exchange-log-panel.test.tsx#GnetExchangeLogPanel: the row detail"
        status: pass
    human_judgment: false
  - id: D5
    description: "Look and fit of the tab: table at 1280px and 768px, long values cut to one line, opened detail row, both themes"
    requirement: CERT-02
    verification: []
    human_judgment: true
    rationale: "No browser and no dev server were available to the executor"

duration: 6min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 24: Exchange log tab Summary

**The GNet admin section has a third, read-only tab that lists every exchange newest first, also the requests that never became a booking, with exact transaction search, an unlinked filter, keyset paging and the JSON of one row on demand.**

## Performance

- **Duration:** about 6 min
- **Started:** 2026-12-22T16:26:46Z
- **Completed:** 2026-12-22T16:32:00Z
- **Tasks:** 2
- **Files:** 3 created, 4 modified

## Accomplishments

- A refused NEW, a QUOTE or an invalid payload is now visible in the admin, as "No booking".
- One transaction can be found by its whole id; nothing is sent while typing.
- The JSON of a row uses the viewer of plan 100-23; no second JSON viewer.

## Task Commits

1. **Task 1 (tracer): tab, page, table and states** - `2f101f84` (test), `10d9b221` (fix)
2. **Task 2: search, filter, paging, row detail** - `81db7b3a` (test), `d291a142` (fix)

Tracer gate: the Task 1 verify was re-run after its commit (99 of 99 passed) before Task 2.

## Layout file

`app/(internal)/admin/(dashboard)/gnet/layout.tsx` **changed**: a third tab needs nothing there, but the UI contract (S12 copy table) replaces the section subtitle with "Partner accounts, vehicle types and the exchange log for reservations that arrive from GNet."

## Deviations from Plan

**1. [Rule 3 - Blocking] Two constants exported from the exchange list**
- **Found during:** Task 1
- **Issue:** the Answer cell needs the same result colours and the same "No HTTP answer" text as the entry; both were private to `GnetExchangeList.tsx`.
- **Fix:** `RESULT_FAMILY` and `NO_HTTP_ANSWER` are exported. No behaviour change. The file is not in the plan's list.
- **Committed in:** `10d9b221`

**Total deviations:** 1. No scope change.

## TDD Gate Compliance

Each task has a `test(100-24)` commit before its `fix(100-24)` commit. The RED run of Task 1 used throwaway stubs of the panel and the page that were never committed (13 cases failed on assertions); the RED run of Task 2 ran against the Task 1 panel (18 new cases failed, 13 passed).

## Verification

- `npx vitest run` on `admin-gnet-exchange-log-panel`, `gnet-exchange-list`, `driver-trip-test-mark`, `admin-gnet-partners-page`, `admin-no-hardcoded-colors`, `admin-gnet-exchange-log`, `admin-gnet-vehicle-types-page`, `driver-cabinet-isolation`: 8 files, 249 tests passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none in the changed files. `npx eslint --quiet` on the changed files: clean.
- Not checked: no browser.

## Provisional owner choices

D-30 and UI choice 14 (the log tab), built as recommended:

1. Search by transaction id (whole id only) plus the checkbox "Only requests without a booking", 50 rows at a time with "Show 50 older". The alternative was the search only.
2. Read only: no control on the tab changes or deletes anything.

Choices made here (not in the UI contract):

3. A row without an HTTP status reads "No HTTP answer", as in the booking view's list.
4. An empty search does nothing, or removes the active search.
5. "Refresh log" and a filter change close the opened rows; "Show 50 older" keeps them open.

## Left to check in a browser (deploy day, plan 100-27)

- The table at 1280px and 768px: it scrolls inside its box, a long transaction id and message are cut to one line.
- An opened detail row in both themes; a long JSON does not widen the table.
- The header row wraps cleanly at a narrow width.

## Known limits

- With the search and the checkbox both on, a transaction that has a booking gives "Check the ID or clear the search." although the checkbox is what hides it.
- While the load error box is shown there are two "Refresh log" buttons (header and box); both do the same.

## Issues Encountered

None.

## Threats

T-100-99 to T-100-101 are mitigated as planned, each with test cases (markup case, one link built with `encodeURIComponent`, submit-only search and one request per press). The page sits under the admin dashboard layout and reads only the guarded routes of plan 100-22. No package was installed, no new surface and no stubs.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Plan 100-26: after deploy open the tab and press "Show 50 older" once (the keyset has only run against a test double).
- Plan 100-27: add the browser checks above.
- Plan 100-29 is not affected by the two new exports.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The created files, the summary and the four task commits exist.
