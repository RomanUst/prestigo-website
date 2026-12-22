---
phase: "100"
slug: "certification-tooling-evidence"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-22"
---

# Phase 100 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (jsdom default, `// @vitest-environment node` per file where needed) |
| **Config file** | `vitest.config.ts` (alias `@`, setup `tests/setup.ts`) |
| **Quick run command** | `npx vitest run tests/migration-118.test.ts tests/migration-119.test.ts tests/gnet-test-flag.test.ts tests/gnet-exchange-log.test.ts tests/gnet-farmin.test.ts` |
| **Full suite command** | `npx vitest run` |
| **Estimated runtime** | ~90 seconds (full suite); type check `npx tsc --noEmit` ~7 seconds (baseline 25 errors, all in `tests/`) |

There is no local database and no SQL parser. SQL is proven by text tests of the migration files (`tests/helpers/latest-migration.ts`) and by rolled-back smoke files that only the live apply runs. A smoke is ONE transaction: `now()` is constant in it, so no smoke assertion may rely on a time difference or on ordering by `created_at`.

---

## Sampling Rate

- **After every task commit:** Run the single test file of the task plus `npx tsc --noEmit`
- **After every plan wave:** Run the quick run command plus `npx vitest run tests/admin-gnet-*.test.* tests/driver-*.test.* tests/migration-1*.test.ts`
- **Before `/gsd-verify-work`:** Full suite must be green (compare failures to the base worktree's known failures), then, once the owner lifts the hold on the migrations, the live apply of 118 and 119 with both rolled-back smokes and one listing run of the purge against production (it must show every gnettest reservation as kept as evidence and nothing as removable)
- **Max feedback latency:** 90 seconds

---

## Per-Task Verification Map

Filled by the planner on 2026-12-22 with the real task ids (`<plan>-T<n>`) of plans 100-01 to 100-29 (revised after the plan check of 2026-12-22: 100-19 and 100-23 were split into 100-19 + 100-28 and 100-23 + 100-29). Every implementation task has an automated command (the first one of its `<verify>` is shown; a command longer than 150 characters is cut here, the plan holds it in full). Checkpoint tasks (100-26-T1, 100-26-T2, 100-27-T2) are verified by the evidence-file check of the task that follows them. "Secure Behavior" is the task's own done line; the threat references are the threat ids of the task's plan.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 100-01-T1 | 100-01 | 1 | CERT-01 | T-100-01..05 | A reservation of a flagged sender is stamped in the intake transaction without touching the intake function. | migration text | `npx vitest run tests/migration-118.test.ts` | ❌ W0 | ⬜ pending |
| 100-01-T2 | 100-01 | 1 | CERT-01 | T-100-01..05 | One database call flags a sender and marks its reservations; the service record and the reverse direction are closed in SQL. | migration text | `npx vitest run tests/migration-118.test.ts` | ❌ W0 | ⬜ pending |
| 100-01-T3 | 100-01 | 1 | CERT-01 | T-100-01..05 | The database refuses a mismatched assignment whatever code writes it. | migration text | `npx vitest run tests/migration-118.test.ts tests/migration-113.test.ts tests/migration-109.test.ts` | ❌ W0 | ⬜ pending |
| 100-02-T1 | 100-02 | 2 | CERT-01 | T-100-06..09 | The statistics sub-tabs no longer count a test reservation once 118 is live. | migration text | `npx vitest run tests/migration-118.test.ts tests/booking-status-parity.test.ts` | ❌ W0 | ⬜ pending |
| 100-02-T2 | 100-02 | 2 | CERT-01 | T-100-06..09 | The list can be filtered by the test flag in SQL, with correct totals and pages. | migration text | `npx vitest run tests/migration-118.test.ts tests/admin-search-bookings-hide-cancelled.test.ts tests/admin-search-bookings-email.test.ts` | ❌ W0 | ⬜ pending |
| 100-02-T3 | 100-02 | 2 | CERT-01 | T-100-06..09 | The live apply has a smoke that proves the stamp, the switch, the hold default, the assignment rule, the statistics and the list filter on the real database. | file check (smoke steps) | `f=.planning/phases/100-certification-tooling-evidence/100-02-smoke-118.sql; for t in stamp_off_partner switch_marks_existing hold_default stamp_at_...` | ❌ W0 | ⬜ pending |
| 100-03-T1 | 100-03 | 1 | CERT-02 | T-100-10..13 | A log row cannot hold an oversized body, and the log can be listed by time. | migration text | `npx vitest run tests/migration-119.test.ts tests/gnet-data-model-migration.test.ts` | ❌ W0 | ⬜ pending |
| 100-03-T2 | 100-03 | 1 | CERT-02 | T-100-10..13 | An erased person's exchange bodies are blanked together with the stored payload. | migration text | `npx vitest run tests/migration-119.test.ts tests/migration-115.test.ts tests/migration-109.test.ts tests/erasure-migration.test.ts` | ❌ W0 | ⬜ pending |
| 100-03-T3 | 100-03 | 1 | CERT-02 | T-100-10..13 | The erasure report shows how many exchange rows were blanked, before and after the apply. | route unit | `npx vitest run tests/erasure.test.ts tests/admin-erasure.test.ts` | ✅ | ⬜ pending |
| 100-04-T1 | 100-04 | 2 | CERT-01 | T-100-14..19 | The listing shows what could be removed and what is kept as evidence, with a count and a fingerprint, and returns no personal data. | migration text | `npx vitest run tests/migration-119.test.ts` | ❌ W0 | ⬜ pending |
| 100-04-T2 | 100-04 | 2 | CERT-01 | T-100-14..19 | One suspicious booking stops the whole purge instead of being removed or skipped. | migration text | `npx vitest run tests/migration-119.test.ts` | ❌ W0 | ⬜ pending |
| 100-04-T3 | 100-04 | 2 | CERT-01 | T-100-14..19 | The purge refuses to run on a database whose shape it does not fully know. | migration text | `npx vitest run tests/migration-119.test.ts tests/migration-116.test.ts` | ❌ W0 | ⬜ pending |
| 100-05-T1 | 100-05 | 3 | CERT-01, CERT-02 | T-100-20..26 | The delete can remove only what the scan lists, only when the caller holds the count and fingerprint of that list. | migration text | `npx vitest run tests/migration-119.test.ts` | ❌ W0 | ⬜ pending |
| 100-05-T2 | 100-05 | 3 | CERT-01, CERT-02 | T-100-20..26 | The smoke proves that a held sender, a real booking, a wrong count, a wrong fingerprint, a money trace and an unknown table each stop the purge. | file check (smoke steps) | `f=.planning/phases/100-certification-tooling-evidence/100-05-smoke-119.sql; for t in log_size_check erasure_scrubs_log purge_only_smoke_rows purge_...` | ✅ | ⬜ pending |
| 100-05-T3 | 100-05 | 3 | CERT-01, CERT-02 | T-100-20..26 | The live apply can prove, on the real database and with nothing left behind, that the purge removes its own listed set and nothing else. | file check (smoke steps) | `f=.planning/phases/100-certification-tooling-evidence/100-05-smoke-119.sql; for t in log_size_check erasure_scrubs_log purge_only_smoke_rows purge_...` | ❌ W0 | ⬜ pending |
| 100-06-T1 | 100-06 | 1 | CERT-01, CERT-02 | T-100-27..32 | Every later plan can ask one module who may be assigned, who may be notified and what the mark is called. | unit | `npx vitest run tests/gnet-test-flag.test.ts` | ❌ W0 | ⬜ pending |
| 100-06-T2 | 100-06 | 1 | CERT-01, CERT-02 | T-100-27..32 | A row of the exchange log can be built and described without a database. | unit | `npx vitest run tests/gnet-exchange-log.test.ts` | ❌ W0 | ⬜ pending |
| 100-06-T3 | 100-06 | 1 | CERT-01, CERT-02 | T-100-27..32 | No credential-named key and no passenger value of an exchange without a booking can reach a stored row, whatever shape the body has. | unit | `npx vitest run tests/gnet-exchange-log.test.ts tests/gnet-test-flag.test.ts` | ❌ W0 | ⬜ pending |
| 100-07-T1 | 100-07 | 1 | CERT-01 | T-100-33..35 | A robot reservation no longer becomes a CRM lead. | unit | `npx vitest run tests/lead-sync-booking.test.ts tests/lead-sync.test.ts tests/crm-sync.test.ts` | ✅ | ⬜ pending |
| 100-07-T2 | 100-07 | 1 | CERT-01 | T-100-33..35 | A robot passenger no longer enters the identity registry or the chat contacts. | unit | `npx vitest run tests/sync-resolve.test.ts tests/identity-store.test.ts tests/lead-sync-booking.test.ts` | ✅ | ⬜ pending |
| 100-08-T1 | 100-08 | 1 | CERT-01 | T-100-36..39 | Today's KPIs, month revenue, the breakdowns and the 12-month series no longer count a test reservation. | route unit | `npx vitest run tests/admin-stats-main.test.ts tests/admin-stats-routes.test.ts` | ❌ W0 | ⬜ pending |
| 100-08-T2 | 100-08 | 1 | CERT-01 | T-100-36..39 | Flagging a sender removes its events from the office calendar, and a new test reservation never gets one. | unit | `npx vitest run tests/google-calendar-sync.test.ts` | ✅ | ⬜ pending |
| 100-08-T3 | 100-08 | 1 | CERT-01 | T-100-36..39 | Robot bookings can have their own calendar when the owner wants one, and never touch the office calendar. | route unit | `npx vitest run tests/google-calendar-sync.test.ts tests/admin-stats-main.test.ts` | ❌ W0 | ⬜ pending |
| 100-09-T1 | 100-09 | 2 | CERT-01 | T-100-40..44 | Any sender can ask one function whether a driver may hear about a booking, and the answer never breaks on a database that has no flag column yet. | unit | `npx vitest run tests/gnet-test-flag-read.test.ts tests/gnet-test-flag.test.ts` | ❌ W0 | ⬜ pending |
| 100-09-T2 | 100-09 | 2 | CERT-01 | T-100-40..44 | The office cannot put a real driver on a test trip or the test driver on a real trip. | route unit | `npx vitest run tests/admin-assign-gnet.test.ts tests/admin-assignment.test.ts tests/driver-cabinet-assign-email.test.ts` | ✅ | ⬜ pending |
| 100-09-T3 | 100-09 | 2 | CERT-01 | T-100-40..44 | The offer path respects the rule and still serves the test driver. | route unit | `npx vitest run tests/driver-cabinet-assign-email.test.ts tests/admin-assign-gnet.test.ts tests/admin-assignment.test.ts` | ✅ | ⬜ pending |
| 100-10-T1 | 100-10 | 2 | CERT-01 | T-100-45..47 | The API can mark a driver as test and refuses it while that would put a test driver on a real trip. | route unit | `npx vitest run tests/admin-drivers.test.ts` | ✅ | ⬜ pending |
| 100-10-T2 | 100-10 | 2 | CERT-01 | T-100-45..47 | The office can switch a driver to Test driver from his form and sees why when it is refused. | component | `npx vitest run tests/admin-driver-cabinet-ui.test.tsx` | ✅ | ⬜ pending |
| 100-10-T3 | 100-10 | 2 | CERT-01 | T-100-45..47 | The office sees at a glance which driver is the test driver. | component | `npx vitest run tests/admin-driver-cabinet-ui.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ✅ | ⬜ pending |
| 100-11-T1 | 100-11 | 3 | CERT-01 | T-100-48..50 | A vehicle change on a test reservation no longer pushes to a real driver. | route unit | `npx vitest run tests/admin-assign-vehicle.test.ts` | ✅ | ⬜ pending |
| 100-11-T2 | 100-11 | 3 | CERT-01 | T-100-48..50 | Switching a vehicle off never notifies a real driver about a test trip. | route unit | `npx vitest run tests/fleet-release-notify.test.ts tests/admin-fleet-deactivate.test.ts` | ✅ | ⬜ pending |
| 100-11-T3 | 100-11 | 3 | CERT-01 | T-100-48..50 | An accepted offer on a test reservation e-mails only a test driver. | unit | `npx vitest run tests/driver-accept-email.test.ts tests/driver-offer.test.ts` | ✅ | ⬜ pending |
| 100-12-T1 | 100-12 | 3 | CERT-01 | T-100-51..53 | The 2-hour reminder of a test trip reaches only a test driver. | route unit | `npx vitest run tests/cron-reminder-2h.test.ts` | ✅ | ⬜ pending |
| 100-12-T2 | 100-12 | 3 | CERT-01 | T-100-51..53 | The 24-hour reminder of a test trip reaches only a test driver. | route unit | `npx vitest run tests/cron-reminder-24h.test.ts` | ✅ | ⬜ pending |
| 100-12-T3 | 100-12 | 3 | CERT-01 | T-100-51..53 | An office cancel of a test trip e-mails only a test driver. | route unit | `npx vitest run tests/payments-cancel-notices.test.ts tests/payments-cancel.test.ts tests/admin-bookings-cancel.test.ts` | ✅ | ⬜ pending |
| 100-13-T1 | 100-13 | 2 | CERT-02 | T-100-54..59 | A request and its answer can be recorded after the fact without any way to disturb the request. | unit | `npx vitest run tests/gnet-exchange-writer.test.ts tests/gnet-exchange-log.test.ts` | ❌ W0 | ⬜ pending |
| 100-13-T2 | 100-13 | 2 | CERT-02 | T-100-54..59 | Every authenticated request passes through one wrapper that records it without touching the answer. | route unit | `npx vitest run tests/gnet-farmin.test.ts` | ✅ | ⬜ pending |
| 100-13-T3 | 100-13 | 2 | CERT-02 | T-100-54..59 | The inbound record is proven for every path of the route, and the unauthenticated paths leave no trace. | route unit | `npx vitest run tests/gnet-farmin.test.ts tests/gnet-exchange-writer.test.ts` | ❌ W0 | ⬜ pending |
| 100-14-T1 | 100-14 | 3 | CERT-02 | T-100-60..64 | The client can tell an observer what it sent and what came back, without the token and without any effect on delivery. | unit | `npx vitest run tests/gnet-client.test.ts tests/gnet-test-flag.test.ts` | ❌ W0 | ⬜ pending |
| 100-14-T2 | 100-14 | 3 | CERT-02 | T-100-60..64 | A list of attempts can be stored without any way to block or fail the caller. | unit | `npx vitest run tests/gnet-exchange-writer.test.ts` | ❌ W0 | ⬜ pending |
| 100-14-T3 | 100-14 | 3 | CERT-02 | T-100-60..64 | Every status and price push leaves its HTTP attempts in the log, and delivery behaves exactly as before. | unit | `npx vitest run tests/gnet-push-engine.test.ts tests/gnet-push.test.ts tests/gnet-push-deliver.test.ts tests/gnet-push-alert.test.ts tests/gnet-test...` | ❌ W0 | ⬜ pending |
| 100-15-T1 | 100-15 | 4 | CERT-01 | T-100-65..69 | A partner change or cancel of a test reservation reaches the test driver and no real driver. | unit | `npx vitest run tests/gnet-partner-notify.test.ts tests/gnet-partner-notice-catchup.test.ts tests/partner-notice-email.test.ts` | ✅ | ⬜ pending |
| 100-15-T2 | 100-15 | 4 | CERT-01 | T-100-65..69 | An office e-mail about a robot reservation says so in its subject. | unit | `npx vitest run tests/gnet-push-alert.test.ts tests/gnet-partner-notify.test.ts tests/gnet-push-engine.test.ts tests/gnet-test-flag.test.ts` | ❌ W0 | ⬜ pending |
| 100-15-T3 | 100-15 | 4 | CERT-01 | T-100-65..69 | A driver sender added without the rule fails the suite. | unit | `npx vitest run tests/gnet-test-flag.test.ts` | ❌ W0 | ⬜ pending |
| 100-16-T1 | 100-16 | 2 | CERT-01 | T-100-70..75 | An admin, and only an admin, can preview and switch the test sender flag, and the operator is recorded. | route unit | `npx vitest run tests/admin-gnet-partner-test.test.ts tests/admin-gnet-partner-review.test.ts` | ❌ W0 | ⬜ pending |
| 100-16-T2 | 100-16 | 2 | CERT-01 | T-100-70..75 | The office sees which sender is a test sender. | component | `npx vitest run tests/admin-gnet-partners-page.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ✅ | ⬜ pending |
| 100-16-T3 | 100-16 | 2 | CERT-01 | T-100-70..75 | The office can turn a partner into a test sender knowingly: it sees the counts and the affected trips before it confirms. | component | `npx vitest run tests/admin-gnet-partners-page.test.tsx tests/admin-gnet-partner-test.test.ts tests/admin-no-hardcoded-colors.test.ts` | ❌ W0 | ⬜ pending |
| 100-17-T1 | 100-17 | 3 | CERT-01 | T-100-76..78 | A test reservation is recognisable in the list at a glance. | component | `npx vitest run tests/gnet-test-badge.test.tsx tests/bookings-test-filter.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ❌ W0 | ⬜ pending |
| 100-17-T2 | 100-17 | 3 | CERT-01 | T-100-76..78 | The list can be asked for test reservations only, or without them, with correct totals. | route unit | `npx vitest run tests/admin-bookings.test.ts tests/admin-bookings-dispatch.test.ts` | ✅ | ⬜ pending |
| 100-17-T3 | 100-17 | 3 | CERT-01 | T-100-76..78 | The office can hide or isolate robot runs in the list, and the KPI cards never count them. | component | `npx vitest run tests/bookings-test-filter.test.tsx tests/admin-bookings-kpi-decoupling.test.tsx tests/bookings-workspace.test.tsx tests/admin-no-ha...` | ❌ W0 | ⬜ pending |
| 100-18-T1 | 100-18 | 4 | CERT-01 | T-100-79..80 | A robot reservation on the board is always visibly TEST. | component | `npx vitest run tests/dispatch-board.test.tsx tests/gnet-partner-marker.test.tsx tests/gnet-push-marker.test.tsx` | ✅ | ⬜ pending |
| 100-18-T2 | 100-18 | 4 | CERT-01 | T-100-79..80 | A robot reservation in the calendar reads TEST before its reference. | component | `npx vitest run tests/dispatch-calendar.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ✅ | ⬜ pending |
| 100-18-T3 | 100-18 | 4 | CERT-01 | T-100-79..80 | An opened robot reservation says TEST in its header. | component | `npx vitest run tests/booking-panel-test-mark.test.tsx tests/booking-detail-panel.test.tsx` | ❌ W0 | ⬜ pending |
| 100-19-T1 | 100-19 | 5 | CERT-01 | T-100-81 | The booking view says that the sender of a reservation is a test sender. | component | `npx vitest run tests/gnet-booking-info.test.ts tests/booking-detail-panel.test.tsx tests/gnet-booking-vehicle-line.test.tsx` | ✅ | ⬜ pending |
| 100-19-T2 | 100-19 | 5 | CERT-01 | T-100-81 | The booking view says a reservation is a test, and the push block has the label that no longer collides with the exchange list. | component | `npx vitest run tests/booking-detail-panel.test.tsx tests/gnet-push-dialogs.test.tsx tests/gnet-partner-changes-block.test.tsx tests/admin-no-hardco...` | ✅ | ⬜ pending |
| 100-20-T1 | 100-20 | 2 | CERT-01 | T-100-84..86 | The test driver sees TEST on a test ride in his list. | component | `npx vitest run tests/driver-cabinet-rides.test.ts tests/driver-test-mark.test.tsx tests/driver-cabinet-rides-ui.test.tsx tests/driver-cabinet-isola...` | ❌ W0 | ⬜ pending |
| 100-20-T2 | 100-20 | 2 | CERT-01 | T-100-84..86 | The test driver sees TEST on a test offer before he accepts it. | component | `npx vitest run tests/driver-test-mark.test.tsx tests/driver-cabinet-offers-ui.test.tsx` | ❌ W0 | ⬜ pending |
| 100-20-T3 | 100-20 | 2 | CERT-01 | T-100-84..86 | A finished test ride still reads TEST in the driver's history. | component | `npx vitest run tests/driver-test-mark.test.tsx tests/driver-cabinet-ride-detail.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ❌ W0 | ⬜ pending |
| 100-21-T1 | 100-21 | 3 | CERT-01 | T-100-87..88 | The trip sheet of a test trip says TEST under its status. | component | `npx vitest run tests/driver-trip-test-mark.test.tsx tests/driver-trip-screen.test.tsx` | ❌ W0 | ⬜ pending |
| 100-21-T2 | 100-21 | 3 | CERT-01 | T-100-87..88 | The details and the summary of a test trip carry the mark. | component | `npx vitest run tests/driver-trip-test-mark.test.tsx tests/driver-trip-screen.test.tsx tests/driver-trip-cash.test.ts` | ❌ W0 | ⬜ pending |
| 100-21-T3 | 100-21 | 3 | CERT-01 | T-100-87..88 | Every driver surface that shows a trip marks a test trip, and none can reach the evidence or the log. | component | `npx vitest run tests/driver-response-page.test.tsx tests/driver-trip-test-mark.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ❌ W0 | ⬜ pending |
| 100-22-T1 | 100-22 | 2 | CERT-02 | T-100-89..93 | The admin can read everything GNet asks to see for one booking in one request, and nobody else can. | route unit | `npx vitest run tests/admin-gnet-evidence.test.ts` | ❌ W0 | ⬜ pending |
| 100-22-T2 | 100-22 | 2 | CERT-02 | T-100-89..93 | A JSON is loaded only when the admin opens it, one exchange at a time. | route unit | `npx vitest run tests/admin-gnet-exchange-log.test.ts` | ❌ W0 | ⬜ pending |
| 100-22-T3 | 100-22 | 2 | CERT-02 | T-100-89..93 | The admin can page through recent exchanges, including those that never became a booking, and search one transaction exactly. | route unit | `npx vitest run tests/admin-gnet-exchange-log.test.ts tests/admin-gnet-evidence.test.ts` | ❌ W0 | ⬜ pending |
| 100-23-T1 | 100-23 | 3 | CERT-02 | T-100-94..96 | An exchange can be read line by line, in the order it happened, in Prague time. | component | `npx vitest run tests/gnet-exchange-list.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ❌ W0 | ⬜ pending |
| 100-23-T2 | 100-23 | 3 | CERT-02 | T-100-94..96 | A JSON can be opened and copied, and nothing in it can run in the admin. | component | `npx vitest run tests/gnet-exchange-list.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ❌ W0 | ⬜ pending |
| 100-24-T1 | 100-24 | 4 | CERT-02 | T-100-99..101 | The admin can open a tab that lists recent exchanges, with or without a booking. | component | `npx vitest run tests/admin-gnet-exchange-log-panel.test.tsx tests/admin-gnet-partners-page.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ❌ W0 | ⬜ pending |
| 100-24-T2 | 100-24 | 4 | CERT-02 | T-100-99..101 | The admin can find one transaction, see only the requests that never became a booking, and page back through the log. | component | `npx vitest run tests/admin-gnet-exchange-log-panel.test.tsx tests/gnet-exchange-list.test.tsx tests/driver-trip-test-mark.test.tsx` | ❌ W0 | ⬜ pending |
| 100-25-T1 | 100-25 | 4 | CERT-01 | T-100-102..106 | The owner can see what a purge would remove and what is kept as evidence, without any risk of removing anything. | script (fake curl) | `npx vitest run tests/gnet-test-purge-script.test.ts` | ❌ W0 | ⬜ pending |
| 100-25-T2 | 100-25 | 4 | CERT-01 | T-100-102..106 | A delete happens only when the owner asked for it with the flag and typed the count he just read. | script (fake curl) | `npx vitest run tests/gnet-test-purge-script.test.ts` | ❌ W0 | ⬜ pending |
| 100-25-T3 | 100-25 | 4 | CERT-01 | T-100-102..106 | Nothing the database or a tampered answer returns can make the script run a command, send a broken request or call anything but the two purge functions. | script (fake curl) | `npx vitest run tests/gnet-test-purge-script.test.ts tests/gnet-farmin-latency-script.test.ts` | ❌ W0 | ⬜ pending |
| 100-26-T1 | 100-26 | 9 | CERT-01, CERT-02 | T-100-107..111 | The owner or the orchestrator chose when 118 and 119 go live, and the choice and the deploy order are on file. | checkpoint (decision) | — (verified by the evidence-file check of the task that follows) | — | ⬜ pending |
| 100-26-T2 | 100-26 | 9 | CERT-01, CERT-02 | T-100-107..111 | Production has 118 and 119, locked down and smoke-proven, with the partner cancel and update re-proven and the purge only listed. | checkpoint (human-action) | — (verified by the evidence-file check of the task that follows) | — | ⬜ pending |
| 100-26-T3 | 100-26 | 9 | CERT-01, CERT-02 | T-100-107..111 | The live schema is recorded and matches the committed migrations. | file check (evidence) | `f=.planning/phases/100-certification-tooling-evidence/100-26-LIVE-APPLY.md; for t in SMOKE_OK_118 SMOKE_OK_119 SMOKE_OK_116 SMOKE_OK_117 'Numbering...` | ❌ W0 | ⬜ pending |
| 100-27-T1 | 100-27 | 10 | CERT-01, CERT-02 | T-100-112..114 | The owner has one page with every choice made for him, the order of deploy day, the purge dry run and the checks only he can do. | file check (evidence) | `f=.planning/phases/100-certification-tooling-evidence/100-OWNER-ACTIONS.md; for t in 'owner_choices=provisional' 'needs_review_question=' 'purge_li...` | ✅ | ⬜ pending |
| 100-27-T2 | 100-27 | 10 | CERT-01, CERT-02 | T-100-112..114 | The choices are the owner's, or are explicitly still provisional; the question is with GNet or explicitly parked. | checkpoint (human-action) | — (verified by the evidence-file check of the task that follows) | — | ⬜ pending |
| 100-27-T3 | 100-27 | 10 | CERT-01, CERT-02 | T-100-112..114 | Verification sees exactly which human checks are still open and which plan each one backs. | file check (evidence) | `f=.planning/phases/100-certification-tooling-evidence/100-OWNER-ACTIONS.md; grep -q 'Deferred to deploy day' "$f" && grep -qE 'owner_choices=(confi...` | ✅ | ⬜ pending |
| 100-28-T1 | 100-28 | 6 | CERT-01 | T-100-82..83 | The office is offered only drivers the server will accept. | component | `npx vitest run tests/assign-driver-dialog.test.tsx` | ✅ | ⬜ pending |
| 100-28-T2 | 100-28 | 6 | CERT-01 | T-100-82..83 | The office sees when a real driver is still on a test reservation and how to fix it. | component | `npx vitest run tests/DriverAssignmentSection.test.tsx tests/assign-driver-dialog.test.tsx tests/booking-detail-panel.test.tsx tests/admin-no-hardco...` | ✅ | ⬜ pending |
| 100-29-T1 | 100-29 | 7 | CERT-02 | T-100-95..115 | The fields GNet grades for a NEW are in one section that costs nothing until it is opened. | component | `npx vitest run tests/gnet-evidence-section.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ❌ W0 | ⬜ pending |
| 100-29-T2 | 100-29 | 7 | CERT-02 | T-100-95..115 | The applied UPDATE, the cancel answer and the exchange are in the same section, filled by one request. | component | `npx vitest run tests/gnet-evidence-section.test.tsx tests/gnet-exchange-list.test.tsx` | ❌ W0 | ⬜ pending |
| 100-29-T3 | 100-29 | 7 | CERT-02 | T-100-95..115 | The booking view shows the evidence in one place, for the admin only. | component | `npx vitest run tests/booking-detail-panel.test.tsx tests/gnet-evidence-section.test.tsx tests/gnet-exchange-list.test.tsx tests/gnet-partner-change...` | ❌ W0 | ⬜ pending |

Requirement → test map from research (see `100-RESEARCH.md` § Validation Architecture):

| Requirement | Behavior | Test Type | Automated Command | File Exists |
|-------------|----------|-----------|-------------------|-------------|
| CERT-01 | Flag stamped at intake; sender switch marks existing reservations and never un-marks | migration text + smoke | `npx vitest run tests/migration-118.test.ts` | ❌ W0 |
| CERT-01 | Out of statistics: `stats_trips()` and the eight direct queries | migration text + route unit | `npx vitest run tests/migration-118.test.ts tests/admin-stats-main.test.ts` | ❌ W0 |
| CERT-01 | Out of the office calendar; existing event removed on flagging | unit + smoke token | `npx vitest run tests/google-calendar-sync.test.ts` | ✅ extend |
| CERT-01 | Real drivers get nothing: assignment rule and send-time rule | route unit + source | `npx vitest run tests/admin-assign-gnet.test.ts tests/gnet-test-flag.test.ts` | ✅ / ❌ W0 |
| CERT-01 | Marked in the admin and on the driver's screens; list filter | component + route unit | `npx vitest run tests/gnet-test-badge.test.tsx tests/admin-bookings.test.ts` | ❌ W0 / ✅ |
| CERT-01 | One command lists, then removes; cannot match a real booking; held senders are kept | migration text + smoke + script text | `npx vitest run tests/migration-119.test.ts tests/gnet-test-purge-script.test.ts` | ❌ W0 |
| CERT-01 | Nothing GNet receives changes (CX-1, CX-3) | source | `npx vitest run tests/gnet-test-flag.test.ts` | ❌ W0 |
| CERT-02 | Inbound exchange recorded after the answer, without credentials | route unit | `npx vitest run tests/gnet-farmin.test.ts tests/gnet-exchange-log.test.ts` | ✅ extend / ❌ W0 |
| CERT-02 | Outbound exchange recorded per HTTP attempt, without the token | unit | `npx vitest run tests/gnet-client.test.ts tests/gnet-push-engine.test.ts` | ✅ extend |
| CERT-02 | Evidence in one place, admin only, bodies as text | route unit + component | `npx vitest run tests/admin-gnet-evidence.test.ts tests/gnet-evidence-section.test.tsx` | ❌ W0 |
| CERT-02 | Exchange log tab with exchanges that have no booking | route unit | `npx vitest run tests/admin-gnet-exchange-log.test.ts` | ❌ W0 |
| CERT-02 | Erasure blanks the log bodies of an erased booking | migration text + unit | `npx vitest run tests/migration-119.test.ts tests/erasure.test.ts` | ❌ W0 / ✅ |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

Each "❌ W0" file is created by the first task that lists it (tests written first, red, then the code):

- [ ] `tests/migration-118.test.ts` and the rolled-back smoke for 118 (tokens: `stamp_at_intake`, `stamp_off_partner`, `switch_marks_existing`, `switch_off_keeps`, `service_record_refused`, `calendar_queued`, `assign_guard_both_ways`, `stats_excludes`, `search_filter`, `rls`, `grants`)
- [ ] `tests/migration-119.test.ts` and the rolled-back smoke for 119 (tokens: `purge_hold_keeps`, `purge_list_no_pii`, `purge_wrong_count`, `purge_wrong_fingerprint`, `purge_money_stops`, `purge_unknown_dependent`, `purge_deletes_all`, `purge_real_untouched`, `purge_run_record`, `erasure_statement`, `rls`, `grants`)
- [ ] `tests/gnet-test-flag.test.ts` (rule helpers, static coverage of every driver sender, the D-04 source check)
- [ ] `tests/gnet-exchange-log.test.ts` (redaction, the no-booking scrub, cap, kinds, row builders - pure module, plan 100-06) and `tests/gnet-exchange-writer.test.ts` (the two writers with a Supabase double - plans 100-13, 100-14; the planner split the writers into `lib/gnet-exchange-writer.ts` so the pure module stays client-safe)
- [ ] Added by the planner's split: `tests/gnet-test-flag-read.test.ts` (100-09), `tests/bookings-test-filter.test.tsx` (100-17), `tests/booking-panel-test-mark.test.tsx` (100-18), `tests/driver-trip-test-mark.test.tsx` (100-21, holds the static scan T14), `tests/gnet-exchange-list.test.tsx` (100-23), `tests/admin-gnet-exchange-log-panel.test.tsx` (100-24)
- [ ] Smoke files are `100-02-smoke-118.sql` and `100-05-smoke-119.sql`; their final token lists are in plans 100-02 and 100-05 (they extend the lists above, for example `purge_only_smoke_rows`, `purge_real_ids_kept`, `purge_unknown_column`, `triggers_absent`)
- [ ] `tests/admin-stats-main.test.ts` (the main stats route has no test today)
- [ ] `tests/gnet-test-purge-script.test.ts` (pattern: `tests/gnet-farmin-latency-script.test.ts`)
- [ ] `tests/admin-gnet-partner-test.test.ts`, `tests/admin-gnet-evidence.test.ts`, `tests/admin-gnet-exchange-log.test.ts`
- [ ] `tests/gnet-test-badge.test.tsx`, `tests/gnet-evidence-section.test.tsx`, `tests/driver-test-mark.test.tsx`
- [ ] Changes to existing tests: `tests/migration-115.test.ts:244` (the live erasure definition is no longer the 115 one); a `vi.mock('@/lib/gnet-exchange-writer', …)` in `tests/gnet-farmin.test.ts` so its 17 `after()` count assertions stay true; `tests/erasure.test.ts:193-207` (new counter key); `tests/gnet-push-engine.test.ts:690-694` (exact object becomes `objectContaining`)
- [ ] Evidence file of the live apply (orchestrator applies 118 then 119 after 116 / 117; executors have no Supabase MCP)

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| The two migrations parse and behave on a real database | CERT-01, CERT-02 | No local Postgres; executors cannot run SQL | Orchestrator applies 118 and 119 after 116 / 117 and runs both rolled-back smokes; `SMOKE_OK_118` and `SMOKE_OK_119` are pasted into the evidence file |
| The purge listing on production shows every gnettest reservation as kept as evidence | CERT-01 | Needs the owner's service key and the live data | Owner runs `scripts/gnet-test-purge.sh` with no flag after the sender is switched to "Test sender"; nothing may be listed as removable; the delete mode is never run before sign-off |
| A gnettest booking disappears from the office Google Calendar after its sender is flagged | CERT-01 | Needs the live calendar | Flag the sender, open the office calendar, search for the booking reference |
| A real driver gets no push and no e-mail about a test reservation; the test driver gets them | CERT-01 | Needs real devices and mailboxes | With the test driver marked, run a robot case and a partner UPDATE / CANCEL; check both channels |
| Robot checks CX-1 and CX-3 stay Pass; FI-3..FI-7, FI-20, FI-23 have their evidence | CERT-01, CERT-02 | The robot runs on GNet's side | Owner runs the robot after deploy (Phase 102 procedure) and copies request / answer / callback examples from the exchange list |
| Badges, the filter, the evidence section and the tab look right at 1280 px and on the board | CERT-01, CERT-02 | No browser for executors | Owner or orchestrator opens the list, the board, one GNet booking and the Exchange log tab after deploy |

---

## Gap-Closure Round (plans 100-30 to 100-43, from the code review of 2026-12-22)

Added by the planner on 2026-12-22 and revised the same day after the plan check (plan 100-30 was split: its third
task is plan 100-43, wave 2, and every later wave moved by one). One row per task; the full commands are in each
plan's `<verify>`. Dispositions of all 44 findings: `100-REVIEW-DISPOSITION.md`. Every row is a TDD task (failing
test first) except the two mechanical tasks of plan 100-30 and the smoke-only tasks, which are file checks.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 100-30-T1 | 100-30 | 1 | CERT-01, CERT-02 | T-100-117..118 | The two migrations of this phase sort after the live migration of main; tests and smokes follow them, and the grants travel with the files. | file check + migration text | `npx vitest run tests/migration-121.test.ts tests/migration-122.test.ts tests/migration-115.test.ts` | ❌ W0 (moved files) | ⬜ pending |
| 100-30-T2 | 100-30 | 1 | CERT-01, CERT-02 | T-100-117..118 | No code comment, test or apply-day document names the old numbers. | file check (negative search) | see plan (search over app/api, components/admin, lib, scripts, tests) | ✅ | ⬜ pending |
| 100-43-T1 | 100-43 | 2 | CERT-01 | T-100-116, T-100-119 | The list function keeps the live pickup-time order; a later re-definition without this phase's clauses fails a test. | migration text | `npx vitest run tests/migration-121.test.ts tests/migration-redefinition-guard.test.ts tests/admin-search-bookings-pickup-time-sort.test.ts` | ❌ W0 | ⬜ pending |
| 100-43-T2 | 100-43 | 2 | CERT-01 | T-100-116, T-100-119 | The live apply can prove the pickup-time order on the real database. | file check (smoke step) | see plan (the step `search_sort_time` of `100-02-smoke-121.sql`) | ✅ | ⬜ pending |
| 100-31-T1 | 100-31 | 3 | CERT-01 | T-100-120..124 | A sender marked by mistake is restored by one call that refuses in every doubtful case. | migration text | `npx vitest run tests/migration-121.test.ts` | ✅ | ⬜ pending |
| 100-31-T2 | 100-31 | 3 | CERT-01 | T-100-120..124 | The switch locks in id order, marks only GNet bookings and answers the true total. | migration text | `npx vitest run tests/migration-121.test.ts tests/admin-gnet-partner-test.test.ts` | ✅ | ⬜ pending |
| 100-31-T3 | 100-31 | 3 | CERT-01 | T-100-120..124 | The live apply can prove the restore and its refusals. | file check (smoke steps) | see plan (loop over the tokens of `100-02-smoke-121.sql`) | ✅ | ⬜ pending |
| 100-32-T1 | 100-32 | 3 | CERT-01 | T-100-125..129 | A new booking reference in any migration from 116 on fails a test until the purge knows it. | migration text | `npx vitest run tests/migration-122.test.ts` | ✅ | ⬜ pending |
| 100-32-T2 | 100-32 | 3 | CERT-01, CERT-02 | T-100-125..129 | The listing counts test reservations of switched-off senders; the size checks cannot abort the file. | migration text | `npx vitest run tests/migration-122.test.ts tests/gnet-test-purge-script.test.ts` | ✅ | ⬜ pending |
| 100-32-T3 | 100-32 | 3 | CERT-01 | T-100-125..129 | The smoke runs the two-sender rule and the reference block without locking bookings. | file check (smoke steps) | see plan (loop over the tokens of `100-05-smoke-122.sql`) | ✅ | ⬜ pending |
| 100-33-T1 | 100-33 | 4 | CERT-01 | T-100-130..133 | A 5xx on the delete is reported as unknown, never as "nothing was removed". | script unit | `npx vitest run tests/gnet-test-purge-script.test.ts` | ✅ | ⬜ pending |
| 100-33-T2 | 100-33 | 4 | CERT-01 | T-100-130..133 | A delete can only be confirmed from a terminal. | script unit | `npx vitest run tests/gnet-test-purge-script.test.ts` | ✅ | ⬜ pending |
| 100-33-T3 | 100-33 | 4 | CERT-01 | T-100-130..133 | The owner sees how many reservations no list shows. | script unit | `npx vitest run tests/gnet-test-purge-script.test.ts` | ✅ | ⬜ pending |
| 100-34-T1 | 100-34 | 4 | CERT-02 | T-100-134..137 | A refused request leaves ids, codes, counts and times in the log and no free text. | unit (table-driven) | `npx vitest run tests/gnet-exchange-log.test.ts` | ✅ | ⬜ pending |
| 100-34-T2 | 100-34 | 4 | CERT-02 | T-100-134..137 | No body and no column of an exchange without a booking holds freely typed text. | unit (table-driven) | `npx vitest run tests/gnet-exchange-log.test.ts tests/gnet-exchange-writer.test.ts` | ✅ | ⬜ pending |
| 100-35-T1 | 100-35 | 5 | CERT-02 | T-100-138..143 | An answer of GNet is filtered whatever form it takes. | unit | `npx vitest run tests/gnet-exchange-log.test.ts tests/gnet-client.test.ts` | ✅ | ⬜ pending |
| 100-35-T2 | 100-35 | 5 | CERT-02 | T-100-138..143 | The key filter knows the common names and spares ordinary words. | unit | `npx vitest run tests/gnet-exchange-log.test.ts` | ✅ | ⬜ pending |
| 100-35-T3 | 100-35 | 5 | CERT-02 | T-100-138..143 | "Too large" and "erased" cannot be faked or mis-read. | unit | `npx vitest run tests/gnet-exchange-log.test.ts tests/admin-gnet-exchange-log.test.ts` | ✅ | ⬜ pending |
| 100-36-T1 | 100-36 | 6 | CERT-02 | T-100-144..147 | A late request for an erased booking is recorded without personal data; the inbound write is bounded. | unit | `npx vitest run tests/gnet-exchange-writer.test.ts tests/gnet-exchange-log.test.ts` | ✅ | ⬜ pending |
| 100-36-T2 | 100-36 | 6 | CERT-02 | T-100-144..147 | The outbound writer takes the same decision; our own credential values are never stored. | unit | `npx vitest run tests/gnet-exchange-writer.test.ts tests/gnet-push-engine.test.ts` | ✅ | ⬜ pending |
| 100-36-T3 | 100-36 | 6 | CERT-02 | T-100-144..147 | An invalid request about a known reservation is findable by a safe transaction id. | route unit | `npx vitest run tests/gnet-farmin.test.ts` | ✅ | ⬜ pending |
| 100-37-T1 | 100-37 | 4 | CERT-01 | T-100-148..152 | The list never shows a row the chip excludes and says when the database could not filter. | route unit | `npx vitest run tests/admin-bookings.test.ts` | ✅ | ⬜ pending |
| 100-37-T2 | 100-37 | 4 | CERT-01 | T-100-148..152 | The restore is reachable only through the guarded route; the switch answers the true total. | route unit | `npx vitest run tests/admin-gnet-partner-test.test.ts` | ✅ | ⬜ pending |
| 100-37-T3 | 100-37 | 4 | CERT-01 | T-100-148..152 | Two crossing office actions cannot leave a test driver on a real trip. | route unit | `npx vitest run tests/admin-drivers.test.ts` | ✅ | ⬜ pending |
| 100-38-T1 | 100-38 | 7 | CERT-02 | T-100-153..156 | A malformed element in a log answer reads as "could not be read". | component | `npx vitest run tests/gnet-exchange-list.test.tsx tests/admin-gnet-exchange-log-panel.test.tsx` | ✅ | ⬜ pending |
| 100-38-T2 | 100-38 | 7 | CERT-02 | T-100-153..156 | The tab never denies an exchange that exists; its test file is stable under load. | component | `npx vitest run tests/admin-gnet-exchange-log-panel.test.tsx` | ✅ | ⬜ pending |
| 100-38-T3 | 100-38 | 7 | CERT-02 | T-100-153..156 | A render fault in the tab stays in the tab. | component | `npx vitest run tests/admin-section-boundary.test.tsx` | ❌ W0 | ⬜ pending |
| 100-39-T1 | 100-39 | 8 | CERT-02 | T-100-157..160 | The evidence says "could not read" when it could not read. | component | `npx vitest run tests/gnet-evidence-section.test.tsx` | ✅ | ⬜ pending |
| 100-39-T2 | 100-39 | 8 | CERT-02 | T-100-157..160 | What does not follow the poll is dated and reloadable. | component | `npx vitest run tests/gnet-evidence-section.test.tsx` | ✅ | ⬜ pending |
| 100-39-T3 | 100-39 | 8 | CERT-02 | T-100-157..160 | A malformed evidence answer or a fault stays inside the section. | component | `npx vitest run tests/gnet-evidence-section.test.tsx tests/booking-detail-panel.test.tsx` | ✅ | ⬜ pending |
| 100-40-T1 | 100-40 | 7 | CERT-01 | T-100-161..164 | The switch never claims an outcome it cannot know. | component | `npx vitest run tests/admin-gnet-partners-page.test.tsx` | ✅ | ⬜ pending |
| 100-40-T2 | 100-40 | 7 | CERT-01 | T-100-161..164 | A sender marked by mistake is put right in two explicit steps with the count shown first. | component | `npx vitest run tests/admin-gnet-partners-page.test.tsx` | ✅ | ⬜ pending |
| 100-40-T3 | 100-40 | 7 | CERT-01 | T-100-161..164 | A repeated switch gives the true total; a cut list says it is cut. | component | `npx vitest run tests/admin-gnet-partners-page.test.tsx` | ✅ | ⬜ pending |
| 100-41-T1 | 100-41 | 7 | CERT-01 | T-100-165..166 | The dialog says the driver list could not be read instead of claiming there is no test driver. | component | `npx vitest run tests/assign-driver-dialog.test.tsx tests/DriverAssignmentSection.test.tsx` | ✅ | ⬜ pending |
| 100-41-T2 | 100-41 | 7 | CERT-01 | T-100-165..166 | After a rule refusal the office chooses from the current drivers. | component | `npx vitest run tests/assign-driver-dialog.test.tsx tests/DriverAssignmentSection.test.tsx` | ✅ | ⬜ pending |
| 100-42-T1 | 100-42 | 8 | CERT-01 | T-100-167..168 | The filter chip never claims more than the database did. | component | `npx vitest run tests/bookings-test-filter.test.tsx` | ✅ | ⬜ pending |
| 100-42-T2 | 100-42 | 8 | CERT-02 | T-100-167..168 | An exchange or evidence module that reaches driver code through any import chain fails a test. | static scan | `npx vitest run tests/driver-trip-test-mark.test.tsx` | ✅ | ⬜ pending |

Manual-only after this round (added to the table above): the smokes of 121 and 122 with their new steps
(`search_sort_time`, the five restore and switch steps, `purge_two_senders`, `purge_reference_stops`); the comparison
of the live `admin_search_bookings` with file 120 before the apply (plan 100-26, step 1b) and the schema cache reload
after it (step 3b); after the deploy, "Only test" answering without the "Test filter unavailable" sign; after the first
robot run, one inbound and one outbound exchange of a live booking showing real values and no `erased_check` line in
the function log (plan 100-36); the browser checks listed in the summaries of plans 100-38 to 100-42.

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 90s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
