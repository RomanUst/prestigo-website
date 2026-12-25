---
phase: 95-reliable-intake-partner-mapping
plan: 08
subsystem: gnet-integration
tags: [gnet, outbox, qstash, google-routes, pricing, security]
requires: ["95-01", "95-03", "95-07"]
provides:
  - "lib/gnet-geo.ts: resolveWaypoint, toRoutesWaypoint, googleRoutesDistanceKm(origin, destination, { signal }) with PRG coordinates; never throws or hangs"
  - "lib/gnet-price-deliver.ts: deliverGnetPrice outbox handler, createGnetPriceStore, GNET_PRICE_MAX_ATTEMPTS = 5"
  - "lib/outbox.ts: 'gnet.price' event type, parser branch (first job and u<epoch> re-price), gnetPriceKey builder"
  - "lib/lead-sync.ts: gnet.price dispatcher branch at the top of handleClaimed, before every CRM gate"
  - "Outbox page label 'GNet price' with hints for price_unavailable and no_waypoint"
affects: [95-12, 95-13]
tech-stack:
  added: []
  patterns:
    - "injectable store + distance + pricing doubles on an outbox handler (no network or database in tests)"
    - "an abort-race around fetch so a client that ignores the signal still cannot hang the dispatcher"
    - "payload-free log line: key, outcome, code only"
key-files:
  created:
    - lib/gnet-geo.ts
    - lib/gnet-price-deliver.ts
    - tests/gnet-price-deliver.test.ts
    - tests/gnet-geo.test.ts
  modified:
    - lib/outbox.ts
    - lib/lead-sync.ts
    - lib/outbox-labels.ts
    - tests/outbox.test.ts
key-decisions:
  - "The gnet.price branch sits at the very top of handleClaimed (not just above the generic CRM gate), so no CRM or Chatwoot configuration, present or missing, can touch a price job"
  - "A failed calculation never calls gnet_apply_price (it raises on a zero or negative amount): the worker completes the row failed and sets price_calc_state 'failed' itself; a computed amount of zero or less is treated as price_unavailable for the same reason"
  - "googleRoutesDistanceKm races fetch against the abort signal, so a fetch stub or socket that ignores the signal still resolves null (a default 8 s signal applies when the caller passes none)"
  - "No retry-cap override beyond the handler: attempts >= 5 gives up (price_unavailable); retryLater's global 30-attempt cap is never reached"
  - "No operator email on give-up (D-15): the booking carries the unpriced marker and the Outbox page shows the hint"
requirements-completed: []
status: complete
commits: 5
plan_head_before: 52c759660771e379a14c07d4004cfc540eb51548
plan_head_after: fdcb734bf64c59d8d68d65cded57ff3c19a19d89
actuals:
  tokens: 9650
  tasks: 3
  commits: 5
coverage:
  - id: D1
    description: "A gnet.price outbox row is parsed, delivered by the dispatcher without CRM or Chatwoot configuration, and turned into a stored distance and starting price through gnet_apply_price"
    requirement: RECV-02
    verification:
      - kind: unit
        ref: "tests/gnet-price-deliver.test.ts#deliverGnetPrice - happy path"
        status: pass
      - kind: unit
        ref: "tests/gnet-price-deliver.test.ts#dispatcher branch"
        status: pass
    human_judgment: false
  - id: D2
    description: "Google or pricing failure retries with the outbox backoff, the fifth failure gives up visibly (row failed, price_calc_state failed, no email)"
    requirement: RECV-02
    verification:
      - kind: unit
        ref: "tests/gnet-price-deliver.test.ts#deliverGnetPrice - retries and give-up (D-15)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Closed bookings, agreed prices and already-priced first jobs are skipped; hourly bookings are priced from hours without Google"
    requirement: RECV-02
    verification:
      - kind: unit
        ref: "tests/gnet-price-deliver.test.ts#deliverGnetPrice - skips / hourly"
        status: pass
    human_judgment: false
  - id: D4
    description: "The shared Google Routes client is bounded, never throws and never logs an address"
    requirement: RECV-02
    verification:
      - kind: unit
        ref: "tests/gnet-geo.test.ts#googleRoutesDistanceKm"
        status: pass
    human_judgment: false
---

# Phase 95 Plan 08: gnet.price outbox job Summary

**The GNet distance and starting price now come from a durable, retried `gnet.price` outbox job (Google Routes behind an 8 s timeout, price written through the agreed-price-safe `gnet_apply_price` RPC), so the NEW answer no longer has to wait for Google. The route still computes inline until plan 95-12 switches it over.**

## Accomplishments

- `gnet.price:<bookingId>` and `gnet.price:<bookingId>:u<epoch seconds>` keys are parsed by `parseOutboxKey` and built by `gnetPriceKey`; the QStash dispatcher delivers them through a branch that needs only Supabase and Google.
- `deliverGnetPrice` loads the booking, skips closed bookings (`booking_closed`), agreed prices (`agreed_price`), already-priced first jobs (`already_priced`) and vanished bookings (`booking_gone`), resolves the waypoints, calls Google with an `AbortSignal.timeout(8000)` (hourly bookings make no call), prices with `getPricingConfig` + `computeOutboundLegTotal`, and writes distance (0.1 km), `amount_eur` (integer) and `amount_czk` through `gnet_apply_price`.
- A Google or pricing-config failure reschedules with the outbox backoff on attempts 1-4; the fifth gives up: row `failed` with `price_unavailable` and `gnet_bookings.price_calc_state = 'failed'`. A missing pickup or transfer drop-off gives up at once with `no_waypoint`. No operator email is sent.
- `lib/gnet-geo.ts` holds the shared Google client; it resolves `null` on timeout, error, non-OK status or missing distance and logs status codes only.
- Outbox admin page shows "GNet price" with hints for `price_unavailable` and `no_waypoint`.

## Tracer gate

Task 1 was a tracer. Its `<verify>` was re-run end to end after the commit (`tests/gnet-price-deliver.test.ts` plus the outbox, lead-sync, sweep and dispatch suites, 183 tests green) before the expansion tasks started.

## Deviations from Plan

**1. [Rule 2 - Missing critical] A zero computed price is never sent to the RPC**
- **Found during:** Task 2
- **Issue:** `gnet_apply_price` raises on `amount <= 0`; a zero price (for example admin rates left at 0) would turn into a repeating database error instead of a visible give-up.
- **Fix:** amounts `<= 0` give up with `price_unavailable` and mark `price_calc_state` failed; one extra test covers it.
- **Files modified:** lib/gnet-price-deliver.ts, tests/gnet-price-deliver.test.ts
- **Commit:** bfd6bfc9

**2. [Rule 3 - Plan wording] gnet.price branch placed at the top of handleClaimed**
- **Issue:** the plan asked for the branch above `crm_unconfigured`; the file has that string in several branches, so the branch was moved to the first position to satisfy every reading.
- **Commit:** bfd6bfc9

**3. [Process] Task 3 tests passed on first run**
- Task 1 already built `lib/gnet-geo.ts` with the abort race and status-only logging, so the Task 3 tests did not expose a gap and no `lib/gnet-geo.ts` change was needed in Task 3.

**Total deviations:** 1 auto-fixed (Rule 2), 2 notes. **Impact:** none on scope.

## Verification

- `npx vitest run tests/gnet-price-deliver.test.ts tests/gnet-geo.test.ts tests/outbox.test.ts tests/outbox-admin.test.ts tests/outbox-backoff.test.ts tests/outbox-sweep.test.ts tests/lead-sync.test.ts tests/noshow-alert.test.ts` - 8 files, 210 tests pass. `tests/outbox-digest.test.ts`, `tests/outbox-admin-page.test.tsx`, `tests/lead-sync-booking.test.ts`, `tests/integrations-dispatch.test.ts` also pass.
- `npx eslint --quiet` on all changed lib and test files: clean.
- `npx tsc --noEmit`: 25 errors (the worktree baseline), none in changed files.

## Known Stubs

None.

## Threat Flags

None. T-95-24 (timeout plus bounded retries), T-95-26 (agreed price never overwritten, RPC plus handler skip) and T-95-27 (payload-free logs, tested) are mitigated; T-95-25 relies on the unchanged QStash signature check.

## Notes for later plans

- RECV-02 is not marked complete here: plan 95-12 switches the Farm In route to answer without Google and plan 95-13 removes the route's old copy of the Google helpers.
- The store reads the locations from `gnet_bookings.raw_payload->locations->pickup / dropOff`; plan 95-12 must keep that shape when it passes the payload to `gnet_intake_new`.
- Ready for 95-09.

## Self-Check: PASSED

- lib/gnet-geo.ts, lib/gnet-price-deliver.ts, tests/gnet-price-deliver.test.ts, tests/gnet-geo.test.ts exist.
- Commits c610ac5b, 74b43baf, 78857dff, bfd6bfc9, fdcb734b exist on docs/95-context.
