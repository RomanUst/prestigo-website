---
phase: 100-certification-tooling-evidence
plan: 39
subsystem: ui
tags: [gap-closure, gnet, admin-ui, evidence, security, error-boundary, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "GnetEvidenceSection (100-29), isExchangeRow and AdminSectionBoundary (100-38), GET /api/admin/bookings/[id]/gnet-evidence (100-22)"
provides:
  - "Evidence items 3 to 5 tell 'could not read' from 'the partner sent none' and show the old Notes field of an older reservation"
  - "Items 6 to 8 carry their load time; a reload keeps the previous answer on screen"
  - "The three lists of the evidence answer are checked element by element; the section is inside AdminSectionBoundary"
affects: [100-26, 100-27]

estimate:
  tokens: 90000
  tasks: 3
actuals:
  tokens: 9525
  tasks: 3
  commits: 7
commits: 7
plan_head_before: 224cca7d2ac6dd3c3c03fe25294e90221f6548b4
plan_head_after: 3ceed52c655d1a24b55f960dad77491701b526a5

tech-stack:
  added: []
  patterns:
    - "A missing object from a list loader means 'could not read'; an empty one means 'none'"
    - "An answer that does not follow the list poll is dated on screen and stays while it is reloaded"

key-files:
  created: []
  modified:
    - components/admin/gnet/GnetEvidenceSection.tsx
    - components/admin/BookingDetailPanel.tsx
    - tests/gnet-evidence-section.test.tsx
    - tests/booking-detail-panel.test.tsx

key-decisions:
  - "The loaded-at line stands between item 5 and item 6, not beside Reload evidence: at the top of the section 'the fields above follow the booking' would be false"
  - "The old Notes field is shown under the same rule as the Notes cell of the booking view (no note rows apart from the name sign)"
  - "Items 6 to 8 are dated and reloaded by hand; no refetch on the list poll"
  - "A refused partner UPDATE or CANCEL is danger, as the colour table of the UI contract says (100-29 had it amber)"

patterns-established: []

requirements-completed: [CERT-02]

coverage:
  - id: D1
    description: "Items 3, 4 and 5 say 'could not read' when the content or the GNet info was not read; the load error claims the fields above only when both were read"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-evidence-section.test.tsx#GnetEvidenceSection: could not read is not \"none\""
        status: pass
    human_judgment: false
  - id: D2
    description: "Load time of items 6 to 8, a reload that keeps the answer and the open JSON box, a failed reload, no request on a poll"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-evidence-section.test.tsx#GnetEvidenceSection: the load time and the reload"
        status: pass
    human_judgment: false
  - id: D3
    description: "A list with one bad element reads as not read; danger chip for a refusal; the pointer needs an inbound cancel"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-evidence-section.test.tsx#GnetEvidenceSection: a list with one bad element reads as not read (UWR-03)"
        status: pass
      - kind: unit
        ref: "tests/gnet-evidence-section.test.tsx#GnetEvidenceSection: the chips and the pointer"
        status: pass
    human_judgment: false
  - id: D4
    description: "A render fault of the section stays inside it; a loaded answer never carries over to another booking"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/booking-detail-panel.test.tsx#keeps a render fault of the section inside it, and tries again for another booking (UWR-03)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Place of the loaded-at line at 375px, scroll position during a reload, the danger chip in both themes"
    requirement: CERT-02
    verification: []
    human_judgment: true
    rationale: "No browser was used"
  - id: D6
    description: "The seven new or changed sentences"
    requirement: CERT-02
    verification: []
    human_judgment: true
    rationale: "Provisional copy for the owner"

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 39: GNet evidence section after code review Summary

**The evidence section now says "could not read" where it said "the partner sent none", dates items 6 to 8 and keeps them during a reload, checks each element of its answer and holds a render fault inside itself.**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-22T20:13:57Z
- **Completed:** 2026-12-22T20:18:38Z
- **Tasks:** 3
- **Files modified:** 4

## Accomplishments

- UWR-01: a booking without a `reservation` object reads "could not read" in items 3 and 5, one without a `gnet` object in item 4. The old Notes field of an older reservation is shown in item 5. The load error no longer says the fields above are complete.
- UWR-02 and UIN-03: the load time is on screen in Prague time. Reload keeps the previous answer and any open JSON box, the control is disabled meanwhile, and a failed reload keeps the answer with its time.
- UWR-03 (evidence half): exchanges are checked with `isExchangeRow`, partner events and values with their own guards. The section is mounted inside `AdminSectionBoundary` with the booking id as `resetKey`, and keyed by the booking.
- UIN-01 and UIN-02: the refused chip is danger; the pointer to the exact answer needs a logged inbound cancel.

## Task Commits

1. **Task 1 (tracer): could not read versus none** - `297370f1` (test), `85dc2634` (security)
2. **Task 2: load time and reload** - `9264fb6d` (test), `a112e9cb` (security)
3. **Task 3: checked lists, chip, pointer, boundary** - `04161b69` (test), `974f30c4` (security), `3ceed52c` (fix)

Tracer gate: the Task 1 verify passed again after its commit (74 of 74) before Task 2.

## Tests and checks

- Task 3 sets: 7 files, 342 passed; 4 files that render the booking view, 109 passed.
- `verify` over this plan's diff before the last two commits: PASS (7 related test files, 329 passed; no price, secret, raw-HTML prop or message change; browser step skipped).
- `npx tsc --noEmit`: 25 errors, the baseline, all under tests/.
- `npx eslint --quiet` on the four files: clean.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The planned place of the loaded-at line would have made its sentence false**
- **Found during:** Task 2
- **Issue:** the plan puts the line beside `Reload evidence`, and the UI contract puts that control at the top right of the body, above item 1. There "The fields above follow the booking." points at nothing in the section.
- **Fix:** the control stays where the contract has it; the line stands between item 5 and item 6. The sentence is true there, and a screenshot of items 6 to 8 carries the date. The reload-failed line is under the control, where the press happens.
- **Files modified:** components/admin/gnet/GnetEvidenceSection.tsx
- **Committed in:** `a112e9cb`

**2. [Contract over earlier summary] Refused chip**
- Plan 100-29 listed "Refused amber" under its decisions. The colour table of the UI contract says danger for a refused partner request, and this plan follows the contract. The exchange result `Refused` of item 8 stays amber.
- **Committed in:** `974f30c4`

**3. [Rule 2 - Missing critical] The guards check every printed value**
- **Found during:** Task 3
- **Issue:** with only the fields the plan names, an object in `reasonText`, `oldValue` or `newValue`, or a field name that is not a text, would still throw during render.
- **Fix:** the event guard also checks `reasonText` and each field name; the value guard checks both values.
- **Committed in:** `974f30c4`

One existing case changed with the behaviour: "item 4 says when the requested type was not recorded" used `gnet: null`, which now means "not read"; it uses a GNet info with no requested type.

---

**Total deviations:** 3 (2 auto-fixed, 1 contract note). No file outside the plan's list.

## TDD Gate Compliance

Each task has a `test(100-39)` commit that failed before its code commit: Task 1, 13 failing cases; Task 2, 5; Task 3, 17.

## Provisional owner choices

New and changed sentences, as built:

1. Items 3 and 5, content not read: `Could not read this part. Reload the bookings list.`
2. Item 4, GNet info not read: `Could not read the partner's vehicle request. Reload the bookings list.`
3. Item 5, label of the old field: `Notes (stored before per-field notes)`
4. Error of items 6 to 8: `Could not load the partner requests and the exchange.`
5. Added to it only when the reservation content and the GNet info were both read: `The fields above come from the booking.`
6. Between item 5 and item 6: `Partner changes, partner cancel and the exchange were loaded at {time}. The fields above follow the booking.`
7. A reload that failed, under `Reload evidence`: `Could not reload. The answer below is from {time}.`

Choices:

- A dated answer with a reload, no automatic refetch.
- The place of sentence 6 (deviation 1). The alternative is beside the control with a different second sentence.

## Left for a browser (deploy day)

- The loaded-at line and the reload-failed line at 375px.
- The scroll position while a reload runs, and an open JSON box staying open.
- The danger chip of a refused request in both admin themes, and the look of the disabled `Reload evidence`.

## Known limits

- Item 4 still reads `Assigned vehicle: not chosen.` when the vehicle read failed: `attachTripVehicles` returns `null` for both, so the browser cannot tell. This is our assignment, not something the partner sent. Fixing it means changing `lib/fleet-vehicle.ts` and its other readers, outside this plan. Reload the list before showing a booking with a driver and no vehicle.
- When the content could not be read, item 2 shows the addresses without the airport line and the address parts and does not say so itself (items 3 and 5 do).
- A GNet booking with no `gnet_bookings` row at all would read "Could not read the partner's vehicle request".
- No query has run against a real database: after migration 116, check that items 6 to 8 of one real booking show lists and not "could not read".

## Issues Encountered

The `verify` gate was not run before the first two code commits (`85dc2634`, `a112e9cb`); their own tests, type check and lint were. It ran over the whole plan diff before `974f30c4` and `3ceed52c` and passed.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- **100-26:** after the apply, open `GNet evidence` of one GNet booking (see the last known limit).
- **100-27:** the browser checks above and the seven sentences.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The four files of this plan, this summary and the seven task commits exist.
