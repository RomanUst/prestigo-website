---
phase: 99-partner-updates-cancellations
plan: 06
subsystem: ui
tags: [gnet, admin, react, supabase, security, tdd]

requires:
  - phase: 99-01
    provides: "gnet_partner_events and gnet_bookings.reference_amount_eur (migration 116 file, not applied)"
  - phase: 99-02
    provides: "PartnerEventRow, summarizePartnerChanges, partnerChangeMarkers and the fixed marker labels"
provides:
  - "attachGnetInfo sets gnet.partner_changes from one gnet_partner_events query per page"
  - "loadPartnerChangeSummary(bookingId) for the 'Reviewed' answer of plan 99-10"
  - "GnetPartnerChangeMarker chips in the bookings list (desktop row and mobile card)"
  - "Board flags gnet-partner-cancel-refused, gnet-partner-update-refused, gnet-partner-changed, gnet-driver-not-seen"
affects: [99-10, 99-11]

actuals:
  tokens: 7200
  tasks: 2
  commits: 4
plan_head_before: 8105dca86d7350a482dd21a4e009f0e9a6ea136d
plan_head_after: 939276ca3569c6a8fd1d6a2b2b6a5cf1da6f0647

tech-stack:
  added: []
  patterns:
    - "Page-wide display enrichment: one query per source, each failure nulls only its own summary"

key-files:
  created:
    - components/admin/gnet/GnetPartnerChangeMarker.tsx
    - tests/gnet-partner-marker.test.tsx
  modified:
    - lib/gnet-booking-info.ts
    - components/admin/BookingsTable.tsx
    - components/admin/dispatch/BoardCard.tsx
    - tests/gnet-booking-info.test.ts

key-decisions:
  - "The Check the price chip takes its time from the newest unreviewed applied change that set the price mark, because the summary's priceCheck carries no time"
  - "loadPartnerChangeSummary returns null for a booking without a gnet_bookings row; its own log line names the booking id only (the shared events reader still logs the database error message)"
  - "partner_changes is optional on AdminBookingGnet, like push, so existing rows and fixtures keep compiling"

patterns-established:
  - "Partner change chips use PARTNER_CHANGE_MARKER_LABELS and a Prague time only"

requirements-completed: []  # CHG-01 and CHG-02 are shared with later Phase 99 plans and stay open.

coverage:
  - id: D1
    description: "One events query per page adds partner_changes to every GNet row; a failed read leaves it null and the row intact"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-booking-info.test.ts#attachGnetInfo: the partner change summary (Phase 99)"
        status: pass
    human_judgment: true
    rationale: "The query (.or filter and the driver_assignments embed) has only run against a test double; migration 116 is not applied anywhere."
  - id: D2
    description: "Fixed-label partner change chips in the bookings list, desktop row and mobile card"
    requirement: "CHG-02"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-marker.test.tsx#GnetPartnerChangeMarker"
        status: pass
      - kind: unit
        ref: "tests/gnet-partner-marker.test.tsx#BookingsTable: partner change chips"
        status: pass
    human_judgment: true
    rationale: "Layout was not looked at in a browser; long labels in the 120px status column may widen it or be cut off."
  - id: D3
    description: "Four partner flags on the dispatch board card"
    requirement: "CHG-02"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-marker.test.tsx#flagsOf - partner change flags on the board card"
        status: pass
    human_judgment: true
    rationale: "Not looked at in a browser; a card shows three flags and folds the rest into +N."
  - id: D4
    description: "loadPartnerChangeSummary returns one booking's fresh summary or null"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-booking-info.test.ts#loadPartnerChangeSummary (Phase 99)"
        status: pass
    human_judgment: false

duration: 6min
completed: 2026-12-22
status: complete
---

# Phase 99 Plan 06: Partner change chips in the list and on the board Summary

**The bookings list and the dispatch board now mark partner refusals, changes, unseen changes, price checks and partner cancels, read once per page from `gnet_partner_events` by `attachGnetInfo`. This code must not be deployed before migration 116 is applied.**

## Deploy order (read first)

`GNET_INFO_SELECT` now names `gnet_bookings.reference_amount_eur`, a column that only migration 116 adds. On a database
without 116 that whole read fails, and every GNet row of the list and the board loses its partner, mapping and status
push information (the bookings themselves still show). The separate events read would also fail. **Apply migration 116
before this code reaches production.**

## Performance

- **Duration:** about 6 min
- **Started:** 2026-12-21T23:02Z
- **Completed:** 2026-12-21T23:08Z
- **Tasks:** 2 of 2
- **Files:** 6 (2 created, 4 modified)

## Accomplishments

- `attachGnetInfo` runs one events query for all GNet ids of the page, next to the ledger query, with explicit columns.
- `GnetPartnerChangeMarker` sits next to both `GnetPushMarker` call sites of the bookings list.
- The board card flags a refused cancel, a refused change, an unreviewed change and a change the driver has not seen.
- `loadPartnerChangeSummary` is ready for plan 99-10.

## Task Commits

1. **Task 1 (tracer): events, enrichment, list chips** - `772876f1` (test), `cf92beb3` (security)
2. **Task 2: board flags and single-booking loader** - `6cd9ea40` (test), `939276ca` (security)

Tracer gate: the Task 1 verify was re-run after its commit (49/49) before Task 2 started.

## Verification

| Check | Result |
|---|---|
| `npx vitest run tests/gnet-booking-info.test.ts tests/gnet-partner-marker.test.tsx` | 58/58 pass |
| RED runs | 15 failed before Task 1, 7 failed before Task 2 |
| 29 test files that touch the list, board, enrichment or their routes | 947 of 949 pass; 2 pre-existing failures |
| `npx tsc --noEmit` | 25 errors, the baseline; none in the changed files |
| `npx eslint --quiet` on the changed files | clean |
| Added lines checked for price literals and secrets | none |
| New message keys | none (admin is English only) |
| Browser check | NOT RUN (no dev server for this executor) |
| Full test suite | not run (the orchestrator runs it between waves) |

The 2 failures are in `tests/BookingsTable.test.tsx` (cancel dialog, "multiple elements with the role status") and fail
the same way on a clean export of the base commit `8105dca8`. The plan's acceptance line "every test file that renders
BoardCard or BookingsTable still passes" is therefore met except for those two. Logged in `deferred-items.md`.

## Deviations from Plan

None in the code: the plan was carried out as written. The decisions above fill points the plan left open.

**Impact on plan:** none.

## Issues Encountered

- The first run of the list test did not find the mobile cards: they mount only under 768px. The test now sets the width.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 99-10 can import `loadPartnerChangeSummary` and `GnetPartnerChangeMarker`.
- 99-11: apply 116 before deploying, then open the bookings list and the dispatch board once on real data. That is the
  first real run of the events query, and the moment to look at the chip widths.
- The executor's generic worktree rule allows commits only on `agent-*` branches. The commits are on `docs/97-context`,
  as the orchestrator pinned, like plans 99-01 and 99-02.

---
*Phase: 99-partner-updates-cancellations*
*Completed: 2026-12-22*

## Self-Check: PASSED

- FOUND: the 6 files listed under key-files
- FOUND commits: 772876f1, cf92beb3, 6cd9ea40, 939276ca
