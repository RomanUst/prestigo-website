---
phase: 99-partner-updates-cancellations
plan: 07
subsystem: ui
tags: [gnet, admin, history, security, tdd]

requires:
  - phase: 99-01
    provides: "booking_edit_audit_log.source and the partner_cancel, partner_cancel_refused and partner_reviewed rows (migration 116 file)"
  - phase: 99-02
    provides: "officeFieldLabel of lib/gnet-partner-change.ts"
provides:
  - "The admin history read returns source"
  - "Partner groups read 'Partner (GNet)' with no Notified badge"
  - "Partner field names, refused requests and partner cancels read as words"
affects: [99-10, 99-11, 99-12]

actuals:
  tokens: 3300
  tasks: 2
  commits: 4
plan_head_before: 21a2c1cbbd63106c9c8f326123f5046675ce579b
plan_head_after: 52ed8d1a93a2b637b450f8c18a6c4fffcf19a256

tech-stack:
  added: []
  patterns:
    - "History labels: the office form's FIELD_LABELS first, then the shared officeFieldLabel"

key-files:
  created: []
  modified:
    - app/api/admin/bookings/[id]/audit-log/route.ts
    - components/admin/BookingChangeHistory.tsx
    - tests/booking-change-history.test.tsx

key-decisions:
  - "Migration 116 must be applied before this code is deployed: the history read selects source, so without the column it answers 500 for every booking"
  - "An empty string in the history shows the dash, the same as a null value"
  - "officeFieldLabel('note:other') is kept as it is: the history shows 'Other note (no context)'"

requirements-completed: []  # CHG-01 is shared with later Phase 99 plans and stays open.

coverage:
  - id: D1
    description: "A partner group in the change history reads 'Partner (GNet)' and has no Notified badge; office rows are unchanged"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/booking-change-history.test.tsx#D-15: BookingChangeHistory — partner rows"
        status: pass
      - kind: unit
        ref: "tests/booking-change-history.test.tsx#D-15: the history read carries the author mark"
        status: pass
    human_judgment: false
  - id: D2
    description: "Partner field names, refused requests, partner cancels and the Reviewed press read as words"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/booking-change-history.test.tsx#D-15: BookingChangeHistory — partner field names read as words"
        status: pass
    human_judgment: false
  - id: D3
    description: "The history of a real booking with partner rows, seen in the admin panel"
    requirement: "CHG-01"
    verification: []
    human_judgment: true
    rationale: "Migrations 116 and 117 are not applied and no dev server was run, so no real partner row has been rendered."

duration: 4min
completed: 2026-12-21
status: complete
---

# Phase 99 Plan 07: Partner rows in the change history Summary

**The booking's change history now names the partner as "Partner (GNet)", drops the Notified badge on partner rows and prints partner field names as words. It reads `booking_edit_audit_log.source`, so migration 116 has to be applied before this code is deployed.**

## Performance

- **Duration:** about 4 min
- **Started:** 2026-12-21T23:09:45Z
- **Completed:** 2026-12-21T23:13:00Z
- **Tasks:** 2 of 2
- **Files modified:** 3

## Accomplishments

- The audit-log route selects `source`; its admin guard and newest-first order are unchanged and now pinned by a test.
- A group written by a partner request is headed `<time> · Partner (GNet)` and shows no Notified / Not notified badge. Office rows keep the operator id and the badge.
- `Passengers`, `Stops`, `Route points`, `Partner asked: Pickup time`, `Partner cancel`, `Partner cancel refused`, `Partner changes reviewed` and the note captions come from the shared vocabulary.

## Task Commits

1. **Task 1 (tracer): partner author and no badge** - `7a7e42d3` (test), `f62b45be` (security)
2. **Task 2: partner field names** - `3faa6bb6` (test), `52ed8d1a` (security)

## Verification

| Check | Result |
|---|---|
| `tests/booking-change-history.test.tsx`, `booking-detail-panel`, `admin-bookings`, `gnet-partner-change` | 411/411 pass |
| RED runs (`check tdd-red-evidence`, one per task) | RED_EVIDENCE_OK |
| `npx tsc --noEmit` | 25 errors, the baseline; none in the three files |
| `npx eslint --quiet` on the three files | exit 0 |
| `verify` skill: types, lint, related tests, invariants | PASS |
| `verify` skill: i18n | not applicable (no message keys) |
| `verify` skill: browser | skipped (no dev server in this worktree; admin login needed) |
| Full test suite | not run (the orchestrator runs it between waves) |

Tracer gate: the Task 1 verify was re-run after its commit (17/17) before Task 2 started.

## Decisions Made

See `key-decisions` in the frontmatter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical check] An empty string rendered as nothing**
- **Found during:** Task 2
- **Issue:** The plan's truth says an empty value shows the dash. The component used `??`, so `''` left that side of the arrow blank. Migration 117 writes NULL for empty values; whether office writers ever store `''` was not checked.
- **Fix:** `||` in place of `??` for both values.
- **Files modified:** components/admin/BookingChangeHistory.tsx, tests/booking-change-history.test.tsx
- **Committed in:** `3faa6bb6`, `52ed8d1a`

---

**Total deviations:** 1 auto-fixed (Rule 2)
**Impact on plan:** Makes the planned truth hold. No scope change.

## Issues Encountered

- The `partner_reviewed` row is written with `source` NULL (it is the office's own press), so it shows the operator id and a "Not notified" badge. The plan keeps office rows as before; hiding the badge for this one field is a small change if the office finds it odd.
- The history shows "Other note (no context)" for `note:other`, as noted in 99-02.
- The group header is upper-cased by its existing style, so on screen it reads "PARTNER (GNET)".

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- For 99-11: apply migration 116 before the deploy. This route joins the 99-05 and 99-06 code that depends on it.
- After the live apply, open the history of one partner booking to confirm D3.

## Self-Check: PASSED

- FOUND: app/api/admin/bookings/[id]/audit-log/route.ts, components/admin/BookingChangeHistory.tsx, tests/booking-change-history.test.tsx
- FOUND commits: 7a7e42d3, f62b45be, 3faa6bb6, 52ed8d1a

---
*Phase: 99-partner-updates-cancellations*
*Completed: 2026-12-21*
