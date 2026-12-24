---
phase: 101-driver-gps-to-gnet
scope: re-review of the fixes made after the first code review (gap plans 101-15 to 101-22)
reviewed: 2026-12-23T02:41:27Z
depth: deep
diff_base: a9f59dee
head: f48ec542
files_reviewed: 11
files_reviewed_list:
  - supabase/migrations/123_driver_position.sql
  - .planning/phases/101-driver-gps-to-gnet/101-02-smoke-123.sql
  - lib/gnet-position.ts
  - app/api/driver/trip/[token]/position/route.ts
  - app/(internal)/driver/trip/[token]/useDriverPosition.ts
  - app/(internal)/driver/trip/[token]/PositionStatusLine.tsx
  - app/(internal)/driver/trip/[token]/TripScreen.tsx
  - lib/gnet-position-info.ts
  - components/admin/gnet/GnetPositionLine.tsx
  - components/admin/gnet/GnetPushBlock.tsx
  - scripts/gnet-position-check.sh
findings:
  critical: 0
  warning: 2
  info: 4
  total: 6
original_findings:
  fixed: 19
  partly: 1
  not_fixed: 0
status: issues_found
---

# Phase 101: Code Review Report (re-review of the fixes)

**Reviewed:** 2026-12-23T02:41:27Z
**Depth:** deep (cross-file)
**Files Reviewed:** 11 source files (the nine changed test files were run and read where a pin mattered)
**Status:** issues_found

## Summary

Two questions were asked: is each "Fix now" row of `101-REVIEW-DISPOSITION.md` really fixed, and did the fixes bring
new defects.

1. Of the 20 rows (22 finding ids), **19 are fixed and 1 is fixed only partly** (C-WR-01). None is unfixed.
2. **Six new findings: no blocker, 2 warnings, 4 info.** All six are in the phone hook or follow from it. Nothing new
   was found in the migration, the route, the office read or the script.

How it was verified:

- Every row and every finding was read in the code at `f48ec542`. The two commits made while this review ran
  (`2b4fc466`, `f48ec542`) change planning documents only; the source is the same as at `3daedfe6`.
- The hook was also RUN against the real module with a scratch probe outside the repository (the doubles of
  `tests/use-driver-position.test.tsx`, 28 probe cases). Lines marked "probe" below quote what was observed.
- The nine test files of the fixes were run as they are: 1015 passed. `npx tsc --noEmit`: 25 errors, all under `tests/`,
  none in a file of this phase. ESLint is clean on the eight changed source files, `bash -n` on the script.
- No SQL was executed, no request was sent to GNet or to a database, no `.env` file was read, no source file was
  changed. This report is the only file written into the worktree.

Not verifiable here: migration 123 and its smoke have never been parsed by PostgreSQL; what real phones do (order of
geolocation callbacks, a hidden page, the permission question); GNet's real answers.

## Original findings: fixed, partly, not fixed

| Finding | Verdict | What was walked, and what remains |
|---|---|---|
| C-CR-01 coarse fixes: neither sharing nor failing | **fixed** | Probe A (accuracy 1500 every 30 s, 10 min): `unavailable` at 60 s, one request `{state:'unavailable'}`. Probe B (good start, then coarse watch and one-shot): positions with age 0, 30 000, 60 000, then `unavailable` and one report. A later usable fix is sent at once. |
| C-WR-01 refused-Location report sent once | **partly** | Plain cases are fixed. Probe: every request fails for 30 min: 61 reports, one every 30 s. Answers 429, 408 and 500: repeated until `accepted`, then no timer is left. What remains: a further refusal that arrives after an unanswered attempt stops the repeat for good (new WR-01). The original scenario 2 named exactly that step ("the watch is registered again, the phone refuses again"). |
| C-WR-02 run of refused sends leaves "Sharing…" | **fixed** | Probe: accepted, then 429 to everything: `sharing` after the first, `offline` from the second on, for 20 min. |
| C-WR-03 `wait` answers leave a wrong line | **fixed** | Probe (a): `wait` for 20 min: `starting` during the six short retries, then `waiting`. Probe (b): sharing, two watch timeouts, new fix, `wait`: the "no position" sentence is gone. The first `wait` reads `sharing` there (new IN-02, a limit the plan kept). |
| C-WR-04 driver assigned inside the window reads "none for N min" at once | **fixed** | `lib/gnet-position-info.ts:188-194`: EN_ROUTE 10:00:00, new assignment 10:20:30, read 10:20:35: 5 s of silence, `waiting / first_position`. The assign route inserts a new row for every assignment (`assign/route.ts:156-157`), so `created_at` is that moment. |
| C-WR-05 refusal report older than the delivery stamp never shown | **fixed** | `:178-181` decides on `gps_phone_state` alone. Gate 10:05:00, report 10:05:01, delivery stamp 10:05:03: `not_shared` at every later read. |
| C-WR-06 watch errors while hidden count against the phone | **fixed** | Probe: sharing, hidden, two watch errors code 3, return: the first request is a position, the state `sharing`. The one-shot fix is covered too (`:315`, `:323`). A related gap is new WR-02: the time spent hidden still counts. |
| C-IN-01 "paused… starting again" before anything was shared | **fixed** | Probe: hidden before the first fix, back: `starting`, 0 requests (`:467`). |
| C-IN-02 `stoppedForGoodRef` outlives a token change | **fixed** | Probe: `invalid_token` for token A, rerender with token B: a second watch, `sharing`. The ref holds the token (`:119`, `:211`). |
| C-IN-05 `GnetPushBlock` prop type does not declare `booking_source` | **fixed** | `GnetPushBlock.tsx:120-124` names it; `GnetPositionLine.tsx:12` requires it. `tsc` shows no error in either. |
| C-IN-07 live region mounts with its first sentence | **fixed** | `PositionStatusLine.tsx:81-98`: one `role="status"` element for the life of the sheet, empty at `off`. With sharing off (`enabled` false) it returns null: no element. `TripScreen.tsx:930` passes the same expression the hook gets (`:278`). The chip stays as accepted. |
| C-IN-09 missing tests | **fixed** | Token change, strict mode, coarse fixes, a run of refused sends, hidden errors, driver change and report-before-delivery each have cases; all pass. The paths of new WR-01 and WR-02 have none. |
| S-WR-01 body cap without `content-length` | **fixed** | `route.ts:77-102`: the read stops at the piece that takes the total past 1000 bytes (413) and after 2 s (408), with or without the header. The 4 MB chunked body of the finding is never buffered or parsed. There is no 411, by the orchestrator's change recorded in the disposition. |
| S-WR-02 slot does not bound the rate reaching GNet | **fixed** | `lib/gnet-position.ts:327-334`, `:342`. Scenario 1 (cache read 950 ms): A takes its slot at T+0.95 s, B asks at T+1.02 s and gets `slot_busy`. Scenario 2: the repeat asks for a slot 0.2 s after the first and is not sent. Left, and stated in the header: the gap can be shorter by the difference of two slot answers. |
| S-WR-03 / S-WR-04 / C-IN-06 `http_401` hides later codes; pause slides | **fixed** (SQL text only, never executed) | `123_driver_position.sql:271-277`: the newest code and its time are always stored; the pause is set only when none runs. 10:00:00 delivered with `http_401`, 10:00:30 `http_403`: the row holds `http_403` at 10:00:30 and the office shows it. A trip that keeps meeting 401 gets `renew_allowed` again after 15 minutes. |
| S-WR-05 location request follows redirects | **fixed** | `lib/gnet-position.ts:275`, `:279`, `:258`: `redirect: 'manual'`; a 3xx or an opaque redirect ends as `redirect` after one request. The SQL does not count it as a refusal. |
| S-IN-03 route passes the gate's ids unchecked | **fixed** | `route.ts:199-205`: an accepted position without three non-empty text ids is answered `unavailable`, logs `bad_answer`, relays nothing. |
| S-IN-04 smoke step never asserts `on_board` | **fixed** | Smoke lines 579-583 raise unless the status is `on_board`. `advance_booking_status` (migration 084) has no transition rule that would refuse the move. |
| S-IN-05 script echoes its argument | **fixed, by documentation** | Behaviour is unchanged: an argument that passes the id pattern is shown once in the save question and goes into the read-back address. The header and the comment now say so (lines 20-25, 65-67). An argument that fails the pattern is never printed. Whether GNet's read call could take the id elsewhere was not checked. |
| S-IN-06 script and server judge GNet's answer differently | **fixed** | `READ_SAVE` (lines 182-188) is `saysOk`: an object whose `status` is OK in any case. `READ_REASON` (169-180) blanks token, username and password in any case, as typed and as JSON writes them, longest first, in one pass. |

## What was attacked and held

- **Migration 123.** `gps_renew_paused_until` is written only by the outcome function and only on a recorded
  `http_401` with no running pause; the gate reads it before its own write and derives `renew_allowed` from it alone.
  Counters and both first-of-kind flags are still read under `FOR UPDATE` before the write. Both functions keep
  `search_path = ''`, `lock_timeout = '1s'`, REVOKE from PUBLIC, anon, authenticated and GRANT to service_role. The two
  triggers on `driver_assignments` (113, 121) name no `gps_` column.
- **Smoke.** 37 tokens, in the order of the header list. Each of the pause steps (`renew_cooldown`,
  `pause_not_extended`, `renew_after_pause`, `result_delivered_with_401`) was walked against the function text with the
  values the step sets; every expected value matches. `columns_present` counts ten.
- **Sender.** No request to the location service without a slot taken immediately before it; the 4-second rule stands
  before and after the first slot; nothing starts after the 8 s deadline. The four recording cases are unchanged.
  Both sign-in sites go through the token module, which stores the token before it returns, so a position dropped as
  `late`, `slot_busy` or "no repeat" leaves the new token cached. The one path where a sign-in can be spent without a
  cached token is a sign-in still running when the function ends; it is older than the fixes and stated in the header.
  Time: 1.5 s limiter + 2 s body + 2 s gate, then 8 s send (slots included) + 2 s outcome + 2 s log row = 17.5 s under
  `maxDuration = 20`.
- **Route.** With the switch off: the declared-length check (header only), then `unavailable`; no limiter call, no
  database call, no reader. The reader is cancelled on 413 and on 408 without being awaited; the timer of `within` is
  cleared; a pending read after the cancel settles and is caught.
- **Hook.** Strict mode leaves one watch; a token change stops and starts; after unmount or a left window no timer,
  watch or listener is left in the three states probed (unanswered report, minute armed again after a refusal, a
  one-shot fix that never answers), and a return to the screen or `online` reads nothing. After a refusal the armed
  minute turns `denied` into `unavailable` only when the watch registered last delivered a fix.
- **Office.** `not_shared` no longer reads a time; the silence counts from the latest of the three moments; a start of
  another driver's assignment is not counted (`pickCurrentAssignment`).
- **Script.** One combined pattern, longest alternative first, so a username inside the password leaves nothing behind.

## Narrative Findings (AI reviewer)

## Warnings

### WR-01: A further refusal of Location cancels the repeat of a report the route has not taken

**Classification:** WARNING
**File:** `app/(internal)/driver/trip/[token]/useDriverPosition.ts:234-239` (`phoneError`), `:225` (`phoneGaveUp`), `:451` (`run`)

**Issue:** on PERMISSION_DENIED `phoneError` calls `clearTimer()` and then `phoneGaveUp('denied')`. When `denied` is
already the reported state, `phoneGaveUp` returns at line 225 before `run(false)`. The timer that was cleared is the
only thing that carries the repeat of an unanswered report while the send loop is off, and nothing sets it again.
`unsent` stays `'denied'`, no timer exists, and the report waits for the next return to the screen or `online` event.
This is the remaining half of C-WR-01.

Failing scenario (probe N1): the route answers 500 to everything. The driver refuses Location: report 1, lost. 31 s
later the repeat: report 2, lost. He opens another app and returns: the watch is registered again and report 3 goes out
at once, lost, timer set. The new watch then answers with the refusal. Observed: timers 2 → 0, and **3 requests in the
next 30 minutes** (no fourth). Dispatch reads "waiting for the first position" and then "none for N min".

The same with one watch (probe N1c): route answers 429, refusal, report lost, the watch repeats its refusal: 1 request
in 30 minutes. With `wait` answers and a question answered 4 s after the return (probe N1e): no further request in 30 minutes.

When the refusal arrives while the report is still on its way, the repeat goes on (probe N1b: 10 more requests in the next 5
minutes), because `run`'s `finally` schedules after the answer. So the defect needs the refusal to come AFTER an
unanswered attempt. **Uncertain:** how often real browsers deliver it in that order. It is the normal order on a phone
set to ask every time (the driver answers the question seconds after the return). The code path is verified.

No test covers it: `registers the watch once more on each return…` (line 858) answers every report `accepted`.

**Fix:** keep the repeat alive when nothing new is reported:
```ts
const phoneGaveUp = (off: PositionOffState) => {
  gaveUp += 1
  denied = off === 'denied'
  noPosition = true
  sendNow = false
  sampleRef.current = null
  setState(off)
  if (reported === off) {
    // A report the route has not taken keeps its repeat; a run on its way schedules it itself.
    if (unsent !== null && timer === null && !busy) schedule()
    return
  }
  ...
}
```
Add the three probe scenarios as tests (refusal after an attempt answered 500, 429 and `wait`).

### WR-02: Time spent hidden counts as "the phone has no position": a false report right after a return, which dispatch then keeps

**Classification:** WARNING
**File:** `app/(internal)/driver/trip/[token]/useDriverPosition.ts:375` (age of the held fix), `:291-300` (`awaitFirstFix`, the re-arm at `:295`), `:455-470` (`onVisibility`); read side `lib/gnet-position-info.ts:178-181`

**Issue:** plan 101-18 made the hook give up when the held fix is older than 60 s or when no usable fix came within the
first minute, and it excuses ERRORS a hidden page gets. It does not excuse the TIME the page was hidden. Two paths:

1. Old fix after a pause. Sharing, the driver has a navigation app in front for 90 s, returns. The held fix is 90 s old.
   The tick asks for one fresh fix. If that one fix times out, is coarse, or does not answer, line 375 gives up at once
   and reports it. Probe N2 (one-shot fails with code 3, and one-shot with accuracy 1500): state `unavailable` at the
   return, request `{state:'unavailable'}` in the same moment. Probe N2c (one-shot never answers): `paused`, then
   `unavailable` and the report after the 12 s cap. Before the fixes this was a silent skip. One failed fix is enough
   here, while a shown page needs two errors in a row or a full minute.
2. Phase of the first-fix minute. The timer re-arms itself every 60 s while hidden and is not restarted on the return,
   so it can fire any time from 0 to 60 s after it. Probe N9: "On my way", another app after 5 s, back at 118 s: the
   state is `unavailable` and the report is sent **2 seconds after the return**, before the phone had a shown moment
   to give a fix. This is the ordinary order of use (confirm, then "Navigate").

In both paths the next usable fix repairs the screen within seconds. The cost is on the office side, because plan
101-20 made the report decide alone and without a time: if the driver goes back to the navigation app before a position
is accepted, the booking view reads "Driver position: not shared. The driver's phone has no position." and the board
shows the chip for the whole time he is away, although the phone was only in the background. That is the kind of false
reason C-WR-06 removed for errors.

101-18-SUMMARY lists path 1 under "Not proven without a phone" as following its decision 1; path 2 is not noted
anywhere. **Uncertain:** how often the first fix after a return fails on real phones (a receiver that was in use by
the navigation app usually answers fast; a phone that was locked may not).

**Fix:** let the phone have shown time after a pause before anything is decided. On the return, in the branch that is
not `denied`:
```ts
const held = sampleRef.current
const stale = held !== null && Date.now() - held.at > POSITION_MAX_FIX_AGE_MS
// A fix from before the pause is not sent and proves nothing about the phone now.
if (stale) sampleRef.current = null
// The minute counts shown time: it starts again from the return.
if (stale || startTimer !== null) awaitFirstFix()
```
With no held fix `sendPosition` returns without giving up; the minute (or two errors in a row) then decides. So that
the first usable fix after such a return is not left to the next tick, treat "nothing held" like a recovery in `onFix`
(read `noPosition || sampleRef.current === null` before `keep`). Add the probe scenarios N2, N2c and N9 as tests.

## Info

### IN-01: A lost answer to a position the server took leaves the old report "known": the same failure is then not reported

**File:** `app/(internal)/driver/trip/[token]/useDriverPosition.ts:382` (`lost`), `:388-395` (only `accepted` forgets `reported`), `:225`
**Issue:** `reported` is forgotten only when a position is answered `accepted`. When the gate accepted a position (it
writes `sharing`) but the answer did not reach the phone, the hook still holds the earlier report as known. Probe N3:
refusal reported and accepted; return with Location allowed; one position whose answer is lost; Location refused
again. Observed requests: `denied`, position, and **no second `denied`** in 10 minutes. The database then says
`sharing` and dispatch reads "none for N min" without the reason. It needs the last position before the new failure to
be taken with a lost answer, so it is rare.
**Fix:** in `sendPosition`, on `lost` also set `reported = null` (what the server holds is unknown); a later give-up is
then reported again, at worst once too often.

### IN-02: The first `wait` after a give-up reads "Sharing your position with the partner" although nothing was accepted since

**File:** `app/(internal)/driver/trip/[token]/useDriverPosition.ts:402`
**Issue:** `paced` is true for the first `wait` of an activation that ever had an accepted position. Probe: sharing, two
watch timeouts (`unavailable`, reported), new fix, `wait`: the line reads `sharing` for one interval (about 30 s) while
the database still holds `unavailable` and dispatch reads "not shared". The second `wait` gives `waiting`.
101-19-SUMMARY lists this as a limit kept from the plan's decision 3.
**Fix:** count "accepted since the last give-up" (clear a flag in `phoneGaveUp`, set it on `accepted`) and use it in
`paced` instead of `accepted`.

### IN-03: A 401 that a fast renewal cured now spends the assignment's one "first refused" evidence row

**File:** `lib/gnet-position.ts:342` with `:372-375` (`recordedCode`); `supabase/migrations/123_driver_position.sql:253`, `:283`
**Issue:** since plan 101-16 the repeat after a 401 needs a slot of its own, which is free only when the renewal took
more than a second. With a faster renewal (always when the status push had just renewed the token) the send ends as a
failed `http_401`. The database counts every failed `http_4xx` as a refusal, so `gps_first_refused_at` is stamped and
the relay writes the "first refused" exchange-log row for it. D-29 keeps one such row per assignment "to show why GNet
refuses"; a later real refusal (a 403) of that assignment then leaves no row. 101-16-SUMMARY notes the pause and the
"Last error: http_401." line that follow, not the evidence row.
**Fix:** none needed for correctness. If the row matters on deploy day, do not treat `http_401` as a refusal for the
first-of-kind flag when the send renewed or found another token (`sent.renewed`, or a third parameter of the outcome
call), or accept it on the owner page.

### IN-04: The worst-path comment of the route no longer matches the sender

**File:** `app/api/driver/trip/[token]/position/route.ts:37-38`
**Issue:** "then after the answer 1 s slot, 8 s send" counts the slot outside the send. Since plan 101-16 both slots
(the first request's and the repeat's) are taken inside the 8 s of `sendPosition`. The real worst path is 17.5 s, not
18.5 s; `maxDuration = 20` holds either way.
**Fix:** "…then after the answer 8 s send (its slots included), 2 s outcome and 2 s log row."

## Counts

- Original findings (20 rows of the disposition, 22 ids): **19 fixed, 1 partly (C-WR-01), 0 not fixed.**
- New findings: **0 blocker, 2 warnings (WR-01, WR-02), 4 info (IN-01 to IN-04). Total 6.**

---

_Reviewed: 2026-12-23T02:41:27Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_
