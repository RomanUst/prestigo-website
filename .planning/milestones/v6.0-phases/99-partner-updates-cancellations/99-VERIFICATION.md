---
phase: 99-partner-updates-cancellations
verified: 2026-12-22T02:31:45Z
status: human_needed
score: 7/13 must-haves verified
covered_files:
  - ".planning/phases/99-partner-updates-cancellations/99-01-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-01-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-02-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-02-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-03-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-03-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-04-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-04-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-05-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-05-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-06-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-06-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-07-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-07-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-08-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-08-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-09-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-09-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-10-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-10-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-11-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-12-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-12-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-13-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-13-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-14-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-14-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-15-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-15-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-16-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-16-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-17-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-17-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-18-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-18-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-19-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-19-SUMMARY.md"
  - ".planning/phases/99-partner-updates-cancellations/99-20-PLAN.md"
  - ".planning/phases/99-partner-updates-cancellations/99-20-SUMMARY.md"
  - "app/(internal)/driver/trip/[token]/TripScreen.tsx"
  - "app/(internal)/driver/trip/[token]/TripScreenForToken.tsx"
  - "app/api/admin/bookings/[id]/audit-log/route.ts"
  - "app/api/admin/bookings/[id]/gnet-change-reviewed/route.ts"
  - "app/api/driver/trip/[token]/progress/route.ts"
  - "app/api/gnet/farmin/route.ts"
  - "components/admin/BookingChangeHistory.tsx"
  - "components/admin/BookingDetailPanel.tsx"
  - "components/admin/BookingsTable.tsx"
  - "components/admin/StatusBadge.tsx"
  - "components/admin/dispatch/BoardCard.tsx"
  - "components/admin/gnet/GnetBookingBits.tsx"
  - "components/admin/gnet/GnetPartnerChangeMarker.tsx"
  - "components/admin/gnet/GnetPartnerChangesBlock.tsx"
  - "lib/driver-trip-step.ts"
  - "lib/email.ts"
  - "lib/fleet-release-notify.ts"
  - "lib/gnet-booking-info.ts"
  - "lib/gnet-partner-change.ts"
  - "lib/gnet-partner-driver.ts"
  - "lib/gnet-partner-notice-catchup.ts"
  - "lib/gnet-partner-notify.ts"
  - "lib/gnet-price-deliver.ts"
  - "lib/outbox-labels.ts"
  - "lib/outbox.ts"
  - "lib/partner-notice-email.ts"
  - "supabase/migrations/116_gnet_partner_changes.sql"
  - "supabase/migrations/117_gnet_partner_update.sql"

covered_digest: "v2:sha256:7effa355d46d83dd704b2313a63bca3246672679d997e1aa9451dc89028fe23a"
behavior_unverified: 5
overrides_applied: 0
behavior_unverified_items:
  - truth: "SC1: a partner UPDATE is applied to every field, answered with success and written to the booking history (FI-19, FI-20)"
    test: "After 116, 117 and the code are live: run 99-04-smoke-117.sql, then the robot case 'Pickup update after confirm'"
    expected: "SMOKE_OK_117; success answer; every changed field stored; one history row per field by 'Partner (GNet)'; FI-19 and FI-20 Pass"
    why_human: "The write is public.gnet_apply_update. It has never been parsed or run by a database; tests check its text and the route against a mocked rpc"
  - truth: "SC2: the assigned driver is told about the change and sees the new details on the trip sheet"
    test: "With a driver who accepted the trip, send a partner UPDATE that moves the time or an address"
    expected: "'Trip changed' push and e-mail; 'Changed by partner' block on the trip sheet and in the cabinet with the new details; 'Seen' clears the office mark"
    why_human: "driver_notice and the assignment come from the unrun SQL; real push, mail and phone are needed"
  - truth: "SC3: a CANCEL is answered cancelled or refused with a reason, and the answer matches the state in dispatch (FI-22, FI-23)"
    test: "Run 99-01-smoke-116.sql, then the robot case 'Cancel after confirm'; separately move a robot booking to En route and let a CANCEL arrive"
    expected: "SMOKE_OK_116; accepted cancel gives status Cancelled and success:true; en_route gives success:false with the reason and an unchanged booking"
    why_human: "The threshold rule and the status write are public.gnet_apply_cancel, never run by a database"
  - truth: "SC4: on an accepted cancel the assigned driver is notified and the ops calendar event is removed (FI-23)"
    test: "Accept a robot CANCEL on a confirmed booking with an accepted driver"
    expected: "'Trip cancelled' push and e-mail reach the driver; the event disappears from the ops calendar"
    why_human: "The calendar follows only through the live database trigger bookings_gcal_sync and its webhook; no test runs it"
  - truth: "The database decision rules: 1 hour / driver-left threshold, a refused request keeps nothing, class-change release (D-09), price lock (D-18), Reviewed by event ids, one trace per repeated refusal, REVOKEs"
    test: "99-11 Task 2: apply 116 then 117 and run smokes 116, 117 and 110; check grants and cleanup counts"
    expected: "SMOKE_OK_116, SMOKE_OK_117, SMOKE_OK_110, ten anon_execute=false lines, zero smoke rows left"
    why_human: "No database or SQL parser was available; production apply is held by owner decision"
human_verification:
  - test: "Before the apply: re-check that 116 and 117 are free on prod and origin/main; bring origin/main into the branch (15 commits behind; lib/outbox.ts and lib/outbox-labels.ts changed on both sides) and re-run the tests"
    expected: "Numbers free (or files renumbered with their tests), merge resolved, tests and tsc at baseline"
    why_human: "Depends on the state of production and main on apply day"
  - test: "99-11 Task 2 (open, decision=hold): apply 116_gnet_partner_changes then 117_gnet_partner_update; run 99-01-smoke-116.sql, 99-04-smoke-117.sql and 96-19-smoke-110.sql; grants, RLS, cleanup counts. Deploy the code the same day. Do NOT merge to main before the apply (merge is a production deploy)"
    expected: "Three SMOKE_OK lines, ten anon_execute=false, no smoke rows left"
    why_human: "Owner-gated production action"
  - test: "Robot FI-19 and FI-20 (99-OWNER-ACTIONS section 3, 'Pickup update after confirm')"
    expected: "Pass; bookings list shows 'Changed by partner'; history rows by 'Partner (GNet)' with the new pickup"
    why_human: "External GNet robot"
  - test: "Robot FI-22, FI-23 and FI-24 ('Cancel after confirm', driver assigned and accepted, not En route)"
    expected: "Explicit answer; booking Cancelled with 'Cancelled by partner' and time; nothing further sent to GNet"
    why_human: "External GNet robot"
  - test: "Partner change notices on a real phone and mailbox, and the office 'Changed by partner' e-mail"
    expected: "Push and e-mail arrive with the new details and no passenger data; office e-mail lists old and new"
    why_human: "Needs a real push subscription and real mail delivery"
  - test: "Partner cancel notices: driver push and 'Trip cancelled' e-mail, office 'Cancelled by partner' e-mail"
    expected: "Both arrive; wording says the partner cancelled; no '(Prague)' label"
    why_human: "Real delivery"
  - test: "Ops calendar after a partner change and after an accepted partner cancel"
    expected: "Event shows the new details; event is removed"
    why_human: "Database trigger plus Google Calendar"
  - test: "Refused CANCEL and refused UPDATE on a booking moved to En route, one of them with a pickup time already passed"
    expected: "success:false with the refusal reason, booking unchanged, urgent / 'change refused' e-mail, red marker on view, list and board; driver gets nothing"
    why_human: "Live database and real mail"
  - test: "Partner UPDATE that changes the vehicle class of an assigned trip (D-09)"
    expected: "Trip back to Confirmed, driver and vehicle removed, 'Trip removed' push and e-mail, nothing sent to GNet"
    why_human: "Needs the live functions and a real driver; no robot case is known to change the class"
  - test: "'Seen' on the trip link sheet and, after a second update, in the driver cabinet"
    expected: "Each press clears the office 'Driver has not seen the change' mark"
    why_human: "Real device"
  - test: "Bookings list and dispatch board on real data, partner chips at 1280px and on the narrowest board column, change history, 'Reviewed'"
    expected: "Events query with its .or filter and driver_assignments embed works; chips wrap inside the column; 'Partner changes reviewed' row appears"
    why_human: "The query has only run against a double and the layout has not been seen in a browser"
  - test: "Price jobs: a partner UPDATE needing a price shows its row in Admin > Outbox; a confirmed partner booking gets no price written; reference figure appears next to 'Check the price'"
    expected: "Job queued and published; agreed or confirmed amount unchanged"
    why_human: "Live outbox, QStash and Google Routes"
  - test: "Send the GNet support e-mail (99-OWNER-ACTIONS section 1) and review the provisional owner choices 1-19 and reminder_decision=follow_up. Choices that live in SQL (7, 8, 15, 17) can be reversed in 116/117 only before the apply"
    expected: "Owner answers recorded"
    why_human: "Owner decisions"
audit_acknowledged:
  milestone: v6.0
  at: 2026-12-25
  status: human_needed
---

# Phase 99: Partner Updates & Cancellations Verification Report

**Phase Goal:** A partner UPDATE is applied to every field and a CANCEL gets an explicit answer that matches the booking's state in dispatch, and the driver and the calendar follow both.
**Verified:** 2026-12-22T02:31:45Z (worktree `Prestigo-wt-phase97`, branch `docs/97-context`, HEAD `daf5d70d`)
**Status:** human_needed
**Re-verification:** No (initial verification)

## Summary

No code gap was found. The phase goal is **not yet achieved in production**: migrations 116 and 117 have never been
parsed or run by any database, plan 99-11 is open (decision=hold), and nothing is deployed. Every statement about what
dispatch actually does rests on reading the SQL and on text tests.

Plan 99-11's must-haves (smokes and grants on the live database) are not met today. They are recorded as open, not as a
code gap, because there is nothing for gap planning to write: it is an owner-gated production action. The phase must not
be marked passed or complete, and CHG-01..03 stay unchecked, until it is done.

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC1: partner UPDATE applied to every field, answered with success, written to history (FI-19, FI-20) | PRESENT_BEHAVIOR_UNVERIFIED | Route sends every field (`route.ts:463-492`); `117:435-453` writes, diffs 20 fields and note slots, one history row per field. Never executed |
| 2 | SC2: assigned driver told about the change and sees new details on the trip sheet | PRESENT_BEHAVIOR_UNVERIFIED | `gnet-partner-notify.ts:256-299`, `TripScreenForToken.tsx:266-267`, `TripScreen.tsx:674-676`. TypeScript tested; the deciding SQL (`117:495-498`) unrun; only an accepted driver is told (owner choice 4) |
| 3 | SC3: CANCEL answered explicitly and matching dispatch; in-progress never cancelled silently (FI-22, FI-23) | PRESENT_BEHAVIOR_UNVERIFIED | `route.ts:260-307` answers only from the parsed rpc result; `116:131-182` and `249-389` decide and write under locks. Never executed |
| 4 | SC4: accepted cancel notifies the driver and removes the calendar event | PRESENT_BEHAVIOR_UNVERIFIED | `gnet-partner-notify.ts:130-163`; calendar via the existing trigger (see below). Trigger path not testable here |
| 5 | Farm In answer is built only from a parsed rpc answer; error or unknown shape is 503; the route never writes `bookings.status` | VERIFIED | `tests/gnet-farmin.test.ts`, `tests/status-writers-gate.test.ts` pass |
| 6 | SQL answer keys and vocabularies match TypeScript (parsers, driver-visible list, class rule) | VERIFIED | `tests/gnet-partner-change.test.ts`, `migration-116/117.test.ts` pass; answer keys also compared by reading |
| 7 | Notice content: no passenger data to the driver, contacts masked for the office, only driver-visible changes | VERIFIED | `gnet-partner-notify.test.ts`, `driver-partner-emails.test.ts` pass |
| 8 | A lost answer or failed e-mail is made good on GNet's repeat within 1 hour (CR-01 and follow-up) | VERIFIED | `gnet-partner-notice-catchup.test.ts`, `partner-notice-email.test.ts`, `fleet-release-notify.test.ts` pass (doubles) |
| 9 | Driver "Changed by partner" block and "Seen" bounded by the time shown | VERIFIED | `driver-partner-change.test.tsx`, `driver-trip-progress.test.ts` pass |
| 10 | Office markers, Partner changes block, Reviewed route, history author and labels | VERIFIED | marker, block, history, booking-info and route tests pass; live query and layout are human items |
| 11 | Price job side: locked answer settled, newest reference run wins, returned key published | VERIFIED | `gnet-price-deliver.test.ts`, `outbox.test.ts`, `gnet-farmin.test.ts` pass |
| 12 | Database decision rules (threshold, nothing kept on refusal, D-09 release, price lock, Reviewed by ids, repeat dedupe, REVOKEs) | PRESENT_BEHAVIOR_UNVERIFIED | Present in 116/117; text tests only |
| 13 | 99-11: 116 and 117 applied, SMOKE_OK_116/117/110, ten anon_execute=false, nothing left behind | NOT DONE (owner hold) | `99-11-LIVE-APPLY.md`: NOT APPLIED |

**Score:** 7/13 truths verified (5 present, behavior-unverified; 1 open by owner decision)

### What was checked in the SQL (the only verification possible today)

- Read 116 and 117 in full against the schema of migrations 039, 055, 063, 064, 084, 089, 105, 106, 107, 109, 110, 111,
  112, 113: no statement that PostgreSQL 17 should reject, and no wrong table, column or function name was found.
- Every created or re-created function has its REVOKE (`116:185,235,391,413,458`; `117:147,189,238,583,660`); helpers are
  also revoked from `service_role`; `gnet_partner_events` has RLS on with no policy and no anon/authenticated rights.
- Answer keys of `gnet_apply_cancel` and `gnet_apply_update` match `parseCancelAnswer` / `parseUpdateAnswer`, including
  the price key grammar.
- Smokes 116 and 117 were walked step by step against the final SQL: **no stale step found**. The Phase 96 smoke
  `96-19-smoke-110.sql`, which 99-11 re-runs, also still agrees with the re-created `gnet_apply_update` (pending booking
  re-priced, rollback on the CHECK, `closed` for a booking without a GNet row).
- This is reading, not execution. A defect can still surface on apply day.

### How the calendar follows (SC4, D-14)

There is no calendar code in Phase 99. The path is the existing trigger `bookings_gcal_sync` (`063:88-98`), which posts to
`/api/webhooks/booking-calendar`; `lib/google-calendar.ts` deletes the event when the status is not calendar-active.

| Phase 99 write | Triggers it | Result |
|----------------|-------------|--------|
| Cancel from confirmed / assigned (`116:355`, through `advance_booking_status`) | Yes (`OLD.status` active) | Event deleted |
| Cancel from pending | No | No event exists for a pending booking |
| Applied UPDATE (`117:207-223` always sets `pickup_date`, `pickup_time`, addresses) | Yes for confirmed or later | Event rewritten, also for content-only changes (sent on commit) |
| D-09 release (`117:465-477`) | Yes (status and `driver_assignments.status`) | Driver and car leave the event |
| Refused UPDATE (dry run) | Queued call is rolled back | Nothing (smoke step `refused_no_calendar_call`) |

It depends on the live Vault secrets `gcal_sync_url` / `gcal_sync_secret` (already used by existing sync).

### Required Artifacts

| Artifact | Status | Details |
|----------|--------|---------|
| `supabase/migrations/116_gnet_partner_changes.sql` | EXISTS, substantive, NOT APPLIED | Events table, cancel, Reviewed, helpers |
| `supabase/migrations/117_gnet_partner_update.sql` | EXISTS, substantive, NOT APPLIED | Update decision, price lock |
| `app/api/gnet/farmin/route.ts` | VERIFIED | CANCEL and UPDATE wired to the rpcs, notices and catch-up in `after()` |
| `lib/gnet-partner-change.ts`, `gnet-partner-notify.ts`, `gnet-partner-notice-catchup.ts`, `partner-notice-email.ts`, `gnet-partner-driver.ts` | VERIFIED | Imported and used |
| `lib/gnet-price-deliver.ts`, `lib/outbox.ts` | VERIFIED | `:c` reference runs parsed and handled |
| Admin: marker, block, history, list, board, detail panel, `gnet-change-reviewed`, `audit-log` | VERIFIED | Fed by `attachGnetInfo` in the list and dispatch routes |
| Driver: trip sheet block, progress route | VERIFIED | Also used by the cabinet ride page |
| Smokes `99-01-smoke-116.sql`, `99-04-smoke-117.sql` | EXIST, never run | |

### Key Link Verification

| From | To | Status |
|------|----|--------|
| Farm In CANCEL | `gnet_apply_cancel` -> `advance_booking_status`, `gnet_mark_partner_cancel` | WIRED |
| Farm In UPDATE | `gnet_apply_update` -> outbox row -> `dispatchAfterResponse(priceKey)` | WIRED |
| Route answer | driver/office notices; `replay`/`unchanged` -> catch-up | WIRED |
| Events table | booking info loader -> list, board, view | WIRED (live query unrun) |
| Events table | trip sheet -> `ack_partner_change` | WIRED |
| Booking write | calendar webhook | WIRED through existing trigger (live only) |

### Data-Flow Trace

Markers, the Partner changes block, the history feed and the driver block all read real tables
(`gnet_partner_events`, `booking_edit_audit_log`, `gnet_bookings`); no static or hardcoded source. Flow cannot be
exercised until the tables exist.

### Behavioral Spot-Checks

| Check | Result | Status |
|-------|--------|--------|
| Phase test files (3 vitest runs: 10 + 16 + 7 files) | 743 + 837 + 308 tests passed | PASS |
| `npx tsc --noEmit` | 25 errors, all in `tests/` (baseline) | PASS |
| `eslint --quiet` on changed app/components/lib files | no errors | PASS |
| SQL execution, robot, devices | not runnable | SKIP (human) |

The full suite was not run here (the orchestrator runs it). No probes are declared for this phase.

### Review Findings Re-check

All findings marked "planned" are closed in the code:

| Finding | Closed at |
|---------|-----------|
| CR-01 | `117:525-537` (job in the transaction), `route.ts:514-518`, `gnet-partner-notice-catchup.ts`, `partner-notice-email.ts` |
| WR-01 | `route.ts:366,488`, `117:429-431` |
| WR-02 | `117:614-617` (gnet_bookings locked first) |
| WR-03 | `117:505-514`, `630-655`; `gnet-price-deliver.ts` `settleLocked` |
| WR-04 / UWR-01 | `gnet-partner-change.ts:530-566` |
| WR-05 / UWR-02 / UWR-03 | `116:422-456`, reviewed route body `eventIds`, `gnet-partner-driver.ts:92` |
| WR-06 | `116:309-342`, `117:369-412` |
| UWR-04 | `BookingDetailPanel.tsx:400-411` |
| UWR-05 | `116:58-68`, `117:540-544`, `referenceFigureText` |
| UWR-06 | short labels and `BadgeShell wrap` (layout unseen) |
| IN-01..IN-06, UIN-01, UIN-03, UIN-06, UIN-07 | present in code and smokes |
| Deferred / accepted | UIN-02, UIN-04 deferred; UIN-05 accepted |

Follow-up commits `a9b6d772..daf5d70d` (no PLAN/SUMMARY): the e-mail retry removes its row on a failed send and records
acceptance; `pickup_tz` is driver-visible in both TypeScript and `gnet_change_diff`, and smoke step `tz_change` matches;
the two wording changes are tested. All verified.

### Owner Decisions (99-CONTEXT)

D-01 to D-18 are reflected in the code as written, with these provisional narrowings recorded in 99-OWNER-ACTIONS.md:
a driver with a not-yet-accepted offer gets no change or cancel notice (choice 4); "seen" and "reviewed" are bounded to
what was on screen (3, 7); after confirmation a partner change is never re-priced (10); a zone-only change tells the
driver (17). These are items for the owner, not gaps.

### Prohibitions (must-NOT)

| Prohibition group | Tier | Verdict |
|-------------------|------|---------|
| No success answer for a cancel dispatch did not perform; no driver notice on a refused cancel; no passenger data or changed contact in notices (99-05, 99-09) | test | Enforced by unit tests that pass |
| Never cancel an en_route or later trip; nothing sent to GNet; nothing kept from a refused UPDATE; new note text stays hidden; agreed or delivered price unchanged and not re-queued (99-01, 99-04, 99-09) | test | **Unverified, flagged**: holds by reading; only SQL text tests and unrun smokes enforce it |
| No money path on a partner cancel (99-01) | judgment | **unverified-prohibition, human review recommended**. Non-authoritative reading: neither `gnet_apply_cancel` nor the route or notice code calls any payment or fee path |

### Requirements Coverage

All three phase IDs appear in plan frontmatter and are mapped to Phase 99 in REQUIREMENTS.md; no orphaned ID.

| Requirement | Source plans | Status | Evidence |
|-------------|--------------|--------|----------|
| CHG-01 | 01-04, 06-20 | NEEDS HUMAN | Implemented; SQL unrun; FI-19/20 open |
| CHG-02 | 01, 02, 05, 06, 10-13, 17, 19 | NEEDS HUMAN | Implemented; SQL unrun; FI-22/23 open |
| CHG-03 | 01, 05, 11-13, 16, 18 | NEEDS HUMAN | Implemented; delivery and calendar need live checks |

### Anti-Patterns and Observations

No TBD, FIXME, XXX, TODO or HACK in changed source. None of the following blocks the goal.

| File | Note | Severity |
|------|------|----------|
| `components/admin/dispatch/BoardCard.tsx:263-300` | On a GNet card with no-show or push-failure flags, a red partner flag can fall behind "+N" (UIN-02, deferred) | Info |
| `lib/gnet-partner-notify.ts:179` | Office mail key for a refused cancel carries no event id: a second, distinct refusal within 10 minutes sends no second mail | Info |
| `app/api/gnet/farmin/route.ts:339-380` | An UPDATE invalid in itself (vehicle type not offered, coordinates) is refused before the database, so it leaves no office marker (declared) | Info |
| 2-hour driver reminder | Not re-scheduled after a partner time change (declared; reminder_decision=follow_up) | Warning (operational, owner item) |
| Deploy order | Code before 116/117 breaks partner CANCEL/UPDATE, the GNet columns of the list and the change history of every booking; a merge to main deploys | Warning (apply day) |
| Branch state | 15 commits behind origin/main; `lib/outbox.ts` and `lib/outbox-labels.ts` changed on both | Warning (apply day) |

### Human Verification Required

The thirteen items in the frontmatter `human_verification` list. Order: merge main and check numbering; apply 116 and 117
with the three smokes and deploy the same day; robot FI-19, FI-20, FI-22, FI-23, FI-24; devices, mail, calendar and admin
screens; owner choices and the GNet support e-mail (the e-mail can be sent today).

### Gaps Summary

No gaps in the code. What separates the phase from its goal is the held live apply, the deploy, and the checks that only
exist after them. A SQL defect found then is fixed in 116/117 if not yet applied, otherwise in a new migration.

---

_Verified: 2026-12-22T02:31:45Z_
_Verifier: Claude (gsd-verifier)_
