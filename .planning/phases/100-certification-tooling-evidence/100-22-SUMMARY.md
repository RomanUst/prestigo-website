---
phase: 100-certification-tooling-evidence
plan: 22
subsystem: security
tags: [gnet, admin-api, exchange-log, security, keyset, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-exchange-log.ts (100-06): bodyView, isErasedExchange, ExchangeRow, ExchangeLogRow"
  - phase: 99-partner-update-cancel
    provides: "gnet_partner_events and booking_edit_audit_log.source (migration 116, not applied yet)"
  - phase: 95-reliable-intake-partner-mapping
    provides: gnet_exchange_log (migration 107, live)
provides:
  - "GET /api/admin/bookings/[id]/gnet-evidence: exchanges, every partner event, partner values, log start"
  - "GET /api/admin/gnet/exchange-log: 50 rows a page by keyset, exact transaction search, unlinked filter, no bodies"
  - "GET /api/admin/gnet/exchange-log/[id]: the two body views of one exchange"
  - "lib/gnet-exchange-read.ts: loadBookingEvidence, loadExchangePage, loadExchangeBodies"
affects: [100-23, 100-24, 100-26, 100-29]

estimate:
  tokens: 85000
  tasks: 3
actuals:
  tokens: 12944
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 96323d79efc434357f8a803886e26202f170ac90
plan_head_after: 23761ba21cc15827733ef952db7660574c410b80

tech-stack:
  added: []
  patterns:
    - "Partner text reaches the database only as the argument of eq(); the one filter string is built from a pattern-checked cursor"
    - "List reads name their columns and never a body; the erased flag is a second read of ids only"
    - "Evidence parts are read on their own: null is 'could not be read', [] is 'nothing'"

key-files:
  created:
    - lib/gnet-exchange-read.ts
    - app/api/admin/bookings/[id]/gnet-evidence/route.ts
    - app/api/admin/gnet/exchange-log/route.ts
    - app/api/admin/gnet/exchange-log/[id]/route.ts
    - tests/admin-gnet-evidence.test.ts
    - tests/admin-gnet-exchange-log.test.ts
  modified: []

key-decisions:
  - "logStartsOn is the Prague calendar day (YYYY-MM-DD) of the oldest log row"
  - "The evidence reads one eq query per stored transaction id of the booking (normally one), because gnet_bookings.booking_id is not unique"
  - "The log tab cursor reuses encodeCursor and decodeCursor of lib/custom-tours/admin-store.ts"
  - "A failed booking-reference or erased read fails the whole log page, so a row is never shown as 'No booking' or not erased by mistake"

patterns-established:
  - "Every answer of these admin read routes, errors included, is Cache-Control no-store"

requirements-completed: [CERT-02]

coverage:
  - id: D1
    description: "Only an admin reads the log or the evidence: 401 and 403 before any read on all three routes"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "npx vitest run tests/admin-gnet-evidence.test.ts tests/admin-gnet-exchange-log.test.ts"
        status: pass
    human_judgment: false
  - id: D2
    description: "The evidence of one GNet booking: merged exchanges, every partner event, partner values, log start, null parts"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "npx vitest run tests/admin-gnet-evidence.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "One exchange with its bodies in the four states, returned as data"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/admin-gnet-exchange-log.test.ts#GET /api/admin/gnet/exchange-log/[id]"
        status: pass
    human_judgment: false
  - id: D4
    description: "The paged log: keyset, cursor checks, exact search, unlinked filter, no body in a list"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/admin-gnet-exchange-log.test.ts#GET /api/admin/gnet/exchange-log"
        status: pass
    human_judgment: false
  - id: D5
    description: "The queries run against the real database (column names, the keyset expression, the is-null erased read)"
    requirement: CERT-02
    verification: []
    human_judgment: true
    rationale: "Every read has only run against a test double; no database is available to the executor"

duration: 5min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 22: Admin read side of the exchange log Summary

**Three admin-only GET routes and one reader module serve the evidence of a GNet booking, the paged exchange log and the bodies of one exchange, with no partner text in any filter string and no body in any list.**

## Performance

- **Duration:** about 5 min
- **Started:** 2026-12-22T14:55:08Z
- **Completed:** 2026-12-22T15:00:10Z
- **Tasks:** 3
- **Files created:** 6

## Accomplishments

- One request gives the office everything GNet asks to see for a booking: the exchange in time order, every partner event (reviewed or not), the partner's old and new values and the day the log starts.
- The log tab has its data: 50 rows a page by keyset, an exact transaction search and a "without a booking" filter.
- Bodies load one exchange at a time, with the state (`json`, `none`, `too_large`, `erased`) decided on the server.

The partner events and partner values need migration 116; before it they read as null.

## Task Commits

1. **Task 1 (tracer): evidence of one booking** - `096fcf62` (test), `f5796b50` (security)
2. **Task 2: one exchange with its bodies** - `ca717b7b` (test), `ce3c18c5` (security)
3. **Task 3: the paged log** - `89eba2cc` (test), `23761ba2` (security)

Tracer gate: the Task 1 verify was re-run after its commit (26 of 26 passed) before the expansion tasks.

## Answer shapes (for plans 100-23, 100-24, 100-29)

Types are exported by `lib/gnet-exchange-read.ts` and `lib/gnet-exchange-log.ts`; a client component must use `import type` for the former.

### GET /api/admin/bookings/[id]/gnet-evidence

```ts
{
  logStartsOn: string | null            // 'YYYY-MM-DD', Prague day of the oldest log row
  exchanges: ExchangeRow[] | null       // oldest first
  partnerEvents: EvidencePartnerEvent[] | null  // oldest first, reviewed or not
  partnerValues: EvidencePartnerValue[] | null  // oldest first
}

type ExchangeRow = {
  id: string; at: string; direction: 'in' | 'out'; kind: string; transactionId: string | null
  httpStatus: number | null; success: boolean | null; message: string | null; erased: boolean
}
type EvidencePartnerEvent = {
  id: string; at: string; kind: 'update' | 'cancel'; outcome: 'applied' | 'refused' | 'cancelled'
  reasonCode: string | null; fields: string[]; reasonText: string | null
}
type EvidencePartnerValue = { at: string; field: string; oldValue: string | null; newValue: string | null }
```

- `null` means "could not be read"; `[]` means "nothing".
- A partner value belongs to the event with the same `at` string (both are written in one transaction). Compare the strings, not parsed dates.
- `reasonText` is set only for `outcome: 'refused'`: the fixed text the answer carried.
- `field` is the stored history field, including the `partner_request:` prefix of a refused update.
- Errors: 401, 403, 400 `Invalid booking id`, 404 `Booking not found`, 422 `not_gnet`, 500 `DB read failed` (the booking itself).

### GET /api/admin/gnet/exchange-log

Query: `cursor` (the `nextCursor` of the last answer), `tx` (exact transaction id, trimmed, at most 200 characters), `unlinked=1`.

```ts
{ rows: (ExchangeRow & { bookingReference: string | null })[]; nextCursor: string | null }  // newest first, 50 a page
```

Errors: 401, 403, 400 `Invalid cursor`, 400 `Invalid transaction id`, 500 `DB read failed`.

### GET /api/admin/gnet/exchange-log/[id]

```ts
{ request: BodyView; answer: BodyView }
type BodyView =
  | { state: 'json'; value: unknown }
  | { state: 'none' }
  | { state: 'too_large'; bytes: number }
  | { state: 'erased' }
```

Errors: 401, 403, 400 `Invalid exchange id`, 404 `Exchange not found`, 500 `DB read failed`.

### Cursor format

base64url of `<created_at>|<id>` of the last row shown, `created_at` as PostgREST prints it. Opaque to the browser. On the server it must match a timestamp pattern and a uuid pattern before the filter `created_at.lt."T",and(created_at.eq."T",id.lt."ID")` is built.

## Log lines

`[admin/gnet-evidence:{booking|exchanges|partner_events|partner_values|log_start}] read failed booking={id} code={code}` and `[admin/gnet-exchange-log:{page|erased|bookings}] read failed code={code}` (`:one` adds `id={id}`).

## Deviations from Plan

None - plan executed as written. One addition inside it: the erased read asks for the ids in batches of 100, so a booking with a long run does not build an over-long request address.

## TDD Gate Compliance

Each task has a `test(100-22)` commit before its `security(100-22)` commit. RED runs used throwaway stubs that were never committed (24 of 26, 11 of 11 and 30 of 42 failed on assertions; the 12 passing in Task 3 are the Task 2 cases and nothing of the new route). The implementation commits carry the `security(100-22):` prefix instead of `feat`, as the plan requires. The `f5796b50` commit also corrects the test double of the evidence file, which did not apply `order()` to reads without a limit.

## Verification

- `npx vitest run tests/admin-gnet-evidence.test.ts tests/admin-gnet-exchange-log.test.ts`: 68 passed.
- Those two plus the exchange-log module test and the source-scanning tests (booking-status-parity, dashboard-app isolation, driver-cabinet isolation and security, pickup-tz confinement, VPS isolation): 355 passed.
- `npx tsc --noEmit`: 25 errors (baseline), none in the new files.
- `npx eslint --quiet` on the new files: clean.

## Provisional owner choices

1. **D-30, exact search:** the transaction search finds the whole id only. The input is trimmed, so an id a partner stored with leading or trailing spaces cannot be found by search.
2. **Log start day:** shown as the Prague calendar day.

## Known limits

- `logStartsOn` is also null when its own read failed. A screen that shows "nothing recorded yet" for null would then say so for an existing log; this needs the exchange read to succeed while the one-row read fails.
- The exchange reads of one booking have no row limit of their own, so the database default (1000 rows per read) applies. No real trip is near it.

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Plans 100-23, 100-24 and 100-29 read the shapes above.
- **For 100-26:** after migration 116 open the evidence of one GNet booking and check that `partnerEvents` and `partnerValues` are arrays, not null. Press "Show 50 older" once on the log tab (the keyset expression has only run against a test double).
- Migration 119 adds the index the log tab pages on; without it the page still works, only slower.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The six files and the six task commits exist.
