# Phase 99: deferred items (found during execution, outside the running plan's scope)

## From plan 99-01

- `tests/booking-status-migration.test.ts` fails to load (ENOENT): it reads
  `.planning/phases/87-status-service-driver-step-flow/87-02-smoke.sql`, and that phase directory is not in this
  worktree. The suite therefore runs 0 tests from that file. Unrelated to migration 116; not fixed.
  status: acknowledged

## From plan 99-05

- 3 tests of `tests/email-policy-block.test.ts` and 3 of `tests/webhooks-stripe-payments.test.ts` fail. The same 6 fail on
  a clean export of the plan's base commit `67fbf238` (run 2026-12-22), so they predate this plan. Cause not looked into;
  not fixed.
- `tests/quote-builder.test.tsx` "a quote of 19 trips takes one more" (about 44 s) failed once in a 93-file run and passed
  43/43 alone: a timeout under load.
  status: acknowledged

## From plan 99-06

- 2 tests of `tests/BookingsTable.test.tsx` fail ("cancel dialog for a card_hold booking ... (variant D)" and "... already
  paid by card (captured) announces a full refund (88-REVIEW T4)"): `Found multiple elements with the role "status"`. Both
  fail the same way on a clean export of the plan's base commit `8105dca8` (run 2026-12-22), so they predate this plan.
  Not fixed.
  status: acknowledged
