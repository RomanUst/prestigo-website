---
phase: 95-reliable-intake-partner-mapping
verified: 2026-12-15T20:12:36Z
status: passed
score: 5/5 must-haves verified
covered_files:
  - .planning/phases/95-reliable-intake-partner-mapping/95-01-PLAN.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-01-SUMMARY.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-02-PLAN.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-02-SUMMARY.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-03-PLAN.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-03-SUMMARY.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-04-PLAN.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-04-SUMMARY.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-05-PLAN.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-05-SUMMARY.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-06-PLAN.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-06-SUMMARY.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-07-PLAN.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-07-SUMMARY.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-08-PLAN.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-08-SUMMARY.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-09-PLAN.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-09-SUMMARY.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-10-PLAN.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-10-SUMMARY.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-11-PLAN.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-11-SUMMARY.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-12-PLAN.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-12-SUMMARY.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-13-PLAN.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-13-SUMMARY.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-14-PLAN.md
  - .planning/phases/95-reliable-intake-partner-mapping/95-14-SUMMARY.md
  - "app/(internal)/admin/(dashboard)/gnet/layout.tsx"
  - "app/(internal)/admin/(dashboard)/gnet/page.tsx"
  - "app/(internal)/admin/(dashboard)/gnet/partners/page.tsx"
  - "app/(internal)/admin/(dashboard)/gnet/vehicle-types/page.tsx"
  - app/api/admin/bookings/dispatch/route.ts
  - app/api/admin/bookings/route.ts
  - "app/api/admin/gnet/partners/[id]/route.ts"
  - app/api/admin/gnet/partners/route.ts
  - "app/api/admin/gnet/vehicle-types/[type]/route.ts"
  - app/api/admin/gnet/vehicle-types/route.ts
  - app/api/gnet/farmin/route.ts
  - components/admin/AdminSidebar.tsx
  - components/admin/BookingDetailPanel.tsx
  - components/admin/BookingsTable.tsx
  - components/admin/TripEditPanel.tsx
  - components/admin/bookingTypes.ts
  - components/admin/dispatch/BoardCard.tsx
  - components/admin/gnet/GnetBookingBits.tsx
  - components/admin/gnet/GnetPartnerForm.tsx
  - components/admin/gnet/GnetPartnersPanel.tsx
  - components/admin/gnet/GnetRemoveMappingDialog.tsx
  - components/admin/gnet/GnetTabs.tsx
  - components/admin/gnet/GnetVehicleTypeForm.tsx
  - components/admin/gnet/GnetVehicleTypesPanel.tsx
  - components/admin/useBookingMoves.tsx
  - lib/booking-status-service.ts
  - lib/data/airport-timezones.ts
  - lib/driver-trip-step.ts
  - lib/email.ts
  - lib/gnet-admin-schemas.ts
  - lib/gnet-booking-info.ts
  - lib/gnet-geo.ts
  - lib/gnet-intake.ts
  - lib/gnet-location.ts
  - lib/gnet-pickup-timezone.ts
  - lib/gnet-price-deliver.ts
  - lib/gnet-push.ts
  - lib/gnet-vehicle-types.ts
  - lib/lead-sync.ts
  - lib/outbox-labels.ts
  - lib/outbox.ts
  - package-lock.json
  - package.json
  - scripts/gen-airport-timezones.mjs
  - scripts/gnet-farmin-latency-check.sh
  - supabase/migrations/104_gnet_partners_vehicle_types.sql
  - supabase/migrations/105_gnet_intake.sql
  - supabase/migrations/106_gnet_reservation_content.sql
  - supabase/migrations/107_gnet_fleet_exchange_log.sql
  - supabase/migrations/108_gnet_intake_review_fixes.sql
  - tests/AdminSidebar.test.tsx
  - tests/BookingsTable.test.tsx
  - tests/admin-bookings-dispatch.test.ts
  - tests/admin-gnet-partners-page.test.tsx
  - tests/admin-gnet-partners.test.ts
  - tests/admin-gnet-vehicle-types-page.test.tsx
  - tests/admin-gnet-vehicle-types.test.ts
  - tests/booking-detail-panel.test.tsx
  - tests/booking-status-service.test.ts
  - tests/dispatch-board.test.tsx
  - tests/gnet-booking-info.test.ts
  - tests/gnet-booking-vehicle-line.test.tsx
  - tests/gnet-data-model-migration.test.ts
  - tests/gnet-farmin-latency-script.test.ts
  - tests/gnet-farmin.test.ts
  - tests/gnet-geo.test.ts
  - tests/gnet-intake-migration.test.ts
  - tests/gnet-new-partner-email.test.ts
  - tests/gnet-pickup-timezone.test.ts
  - tests/gnet-pickup-tz-confinement.test.ts
  - tests/gnet-price-deliver.test.ts
  - tests/gnet-status-push.test.ts
  - tests/gnet-vehicle-types.test.ts
  - tests/infra-vps-isolation-guard.test.ts
  - tests/outbox.test.ts
  - tests/use-booking-moves.test.tsx
covered_digest: "v2:sha256:45ffe63854053fa4edb93a83bca98c27175ff486ba921500d9fb429c91d14121"
behavior_unverified: 1
overrides_applied: 1
overrides:
  - item: "Human verification items 3 (GNet reaction to a 503), 6 (two simultaneous NEWs) and the uncovered parts of item 5 (New partner chip, price marker, 375 px)"
    decision: "Deferred, phase closed"
    by: owner
    date: 2026-12-16
    reason: "Production UAT passed for latency, the robot's full lifecycle and both refusal cases, the backfill and the admin pages; the remaining items need an unseen partner account, GNet support or the owner's credentials and are carried in 95-UAT.md under Deferred"
human_verification_results:
  verified: 2026-12-16
  latency: "pass - GET 0.16 s, POST probes 0.34 / 0.18 / 0.37 s, all HTTP 200 (warm function; first call after idle 1.27 s)"
  robot: "pass - Full lifecycle Completed, 8/8 steps, price 76.00 EUR; Past pickup and Unsupported vehicle type refused (owner-reported green, no booking created)"
  backfill: "pass - 0 of 25 gnet_bookings without partner; nothing to re-run"
  browser: "pass for the covered parts - both GNet admin pages in both themes, mapping add / edit / remove, list, detail and dispatch board"
re_verification:
  previous_status: human_needed
  previous_score: 4/5
  previous_verified: 2026-12-15T00:30:00Z
  commits_since: [2ee3a1a6, 5551ec11]
  migrations_since: [108_gnet_intake_review_fixes]
  gaps_closed:
    - "Prior warning CR-01: an UPDATE is never answered success without being applied (fixed 2ee3a1a6)"
    - "Prior warning WR-02: QUOTE budget no longer has a 400 ms floor (fixed 2ee3a1a6)"
    - "Prior warning WR-07: every price-job failure respects the five-attempt cap, give-up marks the booking first (fixed 5551ec11)"
    - "Prior warning WR-06: reservation number unique per partner (migration 108, live 2026-12-15)"
    - "Prior human item 5: owner disposition of CR-01, WR-01, WR-02 is recorded in 95-REVIEW-DISPOSITION.md"
  gaps_remaining: []
  regressions: []
decision_coverage:
  honored: 17
  total: 17
  not_honored: []
behavior_unverified_items:
  - truth: "The endpoint answers GNet in under 3 seconds every time, including the first request after a deploy and when Google's distance service is slow or down (SC2)"
    test: "After PR #180 is deployed, run `bash scripts/gnet-farmin-latency-check.sh` in the Terminal panel; then read the GNet Integration Robot FI-1 result"
    expected: "GET and the three probe POSTs each answer HTTP 200 in under 3.0 s (the first call is the cold start), exit status 0; robot FI-1 Pass with no timeout"
    why_human: "The new route is not deployed. Tests prove NEW, UPDATE and CANCEL make no Google call and that QUOTE is bounded, but the elapsed time of a cold function (it statically loads tz-lookup, the airport table and the pricing engine) can only be measured on production"
human_verification:
  - test: "Post-deploy latency: run `bash scripts/gnet-farmin-latency-check.sh` right after PR #180 is deployed (owner, Terminal panel; prompts for the webhook key and secret, creates no booking)"
    expected: "Four calls (GET + 3 probe POSTs) all HTTP 200 and under 3.0 s, exit status 0, the first call after the deploy included"
    why_human: "Needs the deployed function and the production credentials; this is the only measurement behind SC2 and RECV-02"
  - test: "GNet Integration Robot run against the deployed route"
    expected: "FI-1, FI-2, FI-3, FI-6, FI-26, FI-27 and FI-30 Pass (FI-4, FI-5 belong to Phase 96, FI-8 is graded in Phase 102). A first NEW from an unseen account number produces exactly one 'New GNet partner account' email to MANAGER_EMAIL. Watch one changed behaviour: a NEW repeated onto a booking that is already cancelled or finished is now refused with 'Reservation is cancelled or already finished' (WR-03); no robot scenario should expect success there"
    why_human: "The robot is GNet's own grader and runs against production only; the email needs MANAGER_EMAIL in the Vercel production environment"
  - test: "WR-04: confirm how GNet treats an HTTP 503 from Farm In (GNet documentation or support, and the robot log if a 503 ever appears)"
    expected: "GNet retries a 5xx, or at least does not record the reservation as refused, and the robot does not penalise it. If GNet treats 503 as a final failure with no retry, or the robot fails on it, the decision between 503 and the former 200 refusal has to be taken again for app/api/gnet/farmin/route.ts:138-140 (infraFailure)"
    why_human: "External system behaviour; nothing in the repository can show it, and a 503 cannot be provoked on production without breaking the database"
  - test: "Post-deploy backfill re-run: run the six idempotent backfill statements of migration 104 section 5 once more (by hand through the Supabase MCP or as migration 109; number 108 is taken), then `select count(*) from gnet_bookings where partner_id is null`"
    expected: "count = 0: every GNet booking the old route accepted between the 2026-12-14 apply and the deploy has its partner, requested type, pickup zone and price state"
    why_human: "Production database write; nothing in the repository runs it (review IN-05, still open)"
  - test: "Browser pass as admin over /admin/gnet/partners, /admin/gnet/vehicle-types, the bookings list, a GNet booking detail and the dispatch board, in both themes, at 375 px and 1280 px"
    expected: "Tabs, Add partner, Edit, Mark reviewed and the add / edit / remove mapping dialogs work; a GNet booking shows 'Requested: X -> Dispatched: Class' with the Substitution chip when it applies, the Partner row with the New partner chip, and 'Calculating...' / 'Price not calculated' instead of '0 CZK'. At 375 px the list row's chip stack wraps instead of clipping the row; at 1280 px the 'Price not calculated' chip is not clipped in the amount column"
    why_human: "Visual and layout behaviour. The two layout statements are plan truths tagged verification: backstop (95-11) and jsdom cannot measure them"
    reason: insufficient_spec
  - test: "Concurrency edge (plan 95-01, tagged verification: backstop): after the deploy send the same NEW twice at the same moment (two terminals, one test transaction id, far-future pickup), then CANCEL it"
    expected: "Both replies carry the same reservationId, the admin shows exactly one booking, and the CANCEL finds it"
    why_human: "No test runs two real database sessions against the advisory lock. The recorded live smokes (SMOKE_OK_105, SMOKE_OK_108) run in one session and prove the sequential replay only. Structure supports the claim (lock taken before the select in gnet_intake_new and gnet_find_booking, plus the UNIQUE on transaction_id as a second barrier), but structure is not evidence for a backstop truth"
    reason: insufficient_spec
warnings:
  - id: WR-01-residual
    summary: "A booking the office already confirmed keeps its old amount while an UPDATE is re-priced, and the re-price job then overwrites the amount of a confirmed booking with no on-screen marker"
    where: "app/api/gnet/farmin/route.ts:520-533, supabase/migrations/105_gnet_intake.sql:220-230"
    classification: "not a goal gap; recorded as partly fixed in 95-REVIEW-DISPOSITION.md; the UPDATE rework is Phase 99"
  - id: DB-UNBOUNDED
    summary: "Supabase reads and the intake RPC in the webhook have no timeout of their own; a stalled database (as on 2026-12-13/14) makes a NEW, UPDATE or CANCEL exceed 3 s"
    where: "app/api/gnet/farmin/route.ts:295, 361-364, 599; lib/gnet-intake.ts:25-29, 85, 170"
    classification: "not a goal gap: SC2 names the cold start and Google, both handled; worth a bound before certification"
  - id: DATE-DRIFT-TEST
    summary: "Two Phase 88 tests in tests/BookingsTable.test.tsx fail since 2026-12-12 because their fixture hard-codes capture_before '2026-12-12T13:05:00Z', which now renders a second role=status banner"
    where: "tests/BookingsTable.test.tsx:1429 (fixture), :1572, :1583 (failing assertions)"
    classification: "not caused by Phase 95 (PaymentPanel.tsx is untouched by the phase); pre-existing base failure in a file this phase also edits"
---

# Phase 95: Reliable Intake and Partner Mapping - Verification Report

**Phase Goal:** A GNet reservation is accepted exactly once, answered inside 3 seconds, kept at the pickup's local time and tied to the right vehicle class and partner account, with the vehicle mapping and the partner accounts managed from the admin.
**Verified:** 2026-12-15T20:12:36Z
**Status:** human_needed
**Re-verification:** Yes, after review fixes 2ee3a1a6 and 5551ec11 and migration 108 (the previous report had no `gaps:` block, so every must-have was re-checked in full, not only a regression pass)
**Diff base:** f8a4c5f2. **HEAD:** e1b4e898 on `docs/95-context` (69f40d51 plus one docs-only commit to 95-SECURITY.md that landed during this run; no code changed)

The code and the database change set deliver all five roadmap Success Criteria. The review fixes are in the code, each
with a passing test, and none of them broke a criterion. Nothing is deployed (PR #180 is open), so everything that
needs the live function, GNet's robot, a browser or a production write stays a human item.

## Goal Achievement

### Observable Truths (ROADMAP Success Criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | Same NEW twice with one transaction ID returns the same reservation number and the admin shows exactly one booking (none appears and vanishes); a CANCEL after a lost reply finds that booking | VERIFIED | `app/api/gnet/farmin/route.ts` contains no `.delete(`, `.insert(` or `.upsert(` (grep, and test "the route never removes a booking and never inserts ... itself"). A NEW is answered replay-first (`lookupReplay`, route 361-370), else by one `gnet_intake_new` call (route 599, `lib/gnet-intake.ts:83-144`). The function as redefined in migration 108 takes `pg_advisory_xact_lock(hashtextextended('gnet:farmin:'||tx))` before its select (108:59-66), writes partner, booking, `gnet_bookings` row and outbox job in one transaction (108:89-134), and answers `duplicate` with the first reference (108:68-75); `transaction_id` is also UNIQUE (migration 039:31). CANCEL resolves through `gnet_find_booking`, which takes the same lock (route 295, migration 105:161-189). Tests pass: "second identical NEW is answered ... with the same reservationId, no rpc, nothing scheduled", "an rpc answering duplicate (race) gives the same reply", "cancel: the booking is found through rpc gnet_find_booking". Recorded live smokes: `SMOKE_OK_105 ... duplicate_same_booking one_booking_row ... find_booking_hit`, `SMOKE_OK_108` (95-07-LIVE-APPLY.md). Changed since the last pass: a replay onto a cancelled, completed or no-show booking is refused instead of answered success (WR-03, route 368 and 634); a still-open booking keeps getting its number. Robot FI-30 / FI-2 are human item 2; true simultaneous NEWs are human item 6 |
| 2 | The endpoint answers GNet in under 3 seconds every time, including the first request after a deploy and when Google's distance service is slow or down | PRESENT_BEHAVIOR_UNVERIFIED | Present and wired. NEW: two parallel reads and one RPC, no fetch, no pricing call (route 358-374, 594-665; tests "a NEW makes no fetch and no pricing call", "a NEW is answered although fetch never resolves", "a pricing configuration failure cannot refuse a NEW"). UPDATE never calls Google; the price is redone by the `gnet.price` job after the reply (route 481-585). CANCEL is one RPC and one update. QUOTE, the only Google caller, gets `2200 ms - elapsed` and is refused at once when under 400 ms is left (route 189-192, 229-232; tests "quote budget: ..." incl. the two WR-02 cases); `googleRoutesDistanceKm` races the abort so it cannot hang (`lib/gnet-geo.ts`). The new-partner email is imported lazily inside `after()` (route 649-664). Not proven: the elapsed time of the new route on a cold function. Not deployed: human item 1 and robot FI-1 |
| 3 | A pickup sent as 14:30 outside Prague shows as 14:30 everywhere with no conversion; a pickup already past at its own location is refused with a reason; one still ahead there is accepted even when Prague's clock says otherwise | VERIFIED | Date and time are split from the partner's string and stored as sent (route 142-146, 391, 610-611; RPC inserts `p_booking->>'pickup_date'` / `'pickup_time'` and never writes `pickup_utc`, test "inserts bookings with an explicit column list ... never pickup_utc"). The past check runs on the location's own wall clock: `resolvePickupTimezone` (coordinates through `@photostructure/tz-lookup` pinned 11.8.0, then airport code, then single-zone country, then Europe/Prague) and `isPickupInPast` (`lib/gnet-pickup-timezone.ts`, route 399-402), refusal "Pickup time is in the past". `pickup_tz` appears only in `app/api/gnet/farmin/route.ts`, `lib/gnet-intake.ts` and `lib/gnet-booking-info.ts` (grep over app, components, lib). Tests pass: "a New York pickup that is still ahead in New York is accepted although it is behind in Prague", "already past in New York is refused", `gnet-pickup-timezone.test.ts`, `gnet-pickup-tz-confinement.test.ts`, detail panel and list row "no timezone text". Robot FI-3 / FI-26: human item 2 |
| 4 | Operator edits the GNet type to class mapping in the admin without a deploy; each booking shows the type asked for and the class dispatched; a type with no mapping is refused with a clear reason | VERIFIED | The mapping is read from `gnet_vehicle_types` on every request, no cache (`lib/gnet-vehicle-types.ts`; test "a mapping the office changes applies to the very next request"). `lib/gnet-vehicle-map.ts` no longer exists and nothing imports it. Refusal `Vehicle type {TYPE} is not offered` (route 377-382). Admin: `app/api/admin/gnet/vehicle-types/**` behind `getAdminUser`, strict zod; page `/admin/gnet/vehicle-types` with add, edit and remove dialog. Booking shows both: snapshot written by the RPC (`requested_vehicle_type`, `mapped_vehicle_class`, `mapping_exact`), attached by `attachGnetInfo` in both admin routes, rendered by `GnetVehicleLine` (`BookingDetailPanel.tsx:285`), list and board. Live: 12 seeded rows, 3 exact. Robot FI-6 / FI-27: human item 2 |
| 5 | Operator adds a partner account in the admin and the next NEW carrying that `accountNumber` lands on it; NEWs with two different account numbers land on two different partner records | VERIFIED | `POST /api/admin/gnet/partners` inserts a `reviewed` / `admin` partner with a trimmed account number (409 `duplicate_account` on a repeat). The RPC resolves the partner by the trimmed account number: `INSERT ... ON CONFLICT (account_number) WHERE account_number IS NOT NULL DO NOTHING`, else selects the existing id (108:78-101), so an admin-added account is reused and a new account creates one `to_review` record; a blank account lands on the single service record. Live smoke: `partner_created partner_to_review_auto two_accounts_two_partners blank_account_service_record one_service_record`; `SMOKE_OK_108` adds "another partner with the same reservation number is created". Tests pass: "two account numbers reach the rpc as two different values", "an unknown account is never refused". FI-8 itself is graded in Phase 102 |

**Score:** 4/5 truths verified (1 present, behavior-unverified: SC2)

### Re-verification focus: the review fixes

| Fix | What the code does now | Where | Test | Status |
|-----|------------------------|-------|------|--------|
| CR-01 | A failed read of the stored booking refuses the UPDATE (503) and never falls through to the intake; an UPDATE that gets `duplicate` under the intake lock is applied through `applyUpdate` | route 468-479, 587-592, 632-642 | "update (CR-01): ..." three tests | VERIFIED |
| WR-01 | For a still-pending booking with no agreed price the UPDATE clears `amount_eur`, `amount_czk`, `distance_km`; the snapshot is written before the job is queued and a failed snapshot refuses the update | route 515-553 | "update (WR-01): ..." four tests | VERIFIED for pending bookings; residual in Warnings |
| WR-02 | Under 400 ms of the 2.2 s window left: refusal at once, Google is not asked | route 189-192, 229-231 | "quote budget: ... (WR-02)" two tests, "exactly 400 ms left is still enough" | VERIFIED |
| WR-03 | A replayed NEW onto a cancelled, completed or no-show booking is refused; the RPC's duplicate answer carries `booking_status` | route 368, 634; `lib/gnet-intake.ts:154-158`; migration 108:62-75 | "replay (WR-03): ..." five tests; migration test "the replay answer carries the stored booking status" | VERIFIED |
| WR-04 | Infrastructure failures answer 503 (`infraFailure`): cancel lookup, cancel write, replay lookup, vehicle-type read, update read / write / reset / snapshot, intake RPC. Business refusals stay 200 | route 138-140, 296, 330, 365, 378, 508, 531, 552, 589, 631, 640 | "a failing lookup is a retryable 503", "rpc error -> retryable 503", "cancel: a failing lookup ..." (asserts 503) | VERIFIED in code; GNet's reaction is human item 3 |
| WR-05 | Location free text is capped (address / landmark 500, city / state 200, country 100, zip 40, instructions 2000), `runType` and `reservationType` 50; a blank address falls back to the landmark, then the placeholder | route 32-55, 77, 85, 449-454 | "schema (WR-05): ...", "addresses (WR-05): ..." | VERIFIED |
| WR-06 | `UNIQUE NULLS NOT DISTINCT (partner_id, gnet_res_no)` replaces the table-wide rule; the conflict handler matches the new and the old constraint name; REVOKE / GRANT repeated | migration 108:15-22, 143-157 | migration tests for 108 (four); live `SMOKE_OK_108` | VERIFIED (file and recorded live apply) |
| WR-07 | Anything thrown on the fifth attempt gives up and marks the booking; `giveUp` marks the booking before the outbox row turns terminal; a booking that already has its price is marked `done` | `lib/gnet-price-deliver.ts:172-210, 224-234` | "every failure respects the five-attempt cap (WR-07)" five tests | VERIFIED. By design a failing `markFailed` keeps the row open, so that one case still retries under the generic cap |

### Plan-level must-haves (PLAN frontmatter, 111 truths in 14 plans)

Checked in depth for the plans whose files changed after the last pass (95-01, 95-08, 95-12, 95-13: 42 truths); the
other 69 were read one by one against their tests and source strings (files unchanged since d9c672c9, all their test
files pass).

- **Superseded on purpose by the review fixes (4, not counted as failures):**
  - 95-13 truth 1: "budget of max(400 ms, 2200 ms minus the time already spent)". Now: under 400 ms left the QUOTE is refused at once (WR-02, route 229-230).
  - 95-13 truth 4: UPDATE "without writing amounts or distance". Now: a pending booking with no agreed price has its amounts and distance cleared (WR-01, route 523-533).
  - 95-12 truth 14: a `requesterResNo` "already used by another transaction" is refused. Now: only when the same partner already uses it (WR-06, migration 108).
  - 95-12 truth 1 / 95-01 truth 7: a replay returns the first reservation number. Now: except onto a cancelled or finished booking (WR-03).
  Each has a recorded disposition (95-REVIEW-DISPOSITION.md) and a passing test for the new behaviour. If you want the
  bookkeeping formal, add `overrides:` entries for these four to this file's frontmatter; they are not needed for the
  roadmap contract.
- **Truths tagged `verification: backstop` (6):**

| Plan | Truth | Disposition | Evidence |
|------|-------|-------------|----------|
| 95-06 | Class change keeps "Requested", recomputes "Dispatched" and the chip, no dialog, nothing sent to GNet | VERIFIED | `tests/booking-detail-panel.test.tsx:895` passes (run by name) |
| 95-06 | Detail of a non-Prague GNet booking shows the stored time and no timezone text | VERIFIED | `tests/booking-detail-panel.test.tsx:913` passes |
| 95-11 | List row of a non-Prague GNet booking shows no timezone text | VERIFIED | `tests/BookingsTable.test.tsx:2065` passes (run by name) |
| 95-11 | 375 px: the list row's chip stack wraps instead of clipping | insufficient_spec, abstained | jsdom has no layout; human item 5 |
| 95-11 | 1280 px: "Price not calculated" is not clipped in the amount column | insufficient_spec, abstained | human item 5 |
| 95-01 | Two simultaneous NEWs produce one booking; a CANCEL arriving while the NEW commits finds it | insufficient_spec, abstained | no two-session test exists; human item 6 |

  The three VERIFIED rows rest on tests written by the phase's own executor, not on held-out tests.

- **Prohibitions (7, all `verification: test`):** every one has a wired, passing test, none is flagged.

| Plan | Must not | Enforcement (passing) |
|------|----------|-----------------------|
| 95-06 | Warn or send anything to GNet on an operator class change | `booking-detail-panel.test.tsx:895` |
| 95-12 | Change an existing booking on a replayed NEW | `gnet-farmin.test.ts:525`, `:637` |
| 95-12 | Answer success before `gnet_intake_new` returned created or duplicate | `gnet-farmin.test.ts:646`, `:677` |
| 95-12 | Show or send a timezone label, offset or converted time | `gnet-pickup-tz-confinement.test.ts`, `gnet-farmin.test.ts:924`, `booking-detail-panel.test.tsx:913`, `BookingsTable.test.tsx:2065` |
| 95-12 | Refuse or hold a reservation for account reasons | `gnet-farmin.test.ts:1039`, `:1008` |
| 95-12 | Email the office more than once per new partner | `gnet-farmin.test.ts:949`, `:973` |
| 95-13 | Answer a QUOTE with an empty, zero or guessed price | `gnet-farmin.test.ts:1265`, `:1323`, `:1330` |

### Advisory (New Scope, Unevidenced)

None. This pass raised no blocker, so nothing was downgraded.

### Required Artifacts

`gsd-tools query verify.artifacts` over the 14 plans: 44/44 pass. Added since the last pass:

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `supabase/migrations/108_gnet_intake_review_fixes.sql` | per-partner reservation number, replay status | VERIFIED | Same signature as 105, `SECURITY DEFINER`, `SET search_path = ''`, REVOKE from PUBLIC / anon / authenticated, GRANT service_role. Recorded live apply 2026-12-15: constraint present, EXECUTE anon false, authenticated false, service_role true, `SMOKE_OK_108`, 25 rows as before |
| `app/api/gnet/farmin/route.ts` | replay-first NEW, no Google outside QUOTE, local past check, table mapping, 503 for infrastructure | VERIFIED | Read in full (666 lines) |
| `lib/gnet-intake.ts` | `lookupReplay` with status, `runIntake`, `intakeSuccess`, `isClosedBookingStatus`, `findBookingForCancel` | VERIFIED | Imported and used by the route (line 14) |
| `lib/gnet-price-deliver.ts` | `gnet.price` job with the five-attempt cap | VERIFIED | Reached from `lib/lead-sync.ts:166-168`, before the CRM gate |
| Migrations 104-107, admin APIs and pages, `lib/gnet-booking-info.ts`, `GnetBookingBits.tsx`, D-16 gate, latency script | as in the previous report | VERIFIED (regression) | Unchanged since d9c672c9; guards, wiring and tests re-checked |
| `lib/gnet-vehicle-map.ts` | retired | VERIFIED (absent) | No import in app, lib, components |

### Key Link Verification

`gsd-tools query verify.key-links`: 27/28 by pattern. The one miss (95-01, `outbox_enqueue\('gnet\.price'`) is a
line break in the SQL, not a missing link: `PERFORM public.outbox_enqueue(` is followed by `'gnet.price', ...` on the
next line (105:130-132, 108:132-134) and `outbox_enqueue` exists in migration 064:101. Counted as WIRED: 28/28.

| From | To | Via | Status |
|------|----|-----|--------|
| Farm In route | `gnet_intake_new` | `runIntake` -> `supabase.rpc` | WIRED |
| Farm In route | `gnet_find_booking` | `findBookingForCancel` | WIRED |
| `gnet_intake_new` | outbox | `outbox_enqueue('gnet.price', ...)` in the same transaction | WIRED |
| route (after reply) | price job | `dispatchAfterResponse(gnetPriceKey(id))` -> QStash -> `lead-sync` `gnet.price` branch -> `deliverGnetPrice` -> `gnet_apply_price` | WIRED |
| route UPDATE | re-price job | `enqueueOutboxEvent` + `dispatchAfterResponse(gnetPriceKey(id, now))` | WIRED |
| route | `gnet_vehicle_types` | `lookupGnetVehicleType` (no cache) | WIRED |
| route | past check | `resolvePickupTimezone` + `isPickupInPast` | WIRED |
| route | new-partner email | lazy `import('@/lib/email')` inside `after()` | WIRED |
| admin forms | `gnet_partners`, `gnet_vehicle_types` | `/api/admin/gnet/**` behind `getAdminUser` | WIRED |
| bookings list / board | gnet snapshot | `attachGnetInfo` in `bookings/route.ts:327` and `dispatch/route.ts:101` | WIRED |
| status service | D-16 gate | `price_required` -> 422 -> `useBookingMoves` message | WIRED |

### Data-Flow Trace (Level 4)

| Artifact | Data | Source | Real data | Status |
|----------|------|--------|-----------|--------|
| Detail panel Vehicle / Partner rows | `booking.gnet.*` | `gnet_bookings` snapshot written by `gnet_intake_new`, read by `attachGnetInfo` | Yes | FLOWING |
| Partners and Vehicle types panels | list arrays | `GET /api/admin/gnet/*` -> Supabase tables | Yes | FLOWING |
| Booking amount | `amount_eur` | `gnet_apply_price` after the Google job; marker until then | Yes | FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Phase test files (26, one run) | `npx vitest run tests/gnet-*.test.ts(x) tests/admin-gnet-*.test.ts(x) tests/booking-status-service.test.ts tests/outbox.test.ts tests/infra-vps-isolation-guard.test.ts tests/admin-bookings-dispatch.test.ts tests/booking-detail-panel.test.tsx tests/dispatch-board.test.tsx tests/use-booking-moves.test.tsx tests/AdminSidebar.test.tsx tests/BookingsTable.test.tsx` | 25 files passed, 1 failed; 924 tests passed, 2 failed | PASS for the phase; the 2 failures are the Phase 88 date-drift tests (see Warnings) |
| Backstop display truths | `npx vitest run tests/BookingsTable.test.tsx -t "a GNet pickup renders the stored time and no timezone text"`; `npx vitest run tests/booking-detail-panel.test.tsx -t "GNet booking surfaces"` | 1 passed; 7 passed | PASS |
| Lint of the changed files | `npx eslint --quiet app/api/gnet/farmin/route.ts lib/gnet-intake.ts lib/gnet-price-deliver.ts tests/gnet-farmin.test.ts tests/gnet-price-deliver.test.ts tests/gnet-intake-migration.test.ts` | no findings | PASS |
| Type check | `npx tsc --noEmit` | 25 errors, all under `tests/` (same as base) | PASS |
| Debt markers | grep `TBD|FIXME|XXX|TODO|HACK|PLACEHOLDER` over the 7 files changed since the last pass | none | PASS |
| Hard-coded prices | grep for the euro sign in `route.ts`, `gnet-intake.ts`, `gnet-price-deliver.ts` | none | PASS |
| Full suite | not re-run; per orchestrator 17804 passed / 21 failed on HEAD, failures outside GNet code | accepted from orchestrator | - |

### Probe Execution

No `probe-*.sh` is declared by this phase. The rolled-back SQL smokes were run by the orchestrator against production
(`SMOKE_OK_105`, `SMOKE_OK_107`, `SMOKE_OK_108`); I have no database access and read the recorded output in
95-07-LIVE-APPLY.md.

### Test Quality Audit

| Test File | Linked Req | Active | Skipped | Circular | Assertion Level | Verdict |
|-----------|-----------|--------|---------|----------|-----------------|---------|
| `tests/gnet-farmin.test.ts` | RECV-01, RECV-02, RECV-03, MAP-01, MAP-02 | 110+ | 0 | no | Value and behavioral (exact reply bodies, status codes, call counts, write order) | SOUND |
| `tests/gnet-intake-migration.test.ts` | RECV-01, MAP-02 | 32 | 0 | no | Value (SQL text patterns) | SOUND for the file; behaviour of the SQL rests on the recorded live smokes |
| `tests/gnet-price-deliver.test.ts` | RECV-02 | 29+ | 0 | no | Behavioral | SOUND |
| `tests/gnet-pickup-timezone.test.ts`, `gnet-pickup-tz-confinement.test.ts` | RECV-03 | 13 | 0 | no | Value | SOUND |
| `tests/admin-gnet-*.test.ts(x)` | MAP-01, MAP-02 | 39+ | 0 | no | Status and value | SOUND |

**Disabled tests on requirements:** 0. **Circular patterns detected:** 0. **Insufficient assertions:** 0.
One limit, stated plainly: the route tests mock Supabase, so the exactly-once and the lock are proven at two separate
levels (route logic by tests, SQL by the live smokes), never end to end. The robot run closes that.

### Requirements Coverage

| Requirement | Source Plans | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| RECV-01 | 95-01, 02, 07, 12, 13 | Same NEW returns the existing reservation, no insert-then-delete; CANCEL after a lost reply reaches it | SATISFIED | SC1 |
| RECV-02 | 95-01, 05, 08, 12, 13 | Answer within 3 s including the first request after a deploy; no stalling external call | NEEDS HUMAN | No external call on NEW, UPDATE, CANCEL; QUOTE bounded. The 3 s and cold-start figure is unmeasured until the deploy (human item 1). Keep `Pending` |
| RECV-03 | 95-03, 06, 07, 11, 12, 14 | Pickup stored and shown as local wall clock; past judged in the pickup's zone | SATISFIED | SC3. REQUIREMENTS.md still shows `[ ]` / Pending |
| MAP-01 | 95-01, 04, 06, 07, 10, 11, 12, 13 | Mapping managed from the admin; booking shows requested and dispatched; unmapped type refused with a reason | SATISFIED | SC4 |
| MAP-02 | 95-01, 02, 04, 06, 07, 09, 11, 12 | `accountNumber` selects a partner record; two senders, two records; new partner from the admin | SATISFIED | SC5. REQUIREMENTS.md still shows `[ ]` / Pending; FI-8 is graded in Phase 102 |

All five requirement IDs of the phase are claimed by at least one plan. Orphans: none.

### Decision Coverage

17 of 17 trackable CONTEXT.md decisions are honored by shipped artifacts (`check.decision-coverage-verify`).

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| `app/api/gnet/farmin/route.ts` | 520-533 | A confirmed booking keeps the old amount during a re-price and has it overwritten afterwards (WR-01 residual) | Warning | A confirmed GNet trip can change price with no marker; Phase 99 UPDATE rework |
| `app/api/gnet/farmin/route.ts`, `lib/gnet-intake.ts` | 295, 361-364, 599 / 25-29, 85, 170 | Database calls without a timeout | Warning | A stalled database breaks the 3 s answer on every action |
| `app/api/gnet/farmin/route.ts` | 313-317, 332-335 | The second read of a CANCEL discards its error, and "cancel matched no row" is a 200 refusal worded "Internal error (cancel)" | Info | The answer is still a refusal; only the reason text is off |
| `app/api/gnet/farmin/route.ts` | 79-88, 256-257 | `specialInstructions`, `namesignInstructions`, `notes[].message` and the passenger count have no schema cap; the body cap reads the `content-length` header only (WR-05 residual) | Info | The booking's notes are cut at 1000 characters, but `raw_payload` stores what was sent |
| `tests/gnet-farmin.test.ts` | 1582-1587 | Title says "business failure" for an update write error that is now a 503; the test asserts the body only | Info | No status assertion on that one path |
| `tests/BookingsTable.test.tsx` | 1429, 1572, 1583 | Hard-coded `capture_before: '2026-12-12T13:05:00Z'` fixture, now in the past | Warning (not from this phase) | Two Phase 88 tests fail on any run after 2026-12-12 |
| `.planning/phases/95-reliable-intake-partner-mapping/95-REVIEW-DISPOSITION.md` | 8 | Frontmatter `open: 19` although 8 findings are fixed | Info | Stale count; 11 info findings are still open |

No debt markers, no hard-coded prices, no stubs in the phase's code.

Still open from 95-REVIEW.md by choice: IN-01 to IN-11 (info). IN-05 is human item 4.

Side note carried over from the previous report: the intake never writes `pickup_utc`; the database generates it from
the stored date and time as if they were Prague time (D-14). Time-driven rules that read `pickup_utc` (24 h and 2 h
reminder crons, driver unlock windows) therefore treat a non-Prague GNet pickup's wall clock as Prague time. Display
is unaffected (that is what criterion 3 covers). Worth a line when Phase 99 or 100 is planned.

### Human Verification Required

### 1. Post-deploy latency (SC2, RECV-02)

**Test:** After PR #180 is deployed, run `bash scripts/gnet-farmin-latency-check.sh` in the Terminal panel.
**Expected:** GET and three probe POSTs, all HTTP 200, all under 3.0 s, exit status 0, the first call included.
**Why human:** Needs the deployed function and the production credentials.

### 2. GNet Integration Robot run

**Test:** Run the robot against the deployed route.
**Expected:** FI-1, FI-2, FI-3, FI-6, FI-26, FI-27, FI-30 Pass; exactly one "New GNet partner account" email to MANAGER_EMAIL for a first-time account. No scenario should expect success for a NEW repeated onto a cancelled or finished booking (WR-03 now refuses it).
**Why human:** GNet's own grader, production only.

### 3. WR-04: how GNet treats a 503

**Test:** Confirm with GNet (documentation or support) and in the robot log what a 5xx on Farm In does.
**Expected:** GNet retries, or at least does not record a refusal, and the robot does not penalise it. Otherwise re-decide 503 against the former 200 refusal (`route.ts:138-140`).
**Why human:** External system behaviour.

### 4. Post-deploy backfill re-run

**Test:** Re-run migration 104 section 5 (six idempotent statements) by hand or as migration 109, then `select count(*) from gnet_bookings where partner_id is null`.
**Expected:** 0.
**Why human:** Production write; nothing in the repository runs it.

### 5. Browser pass over the admin screens

**Test:** /admin/gnet/partners, /admin/gnet/vehicle-types, bookings list, a GNet booking detail, dispatch board; both themes; 375 px and 1280 px.
**Expected:** All actions work and the GNet rows, chips and price marker read as specified; at 375 px the list row's chip stack wraps; at 1280 px "Price not calculated" is not clipped.
**Why human:** Visual and layout behaviour; the two layout statements are backstop truths (insufficient_spec).

### 6. Two simultaneous NEWs (backstop truth of plan 95-01)

**Test:** After the deploy send the same NEW twice at the same moment with one test transaction id and a far-future pickup, then CANCEL it.
**Expected:** Same reservationId in both replies, one booking in the admin, the CANCEL finds it.
**Why human:** No test runs two database sessions against the lock (insufficient_spec).

### Gaps Summary

No gaps against the five Success Criteria. Four are verified from code, tests and the recorded live apply; the fifth
(answer inside 3 seconds, cold start included) is present and wired and can only be measured after the deploy. The
review fixes CR-01 and WR-01 to WR-07 are in the code with passing tests; four plan-level truths were changed by them on
purpose. Three plan truths tagged backstop have no explicit evidence and are routed to human items 5 and 6. Status
stays `human_needed` until the deploy-time checks pass.

Bookkeeping for the orchestrator (not done here): REQUIREMENTS.md rows for RECV-03 and MAP-02 are still Pending
although the work is in (RECV-02 correctly stays Pending); 95-UAT.md item 5 is resolved and the file lacks the WR-04
and simultaneous-NEW items; 95-REVIEW-DISPOSITION.md frontmatter says `open: 19`.

---

_Verified: 2026-12-15T20:12:36Z_
_Verifier: Claude (gsd-verifier)_
