# 96-14 Live apply: D-11 re-parse of unfinished GNet bookings

Run by the orchestrator through the Supabase MCP on 2026-12-17, project `rideprestigo`
(`enakcryrtxlnjvjutfpv`). Precondition met: `96-06-LIVE-APPLY.md` contains SMOKE_OK_109 (migration 109 is live).

This file holds ids and counts only: no passenger name, phone or note text.

## Export

`npx tsx scripts/backfill-gnet-content.ts --print-select` printed the candidate SELECT (GNet bookings that are not
cancelled, completed or no_show and have no passenger row and no note row). Run with `execute_sql`, it returned no row.

BACKFILL_ROWS=0

Why zero: production holds 21 GNet bookings and every one of them is closed (9 cancelled, 12 completed). There is no
unfinished GNet booking to re-parse. Closed bookings are out of scope of D-11 and stay as they are.

## Dry run

`npx tsx scripts/backfill-gnet-content.ts --input <scratchpad>/rows.json` on the empty export:

BACKFILL_DRY_RUN statements=0 skipped=0

Script output: `mode=backfill rows=0 statements=0 skipped=0`, `touched=` (empty). No skipped id.

## Apply

`--emit-sql` produced an empty file (0 bytes), so nothing was sent to the database.

BACKFILL_APPLIED rows=0

## Re-check

Touched ids: none. Open GNet bookings with no passenger row and no note row: 0 (there is no open GNet booking).

content_missing_after=0
BACKFILL_TOUCHED_IDS=

No spot-check is possible: no booking was touched.

## Cleanup

The scratchpad files `rows.json` and `backfill.sql` were deleted.

scratch_deleted=yes

## Post-deploy (run right after the production deploy of Phase 96)

POST_DEPLOY: done

A GNet booking accepted or updated by the old route between this run and the deploy still carries its notes only in
the old text. These steps move it to the new fields. Run them from the phase worktree, in this order.

P1. `npx tsx scripts/backfill-gnet-content.ts --print-post-deploy-select`. Run the printed SELECT with execute_sql and
    save the JSON rows to a NEW file in the session scratchpad (never inside the repo). Record `POST_DEPLOY_ROWS=<n>`.

P2. `npx tsx scripts/backfill-gnet-content.ts --refresh --input <post-deploy file>` (dry run: record skipped ids with
    reasons; stop and report if a row is skipped as payload_invalid for a reason that looks like a mapper defect; other
    skips are recorded and reported to the owner, never fixed by hand, and P3 still runs, because it never clears a
    skipped id). Then `npx tsx scripts/backfill-gnet-content.ts --refresh --input <post-deploy file> --emit-sql`,
    applied with execute_sql in batches of at most 20, stopping at the first error.
    Record `BACKFILL_RERUN_APPLIED rows=<n> skipped=<n>`.

P3. Only after P2 is applied: `npx tsx scripts/backfill-gnet-content.ts --clear-legacy --input <same post-deploy file>`.
    Run the one printed UPDATE with execute_sql and record `CLEAR_LEGACY_APPLIED rows=<n>`. The clear step takes the
    touched ids of this same file, which now all have content rows. Never feed it a file exported with the Export select
    above.

P4. Re-check with execute_sql: count open GNet bookings (status not cancelled, completed or no_show) whose
    special_requests is not null and record `legacy_text_after=0`. Count open GNet bookings with no booking_passengers
    and no booking_notes row and record `content_missing_after_deploy=0`. BACKFILL_TOUCHED_IDS is empty, so there is no
    touched id to confirm. A non-zero count lists the ids (ids only) and is reported to the owner.

P5. Delete the post-deploy scratchpad file and record `post_deploy_scratch_deleted=yes`. Once P1 to P5 are done after
    the deploy, whoever runs them changes the two pending lines to `POST_DEPLOY: done` and `CLEAR_LEGACY: done`.

CLEAR_LEGACY: done

Manual checks from 96-VALIDATION.md, all pending until after the deploy:

- pending: one GNet test reservation with three passengers, a stop and every note context, compared with the stored
  rows (assumptions A1, A3, A5).
- pending: the routed distance of a one-stop trip compared with Google Maps (assumption A2).
- pending: phones appear on a real device from pickup minus 60 minutes (D-05).

### Post-deploy run, 2026-12-18

Run by the orchestrator right after the production deploy of Phase 96 (PR #187, merge commit ab1d7ded, Vercel
production deployment successful). Ids and counts only.

- P1: the post-deploy SELECT returned no row (production has 21 GNet bookings, none open). `POST_DEPLOY_ROWS=0`
- P2: `--refresh` on the empty export: `mode=refresh rows=0 statements=0 skipped=0`, the `--emit-sql` output was empty,
  nothing was sent to the database. `BACKFILL_RERUN_APPLIED rows=0 skipped=0`
- P3: `--clear-legacy` on the same export answered `nothing to clear`; no UPDATE was run. `CLEAR_LEGACY_APPLIED rows=0`
- P4: `legacy_text_after=0`, `content_missing_after_deploy=0`. BACKFILL_TOUCHED_IDS is empty, so there was no touched id
  to confirm.
- P5: the scratchpad files were deleted. `post_deploy_scratch_deleted=yes`

Production smoke after the deploy: the home page and a locale page answer 200; `POST /api/gnet/farmin` and
`PATCH /api/admin/bookings/{id}/notes` without credentials answer 401.

The three manual checks above stay pending: they need a real GNet test reservation and a real driver device
(tracked in `96-UAT.md`).
