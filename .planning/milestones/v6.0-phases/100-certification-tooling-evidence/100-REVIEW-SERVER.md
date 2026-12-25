---
phase: 100-certification-tooling-evidence
scope: server-side TypeScript (exchange log, test flag, driver rule, exclusions)
reviewed: 2026-12-22T17:05:48Z
depth: standard (deep on the exchange-log capture and the driver-notification rule)
diff_base: 79da931d
files_reviewed: 37
files_reviewed_list:
  - lib/gnet-exchange-log.ts
  - lib/gnet-exchange-writer.ts
  - lib/gnet-exchange-read.ts
  - app/api/gnet/farmin/route.ts
  - lib/gnet-client.ts
  - lib/gnet-push.ts
  - app/api/admin/bookings/[id]/gnet-evidence/route.ts
  - app/api/admin/gnet/exchange-log/route.ts
  - app/api/admin/gnet/exchange-log/[id]/route.ts
  - lib/gnet-test-flag.ts
  - lib/gnet-test-flag-read.ts
  - app/api/admin/bookings/[id]/assign/route.ts
  - app/api/admin/bookings/[id]/vehicle/route.ts
  - app/api/admin/drivers/route.ts
  - app/api/admin/drivers/[id]/route.ts
  - app/api/admin/gnet/partners/route.ts
  - app/api/admin/gnet/partners/[id]/route.ts
  - app/api/admin/gnet/partners/[id]/test/route.ts
  - lib/gnet-admin-schemas.ts
  - lib/driver-cabinet/offer-notify.ts
  - lib/driver-accept-email.ts
  - lib/fleet-release-notify.ts
  - lib/gnet-partner-notify.ts
  - lib/email.ts
  - app/api/cron/reminder-24h/route.ts
  - app/api/cron/reminder-2h/route.ts
  - lib/payments/cancel.ts
  - app/api/admin/stats/route.ts
  - app/api/admin/bookings/route.ts
  - lib/google-calendar.ts
  - lib/lead-sync.ts
  - lib/outbox-store.ts
  - lib/sync-resolve.ts
  - lib/gnet-booking-info.ts
  - lib/driver-cabinet/offers.ts
  - lib/driver-cabinet/ride-detail.ts
  - lib/driver-cabinet/rides.ts
findings:
  critical: 0
  warning: 4
  info: 13
  total: 17
status: issues_found
---

# Phase 100: Code Review Report — server side

**Reviewed:** 2026-12-22T17:05:48Z
**Depth:** standard, deep on the exchange-log capture and the driver rule
**Files Reviewed:** 37 source files (changed parts) and their tests
**Status:** issues_found (0 critical, 4 warnings, 13 info)

## Summary

The capture path and the driver rule hold. I found no way for the exchange log to delay or fail a Farm In answer or a
status push, no way for an unauthenticated request or a token call to be recorded, and no way for a real driver to be
silenced on a real booking. Behaviour before migration 118 is tolerant in every place I checked.

The four warnings are all about what is stored or shown, not about delivery:

1. The A-04 scrub keeps free-typed location fields and misses person containers, so personal data survives in rows that
   no erasure and no purge can reach. Asked directly: yes, I consider keeping `address` and `landmark` a personal-data
   leak for a refused request.
2. A booking that was already erased gets new log rows with full bodies.
3. An answer of GNet that is stored as a string skips the key filter.
4. The list fallback for the test filter answers the unfiltered list as if it were filtered.

How this was checked: every file read in the diff against `79da931d`; call chains traced from the Farm In wrapper, the
client observer and the drain into the writer, and from every `sendDriverPush` / `sendDriver*Email` call site back to
the rule. The pure log module was probed with a throwaway script kept outside the repo (results quoted below). These 15
test files were run and pass (1056 tests): `gnet-exchange-log`, `gnet-exchange-writer`, `gnet-test-flag-read`,
`gnet-test-flag`, `admin-gnet-exchange-log`, `admin-gnet-evidence`, `admin-drivers`, `admin-gnet-partner-test`,
`gnet-farmin`, `gnet-client`, `gnet-push-engine`, `admin-assign-gnet`, `admin-bookings`, `admin-stats-main`,
`google-calendar-sync`. The full suite was not run by me.

## What was checked and holds

**1. Capture never delays or fails the exchange.**
- Farm In (`app/api/gnet/farmin/route.ts:222-242`): one wrapper, one call per request. The synchronous part is
  `res.clone()` plus `after()`; the read of the copy and the insert run after the answer, inside their own try/catch.
  A handler that throws is recorded as 500 / `exception` and the same error is rethrown. A recorder that throws is caught
  twice (writer and wrapper).
- `trace.authenticated` is set only after `verifyBasicAuth`; the size guard and the 401 return before it. `GET` does not
  record. Token calls go through `lib/gnet-token.ts`, which has no observer.
- Outbound (`lib/gnet-client.ts:250-287`, `lib/gnet-push.ts:803-836`): `report()` is called exactly once per `postOnce`,
  swallows what the observer throws, and `buildStatusBody` copies fields by name, so `onAttempt` cannot reach the wire.
  The write runs in a `finally` after `ledger.record`, so the lease never waits for it.
- `recordOutboundExchanges` settles within 2 s: the insert promise has its own `.catch`, so a late rejection is not an
  unhandled rejection; the timer is cleared in `finally`.
- The answer body is never consumed twice: the inbound copy is taken before the Response is returned, the outbound text
  is read once from a clone and shared with the error detail.
- `pushGnetStatus` has one caller (`drainGnetPushes`), so no push leaves without the observer.

**2. What is stored.** No header, no token and no Request object is passed into the writer. Prototype keys stay plain
own keys (`Object.fromEntries`). Depth is capped at 64 levels and 50 000 nested brackets do not throw. NUL and lone
surrogates are removed from keys and strings of both bodies. The cap counts UTF-8 bytes of the compact JSON; for
ordinary bodies the jsonb text form cannot pass the database CHECK (worst growth 1.5×, 96 000 of 131 072 bytes).

**3. Read APIs.** All three routes: `getAdminUser` → 401 / 403, then a zod uuid or a pattern-checked cursor, then the
read. Lists never select a body column. The transaction id only travels as the argument of `eq()`. The one filter string
(`lib/gnet-exchange-read.ts:346`) is built from a cursor that `decodeCursor` admits only as timestamp plus uuid. Keyset
on `(created_at desc, id desc)` with an id tie-break gives no duplicate and no gap on equal timestamps. Logs carry tag,
id and code. A legitimate row can never read as erased: an inbound row always holds a request body or the message
`invalid_json` / `exception`, an outbound row always holds a message.

**4. The driver rule.** Every caller of `sendDriverPush` and of a `sendDriver*Email` trip notice asks the rule: assign
(`canNotifyDriver`, both channels), vehicle change, fleet release, accept e-mail, both reminders, cancel engine, partner
cancel and partner update. `mayNotifyDriver` returns false only when the booking flag is a stored `true`, the driver read
succeeded and the driver is not test; every failed read allows the notice. A real booking never triggers a driver read.
Before 118: `bookings.is_test` and `gnet_partners.is_test` exist, `drivers.is_test` is read only through its own
one-column select, the drivers list reads `select('*')`, the form sends `is_test` only when it changed, and `create`
adds the key only for `true`. Assigning a real driver to a real booking, saving a driver and both reminders work.

**5. Switch routes.** Partner switch: guard → body cap → id (400) → JSON (400) → zod (422), strict body, operator id from
the session only, named fields only in the preview. The generic partner save stays `.strict()` and refuses `is_test`.
Driver switch: A-06 is checked in both directions with the same rule as `pickTripAssignment`; a failed trip read writes
nothing.

**6. Exclusions.** Eight stats queries carry `eq('is_test', false)`; the column is `NOT NULL DEFAULT false` (migration
107), so no real row is lost to a NULL. The KPI retry runs at most once and only when `p_test` was sent. Calendar: a test
booking never reaches a PUT on the office calendar, and the test calendar is ignored when it equals the office one. CRM
and identity guards skip only on a stored `true`; a failed booking read is retried, not treated as "not test".

**8. Prices.** No `€` literal was added in `app/` or `components/` by the reviewed files.

## Warnings

### SWR-01: The A-04 scrub keeps free-typed location fields and misses person containers

**File:** `lib/gnet-exchange-log.ts:108-114` (keep-list), `lib/gnet-exchange-log.ts:127-129` (`isPersonalKey`)

**Issue:** A-04 exists so that "no personal data is kept in rows that neither erasure nor purge can reach". Two gaps:

1. A kept key keeps any string. `address` (500 chars), `landmark` (500), `city`, `state`, `zipCode`, `time`,
   `reservationType`, `runType`, `requesterResNo` and `requesterId` are free partner text in the schema
   (`lib/gnet-farmin-schema.ts:10-21`). A pickup at a private home is an address of an identifiable person, and it is
   stored next to the flight number, the pickup time and the partner's reservation number that links it to a name on
   the partner's side.
2. `isPersonalKey` matches `notes`, `passengers`, `phones` only as the whole key. The schema is `.passthrough()` and a
   payload that failed validation has any shape, so a container named `leadPassenger`, `passengerInfo`, `traveler`,
   `guest` or `customer` is not treated as personal and its `address` / `landmark` / `city` leaves survive.

Probe result for a refused request (values invented):

```
"pickup":{"address":"John Smith, Vinohradska 12, apt 4, Praha","landmark":"Ring bell NOVAK, tel +420 777 123 456",
          "city":"Mr Smith","zipCode":"John", ...}
"affiliateReservation":{"requesterResNo":"Smith/John 2027","requesterId":"jsmith@example.com", ...}
"leadPassenger":{"address":"lead home"},"traveler":{"address":"traveler home","city":"c"}
```

**Failure scenario:** the robot or a partner sends a QUOTE or a NEW that is refused (vehicle type, past pickup). The row
has no booking, so D-23 keeps it for ever, D-24 erasure cannot find it (no booking id, no transaction of a booking) and
the purge never lists it. A later erasure request of that passenger leaves his home address, and whatever was typed into
`landmark`, in the log.

Summary 100-06 declares the `address` / `landmark` risk as provisional choice 5. I still report it: it is the one place
where the stored result contradicts the reason A-04 was written, and gap 2 is not declared.

**Fix:** keep only values whose shape cannot hold a name, and drop the street level for unlinked rows.

```ts
// Street-level fields leave the list; the place stays readable through locationType, city and country.
export const UNLINKED_KEEP_KEYS_REQUEST = [
  'transactionId', 'griddID', 'requesterResNo', 'providerResNo', 'requesterId', 'providerId',
  'action', 'reservationType', 'runType', 'totalTripDuration', 'time',
  'preferredVehicleType', 'passengerCount', 'luggageCount',
  'locationType', 'country', 'city', 'airlineCode', 'flightNumber',
]

// A kept string must look like an id, a code or a timestamp; anything else is replaced.
const SAFE_VALUE = /^[A-Za-z0-9][A-Za-z0-9 _.:+\-/]{0,79}$/
// in scrubAt, last line:
if (typeof value === 'string') return SAFE_VALUE.test(value) && !value.includes('@') ? cleanText(value) : NOT_STORED_MARKER

// Person containers by substring, not by the whole key.
function isPersonalKey(normalised: string): boolean {
  return /note|passenger|pax|phone|email|contact|booker|caller|guest|travel|customer|client|person|rider|name/.test(normalised)
    && normalised !== 'passengercount'
}
```

If the office needs the street of a refused request as evidence, the alternative named in A-04 fits better: keep the
body and blank unlinked rows by age (for example 30 days).

### SWR-02: A booking that was already erased gets new exchange rows with full bodies

**File:** `lib/gnet-exchange-log.ts:244-247` (`storedBody`), set up by `app/api/gnet/farmin/route.ts:307, 365, 494, 613`

**Issue:** the scrub decision is "has a booking id → full body". The writer never looks at `bookings.anonymised_at`, and
the lookups that set `trace.bookingId` (`lookupReplay`, `findBookingForCancel`, `readStored`) do not either. Erasure
(migration 119) blanks the rows that exist at that moment and is not run again.

**Failure scenario:** a GNet booking is erased on a GDPR request. Later GNet repeats the NEW (replay hit), or the partner
sends a late UPDATE or CANCEL for the same transaction. The request is answered as today ("already finished"), and the
log stores the whole request again: passenger names, phones, e-mails, notes. The booking view of the erased booking then
shows that body, and nothing removes it.

**Fix:** treat an anonymised booking as "no booking" for the body, while keeping the link. The read sits in the
`after()` callback, off the answer path.

```ts
// lib/gnet-exchange-writer.ts, inside after():
const erased = trace.bookingId ? await isAnonymised(trace.bookingId) : false   // select anonymised_at, false on error
const row = buildInboundRow(trace, answer, { scrub: erased })
// lib/gnet-exchange-log.ts
function storedBody(value: unknown, linked: boolean, side: ScrubSide): unknown {
  const redacted = redactCredentials(value)
  return capBody(linked ? redacted : scrubUnlinkedBody(redacted, side))
}
// buildInboundRow: storedBody(trace.requestBody, Boolean(trace.bookingId) && !opts?.scrub, 'request')
```

Add one case to `tests/gnet-exchange-writer.test.ts`: a linked trace whose booking is anonymised stores no name.

### SWR-03: An answer of GNet that is stored as a string skips the key filter

**File:** `lib/gnet-exchange-log.ts:284-291` (`parseAnswerText`), `lib/gnet-client.ts:236-239` (`observedText`)

**Issue:** the key filter works on parsed objects only. `observedText` cuts the answer to 4000 characters before it is
parsed, so every answer longer than that is no longer valid JSON and is stored whole as one string. The same happens for
a JSON string that holds JSON (a WCF service can answer that way) and for an HTML or text error page. For a string the
only protection left is the exact, case-sensitive replacement of the token used for that call.

Probe result:

```
truncated-json answer: "{\"error\":\"x\",\"debug\":{\"password\":\"hunter2\",\"headers\":{\"token\":\"1111...\"}}"
double-encoded answer: "{\"token\":\"abc\",\"password\":\"p\"}"
```

**Failure scenario:** GNet answers a 500 with a long debug body that echoes the request headers or its own session
values. The row is stored with those values readable in the admin, although D-20 promises that keys named like a
credential are dropped.

**Fix:** parse before cutting, unwrap one level of string, and filter a string by pattern.

```ts
// lib/gnet-exchange-log.ts
const KEY_VALUE = /("?(?:authorization|token|password|passwd|secret|api[_-]?key|pwd|pw)"?\s*[:=]\s*)("[^"]*"|[^\s,;&}]+)/gi
function parseAnswerText(text: string | null): unknown {
  if (!text) return null
  try {
    const parsed = JSON.parse(text)
    if (typeof parsed === 'string') { try { return JSON.parse(parsed) } catch { /* falls to the pattern below */ } }
    else return parsed
  } catch { /* not JSON */ }
  return text.replace(KEY_VALUE, `$1${REDACTED_MARKER}`)
}
```

and in `lib/gnet-client.ts` raise `ATTEMPT_ANSWER_MAX_CHARS` to the body cap (64 000), since `capBody` already replaces
anything larger, and replace the token without regard to case.

### SWR-04: The test-filter fallback answers the unfiltered list as if it were filtered

**File:** `app/api/admin/bookings/route.ts:322-328`

**Issue:** when the database answers `PGRST202` or `42883`, the route repeats the call without `p_test` and returns that
answer under the same request. For `test=only` that is every booking under a chip that says "Only test"; for `test=hide`
it is a KPI count that includes test bookings. The response has no sign of it; the only trace is one `console.warn`.
`PGRST202` is not only "migration 118 is missing": PostgREST answers it for a stale schema cache too, which is a state
that can exist right after 118 is applied.

**Failure scenario:** deploy day, 118 applied, the schema cache has not reloaded. The office flags the `gnettest` sender,
opens Bookings and presses "Only test" to check the result: the list shows all real bookings. The Today / This week
cards count the robot bookings. Nothing on screen says the filter was not applied.

**Fix:** the rows already carry `is_test` (the RPC selects `b.*` and the column is live since 107), so the fallback can
honour the filter itself and say so.

```ts
let testFilterApplied = true
if (testFilter && (dbError?.code === 'PGRST202' || dbError?.code === '42883')) {
  console.warn(`[admin/bookings] p_test unavailable code=${dbError.code}`)
  testFilterApplied = false
  ;({ data, error: dbError } = await supabase.rpc('admin_search_bookings', searchArgs))
}
// after rpcRows is read:
const wanted = (r: { is_test?: unknown }) => (testFilter === 'only' ? r.is_test === true : r.is_test !== true)
const rows = testFilterApplied || !testFilter ? rpcRows : rpcRows.filter(wanted)
// return NextResponse.json({ bookings, total, page, limit, ...(testFilterApplied ? {} : { testFilterFallback: true }) })
```

`total` stays the unfiltered count in the fallback; the flag lets the list show a line instead of a wrong page count.
`tests/admin-bookings.test.ts` pins the unfiltered retry as the wanted behaviour today and needs the matching change.

## Info

### SIN-01: The credential key filter misses common names

**File:** `lib/gnet-exchange-log.ts:57-76`
**Issue:** not redacted in the probe: `passwd`, `passphrase`, `accessKey`, `access_key`, `privateKey`, `key`,
`GNET_WEBHOOK_KEY`, `webhookKey`, `signature`, `cookie`, `session`, `sessionId`, `jwt`, `bearer`, `username`, `login`,
and acronym-joined names (`GNETPW`, `HTTPAuth`: the word split only breaks at lower-to-upper). There is also no check by
value: D-20 lists "environment values", but a value equal to `GNET_WEBHOOK_SECRET` or `GNET_PW` under a harmless key is
stored. This is the second line of defence and no body carries a credential today, so it is info.
**Fix:** add `passwd`, `passphrase`, `privatekey`, `accesskey`, `signature`, `cookie`, `session`, `jwt`, `bearer` to
`CREDENTIAL_PARTS`; treat a key that ends in `key` as a credential; split acronyms with
`(?<=[A-Z])(?=[A-Z][a-z])`; and replace any string equal to one of the four secrets read from `process.env` in the
writer module (the pure module stays without env).

### SIN-02: The value rule redacts ordinary text and sees a credential only at the start of a string

**File:** `lib/gnet-exchange-log.ts:64`
**Issue:** `Basic sedan`, `Basic transfer` and `basic  package` are stored as `[redacted]` (any two-word value that
starts with Basic or Bearer). `Authorization: Basic dXNlcjpwYXNz` and `x Basic dXNlcjpwYXNz` are stored as they are.
A note of a linked row can lose its text in the evidence, and the case the rule was written for is missed when the
value has a prefix.
**Fix:** require a token shape after the word (`[A-Za-z0-9+/=._~-]{12,}`) and search the whole string, replacing only
the match.

### SIN-03: The inbound write has no time bound

**File:** `lib/gnet-exchange-writer.ts:51-59`
**Issue:** the outbound write is cut at 2 s, the inbound insert is awaited without a limit inside `after()`. It cannot
delay the answer, but with a database that hangs (the Nano memory outage of 2026-12-13/14) every retried GNet request
keeps its invocation alive until the platform limit.
**Fix:** race the insert against the same 2 s budget and log `timeout`.

### SIN-04: A sender can make its own request leave no row

**File:** `lib/gnet-exchange-log.ts:174-185`, CHECK in `supabase/migrations/119_gnet_purge_exchange_log.sql:44-46`
**Issue:** declared in the code comment: a number in exponent form is stored by jsonb with all its digits. About 430
values of `1e308` (2.5 KB of request) pass the 64 000 byte cap and fail the 131 072 byte CHECK, so the row is refused
and only a code is logged. The request itself is answered. Authenticated senders only.
**Fix:** in `capBody`, count a number as `Math.max(String(n).length, digits of its exponent)` or replace any number
with `Math.abs(n) >= 1e21` by its string form before measuring.

### SIN-05: A payload that fails validation is stored without its transaction id

**File:** `app/api/gnet/farmin/route.ts:270-280`
**Issue:** `trace.transactionId` is set only after zod passed. D-30 describes the tab as "searchable by transaction id"
including invalid payloads, and D-22 shows rows "by the booking's transaction id". A schema-invalid UPDATE of an existing
reservation therefore never appears in that booking's evidence and cannot be found by search; only the "without a
booking" filter and the time find it.
**Fix:** before the zod check, take `raw.transactionId` when it is a string of 1 to 200 characters (it is already
cleaned by `stripUnsafeText`).

### SIN-06: A partner body can imitate the "too large" marker

**File:** `lib/gnet-exchange-log.ts:350-358`
**Issue:** `bodyView` reports `too_large` for any stored object with exactly the keys `truncated: true` and a numeric
`bytes`. A request body of that shape cannot pass validation and an unlinked body is scrubbed, so the only source is an
answer of GNet to a push. The office would see "too large" instead of the answer.
**Fix:** store the marker under a key the wire cannot produce (for example `{ "$prestigo": "truncated", bytes }`).

### SIN-07: Two definitions of "erased"

**File:** `lib/gnet-exchange-log.ts:335-341`, `lib/gnet-exchange-read.ts:57-71`
**Issue:** the single read counts an empty string message as erased (`!row.message`), the list read asks for
`message IS NULL`. No writer produces the difference today.
**Fix:** use `(row.message ?? null) === null` in `isErasedExchange`.

### SIN-08: The driver switch race is declared, but its mitigation covers one direction only

**File:** `app/api/admin/drivers/[id]/route.ts:114-134`
**Issue:** summary 100-10 names the gap between the trip check and the write and says the send-time guard and the
trigger of 118 cover it. That is true for a real driver left on a test trip. In the other direction (the driver is
switched ON while a real booking is assigned to him in the same moment) nothing covers it: the trigger read the old
flag, no sender asks about a test driver on a real booking, and the "Not a test driver" mark is for the opposite pair.
The result is the one case D-09 rules out: a real trip with the test driver, and his name sent to GNet as chauffeur.
The window is two office actions within one request time, so the risk is low.
**Fix:** read `holdsLiveTrip` once more after the update and write the old value back with a 409 when it is now true, or
move check and write into one SQL function that locks the driver row (the assignment trigger then waits for it).

### SIN-09: A repeated partner switch answers `marked: 0`, and a wrong switch has no way back

**File:** `app/api/admin/gnet/partners/[id]/test/route.ts:112-128`
**Issue:** when the function committed and the answer was lost, the route answers 500; the repeat answers
`{ status: 'on', marked: 0 }`, which reads as "nothing was marked". Separately, by D-03 a reservation never goes back
from test to real, so a real partner flagged by mistake loses calendar events, statistics and driver notices for all its
reservations with no control to undo it. The route protects only the service record.
**Fix:** answer the current number of test reservations of the partner next to `marked`. For the second point, an owner
decision: at least refuse the switch ON with a 409 when the partner has a reservation with a payment trace, as the purge
does.

### SIN-10: Before migration 118 the tolerant paths log on every use

**File:** `lib/gnet-test-flag-read.ts:37`, `app/api/admin/bookings/route.ts:326`
**Issue:** every assignment logs `[gnet-test-flag] driver flag read failed ... code=42703` as an error, and every load of
the bookings page makes two extra RPC calls and two warnings (both KPI cards send `test=hide`). Harmless, but it buries
real errors if the code ever runs ahead of the SQL.
**Fix:** remember `42703` / `PGRST202` in a module variable for a few minutes and log it once at `warn`.

### SIN-11: Old log lines in the changed files still print database text

**File:** `app/api/admin/bookings/[id]/assign/route.ts:107, 167, 237, 253`, `app/api/admin/bookings/route.ts:331`,
`lib/google-calendar.ts:346`
**Issue:** these lines were not added by Phase 100, but they sit on paths it extended (the insert that the new trigger
can refuse, the second RPC of the fallback) and print `error.message`, which the phase rule "codes only, never database
text" excludes. The new lines beside them are code-only.
**Fix:** print `error.code ?? 'unknown'` on these lines.

### SIN-12: The capture has no switch and starts with the deploy

**File:** `lib/gnet-exchange-writer.ts:48, 71`
**Issue:** the table exists live since 107, so both writers store rows as soon as the code is deployed, whether or not
119 is applied. Without 119 the erasure function does not blank the log and the size CHECK is missing. The deploy rule
(SQL first) covers this; nothing in the code does.
**Fix:** none needed if the order is kept. Otherwise one env flag read in the writer.

### SIN-13: Small points

- `lib/gnet-partner-notify.ts:399-407`: the rule is asked once to send and once for the office line; with a failing
  driver-flag read the mail can say "not told" for a driver who was told. Pass the first answer on.
- `lib/gnet-client.ts:314-317`: `errorDetail` still puts the first 300 characters of GNet's answer, unfiltered, into
  `last_push_error` and the alert e-mail (behaviour older than this phase). `observedText` protects the log only.
- `lib/gnet-exchange-log.ts:262-281`: `buildInboundRow` does not clean `message` and `transaction_id` itself; it relies
  on the route having cleaned the payload. A caller that passes raw text would lose the row to Postgres.
- `lib/google-calendar.ts:62-64`: the equality guard does not catch two ids of one calendar (for example `primary` and
  the account address). An owner setting, not a code path.

## Tests

The tests of this scope assert behaviour, not presence. Checked by reading: the Farm In cases assert the trace for every
branch and that 401, 413 and GET record nothing; the writer cases assert the 2 s bound with fake timers, the single log
line and the code-only log; every sender has the four cases (test booking + real driver, test booking + test driver,
real booking with no driver read, failed read allows); the assign cases cover the missing column before 118.

Cases that are missing, each tied to a finding:

- SWR-01: the scrub test walks "every leaf the payload schema declares". No case puts a kept key under a person
  container the schema does not name, and none checks the value of a kept key.
- SWR-02: no case for a linked trace whose booking is anonymised.
- SWR-03: no case for an answer that is cut, wrapped in a string, or not JSON and holds a credential.
- SWR-04: the fallback cases assert that the second call is made, not what the caller is told.
- There is no test that runs the real writer behind the real route (the route test mocks the writer, the writer test
  builds its own trace). The two halves agree on `FarmInTrace` by type only.

## Declared in the summaries and not reported again

- 100-06 choice 4: `accountNumber` is not stored for a request without a booking. Agreed, a product choice.
- 100-10: a past trip never closed blocks the driver switch. Agreed.
- 100-22: `logStartsOn` is also null when its read failed; the reads of one booking have the 1000-row default limit.
  Agreed, both harmless at today's volume.
- 100-09 / 100-11 / 100-12: a blocked notice leaves no e-mail log row and the office is told only by a server log line
  (the partner-change mail excepted). Agreed.
- 100-14: the body is read from `res.clone()`. Checked: the clone is read to the end, so the connection is released.

## Not verified

- Anything inside SQL: the functions `gnet_partner_test_preview`, `gnet_partner_set_test`, the assignment trigger, the
  intake stamp, the erasure and the purge are another reviewer's scope. I only checked that the TypeScript matches their
  names, arguments, the `test_driver_rule` / `23514` contract and the NULLs the erasure writes.
- The keyset filter string of `loadExchangePage` and the nested embed of `holdsLiveTrip` have only run against test
  doubles (the summaries say so). Both follow PostgREST syntax as I know it; neither was run against a database.
- A race between the partner switch and an intake committing at the same moment (a reservation left unmarked under a
  test sender) depends on locking in migration 118.
- `after()` on the deployed platform: read from the Next.js contract, not observed.
- React components were read only for the request and response shapes they exchange with these routes; those match.
- The full test suite: not run by me.

---

_Reviewed: 2026-12-22T17:05:48Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard, deep on exchange-log capture and the driver rule_
