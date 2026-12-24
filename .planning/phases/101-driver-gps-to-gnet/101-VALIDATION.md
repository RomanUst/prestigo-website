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

Filled by the planner on 2026-12-23 with the real task ids (`<plan>-T<n>`), and revised the same day after the plan check: fourteen plans (101-13 was split from 101-03, 101-14 from 101-05). Every implementation task has an automated command; checkpoint tasks are verified by the evidence-file check of the task that follows them. The smoke of migration 123 is the file `101-02-smoke-123.sql` (thirty-six step tokens, listed in plan 101-02).

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 101-01-T1 | 101-01 | 1 | STAT-08 | T-101-01, T-101-02, T-101-03, T-101-05, T-101-06 | The delivery facts live in nine plain columns of the assignment that cannot hold a coordinate; the gate is callable by the service role only, passes only the booking's current driver (unknown token and wrong driver answer alike) and at most once per 10 seconds, without a lock on bookings. | migration text | `npx vitest run tests/migration-123.test.ts` | ❌ W0 | ⬜ pending |
| 101-01-T2 | 101-01 | 1 | STAT-08 | T-101-04, T-101-07 | A position passes only for a GNet trip with exactly one open GNet record, in status en_route or on_location, after EN_ROUTE reached GNet and before any later code was ever planned; the window closes for good; no table, foreign key or re-created function. | migration text | `npx vitest run tests/migration-123.test.ts tests/migration-122.test.ts tests/migration-redefinition-guard.test.ts tests/migration-121.test.ts tests/migration-115.test.ts` | ❌ W0 / ✅ | ⬜ pending |
| 101-02-T1 | 101-02 | 2 | STAT-08 | T-101-08, T-101-09, T-101-10, T-101-11 | The outcome of each send is recorded as a code and times, never a text or a coordinate; the first delivery and the first refusal are told apart under the row lock; a recorded 401 pauses token renewal for 15 minutes and no other failure code erases that pause. | migration text | `npx vitest run tests/migration-123.test.ts tests/migration-122.test.ts tests/migration-redefinition-guard.test.ts` | ❌ W0 / ✅ | ⬜ pending |
| 101-02-T2 | 101-02 | 2 | STAT-08 | T-101-12 | The live apply can prove every refusal of the gate on throwaway rows, with nothing left behind; the nullability the step relies on is read from the catalogue. | file check (smoke steps) | the token loop of plan 101-02 Task 2 over `101-02-smoke-123.sql` | ❌ W0 | ⬜ pending |
| 101-02-T3 | 101-02 | 2 | STAT-08 | T-101-09, T-101-12 | The live apply can prove the accepted path, the 10-second floor without waiting, the window closed for good, the outcome flags, the renewal pause surviving other failure codes, a test trip (own test partner) behaving like a real one, the trigger check without internal triggers, and the grants. | file check (smoke steps) + migration text | the token loop of plan 101-02 Task 3 over `101-02-smoke-123.sql`; `npx vitest run tests/migration-123.test.ts` | ❌ W0 | ⬜ pending |
| 101-03-T1 | 101-03 | 1 | STAT-08 | T-101-15, T-101-16, T-101-18, T-101-19 | The feature is on only for the exact value `on`; the body is strict; the call to GNet carries the transaction id, two numbers and our UTC time and nothing else, to an https host, with the token in a header only; the token is read from the cache only, through one additive export of the token module. | unit (one fetch double, real token module) | `npx vitest run tests/gnet-position.test.ts tests/gnet-token.test.ts` | ❌ W0 / ✅ extend | ⬜ pending |
| 101-03-T2 | 101-03 | 1 | STAT-08 | T-101-13, T-101-17, T-101-74 | A missing token causes at most one GNet sign-in per 15 minutes for the whole account and none when the guard cannot be read; the guard is taken before the sign-in and never released; the send ends within 8 seconds; a failed sign-in leaves the shared token as it was. | unit (fake timers, twenty-calls case) | `npx vitest run tests/gnet-position.test.ts tests/gnet-token.test.ts` and the grep for the guard key | ❌ W0 / ✅ extend | ⬜ pending |
| 101-03-T3 | 101-03 | 1 | STAT-08 | T-101-13, T-101-14, T-101-74 | A refused token renews nothing without the assignment's and the account's permission; the cache is read again first; a renewal that returns the refused token is not followed by a repeat; the token module changed by additions only. | unit (twenty-calls case) + git check | the six-file command of plan 101-03 Task 3 (every test file that mentions the token module) | ❌ W0 / ✅ | ⬜ pending |
| 101-04-T1 | 101-04 | 1 | STAT-08 | T-101-20, T-101-24 | A log row of a position is built without a coordinate argument: latitude and longitude read `[redacted]`; the log table is named in the writer only. | unit | `npx vitest run tests/gnet-exchange-log.test.ts tests/gnet-exchange-writer.test.ts` | ✅ extend | ⬜ pending |
| 101-04-T2 | 101-04 | 1 | STAT-08 | T-101-21, T-101-22, T-101-23 | GNet's answer is cut to a keep-list (a status word, a short error text with decimal numbers masked); the write is bounded and never rejects; nothing else in the log moved. | unit + static scan | the ten-file command of plan 101-04 Task 2 (`tests/gnet-exchange-log.test.ts` … `tests/gnet-push-engine.test.ts`) | ✅ extend | ⬜ pending |
| 101-13-T1 | 101-13 | 2 | STAT-08 | T-101-69 | One call per second for the whole account; a taken slot drops the position; a slot that cannot be read sends nothing to GNet (fail closed), with the token not read. | unit | `npx vitest run tests/gnet-position.test.ts tests/gnet-token.test.ts tests/rate-limit.test.ts` | ✅ extend | ⬜ pending |
| 101-13-T2 | 101-13 | 2 | STAT-08 | T-101-70, T-101-71 | Every answer of GNet ends after one request; a position that waited more than 4 seconds is not sent; never throws; the token and coordinates are in no result and no log line. | unit (fake timers) | `npx vitest run tests/gnet-position.test.ts tests/gnet-token.test.ts tests/gnet-client.test.ts` | ✅ extend | ⬜ pending |
| 101-14-T1 | 101-14 | 3 | STAT-08 | T-101-32 | The relay sends, records the outcome and writes a masked log row only for the first delivery; the writer never gets a coordinate. | unit | `npx vitest run tests/gnet-position.test.ts tests/gnet-exchange-writer.test.ts` | ✅ extend | ⬜ pending |
| 101-14-T2 | 101-14 | 3 | STAT-08 | T-101-33, T-101-72, T-101-73 | A failing relay costs one position and one code-only log line; at most one log row per relay; no queue, no ledger row; a lost outcome write causes no sign-in. | unit + source check | `npx vitest run tests/gnet-position.test.ts tests/gnet-exchange-writer.test.ts tests/gnet-token.test.ts tests/driver-trip-test-mark.test.tsx tests/driver-trip-progress.test.ts` | ✅ extend / ✅ | ⬜ pending |
| 101-05-T1 | 101-05 | 4 | STAT-08 | T-101-25, T-101-30 | The phone is answered before GNet is called; only an accepted position is relayed; the static scan of the driver closure is rewritten in the same task as the route. | route unit + static scan | `npx vitest run tests/driver-trip-position.test.ts tests/driver-trip-test-mark.test.tsx tests/gnet-position.test.ts tests/driver-trip-progress.test.ts` | ❌ W0 / ✅ | ⬜ pending |
| 101-05-T2 | 101-05 | 4 | STAT-08 | T-101-26, T-101-27, T-101-28, T-101-29, T-101-30, T-101-31, T-101-34 | Switch off costs nothing and answers unavailable; a bad body, an unknown token and a wrong driver are refused alike; answers are one word and never a coordinate or an id; the limiter and the database can never hold a request (fail open towards the driver); the step route imports no position module. | route unit + source gates | `npx vitest run tests/driver-trip-position.test.ts tests/driver-trip-progress.test.ts tests/driver-stop-marks.test.ts tests/driver-trip-test-mark.test.tsx tests/rate-limit.test.ts tests/next-config-headers.test.ts tests/gnet-position.test.ts` and every test file that mentions the limiter | ❌ W0 / ✅ | ⬜ pending |
| 101-06-T1 | 101-06 | 5 | STAT-08 | T-101-35, T-101-36 | The phone reads its position only when enabled and inside the two statuses; the first fix is sent at once; after a stop nothing is kept. | hook unit (mocked geolocation) | `npx vitest run tests/use-driver-position.test.tsx` | ❌ W0 | ⬜ pending |
| 101-06-T2 | 101-06 | 5 | STAT-08 | T-101-39 | One position per 30 seconds with a fresh fix when the last is older than 20 seconds; nothing while hidden; the wake lock is asked for, re-asked and released, and its absence changes nothing. | hook unit (fake timers) | `npx vitest run tests/use-driver-position.test.tsx` | ❌ W0 | ⬜ pending |
| 101-06-T3 | 101-06 | 5 | STAT-08 | T-101-37, T-101-38, T-101-40 | A refused permission, a missing fix and a failed send end in a named state and one report without coordinates; the answer to a report never turns the line to "sharing"; the hook never touches a step; it imports no server module. | hook unit + source check | `npx vitest run tests/use-driver-position.test.tsx tests/gnet-position.test.ts tests/stop-marks-ui.test.tsx tests/admin-no-hardcoded-colors.test.ts tests/driver-trip-test-mark.test.tsx` | ❌ W0 / ✅ | ⬜ pending |
| 101-07-T1 | 101-07 | 6 | STAT-08 | T-101-41, T-101-45 | Only a partner trip with the switch on gets the prop; a site or manual trip, and every trip with the switch off, never asks; the trip select is unchanged. | component | `npx vitest run tests/driver-position-line.test.tsx tests/driver-trip-test-mark.test.tsx` | ❌ W0 / ✅ | ⬜ pending |
| 101-07-T2 | 101-07 | 6 | STAT-08 | T-101-44 | The driver reads one sentence per state, with the way to allow Location; no coordinate is shown; tokens only. | component | `npx vitest run tests/driver-position-line.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ❌ W0 / ✅ | ⬜ pending |
| 101-07-T3 | 101-07 | 6 | STAT-08 | T-101-42, T-101-43 | The driver is told in the "On my way" dialog; a pending or failing position request never blocks a step; no file of the screen imports the server relay. | component + source check | the eleven-file command of plan 101-07 Task 3 (`tests/driver-position-line.test.tsx`, `tests/driver-trip-screen.test.tsx` …) and its import grep | ❌ W0 / ✅ | ⬜ pending |
| 101-08-T1 | 101-08 | 3 | STAT-08 | T-101-50 | With the switch off no read is made and no field is added; with it on, one read for the rows inside the window. | unit | `npx vitest run tests/gnet-position-info.test.ts tests/gnet-booking-info.test.ts` | ❌ W0 / ✅ | ⬜ pending |
| 101-08-T2 | 101-08 | 3 | STAT-08 | T-101-48 | Each state is computed at read time with the server clock, by the database gate's own window rule (parity with migration 123). | unit | `npx vitest run tests/gnet-position-info.test.ts tests/migration-123.test.ts` | ❌ W0 | ⬜ pending |
| 101-08-T3 | 101-08 | 3 | STAT-08 | T-101-46, T-101-47, T-101-49 | Before migration 123 the list stays whole and the state reads unknown, never "no position"; no new column rides in an existing select; code-only logs. | unit + source scan | the ten-file command of plan 101-08 Task 3 (`tests/gnet-position-info.test.ts` … `tests/gnet-booking-vehicle-line.test.tsx`) | ❌ W0 / ✅ | ⬜ pending |
| 101-09-T1 | 101-09 | 4 | STAT-08 | T-101-53 | The booking view shows one line when the field is there and nothing when it is not. | component | `npx vitest run tests/gnet-position-line.test.tsx tests/gnet-push-status-block.test.tsx` | ❌ W0 / ✅ | ⬜ pending |
| 101-09-T2 | 101-09 | 4 | STAT-08 | T-101-51 | Fixed sentences over states, times, counts and our own codes; no coordinate and no map. | component | `npx vitest run tests/gnet-position-line.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ❌ W0 / ✅ | ⬜ pending |
| 101-09-T3 | 101-09 | 4 | STAT-08 | T-101-52 | The board flags two minutes of silence and a refused permission only; a failed read raises no chip. | component | the nine-file command of plan 101-09 Task 3 (`tests/gnet-position-line.test.tsx`, `tests/dispatch-board.test.tsx` …) | ❌ W0 / ✅ | ⬜ pending |
| 101-10-T1 | 101-10 | 2 | STAT-08 | T-101-55 | The owner's check asks for the typed word test, signs in once, sends one fixed public point to two fixed hosts and reads it back; no test runs it against a host. | script (fake curl) | `npx vitest run tests/gnet-position-check-script.test.ts` | ❌ W0 | ⬜ pending |
| 101-10-T2 | 101-10 | 2 | STAT-08 | T-101-55, T-101-56 | Every answer of GNet ends in a named verdict; never a second sign-in; a refused confirmation sends nothing and costs no sign-in; `--read-only` sends nothing. | script (fake curl) | `npx vitest run tests/gnet-position-check-script.test.ts` and `bash -n scripts/gnet-position-check.sh` | ❌ W0 | ⬜ pending |
| 101-10-T3 | 101-10 | 2 | STAT-08 | T-101-54, T-101-57, T-101-58, T-101-59 | The login and the token are in no argument, environment or output; the read-back never prints a position or a chauffeur; the application never reads a position back. | script (fake curl) + repo scan | `npx vitest run tests/gnet-position-check-script.test.ts tests/gnet-farmin-latency-script.test.ts tests/gnet-test-purge-script.test.ts` | ❌ W0 / ✅ | ⬜ pending |
| 101-11-T1 | 101-11 | 7 | STAT-08 | T-101-63 | The owner or the orchestrator chose when 123 goes live; the choice and the deploy order are on file. On hold the plan stays open and no summary is written. | checkpoint (decision) | — (verified by the evidence-file check of 101-11-T3 once applied) | — | ⬜ pending |
| 101-11-T2 | 101-11 | 7 | STAT-08 | T-101-60, T-101-61, T-101-62, T-101-64 | Production has 123 after 116, 117, 121 and 122, applied under a lock timeout, locked down and smoke-proven, with nothing left behind. | checkpoint (human-action) | — (verified by the evidence-file check of 101-11-T3) | — | ⬜ pending |
| 101-11-T3 | 101-11 | 7 | STAT-08 | T-101-60, T-101-61 | The live schema is recorded and matches the committed migration. | file check (evidence) | token loop over `101-11-LIVE-APPLY.md` (`SMOKE_OK_123`, `SMOKE_OK_122`, `apply_lock_timeout=5s`, `schema_reload=sent`, `columns_present=9`, `booking_id_nullable=`, the grants) and the migration text tests | ❌ W0 | ⬜ pending |
| 101-12-T1 | 101-12 | 7 | STAT-08 | T-101-65, T-101-66 | The owner has one page with every choice made for him (A-15 included), every sentence, his position check, the questions for GNet, the phone checks and the switch; no credential, price or coordinate on it. Written without waiting for 101-11. | file check (evidence) | token loops of plan 101-12 Task 1 over `101-OWNER-ACTIONS.md` (`owner_choices=`, `position_check=`, `gnet_questions=`, …) | ❌ W0 | ⬜ pending |
| 101-12-T2 | 101-12 | 7 | STAT-08 | T-101-68 | The choices, the copy and the legal check are the owner's, or are explicitly still provisional. | checkpoint (human-action) | — (verified by the evidence-file check of 101-12-T3) | — | ⬜ pending |
| 101-12-T3 | 101-12 | 7 | STAT-08 | T-101-67 | Verification sees which human checks are still open; nothing is ticked that was not run. | file check (evidence) | token loops of plan 101-12 Task 3 over `101-OWNER-ACTIONS.md` (`Deferred to deploy day`, the plan references, no ticked item) | ❌ W0 | ⬜ pending |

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

- [ ] `tests/migration-123.test.ts` (pattern: `tests/migration-121.test.ts`, plans 101-01 and 101-02) and the rolled-back smoke `101-02-smoke-123.sql` (plan 101-02, thirty-six step tokens: `columns_present`, `bad_kind`, `unknown_token`, `declined_refused`, `released_refused`, `replaced_driver_refused`, `no_booking_refused`, `not_gnet_closed`, `no_gnet_row_closed`, `two_gnet_rows_closed`, `exchange_closed`, `before_en_route_closed`, `en_route_pending_wait`, `phone_state_noted_while_pending`, `accepted_first`, `paced_second`, `paced_inside_floor`, `accepted_after_backdate`, `on_location_accepted`, `phone_state_noted`, `result_delivered_first`, `result_delivered_counts`, `result_refused_first`, `result_refused_once`, `slot_busy_not_refused`, `bad_error_code`, `renew_cooldown`, `renew_after_pause`, `result_delivered_with_401`, `result_unknown_assignment`, `test_trip_accepted`, `later_planned_closed`, `status_moved_back_still_closed`, `superseded_later_still_closed`, `no_trigger_on_gps`, `grants`). The smoke's main driver and booking are both not test, or the assignment trigger of migration 121 refuses the assignment; the D-32 step uses a second pair that is both test
- [ ] `tests/gnet-position.test.ts` (plans 101-03, 101-13, 101-14: the switch helper, the body schema, the wire body, the account-wide sign-in guard and the 401 rules, the slot that fails closed, the relay; token never in a result or a log line). It does NOT mock the token module: one `fetch` double plays Upstash, the two GNet login addresses and the location service, so the number of sign-ins a position causes is visible (two "twenty calls, at most one sign-in" cases)
- [ ] Cases added at the end of `tests/gnet-token.test.ts` (plan 101-03): the cache-only read never signs in and never writes; a failed forced sign-in leaves the shared token as it was. Its existing cases are not edited
- [ ] `tests/driver-trip-position.test.ts` (the route; `next/server` mocked so that the `after()` callback is kept and run)
- [ ] `tests/use-driver-position.test.tsx`, `tests/driver-position-line.test.tsx`
- [ ] `tests/gnet-position-info.test.ts`, `tests/gnet-position-line.test.tsx`
- [ ] `tests/gnet-position-check-script.test.ts` (pattern: `tests/gnet-farmin-latency-script.test.ts`; a fake `curl` on the path as in `tests/gnet-test-purge-script.test.ts`)
- [ ] Changes to existing tests: `tests/gnet-exchange-log.test.ts:84` and `:96` (the kind `position_push` and its label) and additions to `tests/gnet-exchange-writer.test.ts` (plan 101-04); the case "the exchange writer is reached through the push engine" of `tests/driver-trip-test-mark.test.tsx`, rewritten for two write-only importers in Task 1 of plan 101-05, the task that creates the second importer. `tests/dispatch-board.test.tsx` and `tests/driver-trip-screen.test.tsx` are NOT edited: the board and screen cases of this phase live in the new test files
- [ ] A source check that no existing select names a `gps_` column (`GNET_INFO_SELECT`, `ASSIGNMENT_SELECT`, `TRIP_SELECT`) and that the position path never reads `is_test`
- [ ] Evidence file of the live apply (the orchestrator applies 123 after 116, 117, 121 and 122; executors have no Supabase MCP) - plan 101-11; the owner page `101-OWNER-ACTIONS.md` - plan 101-12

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
