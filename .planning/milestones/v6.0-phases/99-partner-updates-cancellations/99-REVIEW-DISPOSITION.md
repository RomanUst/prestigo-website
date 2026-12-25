---
phase: 99-partner-updates-cancellations
source: 99-REVIEW.md (backend + SQL), 99-REVIEW-UI.md (office and driver screens)
updated: 2026-12-22
findings: 26
planned: 23
deferred: 2
declared_accepted: 1
---

# Phase 99: review finding dispositions

One row per finding of both reviews. Disposition is one of: `planned in 99-NN`, `deferred` (with a reason),
`declared-accepted` (with a reason).

Gap closure planned 2026-12-22 as plans 99-13 to 99-20 (eight plans). Nothing is executed yet. Revised the same day
after the plan check (0 blockers, 6 warnings, 9 advisories): the 117 work was split into 99-14 (price) and 99-20
(decisions), the smoke checks look for steps instead of header lines, and the limits below were declared.

Execution order by wave: 1 = 99-13, 99-18; 2 = 99-14; 3 = 99-20; 4 = 99-15; 5 = 99-16, 99-17; 6 = 99-19; then 99-11
(wave 7, orchestrator and owner).

Migrations 116 and 117 are files only (99-11-LIVE-APPLY.md: decision=hold). Every SQL fix goes into those two files,
their text tests and their smokes; no migration 118. Plan 99-11 stays open and is not completed by the gap plans. Its
grants list and its dependencies were corrected (see "Plan 99-11" below).

No database and no SQL parser exist on the planning or executing machine. Every SQL statement of the gap plans is
proven by reading, by text tests and by the rolled-back smokes that run for the first time in plan 99-11.

## Backend and SQL (99-REVIEW.md)

| ID | Severity | Disposition | Reason / what closes it | Finding |
|---|---|---|---|---|
| CR-01 | critical | planned in 99-13, 99-14, 99-15, 99-16 | Price job: queued inside gnet_apply_update (99-14), the route publishes the returned key and, on a retry, the open key (99-15). Notices: `notified_at` per event (99-13), stamped after a complete notice, and a catch-up on the `replay` / `unchanged` answers (99-16). No sweep: see "Declared limits". | A committed request whose answer is lost is retried as replay / unchanged, and its price job and every notice are dropped for good |
| WR-01 | warning | planned in 99-20, 99-15 | The route passes `pickup_in_past` inside p_snapshot; the database answers `past` only after the refusal rule (99-20); the route stops answering it for a stored booking (99-15). An UPDATE that is invalid in itself (vehicle type, unreadable time, coordinates) keeps its own refusal. | An UPDATE on a trip in progress is answered "Pickup time is in the past" before the database is asked |
| WR-02 | warning | planned in 99-14 | gnet_apply_price is re-created in 117 with the gnet_bookings row lock first. erasure_anonymise_person keeps its order (admin-confirmed job, both sides retry). | Lock order is the reverse of the live gnet_apply_price |
| WR-03 | warning | planned in 99-14, 99-15 | One rule at the decision and at the write: after the office has confirmed (status other than pending, unpaid) or CONFIRMED was delivered, the amount is never written automatically; the job reads `locked` (99-15). Owner-facing, provisional. | The price lock is decided once; a price delivered with CONFIRMED can be overwritten |
| WR-04 | warning | planned in 99-17 | Same root cause as UWR-01, fixed once in summarizePartnerChanges (booking status and driver). | "Driver has not seen the change" can never be cleared once the trip is finished or cancelled |
| WR-05 | warning | planned in 99-13, 99-17, 99-18 | "Reviewed": event ids in the RPC (99-13), route and block (99-17). "Seen": the block's time as an upper bound (99-18). | "Reviewed" and "Seen" stamp events that were never shown |
| WR-06 | warning | planned in 99-13, 99-20 | One event per identical refused request per 10 minutes while unreviewed: CANCEL (99-13), UPDATE with the asked values compared (99-20). The office mail is then deduped by its existing key. | A repeated refused request writes a new event, new history rows and a new mail every time |
| IN-01 | info | planned in 99-20 | `pickup_tz` joins the snapshot, the diff order and CHANGE_FIELDS; the header says what stays outside. | Written columns outside the snapshot |
| IN-02 | info | planned in 99-13, 99-14, 99-15 | (a) `reference_job_key` (99-13) set by 117 (99-14), compare-and-set in the job (99-15). (b) the route has no enqueue any more; the SQL moves a taken key to the next second (99-14). | Two small faults around the price jobs |
| IN-03 | info | planned in 99-17, 99-19 | Loaders log codes (99-17); the history route checks the id and logs a code (99-19). | Database error text in logs |
| IN-04 | info | planned in 99-14, 99-15 | The unlocked branch always re-prices; the parameter stays in the signature unread (99-14); the route stops reading the agreed amount (99-15). | `p_needs_price` is decided from an unlocked read |
| IN-05 | info | planned in 99-13 | The zone is tested with one AT TIME ZONE call in an exception block. Timing one cancel on apply day is optional now (the lookup is gone). Declared: the call also accepts POSIX-style zone strings; latent, the resolver emits IANA names only. | `pg_timezone_names` read on every request, exact-case match |
| IN-06 | info | planned in 99-13, 99-14, 99-20 | The four cheap cases and one case per new rule (116 in 99-13, price cases in 99-14, decision cases in 99-20); each has a step of its own that the plan's check looks for. Not closed, declared: no concurrency in a single DO block; the implicit clock margins fail loudly, never pass wrongly; a single-transaction block cannot prove that an event and its history rows share one instant (pinned by the text test of 99-20 instead). | What the two smokes do not prove |

## Office and driver screens (99-REVIEW-UI.md)

| ID | Severity | Disposition | Reason / what closes it | Finding |
|---|---|---|---|---|
| UWR-01 | warning | planned in 99-17 | The mark needs an open booking whose driver is the driver of the event. Declared: the same driver assigned again through a new row keeps the mark until Seen on the earlier link or the trip ends (owner option below). Declared: the list's events filter still reads unseen driver events of finished bookings. | "Driver has not seen the change" never clears after a driver change or once the trip is over |
| UWR-02 | warning | planned in 99-13, 99-17 | Owner choice 7, recommended option. | "Reviewed" clears partner requests the operator never saw |
| UWR-03 | warning | planned in 99-18 | Owner choice 3, recommended option. | "Seen" confirms a change the driver was never shown |
| UWR-04 | warning | planned in 99-17 | "Partner changes unavailable." in the booking view for a null summary. | A failed events read removes every partner mark with nothing on screen |
| UWR-05 | warning | planned in 99-13, 99-14, 99-15, 99-17 | Stored `reference_calc_state` (99-13), set by 117 (99-14), written by the job (99-15), read by the block with a 10-minute bound (99-17). Second part (one press also clears a price check without a figure): accepted, recorded for the owner. | The reference figure reads "being calculated" for good |
| UWR-06 | warning | planned in 99-19 | Short wrapping chips, time on a second line for two kinds, asserted on styles and label lengths. The look at 1280px stays on the deploy-day list. | Chips far wider than the 120px status column and the board card |
| UIN-01 | info | planned in 99-19 | Same file as the history changes. | History times are browser-local |
| UIN-02 | info | deferred | The board's flag order is a fixed rule of Phases 87 and 97 and not touched by any gap plan; changing which flag shows first is an owner-facing choice. Recommended follow-up: colour "+N" red when a hidden flag is red. | The board shows 3 flags and "GNet" takes the first one |
| UIN-03 | info | planned in 99-18 | Same handler as UWR-03. | "Seen" on a dead link says "Could not save" |
| UIN-04 | info | deferred | Needs a merge of `gnet` in the patch sinks of the list, the board and GnetPushBlock (Phase 97 code); the stale window is one request long and the next poll heals it. | The "Reviewed" patch spreads a `gnet` object captured before the request |
| UIN-05 | info | declared-accepted | The two chips that D-05 and D-17 want timed get a visible time line (99-19); the other four keep the time in the title and in the booking view, as the review says is acceptable. | Four of six chips keep their time in `title` only |
| UIN-06 | info | planned in 99-18, 99-19 | (a) kind filter in the acknowledgement (99-18); (b) one time formatter (99-19). | Small consistency items |
| UIN-07 | info | planned in 99-17 | Scenario cases for the driver mark, literal values in the loader tests, a stateful harness for "Reviewed", a null-summary test. Not closable here: the events query against a real database (apply-day check 1). | Tests that would pass with the behaviour broken |

## Owner choices built provisionally

The owner told the orchestrator to proceed with the recommended option wherever his choice is needed and reviews
afterwards. Numbers are those of "Owner choices awaiting confirmation" in 99-OWNER-ACTIONS.md. Every one can be
reversed; the SQL ones only before the live apply.

| Choice | Built | Plan | How to reverse |
|---|---|---|---|
| 1 "Not notified" badge on the reviewed row | hidden on that row | 99-19 | one condition in BookingChangeHistory.tsx |
| 2 "Other note (no context)" | "Other note" in the history and the Partner changes block | 99-19 | one line in noteSlotLabel |
| 3 "Seen" between refresh and press | the block's time is sent; nothing newer is stamped | 99-18 | drop the bound in ackPartnerChange |
| 4 pending offer gets no notice | kept | - | - |
| 5 "Trip removed" sentence | own sentence for the partner class change | 99-18 | the reason branch in lib/email.ts |
| 6 "(Prague)" label | dropped in the partner cancel and the partner class-change e-mails; kept in the office-cancel and vehicle switch-off e-mails of a partner trip (code of Phases 89 and 98, not touched) | 99-18 | two conditions in lib/email.ts |
| 7 "Reviewed" clears everything | only the event ids that were on screen | 99-13, 99-17 | SQL: before the apply only |
| 8 unreadable pickup refused | kept | - | - |
| 8 repeated CANCEL writes a second refused event | narrowed by WR-06: one event per 10 minutes while unreviewed (recommended was "keep"; a lost answer makes GNet repeat the same request, which must not look like two) | 99-13 | remove the reuse block of gnet_apply_cancel before the apply |
| 9 long chips, check on deploy day | shortened now (UWR-06); the check stays | 99-19 | the label map |

New provisional choices made by the gap plans (recorded for the owner by plan 99-19, Task 3):

- Once the office has confirmed a partner booking, its price is never re-priced automatically, also while CONFIRMED is
  still on its way: a changed route, class or duration gives a reference figure and "Check the price" (99-14).
  Alternative: keep re-pricing until CONFIRMED is delivered.
- A repeated refused UPDATE with the same asked values is one record per 10 minutes while unreviewed (99-20).
- "Reviewed" also clears a price check whose figure has not arrived (99-17). Alternative: keep the price line.
- An unsent notice is sent only when GNet repeats the request within 1 hour; there is no sweep (99-16).

## Design decisions

- **CR-01.** Checked against the outbox (lib/outbox.ts, migration 064, lib/lead-sync.ts, the daily sweep). A queued
  row is delivered only after a QStash publish that runs after the answer, and the only safety net is a daily sweep, so
  durability alone does not make a lost-answer case timely: the fast recovery is GNet's retry in either design. Price
  job: the row is written in the transaction and its key travels in the answer; the `unchanged` answer carries the open
  key so the retry publishes it. Notices: `notified_at` per event plus a catch-up on `replay` / `unchanged`, rebuilt in
  TypeScript from the event row and the change history (testable here), not in new SQL (not runnable here). An outbox
  row per notice was rejected: it adds an event type, a handler and a queue behind the booking's price job, and still
  needs the retry to be timely.
- **WR-02.** gnet_apply_price is re-created in 117 (CREATE OR REPLACE, same signature, REVOKE restated) with the
  gnet_bookings lock first. The body keeps the statements of migration 105 so the older text test, which reads the
  latest definition, stays green.
- **WR-03.** Lock by booking status (not pending, not unpaid), next to the agreed amount and the delivered CONFIRMED,
  at the decision and at the write. A check at the write alone would stop the price but could not raise "Check the
  price"; a check on "a CONFIRMED row exists" misses a failed push plan.
- **WR-01.** The flag travels inside p_snapshot, so gnet_apply_update keeps its signature: the Phase 96 smoke that
  plan 99-11 re-runs verbatim, the grants list and the still-deployed route are not affected.

## Declared limits and owner options

Declared, not built:

- No sweep for notices (99-16): an event stays unsent when GNet received its answer but the work after the answer died,
  or when GNet never repeats a lost request within the hour. `notified_at` shows it; `notifyPendingPartnerEvents` is the
  one function a later sweep would call.
- At-least-once notices (99-16), each documented by a test: the email log checks and then inserts with a 10-minute
  window, so a fast GNet retry that overlaps the first request's own after() can send a second e-mail; and when one
  step keeps failing, each repeat after those 10 minutes sends the steps that had worked again, bounded by the 1-hour
  catch-up window.
- The `past` answer comes before the diff (99-20): on a pending or unpaid booking an identical resend whose pickup has
  passed in the meantime is answered `past`, not `unchanged`, so it publishes no price key and schedules no catch-up.
  This is what today's route answers for that request.
- The zone check accepts POSIX-style zone strings (for example `XYZ5`) that the old catalogue match refused (99-13).
  Latent: the zone text comes only from our own resolver, which emits IANA names; `Mars/Olympus` is still refused.
- The list's events filter (`PARTNER_EVENT_FILTER`) still loads unseen driver events of finished bookings on every
  list page (99-17). The mark is hidden now; the read cost the review named stays. A status condition in the filter can
  remove it later.
- A lost answer of a NEW still leaves its first price job unpublished until the daily sweep (Phase 95 behaviour, not
  a finding of these reviews, not changed).
- The chip layout, the `.or()` events filter, the `driver_assignments` embed and every SQL statement have still not run
  in a browser or on a database.

Owner options (not built; recorded for the owner by plan 99-19, Task 3):

- The same driver assigned again through a new assignment row keeps "Driver has not seen the change" until he presses
  Seen on the earlier link or the trip ends (99-17). If the owner wants the mark gone in that case, the fix is one
  condition: pass the booking's current assignment id into the summary and compare it with the event's `assignment_id`.

Fixed after the plan check instead of declared: a failed removed-driver e-mail (D-09) no longer stamps `notified_at`;
`notifyReleasedDrivers` reports whether its e-mails went through (99-16).

## Plan 99-11

Plan 99-11 (live apply, decision=hold) is not completed or re-planned. Two corrections were made to `99-11-PLAN.md`:

- Its grants list checks the right signatures: `gnet_partner_mark_reviewed(uuid, uuid, uuid[])` (was two arguments) and
  the re-created `gnet_apply_price(uuid, double precision, integer, integer)` (new on the list); ten functions.
- Its frontmatter depends on the gap plans 99-13 to 99-20 and its wave is 7, so the live apply cannot run before 116
  and 117 carry the gap fixes and the code that reads them exists. The gap plans do not depend on 99-11. Plan 99-12
  (complete) is unchanged.

`99-11-LIVE-APPLY.md` belongs to the orchestrator and is not edited by any gap plan. Three of its lines are stale after
the gap plans; plan 99-19 Task 3 writes them into `99-OWNER-ACTIONS.md` as a note "Apply-day corrections" so they are
not lost:

1. "nine `anon_execute=false` lines" is now ten.
2. "Time one gnet_apply_cancel: the pg_timezone_names lookup" is obsolete: the lookup is removed by 99-13.
3. Window note to add: between the apply of 117 and the deploy, the still-deployed route queues its own price job next
   to the one the database queued. Harmless (a second job, or a short `failed` price state the job overwrites).

## Follow-up fixes after the gap plans

The gap plans 99-13 to 99-20 are executed. Three small fixes followed on 2026-12-22, each with unit tests; nothing was
run against a database, GNet or a mail service.

| Fix | What changed | Closes |
|---|---|---|
| 1 Lost partner e-mail | `lib/partner-notice-email.ts`: a failed send removes its email_log row, an accepted send is recorded, and a suppressed send counts as done only when an accepted one is on record. Used by the partner notices and the class-change "Trip removed" e-mail; `logEmail` and its other callers are unchanged. | the rest of CR-01 (the limit declared by 99-16) |
| 2 Pickup zone change | `pickup_tz` is driver visible in `lib/gnet-partner-change.ts` and in `gnet_change_diff` of migration 117; the driver reads "Pickup time". Smoke step `tz_change` now has an accepted driver. | owner choice 17, recommended option, provisional |
| 3 Wording | Outbox hints for `price_locked` and `reference_superseded`; the price helper of a confirmed booking without a price no longer says the distance service is retried. | the two notes of 99-15 |

The three stale lines of `99-11-LIVE-APPLY.md` named under "Plan 99-11" above, and the smoke re-run hint of 99-20, are
now written into that file. The decision there is still hold.

Left open:

- A failed partner e-mail is sent again only when GNet repeats the request within 1 hour (no sweep, owner choice 13).
- A partner "Trip cancelled" suppressed by the row of an office cancel counts as not done, because that path records no
  acceptance. It needs both cancels of one booking within 10 minutes, which the statuses make practically impossible.
- With a zone-only change the driver sees "Pickup time changed" next to an unchanged date and clock time (no screen or
  e-mail may name a zone, D-11). Owner choice 17 is for review.
- The price helper still names the distance service for a failed calculation of a pending booking with another cause
  (no usable place), as before these fixes.

