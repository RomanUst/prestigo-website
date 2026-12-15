---
phase: 95-reliable-intake-partner-mapping
plan: 11
subsystem: admin-ui
tags: [gnet, admin-ui, dispatch-board, bookings-list, security]
requires: ["95-06"]
provides:
  - "Bookings list: GNet vehicle line 2 (Requested + Substitution chip), New partner chip, price marker in the amount cell (desktop and mobile card)"
  - "Dispatch route enrichment: GET /api/admin/bookings/dispatch returns the same gnet object as the list route"
  - "Board and calendar cards: Substitution flag after GNet, price marker in board-amount"
  - "gnetHasNoPrice() shared predicate in GnetBookingBits"
affects: [95-09, 95-10]
tech-stack:
  added: []
  patterns:
    - "one enrichment helper (attachGnetInfo) wired into both admin list routes"
    - "marker in the amount slot rather than a flag, so the +N collapse can never hide it"
key-files:
  created: []
  modified:
    - components/admin/BookingsTable.tsx
    - components/admin/gnet/GnetBookingBits.tsx
    - components/admin/dispatch/BoardCard.tsx
    - app/api/admin/bookings/dispatch/route.ts
    - tests/BookingsTable.test.tsx
    - tests/dispatch-board.test.tsx
    - tests/admin-bookings-dispatch.test.ts
key-decisions:
  - "The amount column is a static 160 wide (was 100): column sizes are static in this table, so the widening applies to every row instead of only to the marker case"
  - "Mobile card reuses the desktop test ids (gnet-vehicle-line-, gnet-substitution-, gnet-new-partner-, gnet-price-marker-); both layouts are in the DOM, so tests scope by desktop-table / mobile-cards"
  - "gnetHasNoPrice() lives in GnetBookingBits next to GnetPriceMarker so the list, the board and the marker use one predicate"
requirements-completed: []
status: complete
commits: 4
plan_head_before: 83ea2ea4a91a118bb19efa017902f39198ed2407
plan_head_after: c1bf58cedf17fb674705a854ef89c61930c65c79
actuals:
  tokens: 6700
  tasks: 2
  commits: 4
---

# Phase 95 Plan 11: GNet flags in the bookings list and the dispatch board Summary

The bookings list, the dispatch board and the calendar now show what the partner asked for (Requested line, Substitution chip), whether the partner is new, and a "Calculating..." / "Price not calculated" marker instead of "0 CZK", all from the same `gnet` snapshot the detail panel reads.

## What was built

- `components/admin/BookingsTable.tsx`: for `booking_source === 'gnet'` rows only. Vehicle cell keeps the dispatched class on line 1 and adds line 2 `Requested: {TYPE}` (label size, muted, ellipsis, wrapping) with the Substitution chip when `gnetDisplay().substitution`; the line is absent when no type was recorded. A `New partner` chip (8px gap) follows the GNet chip while the partner is in review. The amount cell renders `GnetPriceMarker` (right aligned) instead of `{n} CZK` when `gnetHasNoPrice()`; the amount column grew from 100 to 160. The mobile card mirrors all three additions, each on its own wrapping line. Site rows are unchanged. Partner text is React text only (T-95-33); no timezone text (D-11).
- `components/admin/gnet/GnetBookingBits.tsx`: exported `gnetHasNoPrice()`; `GnetPriceMarker` now uses it.
- `app/api/admin/bookings/dispatch/route.ts`: `attachGnetInfo(await attachStops(bookings))` inside the existing try. Same explicit select as the list (no raw payload, no pickup zone, T-95-32); the route keeps its admin guard first.
- `components/admin/dispatch/BoardCard.tsx`: `flagsOf` appends `gnet-substitution` (amber `Substitution`, `board-gnet-substitution-{id}`) right after `GNet`; `board-amount` renders the marker instead of `0 CZK`; collapse rule untouched; driver line and pickup time untouched (D-14). Calendar cards reuse the same card content.

## Tasks and commits

| Task | Commit | What |
| ---- | ------ | ---- |
| 1 (tracer, RED) | cf392dd9 | failing list tests (11 cases, 6 failing) |
| 1 (tracer, GREEN) | 5c46e666 | list vehicle line, New partner chip, price marker, desktop and mobile |
| 2 (RED) | 3eb86e21 | failing route and board tests (5 failing) |
| 2 (GREEN) | c1bf58ce | dispatch route enrichment, Substitution flag, board-amount marker |

Tracer gate: auto mode not needed; the task `<verify>` (BookingsTable + colour guard) was re-run green before Task 2, no `blocking-human` gate.

## Verification

- `npx vitest run tests/BookingsTable.test.tsx tests/dispatch-board.test.tsx tests/admin-bookings-dispatch.test.ts tests/bookings-workspace.test.tsx tests/admin-no-hardcoded-colors.test.ts`: 241 tests, 239 pass, 2 fail (the pre-existing ones, below). `tests/dispatch-calendar.test.tsx` also passes (146 tests across the four board/route/colour/calendar files).
- `tests/BookingsTable.test.tsx` failing count: before 2 (of 98), after 2 (of 109). The two failures are the known "Found multiple elements with the role status" cases (card_hold variant D, captured full refund 88-REVIEW T4); no new `role="status"` element was added.
- `npx eslint --quiet` on the four changed source files: clean.
- `npx tsc --noEmit`: 25 errors before and after, all in `tests/` files not touched here.
- Backstops for `/gsd-verify-work` (need a browser, not covered by jsdom): 375px viewport wrapping of the list-row chip stack, and the 1280px check that "Price not calculated" is not clipped in the 160px amount column.

## Deviations from Plan

### Auto-fixed Issues

**1. [Plan wording] Amount column widened for every row**
- **Found during:** Task 1
- **Issue:** the plan allows widening 100 to 160 "if needed"; tanstack column sizes are static, so a per-row width is not possible and "Price not calculated" (uppercase, tracked) does not fit 100px.
- **Fix:** `size: 160` on the Amount column. Cell contents of site rows are unchanged.
- **Files modified:** components/admin/BookingsTable.tsx
- **Commit:** 5c46e666

**2. [Plan wording] `gnetHasNoPrice` added to GnetBookingBits.tsx**
- That file was not in the plan's `files_modified`; the list and the board both need to know when to hide the CZK amount, so the predicate that `GnetPriceMarker` already used was exported instead of duplicated. No behaviour change in the marker.
- **Commit:** 5c46e666

**Total deviations:** 2 (both small plan-scope notes). **Impact:** none on behaviour.

## Authentication gates

None.

## Known Stubs

None.

## Threat Flags

None. T-95-32 (dispatch enrichment leaks raw payload or pickup zone) is mitigated by reusing `attachGnetInfo` and its explicit column list; the route keeps its admin guard first. T-95-33 (stored XSS) is mitigated by React text rendering of the requested type. T-95-SC accepted (no installs).

## Requirements

MAP-01, MAP-02 and RECV-03 are shared with other plans of this phase that have no SUMMARY yet (`requirements.ready-ids` returned 0/3), so none is marked complete here.

## Self-Check: PASSED

- Modified files exist; `gnet-new-partner-` and `GnetPriceMarker` in `components/admin/BookingsTable.tsx`, `attachGnetInfo(` in the dispatch route, `GnetPriceMarker` and `Substitution` in `components/admin/dispatch/BoardCard.tsx`.
- Commits cf392dd9, 5c46e666, 3eb86e21, c1bf58ce exist on docs/95-context.
- Task 1 and Task 2 `<verify>` commands re-run green apart from the two pre-existing BookingsTable failures.
