---
phase: 101-driver-gps-to-gnet
scope: follow-up to the re-review of the review fixes (101-REVIEW-FIXES.md)
completed: 2026-12-23
base: 5bcdc8ab
head_of_code: be13efac
fixed: [WR-01, WR-02, IN-01, IN-04]
accepted: [IN-02, IN-03]
---

# Phase 101: follow-up to the re-review

Two warnings and two info findings are closed. Two info findings are accepted. One neighbouring hole was found while
fixing and is left open (last section but one).

No request was sent to GNet or to a database, no dev server or browser was used, no `.env` file was read, and no
on-screen sentence changed.

## WR-01: a further refusal of Location no longer ends the repeat

**What changed** (`useDriverPosition.ts`, `phoneError`): the timer is cleared only when it belongs to the send loop
(`if (looping) clearTimer()`). With the loop off, the only timer is the repeat of a report the route has not taken, and
a further refusal now leaves it alone.

**Different from the review's suggested fix.** The review proposed setting a new timer in `phoneGaveUp` before the early
return, after the old one had been cleared. That puts the repeat 30 seconds further away at every refusal, so a watch
that repeats its refusal more often than that would still never let the report go out. Not clearing the timer covers the
three probe scenarios and this one, with less code.

**Commits:** `388af12a` (test, 4 failing), `6ad052b3` (fix).

**Tests added** (`a report the route has not taken`):
- `is still repeated after the watch registered again refuses too, when the answers were %s` (500, 429, wait)
- `keeps its pace while the same watch repeats its refusal`

**Tests changed:** none.

## WR-02: only shown time counts toward "the phone has no position"

**What changed** (the same hook):
- The first-fix minute is stopped when the page is hidden, is never started on a hidden page, and starts again on every
  return (unless the phone has already given up).
- A held fix older than 60 seconds on return is dropped, without giving up.
- While that minute runs, neither the age of the held fix at send time nor the 12-second cap on the fresh read gives up.
  The age rule also covers a fix that was young on return and grows too old within the minute.
- With nothing held, the first usable fix is sent at once, also one that comes from the watch after such a drop.

This replaces decision 1 of plan 101-18 for the return case. The rest of 101-18 stands: a shown page with no usable fix
for a minute gives up, and two position errors in a row give up.

**Two consequences, both following from the decision:**
- Two errors in a row also count inside the minute. With no signal, the browser's own timeouts (8 s for the fresh read,
  30 s for the watch) can produce them, so "no position" can appear before the minute is over. All of that is shown time.
- A phone that gives nothing usable and is never shown for a whole minute at a time never says "no position". The office
  reads "none for N min" instead, which is true.

**Commits:** `63742ca5` (test, 10 failing), `164bdc74` (fix).

**Tests added** (`only shown time counts against the phone`):
- `gives the first fix a full shown minute when the driver left right after "On my way"`
- `runs no minute while the page is hidden`
- `lets the minute from the return decide when the fresh fix after 90 s away %s` (timeout, no position, coarse, never
  answers)
- `sends the first usable fix after such a return at once`
- `does not give up when a young held fix grows too old inside the minute after the return`
- `still gives up at once on two errors in a row inside that minute` (a guard, passed before the fix too)

**Tests changed deliberately:**

| Case | Before | Now |
|------|--------|-----|
| `%s a held fix that is %s ms old` (two rows) | 60 001 ms: gives up on the return and reports `unavailable` | split into `still sends a held fix that is 60000 ms old` (unchanged) and `drops a held fix that is 60001 ms old on the return without giving up` |
| `decides nothing while the page is hidden and gives up 60 seconds later` | gave up 50 s after the return (the minute re-armed itself while hidden) | renamed `... 60 seconds after the return`; gives up 60 s after the return |

## IN-01: a lost answer forgets what was reported

**What changed:** when a position's answer is lost (request failed, cut off or 5xx), `reported` is set to null, so the
same failure is sent again. At worst the office is told once more than needed.

**Commits:** `d660f94e` (test, 3 failing), `c6a91aac` (fix).

**Tests added** (`a position whose answer is lost`):
- `reports the same refusal again when %s` (request fails, server answers 500)
- `reports the same "no position" again`

**Tests changed:** none.

## IN-04: the route's worst-path comment

Comment only in `position/route.ts`: the worst path is 17.5 s, the slots being inside the 8 s send. `maxDuration = 20`
holds. **Commit:** `be13efac`. No test.

## Accepted, not fixed

- **IN-02** (the first `wait` after a give-up reads "Sharing your position with the partner"): lasts one send interval,
  about 30 seconds, and corrects itself. It is a limit plan 101-19 kept, and it is on the owner page at item 40.
- **IN-03** (a refusal cured by a fast renewal ends as a failed `http_401` and spends the assignment's one "first
  refused" exchange-log row): nothing on screen or in delivery is wrong; the row is evidence only. Now on the owner page
  as limit g in section 2E.

## Found while fixing, not fixed (outside the four findings)

**A second failure of the same kind during the first position after a recovery is never reported.** Older than this
follow-up. Sequence: the refusal is reported and accepted; the driver allows Location and returns; the first position is
on its way; Location is refused again. `phoneGaveUp` sees `reported === 'denied'` and sends nothing, and the answer to
the position is then ignored because of the newer give-up. Confirmed with a temporary test case (not committed): the
requests are `denied`, position, and no second `denied` in 10 minutes. The database then holds what the position set,
so the office reads "none for N min" without the reason. The window is one request, about a second.

Possible fix: in `phoneGaveUp`, do not treat a report as known while a position is on its way.

## Verification

- `use-driver-position`, `driver-position-line`, `driver-trip-position`, `stop-marks-ui`, `driver-trip-test-mark`,
  `admin-no-hardcoded-colors`: 6 files, 447 tests passed (431 before this follow-up, 16 new cases).
- `gnet-position`, `gnet-position-info`, `gnet-position-check-script`, `driver-trip-screen`: 4 files, 681 tests passed.
- `grep -rl useDriverPosition tests/` lists only `tests/use-driver-position.test.tsx`.
- `npx tsc --noEmit`: 25 errors, the baseline. `npx eslint --quiet` clean on the three changed files.
- Not proven without a phone: what real browsers send to a page that returns from another app, and when.

## For the owner page

What `101-OWNER-ACTIONS.md` had to say differently. All of it is updated there.

- **Coming back from another app** (check 18, item 43). The phone no longer gives up at the moment you return. The line
  says paused. It says "no position" only after a full minute with the screen open and no usable position, or sooner if
  the phone reports two position errors in a row.
- **The one-minute rule** (items 31 and 39, check 13). The minute is time with the trip screen shown. Time in another app
  or with the screen off does not count, and every return starts a new minute.
- **One more accepted limit** (section 2E, letter g). A token refusal that was cured at once still counts as the first
  refusal in the exchange log.
- **The commit the page describes:** `be13efac`.
- Nothing to change: the sentences of section 3, check 16 and the other phone checks. The repeat of an untaken report
  (item 42) now works as that item already said.
