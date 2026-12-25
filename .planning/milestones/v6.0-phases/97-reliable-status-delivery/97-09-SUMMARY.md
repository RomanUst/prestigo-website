---
phase: 97-reliable-status-delivery
plan: 09
subsystem: ui
tags: [gnet, admin-ui, push-status]
status: complete

requires:
  - phase: 97-reliable-status-delivery
    provides: gnet-resend, gnet-decline and gnet-close routes, GnetPushSummary and the display helpers (97-08)
provides:
  - "GNet exchange" field on the booking view (GnetPushBlock)
  - Send again, Decline reservation and Close trip from the booking view
  - GnetDeclineDialog and GnetCloseTripDialog
affects: [97-10]

plan_head_before: fdc7c1c669cc82aa8649e47873890a67435fb20d
plan_head_after: 8596377f4cf952bf949d90a7bf50108ee3b9d9a7

actuals:
  tokens: 32000
  tasks: 3
  commits: 6

key-files:
  created:
    - components/admin/gnet/GnetPushBlock.tsx
    - components/admin/gnet/GnetDeclineDialog.tsx
    - components/admin/gnet/GnetCloseTripDialog.tsx
    - tests/gnet-push-status-block.test.tsx
    - tests/gnet-push-dialogs.test.tsx
  modified:
    - components/admin/BookingDetailPanel.tsx
    - tests/BookingsTable.test.tsx

key-decisions:
  - "GnetPushBlock patches the row through onPatched(id, { gnet: { ...gnet, push } }) after Send again and Close trip; a booking without a gnet snapshot is not patched"
  - "The decline dialog sends { reason } alone when the sanitized comment is empty, and { reason, comment } with the sanitized comment otherwise, so the preview and the request carry the same text"
  - "Server refusals show their reason code in the dialog (already_declined has its own sentence); the money rule of the Close dialog is mirrored client-side (positive, two decimals at most, up to 100000) and parseCloseTotal is exported"
  - "The Decline reservation button is also hidden once the exchange is closed (D-17); a pending GNet booking offers no Cancel Booking and no Cancelled in the status select"

requirements-completed: [STAT-02, STAT-09, STAT-10]
---

# Phase 97 Plan 09: GNet exchange on the booking view

The booking view of a partner booking now shows the exchange with GNet and gives the office Send again, Decline reservation and Close trip.

## What was built

- **GnetPushBlock** (`GNet exchange` field, mounted after Partner in BookingDetailPanel): closed line (D-17), failure line with code, time, error, next attempt or "Automatic retries stopped" and the count of codes waiting behind it (D-09), refused cancel in the danger colour (D-19), "Partner has X, we show Y" (D-05), last code sent, "Nothing sent to GNet yet.", "GNet exchange status unavailable." for a null summary, chips "Declined by us" (reason label and comment as plain text) and "Awaiting close", buttons Send again (only when `canResend`) and Close trip (only when awaiting close and CLOSE not yet requested). Wording and helpers come from `lib/gnet-push-state.ts`; times are Prague time.
- **GnetDeclineDialog**: required preset reason, optional comment (max 300), preview "The partner receives: ..." built with `declineProviderNote(reason, sanitizeDeclineComment(comment))`, final warning, Keep reservation, one POST to gnet-decline.
- **GnetCloseTripDialog**: total prefilled from `push.closePrefillEur` (two decimals), validated like the server, the all-inclusive-line helper text, Send CLOSE, one POST to gnet-close.
- **BookingDetailPanel**: a pending GNet booking offers Decline reservation in place of Cancel Booking, and the status select drops Cancelled for it (D-01).

## Verification

- `npx vitest run` on tests/gnet-push-status-block.test.tsx, tests/gnet-push-dialogs.test.tsx, tests/gnet-notes-block.test.tsx, tests/booking-detail-panel.test.tsx, tests/admin-booking-tour-display.test.tsx, tests/admin-bookings-kpi-decoupling.test.tsx, tests/bookings-workspace.test.tsx, tests/dispatch-board.test.tsx, tests/dispatch-calendar.test.tsx, tests/trip-route-section.test.tsx: 341 of 341 passed.
- tests/BookingsTable.test.tsx: 113 of 115; the two failures are the known card_hold / captured cancel-dialog cases.
- `npx eslint --quiet` on the three components, the panel and the new tests: clean.
- `npx tsc --noEmit`: 25 errors, all in `tests/` (baseline); none in `components/`.
- No euro sign and no raw-HTML injection in the three components (asserted by a test).
- A browser check of the screens was not done here (no dev server, per the run rules).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Three BookingsTable tests clicked Cancel Booking on a pending GNet row**
- **Found during:** Task 3 verification
- **Issue:** the fixture `gnetBooking` is pending; with this plan a pending GNet booking shows Decline reservation instead of Cancel Booking, so the three "cancel modal for GNet row" tests found no button.
- **Fix:** those three tests use a confirmed partner booking (`confirmedGnetBooking`), where Cancel Booking is unchanged.
- **Files modified:** tests/BookingsTable.test.tsx
- **Commit:** 8596377f

The `verify` skill is not present in this worktree (`.claude/skills` is untracked in the main checkout); its checks were run by hand (tests, lint, type check, euro-sign scan).

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model (T-97-31 text rendered as React text, tested with a comment and a GNet error holding tags; T-97-32 in-flight refs and disabled buttons on resend, decline and close; T-97-33 final warning and a required reason before confirm).

## Self-Check: PASSED

All five new files exist; commits 3c4a3517, b1d251a2, a26646d1, 40d7befd, d2000718 and 8596377f are on the branch.
