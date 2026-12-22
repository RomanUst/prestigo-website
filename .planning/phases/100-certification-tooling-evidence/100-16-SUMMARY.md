---
phase: 100-certification-tooling-evidence
plan: 16
subsystem: admin
tags: [gnet, admin-api, admin-ui, security, test-flag, tdd]

requires:
  - phase: 100-01
    provides: "gnet_partner_test_preview(uuid) and gnet_partner_set_test(uuid, boolean, uuid) of migration 118 (file only, not applied)"
  - phase: 100-06
    provides: "lib/gnet-test-flag.ts (TEST_SENDER_LABEL)"
provides:
  - "GET and POST /api/admin/gnet/partners/[id]/test: preview and switch of the Test sender flag, admin only"
  - "partnerTestSwitchSchema, partnerTestPreviewSchema and type GnetPartnerTestPreview in lib/gnet-admin-schemas.ts"
  - "is_test in both partner routes and in GnetPartnerRow; the Test sender chip in the Partners table"
  - "The Test sender switch and its confirm step in the partner edit form (S6)"
affects: [100-25, 100-26, 100-27, 102]

estimate:
  tokens: 80000
  tasks: 3
actuals:
  tokens: 14632
  tasks: 3
  commits: 7
commits: 7
plan_head_before: 13d3dd06b2eb1e80204f5f79e962dfe7c5df9006
plan_head_after: ab3f4524a97879bb1d1972362835036b46a7c463

tech-stack:
  added: []
  patterns:
    - "A confirm step is a state of the existing Modal: the panel owns the title and the close guard, the form owns the step"
    - "A bulk, irreversible flag has its own route and body; the generic save schema stays strict without it"

key-files:
  created:
    - "app/api/admin/gnet/partners/[id]/test/route.ts"
    - tests/admin-gnet-partner-test.test.ts
  modified:
    - "app/api/admin/gnet/partners/route.ts"
    - "app/api/admin/gnet/partners/[id]/route.ts"
    - lib/gnet-admin-schemas.ts
    - components/admin/gnet/GnetPartnersPanel.tsx
    - components/admin/gnet/GnetPartnerForm.tsx
    - tests/admin-gnet-partners-page.test.tsx

key-decisions:
  - "The switch route checks the admin session before the body cap, so an oversized body without a session answers 401"
  - "The confirm list gets one extra line, 'Completed, cancelled and no-show trips need no change.', only when such a trip is listed"
  - "The confirm step is a form element that never submits, so the modal's sticky action row keeps the buttons in view"

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "An admin, and only an admin, previews and sets the flag; the operator id comes from the session; no personal data in the preview"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "npx vitest run tests/admin-gnet-partner-test.test.ts"
        status: pass
    human_judgment: true
    rationale: "The route has only run against a test double; migration 118 is not applied, so neither function has ever been called."
  - id: D2
    description: "The Partners table shows the chip Test sender; both partner routes return is_test and no hold column"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/admin-gnet-partners-page.test.tsx#Test sender mark (Phase 100, D-12)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The switch with its confirm step: counts before confirm, one request, focus, announcement, typed values kept, Save changes without a test field"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/admin-gnet-partners-page.test.tsx#Test sender confirm step (S6)"
        status: pass
    human_judgment: true
    rationale: "Look and fit at 1280px and 375px were not checked in a browser (deploy-day list of plan 100-27)."

duration: 7min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 16: Test sender switch Summary

**The office can turn a GNet partner into a test sender through a guarded route and a confirm step that shows the counts and the trips with a real driver before anything is written; the Partners table marks such a sender.**

**Deploy order: the Test sender switch needs migration 118.** Before the apply the preview fails, the confirm step shows its load error and the confirm button stays disabled. Nothing else changes: `gnet_partners.is_test` is live since 104.

## Performance

- **Duration:** about 7 min
- **Started:** 2026-12-22T05:57:12Z
- **Completed:** 2026-12-22T06:03:41Z
- **Tasks:** 3
- **Files:** 2 created, 6 modified

## Accomplishments

- New route `app/api/admin/gnet/partners/[id]/test` over the two functions of migration 118, with `Cache-Control: no-store` and code-only logs.
- Both partner routes return `is_test`; the Partners table shows the chip after the name, beside `Service record` when both apply.
- The edit form has the switch; a press opens the confirm step inside the same modal. The service record shows one sentence and no switch; the add form has neither.

## Task Commits

1. **Task 1 (tracer): the route** - `129ee802` (test), `cec6cc83` (security)
2. **Task 2: is_test and the chip** - `72943fda` (test), `fe96f7f0` (security, routes), `59b2ca76` (fix, panel and type)
3. **Task 3: switch and confirm step** - `5243bd75` (test), `ab3f4524` (fix)

Tracer gate: the Task 1 verify was re-run after its commit (60 of 60 passed) before Task 2.

## Request and answer shapes

`GET /api/admin/gnet/partners/{id}/test`

- 200 `{ isServiceRecord, isTest, reservationsTotal, reservationsToMark, withRealDriverCount, withRealDriver: [{ reference, status, pickupDate }] }`
- 401, 403, 400 (id), 404 (unknown partner), 500 (`DB read failed`)

`POST /api/admin/gnet/partners/{id}/test` with body `{ "is_test": boolean }`, nothing else

- 200 `{ status: 'on' | 'off', marked }`
- 401, 403, 413, 400 (id or JSON), 422 (`Invalid payload`, or `{ error: 'service_record' }`), 404, 500 (`DB update failed`, also for the function's `invalid` or an unknown status)

## Provisional owner choices

Built as the plan and the UI contract say; the owner has not confirmed them.

1. **D-03:** switching on marks all existing reservations of the partner; switching off affects new ones only; the service record can never be a test sender.
2. **UI choice 8:** the switch sits in the partner edit form, the confirm is a step inside the same window, the turn-on button is red.
3. **UI choice 15:** the hold is not shown and not editable anywhere in the admin.
4. **Added wording (not in the UI contract):** when the list of trips with a real driver holds a completed, cancelled or no-show trip, one muted line follows the advice: "Completed, cancelled and no-show trips need no change." The contract sentences are unchanged.
5. **Count line when everything is marked already** (switch on again after a partial state): it reads "0 existing reservations of this partner will be marked TEST." followed by the already-marked line. "This partner has no reservations yet." is used only when the partner has none.
6. **Status column:** shows the admin's status labels (`En Route`), and the raw value if it is not a known status.

## Decisions Made

See `key-decisions`. The body is exactly `{ is_test }` as the plan says, not the `{ is_test, confirm }` shape sketched in 100-PATTERNS.md.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] The advice under the list did not fit finished trips**
- **Found during:** Task 3 (hand-over note of plan 100-01)
- **Issue:** the preview does not filter by booking status, so "Change each of them to a test driver" would also stand over completed or cancelled trips.
- **Fix:** one extra line, shown only when a finished trip is in the list.
- **Files modified:** components/admin/gnet/GnetPartnerForm.tsx, tests/admin-gnet-partners-page.test.tsx
- **Committed in:** `ab3f4524`

**Total deviations:** 1 auto-fixed. No scope change.

Notes, not deviations:

- The plan's POST bullet points at the order of the partner PATCH route, which caps the body before the auth check. The same bullet and its test case require auth first; that was built.
- The Task 2 behaviour about the announcement after a switch is tested with Task 3, where the switch exists.

## Known limits

- The function lists at most 200 trips with a real driver; the heading gives the full number and no line says the list is cut.
- Esc, the corner X or the scrim on the confirm step (while nothing is running) close the whole window, as Cancel does on the form; typed values are lost then. `Keep as it is` keeps them.
- If the answer of a switch is lost on the way after the server has written, the screen says nothing was changed. Trying again is safe (turning on again marks only what is still unmarked), and a reload shows the true state.

## TDD Gate Compliance

Each task has a `test(100-16)` commit before its implementation commits. The implementation commits carry `security(100-16)` and `fix(100-16)` instead of `feat`, as the plan requires. The RED run of Task 1 used a throwaway stub route that was never committed, so the failures were assertion failures.

## Verification

- `npx vitest run` on `admin-gnet-partner-test`, `admin-gnet-partners-page`, `admin-gnet-partner-review`, `admin-no-hardcoded-colors`, `admin-gnet-partners`, `admin-gnet-vehicle-types`, `admin-gnet-vehicle-types-page`, `webhook-isolation-guard`, `consent-locale-check`: 9 files, 272 tests passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none new. `npx eslint --quiet` on the changed files: clean.
- Not checked: no browser and no database. The confirm step at 1280px and 375px is on the deploy-day list of plan 100-27.

## Issues Encountered

None.

## Threats

T-100-70 to T-100-75 are mitigated as planned and each has a test case. No package was installed. No new surface outside the threat model, and no stubs.

## Next Phase Readiness

- Plan 100-26: after 118 is applied, open the confirm step for a partner once before confirming anything; it is read-only and proves the preview function and the route against the live schema.
- Plan 100-27: add the confirm step to the deploy-day browser checks.

## Self-Check: PASSED

The created files exist and the seven task commits are in the repository.
