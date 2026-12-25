---
phase: 101-driver-gps-to-gnet
verified: 2026-12-23T02:33:31Z
status: human_needed
score: 14/17 must-haves verified
behavior_unverified: 3
overrides_applied: 0
covered_files:
  - ".planning/phases/101-driver-gps-to-gnet/101-01-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-01-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-02-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-02-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-02-smoke-123.sql"
  - ".planning/phases/101-driver-gps-to-gnet/101-03-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-03-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-04-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-04-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-05-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-05-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-06-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-06-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-07-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-07-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-08-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-08-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-09-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-09-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-10-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-10-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-11-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-12-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-12-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-13-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-13-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-14-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-14-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-15-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-15-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-16-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-16-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-17-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-17-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-18-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-18-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-19-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-19-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-20-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-20-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-21-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-21-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-22-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-22-SUMMARY.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-23-PLAN.md"
  - ".planning/phases/101-driver-gps-to-gnet/101-23-SUMMARY.md"
  - "app/(internal)/driver/trip/[token]/ConfirmStepDialog.tsx"
  - "app/(internal)/driver/trip/[token]/PositionStatusLine.tsx"
  - "app/(internal)/driver/trip/[token]/TripScreen.tsx"
  - "app/(internal)/driver/trip/[token]/TripScreenForToken.tsx"
  - "app/(internal)/driver/trip/[token]/useDriverPosition.ts"
  - "app/api/driver/trip/[token]/position/route.ts"
  - "components/admin/dispatch/BoardCard.tsx"
  - "components/admin/gnet/GnetPositionLine.tsx"
  - "components/admin/gnet/GnetPushBlock.tsx"
  - "lib/gnet-booking-info.ts"
  - "lib/gnet-exchange-log.ts"
  - "lib/gnet-exchange-writer.ts"
  - "lib/gnet-position-info.ts"
  - "lib/gnet-position-rules.ts"
  - "lib/gnet-position.ts"
  - "lib/gnet-token.ts"
  - "lib/rate-limit.ts"
  - "scripts/gnet-position-check.sh"
  - "supabase/migrations/123_driver_position.sql"
  - "tests/driver-position-line.test.tsx"
  - "tests/driver-trip-position.test.ts"
  - "tests/driver-trip-test-mark.test.tsx"
  - "tests/gnet-exchange-log.test.ts"
  - "tests/gnet-exchange-writer.test.ts"
  - "tests/gnet-position-check-script.test.ts"
  - "tests/gnet-position-info.test.ts"
  - "tests/gnet-position-line.test.tsx"
  - "tests/gnet-position.test.ts"
  - "tests/gnet-push-status-block.test.tsx"
  - "tests/gnet-token.test.ts"
  - "tests/migration-123.test.ts"
  - "tests/use-driver-position.test.tsx"

covered_digest: "v2:sha256:2cca9d8a150071f89b9f21f679e00ebcbf351c64c8bc3242065f4bf8fc9f01b4"
decision_coverage:
  honored: 36
  total: 36
  not_honored: []
deferred:
  - truth: "SC1, last clause: robot FI-17 Pass"
    addressed_in: "Phase 102"
    evidence: "Phase 102 success criterion 2: after the Integration Robot is re-run the baseline items, FI-17 among them, are cleared (FI-17 may stay as an accepted warning only if Phase 101 was cut)"
behavior_unverified_items:
  - truth: "SC1: while a GNet trip is EN_ROUTE and until PASSENGER_ON_BOARD the chauffeur's position reaches GNet at most once per second and with no gap longer than two minutes while the driver has the trip open"
    test: "After the apply, the deploy and Check A, switch position sharing on, keep the test driver's trip screen open on a phone for at least five minutes of EN_ROUTE and ON_LOCATION, and run Check B (bash scripts/gnet-position-check.sh <transactionId> --read-only) during it"
    expected: "READBACK_OK with a timestamp that moves on; the booking view reads 'Driver position: arriving' with a growing count and never 'none for N min' while the screen is open"
    why_human: "No request was ever sent to GNet's location service, the gate is SQL no database has run, and no phone has opened the screen. The pace on the phone and the account slot are proven against doubles only"
  - truth: "SC2: nothing is sent before EN_ROUTE or after PASSENGER_ON_BOARD, and nothing after cancel, reject or close"
    test: "Run 101-02-smoke-123.sql after the apply; on the live test trip confirm 'Passenger on board' and run the script with --read-only two minutes later"
    expected: "SMOKE_OK_123 with 37 tokens (before_en_route_closed, en_route_pending_wait, exchange_closed, later_planned_closed, status_moved_back_still_closed, superseded_later_still_closed among them); the delivered count stops and GNet holds no newer timestamp"
    why_human: "The window is decided by public.driver_position_report alone, a state transition in SQL that has never been parsed or executed; tests/migration-123.test.ts compares SQL text only"
  - truth: "Database side: the gate (identity, source, window closed for good, 10 second floor) and the outcome function (first delivery, first refusal, newest failure code, 15 minute renewal pause that is never extended) behave as specified on a real database"
    test: "Apply 116, 117, 121, 122 and 123, then run 101-02-smoke-123.sql and re-run 100-05-smoke-122.sql"
    expected: "SMOKE_OK_123 (37 tokens), SMOKE_OK_122, grants for service_role only, ten gps_ columns, no smoke row left"
    why_human: "Pacing, first-of-kind and the pause are compare-and-set and row-lock invariants; only a database can show them"
human_verification:
  - test: "Apply day (plan 101-11, open: decision=hold by the owner's standing instruction). Re-check the numbering against production and origin/main, repeat the catalogue pre-checks of 101-11-LIVE-APPLY.md, apply 116, 117, 121, 122, then 123 under a 5 second lock timeout, NOTIFY pgrst, read the grants of the two functions and the ten gps_ columns, run 101-02-smoke-123.sql and re-run 100-05-smoke-122.sql"
    expected: "No error; anon and authenticated cannot execute either function; SMOKE_OK_123 with 37 tokens; SMOKE_OK_122; zero SMOKE-101 rows left"
    why_human: "Migrations 116, 117, 121, 122 and 123 are files only and have never been executed by any database; this is the owner's hold, not a code gap"
  - test: "Deploy the code of Phases 97 to 101 the same day with GNET_POSITION_SHARING unset, then open a partner trip as the driver and the same booking in the admin"
    expected: "Nothing new: no status line, no sentence in the 'On my way' dialog, no 'Driver position' line, no chip; a request to the position address is answered 200 {status: unavailable}"
    why_human: "Nothing was deployed or pushed"
  - test: "Check A (owner only): bash scripts/gnet-position-check.sh <transactionId> on a TEST reservation that is EN_ROUTE"
    expected: "SAVE_OK and READBACK_OK. SAVE_REFUSED 401 or 403 is a question for GNet, not a defect of the phone"
    why_human: "Whether GNet's location service accepts the token of our login and our wire format (four keys, server time in UTC with Z) is unknown until one real call; the script has only met a fake curl"
  - test: "Before the switch: read the Upstash plan and this month's usage and the Vercel plan (owner page section 7)"
    expected: "Room for about 840 commands per partner trip; the fail-closed logins are not put at risk"
    why_human: "External accounts"
  - test: "Switch on: set GNET_POSITION_SHARING to on in Vercel Production and redeploy; on the test trip read the request log and the function log"
    expected: "The first position is answered 200, not 408 or 413; no line starting [gnet-position-info]; no coordinate in any line starting [driver/position], [gnet/position], [gnet/exchange-log]"
    why_human: "Whether the platform hands the body on within 1000 bytes and 2 seconds, and the real database codes, cannot be seen from tests"
  - test: "Phone checks 1 to 10 and 13 to 19 of 101-OWNER-ACTIONS.md section 8 on iOS Safari, the installed iOS app and Android Chrome: prompt after 'On my way' and on opening a trip already on its way; refuse and allow again; screen stays awake; navigation app and return; standing car; battery; approximate location only; refusal that stays 'Location is off'; return before the first position; long absence; the amber 'waiting' sentence; a site booking never asks"
    expected: "As written in each row; the trip steps work in every state"
    why_human: "No phone and no browser has run the hook: watchPosition, the wake lock, visibility changes and the permission prompt were mocked"
  - test: "Live trip with sharing on: Check B during EN_ROUTE and ON_LOCATION, then 'Passenger on board', then the exchange log of the booking, while status pushes keep going"
    expected: "Positions at GNet with gaps under two minutes; the count stops after 'Passenger on board' and a --read-only run shows no newer timestamp; at most two position rows in the exchange log with latitude and longitude masked; status delivery unaffected and at most one GNet sign-in in 15 minutes caused by positions"
    why_human: "Success criteria 1 and 2 against the real GNet service"
  - test: "Admin screens in a browser: the 'Driver position' line at the end of 'GNet status delivery' (checks 11, item 35, items 23 and 24) and the chip 'No position' on a narrow board column (check 12); a screen reader on the driver's line (check 14); the empty region adds no gap at 360 px (check 15)"
    expected: "Wrapping, spacing and amber tone are right; a driver put on a running trip reads 'waiting for the first position' for two minutes; after a refused token the newest failure code is shown; the first sentence is spoken"
    why_human: "No screen of this phase has been rendered by a browser"
  - test: "Owner decisions (all provisional): confirm or overrule the choices of 101-OWNER-ACTIONS.md sections 2A to 2D, the sentences of section 3 and the six known limits of section 2E. Two of them touch the wording of the contract: 2E a (a position accepted just before can reach GNet up to about 11 seconds after 'Passenger on board', a cancel or a close) and the choice of 2D not to refuse a request without a declared length (no 411)"
    expected: "A yes or an overrule for each; if 2E a is overruled, a second gate question before every send is planned"
    why_human: "The owner was not consulted; the orchestrator decided with the recommended options"
  - test: "Legal check of the drivers' contract or privacy notice (section 9) and sending the GNet support e-mail with questions 5 to 10 (section 5)"
    expected: "Passing a driver's position to GNet is covered; GNet says what FI-17 measures and whether the one-per-second limit counts per account"
    why_human: "Not engineering work; external party"
  - test: "Robot check FI-17 (Phase 102) with the test driver's trip screen open and Location allowed"
    expected: "FI-17 Pass"
    why_human: "External service; belongs to Phase 102"
audit_acknowledged:
  milestone: v6.0
  at: 2026-12-25
  status: human_needed
---

# Phase 101: Driver GPS to GNet Verification Report

**Phase Goal:** GNet follows the chauffeur's position from the moment the trip is EN_ROUTE until the passenger is on board.
**Verified:** 2026-12-23T02:33:31Z
**Status:** human_needed
**Re-verification:** No (initial verification)
**Checked at:** branch `docs/97-context`, head `3daedfe6` (local only)

## Summary

No code gap was found. Every piece of the minimal design (D-01) exists, is substantive and is wired end to end, and each of the 21 "Fix now" rows of the review disposition is in the code. The status is not `passed` because the goal itself, a position reaching GNet, has never been observed: plan 101-11 is open by the owner's hold, the SQL that takes the whole window decision has never been run, no request was ever sent to GNet, and no phone or browser has opened a screen of this phase. Three truths are therefore present and wired but not proven by behaviour; eleven human checks are listed.

## Facts taken as given

These were stated by the orchestrator and are not disputed or changed here.

- Plan 101-11 (live apply of migration 123) is ON HOLD by the owner's standing instruction. Migrations 116, 117, 121, 122 and 123 are files only and have never been executed by any database. No smoke was run. This is an owner item, not a code gap.
- Nothing was deployed or pushed. No request was ever sent to GNet. Nothing was opened in a browser or on a phone. Every owner choice is provisional. These are human-verification items.
- Orchestrator's full run on this head: `npx tsc --noEmit` 25 errors (the baseline, all in `tests/`); full vitest 23,272 passed, with only the known base failures (`tests/BookingsTable.test.tsx` 2, `tests/email-policy-block.test.ts` 3, `tests/webhooks-stripe-payments.test.ts` 3, `tests/booking-status-migration.test.ts` fails to load) and the load-flaky files (quote-builder, sitemap, seo-volume-pages, tour-sitemap).

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC1: position reaches GNet from EN_ROUTE until PASSENGER_ON_BOARD, at most once per second, no gap over two minutes while the trip is open (FI-17) | PRESENT_BEHAVIOR_UNVERIFIED | Chain is complete (trace below). Pace: phone 30 to 33 s (`useDriverPosition.ts:413`), 10 s floor per assignment (`123_driver_position.sql:184-193`), one account slot per second taken right before every request (`gnet-position.ts:329-334, 342`). Proven against doubles only; GNet never called. FI-17 itself is Phase 102 |
| 2 | SC2: nothing before EN_ROUTE, nothing after PASSENGER_ON_BOARD, cancel, reject or close | PRESENT_BEHAVIOR_UNVERIFIED | One SQL gate decides (`123_driver_position.sql:133-181`): source gnet, exactly one open GNet record, status en_route or on_location, no later ledger code in any state, EN_ROUTE delivered. Never executed. Known residual: see "Owner decision on SC2" |
| 3 | SC3: the driver sees a clear prompt when the phone cannot give a position, the steps keep working, dispatch sees whether positions arrive | VERIFIED (code and tests; devices pending) | Seven sentences (`PositionStatusLine.tsx:10-21`), hook states for refusal, no fix, coarse fixes, hidden page, lost connection, wait (`useDriverPosition.ts`), steps never wait (`driver-position-line.test.tsx:727`), office line and chip (`GnetPositionLine.tsx`, `BoardCard.tsx:296`) |
| 4 | Database side: gate and outcome function behave as specified (pacing, window closed for good, first-of-kind, newest code, pause not extended) | PRESENT_BEHAVIOR_UNVERIFIED | Present in `123_driver_position.sql`; read through below; `tests/migration-123.test.ts` is a text test; the 37-step smoke was never run |
| 5 | Route `POST /api/driver/trip/[token]/position`: guards, one SQL decision, one-word answers, fails open towards the driver, relay only after the answer (D-14..D-19) | VERIFIED | `route.ts:161-224`; `tests/driver-trip-position.test.ts` (order of guards, 429 on its own key, limiter and database budgets, capped body, one relay per accepted position, none for a state report) |
| 6 | Sender: four wire keys, `token` header, https only, slot before every request, sign-in only behind the account guard, 401 rules, no redirect followed, ends within 8 s, never throws (D-19..D-24, A-01, A-05, A-15) | VERIFIED | `gnet-position.ts:264-364`; `tests/gnet-position.test.ts` runs the real token module with `fetch` as the only double (sign-in count, guard order, slot order, deadline) |
| 7 | Relay: outcome stored as a code; a masked exchange-log row only for the first delivery and the first refusal (D-26, D-29, A-07) | VERIFIED | `gnet-position.ts:372-433` calls `driver_position_result` then `recordPositionExchange`; relay cases of `tests/gnet-position.test.ts`. "At most two per assignment" rests on row 4 |
| 8 | No coordinate is stored, logged or shown anywhere (D-26, D-27) | VERIFIED | Coordinate trace below |
| 9 | Phone hook: one watch, foreground only, 30 s pace, fresh fix for a standing car, wake lock, clean stop, state reports (D-02..D-08, D-28, A-06) | VERIFIED (mocked geolocation) | `useDriverPosition.ts`; `tests/use-driver-position.test.tsx` (fake timers, visibility and wake-lock doubles) |
| 10 | Trip screen: hook, line and dialog notice only on a partner trip with the switch on; sharing follows the answer to a step (D-02, D-05, D-07, D-09) | VERIFIED | `TripScreenForToken.tsx:331`, `TripScreen.tsx:276-280, 930, 1058`, `ConfirmStepDialog.tsx:230-243`; `tests/driver-position-line.test.tsx:256-720` |
| 11 | Switch off (D-25, A-11): no difference for driver or office | VERIFIED | Switch-off trace below |
| 12 | Before migration 123 is live nothing breaks (A-09, D-35) | VERIFIED (against doubles) | Pre-migration trace below |
| 13 | Dispatch data computed at read time: arriving, none for N min, not shared, waiting, not started, ended, could not be read (D-30, D-31) | VERIFIED | `gnet-position-info.ts:103-195`, attached in `gnet-booking-info.ts:186-212` for both list routes; `tests/gnet-position-info.test.ts` |
| 14 | Exchange log knows `position_push`; its row builder has no field for a coordinate; GNet's answer goes through a keep-list (D-29) | VERIFIED | `gnet-exchange-log.ts:562-646`, `gnet-exchange-writer.ts:156-161`; `tests/gnet-exchange-log.test.ts`, `tests/gnet-exchange-writer.test.ts` |
| 15 | Owner script: typed word, one sign-in, one fixed public point, read-back, named verdicts, no secret and no coordinate printed (A-12) | VERIFIED (fake curl) | `scripts/gnet-position-check.sh` (`bash -n` clean); `tests/gnet-position-check-script.test.ts` |
| 16 | Every "Fix now" row of 101-REVIEW-DISPOSITION.md is fixed and pinned | VERIFIED | Table below; two notes (S-WR-01, S-IN-04) |
| 17 | Owner documents: every provisional choice, every sentence, deploy-day order, phone checks; the hold file says NOT APPLIED and marks nothing as run | VERIFIED | `101-OWNER-ACTIONS.md` sections 1 to 10 and "Deferred to deploy day"; `101-11-LIVE-APPLY.md` `decision=hold` |

**Score:** 14/17 verified (3 present, behavior-unverified)

### Deferred Items

| # | Item | Addressed In | Evidence |
|---|------|--------------|----------|
| 1 | SC1, last clause: robot FI-17 Pass | Phase 102 | Success criterion 2 of Phase 102 names FI-17 among the items the re-run must clear |

### (a) Achieved in code

Rows 3 and 5 to 17. Read in the files and confirmed by a run of 16 test files from the pinned root (1,791 tests, all passed): the eight new files of the phase plus `gnet-exchange-log`, `gnet-exchange-writer`, `gnet-token`, `driver-trip-test-mark`, `gnet-push-status-block`, `rate-limit`, `migration-122` and `migration-redefinition-guard`.

### (b) Needs a human

Rows 1, 2 and 4, and the device and browser side of rows 3, 9, 10 and 13. The exact checks are in `human_verification`.

### (c) Code gaps

None.

## End-to-end wiring

| Step | From | To | Status | Evidence |
|------|------|----|--------|----------|
| 1 | Server loader | Trip screen prop | WIRED | `TripScreenForToken.tsx:331` sets `positionSharing` only for `booking_source === 'gnet'` and `isGnetPositionEnabled()`; token link and cabinet both render through this loader |
| 2 | Trip screen | Hook, line, dialog | WIRED | `TripScreen.tsx:276-280` (`useDriverPosition`), `:930` (`PositionStatusLine`), `:1058` (`positionNotice` on the en_route step) |
| 3 | Hook | Route | WIRED | `useDriverPosition.ts:339` posts `{lat, lng, accuracy, ageMs}` or `{state}` to `/api/driver/trip/${token}/position`; the body passes `positionBodySchema` of the shared rules module; the path is under the CSRF prefix `/api/driver/trip` (`middleware.ts:18`) |
| 4 | Route | SQL gate | WIRED | `route.ts:111-113` `rpc('driver_position_report', {p_trip_token, p_kind})`, the signature of `123_driver_position.sql:80` |
| 5 | Gate answer | Relay | WIRED | `route.ts:199-217`: only an accepted position with three non-empty ids schedules `relayPosition` in `after()`, with the server time of arrival and `renew_allowed` |
| 6 | Relay | GNet sender | WIRED | `gnet-position.ts:412` `sendPosition`; one POST to `{base}/saveGPScache` with `redirect: 'manual'` (`:269-277`) |
| 7 | Sender result | Outcome | WIRED | `gnet-position.ts:389-391` `rpc('driver_position_result', {p_assignment_id, p_delivered, p_error})`, the signature of `123_driver_position.sql:230` |
| 8 | Outcome | Exchange-log row | WIRED | `gnet-position.ts:419-428` on first-of-kind with an HTTP status; kind `position_push` passes the column pattern of migration 107 |
| 9 | Delivery facts | Office summary | WIRED | `gnet-position-info.ts:18-20` selects only columns migration 123 adds plus existing ones; `gnet-booking-info.ts:191-208` sets `gnet.position`; called by `app/api/admin/bookings/route.ts:356` and `.../dispatch/route.ts:107` |
| 10 | Summary | Booking view line and board chip | WIRED | `GnetPushBlock.tsx:370`, `BoardCard.tsx:296-297` |

`verify.artifacts`: 54/56. `verify.key-links`: 38/44. The two artifact misses are the pattern `Length required` of plan 101-17 (the 411 answer was dropped by an orchestrator decision, see the S-WR-01 note). Of the six link misses, four name a database function as `from:` (plans 101-01, 101-02, 101-15) and two carry a pattern the tool cannot use (101-11, 101-17). Each was checked by hand: steps 4 and 7 above, the gate's read of `gnet_status_pushes` (`123_driver_position.sql:156-181`), the hold file's reference to `100-26-LIVE-APPLY.md`, and the hook reading every answer that is not 200, 400 or 5xx as a skipped send (`useDriverPosition.ts:94-103`).

## Switch-off path

With `GNET_POSITION_SHARING` anything but `on`:

- Driver: the loader passes no `positionSharing` key, so the hook's effect returns at once and touches no browser API (`useDriverPosition.ts:115, 123`), `PositionStatusLine` renders nothing (`:82`), the dialog has no notice. Pinned by `driver-position-line.test.tsx:264, 318, 400`.
- Route: answers `200 {status: unavailable}` after the declared-length check and before the limiter, the token, the body and the database (`route.ts:167-170`). Pinned by `driver-trip-position.test.ts:325, 523`.
- Office: `attachGnetInfo` skips the whole block (`gnet-booking-info.ts:186`), so no `gnet.position`, no line, no chip, no extra read. Pinned by `gnet-position-info.test.ts:187`, `gnet-position-line.test.tsx:96, 414`.
- The new exchange kind only labels rows that exist; nothing new appears in the admin.

## Pre-migration path

- No existing select names a `gps_` column: the only place under `app/`, `lib/` and `components/` is `gnet-position-info.ts:18-20` (grep).
- Switch on, 123 not live: the route maps `PGRST202` and `42883` to `unavailable` (`route.ts:47, 125`), and the hook then stops for that token (`useDriverPosition.ts:209-216`). The office read fails as a whole, logs one code and the line reads "could not be read", never "none" (`gnet-position-info.ts:202-217, 245`). Pinned by `driver-trip-position.test.ts:635`, `gnet-position-info.test.ts:528, 706`.
- Switch off: nothing of the above runs, so the code is safe before or after the apply.
- The real error codes of the live database are a deploy-day check.

## Coordinate trace

- SQL: neither function has a coordinate or time parameter; the ten columns are timestamps, one counter and two code texts under CHECKs (`123_driver_position.sql:36-61, 80, 230`). No latitude or longitude name occurs in the migration or the smoke (grep).
- Route: answers are one word; log lines are a tag and a code (`route.ts:127, 157, 203, 219`).
- Relay and sender: two log lines with a code and the booking id (`gnet-position.ts:416-417`); the sender writes none; the token is taken out of GNet's answer text.
- Exchange log: `PositionExchangeInput` has no field for a coordinate; the stored request body is rebuilt with both coordinates as the marker; GNet's answer keeps only `status` and a cleaned `error` with every decimal number replaced (`gnet-exchange-log.ts:562-646`).
- Phone: the fix lives in a ref, is dropped on every stop, and the hook returns the state only (`useDriverPosition.ts:117, 205, 486`); no console call in the hook.
- Screens: fixed sentences, times, counts and our own failure codes; the office payload type has no coordinate (`gnet-position-info.ts:34-48`).
- Owner script: sends one fixed public point; prints no latitude or longitude of the read-back.

## Review findings: the "Fix now" rows

All 27 findings of the two reviews are in the disposition (22 findings in 21 "Fix now" rows, 5 accepted). Each "Fix now" row was checked in the code and in a test.

| Finding | In the code | Pinned by |
|---------|-------------|-----------|
| C-CR-01 | `useDriverPosition.ts:291-300` (60 s start timer), `:375` (held fix too old) | `use-driver-position.test.tsx:445, 474, 498` |
| C-WR-01 | `:356-364, 427-430, 451` (report kept and sent again) | `:1344-1481` |
| C-WR-02 | `:384-387` | `:1699-1790` |
| C-WR-03 | `:397-408`; sentence `PositionStatusLine.tsx:19-20` | `:1495-1684`; `driver-position-line.test.tsx:441` |
| C-WR-04 | `gnet-position-info.ts:188-194` (assignment `created_at`) | `gnet-position-info.test.ts:223, 424` |
| C-WR-05 | `gnet-position-info.ts:178-181` (phone state alone) | `gnet-position-info.test.ts:209, 470` |
| C-WR-06 | `useDriverPosition.ts:160, 281, 315, 323, 458` | `:679-728, 1061` |
| C-IN-01 | `:467` | `:748, 760, 773` |
| C-IN-02 | `:119, 123, 211` (stop kept per token) | `:1811-1848` |
| C-IN-05 | `GnetPushBlock.tsx:122-123` | `gnet-position-line.test.tsx:128-165` (two `@ts-expect-error`) |
| C-IN-07 | `PositionStatusLine.tsx:81-98` (region mounted empty) | `driver-position-line.test.tsx:351-400, 459, 478` |
| C-IN-09 | tests only | `use-driver-position.test.tsx:1815, 1875` |
| S-WR-01 | `route.ts:76-102, 178-181` (counted read, 413 and 408) | `driver-trip-position.test.ts:435-532` |
| S-WR-02 | `gnet-position.ts:329-334` (slot last before the request), `:342` (repeat takes its own) | `gnet-position.test.ts:868, 957, 990, 1030-1077` |
| S-WR-03, S-WR-04, C-IN-06 | `123_driver_position.sql:46, 201, 271-277` | `migration-123.test.ts:171, 216, 402, 410` (text); smoke step `pause_not_extended` (not run); office side `gnet-position-info.test.ts:583` |
| S-WR-05 | `gnet-position.ts:258, 275, 279` | `gnet-position.test.ts:302, 599, 1133-1136, 1198, 1395` |
| S-IN-03 | `route.ts:141, 202-205` | `driver-trip-position.test.ts:609-623` |
| S-IN-04 | `101-02-smoke-123.sql:579-583` (raises unless the status is `on_board`) | the smoke itself; no vitest file reads the smoke |
| S-IN-05 | script header lines 20-25; refusals never repeat the argument | `gnet-position-check-script.test.ts:293-368, 684` |
| S-IN-06 | script line 178 (blank in any case), line 186 (OK in any case) | `gnet-position-check-script.test.ts:429, 557` |

Notes:

- **S-WR-01.** The disposition says "Require the header (411)". The code does not answer 411: a request without a declared length is read under the same counter (`route.ts:28-30`). This was an orchestrator decision during 101-17 (the platform may not hand the header on), recorded in `101-17-SUMMARY.md`, in the roadmap line of 101-17 and on the owner page (section 2D, with the alternative). The defect the finding names, a body that escapes the cap, is closed and tested. The disposition row and must-have 1 of `101-17-PLAN.md` still carry the old wording.
- **S-IN-04.** The fix is in the smoke, which is the test of this row. Nothing guards the smoke text, and it has never run.
- **SQL rows.** S-WR-03, S-WR-04 and C-IN-06 are pinned by text comparison only until the smoke runs.

## Owner decision on SC2

SC2 says nothing is sent after PASSENGER_ON_BOARD. The gate is asked once, when the position arrives; the request to GNet starts at most 4 seconds later (`gnet-position.ts:327-334`) and the one repeat after a refused token within the 8 second deadline (`:339-343`), both after the phone was answered (`route.ts:207`). A position accepted just before "Passenger on board", a cancel or a close can therefore reach GNet a few seconds after it (about 11 at most). The review raised it (S-IN-01); the disposition accepted it without a change, and D-13 already describes this design. It is on the owner page as limit 2E a. The owner has not confirmed it.

**This looks intentional.** To accept this deviation, add to this file's frontmatter:

```yaml
overrides:
  - must_have: "Nothing is sent before EN_ROUTE or after PASSENGER_ON_BOARD, and nothing after cancel, reject or close"
    reason: "A position accepted inside the window may reach GNet up to about 11 seconds after the window closed (S-IN-01); a second gate call per send would double the database cost"
    accepted_by: "{owner}"
    accepted_at: "{ISO timestamp}"
```

The override does not replace the smoke and the live check: row 2 stays unproven until both ran.

## SQL reading (the only possible check)

`123_driver_position.sql` was read against the schema files it depends on.

- Columns it reads exist: `driver_assignments.trip_token` (060), `released_at` (113), `bookings.driver_id` (041), `gnet_bookings.exchange_closed_at` and `gnet_status_pushes.code / kind / state` with the values `status` and `delivered` (111). The identity rule is the one of migration 115.
- Order of checks matches the header: bad_kind, not_driver, not_gnet, exchange_closed, outside_window, later_planned, noted, en_route_pending, paced, accepted.
- `v_rows <> 1 OR v_closed` refuses zero and several GNet rows (A-10). The later-code check has no condition on the row state (D-11). The pacing is one conditional UPDATE (D-17). `renew_allowed` reads `gps_renew_paused_until` only.
- The outcome function reads both first stamps under `FOR UPDATE`, stores the newest code, starts the pause only when none runs, and counts only `http_4xx` of a failed send as a refusal.
- Both functions: SECURITY DEFINER, empty search path, 1 second lock timeout, revoked from PUBLIC, anon and authenticated, granted to service_role.
- No syntax problem was seen. A reading is not a parse: the smoke (37 tokens, 54 failure raises, rolled back by its final raise) is the proof, on apply day.

## Requirements Coverage

| Requirement | Source plans | Status | Evidence |
|-------------|--------------|--------|----------|
| STAT-08 | 101-01 to 101-10, 101-12 to 101-23 (101-11 open) | NEEDS HUMAN | Code and SQL present and wired; live behaviour rows 1, 2 and 4 |

No orphaned requirement. STAT-08 stays "Pending" in REQUIREMENTS.md, which is correct until the apply, Check A and the robot run.

## Behavioral Spot-Checks and Test Quality

| Check | Command | Result | Status |
|-------|---------|--------|--------|
| Phase test files | `npx vitest run` on 16 files | 16 files, 1,791 tests passed | PASS |
| Type check | `npx tsc --noEmit` | errors in `tests/` only, none in a file of this phase | PASS |
| Lint | `npx eslint --quiet` on 13 changed source files | no finding | PASS |
| Script syntax | `bash -n scripts/gnet-position-check.sh` | clean | PASS |
| Smoke 123, owner script against GNet, any screen | not run | no database, no GNet call, no browser | SKIP (human) |

| Test file | Active | Skipped | Circular | Assertion level | Verdict |
|-----------|--------|---------|----------|-----------------|---------|
| `use-driver-position.test.tsx` | all | 0 | no | behavioral (fake timers, geolocation double) | sound; real browsers pending |
| `gnet-position.test.ts` | all | 0 | no | behavioral (real token module, `fetch` double) | sound |
| `driver-trip-position.test.ts` | all | 0 | no | value and behavioral | sound |
| `gnet-position-info.test.ts`, `gnet-position-line.test.tsx`, `driver-position-line.test.tsx` | all | 0 | no | value | sound |
| `gnet-position-check-script.test.ts` | all | 0 | no | behavioral (fake curl) | sound; GNet's real answers unknown |
| `migration-123.test.ts` | all | 0 | no | text of the SQL file | proves the text, not the behaviour |

**Disabled tests on the requirement:** 0. **Circular patterns:** 0. **Insufficient assertions:** `migration-123.test.ts` by its nature (row 4).

No probe script is declared for this phase.

## Anti-Patterns and Observations

No `TBD`, `FIXME`, `XXX`, `TODO` or `HACK` in any file the phase changed. No stub, no empty handler, no hard-coded price.

| Where | Observation | Severity |
|-------|-------------|----------|
| `101-REVIEW-DISPOSITION.md` row S-WR-01, `101-17-PLAN.md` must-have 1 | Still say "411"; the code, the roadmap and the owner page say the request is read under the cap | Info (documents) |
| `101-11-LIVE-APPLY.md:24-25` | Says plan 101-11 still speaks of thirty-six smoke tokens; the plan was corrected by the last commit | Info (documents) |
| `101-VALIDATION.md` | Still `status: draft`, `nyquist_compliant: false` | Info |
| `gnet-position.ts:240-244, 315` | While the account sign-in guard is taken and the token cache is empty, positions are dropped for up to 15 minutes. Deliberate (A-15, protects status delivery); a gap over two minutes is possible in that case | Info, on the owner page |
| `useDriverPosition.ts:388-395` | "Sharing your position with the partner" follows our server's answer, not GNet's; a refusal by GNet shows only in the office line after two minutes | Info, accepted (C-IN-08), owner copy |

## Items for the owner (provisional, not gaps)

- The eight choices of 101-CONTEXT.md (D-01, D-03, D-09, D-12, D-26, D-29, D-31, D-25) and the addendum A-01 to A-15.
- The choices taken while planning, building and after the review (owner page 2C, 2D) and the six known limits (2E a to f).
- Every sentence on a screen (owner page section 3), the new "waiting" sentence among them.
- The question about a sentence of its own for Precise Location.

## Decision Coverage

All 36 trackable CONTEXT.md decisions are honored by shipped artifacts (36/36).

## Human Verification Required

See `human_verification` in the frontmatter: (1) apply day and both smokes, (2) deploy with the switch off, (3) Check A, (4) Upstash and Vercel, (5) switch on and the logs, (6) phone checks, (7) live trip for SC1 and SC2, (8) admin screens and screen reader, (9) owner decisions, (10) legal check and the GNet e-mail, (11) robot FI-17 in Phase 102.

## Gaps Summary

There is no code gap. What stands between this phase and its goal is outside the code: the owner's hold on the migrations, one real call to GNet's location service, a deploy, and a phone.

---

_Verified: 2026-12-23T02:33:31Z_
_Verifier: Claude (gsd-verifier)_
