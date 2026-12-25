---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 23
subsystem: admin-partner-notes
tags: [admin, notes, audit, security, gap-closure]
status: complete

requires:
  - phase: 96-19
    provides: "migration 110 file with public.admin_set_note_visibility (not yet applied live)"
  - phase: 96-20
    provides: "effectivePassengerCount(stated, rows) in lib/reservation-display.ts"
provides:
  - "PATCH /api/admin/bookings/[id]/notes is one rpc('admin_set_note_visibility') call; 409 note_changed on changed text (WR-10, CR-01)"
  - "GnetNotesBlock sends the seen body, shows the changed-note message, reports saved switches (onVisibilityChange), notesTextDigest"
  - "The panel patches the list row's notes after a switch and keys the block on booking id + text digest (WR-04)"
  - "Seat-limit chip, helper, counts and board flag use the effective passenger count (WR-05, admin half)"
affects: [96-24, admin-booking-panel, dispatch-board, deploy-order]

actuals:
  tokens: 10400
  tasks: 3
  commits: 4
commits: 4
plan_head_before: 9fae12fd73e246a7cb5eae390972e5ed6163e3dc
plan_head_after: 8bc8693a36c7e9a49c2258255ff64ab70d40533b

key-files:
  modified:
    - app/api/admin/bookings/[id]/notes/route.ts
    - components/admin/gnet/GnetBookingBits.tsx
    - components/admin/BookingDetailPanel.tsx
    - components/admin/dispatch/BoardCard.tsx
    - tests/admin-booking-notes.test.ts
    - tests/gnet-notes-block.test.tsx
    - tests/booking-detail-panel.test.tsx
    - tests/dispatch-board.test.tsx

key-decisions:
  - "Route maps the four function answers: updated and unchanged -> 200 (unchanged echoes the stored value), not_found -> 404 note_not_found, changed -> 409 note_changed; an rpc error, a throw or an unknown answer -> 500 'DB update failed'. Logs hold the error code only, never the note text"
  - "Body size limit raised to 16 000 bytes; body is required, 1..4000 characters (the note text the office saw)"
  - "notesTextDigest is 32-bit FNV-1a over scope, stop position, context and body (unit and record separators between fields), visibility excluded so the office's own switch never remounts the block"
  - "The panel's onNoteVisibilityChange reads the latest booking through a ref, so two quick switches on different notes cannot overwrite each other with notes from the render they were clicked in"
  - "The 409 state is a separate 'changed' flag on the row, rendered in the same alert slot as the generic error"

requirements-completed: [NOTE-01, NOTE-02, RECV-04]

coverage:
  - id: D1
    description: "One switch click is one rpc call with p_booking_id, p_scope, p_stop_position, p_expected_body, p_visible, p_operator_id; no separate write to booking_notes or booking_edit_audit_log; rpc error answers 500 and logs the code only"
    requirement: "NOTE-02"
    verification:
      - kind: unit
        ref: "tests/admin-booking-notes.test.ts#switches a driver note off through one rpc call and answers 200"
        status: pass
      - kind: unit
        ref: "tests/admin-booking-notes.test.ts#an rpc error answers 500 and logs the code only, never the note text"
        status: pass
    human_judgment: false
  - id: D2
    description: "A switch for text the office did not see is refused: 409 note_changed, nothing written, the switch reverts with 'The partner changed this note. Close and reopen the booking to read the new text.'"
    requirement: "NOTE-02"
    verification:
      - kind: unit
        ref: "tests/admin-booking-notes.test.ts#409 note_changed when the stored text differs from the text the office saw (CR-01)"
        status: pass
      - kind: unit
        ref: "tests/gnet-notes-block.test.tsx#a 409 reverts the switch, re-enables it, shows the changed-note message and announces nothing"
        status: pass
    human_judgment: false
  - id: D3
    description: "Guard order and refusals of 96-16 kept: size, admin 401/403, uuid 400, JSON 400, zod 422 (affiliate, name_sign, missing or empty or oversized body), booking 404, not GNet 422; none reaches the rpc"
    requirement: "NOTE-02"
    verification:
      - kind: unit
        ref: "tests/admin-booking-notes.test.ts#refusals answer before any write"
        status: pass
    human_judgment: false
  - id: D4
    description: "After a successful switch the list row's notes carry the flipped flag in the same order; the block keeps its announcement on the office's own switch and re-seeds on changed partner text; reopening shows the true state"
    requirement: "NOTE-01"
    verification:
      - kind: unit
        ref: "tests/booking-detail-panel.test.tsx#partner note switch state (Phase 96, WR-04)"
        status: pass
      - kind: unit
        ref: "tests/gnet-notes-block.test.tsx#notesTextDigest"
        status: pass
    human_judgment: false
  - id: D5
    description: "Five listed passengers with a stated count of 1 in a 3-seat class show '5 passengers', the Over seat limit chip with its helper, and the board flag carries the same helper; a site booking never shows it"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/booking-detail-panel.test.tsx#five listed passengers with a stated count of 1 in a 3-seat class show 5 passengers, the chip and its helper (WR-05)"
        status: pass
      - kind: unit
        ref: "tests/dispatch-board.test.tsx#uses the larger of the stated count and the passenger rows for the flag and its title (WR-05)"
        status: pass
    human_judgment: false
---

# Phase 96 Plan 23: Admin note switch audit, truthful state and effective seat count Summary

The office's "Show to driver" switch is now one audited database call that refuses text the office has not read, shows its true state after reopening, and the seat-limit marker counts the listed passengers.

## Accomplishments

- **Task 1 tracer, WR-10 and CR-01 at the switch (2d186cf6):** the PATCH route replaces the separate read, update and audit insert with `supabase.rpc('admin_set_note_visibility', ...)`; the flag and its audit row commit together. The request now carries `body` (the text the office saw); the function answers `changed` when the stored text differs and the route returns 409 `note_changed`. `GnetNotesBlock` sends `row.body`, and on 409 reverts the switch, re-enables it and shows `The partner changed this note. Close and reopen the booking to read the new text.` in the same alert slot (other failures keep `Could not change visibility. Try again.`). The old test "an audit failure does not fail the request" is gone: the failure now answers 500 with nothing written.
- **Task 2, WR-04 (8f4cbfdb):** `notesTextDigest(notes)` and `GnetNotesBlock`'s `onVisibilityChange` ({ scope, stopPosition, visible }, called after a 200 only). The panel keys the block `${booking.id}:${digest}` and, on a saved switch, calls `onPatched(booking.id, { reservation: { ...reservation, notes } })` with that one flag flipped. A refresh bringing new partner text re-seeds the block; the office's own switch does not remount it.
- **Task 3, WR-05 admin half (8bc8693a):** `seatLimitHelper`, `GnetOverCapacityChip` and `GnetPassengersBlock` compute `effectivePassengerCount(booking.passengers, rows)` for the chip, the helper, the count line and the mismatch line; `flagsOf` in `BoardCard.tsx` does the same for the board flag and its title.

## Verification

- `npx vitest run tests/admin-booking-notes.test.ts tests/gnet-notes-block.test.tsx tests/booking-change-history.test.tsx tests/booking-detail-panel.test.tsx tests/dispatch-board.test.tsx tests/reservation-display.test.ts`: 6 files, 267 tests, all pass.
- Regression set: `tests/admin-no-hardcoded-colors.test.ts`, `tests/BookingsTable.test.tsx`, `tests/dispatch-*`, `tests/middleware-embed.test.ts`: 281 tests, 279 pass; the 2 failures are the known pre-existing card-payment cancel dialog tests in BookingsTable (card_hold variant D, captured full refund), unrelated to this plan.
- `npx tsc --noEmit`: 25 errors, all in tests/ (baseline, none added).
- `npx eslint --quiet` on every changed source and test file: clean. No hard-coded euro amounts in the changed components.

## Deviations from Plan

None in product code. Process notes:

- The project `verify` skill was replaced by its equivalent commands (targeted tests, tsc, eslint) because the run was scoped to the plan's files.
- `commits: 4` is the measured count of `plan_head_before..plan_head_after`: three are this plan's task commits (2d186cf6, 8f4cbfdb, 8bc8693a); the fourth, e2389b6b (`test(96-19): smoke uses +999 fake numbers for the erasure phone checks`), was committed on the same branch by the orchestrator while this plan ran and is not part of it.
- One of my own new test cases first asserted that `{ status: 'updated' }` without values is a 500; that contradicted the plan (updated is 200), so the case was removed before the route commit.
- Admin copy line for UI-SPEC A6 (English only, no messages/*.json): error row of the notes switch has a second state, `The partner changed this note. Close and reopen the booking to read the new text.`, shown under that row only (role=alert) when the server answers 409.

## Known Stubs

None.

## Threat Flags

None. T-96-70 (no record of who switched), T-96-71 (switch applied to unread text), T-96-72 (affiliate or name sign switched; zod refuses, the function refuses again), T-96-73 (stale switch state) and T-96-74 (seat marker undercounts) are mitigated as planned and covered by the tests above.

## Next Phase Readiness

- **Deploy gate:** the route calls `public.admin_set_note_visibility`, which exists only after plan 96-24 applies migration 110. The Phase 96 merge to main must not happen before `96-24-LIVE-APPLY.md` records `SMOKE_OK_110`. Until then a switch click on the live database would answer 500 (function missing) and the switch would revert.
- **UI-SPEC A6:** record the new 409 message above in the error row of the notes switch.
- Nothing else for the orchestrator: no migration was applied or touched here; tests mock the RPC.

## Self-Check: PASSED

Files verified: app/api/admin/bookings/[id]/notes/route.ts, components/admin/gnet/GnetBookingBits.tsx, components/admin/BookingDetailPanel.tsx, components/admin/dispatch/BoardCard.tsx, and the four test files. Commits verified on docs/96-context: 2d186cf6, 8f4cbfdb, 8bc8693a.
