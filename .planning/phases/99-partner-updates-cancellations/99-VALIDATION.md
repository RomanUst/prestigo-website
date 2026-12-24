---
phase: "99"
slug: "partner-updates-cancellations"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-20"
---

# Phase 99 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (jsdom default, `// @vitest-environment node` per file where needed) |
| **Config file** | `vitest.config.ts` (alias `@`, setup `tests/setup.ts`) |
| **Quick run command** | `npx vitest run tests/gnet-farmin.test.ts tests/migration-116.test.ts tests/gnet-partner-change.test.ts` |
| **Full suite command** | `npx vitest run` |
| **Estimated runtime** | ~90 seconds (full suite); type check `npx tsc --noEmit` ~7 seconds |

---

## Sampling Rate

- **After every task commit:** Run the single test file of the task plus `npx tsc --noEmit`
- **After every plan wave:** Run the quick run command plus `npx vitest run tests/driver-*.test.* tests/admin-gnet-*.test.*`
- **Before `/gsd-verify-work`:** Full suite must be green (compare failures to the base worktree's known failures), then the rolled-back live smoke for migration 116, then the owner's robot pass (`Cancel after confirm`, `Pickup update after confirm`)
- **Max feedback latency:** 90 seconds

---

## Per-Task Verification Map

Filled by the planner (2026-12-20). Task ids are `<plan>-T<n>`. Every implementation task has an automated command; no three consecutive tasks lack one. Checkpoint tasks (99-11-T1/T2, 99-12-T2) are owner/orchestrator actions verified by the evidence-file checks of the task that follows them.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 99-01-T1 | 99-01 | 1 | CHG-02 (D-01..D-05, D-17) | T-99-01, T-99-02, T-99-03, T-99-06 | threshold + cancel decided under one lock; status only via advance_booking_status; zone guard; service-role only | migration text | `npx vitest run tests/migration-116.test.ts` | ❌ W0 | ⬜ pending |
| 99-01-T2 | 99-01 | 1 | CHG-01 (D-09, D-16) | T-99-01 | class rule equal to lib/fleet.ts; Reviewed audited in one transaction | migration text | `npx vitest run tests/migration-116.test.ts` | ❌ W0 | ⬜ pending |
| 99-01-T3 | 99-01 | 1 | CHG-02, CHG-03 (D-14) | T-99-01, T-99-05 | rolled-back live smoke prepared (threshold_exact, no_gnet_push, grants, rls) | file check | `grep -q 'SMOKE_OK_116' .planning/phases/99-partner-updates-cancellations/99-01-smoke-116.sql` | ❌ W0 | ⬜ pending |
| 99-02-T1 | 99-02 | 1 | CHG-02 (D-05, D-06) | T-99-08 | unknown RPC answer is null (route 503), never success | unit | `npx vitest run tests/gnet-partner-change.test.ts` | ❌ W0 | ⬜ pending |
| 99-02-T2 | 99-02 | 1 | CHG-01 (D-12, D-14) | T-99-07 | only 14 allowlisted fields become driver words | unit | `npx vitest run tests/gnet-partner-change.test.ts` | ❌ W0 | ⬜ pending |
| 99-02-T3 | 99-02 | 1 | CHG-01 (D-05, D-07, D-13, D-16, D-17, D-18) | T-99-07 | fixed marker labels; no typed price | unit | `npx vitest run tests/gnet-partner-change.test.ts` | ❌ W0 | ⬜ pending |
| 99-03-T1 | 99-03 | 1 | CHG-01 (D-18) | T-99-09 | reference run writes reference_amount_eur only | unit | `npx vitest run tests/outbox.test.ts tests/gnet-price-deliver.test.ts` | ✅ extend | ⬜ pending |
| 99-03-T2 | 99-03 | 1 | CHG-01 (D-18) | T-99-10 | reference failures never mark price_calc_state | unit | `npx vitest run tests/gnet-price-deliver.test.ts tests/outbox.test.ts` | ✅ extend | ⬜ pending |
| 99-04-T1 | 99-04 | 2 | CHG-01 (D-12, D-15, D-16) | T-99-12, T-99-16 | per-field history + event in the write's transaction; driver_visible parity | migration text | `npx vitest run tests/migration-117.test.ts` | ❌ W0 | ⬜ pending |
| 99-04-T2 | 99-04 | 2 | CHG-01 (D-06..D-10, D-18) | T-99-11, T-99-13, T-99-14, T-99-15 | refused UPDATE keeps nothing; class release; locked price never re-priced | migration text | `npx vitest run tests/migration-117.test.ts tests/migration-116.test.ts tests/migration-110.test.ts` | ❌ W0 | ⬜ pending |
| 99-04-T3 | 99-04 | 2 | CHG-01 | T-99-11, T-99-12 | rolled-back live smoke prepared (refused_near_no_trace, release_class, price_agreed, grants) | file check | `grep -q 'SMOKE_OK_117' .planning/phases/99-partner-updates-cancellations/99-04-smoke-117.sql` | ❌ W0 | ⬜ pending |
| 99-05-T1 | 99-05 | 2 | CHG-02, CHG-03 (D-01..D-05, D-11, D-14) | T-99-17, T-99-19, T-99-21 | answer only from the RPC; no echo; driver notice for accepted cancel only | route + unit | `npx vitest run tests/gnet-farmin.test.ts tests/gnet-partner-notify.test.ts` | ✅ rewrite / ❌ W0 | ⬜ pending |
| 99-05-T2 | 99-05 | 2 | CHG-02 (D-05, D-17) | T-99-18, T-99-20 | urgent refused-cancel mail, driver named; one-line clamped values | unit | `npx vitest run tests/gnet-partner-notify.test.ts tests/gnet-farmin.test.ts` | ❌ W0 | ⬜ pending |
| 99-06-T1 | 99-06 | 2 | CHG-01, CHG-02 (D-05, D-07, D-16, D-17, D-18) | T-99-22, T-99-23 | fixed-label chips; enrichment failure never breaks the list | unit + component | `npx vitest run tests/gnet-booking-info.test.ts tests/gnet-partner-marker.test.tsx` | ✅ extend / ❌ W0 | ⬜ pending |
| 99-06-T2 | 99-06 | 2 | CHG-01 (D-05, D-07, D-13, D-16) | T-99-22 | board flags; single-booking summary loader | component | `npx vitest run tests/gnet-partner-marker.test.tsx tests/gnet-booking-info.test.ts` | ❌ W0 | ⬜ pending |
| 99-07-T1 | 99-07 | 2 | CHG-01 (D-15) | T-99-24 | partner author, no Notified badge on partner rows | component | `npx vitest run tests/booking-change-history.test.tsx` | ✅ extend | ⬜ pending |
| 99-07-T2 | 99-07 | 2 | CHG-01 (D-07, D-15) | T-99-25 | partner fields read as words; values as React text | component | `npx vitest run tests/booking-change-history.test.tsx` | ✅ extend | ⬜ pending |
| 99-08-T1 | 99-08 | 2 | CHG-01 (D-12, D-13) | T-99-27 | block carries labels only, gated after view checks | component + unit | `npx vitest run tests/driver-partner-change.test.tsx tests/driver-trip-screen.test.tsx` | ❌ W0 / ✅ | ⬜ pending |
| 99-08-T2 | 99-08 | 2 | CHG-01 (D-13) | T-99-26, T-99-28 | Seen bound to the token's assignment; strict schema; never touches bookings | route | `npx vitest run tests/driver-trip-progress.test.ts tests/driver-partner-change.test.tsx tests/driver-trip-step.test.ts` | ✅ extend | ⬜ pending |
| 99-09-T1 | 99-09 | 3 | CHG-01 (D-06, D-08, D-11, D-12, D-18) | T-99-29, T-99-30, T-99-31, T-99-32 | answer only from the RPC; price job per price_job; no PII in driver notice | route + unit | `npx vitest run tests/gnet-farmin.test.ts tests/gnet-partner-notify.test.ts` | ✅ extend | ⬜ pending |
| 99-09-T2 | 99-09 | 3 | CHG-01 (D-07, D-09, D-14, D-16) | T-99-29, T-99-33 | contacts masked in office mail; release notice without double audit | unit | `npx vitest run tests/gnet-partner-notify.test.ts tests/admin-fleet-deactivate.test.ts tests/admin-fleet.test.ts tests/gnet-farmin.test.ts` | ✅ extend | ⬜ pending |
| 99-10-T1 | 99-10 | 3 | CHG-01, CHG-02 (D-15, D-16) | T-99-34, T-99-35, T-99-36 | admin guard; operator id from session; audited Reviewed | route | `npx vitest run tests/admin-gnet-partner-review.test.ts` | ❌ W0 | ⬜ pending |
| 99-10-T2 | 99-10 | 3 | CHG-01, CHG-02 (D-05, D-07, D-09, D-13, D-17, D-18) | T-99-34 | fixed words and formatted figure only | component | `npx vitest run tests/gnet-partner-changes-block.test.tsx tests/admin-gnet-partner-review.test.ts` | ❌ W0 | ⬜ pending |
| 99-11-T1 | 99-11 | 4 | CHG-01..03 | T-99-39 | one-way door decision recorded | checkpoint | — (verified by 99-11-T3) | — | ⬜ pending |
| 99-11-T2 | 99-11 | 4 | CHG-01..03 | T-99-37, T-99-38 | live apply, grants, RLS, smokes 116/117/110 | checkpoint (orchestrator) | — (verified by 99-11-T3) | — | ⬜ pending |
| 99-11-T3 | 99-11 | 4 | CHG-01..03 | T-99-37 | evidence complete; files match the applied SQL | file check + migration text | `npx vitest run tests/migration-116.test.ts tests/migration-117.test.ts tests/migration-110.test.ts` | ✅ | ⬜ pending |
| 99-12-T1 | 99-12 | 5 | CHG-01..03 | T-99-40 | owner page without prices or secrets | file check | `grep -q 'support@grdd.net' .planning/phases/99-partner-updates-cancellations/99-OWNER-ACTIONS.md` | ❌ W0 | ⬜ pending |
| 99-12-T2 | 99-12 | 5 | CHG-01..03 | T-99-40 | support email sent or parked; reminder decision | checkpoint (owner) | — (verified by 99-12-T3) | — | ⬜ pending |
| 99-12-T3 | 99-12 | 5 | CHG-01..03 | T-99-41 | deferred checks recorded, none marked passed | file check | `grep -q 'Deferred to deploy day' .planning/phases/99-partner-updates-cancellations/99-OWNER-ACTIONS.md` | ❌ W0 | ⬜ pending |

Requirement → test map from research (see `99-RESEARCH.md` § Validation Architecture):

| Requirement | Behavior | Test Type | Automated Command | File Exists |
|-------------|----------|-----------|-------------------|-------------|
| CHG-02 | CANCEL answer comes only from the cancel RPC result: cancelled / replay / refused / finished / not found / 503 | unit (route, rpc mock) | `npx vitest run tests/gnet-farmin.test.ts` | ✅ rewrite, ❌ W0 new cases |
| CHG-02 | Threshold, status table, replay, exchange stamp, lock order, actor/source, grants | migration text contract | `npx vitest run tests/migration-116.test.ts` | ❌ W0 |
| CHG-01 | UPDATE answers: updated / unchanged / refused / closed / 503; no price job when price locked | unit (route) | `npx vitest run tests/gnet-farmin.test.ts` | ✅ extend |
| CHG-01 | Diff, history rows, event row, dry-run rollback, class release | migration text + rolled-back smoke | `npx vitest run tests/migration-116.test.ts` | ❌ W0 |
| CHG-01 | Driver-visible change allowlist; phone-only change triggers nothing | unit | `npx vitest run tests/gnet-partner-change.test.ts` | ❌ W0 |
| CHG-01, CHG-03 | Driver push + email on update / cancel / release | unit | `npx vitest run tests/gnet-partner-notify.test.ts` | ❌ W0 |
| CHG-01 | "Changed by partner" block and Seen action | component + route | `npx vitest run tests/driver-partner-change.test.tsx tests/driver-trip-progress.test.ts` | ✅ / ❌ W0 |
| CHG-01 | Office markers, Reviewed route, history author | component + route | `npx vitest run tests/admin-gnet-partner-review.test.ts tests/booking-change-history.test.tsx` | ❌ W0 |
| CHG-03 | Calendar follows through the existing triggers | migration text + smoke token | `npx vitest run tests/migration-116.test.ts` | ❌ W0 |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

Each "❌ W0" file is created by the first task that lists it (tests written first, red, then the code):

- [ ] `tests/migration-116.test.ts` (incl. class-rule parity with `lib/fleet.ts`) and smoke `99-01-smoke-116.sql` — 99-01
- [ ] `tests/migration-117.test.ts` (incl. CHANGE_FIELDS / DRIVER_VISIBLE_CHANGE_FIELDS parity) and smoke `99-04-smoke-117.sql` — 99-04 (applied after 116)
- [ ] `tests/gnet-partner-change.test.ts` — 99-02 (reasons, parsers, driver-visible allowlist, labels, markers)
- [ ] `tests/gnet-partner-notify.test.ts` — 99-05-T1 (cancel notices), extended by 99-09 (change notices, office mails, release)
- [ ] `tests/gnet-partner-marker.test.tsx` — 99-06-T1; `tests/gnet-partner-changes-block.test.tsx` — 99-10-T2; `tests/admin-gnet-partner-review.test.ts` — 99-10-T1
- [ ] `tests/driver-partner-change.test.tsx` — 99-08-T1
- [ ] `99-11-LIVE-APPLY.md` evidence (orchestrator applies 116 then 117; executors have no Supabase MCP) — 99-11
- [ ] Rewrite of the 97-05 stamp tests and the direct-update cancel tests in `tests/gnet-farmin.test.ts` — 99-05-T1; update cases adapted to the v2 answer — 99-09-T1

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| GNet robot cases `Cancel after confirm` and `Pickup update after confirm` turn FI-19/20/22/23 to Pass | CHG-01, CHG-02, CHG-03 | The robot runs on GNet's side and the owner confirms each status by hand | Owner runs the robot after deploy and reads the certification page |
| Ops calendar event removed after an accepted partner cancel | CHG-03 | Needs the live Google Calendar | After a robot cancel, check the ops calendar for the booking reference |
| Driver receives the push and the email | CHG-01, CHG-03 | Needs a real device and mailbox | Assign a test driver, send a partner UPDATE and a CANCEL, check both channels |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 90s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
