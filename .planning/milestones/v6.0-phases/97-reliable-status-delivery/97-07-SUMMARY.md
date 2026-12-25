---
phase: 97-reliable-status-delivery
plan: 07
subsystem: api
tags: [gnet, assign, partner-price, traceability]
status: complete

requires:
  - phase: 97-reliable-status-delivery
    provides: push contract kind 'status' | 'update' (97-12), delivery engine that refuses updates before ASSIGNED was delivered and after the exchange ended (97-04)
provides:
  - assign route reassign branch covering assigned, en_route, on_location, on_board with an 'update' push (logTag [assign:gnet-reassign])
  - partner-price PATCH answer field gnet_update ('queued' | 'with_confirm' | 'not_sent_completed' | 'not_sent_closed')
  - tests/admin-assign-gnet.test.ts (driver change cases)
  - STAT-07 split recorded in ROADMAP.md and REQUIREMENTS.md
affects: [97-09, 97-10, 98]

plan_head_before: 35f0f1fce5bc211c1fa41b95035b2fc730dde47e
plan_head_after: 0667bffa83c121537943f985f5661eb312b45b4d

actuals:
  tokens: 14000
  tasks: 3
  commits: 4

key-files:
  created:
    - tests/admin-assign-gnet.test.ts
  modified:
    - app/api/admin/bookings/[id]/assign/route.ts
    - app/api/admin/bookings/[id]/partner-price/route.ts
    - tests/admin-partner-price.test.ts
    - .planning/ROADMAP.md
    - .planning/REQUIREMENTS.md

key-decisions:
  - "A driver change at an in-progress step now writes bookings.driver_id for every booking (site and GNet), status untouched; the previous driver's trip link stops working because hasTripIdentity binds to bookings.driver_id (T-97-24)"
  - "The route pushes with status = the booking's current status and kind 'update'; the engine decides whether anything is sent (nothing before ASSIGNED delivered, nothing after the exchange ended)"
  - "Partner-price decides gnet_update in the order closed exchange, completed, pending/unpaid, else queued; only 'queued' schedules a push, and the push is an 'update' so the literal CONFIRMED is never re-sent after ASSIGNED"
  - "STAT-07 stays counted once (under Phase 98) in the coverage totals, with a note that the driver half ships in Phase 97"

requirements-completed: [STAT-01, STAT-03]
requirements-partial: [STAT-07 (driver part; vehicle part stays in Phase 98)]
---

# Phase 97 Plan 07: Driver and price changes under the once-only rule Summary

A driver change at assigned or any in-progress step now updates the booking and sends the new chauffeur to GNet as an `update` push, and a partner price change repeats the furthest delivered code instead of re-sending CONFIRMED; the roadmap and requirements record the STAT-07 split.

## Tasks

| Task | Name | Commits |
| ---- | ---- | ------- |
| 1 (tracer, TDD) | Driver change at en_route / on_location / on_board updates the booking and pushes an update | 828c8e08 (RED), 3719f402 (GREEN) |
| 2 (TDD) | Agreed price change repeats the furthest code, stored only when completed or closed | 26a0f820 |
| 3 | STAT-07 traceability split | 0667bffa |

## What changed

- `app/api/admin/bookings/[id]/assign/route.ts`: the reassign branch condition is now `previousStatus === 'assigned' || IN_PROGRESS_BOOKING_STATUSES.has(previousStatus)`. Before this plan only `assigned` wrote `driver_id`; at en_route/on_location/on_board the assignment row was inserted while the booking kept the old driver (RESEARCH C4). GNet bookings schedule `pushGnetForTransition({ status: previousStatus, kind: 'update', logTag: '[assign:gnet-reassign]' })`. Completed, cancelled and no_show are still refused with 422 `booking_closed` before the insert.
- `app/api/admin/bookings/[id]/partner-price/route.ts`: the `gnet_bookings` update selects `id, exchange_closed_at`; the answer carries `gnet_update`. Closed exchange gives `not_sent_closed`, completed gives `not_sent_completed`, pending/unpaid gives `with_confirm`, anything else gives `queued` and schedules an `update` push. The price, the `amount_eur`/`amount_czk` sync and the audit row are unchanged.
- `tests/admin-assign-gnet.test.ts` (new, 11 cases): four statuses with push, site booking without push, three closed statuses refused, failing driver_id update logged and not pushed.
- `tests/admin-partner-price.test.ts`: the old "completed re-sends COMPLETE" case replaced by the five D-21/D-17 cases plus an assigned case asserting no CONFIRMED re-send.
- ROADMAP.md: Phase 97 requirements line and success criterion 6, Phase 98 requirements line and criterion 4 note. REQUIREMENTS.md: STAT-07 traceability row, coverage note, footer. Plan progress rows left to `roadmap update-plan-progress`.

## Verification

- `npx vitest run tests/gnet-*.test.ts tests/admin-assign*.test.ts tests/admin-partner-price.test.ts tests/driver-cabinet-assign-email.test.ts tests/admin-bookings*.test.ts`: 33 files, 1012 tests, all pass. No existing test needed adjusting (Test B and Test D of admin-assignment.test.ts still hold).
- `npx tsc --noEmit`: no error in the two routes or the two test files touched.
- `npx eslint --quiet` on the four touched code files: clean. The three traceability greps pass.

## Deviations from Plan

None - plan executed as written. The Task 1 RED commit (tests first) follows the TDD flag.

## Known Stubs

None.

## Threat Flags

None. T-97-23 (no driver phone after the trip ended) rests on the engine's refusal rules and the 422 gate tested here; T-97-24 and T-97-25 are covered by the route tests above.

## Notes for the orchestrator

- The screen does not yet read `gnet_update`; plan 97-10 (partner-price save note) is the consumer.
- Nothing here needs a live database; migration 111 is still unapplied (plan 97-03).
