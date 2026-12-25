---
phase: 99-partner-updates-cancellations
reviewed: 2026-12-22T00:05:05Z
depth: standard
scope: backend + SQL (migrations 116 and 117 reviewed deep)
diff_base: 303c2d5f
head: 9c2583f2
files_reviewed: 17
files_reviewed_list:
  - supabase/migrations/116_gnet_partner_changes.sql
  - supabase/migrations/117_gnet_partner_update.sql
  - .planning/phases/99-partner-updates-cancellations/99-01-smoke-116.sql
  - .planning/phases/99-partner-updates-cancellations/99-04-smoke-117.sql
  - app/api/gnet/farmin/route.ts
  - lib/gnet-partner-change.ts
  - lib/gnet-partner-notify.ts
  - lib/gnet-partner-driver.ts
  - lib/email.ts
  - lib/fleet-release-notify.ts
  - lib/outbox.ts
  - lib/gnet-price-deliver.ts
  - app/api/driver/trip/[token]/progress/route.ts
  - lib/driver-trip-step.ts
  - app/api/admin/bookings/[id]/gnet-change-reviewed/route.ts
  - app/api/admin/bookings/[id]/audit-log/route.ts
  - lib/gnet-booking-info.ts
findings:
  critical: 1
  warning: 6
  info: 6
  total: 13
status: issues_found
---

# Phase 99: Code Review Report (backend + SQL)

**Reviewed:** 2026-12-22T00:05:05Z
**Depth:** standard, deep on migrations 116 and 117
**Files Reviewed:** 17
**Status:** issues_found

## Summary

Scope: the two unapplied migrations, their two smokes, the Farm In route, the partner change / notice / driver
modules, the changed parts of the email, outbox and price job modules, the driver progress route and the two admin
routes. The UI is covered by `99-REVIEW-UI.md` and is not reviewed here.

The SQL was read line by line against the live schema of migrations 039, 055, 063, 084, 104 to 115. I found no
statement that PostgreSQL 17 should reject, no wrong table, column or function name, no missing REVOKE, and no
mismatch between the JSON answers of `gnet_apply_cancel` / `gnet_apply_update` and the parsers in
`lib/gnet-partner-change.ts`. The decision logic matches D-01 to D-10 and D-18 as written.

The defects are around the functions, not in their syntax:

- Follow-up work (price job, driver and office notices) is not part of the database transaction, and the retry path
  (`replay` / `unchanged`) deliberately does nothing. A request that committed but whose answer was lost drops that
  work for good (CR-01).
- The route answers three business refusals before the database is asked, so an UPDATE on a trip in progress usually
  never reaches the D-06 / D-07 refusal (WR-01).
- The new lock order is the reverse of the live `gnet_apply_price` (WR-02), and the price lock is decided once and
  not re-checked by the job that writes the price (WR-03).

### What was not verified

- **Nothing was executed.** There is no PostgreSQL and no SQL parser on this machine. Neither migration and neither
  smoke has been parsed or run. Every statement about syntax and behaviour is from reading. The first real parse is
  the apply in plan 99-11.
- No test was run. No live GNet call, no email, no push.
- The live schema was taken from the migration files. `driver_assignments`, `drivers` and `email_log` have no
  CREATE TABLE in the repository; their columns were inferred from later migrations and the Phase 98 smokes.
- Timing of `gnet_apply_cancel` / `gnet_apply_update` against the 3-second budget (see IN-05).
- Concurrency findings (WR-02, WR-03) are derived from lock order and statement order, not reproduced.

### Declared items, not counted again

Already declared by the executors and left out of the counts unless listed as a finding below:

- Deploy order (116, 117, then code, same day) in `99-11-LIVE-APPLY.md`. Confirmed by reading: the code is not
  compatible with the live schema in either direction. Binding, as declared.
- "(Prague)" label and "given to another driver" sentence in reused driver emails (owner choices 5, 6).
- A driver with a pending offer gets no change or cancel notice (owner choice 4).
- A repeated CANCEL after a refusal writes a second refused event (owner choice 8). See WR-06 for the UPDATE side,
  which is not declared.

Declared items I consider real defects and therefore list: lost notices on a retried request (part of CR-01), the
price lock gap (WR-03), "Reviewed" and "Seen" clearing events nobody saw (WR-05).

## Critical Issues

### CR-01: A committed request whose answer is lost is retried as `replay` / `unchanged`, and its price job and every notice are dropped for good

**File:** `app/api/gnet/farmin/route.ts:275-276`, `app/api/gnet/farmin/route.ts:487-522`,
`supabase/migrations/116_gnet_partner_changes.sql:256-260`, `supabase/migrations/117_gnet_partner_update.sql:359-362`

**Issue:** The database write commits inside the RPC. Everything that follows is done by the route after the RPC
answer arrives: the `gnet.price` outbox row (`enqueueOutboxEvent`, line 491 / 512), the driver push and email and
the office mail (`after()`). If the route never sees the answer (the fetch to PostgREST fails or times out after
the commit, or the function is killed at its time limit), it answers 503 or nothing, and GNet retries. The retry
finds the work already done:

- CANCEL: status is `cancelled`, so `gnet_apply_cancel` answers `replay`, and the route notifies only on
  `cancelled` (line 276: "only the first one tells anybody").
- UPDATE: the diff is empty, so `gnet_apply_update` answers `unchanged` with no `price_job`, and the route queues
  nothing and notifies nobody (line 487).

Before this phase a repeated UPDATE redid the whole write and queued the price job again, so the retry healed
itself. The `unchanged` shortcut removed that.

The lost-notice half is declared in 99-05 and 99-09 as a design limit. The lost price job is not declared anywhere.
I consider both real defects: the retry is the one moment the system could recover, and it is told to stay silent.

**Failure scenario:**
1. Partner CANCEL on an assigned trip, 3 hours before pickup. `gnet_apply_cancel` commits. The database is slow
   (the Nano instance has hung from swap twice in December) and the function hits its time limit before the answer
   returns. GNet retries, gets `replay`, success. The accepted driver gets no push and no email and the office gets
   no mail. The driver goes to the pickup.
2. Partner UPDATE changes the drop-off on a pending booking. The RPC commits: `amount_eur` is NULL and
   `price_calc_state` is `pending`. The answer is lost. The retry answers `unchanged`. No `gnet.price` row exists,
   and nothing ever creates one. The booking shows "price pending" for good and CONFIRMED is refused by the price
   gate until the office types a price.

**Fix:** Make the follow-up durable in the same transaction, while 116 and 117 can still be edited.

Price job, inside `gnet_apply_update` (the pattern `gnet_intake_new` and `gnet_push_plan` already use):

```sql
IF v_price_job IS NOT NULL THEN
  v_price_key := 'gnet.price:' || p_booking_id::text || ':'
              || CASE v_price_job WHEN 'reference' THEN 'c' ELSE 'u' END
              || floor(extract(epoch from now()))::bigint::text;
  PERFORM public.outbox_enqueue('gnet.price', 'booking', p_booking_id, v_price_key, now());
END IF;
-- return 'price_key' in the answer; the route only calls dispatchAfterResponse(price_key)
```

Notices: add `notified_at timestamptz` to `gnet_partner_events`. `notifyPartnerCancel` / `notifyPartnerUpdate`
stamp it when they finish. Let the `replay` and `unchanged` answers carry the newest event of the booking whose
`notified_at IS NULL` (the stored row already has kind, outcome, fields, assignment and driver), and let the route
schedule the notice for it. `logEmail` and the per-event push tags already prevent a double send. An outbox row
`gnet.partner_notice:<event id>` enqueued in the transaction is the stronger alternative.

## Warnings

### WR-01: An UPDATE on a trip in progress is answered "Pickup time is in the past" before the database is asked, so the D-06 / D-07 refusal never happens

**File:** `app/api/gnet/farmin/route.ts:316-356` (checks) before `app/api/gnet/farmin/route.ts:535-539` (stored booking)

**Issue:** For an UPDATE the route runs the vehicle type lookup (step 6), the missing / malformed pickup time
checks (step 7), `isPickupInPast` (step 7b) and the coordinate checks (step 8) and answers `businessFailure` from
any of them. Only afterwards does it read the stored booking and call `gnet_apply_update`. Once the pickup time has
passed, every UPDATE that still carries the original pickup time stops at step 7b. That is the normal case for a
trip that is `en_route`, `on_location` or `on_board` after its pickup time, and for a confirmed trip whose driver
is late.

**Failure scenario:** Pickup 10:00, passenger on board at 10:05. At 10:20 the partner sends an UPDATE with a new
drop-off and `pickup.time` 10:00. The answer is `success:false, "Pickup time is in the past"`. No
`gnet_partner_events` row, no "Partner asked for a change — refused" marker, no office mail, no "was → asked for"
list. D-07 says the office must get all of these so it can enter the change by hand. The partner is also told a
reason that is not the real one.

**Fix:** When a stored booking exists, let the database decide first. Pass the past-pickup result into the RPC
instead of answering from the route:

```ts
// route: compute, do not return
const pickupInPast = isPickupInPast(dt.date, dt.time, pickupTz.tz)
if (pickupInPast && !isUpdate) return businessFailure('Pickup time is in the past')
// ... p_pickup_in_past: pickupInPast in the gnet_apply_update call
```

```sql
-- gnet_apply_update, after the refusal branch and before the write
IF COALESCE(p_pickup_in_past, false) THEN
  RETURN jsonb_build_object('status', 'past', 'booking_reference', v_ref, 'booking_status', v_status);
END IF;
```

A refused trip (confirmed or later inside the threshold, or in progress) then records the request and tells the
office; a still-open trip keeps today's "in the past" answer. An UPDATE with no stored booking keeps the route
check. Add `past` to `parseUpdateAnswer`.

### WR-02: The new lock order is the reverse of the live `gnet_apply_price`: deadlock between a partner UPDATE or CANCEL and the price job

**File:** `supabase/migrations/117_gnet_partner_update.sql:281-295`, `supabase/migrations/116_gnet_partner_changes.sql:232-246`
against `supabase/migrations/105_gnet_intake.sql:220-237`

**Issue:** `gnet_apply_update` and `gnet_apply_cancel` lock `gnet_bookings` and then `bookings`. The header of 117
says this is "the order of gnet_apply_cancel and gnet_decline_reservation", which is true, and 99-01 notes that the
old `gnet_apply_update` (110) used the opposite order. Nobody checked `gnet_apply_price` (105, live): it updates
`bookings` first and `gnet_bookings` second. The price job runs right after a NEW and right after every re-priced
UPDATE, which is exactly when the next partner UPDATE tends to arrive. `erasure_anonymise_person` has the same
`bookings` then `gnet_bookings` order.

**Failure scenario:** The price job of booking X is inside `gnet_apply_price` and holds the `bookings` row. A
partner UPDATE for X holds the `gnet_bookings` row and waits for `bookings`. The price job then waits for
`gnet_bookings`. PostgreSQL breaks the deadlock after `deadlock_timeout` (1 s by default). If the UPDATE is the
victim, the route answers 503 with a third of the 3-second budget gone, and GNet retries. If the price job is the
victim, it is retried by the outbox. The window is small and the result heals, but it is avoidable.

**Fix:** Re-create `gnet_apply_price` in 117 with the same first lock as every other GNet function, then the 105
body unchanged:

```sql
CREATE OR REPLACE FUNCTION public.gnet_apply_price(...)  -- same signature
...
BEGIN
  PERFORM 1 FROM public.gnet_bookings g WHERE g.booking_id = p_booking_id FOR UPDATE;
  -- 105 body
END;
$$;
REVOKE EXECUTE ON FUNCTION public.gnet_apply_price(uuid, double precision, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_apply_price(uuid, double precision, integer, integer) TO service_role;
```

### WR-03: The price lock is decided once at UPDATE time; the re-price job checks nothing, so a price delivered with CONFIRMED can be overwritten

**File:** `supabase/migrations/117_gnet_partner_update.sql:422-442`, `lib/gnet-price-deliver.ts:263-331`,
`supabase/migrations/105_gnet_intake.sql:220-231`

**Issue:** `v_locked` is true only for an agreed price or a CONFIRMED row in state `delivered`. A CONFIRMED that is
`pending`, `sending` or `failed` does not lock (declared as a known gap in 99-04-SUMMARY). The booking is then
`confirmed`, so its amount is not cleared, and a `reprice` job is queued. The job (`price()`) and
`gnet_apply_price` test only `agreed_amount_eur` and the closed statuses. Neither looks at the ledger. I consider
this a defect, not a gap: D-18 says a delivered price is never re-priced, and the rule holds only if the delivery
happens before the UPDATE.

**Failure scenario:** The office confirms; the CONFIRMED push is `sending` with amount 400. A partner UPDATE
changes the route. Not locked, so `price_job = 'reprice'`. CONFIRMED is delivered with 400. The job finishes and
`gnet_apply_price` writes 430. GNet holds 400, we hold 430, no marker says so, and the close dialog pre-fills 430.

**Fix:** Check the lock where the price is written. In the re-created `gnet_apply_price` (see WR-02), under the
`gnet_bookings` lock:

```sql
IF EXISTS (SELECT 1 FROM public.gnet_status_pushes p
            WHERE p.booking_id = p_booking_id AND p.code = 'CONFIRMED' AND p.state = 'delivered') THEN
  RETURN 'locked';
END IF;
```

In `lib/gnet-price-deliver.ts`, on `'locked'` write the figure with `store.setReference` instead and complete the
row. Also treat a CONFIRMED in `pending` / `sending` / `failed` as locked inside `gnet_apply_update` if the owner
prefers a reference figure over a moving price in that window.

### WR-04: The "Driver has not seen the change" mark can never be cleared once the trip is finished or cancelled

**File:** `lib/gnet-partner-change.ts:485-488`, `lib/gnet-partner-driver.ts:76-78`, `lib/gnet-booking-info.ts:348-349`

**Issue:** `ackPartnerChange` refuses the press on a terminal booking (400). `summarizePartnerChanges` computes
`driverNotSeenAt` from the event and the assignment only; it never looks at the booking status. A completed trip
keeps its accepted, unreleased assignment, so `hasLiveAssignment` stays true. `PARTNER_EVENT_FILTER` keeps loading
such rows for ever (`and(driver_notice.is.true,driver_seen_at.is.null)`), and "Reviewed" does not touch
`driver_seen_at` by design.

The same holds for a pending or unpaid booking assigned through the assign route: `bookings.driver_id` is empty
there, `gnet_current_assignment` still returns the accepted row and sets `driver_notice`, but `hasTripIdentity`
(`lib/driver-trip-step.ts:146-152`) requires `booking.driver_id`, so the press answers `invalid_token`.

**Failure scenario:** The partner moves the pickup by 15 minutes. The driver reads the push, does not press "Seen",
and runs the trip. The booking is `completed`. The list row shows "Driver has not seen the change" permanently and
nobody can remove it. After a few weeks the amber mark is on many finished rows and stops meaning anything.

**Fix:** Pass the booking status into the summary and drop the mark for terminal trips:

```ts
// lib/gnet-partner-change.ts
export function summarizePartnerChanges(rows, referenceAmountEur, bookingStatus?: string | null) {
  const open = !bookingStatus || !['completed', 'cancelled', 'no_show'].includes(bookingStatus)
  ...
  driverNotSeenAt: open ? newestAt(newestFirst, r => ...) : null,
```

`attachGnetInfo` already has `own?.status`; `loadPartnerChangeSummary` needs one more column. For the driverless
pending booking either skip `driver_notice` when `bookings.driver_id IS NULL`, or let the ack accept an accepted
assignment without the booking driver.

### WR-05: "Reviewed" and "Seen" stamp events that were never shown to the person who pressed

**File:** `supabase/migrations/116_gnet_partner_changes.sql:372-376`,
`app/api/admin/bookings/[id]/gnet-change-reviewed/route.ts:48-51`, `lib/gnet-partner-driver.ts:80-87`

**Issue:** Declared as owner choices 7 and 3, not built. I consider both real defects. `gnet_partner_mark_reviewed`
stamps every unreviewed event of the booking, and the route sends no body, so the function cannot know what was on
screen. `ackPartnerChange` does the same for the driver. The existing `admin_set_note_visibility` (110) already
solves this class of race with `p_expected_body`.

**Failure scenario:** The office has the booking open with one "Changed by partner" event. The partner sends a
CANCEL, which is refused (`too_close`). The office presses "Reviewed" a second later. The red "Partner asked to
cancel — refused" mark is cleared before anyone saw it; the only trace is one email with no retry. For the driver:
a second time change lands between the sheet refresh and his press, and the office mark "has not seen" clears for a
change he was never shown.

**Fix:** This needs migration 116, so it must be decided before the apply.

```sql
CREATE OR REPLACE FUNCTION public.gnet_partner_mark_reviewed(p_booking_id uuid, p_operator_id uuid, p_event_ids uuid[])
...
   WHERE e.booking_id = p_booking_id
     AND e.reviewed_at IS NULL
     AND e.id = ANY (p_event_ids);
```

The route reads `{ eventIds: string[] }` with the usual two-step parse (400 unparseable, 422 invalid, 1 to 50
uuids). For the driver, send the block's `at` and add `.lte('created_at', at)` to the update.

### WR-06: A refused request that is repeated writes a new event, a new set of history rows and, for an UPDATE, a new office mail every time

**File:** `supabase/migrations/117_gnet_partner_update.sql:309-350`,
`supabase/migrations/116_gnet_partner_changes.sql:270-296`, `lib/gnet-partner-notify.ts:286-295`

**Issue:** The refusal branches have no memory. Each refused UPDATE inserts one `gnet_partner_events` row and one
`partner_request:<field>` history row per asked field. The office mail is keyed
`partner_update_refused:${outcome.eventId}`, and the event id is new each time, so the 10-minute dedupe of
`logEmail` never applies. The refused CANCEL mail is deduped (its key has no event id), but its rows are not. The
repeated CANCEL is declared (owner choice 8); the UPDATE side and the mail are not.

**Failure scenario:** A partner system re-sends its last UPDATE every minute while the trip is inside the last
hour. With 6 asked fields that is 7 rows and one "Partner asked for a change, refused" email per minute until the
trip ends. The change history becomes unreadable and the mailbox buries the one urgent cancel mail.

**Fix:** In the refusal branch, before the inserts, reuse the newest unreviewed refused event of the same kind when
it asks for the same thing:

```sql
SELECT e.id INTO v_event_id
  FROM public.gnet_partner_events e
 WHERE e.booking_id = p_booking_id AND e.kind = 'update' AND e.outcome = 'refused'
   AND e.reviewed_at IS NULL AND e.reason_code = v_reason AND e.fields = v_fields
   AND e.created_at > now() - interval '10 minutes'
 ORDER BY e.created_at DESC LIMIT 1;
IF v_event_id IS NOT NULL THEN
  RETURN jsonb_build_object('status', 'refused', 'reason', v_reason, 'booking_reference', v_ref,
                            'booking_status', v_status, 'event_id', v_event_id, 'changes', v_changes);
END IF;
```

With the same event id the existing `logEmail` key dedupes the mail. Do the same in `gnet_apply_cancel`. The sketch
compares field names only; to record two different requests for the same fields, also compare the asked values with
the newest `partner_request:` rows.

## Info

### IN-01: The header of 117 says no stored change can pass without a history row; several written columns are outside the snapshot

**File:** `supabase/migrations/117_gnet_partner_update.sql:31-36`, `supabase/migrations/117_gnet_partner_update.sql:213-219`

**Issue:** `gnet_update_write` also stores `pickup_tz`, `pickup_tz_source`, `mapped_vehicle_class`,
`mapping_exact`, the whole `raw_payload` and `client_*`. `gnet_change_snapshot` reads none of them directly, and
reads stop coordinates only through `raw_payload`. A request that differs only there is written and answered
`unchanged`. 99-04 declares the note context and `client_*`; the rest is not declared. `pickup_tz` matters most: it
feeds the 1-hour rule.

**Fix:** Add `pickup_tz` to the snapshot as an office-only field, or correct the header.

### IN-02: Two small faults around the price jobs

**File:** `lib/gnet-price-deliver.ts:172-183`, `lib/gnet-price-deliver.ts:322-323`, `app/api/gnet/farmin/route.ts:490-507`

**Issue:** (a) `setReference` writes unconditionally. Two reference jobs for two quick UPDATEs can finish out of
order and leave the older figure next to "Check the price". (b) `enqueueOutboxEvent` answers false for a duplicate
key as well as for an error. Two re-priced UPDATEs in the same second share the key
`gnet.price:<id>:u<seconds>`; the second is treated as "not queued" and the route writes
`price_calc_state = 'failed'` although a job exists. (b) predates this phase.

**Fix:** (a) is removed by the transactional enqueue of CR-01 if the job re-reads the state under the row lock;
otherwise write the figure only when no newer `c` row is open. (b) use `enqueueOutboxEventOutcome` and mark
`failed` only on `'error'`.

### IN-03: Database error text in logs

**File:** `lib/gnet-booking-info.ts:362`, `lib/gnet-booking-info.ts:373`, `app/api/admin/bookings/[id]/audit-log/route.ts:23-36`

**Issue:** `readPartnerEvents` logs `res.error.message` and `err.message`. The phase rule is codes only. It copies
the Phase 97 pattern in the same file. The audit-log route (changed here only by one column) logs
`dbError.message` and does not check that `id` is a uuid, so a malformed id becomes a 500 with the value in the
log.

**Fix:** Log `error.code ?? 'unknown'`. Validate the id with `z.string().uuid()` and answer 400.

### IN-04: `p_needs_price` is decided by the route from an unlocked read

**File:** `app/api/gnet/farmin/route.ts:435-436`, `supabase/migrations/117_gnet_partner_update.sql:433`

**Issue:** The route reads `agreed_amount_eur` before the RPC and sends `p_needs_price`. The function reads the
same column again under the lock (`v_agreed`). If the office removes an agreed price between the two reads, the
function sees an unlocked booking with `p_needs_price = false` and neither re-prices nor asks for a reference
figure.

**Fix:** Ignore the parameter in the unlocked branch: `ELSE v_price_job := 'reprice'`. Keep the parameter only for
signature compatibility.

### IN-05: `pg_timezone_names` is read on every CANCEL and UPDATE, and matches the zone name by exact case

**File:** `supabase/migrations/116_gnet_partner_changes.sql:130-133`

**Issue:** The view lists the server's zone files on each call (twice per UPDATE that moves the pickup). The cost
was never measured on the Nano instance (declared in 99-01). The match is `n.name = p_pickup_tz`, so a zone stored
in another case silently becomes Europe/Prague and shifts the threshold by the zone difference. The TypeScript
resolver emits canonical names, so this is latent.

**Fix:** Time it on apply day as planned. If it is slow, test the zone with
`PERFORM now() AT TIME ZONE p_pickup_tz` inside the existing exception block and fall back to Prague on error.

### IN-06: What the two smokes do not prove

**File:** `.planning/phases/99-partner-updates-cancellations/99-01-smoke-116.sql`, `.planning/phases/99-partner-updates-cancellations/99-04-smoke-117.sql`

**Issue:** By reading, both blocks should run as written and each token matches what its header claims. Signatures,
column lists, variable names and the nested `$f$` function are consistent with the schema. Not covered:

- No concurrency: the advisory lock, the row lock order and the compare-and-set are never exercised (WR-02).
- 117 header says a refused request keeps "not the queued calendar call"; `smoke_state` does not look at
  `net.http_request_queue`, so this is not checked.
- A CANCEL of a booking we cancelled ourselves with our CANCEL still open (the `replay` branch that supersedes it).
- An assignment that is only offered (`pending`): `driver_notice` must be false.
- An assignment with no vehicle and a class change (must keep the driver).
- An `assigned` booking inside the hour through `gnet_apply_cancel` / `gnet_apply_update` (covered only through
  the helper).
- Both smokes pass `now()` implicitly; a run that crosses the 30-minute and 10-minute margins would fail, which is
  only a risk on a hung database.

**Fix:** Add the four cheap cases (offered assignment, no vehicle, replay after our own cancel, assigned inside the
hour) before the apply; the files are still editable.

---

_Reviewed: 2026-12-22T00:05:05Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard (SQL deep)_
