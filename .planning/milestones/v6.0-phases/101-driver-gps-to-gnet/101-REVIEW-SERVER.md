---
phase: 101-driver-gps-to-gnet
scope: server side
reviewed: 2026-12-23T00:45:21Z
depth: deep
diff_base: 523cee21
files_reviewed: 10
files_reviewed_list:
  - supabase/migrations/123_driver_position.sql
  - .planning/phases/101-driver-gps-to-gnet/101-02-smoke-123.sql
  - lib/gnet-position-rules.ts
  - lib/gnet-position.ts
  - lib/gnet-token.ts
  - lib/rate-limit.ts
  - app/api/driver/trip/[token]/position/route.ts
  - lib/gnet-exchange-log.ts
  - lib/gnet-exchange-writer.ts
  - scripts/gnet-position-check.sh
findings:
  critical: 0
  warning: 5
  info: 6
  total: 11
status: issues_found
---

# Phase 101: Code Review Report (server side)

**Reviewed:** 2026-12-23T00:45:21Z
**Depth:** deep (cross-file)
**Files Reviewed:** 10 source files; the five test files were read only to see what is pinned
**Status:** issues_found

## Summary

Reviewed against `101-CONTEXT.md` (D-01..D-36, A-01..A-15) and the SUMMARY files 101-01, 02, 03, 13, 04, 14, 05, 10.
Cross-file reads beyond the scope list: `lib/request-guards.ts`, `lib/gnet-position-info.ts` (how dispatch reads the
facts), migrations 111, 112, 113, 115, 116, 121 (ledger codes and states, triggers on `driver_assignments`, identity
rule, partner cancel), `middleware.ts` (CSRF prefix), `lib/gnet-test-flag*.ts`.

No blocker was found. Five warnings and six info items follow.

What was attacked and held, by reading the code:

- **No coordinate stored, logged or returned.** The two SQL functions take no coordinate; the nine columns are
  timestamps, a counter and two constrained code texts. The route answers one word. Every log line of the route, the
  relay and the writer is a tag plus codes plus the booking id. The exchange-log row is built from four keys with both
  coordinates as the marker, and GNet's answer is cut by a keep-list (`status` as a code word, `error` with decimal
  numbers masked). The limit of that mask (a place written without a decimal point) is stated in 101-04-SUMMARY.
- **Sign-in budget.** Both sign-in sites in `lib/gnet-position.ts` (lines 287-291 and 270-272) sit behind
  `takeSignInGuard`, which is asked at most once per send and only counts a clear `OK`. The position path never writes
  or deletes the shared token itself.
- **The gate.** Identity, source, exactly one `gnet_bookings` row, open exchange, status, later-planned and EN_ROUTE
  delivered are all inside `driver_position_report`; the route passes only the token and the kind and reads the ids for
  the relay from the gate's answer. Codes, states and kinds match migration 111 (`kind IN ('status','update')`, state
  `delivered`). A partner cancel on an `en_route` trip is refused by migration 116 and leaves the trip live, so
  positions continuing there is consistent. The test flag plays no part, as D-32 says.
- **SECURITY DEFINER.** Both functions: `search_path = ''`, `lock_timeout = '1s'`, REVOKE from PUBLIC, anon,
  authenticated after the CREATE, GRANT to service_role. The two triggers on `driver_assignments` in the repository
  (113: `UPDATE OF status, vehicle_id, released_at`; 121: `UPDATE OF driver_id, booking_id`) are not woken by a gps_
  write. The pacing UPDATE is conditional and re-checked under the row lock; the first-of-kind flags are read under
  `FOR UPDATE`.
- **Late result after a newer one.** Not reachable for one assignment: a send ends within 8 s and its outcome call
  within 2 s more, and the next position of that assignment is accepted 10 s after the previous one at the earliest.
- **Relay.** Never rejects, one outcome call, at most one row, cases (a) to (d) match `recordedCode`.
- **Script.** Under `/bin/bash` 3.2.57 the `$'\n'` splits, the token escaping and `set +x` behave as intended (checked
  locally with harmless snippets, no network). Login body and token reach curl on standard input only; curl follows
  no redirect and is pinned to https.

Not verifiable here: the SQL has never been executed (text tests only, the smoke waits for plan 101-11); GNet's real
answers; whether Vercel hands a request to the function before its body has fully arrived (see WR-01).

## Warnings

### WR-01: The 1000-byte body cap is not enforced for a body without `content-length`

**File:** `app/api/driver/trip/[token]/position/route.ts:126` and `:137-142`; `lib/request-guards.ts:94-96`
**Issue:** `enforceMaxBody` returns `null` when the header is absent (`if (!raw) return null`), and the route then calls
`request.json()` with no size limit and no time budget of its own. The read happens before the gate, so the only
"credential" needed is a string in UUID shape, and the limiter in front of it fails open (30 per minute per IP when
Upstash answers).

Failing scenario: with the switch on, `POST /api/driver/trip/00000000-0000-4000-8000-000000000000/position` with
`Transfer-Encoding: chunked`, no `content-length`, and a 4 MB JSON object of 300 000 unknown keys. The route buffers
and parses all of it, and zod's two strict objects then collect the unknown keys, before `Invalid payload` is answered.
On Vercel the platform cap (4.5 MB) is the only bound, so D-16 "the body size is capped" holds for honest clients only.
Memory and CPU: yes, up to the platform cap per request. Time: the read has only `maxDuration = 20` above it; whether
a slowly sent body can hold the function open depends on whether Vercel buffers the body before the invocation, which
was not verified.

The test pins only the declared header (`tests/driver-trip-position.test.ts:303-309` sends a small body with a forged
`content-length: 1001`). 101-05-SUMMARY names the gap and leaves it.

**Fix:** read the body through a counting reader inside the route, or refuse a request without the header (the phone's
`fetch` with a string body always sends it):
```ts
const declared = request.headers.get('content-length')
if (!declared || !/^\d+$/.test(declared)) return refuse('Length required', 411)

// and, so a wrong declaration cannot matter either:
async function readCapped(request: Request, maxBytes: number): Promise<string | null> {
  const reader = request.body?.getReader()
  if (!reader) return ''
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel().catch(() => {})
      return null // 413
    }
    parts.push(value)
  }
  return Buffer.concat(parts).toString('utf8')
}
```
Put the read under the route's `within()` helper with a short budget, and add a test that sends a real body above the
cap without the header.

### WR-02: The account slot does not bound the rate of requests that reach GNet

**File:** `lib/gnet-position.ts:283-285`, `:298-300`, `:305-307`
**Issue:** the slot (`SET NX PX 1000`) is taken first, the cached token is read after it, and the POST starts only
then, at any time up to 4 seconds after the position arrived (`MAX_WAIT_MS`). The slot therefore spaces the moments
the slot was taken, not the requests. And the one repeat after a 401 takes no slot at all.

Failing scenarios (two trips in the window, both sending):
1. Trip A takes the slot at T. Its cache read answers after 950 ms (the read may take up to
   `GNET_UPSTASH_TIMEOUT_MS` = 3 s). A posts at T+0.95 s. Trip B takes the slot at T+1.00 s (the key has expired), its
   cache read takes 20 ms, B posts at T+1.02 s. Two requests 70 ms apart.
2. One trip, a refused token: first POST at T, 401 at T+0.15 s, cache read 50 ms, second POST at T+0.2 s. Two
   requests to the location service inside one second by one call, while a third position of another trip may take
   the next slot at T+1.0 s.

GNet's rule is "no more than one request per second", and D-24 / A-05 built the slot because the scope of that rule is
unknown. The tests pin the current order (`tests/gnet-position.test.ts:930` "is asked for once per call, also when a
401 leads to a repeat", `:1194` "is the slot, the cache read, then the request").

**Fix:** take the slot as the last step before every POST, once the token is in hand, and again before the repeat:
```ts
// deliver(): token first, then
if (Date.now() - input.receivedAt.getTime() > MAX_WAIT_MS) return failed(state, 'late')
const slot = await setIfAbsent(SLOT_KEY, ['PX', SLOT_MS], SLOT_TIMEOUT_MS)
if (slot !== 'taken') return failed(state, slot === 'held' ? 'slot_busy' : 'slot_unavailable')
const first = await post(state, url, token, body)
...
// repeat: a second slot, or no repeat. The renewed token stays in the cache for the next position.
if ((await setIfAbsent(SLOT_KEY, ['PX', SLOT_MS], SLOT_TIMEOUT_MS)) !== 'taken') return refused(state)
```
Since the first POST holds the slot for a second, the simplest correct rule for the repeat is: renew, do not repeat,
end as `http_401`. Reading the token before the slot costs one cache read for a position that then finds the slot
taken; if that cost matters, keep a cheap early slot check and still take the real one right before the POST.

### WR-03: After any stored `http_401` every other failure code is hidden for 15 minutes

**File:** `supabase/migrations/123_driver_position.sql:268-281`; read side `lib/gnet-position-info.ts:160-169`
**Issue:** `gps_last_error` / `gps_last_error_at` serve two purposes: the last failure shown to dispatch, and the
marker of the renewal pause. To protect the pause, `driver_position_result` keeps both the code and the time whenever
the stored code is `http_401` younger than 15 minutes and the new code is anything else. The dispatch read shows the
error only when its time is later than the last delivery.

Failing scenario:
- 10:00:00 a position meets a 401, the token is renewed, the repeat is delivered: case (b), `result(true, 'http_401')`.
  Stored: `gps_last_error = http_401`, `gps_last_error_at = 10:00:00`, `gps_last_delivered_at = 10:00:00`.
- 10:00:30 to 10:14:30 GNet answers 403 to every position (29 calls of `result(false, 'http_403')`). Code and time
  stay frozen.
- Dispatch: `afterDelivery(10:00:00)` is false, so `errorCode` is null. The line reads "none for N minutes" with no
  reason, and the assignment row says `http_401` at 10:00:00. The 403 is on the row nowhere until 10:15; only the one
  first-refused exchange row and the console lines carry it.

The smoke pins the freeze (`renew_cooldown`, lines 450-476 of the smoke) but not what dispatch then reads.

**Fix:** give the pause its own column and let `gps_last_error` always take the latest code. Migration 123 is not
applied anywhere, so it can be changed in place:
```sql
ADD COLUMN IF NOT EXISTS gps_renew_paused_until timestamptz

-- driver_position_report
'renew_allowed', NOT COALESCE(v_paused_until > now(), false)

-- driver_position_result
gps_last_error    = COALESCE(v_code, a.gps_last_error),
gps_last_error_at = CASE WHEN v_code IS NULL THEN a.gps_last_error_at ELSE now() END,
gps_renew_paused_until = CASE
  WHEN v_code = 'http_401' AND COALESCE(a.gps_renew_paused_until <= now(), true)
    THEN now() + interval '15 minutes'
  ELSE a.gps_renew_paused_until
END
```
The column is a timestamp, so D-26 holds. Update the smoke steps `renew_cooldown`, `renew_after_pause`,
`result_delivered_with_401` and `columns_present`, and `tests/migration-123.test.ts`.

### WR-04: The renewal pause slides forward on every further 401 and never ends while GNet keeps refusing

**File:** `supabase/migrations/123_driver_position.sql:268-281` with `:200`
**Issue:** a new `http_401` always replaces the stored time (`ELSE now()`), and `renew_allowed` is false while that
time is younger than 15 minutes. With one position every 30 seconds, an assignment that keeps meeting 401 never gets
`renew_allowed = true` again. A-01 says "at most once per assignment per 15 minutes"; the code gives "once, then never
while refusals continue". 101-01-SUMMARY lists this as a provisional owner choice, so it is deliberate, but it buys
nothing: the sign-in budget is already protected for the whole account by the guard of A-15, and a different
assignment still renews.

Failing scenario: 10:00:00 a 401 with `renew_allowed = true`, but the guard is held (another sign-in 14 minutes ago)
or the Core login times out once. Recorded `http_401`. From 10:00:30 on every position is a 401 without permission, and
each one moves the pause. The guard is free again at 10:01, yet this trip signs in never; its positions are lost until
a status push happens to renew the shared token, which for a trip in the window is normally the ON_LOCATION push or
later.

**Fix:** anchor the pause at the moment it started, as in the SQL of WR-03 (a 401 inside the pause does not extend
it). After 15 minutes the next 401 is allowed one renewal, its outcome starts a new pause, and the account guard still
bounds the sign-ins. If the owner confirms the sliding rule, record that A-01's wording is superseded.

### WR-05: The request to the location service follows redirects with the token header and the coordinates

**File:** `lib/gnet-position.ts:243-249`
**Issue:** `fetch` is called with the default `redirect: 'follow'`. On a cross-origin redirect only `Authorization`
(and cookies) are dropped; the custom `token` header is kept. A 307 or 308 repeats the POST with its body, so the
token and the driver's coordinates go to whatever host the answer names. A 301 or 302 turns the POST into a GET that
still carries the token, and a 200 from the target then ends as `bad_answer` with no hint of the cause.

Failing scenario: `GNET_LOCATION_URL` is set to a host that redirects (a renamed host, a typo that lands on a parked
domain with a valid certificate), or GNet's edge answers `308 Location: https://other.example/...`. Every accepted
position is then sent to that host together with the shared GNet token. The test double answers 302 directly
(`tests/gnet-position.test.ts`, `OTHER_ANSWERS`), so the real follow behaviour is not exercised. The owner script is
stricter: curl there follows no redirect.

The status client has the same default; this module is new, sends personal data, and names a host nobody has called
yet. Likelihood is low; the cost of the fix is one line.

**Fix:**
```ts
const res = await fetch(url, {
  method: 'POST',
  headers: { token, 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
  cache: 'no-store',
  redirect: 'manual',
  signal,
})
```
A 3xx then ends as `bad_answer` with its real status. Add a case that asserts `redirect: 'manual'` on the request.

## Info

### IN-01: A position can reach GNet a few seconds after PASSENGER_ON_BOARD was delivered

**File:** `lib/gnet-position.ts:298`, `:305-307`; `app/api/driver/trip/[token]/position/route.ts:153-165`
**Issue:** the gate is asked once, before the answer; the send runs after it and the window is not looked at again.
The first request may start up to 4 s after the position arrived, and the repeat after a 401 is exempt from that rule:
it may start just before the 8 s deadline of a send that itself began up to about 3.5 s after arrival, so roughly
11 s late, with `locationDateTime` still the arrival time. If the driver confirms "Passenger on board" in that gap and
the status push is faster, GNet receives a position after the code. Bounded, rare (a relay normally takes a fraction
of a second), and inherent to a relay without a shared lock; D-13's "nothing can leave after that" is slightly
stronger than what the code gives.
**Fix:** apply the freshness rule to the repeat too (drop it when more than `MAX_WAIT_MS` have passed), which caps the
gap at about 7 s; or accept and say so in the phase verification.

### IN-02: The evidence row of the first delivery or first refusal is lost for good when the outcome call answers late

**File:** `lib/gnet-position.ts:345-366`, `:383`
**Issue:** when `driver_position_result` commits but its answer arrives after the 2 s budget, the relay gets
`{ failure: 'timeout' }` and writes no exchange row; the database has already stamped `gps_first_delivered_at` or
`gps_first_refused_at`, so no later call is "first" again. The same holds when the row insert itself fails. D-29's
"first accepted / first refused" row then never exists for that assignment. The header accepts "one fact and one log
line"; the lost fact here is the only evidence row of its kind.
**Fix:** none required for correctness. If the row matters on deploy day, let the database hand the flag out until the
row is confirmed (a nullable `gps_first_delivered_logged_at`), or accept the loss in the owner page.

### IN-03: The route hands the gate's answer to the relay without checking its shape

**File:** `app/api/driver/trip/[token]/position/route.ts:93-100`, `:151-164`
**Issue:** `GateAnswer` declares `assignment_id`, `booking_id` and `transaction_id` as strings, but the value is a cast
of `unknown`. An `accepted` answer without them would send `transactionId: undefined` (dropped by `JSON.stringify`) to
GNet and call the outcome function with an undefined id. Not reachable with the function as written (the column is
NOT NULL and exactly one row is required); it is one schema change away.
**Fix:** check the three ids as non-empty strings before `after()`, and answer `update_failed` with the code
`bad_answer` otherwise.

### IN-04: The smoke step `status_moved_back_still_closed` proves nothing beyond the step before it

**File:** `.planning/phases/101-driver-gps-to-gnet/101-02-smoke-123.sql:547-556`
**Issue:** the step calls `advance_booking_status` to `on_board` and back, then checks that the status is `en_route`
and the answer `closed / later_planned`. It never asserts that the status reached `on_board`, and the
PASSENGER_ON_BOARD row inserted by hand at line 538 already decides the answer. If either transition is refused for
the admin actor, both calls are silent no-ops and the step still passes.
**Fix:** assert the status after the first call (`IS DISTINCT FROM 'on_board'` raises), as the other steps do.

### IN-05: The script repeats its argument and puts it in a URL, against its own rule

**File:** `scripts/gnet-position-check.sh:58-59`, `:77`, `:221`
**Issue:** the comment says "An argument is never repeated: it could be a password pasted in the wrong place". The
transaction id is printed in the confirmation question and placed in the read-back URL (curl's command line). A
password of 8 to 64 letters, digits and hyphens pasted as the first argument passes the pattern, is shown on screen,
and with `--read-only` (no typed confirmation) goes to GNet in a URL path after the sign-in. The argument is already
in the shell history and the process list at that point, so the added exposure is the screen and GNet's access log.
**Fix:** correct the comment to what is true (an argument that does not look like an id is never repeated), or ask
for the word `test` in `--read-only` too and print the id only in that question.

### IN-06: The script and the server judge GNet's answer by different rules

**File:** `scripts/gnet-position-check.sh:165`, `:171`; `lib/gnet-position.ts:181`, `:190`
**Issue:** two differences, both on the safe side for the server but able to mislead the owner's check.
1. The script blanks the token in GNet's text by exact match (`reason.split(secret).join`); the server removes it in
   any letter case (`'gi'`). A refusal text that repeats the token in another case is printed (up to 200 characters)
   on a 400, a 200 without OK and any other status.
2. The script accepts only `body.status === "OK"`; the server accepts any case (`toUpperCase()`). An answer
   `{"status":"Ok"}` is `SAVE_FAILED` for the owner while the server would count the same answer as delivered.
**Fix:** compare in lower case in both places of the script (`String(body.status).toUpperCase() === "OK"`, and a
case-insensitive replace built from an escaped token).

---

_Reviewed: 2026-12-23T00:45:21Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_
