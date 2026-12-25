---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 14
subsystem: database
tags: [gnet, supabase, backfill, checkpoint, security]

requires:
  - phase: 96-reservation-content-passengers-addresses-stops-notes
    provides: migration 109 live (96-06), backfill statement generator (96-09)
provides:
  - "D-11 re-parse run on production: zero unfinished GNet bookings existed, nothing was written"
  - "96-14-LIVE-APPLY.md with the post-deploy list (refresh, then clear on the same export, then re-checks)"
affects: [post-deploy, 96-VERIFICATION]

actuals:
  tasks: 2
  commits: 1

key-files:
  created:
    - .planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-14-LIVE-APPLY.md
  modified: []

key-decisions:
  - "All 21 production GNet bookings are closed (9 cancelled, 12 completed), so the backfill had no candidate row; closed bookings stay untouched per D-11"

requirements-completed: []
---

# Plan 96-14: live re-parse of unfinished GNet bookings

The re-parse ran against production and found nothing to do: there is no unfinished GNet booking.

## What was done

1. **Task 1 (orchestrator, Supabase MCP):** ran the export SELECT printed by the generator: 0 rows. The dry run and
   `--emit-sql` on the empty export gave 0 statements and 0 skips; nothing was sent to the database. The scratch files
   were deleted. Evidence and the post-deploy list are in `96-14-LIVE-APPLY.md`.
2. **Task 2 (check):** the evidence file has every required line, names `--refresh` before `--clear-legacy`, and holds
   ids and counts only; `tests/backfill-gnet-content.test.ts` passes.

## Results

- `BACKFILL_ROWS=0`, `BACKFILL_APPLIED rows=0`, `content_missing_after=0`, `BACKFILL_TOUCHED_IDS=` (empty).
- Production GNet bookings: 9 cancelled, 12 completed, 0 open.

## Deviations

- No spot-check of a touched booking: none was touched.
- This plan ran before its wave-3 siblings (it depends only on 96-06 and 96-09, both complete).

## Left for after the deploy

- Steps P1 to P5 in `96-14-LIVE-APPLY.md` (refresh re-run, clear of the old text, re-checks), and the three manual
  checks from 96-VALIDATION.md (test reservation with every note context, one-stop distance, phones on a real device).

## Self-Check: PASSED
