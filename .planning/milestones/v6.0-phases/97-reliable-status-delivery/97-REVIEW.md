---
phase: 97-reliable-status-delivery
reviewed: 2026-12-18T14:27:55Z
depth: standard
files_reviewed: 28
files_reviewed_list:
  - supabase/migrations/111_gnet_status_pushes.sql
  - lib/gnet-push.ts
  - lib/gnet-push-state.ts
  - lib/gnet-push-deliver.ts
  - lib/gnet-booking-info.ts
  - lib/gnet-client.ts
  - lib/gnet-token.ts
  - lib/outbox.ts
  - lib/outbox-labels.ts
  - lib/lead-sync.ts
  - lib/email.ts
  - lib/payments/cancel.ts
  - app/api/gnet/farmin/route.ts
  - app/api/admin/bookings/[id]/assign/route.ts
  - app/api/admin/bookings/[id]/partner-price/route.ts
  - app/api/admin/bookings/[id]/gnet-resend/route.ts
  - app/api/admin/bookings/[id]/gnet-decline/route.ts
  - app/api/admin/bookings/[id]/gnet-close/route.ts
  - components/admin/gnet/GnetPushBlock.tsx
  - components/admin/gnet/GnetDeclineDialog.tsx
  - components/admin/gnet/GnetCloseTripDialog.tsx
  - components/admin/gnet/GnetPushMarker.tsx
  - components/admin/BookingDetailPanel.tsx
  - components/admin/BookingsTable.tsx
  - components/admin/CancelBookingDialog.tsx
  - components/admin/TripEditPanel.tsx
  - components/admin/dispatch/BoardCard.tsx
  - tests/helpers/gnet-ledger-double.ts
findings:
  critical: 1
  warning: 11
  info: 9
  total: 21
status: issues_found
---

# Phase 97: Code Review Report

**Reviewed:** 2026-12-18T14:27:55Z
**Depth:** standard
**Files Reviewed:** 28
**Status:** issues_found

## Summary

Reviewed the per-code GNet status ledger (migration 111), the TypeScript engine that plans, claims, sends and records
(`lib/gnet-push.ts`, `lib/gnet-push-deliver.ts`), the three new office routes, the changed callers, the admin screens
and the in-memory ledger double. Large files were reviewed through `git diff 7753e3fa..HEAD`.

What was checked and holds:

- The TypeScript to SQL contract matches: function names, argument names, result keys, state names and stop reasons
  agree for `gnet_push_plan`, `gnet_push_claim`, `gnet_push_record`, `gnet_claim_auth_alert`,
  `gnet_decline_reservation`, `gnet_close_trip`, `gnet_push_manual_resend` and `gnet_mark_partner_cancel`. Every claim
  reason is handled by the `switch` in `lib/gnet-push-deliver.ts`. The watchdog key built in SQL matches
  `GNET_PUSH_KEY` in `lib/outbox.ts`.
- The retry count is right: first attempt plus five retries, exhausted on the sixth failure (D-20). The outbox
  `attempts` counter increases on every claim, so the `a<attempts>` dedup id of each reschedule is new.
- The new routes are admin-guarded, validate the id as a UUID, cap the body, sit under the `/api/admin` CSRF prefix,
  and the new functions are `SECURITY DEFINER` with an empty `search_path` and service-role only.
- `npx tsc --noEmit` shows no error outside `tests/`; `npx eslint --quiet` on the changed files is clean.
- No test was run (the full suite was running in another process).

The main concern is ordering under concurrency. The plan function treats a row that is being sent right now
(`sending`) as neither delivered nor waiting. That gap lets a driver or price update repeat an older code after a newer
one (CR-01) and lets an obsolete code keep retrying ahead of a CANCEL (WR-01). The rest are robustness gaps around the
edges of the ledger: a best-effort partner-cancel stamp, a lease shorter than the longest possible send, a plan call
with no retry, and a summary read that can be cut at 1000 rows.

Migration 111 is already applied to production, so every SQL fix below needs a new migration with
`CREATE OR REPLACE FUNCTION`, not an edit of 111 alone.

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-01: An update planned while a status row is being sent repeats an older code after the newer one

**File:** `supabase/migrations/111_gnet_status_pushes.sql:223-245` (mirrored in `tests/helpers/gnet-ledger-double.ts:167-176`)
**Issue:** Step (f) of `gnet_push_plan` picks the code to repeat from rows in state `delivered` only, and its
"covered by an open row" check looks at `pending`, `failed` and `exhausted` only. A row in state `sending` is in
neither set. Traced case:

1. ASSIGNED is delivered. The driver starts the trip; EN_ROUTE is claimed and is `sending`.
2. The office changes the driver (`assign/route.ts:152`) or the agreed price (`partner-price/route.ts:136`) while
   that send is in flight.
3. Step (f) finds ASSIGNED as the furthest delivered code, finds no `pending` / `failed` / `exhausted` row, and
   inserts an `update` row with code ASSIGNED behind EN_ROUTE.
4. EN_ROUTE is delivered, the claim hands out the update row, and `buildGnetPushRequest` sends status ASSIGNED.

GNet receives EN_ROUTE and then ASSIGNED: a step back on the partner side, which is what STAT-01 and D-05 forbid. If
the in-flight send fails, the row becomes `failed` and the stale update still goes out right after the retry
succeeds. The window is short when GNet is healthy. When GNet is slow or down it is wide: each attempt holds the row
in `sending` for up to the 10-second timeout (longer with token calls) out of every minute.

The same gap has a second effect: with CONFIRMED `sending` and nothing delivered yet, a price change answers
`nothing_delivered`, no update row is planned, and the in-flight CONFIRMED may already carry the old price. The route
still tells the office `gnet_update: 'queued'`.

No engine test and no line of the 97-01 smoke covers a plan made while a row is `sending`, and the double copies the
same rule, so the tests cannot catch it.
**Fix:** Count a row that is being sent as the partner's furthest code. Head-of-line blocking then guarantees the
update goes out only after that row is delivered, and a CANCEL that supersedes the open rows supersedes the update
too.
```sql
-- (f) the code to repeat: the furthest chain code GNet has or is receiving right now
SELECT s.code INTO v_code
  FROM public.gnet_status_pushes s
 WHERE s.booking_id = p_booking_id
   AND s.kind = 'status'
   AND s.state IN ('delivered', 'sending')
   AND public.gnet_push_chain_rank(s.code) BETWEEN 1 AND 6
 ORDER BY public.gnet_push_chain_rank(s.code) DESC
 LIMIT 1;
```
Ship it as migration 112, apply the same rule in the ledger double, and add one engine test and one smoke case for
"update planned while a later status row is sending".

## Warnings

### WR-01: A send that fails after CANCEL was planned keeps retrying ahead of the CANCEL

**File:** `supabase/migrations/111_gnet_status_pushes.sql:258-261, 489-502`
**Issue:** When CANCEL or REJECT is planned, rows in `pending`, `failed` and `exhausted` are superseded, and a
`sending` row is left to finish (line 159-160 comment). If that in-flight send then fails, `gnet_push_record` sets it
to `failed` with a next attempt. It has the lower `seq`, so it is the head again: the obsolete code (for example
ASSIGNED) is retried for a booking that is already cancelled, and CANCEL waits behind it. After six failures the
operator gets "ASSIGNED not delivered", CANCEL is stuck behind an exhausted row, and "Send again" re-sends ASSIGNED
first. The likely moment is a GNet outage, which is also when the office cancels.
**Fix:** In `gnet_push_record`, before applying a `failed` result, supersede the row when a later live terminal row
exists:
```sql
IF p_result = 'failed' AND EXISTS (
  SELECT 1 FROM public.gnet_status_pushes t
   WHERE t.booking_id = v_booking_id AND t.kind = 'status'
     AND t.code IN ('CANCEL', 'REJECT') AND t.state <> 'superseded' AND t.seq > v_row.seq
) THEN
  UPDATE public.gnet_status_pushes s
     SET state = 'superseded', lease_until = NULL, next_attempt_at = NULL, last_error = left(p_error, 400)
   WHERE s.id = p_id;
  -- return the usual object with state 'superseded'; the drain already claims again on that state
END IF;
```
Mirror it in the ledger double.

### WR-02: The partner-cancel stamp is best effort and the claim has no booking-status rule

**File:** `app/api/gnet/farmin/route.ts:235-252`, `supabase/migrations/111_gnet_status_pushes.sql:336-407`
**Issue:** After a partner CANCEL the exchange is closed by `gnet_mark_partner_cancel` inside `after()`, with one
attempt. The comment says the engine's rule (a cancelled booking accepts only CANCEL or REJECT) covers the gap. That
rule lives in `gnet_push_plan` only. `gnet_push_claim` never reads `bookings.status`, so rows planned before the
partner's cancel (a `failed` ASSIGNED in its retry cycle, a `pending` back-fill) are still handed out and sent. If the
stamp fails (database error, `after()` unavailable) nothing retries it: the watchdog keeps sending the old codes to a
reservation the partner cancelled, and the booking never shows "Exchange with the partner is closed".
**Fix:** Call the RPC before the response (it is one short transaction, well inside the 3-second budget) and log on
failure, or add the rule to the claim so the ledger is safe on its own:
```sql
-- in gnet_push_claim, after the head row is found
SELECT b.status INTO v_status FROM public.bookings b WHERE b.id = p_booking_id;
IF v_status = 'cancelled' AND NOT (v_head.kind = 'status' AND v_head.code IN ('CANCEL', 'REJECT')) THEN
  UPDATE public.gnet_status_pushes s SET state = 'superseded', lease_until = NULL, next_attempt_at = NULL
   WHERE s.id = v_head.id;
  -- then look for the next head
END IF;
```

### WR-03: The claim lease is shorter than the longest possible send, and the record is not tied to the claim

**File:** `lib/gnet-push-state.ts:55`, `lib/gnet-client.ts:246-305`, `lib/gnet-token.ts:147-161`, `supabase/migrations/111_gnet_status_pushes.sql:460-469`
**Issue:** `GNET_PUSH_LEASE_SECONDS` is 45. One `pushGnetStatus` call can take: token (Gateway 10 s, then Core 10 s),
POST 10 s, and on a 401 a forced token (20 s) and a second POST (10 s), about 60 s; the non-GUID 400 branch adds
another round. The Upstash calls in `gnet-token.ts:33-65` have no timeout at all. So during a GNet slowdown a lease
can run out while the first sender is still in flight. The watchdog then claims the same row and sends it a second
time. `gnet_push_record` only checks `state = 'sending'`, not who claimed: the first sender's late `failed` is applied
to the second claim, and the second sender's `delivered` is then ignored because the row is no longer `sending`. The
row stays `failed` although GNet has the code, and it is sent again.
**Fix:** Give one send a hard deadline below the lease (one `AbortSignal` for the whole of `pushGnetStatus`, for
example 30 s, and a timeout on the Upstash calls), and fence the record: return `lease_until` (or an attempt number)
from `gnet_push_claim`, pass it to `gnet_push_record`, and ignore a record whose value does not match the row.

### WR-04: The drain has no time budget and the routes that run it set no `maxDuration`

**File:** `lib/gnet-push.ts:43, 486-559`, `app/api/admin/bookings/[id]/gnet-resend/route.ts:1-4, 56`
**Issue:** One drain may claim up to 10 rows, each with a send of up to 10 s (more with token calls) and a 1-second
pause. `gnet-resend` awaits the drain inside the request; `gnet-decline`, `gnet-close`, `assign`, `partner-price` and
the status paths run it in `after()`, which shares the function's time limit. None of these routes exports
`maxDuration` (only `app/api/integrations/dispatch` does, 60 s, and a full back-fill against a slow GNet can pass
that too). A function killed between the send and the record leaves the row `sending` and the code is sent twice once
the lease expires. The header comment of `gnet-resend` ("the answer waits for at most one 10-second call") is wrong:
a successful slow send is followed by the next row.
**Fix:** Stop claiming when the elapsed time passes a budget, and let the watchdog take the rest:
```ts
const startedAt = Date.now()
for (let claims = 0; claims < MAX_CLAIMS_PER_DRAIN; claims += 1) {
  if (Date.now() - startedAt > DRAIN_BUDGET_MS) return { sent, stop: { reason: 'busy' } }
  // ...
}
```
Export `maxDuration` on the routes that drain, and correct the `gnet-resend` comment.

### WR-05: A failed plan call loses CANCEL and NO_SHOW with no retry and no signal to the office

**File:** `lib/gnet-push.ts:646-652`
**Issue:** When `ledger.plan` throws, one log line is written and the function returns. No ledger row and no outbox
row exist, so nothing retries. The doc comment accepts this. The effect is still a hole in the phase's guarantee: a
chain code is re-planned by the next transition, but CANCEL and NO_SHOW are the last transition of the booking. The
partner is never told, and the booking view shows no failure marker and no "Send again" (nothing is waiting). The
production database has hung before (the Nano memory outage), and the plan call runs right after the status write,
so both fail together or the plan fails alone.
**Fix:** Retry the plan a few times inside `after()`, and when it still fails enqueue a fallback through
`enqueueOutboxEvent` (a `gnet.push` row for the booking). For that fallback to work the watchdog handler must plan
before it drains: derive the target from the current `bookings.status` with `prestigoToGnetStatus` and call
`ledger.plan` first (it is idempotent: `already_planned`).

### WR-06: A failed read of the driver or booking sends the code once, without chauffeur data, and marks it delivered

**File:** `lib/gnet-push.ts:49-97` (lines 56-61, 75-80)
**Issue:** `loadPushDetails` ignores the `error` of both Supabase reads: a failed read gives `data: null`, the
function returns what it has, and the status goes out. With the bookings read failed there is no `providerResNo`, so
the body carries the partner's number in `resNo` (`gnet-client.ts:150`) and no chauffeur or vehicle. The function is
older than this phase, but its trade-off changed: the ledger now records that send as `delivered` and never repeats
it, so ASSIGNED can reach the partner once and for all without a driver, and an `update` row, whose only purpose is
the new driver, can be delivered empty. The engine now has cheap retries, so "best effort" is the wrong choice here.
**Fix:** Check `error` on both reads and throw; the drain records a failed attempt and the watchdog retries.
```ts
const { data: booking, error: bookingErr } = await svc.from('bookings')...
if (bookingErr) throw new Error('bookings read failed')
```
Keep "no driver assigned" (no row, no error) as the normal case.

### WR-07: The ledger read for a page of bookings has no row limit handling

**File:** `lib/gnet-booking-info.ts:289-293`
**Issue:** `readLedgerRows` reads `gnet_status_pushes` for every GNet booking on the page with one `.in()` query and
no ordering or paging. PostgREST returns at most 1000 rows by default. The dispatch route attaches up to 500 bookings
(`app/api/admin/bookings/dispatch/route.ts:15-16`), a booking has seven chain rows plus superseded rows, and `update`
rows are append-only. Past roughly a hundred GNet bookings in range the answer is cut silently: delivered rows go
missing ("Nothing sent to GNet yet"), failed rows go missing (no red marker on the board). Production has about 25
partner bookings today, so this is not live yet; it grows with volume and fails silently.
**Fix:** Page the read with `.order('seq').range(from, to)` until a short page comes back, or read in chunks of
booking ids. A SQL function that returns one summary row per booking is the durable fix.

### WR-08: A Core login outage is reported to the operator as "GNet refused our sign-in"

**File:** `lib/gnet-token.ts:120-161`, `lib/gnet-push.ts:386-388, 536`
**Issue:** `classifyGnetPushError` treats `GnetTokenError AUTH_FAILED` as a sign-in refusal and sends the D-11 alert.
`fetchNewToken` throws `AUTH_FAILED` whenever both logins give no token, and `fetchCoreLegacyToken` turns a network
error, a timeout and a 5xx into a plain reason ("core login fetch failed", "core login returned 503"). In production
the Gateway login always answers "Unauthorized" (the Core legacy token is the working path), so any outage of
`core.grdd.net` produces the email "GNet refused our sign-in ... Check the GNet login in the Vercel environment",
which sends the operator to the wrong place. A missing `GNET_GRIDDID` (`gnet-client.ts:254`) produces the same email
with the same advice about `GNET_UID` / `GNET_PW`.
**Fix:** In `fetchCoreLegacyToken` throw `GnetTokenError('NETWORK_ERROR', ...)` for a fetch failure, a timeout and a
5xx, and keep `AUTH_FAILED` for a real refusal (401 / 403, `success !== true`, `mfaRequired`). Give the missing
GRiDD id its own detail text in the alert.

### WR-09: Both operator alerts can be lost without a trace

**File:** `lib/gnet-push.ts:419-459`, `lib/email.ts:907-957`
**Issue:** `alertSignin` wins the one-hour window (`gnet_claim_auth_alert`) before the email is sent.
`sendGnetPushAlert` returns silently when `MANAGER_EMAIL` is not set and swallows a Resend error, so a failed send
still holds the window for an hour. The exhausted alert is sent once, from the drain that recorded the sixth failure;
a failed send is never repeated. D-11 depends on both emails.
**Fix:** Let `sendGnetPushAlert` return a boolean; log `MANAGER_EMAIL` missing as an error; for the sign-in alert
claim the window only after a successful send (or clear the `gnet_auth_alert_at` row on failure); for the exhausted
alert, send it through an outbox row so it is retried.

### WR-10: Declining a reservation does not tell a driver who was already offered or accepted it

**File:** `supabase/migrations/111_gnet_status_pushes.sql:581-592`, `app/api/admin/bookings/[id]/gnet-decline/route.ts:62-101`
**Issue:** The decline moves the booking to `cancelled` inside SQL, so none of the side effects of the cancel flow
run. The assign route inserts an assignment row and emails the driver for a `pending` booking too
(`assign/route.ts:82-90, 185-236`), and the driver can accept. `lib/payments/cancel.ts:279-304`
(`notifyAssignedDriver`) emails the accepted driver on a cancel; the decline route has no such step, so the driver
keeps a trip that no longer exists.
**Fix:** In the decline route's `after()`, look up the accepted assignment and send the same "Trip cancelled" email
(export `notifyAssignedDriver` or move it to a shared module), deduped through `logEmail` as the cancel flow does.

### WR-11: The mid-trip driver change writes `bookings.driver_id` without checking the status it read

**File:** `app/api/admin/bookings/[id]/assign/route.ts:134-147`
**Issue:** The phase extends the reassign branch from `assigned` to `en_route`, `on_location` and `on_board`. The
write is `.update({ driver_id }).eq('id', bookingId)`, based on a status read several queries earlier. The terminal
check at line 75 uses the same stale read. During a live trip the driver's own step (complete, no-show) can land in
between, and the driver of a finished booking is then rewritten. That field feeds the driver's trip link and the
completed-trip records. The pattern existed for `assigned`; the phase moves it to the statuses where a concurrent
driver action is normal.
**Fix:** Make the write a compare-and-set and treat no row as a conflict:
```ts
const { data: moved, error: updateErr } = await supabase
  .from('bookings').update({ driver_id: driverId })
  .eq('id', bookingId).eq('status', previousStatus).select('id')
if (!updateErr && (!moved || moved.length === 0)) { /* status changed: report it, plan no update push */ }
```

## Info

### IN-01: The decline and close routes return a push summary taken before the push runs

**File:** `app/api/admin/bookings/[id]/gnet-decline/route.ts:95-109`, `app/api/admin/bookings/[id]/gnet-close/route.ts:99-109`, `components/admin/BookingDetailPanel.tsx:777-780`
**Issue:** The summary is read while REJECT / CLOSE is still `pending`, so the panel shows "Nothing sent to GNet yet"
(or "Awaiting close") with a "Send again" button until the list reloads. When the summary read fails the patch sets
`push: null` and the "Declined by us" mark is missing until reload.
**Fix:** Refetch the booking a few seconds after the action, or hide "Send again" while the head row is `pending` or
`sending` and younger than the lease.

### IN-02: Raw error codes are shown to the office

**File:** `components/admin/gnet/GnetPushBlock.tsx:94`, `components/admin/gnet/GnetCloseTripDialog.tsx:90`, `components/admin/gnet/GnetDeclineDialog.tsx:28-31`
**Issue:** The office sees `nothing_to_send`, `exchange_closed`, `already_closing`, `not_completed`, `not_pending` as
text.
**Fix:** Map the known codes to sentences, as `ERROR_TEXT` already does for `already_declined`.

### IN-03: Unused code and a second source for the CLOSE total

**File:** `lib/outbox.ts:111`, `lib/gnet-push-state.ts:24, 41`, `lib/gnet-push.ts:111, 625`
**Issue:** `gnetPushKey`, `GNET_TERMINAL_CODES` and `isGnetTerminalCode` are used by tests only. The `amountEur` input
of `pushGnetForTransition` is never read. The `extras` column (`reason_code`, `total_eur`) is written by the plan and
never read by the engine; CLOSE carries its total both in `extras.total_eur` and in `gnet_bookings.closed_total_eur`,
and only the second is sent.
**Fix:** Remove the unused exports and the dead parameter, or note why they stay; drop `total_eur` from `extras` or
document that the column is the only source.

### IN-04: The ledger double is looser than the SQL it stands for

**File:** `tests/helpers/gnet-ledger-double.ts:248-298, 347-357`
**Issue:** `planClose` stores the total and plans CLOSE without the `not_completed`, `already_closing` and
`bad_total` refusals of `gnet_close_trip`; `planReject` cancels the booking without the `not_pending` and
`already_declined` refusals. `record` accepts any result (an unknown one becomes `refused`) where SQL raises.
`gnet_push_manual_resend` and `gnet_mark_partner_cancel` have no double, so their rules are covered by the smoke only.
**Fix:** Add the refusals to the two helpers, throw on an unknown result, and add `manualResend` / `markPartnerCancel`.

### IN-05: The 60-second values are written twice, and the claim accepts a NULL lease

**File:** `supabase/migrations/111_gnet_status_pushes.sql:319, 389, 724`, `lib/gnet-push-state.ts:53, 59`
**Issue:** The watchdog delay is `interval '60 seconds'` in SQL and `GNET_PUSH_WATCHDOG_SECONDS` in TypeScript; a
change in one place leaves the other behind. `gnet_push_claim` does not validate `p_lease_seconds`: NULL gives a NULL
`lease_until`, and such a row is never "busy".
**Fix:** Pass the delay as an argument, or state the pairing in both places; raise on a NULL or non-positive lease.

### IN-06: The watchdog publish result is ignored, and every watchdog row of a stuck booking ends as failed

**File:** `lib/gnet-push.ts:577-586`, `lib/gnet-push-deliver.ts:67-70`
**Issue:** When the QStash publish returns false (no site URL, QStash error) the first retry waits for the daily
sweep while the booking view promises "Next attempt at" one minute later. Each plan adds its own outbox row, so a
booking with an exhausted head ends with several `failed` rows (`push_exhausted`) in the outbox page and in the
sweep's failed count.
**Fix:** Log the false result with the booking id; complete later watchdog rows of an already exhausted head as
`skipped`.

### IN-07: Two notes in the trip editor can say something that did not happen

**File:** `app/api/admin/bookings/[id]/partner-price/route.ts:124-146`, `components/admin/TripEditPanel.tsx:241-242`
**Issue:** `gnet_update: 'queued'` is decided from the booking status before the plan runs; the plan may answer
`nothing_delivered` or `covered_by_open`, and the note still says GNet receives the new price with the current
status. The note read on load uses the legacy `last_push_error`, which stays set when the failed row is superseded by
a partner cancel.
**Fix:** Word the note as "queued for GNet", and read the note from `booking.gnet.push` instead of the legacy columns.

### IN-08: The partner CANCEL branch writes `bookings.status` directly (older than this phase)

**File:** `app/api/gnet/farmin/route.ts:202-208`
**Issue:** The status is set with a plain `update`, not through `advance_booking_status`, so the status log has no
row for a partner cancel. The phase context lists the single status writer as a locked rule. The lines are outside
the phase diff; noted because the new stamp sits right below them.
**Fix:** Move the cancel into one RPC that calls `advance_booking_status` and `gnet_mark_partner_cancel` in one
transaction (this also closes WR-02).

### IN-09: The decline comment cleaner leaves some line separators in

**File:** `lib/gnet-push-state.ts:102-113`
**Issue:** The cleaner removes U+0000-U+001F and U+007F. U+0085, U+2028, U+2029 and the other C1 controls stay, so
the "one line" promise does not fully hold for pasted text.
**Fix:** Extend the class to `[\u0000-\u001F\u007F-\u009F\u2028\u2029]`.

---

_Reviewed: 2026-12-18T14:27:55Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
