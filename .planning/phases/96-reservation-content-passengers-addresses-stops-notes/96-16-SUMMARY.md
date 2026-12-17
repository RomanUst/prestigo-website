---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 16
subsystem: admin
tags: [admin, notes, access-control, security, gnet]
status: complete

requires:
  - phase: 96-01
    provides: "booking_notes.visible_to_driver, context, booking_notes_affiliate_hidden_check (migration 109, live)"
  - phase: 96-10
    provides: "AdminBooking.reservation with notes carrying visibleToDriver and context; GnetBookingBits"
provides:
  - "PATCH /api/admin/bookings/[id]/notes: the office's per-note Show to driver switch, audited"
  - "GnetNotesBlock and hasGnetNotes in components/admin/gnet/GnetBookingBits.tsx"
  - "Partner notes block in BookingDetailPanel; note_visibility:{scope} label in BookingChangeHistory"
affects: [96-18, driver-cabinet, admin-panel]

actuals:
  tokens: 14000
  tasks: 3
  commits: 3
commits: 3
plan_head_before: 81d90366d1d1deb4c21fe12de00700a1a519300e
plan_head_after: 2180e557c0cfa8f7f267a9db1f0541bccfd76528

key-files:
  created:
    - app/api/admin/bookings/[id]/notes/route.ts
    - tests/admin-booking-notes.test.ts
    - tests/gnet-notes-block.test.tsx
  modified:
    - components/admin/gnet/GnetBookingBits.tsx
    - components/admin/BookingDetailPanel.tsx
    - components/admin/BookingChangeHistory.tsx
    - tests/booking-detail-panel.test.tsx
    - tests/booking-change-history.test.tsx

key-decisions:
  - "An unchanged switch value answers 200 and writes no audit row (nothing to record); each real change writes exactly one row"
  - "The block ignores name_sign rows and any scope outside the known list; the panel shows the Partner notes block only when at least one real note row exists"
  - "An affiliate row never gets a switch and is shown as off even if a row said visible (the DB CHECK makes that impossible; the UI does not trust it)"
  - "Route error codes for the new refusals are the plan's snake_case codes (booking_not_found, not_gnet, note_not_found); partner-price keeps its older phrases"

requirements-completed: [NOTE-01, NOTE-02]

coverage:
  - id: D1
    description: "PATCH changes visible_to_driver of one note, writes the audit row note_visibility:{scope} (stop:{n}) with on/off and operator id, answers 200"
    requirement: "NOTE-02"
    verification:
      - kind: unit
        ref: "tests/admin-booking-notes.test.ts#switches a driver note off, writes the audit row and answers 200"
        status: pass
      - kind: unit
        ref: "tests/admin-booking-notes.test.ts#audits a stop note as note_visibility:stop:{n} and reads it by position"
        status: pass
    human_judgment: false
  - id: D2
    description: "Affiliate and name_sign cannot be made visible: schema 422 and the update query excludes both scopes again; guard order body size, admin 401/403, uuid 400, JSON 400, zod 422, booking 404 / not_gnet 422, note 404"
    requirement: "NOTE-02"
    verification:
      - kind: unit
        ref: "tests/admin-booking-notes.test.ts#refusals answer before any write"
        status: pass
      - kind: unit
        ref: "tests/admin-booking-notes.test.ts#the update query excludes the affiliate and the name sign scopes again"
        status: pass
    human_judgment: false
  - id: D3
    description: "CSRF Origin check for the route comes from middleware (/api/admin in both the protected and the strict lists, PATCH is a mutation method)"
    requirement: "NOTE-02"
    verification:
      - kind: unit
        ref: "tests/admin-booking-notes.test.ts#CSRF for the notes route"
        status: pass
      - kind: unit
        ref: "tests/middleware-embed.test.ts#/api/admin paths still require Origin (strict) and are not affected"
        status: pass
    human_judgment: false
  - id: D4
    description: "Partner notes block: fixed order, captions, defaults, affiliate Office only chip, unrecognised note with monospace context, optimistic switch, disabled while pending, revert plus role=alert on failure, one polite live region"
    requirement: "NOTE-01"
    verification:
      - kind: unit
        ref: "tests/gnet-notes-block.test.tsx"
        status: pass
    human_judgment: true
    rationale: "Row spacing, hairline weight and the 44px switch row at 375px are visual judgments jsdom does not assert"
  - id: D5
    description: "Panel shows the full-width Partner notes field with helper in place of the Notes cell; legacy GNet special_requests and site bookings keep the Notes cell"
    requirement: "NOTE-01"
    verification:
      - kind: unit
        ref: "tests/booking-detail-panel.test.tsx#partner notes block (Phase 96, NOTE-01, D-08..D-10)"
        status: pass
    human_judgment: false
  - id: D6
    description: "Change history shows the audit row as 'Driver visibility of {caption lowercased}: on -> off'"
    requirement: "NOTE-02"
    verification:
      - kind: unit
        ref: "tests/booking-change-history.test.tsx#NOTE-02: BookingChangeHistory - driver visibility rows (Phase 96)"
        status: pass
    human_judgment: false

duration: 8 min
completed: 2026-12-17
---

# Phase 96 Plan 16: Partner Notes Block and Show-to-Driver Switch Summary

**Admin booking detail now lists every partner note in its own row with a per-note "Show to driver" switch backed by an audited admin PATCH route; the affiliate note and the name sign can never be made visible.**

## Accomplishments

- `PATCH /api/admin/bookings/[id]/notes` copies the partner-price guard order (enforceMaxBody 2000, admin guard 401/403, uuid 400, JSON 400, zod 422 with `flatten()`, booking 404 / `not_gnet` 422, note 404). The schema accepts only trip, pickup, dropoff, stop, driver, other, and `stop_position` exactly for stops; the update is by note id with `.neq('scope','affiliate').neq('scope','name_sign')`. An audit row `note_visibility:{scope}` (`:stop:{n}` for stops) with `on`/`off` and the operator id is written; an audit failure is logged by message only and does not fail the request.
- `GnetNotesBlock`: rows in the fixed order with hairline borders, caption, body as plain `pre-wrap` text, native `role="switch"` checkbox with a visible `Show to driver` label, optimistic toggle, disabled while pending (a second click is ignored), revert plus `Could not change visibility. Try again.` (`role="alert"`, `aria-describedby`) under that row only, one polite live region. The affiliate row shows an `Office only` chip and `Never shown to the driver.` with no control.
- `BookingDetailPanel`: full-width `Partner notes` field with the helper line in place of the Notes cell when real note rows exist; legacy and site bookings keep the Notes cell.
- `BookingChangeHistory`: `note_visibility:driver` reads `Driver visibility of driver note`, `note_visibility:stop:2` reads `Driver visibility of stop 2 note`.

## Task Commits

1. Task 1 (tracer) plus the Task 3 component work in the same file: `578a0b7b` (`security:` prefix) - route, GnetNotesBlock, route and block tests
2. Task 2 (history label): `85ee35df`
3. Task 3 (panel placement): `2180e557`

The route refusals (Task 2) and the full block behaviour (Task 3) were built together with Task 1 because they live in the same two files; their tests are in the Task 1 commit. Commit grouping is by file, not strictly by task.

## Verification

- `npx vitest run tests/admin-booking-notes.test.ts tests/gnet-notes-block.test.tsx tests/booking-detail-panel.test.tsx tests/booking-change-history.test.tsx tests/admin-partner-price.test.ts tests/admin-no-hardcoded-colors.test.ts tests/middleware-embed.test.ts`: 7 files, 186 tests pass.
- `npx tsc --noEmit`: 25 errors, all in tests/ (baseline, none added). `npx eslint --quiet` on the 6 touched source and test files: clean. No hard-coded euro amounts added.
- No inventory test enumerates admin API routes (grep of tests/ for route listings found none that cover /api/admin/bookings sub-routes); the matcher and CSRF lists are unchanged.

## Deviations from Plan

### Auto-fixed Issues

None.

### Notes

- **Rate limiting:** the project's sibling admin routes (partner-price, assign) have no per-route rate limit; none was added. Admin auth plus middleware CSRF are the guards, as for partner-price.
- **Unchanged value:** the plan did not say; a PATCH that sets the value the note already has returns 200 and writes no audit row.
- **Tracking/UI note for plan 96-18:** `GnetNotesBlock` keeps local state seeded from `booking.reservation.notes` and the panel keys it by booking id; a list refresh that changes a note's value while the panel stays open does not re-seed it.

**Total deviations:** 0 auto-fixed, 0 findings requiring orchestrator decision.

## Issues Encountered

None.

## Known Stubs

None.

## Threat Flags

None beyond the plan's register: T-96-44 (guard order tests), T-96-45 (schema 422 plus second exclusion in the update, DB CHECK behind it), T-96-46 (audit row plus history label), T-96-47 (uuid check, note read scoped by booking_id, gnet-only) are all mitigated and tested.

## Next Phase Readiness

The driver-facing surfaces (96-17 or equivalent) can rely on `booking_notes.visible_to_driver` being the office's decision, written only through this route. Plan 96-18 edits GnetBookingBits and BookingDetailPanel after this plan (address parts).

## Self-Check: PASSED

- Files exist: route.ts, admin-booking-notes.test.ts, gnet-notes-block.test.tsx and the 5 modified files.
- Commits found: 578a0b7b, 85ee35df, 2180e557.
- Acceptance greps: `enforceMaxBody(` and `note_visibility:` in the route, `GnetNotesBlock` and `gnet-note-switch-` plus `Office only` and `Could not change visibility. Try again.` in GnetBookingBits.tsx, `Partner notes` in BookingDetailPanel.tsx, `note_visibility:` in BookingChangeHistory.tsx.
