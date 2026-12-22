---
phase: "101"
slug: "driver-gps-to-gnet"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-22"
---

# Phase 101 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (jsdom default, `// @vitest-environment node` per file where needed) |
| **Config file** | `vitest.config.ts` (alias `@`, setup `tests/setup.ts`) |
| **Quick run command** | `npx vitest run tests/migration-123.test.ts tests/gnet-position.test.ts tests/driver-trip-position.test.ts tests/use-driver-position.test.tsx tests/gnet-position-info.test.ts` |
| **Full suite command** | `npx vitest run` |
| **Estimated runtime** | ~90 seconds (full suite); type check `npx tsc --noEmit` ~7 seconds (baseline 25 errors, all in `tests/`) |

There is no local database and no SQL parser. SQL is proven by text tests of the migration file (`tests/helpers/latest-migration.ts`) and by a rolled-back smoke file that only the live apply runs. A smoke is ONE transaction: `now()` is constant in it. The 10-second floor is therefore proven by a second call in the same transaction (always "paced"), and its release by setting `gps_last_received_at = now() - interval '11 seconds'` by hand before the next call. No smoke assertion may rely on a time difference or on ordering by a time.

There is no browser and no phone. The client hook is proven with a mocked `navigator.geolocation`, a mocked `navigator.wakeLock`, a controlled `document.visibilityState` and fake timers (pattern: `tests/stop-marks-ui.test.tsx:38-69`). What a real phone does is a deploy-day check (see "Manual-Only Verifications").

No test and no executor calls GNet. The GNet call is proven against a `fetch` double. The first real call is the owner's script on deploy day.

---

## Sampling Rate

- **After every task commit:** Run the single test file of the task plus `npx tsc --noEmit`
- **After every plan wave:** Run the quick run command plus `npx vitest run tests/driver-*.test.* tests/gnet-*.test.* tests/migration-1*.test.ts`
- **Before `/gsd-verify-work`:** Full suite must be green (compare failures to the base worktree's known failures); then, once the owner lifts the hold on the migrations, the live apply of 123 after 116, 117, 121 and 122 with its rolled-back smoke, Check A of the owner script (one position on a test reservation, read back), and the phone checks
- **Max feedback latency:** 90 seconds

---

## Per-Task Verification Map

Seeded by research on 2026-12-22 with one row per planned slot of `101-RESEARCH.md` § "Sequencing advice for the planner". **The planner replaces the slot ids (`S01` …) with the real task ids (`<plan>-T<n>`), splits a row per task and fills the threat references of each plan.** Every implementation task must have an automated command; checkpoint tasks are verified by the evidence-file check of the task that follows them.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| S01 | 101-01 | 1 | STAT-08 | planner | The delivery facts live in nine plain columns of the assignment; no coordinate column, no new table, no booking reference; a position is accepted only for the trip's own driver, a GNet trip, an open exchange, the EN_ROUTE-to-on-board window and at most once per 10 seconds, all in one function callable by the service role only. | migration text | `npx vitest run tests/migration-123.test.ts tests/migration-122.test.ts tests/migration-redefinition-guard.test.ts` | ❌ W0 | ⬜ pending |
| S02 | 101-02 | 2 | STAT-08 | planner | The outcome of each send is recorded without a coordinate; the first accepted and the first refused are told apart in SQL; the live apply has a smoke for every refusal reason, the floor and the closed window after a status moved back. | migration text + file check (smoke steps) | `npx vitest run tests/migration-123.test.ts` and the token loop over `101-02-smoke-123.sql` | ❌ W0 | ⬜ pending |
| S03 | 101-03 | 1 | STAT-08 | planner | The call to GNet carries the transaction id, two numbers and a UTC time and nothing else; the token travels in a header only and reaches no result, log line or stored text; a 401 renews the token once and only when no recent 401 is on record; nothing is retried later; one call per second for the account. | unit (fetch double) | `npx vitest run tests/gnet-position.test.ts tests/gnet-token.test.ts` | ❌ W0 | ⬜ pending |
| S04 | 101-04 | 2 | STAT-08 | planner | At most two log rows per assignment, with latitude and longitude replaced by the fixed marker and GNet's answer cut to a keep-list; the log table is named only in the writer. | unit + static scan | `npx vitest run tests/gnet-exchange-log.test.ts tests/gnet-exchange-writer.test.ts tests/driver-trip-test-mark.test.tsx` | ✅ extend | ⬜ pending |
| S05 | 101-05 | 3 | STAT-08 | planner | The route refuses a bad body, an unknown token and a wrong driver alike, answers with codes only and never with a coordinate or an id, costs nothing while the switch is off, relays only an accepted position and never delays the answer; the step route is unchanged. | route unit | `npx vitest run tests/driver-trip-position.test.ts tests/driver-trip-progress.test.ts tests/rate-limit.test.ts` | ❌ W0 / ✅ / ✅ | ⬜ pending |
| S06 | 101-06 | 4 | STAT-08 | planner | The phone reads its position only on a GNet trip inside the window, sends only the newest fix, sends nothing while hidden, keeps nothing after the stop, and a refused permission or a failed send changes nothing else on the screen. | hook unit (mocked geolocation, timers) | `npx vitest run tests/use-driver-position.test.tsx` | ❌ W0 | ⬜ pending |
| S07 | 101-07 | 5 | STAT-08 | planner | The driver is told before "On my way" and sees why sharing is off; no coordinate is shown; a site or manual trip never asks. | component | `npx vitest run tests/driver-position-line.test.tsx tests/driver-trip-screen.test.tsx tests/stop-marks-ui.test.tsx` | ❌ W0 / ✅ / ✅ | ⬜ pending |
| S08 | 101-08 | 3 | STAT-08 | planner | Dispatch state is computed at read time from facts, with the server clock; a failed or not-yet-live read leaves the list intact and is never shown as "no position"; no new column rides in an existing select. | unit | `npx vitest run tests/gnet-position-info.test.ts tests/gnet-booking-info.test.ts tests/admin-bookings.test.ts tests/admin-bookings-dispatch.test.ts` | ❌ W0 / ✅ / ✅ / ✅ | ⬜ pending |
| S09 | 101-09 | 4 | STAT-08 | planner | The booking view and the board say whether positions arrive, with no coordinate and no map. | component | `npx vitest run tests/gnet-position-line.test.tsx tests/dispatch-board.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ❌ W0 / ✅ / ✅ | ⬜ pending |
| S10 | 101-10 | 2 | STAT-08 | planner | The owner's check asks for the login hidden, hands it to curl on standard input, signs in once, sends one fixed public point and reads it back; no test runs it against a host. | script text (fake curl) | `npx vitest run tests/gnet-position-check-script.test.ts tests/gnet-farmin-latency-script.test.ts` | ❌ W0 / ✅ | ⬜ pending |
| S11-T1 | 101-11 | last-1 | STAT-08 | planner | The owner or the orchestrator chose when 123 goes live; the choice and the deploy order are on file. | checkpoint (decision) | — (verified by the evidence-file check of the task that follows) | — | ⬜ pending |
| S11-T2 | 101-11 | last-1 | STAT-08 | planner | Production has 123 after 116, 117, 121 and 122, locked down and smoke-proven, with nothing left behind. | checkpoint (human-action) | — (verified by the evidence-file check of the task that follows) | — | ⬜ pending |
| S11-T3 | 101-11 | last-1 | STAT-08 | planner | The live schema is recorded and matches the committed migration. | file check (evidence) | token loop over `101-11-LIVE-APPLY.md` (`decision=`, `SMOKE_OK_123`, the grants, the numbering check) | ❌ W0 | ⬜ pending |
| S12 | 101-12 | last | STAT-08 | planner | The owner has one page with every choice made for him, the position check, the questions for GNet, the phone checks and the switch; verification sees which human checks are still open. | file check (evidence) + checkpoint (human-action) | token loop over `101-OWNER-ACTIONS.md` (`owner_choices=`, `position_check=`, `gnet_questions=`, `Deferred to deploy day`) | ❌ W0 | ⬜ pending |

Requirement → test map from research (see `101-RESEARCH.md` § Validation Architecture):

| Requirement | Behavior | Test Type | Automated Command | File Exists |
|-------------|----------|-----------|-------------------|-------------|
| STAT-08 | Nothing is sent before EN_ROUTE reached GNet, after PASSENGER_ON_BOARD was planned, or after cancel, reject, no-show or close; the window stays closed when a status is moved back | migration text + smoke | `npx vitest run tests/migration-123.test.ts` | ❌ W0 |
| STAT-08 | Only the trip's current driver, never a declined, released or replaced one | migration text + smoke + route unit | `npx vitest run tests/migration-123.test.ts tests/driver-trip-position.test.ts` | ❌ W0 |
| STAT-08 | At most one accepted position per 10 seconds per assignment and one call per second for the account | migration text + smoke + unit | `npx vitest run tests/migration-123.test.ts tests/gnet-position.test.ts` | ❌ W0 |
| STAT-08 | The wire body and the error handling of the GNet call | unit (fetch double) | `npx vitest run tests/gnet-position.test.ts` | ❌ W0 |
| STAT-08 | The route: auth, strict body, limits, answer codes, no coordinate in answers or logs | route unit | `npx vitest run tests/driver-trip-position.test.ts` | ❌ W0 |
| STAT-08 | No coordinate stored; two masked log rows at most | migration text + unit | `npx vitest run tests/migration-123.test.ts tests/gnet-exchange-log.test.ts tests/gnet-exchange-writer.test.ts` | ❌ W0 / ✅ extend |
| STAT-08 | The phone: start, pace, fresh fix, hidden, wake lock, error states, stop | hook unit | `npx vitest run tests/use-driver-position.test.tsx` | ❌ W0 |
| STAT-08 | A clear prompt for the driver; the steps keep working | component | `npx vitest run tests/driver-position-line.test.tsx tests/driver-trip-screen.test.tsx` | ❌ W0 / ✅ |
| STAT-08 | Dispatch sees whether positions arrive, "none for N minutes" above two minutes | unit + component | `npx vitest run tests/gnet-position-info.test.ts tests/gnet-position-line.test.tsx tests/dispatch-board.test.tsx` | ❌ W0 / ❌ W0 / ✅ |
| STAT-08 | Off by default; before the apply nothing breaks | route unit + unit | `npx vitest run tests/driver-trip-position.test.ts tests/gnet-position-info.test.ts` | ❌ W0 |
| STAT-08 | Existing behaviour untouched: the step route, the driver header, the purge guard, the re-definition guard, stop marks | existing tests | `npx vitest run tests/driver-trip-progress.test.ts tests/next-config-headers.test.ts tests/migration-122.test.ts tests/migration-redefinition-guard.test.ts tests/driver-stop-marks.test.ts tests/migration-115.test.ts` | ✅ |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

Each "❌ W0" file is created by the first task that lists it (tests written first, red, then the code):

- [ ] `tests/migration-123.test.ts` (pattern: `tests/migration-121.test.ts`) and the rolled-back smoke `101-02-smoke-123.sql`. Suggested smoke tokens: `columns_present`, `unknown_token`, `declined_refused`, `released_refused`, `replaced_driver_refused`, `not_gnet_closed`, `two_gnet_rows_closed`, `exchange_closed`, `before_en_route_closed`, `en_route_pending_wait`, `accepted_first`, `paced_second`, `accepted_after_backdate`, `on_location_accepted`, `later_planned_closed`, `status_moved_back_still_closed`, `phone_state_noted`, `result_delivered_first`, `result_delivered_counts`, `result_refused_first`, `renew_cooldown`, `bad_error_code`, `no_trigger_fired`, `grants`. The smoke's driver and booking are both not test, or the assignment trigger of migration 121 refuses the assignment
- [ ] `tests/gnet-position.test.ts` (the switch helper, the body schema, the wire body, the relay, the slot; token never in a result or a log line)
- [ ] `tests/driver-trip-position.test.ts` (the route; `next/server` mocked so that the `after()` callback is kept and run)
- [ ] `tests/use-driver-position.test.tsx`, `tests/driver-position-line.test.tsx`
- [ ] `tests/gnet-position-info.test.ts`, `tests/gnet-position-line.test.tsx`
- [ ] `tests/gnet-position-check-script.test.ts` (pattern: `tests/gnet-farmin-latency-script.test.ts`; a fake `curl` on the path as in `tests/gnet-test-purge-script.test.ts`)
- [ ] Changes to existing tests: `tests/gnet-exchange-log.test.ts:84` and `:96` (the kind `position_push` and its label); additions to `tests/gnet-exchange-writer.test.ts`; `tests/dispatch-board.test.tsx` (the marker)
- [ ] A source check that no existing select names a `gps_` column (`GNET_INFO_SELECT`, `ASSIGNMENT_SELECT`, `TRIP_SELECT`) and that the position path never reads `is_test`
- [ ] Evidence file of the live apply (the orchestrator applies 123 after 116, 117, 121 and 122; executors have no Supabase MCP)

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| The migration parses and behaves on a real database | STAT-08 | No local Postgres; executors cannot run SQL | The orchestrator applies 123 after 116, 117, 121 and 122 and runs the rolled-back smoke; `SMOKE_OK_123` is pasted into the evidence file; grants are checked with `has_function_privilege` |
| GNet accepts one position from our login and gives it back | STAT-08 | A live call to GNet is the owner's; nobody else may make it | With the switch off, bring a `gnettest` reservation to EN_ROUTE, run `bash scripts/gnet-position-check.sh <transactionId>`; expect `SAVE_OK` and `READBACK_OK`. A 401 or 403 is a question for GNet; the switch then stays off |
| The switch is turned on | STAT-08 | A Vercel setting needs the owner | Only after the check above: set the setting to `on` in Vercel Production and redeploy |
| The permission prompt appears and the status line follows it | STAT-08 | Needs a real phone | iOS Safari, the installed iOS app and Android Chrome: confirm "On my way" on a test partner trip and open a trip that is already EN_ROUTE; allow once, refuse once |
| The screen stays awake while sharing; sharing pauses with another app in front and resumes on return | STAT-08 | Needs a real phone | Leave the trip screen open for five minutes; open Waze for two minutes and return; the line shows the pause and clears with the next position |
| Positions reach GNet during a trip with gaps under two minutes | STAT-08 | Needs a phone, the live database and GNet | During the first robot run with the switch on: run the script with `--read-only` twice, a minute apart; the `timestamp` must move. The booking view shows "arriving" with a growing count |
| Nothing is sent after "Passenger on board" | STAT-08 | Needs the live chain | After the step, the count in the booking view stops and a `--read-only` run shows no newer `timestamp` (or `location-not-found` after two minutes) |
| The robot check FI-17 | STAT-08 | The robot runs on GNet's side | Phase 102 procedure; the test driver's phone stays open with Location allowed while the reservation is EN_ROUTE and ON_LOCATION |
| The driver's line, the booking view line and the board marker look right | STAT-08 | No browser for executors | Owner or orchestrator opens the trip screen, one GNet booking and the board after deploy |
| The Upstash plan and this month's usage leave room for about 840 commands per partner trip | STAT-08 | The dashboard is the owner's | Read the plan and the usage in the Upstash console before the switch goes on |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 90s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
