---
phase: 101-driver-gps-to-gnet
scope: phone and office side (client review; the route, the relay and the migration have their own reviewer)
reviewed: 2026-12-23T00:44:58Z
depth: deep
diff_base: 523cee21
head: 961e9a81
files_reviewed: 13
files_reviewed_list:
  - app/(internal)/driver/trip/[token]/useDriverPosition.ts
  - app/(internal)/driver/trip/[token]/PositionStatusLine.tsx
  - app/(internal)/driver/trip/[token]/TripScreen.tsx
  - app/(internal)/driver/trip/[token]/TripScreenForToken.tsx
  - app/(internal)/driver/trip/[token]/ConfirmStepDialog.tsx
  - lib/gnet-position-info.ts
  - lib/gnet-booking-info.ts
  - lib/gnet-position-rules.ts
  - components/admin/gnet/GnetPositionLine.tsx
  - components/admin/gnet/GnetPushBlock.tsx
  - components/admin/dispatch/BoardCard.tsx
  - app/api/driver/trip/[token]/position/route.ts
  - supabase/migrations/123_driver_position.sql
findings:
  critical: 1
  warning: 6
  info: 9
  total: 16
status: issues_found
---

# Phase 101: Code Review Report (phone and office side)

**Reviewed:** 2026-12-23T00:44:58Z
**Depth:** deep (cross-file)
**Files Reviewed:** 13 (11 in scope; the position route and migration 123 were read for the contract only)
**Status:** issues_found

## Summary

Reviewed: the phone hook, the status line, the three changed trip-screen files, the office read and its two screen
parts, and the shared rules module, against 101-CONTEXT (D-01..D-36, A-01..A-15) and the summaries 05 to 09.

How the findings were verified: every finding below was read in the code. The hook findings and the office findings
were also RUN against the real modules with a scratch probe outside the repository (same doubles as
`tests/use-driver-position.test.tsx`; 21 probe cases, nothing written into the worktree, no request to GNet or to a
database). The five test files of this side were run as they are: 320 passed. Where a finding depends on what a real
browser does, it says "uncertain".

What held under attack (no finding):

- **Stop is complete.** On leaving the window, on unmount, on a token change, on `closed`, `unavailable` and
  `invalid_token`: the watch is cleared, the timer is cleared, the wake lock is released (also one granted after the
  stop), the open request is aborted, a late answer of the browser to a pending one-shot fix is dropped, and a fix
  delivered to the old watch sends nothing. React strict mode leaves exactly one live watch and one held lock. A request
  in flight cannot restart sharing. Token change and strict mode are not pinned by a test (IN-09), but the probe
  confirms them.
- **No coordinate outside memory.** The fix lives in one ref and one request body. Nothing goes to storage, a URL,
  React state, the DOM (`data-state` carries the state word only) or the console. There is no error reporter in the app
  and the driver service worker has no fetch handler.
- **Switch off / other bookings.** Without the prop the hook's effect returns at once, no request is made and no
  element is added; `attachGnetInfo` runs nothing new. The "held answered status" in `TripScreen` is a render-time
  derivation that ends in two renders and does not touch `submit`, the step control, the stop marks, the partner block,
  the test mark or the help chat. All ten booking statuses are covered by the office window sets.
- **Office read.** A failed or pre-migration read gives `unknown` for rows inside the window only, logs a tag and a
  code, and leaves every other field as it was. No coordinate, name or phone enters an admin payload. `gps_` is named
  in `lib/gnet-position-info.ts` only. No hard-coded colour and no `€` in the new files.

Main concerns: the hook has no notion of "the phone answers, but with a fix we cannot use" (CR-01), and three more
paths in which the driver's line or the office line says something that is not true (WR-01 to WR-05).

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-01: A phone that only gives coarse fixes is neither sharing nor failing: "Getting your position…" for ever, or "Sharing…" while nothing is sent, and dispatch gets no reason

**File:** `app/(internal)/driver/trip/[token]/useDriverPosition.ts:193-205` (`keep`), `:241-244` (fresh fix success), `:289-292` (`sendPosition`)

**Issue:** `keep` drops a fix that `isUsableFix` refuses (accuracy over 1000 m, a zero coordinate, a non-number) and
returns false. That is all it does: no error is counted, no state is set, nothing is reported. A fresh fix that
succeeds with such a position ends through `done()` without an error code. `sendPosition` then finds no sample, or one
older than 60 s, and returns without touching the state.

Scenario A (from the start). iPhone with "Precise Location" off for Safari or the installed app, or an Android phone
in network-only location mode: every fix arrives with `accuracy` of a few kilometres. Input: watch success
`{latitude: 50.1008, longitude: 14.2632, accuracy: 1500}` every 30 s for 10 minutes. Observed with the probe: state
stays `starting`, **0 requests**. The driver reads "Getting your position…" for the whole approach, is never told what
to change, and no `unavailable` report is sent, so the office reads "waiting for the first position" and then
"none for N min" without a reason (D-07, D-28, success criterion 3).

Scenario B (after a good start). One good fix is accepted (state `sharing`), then the car enters a garage and only
coarse fixes arrive (watch and one-shot both succeed with `accuracy: 1500`). Observed: the old fix is sent again at
30 s (`ageMs: 30000`) and at 60 s (`ageMs: 60000`), then nothing is sent any more, and the state is **`sharing` for the
next 9 minutes** with 0 reports. The driver reads "Sharing your position with the partner" while the office reads
"none for N min".

The existing case `never sends a fix coarser than 1000 m` pins only that nothing is sent, not what the driver sees.

**Fix:** treat "no usable fix for too long" as the phone having no position. Do not count single coarse fixes (the
first fix of a cold GPS is often coarse and is refined seconds later); count time:

```ts
// in sendPosition, instead of the silent return
if (ageMs > POSITION_MAX_FIX_AGE_MS) {
  phoneGaveUp('unavailable') // drops the sample, sets the state, reports once
  return
}
```

and for the phone that never had a usable fix, one timer at the start of the activation (for example 60 s, cleared by
the first `keep` that returns true and by `halt`) that calls `phoneGaveUp('unavailable')`. A sentence of its own
("Your phone gives only an approximate position. Turn on Precise Location …") would be better than the generic
"no position" one, but that is owner copy. Add the two scenarios as tests.

## Warnings

### WR-01: After a refused permission the report to dispatch is sent once; an answer that is lost or refused is never repeated

**File:** `app/(internal)/driver/trip/[token]/useDriverPosition.ts:181-187` (`phoneError`), `:277-282` (`sendReport`), `:330-333` (`run`)

**Issue:** on PERMISSION_DENIED the hook sets `looping = false` and clears the timer. `sendReport` keeps a lost report
in `unsent`, but `unsent` is picked up only by `run(true)`, and with no timer `run(true)` is called only by `online`
and by a return to the screen. Two gaps:

1. Lost answer, no event. The driver refuses the prompt right after "On my way" in a place with a weak signal: the
   fetch fails (`TypeError`), or the route answers 500, or the 10 s cap aborts it. `navigator.onLine` never changed, so
   no `online` event comes. Observed: `[{state:'denied'}]` is the only request in the next **30 minutes**. The same
   holds for `unavailable` from a missing geolocation or a throwing watch before the first fix.
2. Refused answer. The route answers 429 (30 a minute per IP; phones behind one carrier address share it). `readAnswer`
   returns `skipped`, `sendReport` stores nothing, `reported` stays `denied`. Observed: it is not sent again even after
   a return to the screen (the watch is registered again, the phone refuses again, `reported === off` returns early) and
   after `online`.

In both cases dispatch reads "waiting for the first position" and then "none for N min" instead of "not shared.
Location is refused on the driver's phone" (D-28). The summary of 101-06 promises "sent once more on the next send";
after a refusal there is no next send.

**Fix:** give the unsent report its own retry instead of relying on the position timer, and treat `skipped` like `lost`:

```ts
const sendReport = async (off: PositionOffState) => {
  toReport = null
  const answer = await post({ state: off })
  if (stopped || stopOn(answer)) return
  if (answer === 'lost' || answer === 'skipped') unsent = off
}
// in run(), finally:
if ((looping && (sent || timer === null)) || (unsent !== null && timer === null)) schedule(delay)
```

(`schedule` already calls `run(true)`, which moves `unsent` to `toReport`; with `looping` false no position is sent and
no prompt is shown.)

### WR-02: A run of refused sends leaves "Sharing your position with the partner" on screen

**File:** `app/(internal)/driver/trip/[token]/useDriverPosition.ts:71-73` (`readAnswer`), `:296-311` (`sendPosition`)

**Issue:** `skipped` (429, 403, 413, any 400 other than `invalid_token`) matches no branch after the send, so the state
is whatever it was. Input: one accepted position, then the route answers 429 to every send. Observed: 41 requests in 20
minutes, state `sharing` throughout. One skipped send is a stated owner choice ("skips one send instead of stopping");
an unbounded run of them showing "Sharing…" is not. The same happens with a 403 from the CSRF check.

**Fix:** count them: after two `skipped` answers in a row set `offline` (the existing "No connection to the office, so
your position is not shared right now" is true enough), and reset the counter on `accepted` / `wait`.

### WR-03: While the route answers `wait`, the driver reads "Getting your position…" for the whole approach, and an outdated problem sentence stays

**File:** `app/(internal)/driver/trip/[token]/useDriverPosition.ts:304-311`

**Issue:** `wait` means the phone HAS a position and our server will not pass it on yet (EN_ROUTE has not reached GNet,
D-18). The state stays `starting`. When the EN_ROUTE push is stuck (GNet down, push failed or exhausted) this lasts the
whole window. Input: route answers `wait` for 20 minutes. Observed: 46 positions sent, state `starting`, the line says
"Getting your position…". The driver has nothing to fix on his phone but is told his phone is still searching.

Second effect of the same lines: `setState((now) => (now === 'paused' || now === 'offline' ? back : now))` leaves
`denied` and `unavailable` untouched. Input: sharing, two watch timeouts (`unavailable`), then a new fix and `wait`
answers (pacing or a pending EN_ROUTE). Observed: 11 positions sent, the line still says "Your phone has no position
right now". The stale-answer case is already excluded two lines above by `gaveUp !== gaveUpBefore`, so a `wait` that
reaches this point always belongs to a position the phone gave after it recovered.

**Fix:** on `wait` set the state unconditionally (`setState(back)`), and give "have a position, waiting for the office"
a sentence of its own once the six short retries are used up (owner copy), instead of "Getting your position…".

### WR-04: Office: a driver put on the trip inside the window reads "none for N min" from the first second, N counted from EN_ROUTE

**File:** `lib/gnet-position-info.ts:180-185` (silence), `:239-240` (current assignment)

**Issue:** the silence counts from the later of the last delivery and EN_ROUTE's delivery, "so the phone has its first
two minutes". Both times belong to the booking or to the previous driver's row. A driver change at `en_route` or
`on_location` is a supported office action that keeps the status (`app/api/admin/bookings/[id]/assign/route.ts:244`),
and the new assignment row starts with no facts. Input: EN_ROUTE delivered 10:00:00, driver d1 shared until 10:20:00,
the office puts d2 on the trip at 10:20:30, the list is read at 10:20:35. Observed:
`{state:'none', silentMinutes:20, deliveredCount:0}`. The booking view says "Driver position: none for 20 min." and
the board raises "No position" with the title "No driver position at GNet for 20 min", five seconds after the new
driver got the trip and before his phone could have opened it.

**Fix:** the select already reads `created_at` of the assignment. Count from the later of the three:

```ts
const since = [deliveredMs, instant(window.enRouteAt), instant(facts?.created_at)].filter(...)
```

(`PositionFacts` needs the field; `pickCurrentAssignment` already returns the whole row.) Add the case to
`tests/gnet-position-info.test.ts`.

### WR-05: Office: a refusal reported while the relay of the previous position is still running is never shown as "not shared"

**File:** `lib/gnet-position-info.ts:160-164` (`afterDelivery`), `:172-175`

**Issue:** `not_shared` needs `gps_phone_state_at` to be later than `gps_last_delivered_at`. The delivery stamp is
written when the RELAY ends (after the answer to the phone, up to 8 s later), not when the position passed the gate.
The hook sends a queued report in the same `run` loop directly after the position's answer, so in this order the
report's stamp is the older one. Input: position passes the gate 10:05:00, the phone refuses Location and the report
is noted 10:05:01, the relay records the delivery 10:05:03. Observed: 10:05:10 `arriving`, 10:08:20 `none`
(`phoneState: null`), one hour later still `none for 54 min`. The stamp is written only on a change
(`migration 123:170`) and the hook does not report the same state twice, so the reason never appears.
Likelihood: low (the phone must give up within the seconds around a send), but when it happens it lasts the whole
window.

**Fix:** the stamp comparison is not needed for the phone state: every position that passes the gate writes
`gps_phone_state = 'sharing'` (`migration 123:185`), so `denied` / `unavailable` in the column already means "the
phone's last word". Decide on the column alone and keep `afterDelivery` for the error code only:

```ts
if (phone === 'denied' || phone === 'unavailable') return { ...summary, state: 'not_shared', phoneState: phone }
```

### WR-06: Watch errors that arrive while the page is hidden count against the phone (uncertain on real browsers)

**File:** `app/(internal)/driver/trip/[token]/useDriverPosition.ts:218` (watch error callback), compare `:237`

**Issue:** the silent one-shot fix is excused while the page is hidden ("silence while the page is hidden says nothing
about the phone"), the watch's error callback is not. Input: sharing, page hidden (Waze in front), two watch errors
with code 3. Observed: state `unavailable` and a queued report; on the return the first request is
`{state:'unavailable'}`, so dispatch is told "The driver's phone has no position" for a phone that was only in the
background, and the driver reads the problem sentence instead of "Sharing was paused…" until the next accepted
position. **Uncertain:** whether iOS Safari, the installed iOS app or Android Chrome deliver watch timeouts to a hidden
page at all cannot be told without a phone (101-06 lists it as unproven). The code path itself is verified.

**Fix:** `(error) => { if (error.code === PERMISSION_DENIED || !hidden()) phoneError(error.code) }`, and set
`errorsInRow = 0` in `onVisibility` on the return.

## Info

### IN-01: "Sharing was paused … Starting again…" is shown although nothing was shared yet

**File:** `app/(internal)/driver/trip/[token]/useDriverPosition.ts:362`
**Issue:** any return to the screen sets `paused` unless the state is `denied` / `unavailable`, also from `starting`
and with `looping` false. Input: "On my way", the driver opens Waze before the first fix, comes back. Observed: state
`paused`, 0 requests, and no one-shot fix is ever asked for before the first watch fix (the hook then depends on the
watch alone). If a system permission dialog hides the page on some phone, the first sentence the driver reads after
allowing Location is this one.
**Fix:** `setState((now) => (now === 'sharing' || now === 'offline' ? 'paused' : now))`.

### IN-02: `stoppedForGoodRef` outlives a token change

**File:** `app/(internal)/driver/trip/[token]/useDriverPosition.ts:90, 94, 162`
**Issue:** `invalid_token` for token A keeps the hook dead for token B on the same component instance (probe: no new
watch after the rerender). Not reachable today: no code rotates a `trip_token`, and another trip is another page. It
contradicts the header's "token change" stop/start symmetry and would bite a future "new link" feature.
**Fix:** reset the ref when `token` changes, or keep the dead token in the ref instead of a boolean.

### IN-03: The stated age starts at the callback, not at the browser's fix time; one fix is sent up to three times

**File:** `app/(internal)/driver/trip/[token]/useDriverPosition.ts:32, 196, 291`
**Issue:** `at: Date.now()` is the moment the callback ran. With `maximumAge: 10_000` on the watch the browser may hand
over a fix it took up to 10 s earlier; the probe sends `ageMs: 0` for it. The server's 60 s bound (A-03) is therefore
up to 70 s in fact. Separately, a held fix is sent again at 30 s and 60 s with a fresh server time on the wire. Both
are inside what A-04 accepts ("at most 60 s"), but the bound is softer than the text says.
**Fix:** `at: Math.min(Date.now(), position.timestamp)` when `timestamp` is a plausible epoch value (within the last
minute), else `Date.now()`; or set `maximumAge: 0` on the watch.

### IN-04: The watch stays registered while the page is hidden

**File:** `app/(internal)/driver/trip/[token]/useDriverPosition.ts:316-324, 354-365`
**Issue:** D-03 says positions are READ while the screen is visible. The hook only stops SENDING while hidden; the
watch is not cleared (probe: 0 `clearWatch` calls in 5 hidden minutes) and a fix that arrives is kept in the ref.
Phones suspend the watch themselves; a desktop browser does not, so there the position is read for as long as the tab
is hidden inside the window. Nothing leaves the device.
**Fix:** either clear the watch on `hidden` and register it again on the return (costs a possible re-prompt on phones
set to ask every time), or state in D-03 / the hook header that reading may go on while hidden.

### IN-05: `GnetPositionLine` needs `booking_source`, which `GnetPushBlock` does not declare

**File:** `components/admin/gnet/GnetPositionLine.tsx:15-18`, `components/admin/gnet/GnetPushBlock.tsx:120, 366`
**Issue:** `positionOf` returns null unless `booking.booking_source === 'gnet'`, but the prop type of `GnetPushBlock`
is `Pick<AdminBooking, 'id' | 'status' | 'gnet' | 'driver_id' | 'trip_vehicle' | 'trip_vehicle_unread'>`. It works
only because `BookingDetailPanel` passes the whole booking. A caller (or a test) that passes exactly the declared
shape gets no line and no type error (probe: empty output without the field). The check is also redundant:
`gnet.position` exists on partner rows only.
**Fix:** add `'booking_source'` to the `Pick`, or drop the source check in `positionOf`.

### IN-06: For 15 minutes after an `http_401` the line hides the real failure code, or shows the old one

**File:** `lib/gnet-position-info.ts:169`, `components/admin/gnet/GnetPositionLine.tsx:31`, `supabase/migrations/123_driver_position.sql:268`
**Issue:** inside the 15 minute pause the database keeps `http_401` and its time and stores no newer code. Two results
on screen: (a) a delivery that needed a new sign-in stores `http_401` with the SAME instant as the delivery, so
`afterDelivery` is false and every later failure in the pause reads "Driver position: none for 10 min." with no code,
also when GNet answers 403 to everything; (b) with nothing delivered, a first `http_401` stays as "Last error:
http_401." while the later answers differ. 101-08 notes (b); (a) is not noted. The cause is in the migration (the
other reviewer's scope); here it is the reason the office line cannot be trusted for the error code in that quarter of
an hour.
**Fix:** keep the pause in a column of its own (`gps_renew_paused_until`) so that `gps_last_error` can always be the
last error; or say in the line "Last error: … (may be older)".

### IN-07: Accessibility of the chip and of the status line

**File:** `components/admin/gnet/GnetPositionLine.tsx:90-98`, `components/admin/dispatch/BoardCard.tsx:296-298`, `app/(internal)/driver/trip/[token]/PositionStatusLine.tsx:38-47`
**Issue:** (1) the chip's reason is in `title` on a span that cannot be focused: not shown on a touch screen, not
reachable by keyboard, and one label "No position" stands for two different facts (silence, a phone that refuses). In
the "+N" overflow only the label is named. The booking view says the reason, so this is a convenience gap. (2) The
live region is rendered together with its first sentence and removed at `off`; several screen readers announce only
changes inside a region that already exists, so the first sentence, and "Location is off…" when it is the first one,
may never be spoken (101-07 lists this as unproven).
**Fix:** (1) two labels ("No position" / "Position off"), or `aria-label` with the reason on the chip; (2) keep one
empty `role="status"` element mounted for the life of the trip screen and put the sentence into it.

### IN-08: "Sharing your position with the partner" is our server's word, not GNet's

**File:** `app/(internal)/driver/trip/[token]/useDriverPosition.ts:298-303`, `app/(internal)/driver/trip/[token]/PositionStatusLine.tsx:12`
**Issue:** `accepted` is given before the relay runs. When GNet refuses every position (403, a paused sign-in, a busy
slot) the driver still reads "Sharing your position with the partner" for the whole window; only the office line is
true. This follows from the design (the phone is answered first) and is not a bug of the hook, but the sentence
promises more than the phone can know.
**Fix:** owner copy ("Sending your position to the office for the partner"), or let the gate answer a fifth word when
the last N relays of this assignment failed.

### IN-09: Guarantees that no test pins

**File:** `tests/use-driver-position.test.tsx`, `tests/gnet-position-info.test.ts`
**Issue:** not pinned although claimed: the stop and restart on a TOKEN change (no case rerenders with another token),
React strict mode (double start), what the state is after coarse fixes (CR-01), a run of `skipped` answers (WR-02),
watch errors while hidden (WR-06), a driver change inside the window and the report-before-delivery order on the
office side (WR-04, WR-05). The first two hold today (probe), so these are missing guards, not failures.
**Fix:** add the cases; the probe scenarios of this review can be copied as they are.

---

_Reviewed: 2026-12-23T00:44:58Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_
