---
phase: 97-reliable-status-delivery
plan: 08
subsystem: api
tags: [gnet, admin-api, security, push-summary]
status: complete

requires:
  - phase: 97-reliable-status-delivery
    provides: migration 111 functions (gnet_push_manual_resend, gnet_decline_reservation, gnet_close_trip), decline vocabulary and sanitizeDeclineComment (97-02), deliverPlannedGnetPushes (97-04)
provides:
  - POST /api/admin/bookings/[id]/gnet-resend (Send again)
  - POST /api/admin/bookings/[id]/gnet-decline (decline with a reason, REJECT after the response)
  - POST /api/admin/bookings/[id]/gnet-close (Close trip with the confirmed total, CLOSE after the response)
  - GnetPushSummary type and display helpers in lib/gnet-push-state.ts
  - summarizeGnetPush, loadGnetPushSummary and AdminBookingGnet.push in lib/gnet-booking-info.ts
affects: [97-09, 97-10]

plan_head_before: 80d3bedd
plan_head_after: 660b585b431f99fa3c28f2f90177d49608b55cb2

actuals:
  tokens: 30000
  tasks: 3
  commits: 6

key-files:
  created:
    - app/api/admin/bookings/[id]/gnet-resend/route.ts
    - app/api/admin/bookings/[id]/gnet-decline/route.ts
    - app/api/admin/bookings/[id]/gnet-close/route.ts
    - tests/admin-gnet-resend.test.ts
    - tests/admin-gnet-decline.test.ts
    - tests/admin-gnet-close.test.ts
  modified:
    - lib/gnet-push-state.ts
    - lib/gnet-booking-info.ts
    - tests/gnet-booking-info.test.ts
    - tests/gnet-push-state.test.ts

key-decisions:
  - "Resend answers 200 { ok, sent, stop, push }; RPC status closed gives 422 exchange_closed, nothing gives 422 nothing_to_send, no_row gives 422 not_gnet; the drain is awaited and a throwing drain still answers with stop.reason 'error'"
  - "Decline and Close do the audit row before the response and schedule deliverPlannedGnetPushes(id, key, 'after') in after(); the rule refusals are 422 with the reason as error, except already_declined which is 409"
  - "Close reads agreed_amount_eur before the RPC only to fill audit old_value; the route never writes agreed_amount_eur or any table itself (D-22)"
  - "summarizeGnetPush: failed is the head open row when failed or exhausted (retriesLeft = max(0, 6 - failed_attempts)); update rows count for waiting and lastDelivered but never for furthestDelivered; awaitingClose is a completed booking with an open exchange, as the plan states"
  - "partnerVersusOursLine returns null when the booking status is off the chain (pending, unpaid, cancelled, no_show); the helper uses its own status-to-code map and BOOKING_STATUS_LABELS (a pure module), no server import"
  - "attachGnetInfo reads the ledger sequentially after the gnet_bookings read (so a failed gnet read still logs once and returns the rows unchanged); a ledger failure logs once and sets push null"

requirements-completed: [STAT-02, STAT-03, STAT-09, STAT-10]
---

# Phase 97 Plan 08: Send again, Decline, Close trip and the push summary

The three office actions on a partner booking are admin routes over the migration 111 functions, and every GNet row in the admin list and board now carries a push summary.

## What was built

- **gnet-resend**: guard order (body size, 401/403, id 400, booking 404, not_gnet 422), then `gnet_push_manual_resend`, one awaited `manual` drain, audit row `gnet_resend` (codes sent, or `none`), answer with the fresh summary.
- **gnet-decline**: strict schema `{ reason, comment? }`, comment through `sanitizeDeclineComment` (one line, 300 characters, plain text), `gnet_decline_reservation` with the admin id as actor, audit `gnet_decline`, REJECT drained in `after()`. A decline is final: no route reopens it.
- **gnet-close**: strict schema `{ total_eur }` (positive, at most 100000, two decimals; 0.01 and 100000 pass, 0, -1, 100000.01, 12.345 are 422 before any database call), `gnet_close_trip`, audit `gnet_close_total_eur` (old = agreed price or null), CLOSE drained in `after()`.
- **Push summary**: `GnetPushSummary`, `summarizeGnetPush` (pure), `loadGnetPushSummary` (null on any failure), one ledger query per list page in `attachGnetInfo`, with explicit column lists (no `raw_payload`, no `extras`).
- **Display helpers**: `partnerVersusOursLine`, `exchangeClosedLine`, `REFUSED_CANCEL_TEXT`, `gnetPushMarkers`, `GNET_PUSH_MARKER_LABELS`, `GnetPushMarkerKind`.

## Verification

- `npx vitest run` on tests/gnet-*.test.ts, tests/admin-gnet-*.test.ts, tests/admin-bookings*.test.ts, tests/admin-partner-price.test.ts, tests/dispatch-board.test.tsx, tests/gnet-booking-vehicle-line.test.tsx: 1180 of 1182 passed in the combined run; the two dispatch-board cases that failed under load pass when the file runs alone (59/59).
- `npx tsc --noEmit`: no error in `lib/` or `app/`; 25 errors under `tests/`, equal to the baseline.
- `npx eslint --quiet` on the changed files: clean.
- Nothing here needed a live database: the RPCs are mocked; the live proof of the SQL is plan 97-03's smoke.

## Deviations from Plan

None - plan executed as written. The tasks were committed as a failing-test commit followed by the `security:` implementation commit, which gives six commits instead of three.

## Notes for the orchestrator

- `GNET_INFO_SELECT` now names the seven migration 111 columns of `gnet_bookings`. Until migration 111 is applied live, that read fails and `attachGnetInfo` logs and returns the rows without `gnet` (its existing never-break path). Apply 111 (plan 97-03) before this code reaches production.
- STAT-09 flagged assumption stays open: whether the partner sees the decline reason in REJECT is unconfirmed (RESEARCH A1).
- Plans 97-09 and 97-10 consume the route paths, response shapes and the exported names listed under `provides`.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model (T-97-26 to T-97-30 mitigated: admin guard first, strict schemas, 2 000-byte body cap, audit rows, explicit column lists, errors cut to 200 characters).

## Self-Check: PASSED

All three route files, three new test files and the commit hashes (82dc551e, 67e80cdb, f19354bb, 6f70e31b, 0347466a, 660b585b) exist.
