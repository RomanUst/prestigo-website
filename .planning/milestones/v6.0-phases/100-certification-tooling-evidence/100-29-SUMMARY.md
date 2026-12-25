---
phase: 100-certification-tooling-evidence
plan: 29
subsystem: ui
tags: [gnet, admin-ui, evidence, security, xss, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "GET /api/admin/bookings/[id]/gnet-evidence (100-22): exchanges, partner events, partner values, log start"
  - phase: 100-certification-tooling-evidence
    provides: "GnetExchangeList (100-23): the exchange in time order"
  - phase: 100-certification-tooling-evidence
    provides: "BookingDetailPanel as left by 100-19 and 100-28"
provides:
  - "GnetEvidenceSection: eight read-only evidence items, closed by default, one request on opening"
  - "The section mounted under the change history of a GNet booking only"
affects: [100-26, 100-27]

estimate:
  tokens: 80000
  tasks: 3
actuals:
  tokens: 13428
  tasks: 3
  commits: 6
commits: 6
plan_head_before: e0ea12fad80b6b868026dce9f356fbb70cd48fd7
plan_head_after: a4f601495f0f83c6fd20db7a311b74af85d47fe0

tech-stack:
  added: []
  patterns:
    - "A lazy read inside the booking view: state and failure stay in the section, a part that is not a list reads as not read"
    - "A partner value is tied to its event by comparing the two instant strings"

key-files:
  created:
    - components/admin/gnet/GnetEvidenceSection.tsx
    - tests/gnet-evidence-section.test.tsx
  modified:
    - components/admin/BookingDetailPanel.tsx
    - tests/booking-detail-panel.test.tsx

key-decisions:
  - "Item 5 adds the name sign from reservation.nameSign: the office read keeps it apart from the notes"
  - "The status before a partner cancel comes from the partner_cancel history row of the same instant; the evidence answer has no status field"
  - "The disclosure button has the id gnet-evidence-button-{id} so the region can be named by it"
  - "Partner event times use the exchange format (Prague time with year and seconds)"

patterns-established: []

requirements-completed: []

coverage:
  - id: D1
    description: "Closed by default: no body and no request; a button in the heading controls the body"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-evidence-section.test.tsx#is closed on mount: no body in the DOM and no request (T15)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Items 1 to 5 from the booking on screen, at once, in order"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-evidence-section.test.tsx#GnetEvidenceSection: items 1 to 5 from the booking on screen"
        status: pass
    human_judgment: false
  - id: D3
    description: "Items 6 to 8 from one request, with loading, empty, unreadable and failed states"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-evidence-section.test.tsx#GnetEvidenceSection: one request"
        status: pass
    human_judgment: false
  - id: D4
    description: "Partner text is text only; no raw-HTML prop; no input, no new status region, no duplicate id"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-evidence-section.test.tsx#renders partner values, field names and reasons as text only"
        status: pass
      - kind: unit
        ref: "tests/gnet-evidence-section.test.tsx#uses no raw-HTML prop (T21)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Mounted under the change history for GNet bookings only; the panel makes no evidence request; a failed one stays inside the section"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/booking-detail-panel.test.tsx#BookingDetailPanel - GNet evidence section (Phase 100 plan 29)"
        status: pass
    human_judgment: false
  - id: D6
    description: "Look, scroll position, keyboard path and the values of a real booking in a browser"
    requirement: CERT-02
    verification: []
    human_judgment: true
    rationale: "No browser was available and no query has run against a real database"

duration: 6min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 29: GNet evidence section Summary

**The booking view of a GNet reservation now has one read-only section, closed by default, that shows the eight things GNet asks to see in a fixed order: five from the booking on screen, three from one request.**

## Performance

- **Duration:** about 6 min
- **Started:** 2026-12-22T16:45:37Z
- **Completed:** 2026-12-22T16:51:21Z
- **Tasks:** 3
- **Files:** 4 (2 created, 2 changed)

## Accomplishments

- Pickup date and time as stored, the route with stops, address parts and airport line, the passengers, the vehicle and every note with what the driver sees.
- Every applied and refused change with old and new values, every cancel with our answer, and the exchange list.
- Nothing is requested until the section is opened; a failed request leaves items 1 to 5 and offers `Try again`.

## Task Commits

1. **Task 1 (tracer): the disclosure and items 1 to 5** - `3071054e` (test), `ec1a567d` (security)
2. **Task 2: items 6 to 8 and the states** - `ed6ba58c` (test), `8b7048a7` (security)
3. **Task 3: the section in the booking view** - `ebdd9db3` (test), `a4f60149` (fix)

Tracer gate: the Task 1 verify was re-run after its commit (42 of 42 passed) before Task 2.

## Decisions Made

- The contract names the region by its button and also lists the ids the section may write. The button got one more id (`gnet-evidence-button-{id}`); it is unique per booking.
- Chips: `Applied` green, `Refused` amber, `Cancelled` red (the colour of the cancelled booking status).
- The footer "To change what the driver sees, use Partner notes above." shows only when that block exists (a name sign alone has none).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The name sign would have been missing from the notes**
- **Found during:** Task 1
- **Issue:** `lib/reservation-content.ts` puts the name sign in `reservation.nameSign`, not in `reservation.notes`, so a list over the notes alone never shows it, although the contract counts it in.
- **Fix:** Item 5 adds it as the last row, `Shown to the driver` (the office cannot switch it off).
- **Committed in:** `ec1a567d`

**2. [Rule 2 - Missing Critical] A wrong answer must not break the booking view**
- **Found during:** Task 2
- **Issue:** A 200 answer with missing or wrong parts would throw while rendering and take the whole panel with it.
- **Fix:** A body that is not an object is a failed request; a part that is not a list reads as "could not be read". Tested.
- **Committed in:** `8b7048a7`

**3. [Rule 1 - Bug] One panel test matched other alerts**
- **Found during:** Task 3
- **Issue:** The failed-fetch case looked for any alert of the whole panel.
- **Fix:** Scoped to the section.
- **Committed in:** `a4f60149`

---

**Total deviations:** 3 auto-fixed (2 bugs, 1 missing critical). No new screen text.

## TDD Gate Compliance

Each task has a `test(100-29)` commit before its implementation commit, which carries `security(100-29):` or `fix(100-29):` as the plan asks. RED runs: Task 1 against a throwaway stub that was never committed (15 of 16 failed, the static T21 passed), Task 2 20 new cases failed, Task 3 5 failed (the two "no element" cases passed already).

## Verification

- 23 test files that mention the panel or the reused modules, plus the exchange list, the driver static scan (T14) and the colour guard: 827 passed, 2 failed. The 2 are the known cancel-dialog cases of `tests/BookingsTable.test.tsx`.
- `npx tsc --noEmit`: 25 errors (baseline), none in the changed files. `npx eslint --quiet` on the four files: clean.

## Provisional owner choices

1. **D-26 (owner choice 7):** the section sits inside the booking view and is closed by default.
2. **UI choice 12:** under the change history, headings with the robot check ids, read-only notes. The alternative is the section right under the GNet fields at the top.

## Left to check in a browser (deploy day, plan 100-27)

- Opening causes no scroll jump; items 1 to 5 appear at once and 6 to 8 after the request.
- Keyboard path: the section button, `Reload evidence`, `Address parts`, `Show JSON`; focus rings visible. After `Try again` the focus is not kept, because the button is replaced by the loading lines.
- Both admin themes and 375px: long addresses, values and notes wrap. The chevron turns, and does not animate under reduced motion.
- One real GNet booking after migration 116: an applied change shows old and new values, and an accepted cancel shows `Status before the cancel`. Both rely on the two instants being printed the same, which has only run against a test double.

## Known limits

- Items 1 to 5 show what the booking on screen holds and have no "could not read" line. If the list could not read the reservation content, item 3 says `No passenger list stored.` and item 5 `The partner sent no notes.` Reload the list before showing such a booking to GNet.
- A GNet booking from before Phase 96 whose partner text is only in the booking's Notes field also reads `The partner sent no notes.` in item 5.
- `Reload evidence` asks for items 6 to 8 again; items 1 to 5 follow the booking list.

## Issues Encountered

None.

## Known Stubs

None.

## Requirements

`CERT-02` is not marked complete: sibling plans that declare it are still open (`requirements.ready-ids` answers 0 of 1).

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- For 100-26: after migration 116 open the section of one GNet booking (items 6 and 7 read "Could not read the partner requests." before it).
- For 100-27: the browser checks above.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The four files and the six task commits exist.
