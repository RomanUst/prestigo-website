---
phase: 97-reliable-status-delivery
plan: 10
subsystem: ui
tags: [gnet, admin-ui, push-status]
status: complete

requires:
  - phase: 97-reliable-status-delivery
    provides: GnetPushSummary on list rows, gnetPushMarkers and GNET_PUSH_MARKER_LABELS (97-08), BadgeShell families and the booking-view block (97-09), gnet_update answer of the partner-price route (97-07)
provides:
  - GnetPushMarker chips for failed push, refused cancel, awaiting close and declined
  - markers in the bookings list (table and mobile card) and red flags on the dispatch board card
  - partner-price save note that follows gnet_update
affects: []

plan_head_before: c169148dd5da324c115b56fd66e58f6617b8d5e4
plan_head_after: b23e8429cf5e73ecc78ed3e58e58647f84a2823c

actuals:
  tokens: 14000
  tasks: 3
  commits: 6

key-files:
  created:
    - components/admin/gnet/GnetPushMarker.tsx
    - tests/gnet-push-marker.test.tsx
  modified:
    - components/admin/BookingsTable.tsx
    - components/admin/dispatch/BoardCard.tsx
    - components/admin/TripEditPanel.tsx
    - tests/BookingsTable.test.tsx

key-decisions:
  - "The declined chip reads 'Declined by us: <DECLINE_REASON_LABELS label>'; the office comment and the GNet error text never reach a list or board chip (T-97-34); the failed chip only carries the code in its title"
  - "Board flags are added for push_failed and cancel_refused only, directly after the 'gnet' flag (before Substitution); awaiting close and declined stay in the list and the booking view"
  - "The partner-price note is looked up with an own-property check, so a value such as 'toString' from the answer cannot hit the prototype; anything unknown gives 'Saved.'"

requirements-completed: [STAT-02, STAT-09, STAT-10]
---

# Phase 97 Plan 10: Markers in the list and on the board

A failed GNet push, a refused cancel, an unclosed completed trip and a decline now show on the bookings list, and the first two on the dispatch board, so nothing waits unnoticed.

## What was built

- **GnetPushMarker** (`components/admin/gnet/GnetPushMarker.tsx`): chips from `gnetPushMarkers(booking.gnet?.push)` in display order. Danger family for 'GNet push failed' (title holds the failed code), 'GNet refused cancel' and 'Declined by us: <preset reason label>'; amber for 'Awaiting close'. `only` filters kinds. Renders nothing for a site booking, a null push, a missing gnet snapshot or a quiet summary. Presentational, no fetch.
- **BookingsTable**: the marker sits beside the status badge in the Status column and on the mobile card (same flex-wrap row as the no-show chip).
- **BoardCard `flagsOf`**: flags `gnet-push-failed` and `gnet-cancel-refused` directly after the `gnet` flag; other flag orders are unchanged.
- **TripEditPanel PartnerPriceField**: after a save the note is chosen from `gnet_update` (queued, with_confirm, not_sent_completed, not_sent_closed), unknown or missing gives 'Saved.'; the GET note from last_push_error / last_push_status is unchanged.

## Verification

- `npx vitest run` on tests/gnet-push-marker.test.tsx (new, 22 cases), tests/BookingsTable.test.tsx, tests/dispatch-board.test.tsx, tests/booking-detail-panel.test.tsx, tests/gnet-push-status-block.test.tsx, tests/gnet-push-dialogs.test.tsx, tests/trip-route-section.test.tsx, tests/admin-booking-tour-display.test.tsx: all pass except the two known BookingsTable cancel-dialog cases (card_hold, captured).
- `npx eslint --quiet` on the four components and the two test files: clean.
- `npx tsc --noEmit`: 25 errors, all in `tests/` (baseline); none in `components/`, `app/` or `lib/`.
- No euro sign in the new component. No browser check (no dev server, per the run rules).
- The project `verify` skill is not in this worktree; its checks were run by hand.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Table integration cases live in tests/BookingsTable.test.tsx**
- **Found during:** Task 1
- **Issue:** the plan lists only tests/gnet-push-marker.test.tsx, but the "marker next to the status badge on desktop and on the mobile card" behaviour needs the table's fetch/panel fixtures that already live in tests/BookingsTable.test.tsx.
- **Fix:** two cases added there (desktop shows the marker and a row without push shows none; mobile shows it in both the table and the card, which are both in the DOM under jsdom); the fixture type got `gnet?: Record<string, unknown> | null`.
- **Files modified:** tests/BookingsTable.test.tsx
- **Commit:** da57eeff, b23e8429

**2. Partner-price tests render TripEditPanel** in tests/gnet-push-marker.test.tsx (the plan's stated alternative), because tests/booking-detail-panel.test.tsx does not exercise the field.

The tasks were committed as a failing-test commit followed by the implementation, so six commits instead of three.

## Open notes for the orchestrator

- STAT-10 browser check of the list, board and booking view is still a human step.
- Nothing in this plan touched the status moves of BookingsTable (the 97-09 note about a `cancelled` move for a pending GNet row is unchanged).

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model (T-97-34 mitigated and asserted by tests: no GNet error text, no decline comment in markers; T-97-35 accepted, the board shows the fixed label only).

## Self-Check: PASSED

components/admin/gnet/GnetPushMarker.tsx and tests/gnet-push-marker.test.tsx exist; commits 5ed844be, da57eeff, a63287c2, 3bdb89fe, a50664ff and b23e8429 are on the branch.
