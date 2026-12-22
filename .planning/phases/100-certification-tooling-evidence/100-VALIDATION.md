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

Seeded by research (2026-12-22) from the plan slots of `100-RESEARCH.md` § "Sequencing advice for the planner". The planner replaces the slot numbers with the real task ids (`<plan>-T<n>`), keeps one automated command per implementation task and lets no three consecutive tasks go without one. Checkpoint tasks (live apply, owner actions) are verified by the evidence-file check of the task that follows them.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| slot 01 | 118 part 1 | 1 | CERT-01 (D-01..D-03, D-09, D-16) | purge at real bookings; flag used to hide a real booking | stamp in the intake transaction; switch locks the partner row, refuses the service record, never un-marks a booking; hold defaults on and is never released; assignment guard both ways; service-role only | migration text | `npx vitest run tests/migration-118.test.ts` | ❌ W0 | ⬜ pending |
| slot 02 | 118 part 2 | 1 | CERT-01 (D-06, D-13) | re-created function callable by anon | `stats_trips` = 084 body + one clause; `admin_search_bookings` = 089 body + `p_test`, old form dropped; REVOKE / GRANT restated | migration text | `npx vitest run tests/migration-118.test.ts tests/booking-status-migration.test.ts tests/booking-status-parity.test.ts` | ❌ W0 / ✅ | ⬜ pending |
| slot 02 | smoke 118 | 1 | CERT-01 | — | rolled-back smoke prepared | file check | `grep -q 'SMOKE_OK_118' .planning/phases/100-certification-tooling-evidence/*smoke-118.sql` | ❌ W0 | ⬜ pending |
| slot 03 | 119 part 1 | 1 | CERT-01 (D-14, D-16, D-17) | purge at real bookings; unknown dependent rows | five-part match; money trace stops the run; catalogue allow-list; log rows deleted first; count + fingerprint; run record without personal data; RLS on the new table | migration text | `npx vitest run tests/migration-119.test.ts` | ❌ W0 | ⬜ pending |
| slot 04 | 119 part 2 | 1 | CERT-02 (D-20, D-24) | personal data outliving its purpose; oversized bodies | body size CHECKs; erasure = 115 body + three insertions; new counter | migration text + unit | `npx vitest run tests/migration-119.test.ts tests/migration-115.test.ts tests/erasure.test.ts` | ❌ W0 / ✅ change | ⬜ pending |
| slot 04 | smoke 119 | 1 | CERT-01, CERT-02 | — | rolled-back smoke prepared | file check | `grep -q 'SMOKE_OK_119' .planning/phases/100-certification-tooling-evidence/*smoke-119.sql` | ❌ W0 | ⬜ pending |
| slot 05 | pure modules | 1 | CERT-01, CERT-02 (D-09, D-11, D-20) | credentials in the log | key-name redaction; serialised size cap; kinds fit the column pattern; send-time rule | unit | `npx vitest run tests/gnet-test-flag.test.ts tests/gnet-exchange-log.test.ts` | ❌ W0 | ⬜ pending |
| slot 06 | inbound capture | 2 | CERT-02 (D-19..D-22) | recording changes the partner-facing behaviour | 401 and 413 never recorded; answers identical with a failing writer; no log write on the answer path; codes only in logs | route unit | `npx vitest run tests/gnet-farmin.test.ts tests/gnet-exchange-log.test.ts` | ✅ extend | ⬜ pending |
| slot 07 | outbound capture | 2 | CERT-02 (D-19, D-21) | credentials in the log; recording fails a push | token never in an attempt; a throwing observer or a failed body read never fails a delivered push; write after the ledger record | unit | `npx vitest run tests/gnet-client.test.ts tests/gnet-push-engine.test.ts` | ✅ extend | ⬜ pending |
| slot 08 | stats route + calendar | 2 | CERT-01 (D-06, D-07) | — | eight queries filtered; test booking has no office event; test calendar only when configured | route unit + unit | `npx vitest run tests/admin-stats-main.test.ts tests/google-calendar-sync.test.ts` | ❌ W0 / ✅ extend | ⬜ pending |
| slot 09 | assignment rule, driver switch | 2 | CERT-01 (D-08, D-09) | real driver gets test traffic; real passenger gets the test driver | 422 before the insert, both directions; admin guard on the driver switch | route unit | `npx vitest run tests/admin-assign-gnet.test.ts tests/gnet-test-flag.test.ts` | ✅ extend | ⬜ pending |
| slot 10 | send-time guard, office subjects | 3 | CERT-01 (D-09, D-11) | real driver gets test traffic | every sender file calls the rule (static list); "[TEST]" only on a test booking | unit + source | `npx vitest run tests/gnet-test-flag.test.ts tests/gnet-partner-notify.test.ts tests/gnet-push-alert.test.ts` | ❌ W0 / ✅ extend | ⬜ pending |
| slot 11 | partner switch | 3 | CERT-01 (D-03) | flag used to hide a real booking | admin guard; preview names counts and references only; switch through the RPC, never the generic PATCH | route unit + component | `npx vitest run tests/admin-gnet-partner-test.test.ts tests/admin-gnet-partners-page.test.tsx` | ❌ W0 / ✅ extend | ⬜ pending |
| slot 12 | admin marks, list filter | 3 | CERT-01 (D-12, D-13) | partner text executed in the admin | fixed English labels; filter value allow-listed before it reaches the RPC | component + route unit | `npx vitest run tests/gnet-test-badge.test.tsx tests/admin-bookings.test.ts` | ❌ W0 / ✅ extend | ⬜ pending |
| slot 13 | driver screens | 3 | CERT-01 (D-10) | — | the mark only; phone timing and hidden notes untouched | component | `npx vitest run tests/driver-test-mark.test.tsx tests/driver-trip-screen.test.tsx` | ❌ W0 / ✅ | ⬜ pending |
| slot 14 | evidence endpoint + section | 4 | CERT-02 (D-25..D-29, D-31) | filter-expression injection; partner text executed in the admin | admin guard; `.eq()` only; bodies as React text; closed by default | route unit + component | `npx vitest run tests/admin-gnet-evidence.test.ts tests/gnet-evidence-section.test.tsx` | ❌ W0 | ⬜ pending |
| slot 15 | Exchange log tab | 4 | CERT-02 (D-30) | log flooding | admin guard; keyset paging; no bodies in the list; exact transaction match | route unit + component | `npx vitest run tests/admin-gnet-exchange-log.test.ts` | ❌ W0 | ⬜ pending |
| slot 16 | purge script | 4 | CERT-01 (D-15) | purge at real bookings; key leak | hidden prompt; key only on standard input; https only; lists by default; typed phrase with the count | script text | `npx vitest run tests/gnet-test-purge-script.test.ts` | ❌ W0 | ⬜ pending |
| slot 17 | live apply | 5 | CERT-01, CERT-02 | re-created function callable by anon | decision recorded; 118 then 119 after 116 / 117; grants, RLS, both smokes, production listing run | checkpoint (orchestrator) | — (verified by the evidence-file check that follows) | — | ⬜ pending |
| slot 18 | owner actions | 6 | CERT-01, CERT-02 | — | provisional choices listed; nothing marked passed that was not run | file check | `grep -q 'Deferred to deploy day' .planning/phases/100-certification-tooling-evidence/100-OWNER-ACTIONS.md` | ❌ W0 | ⬜ pending |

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
- [ ] `tests/gnet-exchange-log.test.ts` (redaction, cap, kinds, row builders, the two writers with a Supabase double)
- [ ] `tests/admin-stats-main.test.ts` (the main stats route has no test today)
- [ ] `tests/gnet-test-purge-script.test.ts` (pattern: `tests/gnet-farmin-latency-script.test.ts`)
- [ ] `tests/admin-gnet-partner-test.test.ts`, `tests/admin-gnet-evidence.test.ts`, `tests/admin-gnet-exchange-log.test.ts`
- [ ] `tests/gnet-test-badge.test.tsx`, `tests/gnet-evidence-section.test.tsx`, `tests/driver-test-mark.test.tsx`
- [ ] Changes to existing tests: `tests/migration-115.test.ts:244` (the live erasure definition is no longer the 115 one); a `vi.mock('@/lib/gnet-exchange-log', …)` in `tests/gnet-farmin.test.ts` so its 17 `after()` count assertions stay true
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

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 90s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
