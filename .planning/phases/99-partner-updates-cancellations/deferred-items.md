# Phase 99: deferred items (found during execution, outside the running plan's scope)

## From plan 99-01

- `tests/booking-status-migration.test.ts` fails to load (ENOENT): it reads
  `.planning/phases/87-status-service-driver-step-flow/87-02-smoke.sql`, and that phase directory is not in this
  worktree. The suite therefore runs 0 tests from that file. Unrelated to migration 116; not fixed.
