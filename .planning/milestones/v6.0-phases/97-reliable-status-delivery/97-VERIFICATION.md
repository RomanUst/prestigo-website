---
phase: 97-reliable-status-delivery
verified: 2026-12-18T22:45:00Z
status: passed
score: 6/6 must-haves verified
covered_files:
  - ".planning/phases/97-reliable-status-delivery/97-01-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-01-SUMMARY.md"
  - ".planning/phases/97-reliable-status-delivery/97-02-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-02-SUMMARY.md"
  - ".planning/phases/97-reliable-status-delivery/97-03-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-03-SUMMARY.md"
  - ".planning/phases/97-reliable-status-delivery/97-04-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-04-SUMMARY.md"
  - ".planning/phases/97-reliable-status-delivery/97-05-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-05-SUMMARY.md"
  - ".planning/phases/97-reliable-status-delivery/97-06-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-06-SUMMARY.md"
  - ".planning/phases/97-reliable-status-delivery/97-07-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-07-SUMMARY.md"
  - ".planning/phases/97-reliable-status-delivery/97-08-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-08-SUMMARY.md"
  - ".planning/phases/97-reliable-status-delivery/97-09-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-09-SUMMARY.md"
  - ".planning/phases/97-reliable-status-delivery/97-10-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-10-SUMMARY.md"
  - ".planning/phases/97-reliable-status-delivery/97-11-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-11-SUMMARY.md"
  - ".planning/phases/97-reliable-status-delivery/97-12-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-12-SUMMARY.md"
  - ".planning/phases/97-reliable-status-delivery/97-13-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-13-SUMMARY.md"
  - ".planning/phases/97-reliable-status-delivery/97-14-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-14-SUMMARY.md"
  - ".planning/phases/97-reliable-status-delivery/97-15-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-15-SUMMARY.md"
  - ".planning/phases/97-reliable-status-delivery/97-16-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-16-SUMMARY.md"
  - ".planning/phases/97-reliable-status-delivery/97-17-PLAN.md"
  - ".planning/phases/97-reliable-status-delivery/97-17-SUMMARY.md"
  - "app/api/admin/bookings/[id]/assign/route.ts"
  - "app/api/admin/bookings/[id]/gnet-close/route.ts"
  - "app/api/admin/bookings/[id]/gnet-decline/route.ts"
  - "app/api/admin/bookings/[id]/gnet-resend/route.ts"
  - "app/api/admin/bookings/[id]/partner-price/route.ts"
  - "app/api/gnet/farmin/route.ts"
  - "components/admin/BookingDetailPanel.tsx"
  - "components/admin/BookingsTable.tsx"
  - "components/admin/CancelBookingDialog.tsx"
  - "components/admin/TripEditPanel.tsx"
  - "components/admin/dispatch/BoardCard.tsx"
  - "components/admin/gnet/GnetCloseTripDialog.tsx"
  - "components/admin/gnet/GnetDeclineDialog.tsx"
  - "components/admin/gnet/GnetPushBlock.tsx"
  - "components/admin/gnet/GnetPushMarker.tsx"
  - "lib/email.ts"
  - "lib/gnet-booking-info.ts"
  - "lib/gnet-client.ts"
  - "lib/gnet-push-deliver.ts"
  - "lib/gnet-push-state.ts"
  - "lib/gnet-push.ts"
  - "lib/gnet-token.ts"
  - "lib/lead-sync.ts"
  - "lib/outbox-labels.ts"
  - "lib/outbox.ts"
  - "lib/payments/cancel.ts"
  - "supabase/migrations/111_gnet_status_pushes.sql"
  - "supabase/migrations/112_gnet_push_review_fixes.sql"
covered_digest: "v2:sha256:40c626b26d5ebd77a1372200d03e075513df489410bd2eed8c1fe9184256fe03"
behavior_unverified: 0
overrides_applied: 1
overrides:
  - item: "Human verification items 1 to 5 (robot pass, CANCEL probe, browser check, post-deploy database steps with the first live push, sign-in alert)"
    decision: "Deferred to deploy day, phase closed"
    by: owner
    date: 2026-12-18
    reason: "None of the five can be run before the Phase 97 code is deployed (branch not pushed, no PR). Automated verification is 6/6, migrations 111 and 112 are live and smoke-proven. The items are carried in 97-UAT.md under Deferred with the order to run them in"
re_verification:
  previous_status: gaps_found
  previous_score: 4/6
  gaps_closed:
    - "SC1 (CR-01): an update planned while a later status row is being sent now repeats that in-flight code behind it, never an older delivered one (migration 112, gnet_push_plan step f counts state IN ('delivered','sending'))"
    - "SC2 (WR-01): a send that fails after CANCEL or REJECT was planned is superseded, never retried ahead of it (migration 112, gnet_push_record)"
    - "SC2 (WR-02, recommended): gnet_push_claim reads bookings.status and hands out only CANCEL or REJECT for a cancelled booking, so the ledger is safe without the best-effort partner-cancel stamp"
    - "Exactly once (WR-03, recommended): the record is fenced by the claim's lease_until; the lease is 150 s over a computed 102 s worst-case send; a NULL or non-positive lease is refused (IN-05)"
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Owner-run GNet Integration Robot pass after the production deploy: FI-9 (full lifecycle, press Close trip within the step window), FI-10, FI-11, FI-12, FI-18 (one step-skip scenario and one decline scenario), FI-24"
    expected: "All six checks Pass; back-filled codes in a burst (1 s apart) are accepted; CLOSE arrives only after Close trip; CONFIRMED carries totalAmount plus the EUR fee line; REJECT carries the decline phrase in providerNote"
    why_human: "The robot runs on GNet's side and nothing has been sent to the real GNet in this phase. The wire format, the REJECT-by-providerNote carrier, the repeated-code update for a driver or price change and GNet's acceptance of back-fill bursts are assumptions until the robot answers. The success criteria name these robot checks; they can only be graded after the deploy"
  - test: "Owner-run probe: cancel an assigned gnettest trip from the admin and record GNet's answer to CANCEL"
    expected: "Either GNet accepts it, or it refuses with a 4xx other than 401/408/429 and the booking shows the red 'GNet refused the cancel' line with no automatic retry"
    why_human: "The HTTP form of a refusal is an assumption (RESEARCH A6); classifyGnetPushError treats only a CANCEL answered 4xx (not 401/408/429) as refused"
  - test: "Browser check of the admin screens on the deployed build: booking view GNet exchange block (failure line, Next attempt, Send again), Decline reservation dialog on a pending partner booking, Close trip dialog on a completed one, red markers in the bookings list and on the dispatch board, partner-price save note"
    expected: "Each element appears under the conditions in 97-CONTEXT D-09/D-12/D-15/D-17"
    why_human: "Nothing was checked in a browser; the component tests run in jsdom with mocked fetch"
  - test: "Post-deploy (deploy only a commit that contains plan 97-14): run select public.gnet_push_backfill_legacy(); re-run the drift query (97-03-LIVE-APPLY.md checklist a, b). Then push one real status on a gnettest booking and check its ledger row; then force one failed push and watch the QStash watchdog"
    expected: "Drift query returns zero rows. The first real push ends in state 'delivered' within seconds, no row stays 'sending', and the function log has no '[gnet-push] stale record ignored' or 'claim without lease_until' line (this is the first end-to-end run of the lease token through supabase-js and PostgREST). The failed row shows 'Next attempt at', the retry fires about 60 s later, the sixth failure stops retries and sends the operator email once"
    why_human: "The engine has never run against the live database: the lease fence is proven in SQL (smoke tokens claim_returns_lease, fenced_record_applied) and at the RPC seam with a mock, not through the real client. The retry carrier is QStash (outbox gnet.push) and cannot be fired from here"
  - test: "Provoke a GNet sign-in refusal once (wrong GNET_PW in an owner-run script or a preview)"
    expected: "One email 'GNet sign-in refused' to MANAGER_EMAIL, not more than one per hour; a Core login outage (5xx or timeout) sends no sign-in email"
    why_human: "Needs live Resend, MANAGER_EMAIL and the GNet login"
---

# Phase 97: Reliable Status Delivery - Verification Report

**Phase Goal:** Every dispatch step reaches GNet exactly once, in order and with documented codes only; the agreed price travels with CONFIRMED; dispatch can reject a reservation; and a failed push is visible, retried and re-sendable.
**Verified:** 2026-12-18T22:45:00Z
**Status:** passed by owner override, 2026-12-18: the five human checks are deferred to deploy day (97-UAT.md). Verifier result was human_needed (no gaps left in the code or the live schema; what remains can only be done by the owner after the deploy)
**Re-verification:** Yes, after gap closure (plans 97-13..97-17; previous result gaps_found 4/6)

## Goal Achievement

Both failed truths are closed. I read migration 112 and the engine, not the summaries, and traced the two races the previous report confirmed:

- **CR-01** (ASSIGNED delivered, EN_ROUTE being sent, office changes the driver). `gnet_push_plan` step (f) now picks the code to repeat from status rows in state `delivered` or `sending` (112:84-91), finds EN_ROUTE, and inserts the update row with code EN_ROUTE and a higher seq. GNet receives EN_ROUTE, then EN_ROUTE with the new chauffeur. A `sending` row does not cover the update (its message was built before the change); `pending`, `failed` and `exhausted` rows still do (112:95-101).
- **WR-01** (ASSIGNED being sent, office cancels, the send fails). `gnet_push_record` turns the failed result into `superseded` when a live CANCEL or REJECT status row with a higher seq exists (112:366-385), and the drain claims again (lib/gnet-push.ts:731), so CANCEL is the next code out. The obsolete code is never retried.

The two recommended fixes are in the same migration: the claim reads `bookings.status` and supersedes every head of a cancelled booking that is not a CANCEL/REJECT row or a send under a live lease (112:234-253, WR-02), and the record is applied only to the claim it belongs to (`p_lease_until`, 112:352-364, WR-03).

### Observable Truths (ROADMAP success criteria, the contract)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | A trip reaches GNet as CONFIRMED, ASSIGNED, EN_ROUTE, ON_LOCATION, PASSENGER_ON_BOARD, COMPLETE, CLOSE in order, documented codes only; a step back or fast double click never sends an earlier or duplicate code (FI-9, FI-10, FI-18) | VERIFIED (was PARTIAL) | Everything verified before still holds: per-booking `FOR UPDATE` mutex, step-back and replay refused (112:147-150), back-fill in rank order (112:154-162), partial unique index `gnet_status_pushes_once` (111:98-100), head-only claim (112:237-241). The sending window is closed (CR-01 above). Behavioural evidence: engine tests "update planned while a later status row is sending goes out as EN_ROUTE behind it, never ASSIGNED" and "price change while CONFIRMED is being sent..." (tests/gnet-push-engine.test.ts:715, 741) pass; live SQL smoke tokens `update_repeats_sending`, `update_behind_sending`, `price_while_confirm_sending`, `sending_does_not_cover_pending_does` (97-15-LIVE-APPLY.md). The robot Pass is a human item |
| 2 | Once cancelled, rejected or closed nothing more is sent, whoever changes it afterwards (FI-11, FI-24) | VERIFIED (was PARTIAL) | Plan refuses on `exchange_closed_at` (112:64-66) and on the booking status gate (112:70-80); a delivered CANCEL/REJECT/NO_SHOW/CLOSE closes the exchange and supersedes every open row in the same transaction (112:393-403). WR-01 and WR-02 closed (above). Behavioural evidence: engine tests "send fails after CANCEL planned: the failed code is superseded and CANCEL goes out in the same drain", "...the retries and the exhausted alert are for CANCEL, never ASSIGNED", "send fails after REJECT planned", four "cancelled booking hands out only CANCEL or REJECT" cases (tests/gnet-push-engine.test.ts:783-948) pass; live smoke tokens `cancel_behind_sending`, `busy_not_superseded`, `failed_superseded_by_cancel`, `cancel_next`, `claim_skips_cancelled` |
| 3 | CONFIRMED carries the agreed price with a currency GNet reads unambiguously (FI-12) | VERIFIED (regression check) | `buildGnetPushRequest` (lib/gnet-push.ts:420-450) and `buildStatusBody` (lib/gnet-client.ts:153-184) unchanged in substance: price on the seven chain codes only, never without the EUR `fees[]` line. New since last time: a price change while the first CONFIRMED is in flight is planned as a second CONFIRMED instead of being dropped (smoke token `price_while_confirm_sending`). tests/gnet-client.test.ts passes |
| 4 | Dispatch declines a received reservation with a reason; GNet receives REJECT with that reason | VERIFIED (regression check) | `gnet_decline_reservation` (111:539-601), its md5 unchanged live (97-15 table); route and dialog untouched since the last verification (no diff). The new claim rule lets a REJECT head through for a cancelled booking (112:246-247). tests admin-gnet-decline, gnet-push-dialogs pass |
| 5 | A failed push shows on the booking (what failed, when), is retried automatically and can be re-sent by hand; a sign-in failure alerts the operator | VERIFIED (regression check, stronger than before) | Ledger failure fields, `summarizeGnetPush`, block and markers unchanged. Changed and re-read: a failed plan call is retried three times and then queued as a re-plan row (lib/gnet-push.ts:887-904, 792-829; handler lib/gnet-push-deliver.ts:84-99) so a lost CANCEL or NO_SHOW still goes out (WR-05); a failed read of the booking or driver fails the attempt instead of sending without the chauffeur (lib/gnet-push.ts:68, 88, WR-06); a Core login outage is no longer reported as a refusal (lib/gnet-token.ts, WR-08); an alert that was not sent frees the hourly window and leaves a log line (lib/gnet-push.ts:592-611, lib/email.ts, WR-09). tests gnet-push-deliver, gnet-push-alert, gnet-token, admin-gnet-resend, gnet-push-status-block pass |
| 6 | Changing the driver at any step after ASSIGNED was delivered sends the new chauffeur's name and phone at once (driver part of FI-16, D-08) | VERIFIED (regression check) | assign/route.ts:134-165 unchanged; the `update` plan now also works while the furthest code is still on the wire (CR-01). tests/admin-assign-gnet.test.ts passes |

**Score:** 6/6 truths verified (0 present, behaviour-unverified). The ordering and cancellation invariants of truths 1 and 2 are exercised by named engine tests that I ran, on a ledger double that I compared line by line with the 112 SQL, and by the live rolled-back SQL smoke. What a 6/6 does not certify: GNet's own grading. The robot checks named in SC1, SC2, SC3 and SC5 have not run, because the code is not deployed; they are listed under Human Verification.

### Advisory (New Scope, Unevidenced)

None. No new finding of this pass was rated a blocker, so nothing was downgraded. The new warnings are in Anti-Patterns below.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `supabase/migrations/112_gnet_push_review_fixes.sql` | CREATE OR REPLACE of plan, claim, record with the four fixes | VERIFIED | 447 lines; only the three functions, each SECURITY DEFINER with an empty search_path, REVOKE from PUBLIC/anon/authenticated and GRANT to service_role with the exact signature; the five-argument `gnet_push_record` is dropped before the six-argument one is created. The md5 of each body, recomputed by me from the file, equals the "live md5" column of 97-15-LIVE-APPLY.md (1b7c15d4..., 8b4a2e82..., 5e68a666...) |
| `supabase/migrations/111_gnet_status_pushes.sql` | unchanged (live) | VERIFIED | `git hash-object` = ef8c793b6508b2c8c99d4dd6e3dca87f23c1f217 (the value the gap plans pin); no commit touched it since the previous verification; the md5 of the seven functions 112 leaves alone, recomputed from the file, equals the 97-15 table |
| `.planning/phases/97-reliable-status-delivery/97-13-smoke-112.sql` | rolled-back smoke with one token per rule | VERIFIED | 18 tokens appended in the source, each behind an assertion that matches its name (read in full); ends in `RAISE EXCEPTION 'SMOKE_OK_112 %'` |
| `97-15-LIVE-APPLY.md` | live evidence | VERIFIED (as a document) | contains the `SMOKE_OK_112` line with the same 18 tokens in source order, the `SMOKE_OK_111` line with 33 tokens (same list as 97-03-LIVE-APPLY.md:134), grants for the three functions, `old_overload_dropped=true`, cleanup counts. I have no database access; the live facts themselves are the orchestrator's |
| `lib/gnet-push.ts` | engine with fenced record, re-plan, honest alerts | VERIFIED | 910 lines, read in full; wired from five callers and three routes |
| `lib/gnet-push-deliver.ts` | `gnet.push` handler incl. re-plan rows | VERIFIED | p and d tags re-plan before draining; wired in lib/lead-sync.ts:180 before the CRM gate |
| `lib/outbox.ts` | key parser accepts s, p, d tags; outcome-returning enqueue | VERIFIED | `enqueueOutboxEvent` keeps its boolean contract for the four older callers |
| `tests/helpers/gnet-ledger-double.ts` | follows 111 as replaced by 112 | VERIFIED | step f, claim loop, WR-01 supersede, lease token and stale answer mirror the SQL |
| `tests/migration-112.test.ts` | text contract of 112 | VERIFIED | passes; includes "differs from the 111 body in step (f) only" for the plan |

### Key Link Verification

| From | To | Via | Status |
|------|----|-----|--------|
| `gnet_push_claim` | engine record call | `row.lease_until` returned inside the row object (112:286), passed back untouched as `p_lease_until` (lib/gnet-push.ts:307, 690); a claim without a token is never sent (lib/gnet-push.ts:660-663) | WIRED; seam test tests/gnet-push.test.ts:203 |
| `gnet_push_record` superseded answer | next claim | drain falls through and claims again (lib/gnet-push.ts:731) | WIRED |
| `pushGnetForTransition` plan failure | `gnet.push` re-plan row | `queueReplan` -> `enqueueOutboxEventOutcome` -> `publishOutboxDispatch` (lib/gnet-push.ts:792-829) | WIRED |
| re-plan row | `replanGnetPush` | tag p or d in `parseOutboxKey` (lib/outbox.ts:60, 100) -> lib/gnet-push-deliver.ts:84-97 | WIRED |
| booking-status-service, driver-trip-step, payments/cancel, assign, partner-price | `pushGnetForTransition` | unchanged call sites | WIRED (grep, all five) |
| decline / close / resend routes | their RPCs and `deliverPlannedGnetPushes` | unchanged | WIRED |
| list / board / booking view | `attachGnetInfo` -> `GnetPushBlock` / `GnetPushMarker` | unchanged | WIRED |

### Data-Flow Trace (Level 4)

Unchanged from the previous report (push summary from `gnet_status_pushes`, REJECT note from `decline_*`, price from `agreed_amount_eur` else `bookings.amount_eur`, CLOSE total from `closed_total_eur`): all FLOWING. One change: a read error on any of these at send time now fails the attempt and is retried, instead of sending a message with the data missing.

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Phase test files (24: the 23 of the first pass plus migration-112) | `npx vitest run tests/gnet-push-engine.test.ts tests/gnet-push.test.ts ... tests/migration-112.test.ts` | 24 files, 940 tests, all passed (run by me, one run) | PASS |
| Type check | `npx tsc --noEmit` | 25 errors, 0 outside `tests/` (the stated baseline) | PASS |
| Lint on the eight files changed by the gap plans | `npx eslint --quiet lib/gnet-push.ts ...` | no output, exit 0 | PASS |
| Function-body md5 of 111 and 112 against the evidence tables | node script over both files | 3 of 3 (112) and 7 of 7 (untouched 111) equal | PASS |
| Debt markers (TBD/FIXME/XXX/TODO/HACK) in files changed since the last verification | grep | none | PASS |
| Hard-coded euro sign in the changed lib files | grep | none | PASS |
| Full suite | not run by me (8 minutes; orchestrator: 18927 passed, 11 failed, all known base failures) | I ran two of the failing files to judge relatedness: `booking-status-migration` fails on a missing Phase 87 planning file (ENOENT), `webhooks-stripe-payments` fails three card-hold assertions; neither test file nor any webhook or card-flow source differs from the phase base 7753e3fa (the phase's only edit to lib/payments/cancel.ts is inside the partner branch) | unrelated |

### Probe Execution

No probes declared (no `scripts/*/tests/probe-*.sh` for this phase). Step 7c: SKIPPED. The live equivalents are the two rolled-back smokes, taken from the evidence files.

### Requirements Coverage

| Requirement | Source Plans | Description | Status | Evidence |
|-------------|--------------|-------------|--------|----------|
| STAT-01 | 97-01, 03, 04, 07, 12, 13, 14, 15 | Every step in order, documented codes, never backwards | SATISFIED in code and live schema; robot FI-9/10/18 pending | truths 1, 6 |
| STAT-02 | 97-01, 03, 04, 05, 08, 09, 10, 13, 15 | Nothing sent after CANCEL/REJECT/CLOSE | SATISFIED in code and live schema; robot FI-11/24 pending | truth 2 |
| STAT-03 | 97-02, 04, 07, 08, 12, 13 | CONFIRMED carries the agreed price, EUR unambiguous | SATISFIED in code; robot FI-12 pending | truth 3 |
| STAT-09 | 97-01, 02, 03, 08, 09, 10 | Decline with reason, REJECT to GNet | SATISFIED in code; robot FI-18 declined outcome pending | truth 4 |
| STAT-10 | 97-01, 02, 03, 06, 08, 09, 10, 11, 14, 16, 17 | Visible, retried, re-sendable, sign-in alert | SATISFIED in code; live QStash retry and email unproven | truth 5 |
| STAT-07 (driver part only) | 97-07 | Driver change reaches GNet | SATISFIED in code; stays Pending in REQUIREMENTS.md until Phase 98 (vehicle part) | truth 6 |

No orphaned requirement. REQUIREMENTS.md still shows "Gaps Found" for STAT-01/02/03/09/10 (set after the first verification); that table is the orchestrator's to update, I did not touch it.

### Prohibitions

| Prohibition | Enforcement found | Status |
|-------------|-------------------|--------|
| MUST NOT edit `supabase/migrations/111_gnet_status_pushes.sql` (97-13, 97-14; test tier) | `git hash-object` equals the pinned ef8c793b...; zero commits on the file since the last verification; live md5 of the seven untouched functions equals the file. No standing test pins the hash; the check is the command the prohibition itself names, run by me | holds |
| MUST NOT overwrite `agreed_amount_eur` when closing (97-01) | `gnet_close_trip` unchanged (md5 bd1e4453... live = file); tests/admin-gnet-close.test.ts passes | holds |
| MUST NOT send a decline reason other than the preset phrase plus the office comment (97-02) | `declineProviderNote` unchanged; tests pass | holds |
| MUST NOT send CLOSE without the office's Close trip (97-04) | no status maps to CLOSE (lib/gnet-client.ts:327-336); `replanGnetPush` plans only what `prestigoToGnetStatus` returns or REJECT, so the new re-plan path cannot plan CLOSE either | holds |
| MUST NOT block or throw into the dispatcher/driver action (97-04) | `pushGnetForTransition` still catches everything, including the new plan retry and re-plan queue (lib/gnet-push.ts:887-909) | holds |
| MUST NOT reopen a declined reservation (97-08) | unchanged | holds |
| MUST NOT email for a single transient failure nor more than one sign-in alert per hour (97-11) | exhausted alert only on the sixth failure; sign-in window is a database compare-and-set and is released only when the mail was not sent; a login outage no longer alerts; tests/gnet-push-alert.test.ts passes | holds |

### Review findings (97-REVIEW-DISPOSITION.md: 9 fixed, 12 deferred)

Each "fixed" row checked against the code, not the summaries:

| ID | Checked in | Result |
|----|-----------|--------|
| CR-01 | 112:82-104 | fixed |
| WR-01 | 112:366-385; lib/gnet-push.ts:731 | fixed |
| WR-02 | 112:234-253 | fixed (claim side) |
| WR-03 | 112:270-287, 352-364; lib/gnet-push-state.ts:61 (150 s); lib/gnet-client.ts:59-60 (102 s worst case); lib/gnet-token.ts (3 s Upstash timeouts) | fixed |
| WR-05 | lib/gnet-push.ts:771-829, 887-904; lib/gnet-push-deliver.ts:84-99 | fixed |
| WR-06 | lib/gnet-push.ts:68, 88, 367, 375 | fixed |
| WR-08 | lib/gnet-token.ts `fetchCoreLegacyToken`, `fetchNewToken`; lib/gnet-push.ts:480-507; lib/email.ts sign-in wording | fixed |
| WR-09 | lib/email.ts (boolean result, logged when MANAGER_EMAIL is missing); lib/gnet-push.ts:592-611 | fixed |
| IN-05 | 112:223-225 | fixed |

The 12 deferred rows each carry a reason in the gap plans' disposition tables (97-13:262-266, 97-14:256, 97-16:242-244, 97-17 summary). None of them is needed for a success criterion: WR-04 and WR-11 are robustness, WR-07 is a future scale limit, WR-10 is a driver notice outside GNet delivery, IN-08 is assigned to Phase 99.

### Anti-Patterns Found

No blocker. Warnings and notes for later phases:

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| lib/gnet-push.ts | 780 | `replanGnetPush` plans CANCEL for any booking whose status is `cancelled`, including one the partner cancelled | Warning | Reachable only when three things coincide: a re-plan row is waiting (a plan call failed three times), the partner then cancels, and the partner-cancel stamp did not land (best effort in `after()`, app/api/gnet/farmin/route.ts:238-252). GNet would then receive one CANCEL for a reservation its own side cancelled. Closed for good when Phase 99 moves the partner CANCEL and its stamp into one RPC (IN-08) |
| lib/gnet-push-state.ts / app/api/integrations/dispatch/route.ts | 61 / 12 | lease 150 s, dispatcher `maxDuration` 60 s, no `maxDuration` on the draining admin routes (WR-04, deferred) | Info | A function killed between send and record leaves the row `sending` for up to 150 s (was 45 s); during that time the booking shows no failure and "Send again" has nothing to reset. The watchdog then re-sends. Recovery is slower than before, correctness is the same (at-least-once in the crash window, as documented) |
| lib/gnet-push.ts | 556-576 | the `not_queued` operator email has no throttle | Info | One email per lost plan while the database does not answer; a long outage with many transitions means many emails |
| supabase/migrations | - | two migrations numbered 112 (`112_booking_change_requests` from another session, `112_gnet_push_review_fixes`) | Info | Recorded in 97-15-LIVE-APPLY.md; ordering is by timestamp version; next free number is 113 |

### Human Verification Required

### 1. Robot pass after the deploy

**Test:** Run the GNet Integration Robot against production: FI-9 (press Close trip within the step window), FI-10, FI-11, FI-12, FI-18 (one step-skip and one decline scenario), FI-24.
**Expected:** All six Pass.
**Why human:** The robot runs on GNet's side; nothing has been sent to the real GNet in this phase.

### 2. CANCEL probe

**Test:** Cancel an assigned gnettest trip from the admin and record GNet's answer.
**Expected:** Accepted, or refused with a 4xx (not 401/408/429) and the red "GNet refused the cancel" line with no automatic retry.
**Why human:** The HTTP form of a refusal is an assumption.

### 3. Admin screens in a browser

**Test:** On the deployed build, open a partner booking: exchange block, Send again, Decline dialog (pending), Close trip dialog (completed), list and board markers, partner-price note.
**Expected:** Each appears under the conditions of 97-CONTEXT D-09/D-12/D-15/D-17.
**Why human:** Only jsdom tests exist.

### 4. Post-deploy database and first live push

**Test:** Deploy only a commit that contains plan 97-14. Run `select public.gnet_push_backfill_legacy();` and the drift query of 97-03-LIVE-APPLY.md. Push one real status on a gnettest booking; then force one failed push.
**Expected:** Drift query empty. The first push ends `delivered`, no row stays `sending`, no "stale record ignored" or "claim without lease_until" in the logs. The failed row shows "Next attempt at", retries about 60 s apart, stops after the sixth failure with one operator email.
**Why human:** First end-to-end run of the engine and of the lease token through the real client; QStash cannot be fired from here.

### 5. Sign-in alert

**Test:** Provoke one sign-in refusal (wrong GNET_PW in an owner-run script or preview).
**Expected:** One "GNet sign-in refused" email, at most one per hour; a login outage sends none.
**Why human:** Needs live Resend, MANAGER_EMAIL and the GNet login.

### Not verified by me (stated plainly)

- I have no database access. That migrations 111 and 112 are live, the grants, the live md5 values and both smoke results are taken from 97-03-LIVE-APPLY.md and 97-15-LIVE-APPLY.md. What I did check: the evidence files contain those lines, the file md5 values in them are what the committed files hash to, and each smoke token stands behind an assertion in the smoke source that tests what its name says.
- The engine has never run against the live database or the real GNet. The code is on branch `docs/97-context` (head a4e07267), not pushed, not deployed.
- The full test suite was not re-run by me.

### Gaps Summary

No gaps. The root cause of the first verification (rows in state `sending` took no part in the ordering rules) is fixed in the plan, the claim and the record functions of migration 112, mirrored in the test double, exercised by named engine tests and by the live smoke, and the two fixes the first report recommended alongside it (claim rule for a cancelled booking, lease fence) are in. No regression in the four truths that passed before. The phase waits on the five owner steps above; none of them can be replaced by more code.

---

_Verified: 2026-12-18T22:45:00Z_
_Verifier: Claude (gsd-verifier)_
