---
phase: 95-reliable-intake-partner-mapping
verified: 2026-12-15T00:30:00Z
status: human_needed
score: 4/5 must-haves verified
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
  - app/(internal)/admin/(dashboard)/gnet/layout.tsx
  - app/(internal)/admin/(dashboard)/gnet/page.tsx
  - app/(internal)/admin/(dashboard)/gnet/partners/page.tsx
  - app/(internal)/admin/(dashboard)/gnet/vehicle-types/page.tsx
  - app/api/admin/bookings/dispatch/route.ts
  - app/api/admin/bookings/route.ts
  - app/api/admin/gnet/partners/[id]/route.ts
  - app/api/admin/gnet/partners/route.ts
  - app/api/admin/gnet/vehicle-types/[type]/route.ts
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
  - package.json
  - scripts/gen-airport-timezones.mjs
  - scripts/gnet-farmin-latency-check.sh
  - supabase/migrations/104_gnet_partners_vehicle_types.sql
  - supabase/migrations/105_gnet_intake.sql
  - supabase/migrations/106_gnet_reservation_content.sql
  - supabase/migrations/107_gnet_fleet_exchange_log.sql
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
covered_digest: "v2:sha256:20f18532d33e9ea8cd708afa92c0f99cc433edb7b3f147d7849ac41116b4f5cb"
behavior_unverified: 1
overrides_applied: 0
behavior_unverified_items:
  - truth: "The endpoint answers GNet in under 3 seconds every time, including the first request after a deploy and when Google is slow or down (SC2)"
    test: "After the deploy, run `bash scripts/gnet-farmin-latency-check.sh` in the Terminal panel; then read the GNet Integration Robot FI-1 result"
    expected: "GET and the three probe POSTs each answer HTTP 200 in under 3.0 s (the first call is the cold start); robot FI-1 Pass with no timeout"
    why_human: "The new webhook is not deployed. Code and tests prove NEW, UPDATE and CANCEL make no Google call and QUOTE bounds Google, but the real cold-start time of the new route (it statically loads tz-lookup and the airport table) can only be measured on the deployed function"
human_verification:
  - test: "Deploy the phase, then run `bash scripts/gnet-farmin-latency-check.sh` (owner, Terminal panel; prompts for the webhook key and secret, creates no booking)"
    expected: "Four calls (GET + 3 probe POSTs) all HTTP 200 and under 3.0 s, exit status 0; the first call after the deploy included"
    why_human: "Needs the deployed function and the production credentials"
  - test: "Run the GNet Integration Robot against the deployed route"
    expected: "FI-1, FI-2, FI-3, FI-6, FI-26, FI-27 and FI-30 Pass; FI-4, FI-5 and FI-8 stay out of this phase (FI-8 is graded in Phase 102). A first NEW from an unseen account number also produces one 'New GNet partner account' email to MANAGER_EMAIL"
    why_human: "The robot is GNet's own grader and runs against production only; the email needs MANAGER_EMAIL set in the Vercel production environment"
  - test: "Right after the deploy, re-run the six idempotent backfill statements of migration 104 (section 5) as a follow-up migration 108 or by hand, then run `select count(*) from gnet_bookings where partner_id is null`"
    expected: "count = 0 (any GNet booking the old route accepted between the 2026-12-14 apply and the deploy gets partner, requested type, pickup zone and price state)"
    why_human: "Production database write by the owner or orchestrator (Supabase MCP); nothing in the repository runs it (review IN-05)"
  - test: "Open /admin/gnet/partners, /admin/gnet/vehicle-types, the bookings list, a GNet booking detail and the dispatch board in a browser as admin"
    expected: "Tabs, Add partner, Mark reviewed, add/edit/remove mapping dialogs work; a GNet booking shows 'Requested: X -> Dispatched: Class' with a Substitution chip when it applies, the Partner row with a New partner chip, and 'Calculating...' / 'Price not calculated' instead of '0 CZK'"
    why_human: "Visual and interaction behaviour; component tests pass but nothing was rendered in a browser"
  - test: "Owner decision before merging to main: fix CR-01 and WR-01 (and optionally WR-02) of 95-REVIEW.md first, or accept them as follow-ups"
    expected: "A recorded decision in 95-REVIEW-DISPOSITION.md (the table still says open for all 19 findings)"
    why_human: "Judgement call on risk; see 'Review findings weighed' below"
warnings:
  - id: CR-01
    summary: "UPDATE can be answered success:true without being applied (lookup error discarded, then RPC 'duplicate' accepted for an UPDATE)"
    classification: "not a goal gap; fix before deploy"
  - id: WR-01
    summary: "After an UPDATE the old trip's amount stays on the booking, passes the D-16 confirm gate and could go to GNet with CONFIRMED"
    classification: "not a goal gap; fix before deploy recommended"
  - id: WR-02
    summary: "QUOTE time budget has a 400 ms floor and unbounded earlier reads"
    classification: "deferrable"
  - id: WR-07
    summary: "Price job give-up cap does not cover every failure and give-up is not atomic"
    classification: "deferrable"
  - id: WR-06
    summary: "gnet_res_no is unique across all partners; risk to the Phase 102 two-sender FI-8 run only if GNet does not guarantee network-wide unique requesterResNo"
    classification: "deferrable, confirm with GNet before Phase 102"
---

# Phase 95: Reliable Intake and Partner Mapping - Verification Report

**Phase Goal:** A GNet reservation is accepted exactly once, answered inside 3 seconds, kept at the pickup's local time and tied to the right vehicle class and partner account, with the vehicle mapping and the partner accounts managed from the admin.
**Verified:** 2026-12-15
**Status:** human_needed
**Re-verification:** No, initial verification
**Diff base:** f8a4c5f2 (HEAD 040ebbb1, branch `docs/95-context` worktree)

The code and the database change set deliver all five roadmap Success Criteria. Nothing is deployed, so the parts that
depend on the live function (latency, the robot, the browser view, the post-deploy backfill) are human items. Nothing
found contradicts a Success Criterion. Two review findings (CR-01, WR-01) are real defects on the UPDATE path that I
recommend fixing before the deploy, but they do not falsify any of the five criteria.

## Goal Achievement

### Observable Truths (ROADMAP Success Criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | Same NEW twice with one transaction ID returns the same reservation number and exactly one booking exists (none appears and vanishes); a CANCEL after a lost reply finds that booking | VERIFIED | `app/api/gnet/farmin/route.ts` has no `.delete(` call and no direct insert into `bookings`/`gnet_bookings`. NEW goes replay-first (`lookupReplay`, line 345-349) then one `gnet_intake_new` RPC (line 536) that takes `pg_advisory_xact_lock(hashtextextended('gnet:farmin:'||tx))`, re-checks, and writes partner, booking, `gnet_bookings` row and outbox job in one transaction (migration 105:48-129); a lost race returns `duplicate` with the first reference (line 569). CANCEL resolves through `gnet_find_booking`, which takes the same lock (route 282, migration 105:150-175). Live smoke `SMOKE_OK_105` includes `duplicate_same_booking one_booking_row byte_exact_key_second_tx_same_partner find_booking_hit` (95-07-LIVE-APPLY.md). Tests in `tests/gnet-farmin.test.ts` "NEW intake: replay" and "cancel through the intake lock" pass |
| 2 | The endpoint answers GNet in under 3 seconds every time, including the first request after a deploy and when Google's distance service is slow or down | PRESENT_BEHAVIOR_UNVERIFIED | Present and wired: NEW makes no fetch and no pricing call (route 343-395, 531-592; tests "no Google: a NEW is answered although fetch never resolves"); UPDATE never calls Google (route 442-529, price re-computed by the `gnet.price` outbox job via `dispatchAfterResponse`); CANCEL is one RPC plus one update; QUOTE (the only Google caller) uses a shared bounded client with `AbortSignal.timeout(max(400, 2200 - elapsed))` and refuses with "Price not available right now" on timeout (route 178-228, `lib/gnet-geo.ts`); the new-partner email is imported lazily inside `after()`. Not proven: the real elapsed time of the new route on a cold function. Not deployed, so routed to human item 1 and 2 |
| 3 | A pickup sent as 14:30 outside Prague shows as 14:30 everywhere with no conversion; a pickup already past at its own location is refused with a reason; one still ahead there is accepted even when Prague's clock says otherwise | VERIFIED | Date and time are split from the partner string and stored as sent (route 131-135, RPC insert `p_booking->>'pickup_date'`, `'pickup_time'`; the RPC never writes `pickup_utc`). Admin, driver trip and emails render the stored text columns (`lib/driver-trip-format.ts:79` `slice(0,5)`, `lib/email.ts` prints `pickupTime` as stored). The past check uses `resolvePickupTimezone` (coordinates via `@photostructure/tz-lookup` 11.8.0 pinned exactly, then airport code, then single-zone country, then Europe/Prague) and `isPickupInPast` on the location's own wall clock (`lib/gnet-pickup-timezone.ts`, route 378-381); refusal text "Pickup time is in the past". `pickup_tz` appears in no file under `components/`, `app/(internal)/`, `app/api/admin/` or `lib/email.ts` (grep clean; `tests/gnet-pickup-tz-confinement.test.ts` passes). Tests: New York pickup ahead in NY but behind in Prague accepted, past in NY refused (`gnet-farmin.test.ts` 801-822), `gnet-pickup-timezone.test.ts` |
| 4 | Operator edits the GNet type to class mapping in the admin without a deploy; each booking shows the type asked for and the class dispatched; a type with no mapping is refused with a clear reason | VERIFIED | Mapping read from table `gnet_vehicle_types` on every request, no cache (`lib/gnet-vehicle-types.ts`, route 341-362); `lib/gnet-vehicle-map.ts` is deleted and imported nowhere. Refusal: `Vehicle type {TYPE} is not offered` (route 358-360). Admin CRUD: `app/api/admin/gnet/vehicle-types/**` (guarded, strict zod) + `/admin/gnet/vehicle-types` page with add/edit/remove and confirmation dialog. Booking shows both: snapshot columns written by the RPC (`requested_vehicle_type`, `mapped_vehicle_class`, `mapping_exact`), attached to list and dispatch rows by `attachGnetInfo`, rendered by `GnetVehicleLine` in the detail panel (`BookingDetailPanel.tsx:283-286`), list and board card. Live: 12 seeded rows, 3 exact (95-07-LIVE-APPLY.md). Tests `admin-gnet-vehicle-types*.test.ts*`, `gnet-vehicle-types.test.ts`, `gnet-booking-vehicle-line.test.tsx` pass. Robot FI-6/FI-27 grade is a human item |
| 5 | Operator adds a partner account in the admin and the next NEW carrying that `accountNumber` lands on it; NEWs with two different account numbers land on two different partner records | VERIFIED | `POST /api/admin/gnet/partners` inserts a `reviewed`/`admin` partner (409 on duplicate account), `/admin/gnet/partners` has Add partner, Edit, Mark reviewed. The RPC resolves the partner by `account_number`: `INSERT ... ON CONFLICT (account_number) DO NOTHING` then `SELECT` the existing id (migration 105:79-96), so an admin-added account is reused and a new account creates exactly one `to_review` record; a blank account lands on the single service record. The account number is stored on `gnet_bookings.partner_id` (no longer only in notes text). Live smoke: `partner_created partner_to_review_auto two_accounts_two_partners blank_account_service_record one_service_record`. Route test "two account numbers reach the rpc as two different values" passes. FI-8 itself is graded in Phase 102 |

**Score:** 4/5 truths verified (1 present, behavior-unverified: SC2)

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `supabase/migrations/104_gnet_partners_vehicle_types.sql` | partners, vehicle types + seed, snapshot columns, backfill | VERIFIED | Present, applied live (95-07-LIVE-APPLY.md: 12 types/3 exact, 1 service record, `partner_id_null=0`) |
| `supabase/migrations/105_gnet_intake.sql` | `gnet_intake_new`, `gnet_find_booking`, `gnet_apply_price` | VERIFIED | Present, `SECURITY DEFINER`, `SET search_path = ''`, REVOKE from PUBLIC/anon/authenticated, GRANT service_role; live grants confirmed false/false/true |
| `supabase/migrations/106_*.sql`, `107_*.sql` | passengers, address parts, notes, fleet, exchange log, test flag | VERIFIED (data model only) | Applied live, RLS on all 7 tables, `SMOKE_OK_107`. No writers by design (Phase 96, 98, 100) |
| `app/api/gnet/farmin/route.ts` | replay-first NEW, no Google outside QUOTE, local past check, table mapping | VERIFIED | Read in full; wired to `lib/gnet-intake.ts`, `lib/gnet-vehicle-types.ts`, `lib/gnet-pickup-timezone.ts`, `lib/gnet-geo.ts` |
| `lib/gnet-price-deliver.ts` + `lib/lead-sync.ts` branch + `lib/outbox.ts` key | `gnet.price` job | VERIFIED | `deliverGnetPrice` reached from `lead-sync.ts:166-168`; key regex `GNET_PRICE_KEY`; isolation-guard allowlist entry added (f9e56763) |
| `lib/booking-status-service.ts` | D-16 gate: no CONFIRMED without a price | VERIFIED | Gate at lines 129-151, `price_required` mapped to 422 |
| `app/api/admin/gnet/**`, `components/admin/gnet/**`, `/admin/gnet/**` pages, sidebar entry | admin partners and vehicle types | VERIFIED | All present, guarded, covered by 4 test files |
| `lib/gnet-booking-info.ts` + `GnetBookingBits.tsx` + list/board/detail changes | booking shows requested/dispatched, partner, price marker | VERIFIED | Wired in `bookings/route.ts`, `dispatch/route.ts`, `BookingDetailPanel.tsx`, `BookingsTable.tsx`, `BoardCard.tsx` |
| `scripts/gnet-farmin-latency-check.sh` | owner-run post-deploy latency check | VERIFIED (exists, tested) | Not run (needs deployed route). Test `gnet-farmin-latency-script.test.ts` passes |
| `lib/gnet-vehicle-map.ts` | retired | VERIFIED (deleted) | Imported nowhere in `app/`, `lib/`, `components/` |

### Key Link Verification

| From | To | Via | Status |
|------|----|-----|--------|
| Farm In route | `gnet_intake_new` | `runIntake` -> `supabase.rpc` | WIRED |
| Farm In route | `gnet_find_booking` | `findBookingForCancel` | WIRED |
| `gnet_intake_new` | outbox | `outbox_enqueue('gnet.price', ...)` in the same transaction | WIRED |
| route (after reply) | price job | `dispatchAfterResponse(gnetPriceKey(id))` -> QStash -> `lead-sync` `gnet.price` branch -> `deliverGnetPrice` -> `gnet_apply_price` | WIRED |
| route | `gnet_vehicle_types` | `lookupGnetVehicleType` (no cache) | WIRED |
| route | past check | `resolvePickupTimezone` + `isPickupInPast` | WIRED |
| admin partner form | `gnet_partners` | `POST/PATCH /api/admin/gnet/partners` | WIRED |
| admin vehicle-type form | `gnet_vehicle_types` | `/api/admin/gnet/vehicle-types` | WIRED |
| bookings list/board | gnet snapshot | `attachGnetInfo` in both admin routes | WIRED |
| status service | gate | `advanceBookingStatus` -> `price_required` -> `useBookingMoves` message | WIRED |

### Data-Flow Trace (Level 4)

| Artifact | Data | Source | Real data | Status |
|----------|------|--------|-----------|--------|
| Detail panel Vehicle/Partner rows | `booking.gnet.*` | `gnet_bookings` snapshot written by `gnet_intake_new`, read by `attachGnetInfo` | Yes | FLOWING |
| Partners and Vehicle types panels | list arrays | `GET /api/admin/gnet/*` -> Supabase tables | Yes | FLOWING |
| Booking amount | `amount_eur` | `gnet_apply_price` after the Google job | Yes (after job; marker until then) | FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Phase test files | `npx vitest run tests/gnet-*.test.ts(x) tests/admin-gnet-*.test.ts(x) tests/booking-status-service.test.ts tests/outbox*.test.ts tests/infra-vps-isolation-guard.test.ts tests/admin-bookings-dispatch.test.ts tests/booking-detail-panel.test.tsx tests/dispatch-board.test.tsx tests/use-booking-moves.test.tsx tests/AdminSidebar.test.tsx` | 34 files, 958 tests passed | PASS |
| Lint of phase code | `npx eslint --quiet app/api/gnet/farmin/route.ts lib/gnet-*.ts components/admin/gnet app/api/admin/gnet` | no findings | PASS |
| Debt markers | grep `TBD|FIXME|XXX|TODO|HACK` over the phase's source diff | none | PASS |
| Hard-coded `€` in new admin code | grep `€` in `components/admin/gnet`, `app/api/admin/gnet`, `lib/gnet-*.ts` | none | PASS |
| Type check, full suite | per orchestrator: tsc 25 errors identical to base (all in `tests/`, outside the phase); full run 17792 passed, remaining failures pre-existing on the base commit | not re-run by me | accepted from orchestrator |

### Probe Execution

No `probe-*.sh` is declared by this phase. The two rolled-back SQL smokes (`95-01-smoke-104-105.sql`, `95-02-smoke-106-107.sql`) were run by the orchestrator against production and ended in `SMOKE_OK_105` and `SMOKE_OK_107`; I did not re-run them (no database access in this verification), I read the recorded output in `95-07-LIVE-APPLY.md`.

### Requirements Coverage

| Requirement | Source Plans | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| RECV-01 | 95-01, 02, 07, 12, 13 | Same NEW returns existing reservation, no insert-then-delete; CANCEL after lost reply reaches it | SATISFIED | SC1 evidence. REQUIREMENTS.md already shows `[x]` / Complete |
| RECV-02 | 95-01, 05, 08, 12, 13 | Endpoint answers within 3 s including the first request after a deploy; no stalling external call | PARTIAL, NEEDS HUMAN | Design and tests satisfy "does not depend on an external call" for NEW, UPDATE, CANCEL; QUOTE is bounded. The 3-second and cold-start claim is unmeasured until the deploy. REQUIREMENTS.md `[ ]` / Pending is correct; leave it Pending until the latency check and robot FI-1 pass |
| RECV-03 | 95-03, 06, 07, 11, 12, 14 | Pickup stored and shown as local wall clock; past judged in the pickup's zone | SATISFIED | SC3 evidence. REQUIREMENTS.md still shows `[ ]` / Pending: can be ticked on code evidence; robot FI-3/FI-26 confirm after deploy |
| MAP-01 | 95-01, 04, 06, 07, 10, 11, 12, 13 | Mapping managed from the admin; booking shows requested and dispatched; unmapped type refused with a reason | SATISFIED | SC4 evidence. REQUIREMENTS.md already shows `[x]` / Complete |
| MAP-02 | 95-01, 02, 04, 06, 07, 09, 11, 12 | `accountNumber` selects a partner record; two senders, two records; new partner added from the admin | SATISFIED | SC5 evidence. REQUIREMENTS.md still shows `[ ]` / Pending: can be ticked on code and live-smoke evidence; the robot grades FI-8 in Phase 102 |

All five phase requirement IDs (RECV-01, RECV-02, RECV-03, MAP-01, MAP-02) appear in at least one plan's `requirements` and are accounted for above. Orphans: none. REQUIREMENTS.md maps RECV-04..07 to Phase 96 and CERT/CHG to later phases; no plan of Phase 95 claims them (the data model for them ships in migrations 106-107 by design, writers come later).

Bookkeeping to fix by the orchestrator (not done by me): REQUIREMENTS.md checkbox and traceability rows for RECV-03 and MAP-02 are still Pending although the work is in; RECV-02 correctly stays Pending until deploy.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| `app/api/gnet/farmin/route.ts` | 443-447, 569 | Lookup error discarded; `duplicate` accepted for UPDATE (CR-01) | Warning (see below) | UPDATE can report success without applying |
| `app/api/gnet/farmin/route.ts` | 451-516 | UPDATE leaves the old amount in place (WR-01) | Warning | Stale price can pass the D-16 gate |
| `app/api/gnet/farmin/route.ts` | 217 | `Math.max(400, ...)` budget floor (WR-02) | Warning | QUOTE can exceed 2.2 s only if earlier reads already took over 1.8 s |
| `lib/gnet-price-deliver.ts` | 158-235 | Give-up cap does not cover thrown failures (WR-07) | Warning | A price job can retry for weeks; the booking still shows "Price not calculated" after 2 minutes |

No debt markers, no hard-coded prices, no stubs in the phase's new code.

### Review findings weighed (95-REVIEW.md, all 19 open in the disposition table)

The five Success Criteria concern NEW, CANCEL, QUOTE, the mapping and partner resolution. UPDATE is not named in any of them; the route comment and ROADMAP Phase 99 put the full UPDATE rework in Phase 99. I judged each finding against what the criteria promise, not against what a perfect webhook would do.

- **CR-01 (UPDATE answered success without being applied): defect, not a goal gap.** Confirmed real by reading route 443-447 and 569. It is not a regression: the pre-phase route (f8a4c5f2, `.single()` with the error discarded, then fall-through to insert) had the same blind spot. No criterion covers UPDATE, and it needs a transient read failure or an UPDATE racing its own NEW. But it silently drops a partner's time change, the fix is about ten lines, and the webhook is not live yet, so fix it before the merge rather than after.
- **WR-01 (stale price after UPDATE): defect, not a goal gap; the one I most recommend fixing before deploy.** It is a consequence of the intended design (D-15, no Google inside the request). Under normal operation the `gnet.price` job overwrites the amount within seconds. The hazard is the window plus the give-up case: the admin sees the old amount with no marker, the D-16 gate passes on it, and CONFIRMED could reach GNet with the wrong trip's price. It breaks no criterion because none promises a correct price on UPDATE, but it undermines the intent of D-16. Mitigation is small (clear the starting amount in the same update while the booking is pending, or show the marker when `price_calc_state` is pending/failed).
- **WR-02 (400 ms floor): deferrable.** The criterion's risk is Google being slow or down, and that is bounded. The floor matters only when the database already stalled more than 1.8 s, in which case NEW (also unbounded on DB reads) is equally affected and no design in this phase bounds it. A one-line change; do it with the other two if they are touched.
- **WR-07 (price job cap): deferrable.** The booking shows "Price not calculated" after 2 minutes regardless of job state, and the office can enter an agreed price (partner-price route) which satisfies the D-16 gate, so no booking is blocked or silently mispriced. The cost is outbox noise and a state that never becomes `failed`.
- **WR-06 (global `gnet_res_no` uniqueness): not a gap now, a Phase 102 risk.** If two test senders reuse the same `requesterResNo`, the second NEW is refused and the FI-8 two-sender scenario would fail for a reason unrelated to MAP-02. Confirm with GNet before Phase 102; fix needs migration 108+.
- **WR-03, WR-04, WR-05 and IN-01..IN-11:** none falsifies a criterion. WR-04 (infrastructure failures answered as 200 refusals) should be revisited once GNet's 5xx behaviour is known. IN-05 (the post-deploy backfill re-run exists only as a note) is turned into human item 3 above.

Recommendation: record a disposition for CR-01, WR-01 and WR-02 in `95-REVIEW-DISPOSITION.md` (fix now, or defer with the reason above) before merging to main, and carry WR-06 and IN-05 into the Phase 102 and deploy checklists.

One side note, not a finding of the review: time-driven rules that read `pickup_utc` (driver unlock windows, reminders, payment timing) treat a GNet pickup's wall-clock time as Prague time, because the intake deliberately never writes `pickup_utc` and the generated column assumes Prague (D-14). Display is unaffected (that is what criterion 3 covers). Worth a line in the Phase 99/100 planning if any such rule applies to GNet trips.

### Human Verification Required

1. **Cold-start latency of the deployed route.** Run `bash scripts/gnet-farmin-latency-check.sh` after the deploy. Expected: four calls, all HTTP 200, all under 3.0 s, exit 0. Why human: needs the deployed function and the production credentials; this is the only evidence for SC2 beyond code reading.
2. **GNet Integration Robot run.** Expected: FI-1, FI-2, FI-3, FI-6, FI-26, FI-27, FI-30 Pass; one "New GNet partner account" email to MANAGER_EMAIL for a first-time account. Why human: GNet's own grader, production only.
3. **Post-deploy backfill re-run.** Re-run migration 104 section 5 (six idempotent statements), then `select count(*) from gnet_bookings where partner_id is null` must be 0. Why human: production write.
4. **Browser pass over the new admin screens.** /admin/gnet/partners, /admin/gnet/vehicle-types, bookings list, GNet booking detail, dispatch board. Why human: visual and interaction behaviour.
5. **Owner decision on CR-01 / WR-01 / WR-02 before merging.** Why human: risk judgement.

### Gaps Summary

No gaps against the five Success Criteria. Four criteria are verified from code, tests and the recorded live schema apply. The fifth (answer inside 3 seconds, including a cold start) is present and wired but its runtime claim can only be measured after the deploy, so it is carried as behavior-unverified and the phase status is `human_needed`. Phase 95 can move on once the deploy-time checks pass and the owner has recorded a disposition for CR-01 and WR-01.

---

_Verified: 2026-12-15_
_Verifier: Claude (gsd-verifier)_
