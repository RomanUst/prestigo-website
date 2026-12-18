---
phase: 97-reliable-status-delivery
verified: 2026-12-18T16:00:00Z
status: gaps_found
score: 4/6 must-haves verified
covered_files:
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
covered_digest: "v2:sha256:2af7edc5805b78a3e4875356889bcb181bac64802d83f44cce3bc3f14e84d6df"
behavior_unverified: 0
overrides_applied: 0
gaps:
  - truth: "SC1 and SC2: every dispatch step reaches GNet in order and never an earlier code; once a trip is cancelled, rejected or closed nothing more is sent (holds for step back, double click, replay and terminal codes; fails when a row is being sent at the moment the plan runs)"
    status: partial
    reason: "gnet_push_plan and gnet_push_record treat a row in state 'sending' as neither delivered nor open. CR-01 (confirmed by my own trace of the SQL): an 'update' planned while a later code (for example EN_ROUTE) is being sent repeats the older furthest-DELIVERED code (ASSIGNED) behind it, so GNet receives EN_ROUTE then ASSIGNED. WR-01 (confirmed in SQL): a send that fails after CANCEL/REJECT was planned goes back to 'failed' with a lower seq than the CANCEL, so the obsolete code is retried ahead of the CANCEL. Both break the phase's own invariant ('never backwards', 'nothing more after cancel') on a concurrency path that no test or smoke token exercises, and the ledger double copies the same rule."
    artifacts:
      - path: "supabase/migrations/111_gnet_status_pushes.sql"
        issue: "lines 223-245: step (f) selects the code to repeat from state='delivered' only and the 'covered by open row' check ignores 'sending'; lines 489-502: gnet_push_record sets a failed row back to 'failed' even when a later CANCEL/REJECT row exists"
      - path: "tests/helpers/gnet-ledger-double.ts"
        issue: "mirrors the same rule (lines ~167-176), so tests cannot catch it"
    missing:
      - "New migration 112 (111 is live, so CREATE OR REPLACE FUNCTION, not an edit of 111): step (f) of gnet_push_plan counts state IN ('delivered','sending') for the code to repeat; gnet_push_record supersedes a 'failed' result when a later live CANCEL/REJECT row exists (REVIEW CR-01 and WR-01 give the SQL)"
      - "Same rule in tests/helpers/gnet-ledger-double.ts, one engine test and one smoke token for 'update planned while a later status row is sending' and 'send fails after CANCEL planned'"
      - "Recommended in the same migration (cheap, same functions): WR-02 claim-side rule for a cancelled booking, WR-03 lease fence (return lease_until from claim, require it in record)"
deferred: []
human_verification:
  - test: "Owner-run GNet Integration Robot pass after the production deploy: FI-9 (full lifecycle, press Close trip within the step window), FI-10, FI-11, FI-12, FI-18 (one step-skip scenario and one decline scenario), FI-24"
    expected: "All six checks Pass; back-filled codes in a burst (1 s apart) are accepted; CLOSE arrives only after Close trip; CONFIRMED carries totalAmount plus the EUR fee line; REJECT carries the decline phrase in providerNote"
    why_human: "The robot runs on GNet's side. Nothing was sent to the real GNet in this phase (orchestrator evidence). The wire format, the REJECT-by-providerNote carrier, the repeated-code update for a driver change and GNet's acceptance of back-fill bursts are assumptions until the robot answers"
  - test: "Owner-run probe: cancel an assigned gnettest trip from the admin and record GNet's answer to CANCEL"
    expected: "Either GNet accepts it, or it refuses with a 4xx other than 401/408/429 and the booking shows the red 'GNet refused the cancel' line with no automatic retry"
    why_human: "RESEARCH A6: the HTTP form of a refusal is an assumption; classifyGnetPushError treats only a CANCEL answered 4xx (not 401/408/429) as refused"
  - test: "Browser check of the admin screens on the deployed build: booking view GNet exchange block (failure line, Next attempt, Send again), Decline reservation dialog on a pending partner booking, Close trip dialog on a completed one, red markers in the bookings list and on the dispatch board, partner-price save note"
    expected: "Each element appears under the conditions in 97-CONTEXT D-09/D-12/D-15/D-17; no raw error codes beyond the known ones (REVIEW IN-02)"
    why_human: "Nothing was checked in a browser; the component tests run in jsdom with mocked fetch"
  - test: "Post-deploy: run select public.gnet_push_backfill_legacy(); re-run the drift query (97-03-LIVE-APPLY.md checklist a, b); force one failed push on a gnettest booking and watch the QStash watchdog retry one minute later"
    expected: "Drift query returns zero rows; the failed row shows 'Next attempt at', the retry fires about 60 s later, the sixth failure stops retries and sends the operator email once"
    why_human: "The retry carrier is QStash (outbox gnet.push). It cannot be fired from here and the phase code is not deployed"
  - test: "Provoke a GNet sign-in refusal (wrong GNET_PW in a preview or owner-run script) once"
    expected: "One email 'GNet sign-in refused' to MANAGER_EMAIL, not more than one per hour"
    why_human: "Needs live Resend, MANAGER_EMAIL and the GNet login; review WR-08/WR-09 say the alert can be wrongly worded or lost (see warnings)"
---

# Phase 97: Reliable Status Delivery - Verification Report

**Phase Goal:** Every dispatch step reaches GNet exactly once, in order and with documented codes only; the agreed price travels with CONFIRMED; dispatch can reject a reservation; and a failed push is visible, retried and re-sendable.
**Verified:** 2026-12-18
**Status:** gaps_found (one root-cause gap, one migration to close it; everything else present, wired and tested; live robot evidence still outstanding)
**Re-verification:** No, initial verification

## Goal Achievement

The ledger design is real and it works for the cases the phase names. Migration 111 is in the tree and (orchestrator evidence) live with function bodies equal by md5, grants and RLS checked, 33-token rolled-back smoke ending SMOKE_OK_111. The engine, outbox watchdog, three office routes, alerts and admin UI exist, are substantive and are wired end to end. The one thing that does not hold is the "never backwards, nothing after cancel" guarantee under a concurrency window: rows in state `sending` are invisible to the plan, which the code review flagged as CR-01 and WR-01 and which I confirmed by tracing the SQL myself (below).

### Observable Truths (ROADMAP success criteria, the contract)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | A trip reaches GNet as CONFIRMED, ASSIGNED, EN_ROUTE, ON_LOCATION, PASSENGER_ON_BOARD, COMPLETE, CLOSE in order, documented codes only; a step back or fast double click never sends an earlier or duplicate code (FI-9, FI-10, FI-18) | PARTIAL (gap) | VERIFIED for the named cases: `gnet_push_plan` (111:164-326) serialises on `FOR UPDATE` of the gnet_bookings row, plans nothing when target rank <= furthest planned rank (111:289), back-fills missing chain rows in rank order (111:295-303); partial unique index `gnet_status_pushes_once` (111:98) makes a second live row per (booking, code) impossible; `gnet_push_claim` hands out only the lowest-seq open row (111:363-367), a leased `sending` row answers `busy`. Codes come only from `prestigoToGnetStatus` + the ledger CHECK list (10 codes) and a parity test ties SQL and TS lists. CLOSE goes out only from `gnet_close_trip` (owner decision D-13; no mapping from a booking status to CLOSE). FAILS for the concurrency window: an `update` planned while a later row is `sending` repeats the older code behind it (CR-01, see Gaps). Tests: tests/gnet-push-engine.test.ts, migration-111.test.ts, gnet-status-push.test.ts all pass (23 files, 802 tests, run by me) |
| 2 | Once cancelled, rejected or closed nothing more is sent, whoever changes it afterwards (FI-11, FI-24) | PARTIAL (gap) | VERIFIED: plan answers `exchange_closed` when `exchange_closed_at` is set (111:205); record sets it and supersedes every open row in the same transaction on delivered CANCEL/REJECT/NO_SHOW/CLOSE (111:477-487); plan status gate: cancelled books accept only CANCEL/REJECT, no_show only NO_SHOW, completed refuses updates (111:211-221); admin cancel pushes CANCEL (lib/payments/cancel.ts:483), partner CANCEL stamps the exchange closed (`gnet_mark_partner_cancel`, farmin route:242). FAILS in two narrow windows: WR-01 (an in-flight send that then fails is retried ahead of CANCEL) and WR-02 (the partner-cancel stamp is best effort inside `after()` and the claim reads no booking status). See Gaps and Warnings |
| 3 | CONFIRMED carries the agreed price with a currency GNet reads unambiguously (FI-12) | VERIFIED | `buildGnetPushRequest` reads `agreed_amount_eur` (positive) else `bookings.amount_eur` at send time, on the seven chain codes only (gnet-push.ts); `buildStatusBody` sends `totalAmount` plus `fees[]` with the base line `{type:'CHARGE', code:'base', fee, currency:'EUR'}` equal to the total to the cent and never a price without the EUR line (gnet-client.ts:~150-165). tests/gnet-client.test.ts passes. Whether GNet's robot reads this form is a human item (FI-12 live) |
| 4 | Dispatch declines a received reservation with a reason; GNet receives REJECT with that reason | VERIFIED | `gnet_decline_reservation` (111:553-612): refuses non-pending, already declined, bad reason; moves pending -> cancelled through `advance_booking_status`, stores `declined_at/decline_reason_code/decline_comment`, plans one REJECT, all in one transaction. Route `gnet-decline/route.ts`: admin guard, UUID, strict zod, plain-text comment, audit row, REJECT drained in `after()`. `buildGnetPushRequest` sends `providerNote = declineProviderNote(reason, comment)` and no chauffeur/vehicle/price for REJECT. UI: `GnetDeclineDialog` wired in BookingDetailPanel, Cancel hidden for a pending partner booking. Tests admin-gnet-decline, gnet-push-dialogs pass |
| 5 | A failed push shows on the booking (what failed, when), is retried automatically and can be re-sent by hand; a sign-in failure alerts the operator (FI-9 keeps passing under failures) | VERIFIED (warnings WR-03..WR-09) | Failure recorded per row (`gnet_push_record`: `failed_attempts`, `last_error`, `next_attempt_at`, six sends then `exhausted`); `summarizeGnetPush` feeds `GnetPushBlock` ("X did not reach GNet. Failed at ... Next attempt at ... N retries left"), `GnetPushMarker` in BookingsTable and BoardCard; `gnet.push` outbox watchdog is armed on every plan (111:316-321 `outbox_enqueue`, live smoke token `watchdog`), handled before the CRM gate in lead-sync.ts, flat 60 s reschedule in gnet-push-deliver.ts, exhausted -> `failed` outbox row with hint; `gnet-resend` route + `gnet_push_manual_resend` reset undelivered rows only (delivered never touched); `sendGnetPushAlert` for exhausted and for sign-in with `gnet_claim_auth_alert` (hourly compare-and-set). Tests gnet-push-deliver, gnet-push-alert, admin-gnet-resend, gnet-push-status-block pass |
| 6 | Changing the driver at any step after ASSIGNED was delivered sends the new chauffeur's name and phone at once (driver part of FI-16, D-08) | VERIFIED (affected by CR-01 only in the same race) | assign/route.ts:134-165: reassign branch now covers assigned and en_route/on_location/on_board, writes `bookings.driver_id`, then `pushGnetForTransition(kind:'update')`; the plan repeats the furthest delivered chain code, never after the exchange closed, never for a completed booking; the row reads chauffeur and vehicle fresh at send time (`loadPushDetails`). tests/admin-assign-gnet.test.ts passes. WR-11 (no compare-and-set on the status read) is a warning |

**Score:** 4/6 truths fully verified (3, 4, 5, 6); truths 1 and 2 hold for every case the roadmap names but share one confirmed root-cause defect. 0 truths are left PRESENT_BEHAVIOR_UNVERIFIED by my own accounting: the ordering/cancel invariants are exercised by named tests (engine tests on the ledger double) and by the live rolled-back SQL smoke; what no test exercises is the `sending` window, which is the gap.

### Gaps: confirmed root cause (CR-01 + WR-01)

I read the SQL, not the report.

CR-01 trace: ASSIGNED `delivered`, EN_ROUTE `sending`. Office changes driver. `gnet_push_plan(kind='update')` step (f) looks for the furthest `delivered` chain row, finds ASSIGNED; the open-row guard checks `pending/failed/exhausted` only, EN_ROUTE is `sending`, so an `update` row with code ASSIGNED and a higher seq is inserted. After EN_ROUTE delivers, the claim hands out the update row and `buildGnetPushRequest` sends `status: ASSIGNED`. GNet receives EN_ROUTE then ASSIGNED. Confirmed real.

WR-01 trace: CANCEL planned supersedes `pending/failed/exhausted` rows and leaves a `sending` row (111:258-261). If that send fails, `gnet_push_record` writes state `failed` with a lower seq than CANCEL, so it is the head again and the obsolete code is retried first; at exhaustion CANCEL is stuck behind it. Confirmed real.

Severity weighed against the goal: the window is the length of one in-flight send (about one second when GNet is healthy, up to the 10 s timeouts times retries when it is slow), it needs a concurrent office edit, and none of the six named robot scenarios hits it. But the phase goal is literally "exactly once, in order" and the criterion says "never", the fix is a small additive migration, and 111 is already live so it cannot be folded into 111 afterwards without a new migration. I count it as the one gap that blocks "phase goal achieved"; it does not block deploying the code, because the damage in the window is a repeated earlier code on an update, not a lost status.

### Warnings from 97-REVIEW.md, weighed against the code (none blocks by itself)

| ID | My reading after reading the cited code | Effect on goal |
|----|------------------------------------------|----------------|
| WR-02 | Real. `gnet_push_claim` (111:336-407) never reads `bookings.status`; the partner-cancel stamp is one attempt inside `after()` (farmin route:238-252). Needs a failed stamp to matter | SC2 hole only if the stamp fails; fix with migration 112 |
| WR-03 | Real. Lease 45 s (gnet-push-state.ts) vs a send that can run about 60 s (token 20 s + POST 10 s + forced token 20 s + POST 10 s, no timeout on Upstash calls); `gnet_push_record` checks only `state='sending'`, not who claimed. Consequence is a duplicate send of the same code under a GNet slowdown | Weakens "exactly once" to at-least-once in a pathological case (the engine header already says at-least-once in the crash window). Fence it in 112 |
| WR-04 | Real. No `maxDuration` on the routes that drain; a drain is up to 10 sends. A killed function leaves a `sending` row that the lease and watchdog recover | Robustness |
| WR-05 | Real and acknowledged in the code comment. A failed `plan` call right after a CANCEL/NO_SHOW write loses it with no retry and no marker. Needs the database to fail between two adjacent calls | Narrow; SC5 "visible and retried" does not cover a failure before the ledger row exists. Worth fixing before certification |
| WR-06 | Real. `loadPushDetails` swallows read errors, so a transient read failure can send ASSIGNED without the chauffeur and the ledger then records it delivered | Real data-loss path for the driver data; narrow |
| WR-07 | Real, not yet live (about 27 GNet bookings today); the ledger read has no paging | Future |
| WR-08 | Real. A Core-login outage is worded as "GNet refused our sign-in; check GNET_UID/GNET_PW" | Alert still fires, wrong advice; SC5 alert wording only |
| WR-09 | Real. `sendGnetPushAlert` returns silently without MANAGER_EMAIL and a failed send still holds the hourly window. MANAGER_EMAIL is used by other alerts so it is set in production | Alert reliability |
| WR-10 | Real. Declining a pending booking with an offered driver sends no "trip cancelled" email to that driver | Outside the GNet-delivery goal, user-visible |
| WR-11 | Real, same pattern as before the phase, now reachable mid-trip | Robustness |
| IN-01..IN-09 | Cosmetic or cleanup; IN-08 (partner CANCEL writes `bookings.status` directly) predates the phase and contradicts the milestone rule "single writer", noted for Phase 99 | None |

Review disposition file (97-REVIEW-DISPOSITION.md): all 21 findings still `open`. That is accurate against the tree.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `supabase/migrations/111_gnet_status_pushes.sql` | ledger, 10 functions, backfill | VERIFIED | 898 lines, all functions SECURITY DEFINER with empty search_path, REVOKE from PUBLIC/anon/authenticated, GRANT service_role; live md5 parity and grants per 97-03-LIVE-APPLY.md (orchestrator evidence) |
| `lib/gnet-push.ts` | delivery engine over the ledger | VERIFIED | plan/claim/send/record, classification, alerts, never throws into the caller |
| `lib/gnet-push-state.ts` | shared vocabulary and display helpers | VERIFIED | codes, retry constants, decline phrases, markers |
| `lib/gnet-push-deliver.ts` | `gnet.push` outbox handler | VERIFIED | wired in lead-sync.ts before the CRM gate; key parser and label in outbox.ts / outbox-labels.ts |
| `lib/gnet-client.ts` | EUR fee line, REJECT note, timeout | VERIFIED | 10 s `AbortSignal.timeout` on every call; token calls also 10 s |
| `lib/gnet-booking-info.ts` | push summary on list/board rows | VERIFIED | `attachGnetInfo` -> `summarizeGnetPush`; used by bookings and dispatch routes |
| three admin routes (`gnet-resend`, `gnet-decline`, `gnet-close`) | office actions | VERIFIED | guard order 401/403/400/422, body cap, strict zod |
| `components/admin/gnet/*` | block, markers, two dialogs | VERIFIED (jsdom only) | imported by BookingDetailPanel, BookingsTable, BoardCard |
| `tests/helpers/gnet-ledger-double.ts` | in-memory ledger | VERIFIED but looser than SQL (IN-04) and copies the CR-01/WR-01 rule |

### Key Link Verification

| From | To | Via | Status |
|------|----|-----|--------|
| booking-status-service, driver-trip-step, payments/cancel, assign, partner-price | `pushGnetForTransition` | `kind: 'status' | 'update'` contract | WIRED (grep, all five callers) |
| `pushGnetForTransition` | `gnet_push_plan` RPC | `createGnetPushLedger().plan` | WIRED; argument and result keys match the SQL |
| plan | `outbox_enqueue('gnet.push', ...)` | key `gnet.push:<id>:s<epoch>` | WIRED; key regex in outbox.ts equals the SQL key; live smoke token `watchdog` |
| `gnet.push` row | `drainGnetPushes` | lead-sync -> `deliverGnetPush` | WIRED |
| decline / close / resend routes | `gnet_decline_reservation` / `gnet_close_trip` / `gnet_push_manual_resend` | rpc | WIRED |
| farmin CANCEL branch | `gnet_mark_partner_cancel` | rpc inside `after()` | WIRED, best effort (WR-02) |
| list/board/dispatch API | UI | `attachGnetInfo` -> `booking.gnet.push` -> `GnetPushBlock`/`GnetPushMarker` | WIRED |

### Data-Flow Trace (Level 4)

| Artifact | Variable | Source | Real data | Status |
|----------|----------|--------|-----------|--------|
| GnetPushBlock | `booking.gnet.push` | `readLedgerRows` over `gnet_status_pushes` + gnet_bookings state columns | yes (no paging, WR-07) | FLOWING |
| REJECT body | `providerNote` | `gnet_bookings.decline_*` read at send time | yes | FLOWING |
| CONFIRMED price | `totalAmount`, `fees[0].fee` | `agreed_amount_eur` else `bookings.amount_eur` at send time | yes | FLOWING |
| CLOSE total | `closed_total_eur` | `gnet_close_trip` | yes; `agreed_amount_eur` never overwritten (test + migration text test) | FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Phase test files | `npx vitest run` on 23 phase files (engine, state, deliver, alert, client, token, farmin, booking-info, three admin routes, assign, partner-price, dialogs, marker, status block, cancel dialog, payments-cancel, outbox, outbox-admin, migration-111) | 23 files, 802 tests, all passed | PASS |
| Debt markers (TBD/FIXME/XXX/TODO/HACK) in phase files | grep | none | PASS |
| Hard-coded `€` in app/ components/ | grep over changed files | none | PASS |
| Full-suite failures (orchestrator evidence) | 14 failed of 18786; four groups plus quote-builder fail identically on base 7753e3fa; locale-links passes alone; webhooks-stripe-payments (3) is not stated as a base failure | not re-run by me (8 min suite) | see note |

Note on `tests/webhooks-stripe-payments.test.ts` (3 failures): the orchestrator lists it among the groups, and says "the first four groups and quote-builder" fail on the base; the third-listed group is email-policy-block and the fourth is quote-builder, so webhooks-stripe-payments is the one group not stated as a base failure. I did not run it. It is unrelated to files this phase touched (the diff has no webhook or Stripe file), so I do not count it against the phase, but it should be checked against the base before merge.

### Probe Execution

No probes declared (no `scripts/*/tests/probe-*.sh` for this phase). Step 7c: SKIPPED. The live equivalent is the rolled-back smoke `97-01-smoke-111.sql` (orchestrator evidence, 33 tokens, SMOKE_OK_111); I could not re-run it (no database access).

### Requirements Coverage

| Requirement | Source Plans | Description | Status | Evidence |
|-------------|--------------|-------------|--------|----------|
| STAT-01 | 97-01, 03, 04, 07, 12 | Every step in order, documented codes, never backwards | PARTIAL: implemented, with the sending-window gap (CR-01) | truths 1, 6 |
| STAT-02 | 97-01, 03, 04, 05, 08, 09, 10 | Nothing sent after CANCEL/REJECT/CLOSE | PARTIAL: implemented, with WR-01/WR-02 windows | truth 2 |
| STAT-03 | 97-02, 04, 07, 08, 12 | CONFIRMED carries the agreed price, EUR unambiguous | SATISFIED in code; live check by robot (FI-12) | truth 3 |
| STAT-09 | 97-01, 02, 03, 08, 09, 10 | Decline with reason, REJECT to GNet | SATISFIED in code; live check by robot (FI-18 declined outcome) | truth 4 |
| STAT-10 | 97-01, 02, 03, 06, 08, 09, 10, 11 | Visible, retried, re-sendable, sign-in alert | SATISFIED in code; live QStash retry and email unproven | truth 5 |
| STAT-07 (driver part only) | 97-07 | Driver change reaches GNet | SATISFIED in code; correctly left Pending in REQUIREMENTS.md until Phase 98 (vehicle part) | truth 6 |

All IDs in the 12 plan frontmatters (STAT-01, 02, 03, 07, 09, 10) are present in REQUIREMENTS.md; the traceability table maps STAT-01/02/03/09/10 to Phase 97 (checked `[x]`) and splits STAT-07 with Phase 98. No orphaned requirement: nothing mapped to Phase 97 is unclaimed by a plan. REQUIREMENTS.md marks STAT-01 and STAT-02 Complete and the robot table says "Pass" for FI-9/10/11/12/18/24; those are targets, not yet evidence. I recommend STAT-01 and STAT-02 not be treated as closed in the traceability table until migration 112 and the robot pass.

### Prohibitions (must_haves.prohibitions, all `verification: test`)

| Prohibition | Enforcement found | Status |
|-------------|-------------------|--------|
| MUST NOT overwrite `agreed_amount_eur` when closing (97-01) | `gnet_close_trip` writes `closed_total_eur` only; migration text test (`not.toMatch(/agreed_amount_eur\s*=/)`) and tests/admin-gnet-close.test.ts | holds |
| MUST NOT send a decline reason other than the preset phrase plus the office comment (97-02) | `declineProviderNote`; REJECT body built only from `decline_*` columns; tests in gnet-client/gnet-push-state | holds |
| MUST NOT send CLOSE without the office's Close trip (97-04) | no booking status maps to CLOSE; `COMPLETE` back-fills only to rank 6; CLOSE planned only by `gnet_close_trip`; engine test | holds |
| MUST NOT block or throw into the dispatcher/driver action (97-04) | `pushGnetForTransition` and `drainGnetPushes` catch everything; routes wrap `after()`; tests | holds |
| MUST NOT reopen a declined reservation (97-08) | `cancelled` has no outgoing transitions (booking-transitions.ts); farmin UPDATE does not reopen cancelled/finished trips (farmin route:462); no route found | holds |
| MUST NOT email for a single transient failure nor more than one sign-in alert per hour (97-11) | alert only on the sixth failure and on `signin`; `gnet_claim_auth_alert` compare-and-set; tests/gnet-push-alert.test.ts | holds; note WR-08/WR-09 on wording and loss |

### Anti-Patterns Found

| File | Pattern | Severity | Impact |
|------|---------|----------|--------|
| supabase/migrations/111 (plan step f, record) | `sending` rows invisible to ordering rules | BLOCKER (the gap) | see Gaps |
| lib/gnet-push.ts `loadPushDetails` | swallowed read errors then recorded delivered | Warning (WR-06) | |
| tests/helpers/gnet-ledger-double.ts | looser than SQL, copies the bug | Warning (IN-04) | tests cannot see the gap |

### Not verified by me (stated plainly)

- Nothing was sent to the real GNet and nothing was checked in a browser (orchestrator evidence). The phase code is on branch `docs/97-context`, not deployed.
- I had no database access: the live function md5s, grants, backfill (27 rows, drift 0) and smoke are cited from 97-03-LIVE-APPLY.md, not re-run.
- tsc and the full suite were not re-run by me; the orchestrator reports 25 tsc errors all in tests/ and 14 full-suite failures.

### Gaps Summary

One gap, one root cause: the plan and record functions of migration 111 do not treat a row that is being sent as part of the ordering. Close it with migration 112 (CR-01 and WR-01 fixes quoted in 97-REVIEW.md are correct and small), mirror the rule in the ledger double, add one engine test and one smoke token for each window, and take WR-02 and WR-03 in the same migration. After that, re-verify truths 1 and 2; the remaining items are the human/robot checks, which no further code change can replace. Warnings WR-05, WR-06 and WR-09 are worth fixing before the certification run (Phase 102) but do not block this phase's goal.

---

_Verified: 2026-12-18_
_Verifier: Claude (gsd-verifier)_
