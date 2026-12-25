---
phase: 99-partner-updates-cancellations
plan: 10
subsystem: ui
tags: [gnet, admin, react, api, security, tdd]

requires:
  - phase: 99-01
    provides: "gnet_partner_mark_reviewed RPC and gnet_partner_events (migration 116 file, not applied)"
  - phase: 99-02
    provides: "GnetPartnerChangeSummary, officeFieldLabel, refusal reason and marker labels, formatReferenceAmount"
  - phase: 99-06
    provides: "booking.gnet.partner_changes and loadPartnerChangeSummary"
provides:
  - "POST /api/admin/bookings/[id]/gnet-change-reviewed (admin only, audited RPC)"
  - "GnetPartnerChangesBlock and hasPartnerChangeContent"
  - "'Partner changes' field in the GNet section of the booking view"
affects: [99-11, 99-12]

actuals:
  tokens: 8700
  tasks: 2
  commits: 4
plan_head_before: e0c592289ae92393d60fe93ac1b71ddb521a5134
plan_head_after: 8d732ee95cea29ce2b0947c51bf0d3c02e894d1b

tech-stack:
  added: []
  patterns:
    - "A press that succeeded but could not read the summary back clears only the office marks locally"

key-files:
  created:
    - app/api/admin/bookings/[id]/gnet-change-reviewed/route.ts
    - components/admin/gnet/GnetPartnerChangesBlock.tsx
    - tests/admin-gnet-partner-review.test.ts
    - tests/gnet-partner-changes-block.test.tsx
  modified:
    - components/admin/BookingDetailPanel.tsx

key-decisions:
  - "An answer with partnerChanges null never patches the row with null: the block clears the office marks itself and keeps driver-not-seen and Cancelled by partner"
  - "An accepted partner cancel has no event line of its own; the single 'Cancelled by partner' line covers it"
  - "The 'see Change history' line shows only when a refused request or an applied change is listed"

patterns-established:
  - "Partner changes block: fixed words, field names, times and the computed reference figure only"

requirements-completed: []  # CHG-01 and CHG-02 are shared with later Phase 99 plans.

coverage:
  - id: D1
    description: "Reviewed route: body cap, admin guard, uuid, existence, gnet check, one audited RPC call with the session operator id, fresh summary in the answer"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/admin-gnet-partner-review.test.ts#POST /api/admin/bookings/[id]/gnet-change-reviewed"
        status: pass
    human_judgment: true
    rationale: "The RPC is mocked; migration 116 is not applied anywhere, so the press and its audit row have not run against a database."
  - id: D2
    description: "The Partner changes block shows changes, refusals, driver unseen, removed assignment, pickup inside the hour, price to check and partner cancel in fixed words"
    requirement: "CHG-02"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-changes-block.test.tsx#GnetPartnerChangesBlock: content"
        status: pass
    human_judgment: true
    rationale: "Layout and readability were not looked at in a browser."
  - id: D3
    description: "The booking view mounts the block, Reviewed patches the row and refetches the change history"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-changes-block.test.tsx#BookingDetailPanel: the Partner changes field"
        status: pass
      - kind: unit
        ref: "tests/gnet-partner-changes-block.test.tsx#GnetPartnerChangesBlock: Reviewed"
        status: pass
    human_judgment: false

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 99 Plan 10: Partner changes block and the Reviewed press Summary

**The booking view now has a "Partner changes" field listing what the partner changed, asked for or cancelled, and one admin-only "Reviewed" press clears the office markers through the audited RPC of migration 116. It has been tested against mocks only; 116 is not applied.**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-21T23:34:06Z
- **Completed:** 2026-12-21T23:38:24Z
- **Tasks:** 2 of 2
- **Files:** 5 (4 created, 1 modified)

## Accomplishments

- `POST /api/admin/bookings/[id]/gnet-change-reviewed` checks body size (413), admin session (401/403), uuid (400), booking (404) and source (422 `not_gnet`), then calls `gnet_partner_mark_reviewed` with the session's user id. No request body field is read.
- `GnetPartnerChangesBlock` shows, in order: Cancelled by partner, refused cancel, refused change, applied changes, driver has not seen, price to check, the pointer to Change history, the Reviewed button.
- After a press the row is patched with the fresh summary, so the list chips, board flags and block follow, and the change history refetches.

## Task Commits

1. **Task 1 (tracer): Reviewed end to end** - `9e57fc09` (test), `b82a67fe` (security)
2. **Task 2: full block content** - `41b6b25e` (test), `8d732ee9` (security)

Tracer gate: the Task 1 verify was re-run after its commit (12/12) before Task 2 started.

## Verification

| Check | Result |
|---|---|
| New test files and the 4 other files that render `BookingDetailPanel` directly | 6 files, 228/228 pass |
| RED runs (`check tdd-red-evidence`, one per task) | RED_EVIDENCE_OK |
| `npx tsc --noEmit` | 25 errors, the baseline; none in the changed files |
| `npx eslint --quiet` on the changed files | clean |
| `grep -cE '€[0-9]'` on the block; pre-commit hook | 0; passes |
| New message keys | none (admin is English only) |
| Browser check | NOT RUN (no dev server for this executor) |
| Full test suite | not run (the orchestrator runs it between waves) |

Project `verify` steps (types, lint, related tests, invariants) were applied to this worktree: PASS, browser step skipped.

## Decisions Made

See `key-decisions` in the frontmatter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A null summary in the answer would have removed marks that must stay**
- **Found during:** Task 1
- **Issue:** The route answers `partnerChanges: null` when the summary read fails. Patching the row with that null would hide the block, including "Driver has not seen the change yet" (D-13) and "Cancelled by partner" (D-17), until the next refetch.
- **Fix:** On null the block clears only the office marks (unreviewed, refused, changed, price) and keeps the other two.
- **Files modified:** components/admin/gnet/GnetPartnerChangesBlock.tsx, tests/gnet-partner-changes-block.test.tsx
- **Committed in:** `9e57fc09`, `b82a67fe`

---

**Total deviations:** 1 auto-fixed (Rule 1)
**Impact on plan:** Keeps the planned truth on a failed read. No scope change.

`tests/gnet-partner-changes-block.test.tsx` was started in Task 1, not Task 2, so that the button and the panel mount had failing tests before their code. GREEN commits use the `security:` type the plan asks for instead of `feat:`.

## Issues Encountered

- "Reviewed" marks every unreviewed event of the booking (the RPC of migration 116 takes no event ids). A partner request that arrives after the office opened the booking, and before the press, is cleared without having been on screen. It stays in the change history, and the operator email for it is sent separately. Not changed here: it needs a change to the RPC in 116, which is worth deciding before 116 is applied.
- A note field reads "Other note (no context)" in the list of changed fields when the partner's note has no known scope (already noted in 99-02).

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 99-11: after 116 is applied, press "Reviewed" once on a real GNet booking with a partner event and check that the `partner_reviewed` row appears in Change history. This is the first real run of the route.
- The executor's generic worktree rule allows commits only on `agent-*` branches. The commits are on `docs/97-context`, as the orchestrator pinned, like the earlier Phase 99 plans.

## Self-Check: PASSED

- FOUND: the 5 files listed under key-files
- FOUND commits: 9e57fc09, b82a67fe, 41b6b25e, 8d732ee9

---
*Phase: 99-partner-updates-cancellations*
*Completed: 2026-12-22*
