---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 09
subsystem: database
tags: [gnet, backfill, script, security, sql-generation]

requires:
  - phase: 96-02
    provides: "buildReservationContent, GnetPayloadSchema, stripUnsafeText (the mapper this generator reuses)"
  - phase: 96-06
    provides: "migration 109, public.gnet_write_content(uuid, jsonb), live on production"
provides:
  - "scripts/backfill-gnet-content.ts: BACKFILL_SELECT_SQL, POST_DEPLOY_SELECT_SQL, sqlLiteral, planBackfill (modes backfill and refresh), clearLegacyStatement, clearLegacyForRows, main (CLI)"
  - "tests/backfill-gnet-content.test.ts: 29 tests (mapping, guards, escaping, skips, refresh, clear, CLI flags)"
affects: [96-14]

actuals:
  tokens: 6700
  tasks: 2
  commits: 2
plan_head_before: 825b7f81981873683386bcc7184cb96050287a5e
plan_head_after: f20fa472133e520a95873c9cfdc101a85e4350c1

tech-stack:
  added: []
  patterns:
    - "SQL generator that never opens a connection: orchestrator exports rows, script emits SQL, orchestrator runs it with the MCP"
    - "Partner JSON embedded as one single-quoted literal with doubled quotes, ids gated by a UUID regex"

key-files:
  created:
    - scripts/backfill-gnet-content.ts
    - tests/backfill-gnet-content.test.ts
  modified: []

key-decisions:
  - "Statement shape is `SELECT public.gnet_write_content('<id>'::uuid, '<json>'::jsonb) WHERE <guards>;` so the guard sits in the statement and a repeat run writes nothing"
  - "Refresh mode keeps head and literal identical to backfill mode; only the guard differs (open gnet AND (special_requests IS NOT NULL OR no passenger and no note rows))"
  - "The clear statement is fed only the planned (touched) ids of one file, so a skipped booking keeps its old text"
  - "The closed-status SQL list is a local constant pinned to isClosedBookingStatus by a test, rather than a second source of truth"

patterns-established:
  - "CLI guarded by an argv[1] filename match, with main() exported for tests"

requirements-completed: [NOTE-01, NOTE-02]

coverage:
  - id: D1
    description: "A stored payload becomes one guarded gnet_write_content statement built by the production mapper; the decoded literal equals the mapper output; planning twice gives identical output"
    requirement: "NOTE-01"
    verification:
      - kind: unit
        ref: "tests/backfill-gnet-content.test.ts#planBackfill: one exported row becomes one guarded statement (D-11)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Hostile partner text (quotes, semicolons, comment markers, dollar signs, backslashes, newlines) and hostile ids cannot end the literal or reach SQL"
    requirement: "NOTE-02"
    verification:
      - kind: unit
        ref: "tests/backfill-gnet-content.test.ts#hostile partner text cannot end the literal (T-96-27)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Bad id, closed status and invalid payloads are skipped with a reason and never planned; the script imports no database client and reads no environment file"
    requirement: "NOTE-02"
    verification:
      - kind: unit
        ref: "tests/backfill-gnet-content.test.ts#skipped rows (nothing is guessed), #planBackfill (no-database source check)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Refresh mode guard, POST_DEPLOY_SELECT_SQL, and the clear statement limited to planned ids with existing content rows"
    requirement: "NOTE-01"
    verification:
      - kind: unit
        ref: "tests/backfill-gnet-content.test.ts#refresh mode, #POST_DEPLOY_SELECT_SQL, #clearLegacyStatement and clearLegacyForRows, #CLI flags"
        status: pass
    human_judgment: false
  - id: D5
    description: "The generated SQL executed against the real production database (guards, write, clear) behaves as modelled"
    verification: []
    human_judgment: true
    rationale: "The generator never touches a database and this executor has no Supabase MCP; the live run is plan 96-14 (orchestrator)"

duration: 20min
completed: 2026-12-17
status: complete
---

# Phase 96 Plan 09: Backfill statement generator Summary

**`scripts/backfill-gnet-content.ts` turns exported `gnet_bookings.raw_payload` rows into guarded `SELECT public.gnet_write_content(...)` statements through the same `buildReservationContent` mapper the Farm In route uses, with a refresh mode and a clear-legacy statement for the post-deploy steps, and without ever connecting to a database.**

## Accomplishments

- `planBackfill(rows, { mode })`: UUID-checks the id, skips closed statuses, parses `stripUnsafeText(raw_payload)` with `GnetPayloadSchema`, builds the content and emits one statement per booking. Rows with a bad id, closed status or unusable payload are skipped with `bad_id`, `closed` or `payload_invalid`; the function never throws on bad rows.
- Guards inside every statement: `backfill` mode needs the booking to be gnet and open and to have no passenger and no note rows; `refresh` mode needs gnet, open and (`special_requests IS NOT NULL` or no passenger and no note rows). Running either twice changes nothing more.
- `sqlLiteral`: single quotes, every quote doubled; refuses NUL. Correct under `standard_conforming_strings = on` (Postgres default), where backslash, `$` and `--` are inert inside a literal. JSON.stringify keeps newlines as `\n` text, so a statement never contains a raw newline from partner text.
- `clearLegacyStatement(ids)` / `clearLegacyForRows(rows)`: one `UPDATE public.bookings SET special_requests = NULL` for the planned ids of a file, only where the booking is gnet, open, still carries old text and already has passenger, note or location-part rows. Invalid id throws `invalid booking id`; empty gives `null`.
- CLI: `--print-select`, `--print-post-deploy-select`, `--input <file>` (dry-run summary on stderr: counts, ids and reasons only), `--emit-sql`, `--refresh`, `--clear-legacy`. Input may be a JSON array or an object with `rows`/`data`, or text wrapping an array.

## Commands for the orchestrator (plan 96-14)

Run from `/Users/romanustyugov/Desktop/Prestigo-wt-phase96` (`tsx` is not a repo dependency; `npx tsx` fetches it, the plan's own command form). Keep every exported file in the session scratchpad, never in the repo.

Before the production deploy:

1. `npx tsx scripts/backfill-gnet-content.ts --print-select` then run that SELECT through the Supabase MCP `execute_sql`, save the JSON rows to `<scratchpad>/rows.json`.
2. `npx tsx scripts/backfill-gnet-content.ts --input <scratchpad>/rows.json` (dry run: `statements=<n> skipped=<n>`, ids and reasons).
3. `npx tsx scripts/backfill-gnet-content.ts --input <scratchpad>/rows.json --emit-sql > <scratchpad>/backfill.sql`, apply with `execute_sql` in batches of at most 20, stopping at the first error.

Right after the production deploy:

- P1: `npx tsx scripts/backfill-gnet-content.ts --print-post-deploy-select`, run it, save to a NEW file.
- P2: `npx tsx scripts/backfill-gnet-content.ts --refresh --input <file>` (dry run), then the same with `--emit-sql`, applied in batches of at most 20.
- P3 (only after P2 is applied): `npx tsx scripts/backfill-gnet-content.ts --clear-legacy --input <same file>`, run the one printed UPDATE (stderr says `nothing to clear` when no id was planned).
- Delete every exported file afterwards.

## Task Commits

1. **Task 1 (tracer): exported row to mapper to one guarded statement** - `1ffb8b5f` (security)
2. **Task 2: skips, hostile text, refresh, clear, CLI tests** - `f20fa472` (security)

## Verification

- `npx vitest run tests/backfill-gnet-content.test.ts tests/gnet-reservation-content.test.ts`: 86 passed (29 backfill, 57 mapper).
- `npx tsc --noEmit`: 25 errors (baseline, all in `tests/`), none in the two files. ESLint on both files: clean.
- No import from `lib/supabase`, no `process.env`, no `.env` string in the script (asserted by a test). No hard-coded prices.
- Not run: the full suite (not requested); the generated SQL against a real database (no Supabase MCP here, by design).

## Deviations from Plan

1. **[Judgment] Task order inside the tracer commit:** the script was written in one pass, so Task 1's commit already contains the Task 2 exports (`POST_DEPLOY_SELECT_SQL`, refresh mode, clear functions, CLI flags). Task 2's commit adds the tests that cover them (plus the exported `main` and the CLI tests). All behavior cases of both tasks pass at HEAD.
2. **[Judgment] `main` exported** and a CLI-flag test group added (not in the plan's behavior list) so the flags are covered without spawning `tsx`, which is not installed in the repo.
3. **[Judgment] A non-string status is not skipped by the script**; only a known closed status is (reason `closed`). The SQL guard re-checks status for every statement, and the plan allows only three skip reasons.
4. **[Judgment] Process:** the generic agent-branch namespace check was not applied (orchestrator pinned `docs/96-context`); the project `verify` skill was replaced by its parts run directly (tsc, eslint, the two test files, the price and secret greps), since the plan names only those gates.

## Known Stubs

None.

## Threat Flags

None beyond the plan's threat model. T-96-27 (hostile-payload and hostile-id tests), T-96-28 (stderr summary holds ids and reasons only, tested against names and phones), T-96-52 (refresh and clear guards, skipped-row-not-cleared test) are covered.

## Self-Check: PASSED

- `scripts/backfill-gnet-content.ts` and `tests/backfill-gnet-content.test.ts`: present.
- Commits `1ffb8b5f` and `f20fa472` present on `docs/96-context`.
