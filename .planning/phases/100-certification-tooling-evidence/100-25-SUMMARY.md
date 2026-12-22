---
phase: 100-certification-tooling-evidence
plan: 25
subsystem: infra
tags: [gnet, owner-script, security, purge, bash, supabase]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "119: gnet_test_purge_list (100-04) and gnet_test_purge_delete (100-05), schema file only, not applied"
provides:
  - "scripts/gnet-test-purge.sh: owner command, lists by default, deletes only behind --delete and a typed phrase with the count"
  - "Repo guard: nothing under app/, lib/ or components/ names the purge functions or the hold column"
affects: [100-26, 100-27, 102]

actuals:
  tokens: 8400
  tasks: 3
  commits: 6

plan_head_before: 2a61fe678e37db33e918ca79211d841b6b469561
plan_head_after: bb720b0230cce7785271553b4630fd9cb98d97dc
commits: 6

tech-stack:
  added: []
  patterns:
    - "A shell script is tested by running it against a fake curl that records arguments, standard-input config and environment"
    - "A delete whose answer never arrived is reported as unknown, not as nothing removed"

key-files:
  created:
    - scripts/gnet-test-purge.sh
    - tests/gnet-test-purge-script.test.ts
  modified: []

key-decisions:
  - "Exit status 3 for a delete with an unknown outcome (no answer, gateway error, unreadable success)"
  - "An ok listing that also lists blocked rows, or whose count differs from its rows, is not deleted from"
  - "No temporary file: the answer is held in a variable, the key only in curl's standard-input config"

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "Listing mode: removable, kept as evidence and blocked reservations, nothing removed, key never exposed"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/gnet-test-purge-script.test.ts (static safety, refusals, listing mode)"
        status: pass
    human_judgment: true
    rationale: "Run only against a fake curl. The two request headers and the hidden prompt in a real terminal are proven by the owner's first listing (100-27)."
  - id: D2
    description: "Delete only behind --delete and the typed phrase, with the listed count and fingerprint"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/gnet-test-purge-script.test.ts (delete mode)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Hostile answers are inert; two purge functions only; application code cannot name them"
    requirement: CERT-01
    verification:
      - kind: unit
        ref: "tests/gnet-test-purge-script.test.ts (hostile answers; what the script and the application can reach)"
        status: pass
    human_judgment: false

duration: 8min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 25: Owner purge command Summary

**`scripts/gnet-test-purge.sh` lists what a test-reservation purge would remove and deletes only behind `--delete` plus the typed phrase with the count, sending back the count and fingerprint of the list just printed.**

The script was only ever run against a fake curl. It was never run against a real project or database, and no key was used. Migration 119 is still a file only, so the script cannot work on production before plan 100-26.

## Usage (for the owner)

From the repository root, in the Terminal panel:

```bash
# list only, removes nothing
bash scripts/gnet-test-purge.sh https://<project>.supabase.co

# list, then remove after the typed phrase (not before GNet's sign-off, Phase 102)
bash scripts/gnet-test-purge.sh https://<project>.supabase.co --delete
```

It asks for the service role key, typed hidden. The phrase, exactly, with the count the list just printed:

```
DELETE <count> TEST RESERVATIONS
```

| Exit | Meaning |
|------|---------|
| 0 | listed, removed, or nothing to remove |
| 1 | nothing was removed: blocked, wrong phrase, no usable key or answer, or the database refused |
| 2 | wrong arguments or address |
| 3 | the delete was sent and its outcome is not known: list again |

## Performance

- **Duration:** about 8 min
- **Started:** 2026-12-22T15:59Z
- **Completed:** 2026-12-22T16:07Z
- **Tasks:** 3
- **Files modified:** 2

## Task Commits

1. **Task 1 (tracer): listing mode** - `63487369` (test), `32d5ddd8` (security)
2. **Task 2: delete mode** - `6d36ec0e` (test), `e1309035` (security)
3. **Task 3: hostile answers and safety pins** - `69a3fa0f` (test), `bb720b02` (security)

The tracer gate was passed by re-running its automated verify after the commit (21 tests green, executable bit, `bash -n`).

## TDD gate compliance

Tasks 1 and 2 were red before the code (20 and 27 failing cases). In Task 3 only one new case failed first (an ok listing with blocked rows). The other new cases passed at once: validation of count and fingerprint, the body built by node and the escaped printing were already needed by the behaviour of Tasks 1 and 2. The repo guard was meant to be green from the start.

## Provisional owner choices

Built as the plan says; the owner has not confirmed them.

- **D-15:** the one documented command is this script, with no purge button; listing is the default; delete needs the flag and the typed phrase.
- **D-14, D-16, D-18:** the script has no way to touch the evidence hold, so the existing `gnettest` reservations are shown as kept as evidence.
- **Executor choices:** `--delete` is accepted only after the address; the run record names the actor `gnet-test-purge:<operating-system user>`; blocked rows show reference and reason (see below).

## Deviations from Plan

### Differs from the plan's wording

**Blocked rows show two fields, not five.** The plan's must-have lists reference, account number, status, pickup date and created date for blocked reservations too. `gnet_test_purge_scan` of migration 119 returns only `{reference, reason}` for a blocked row, so the script prints those two. Showing five would need a change to migration 119.

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] A delete with no readable answer is reported as unknown**
- **Found during:** Task 2
- **Issue:** after a timeout or a gateway error (502, 503, 504) the database may have committed; "nothing was removed" could be false.
- **Fix:** HTTP 4xx and 500 mean nothing was removed; no answer, any other status or an unreadable 200 end with exit 3 and "list again". The delete is never sent twice.
- **Committed in:** `e1309035`

**2. [Rule 2 - Missing Critical] A contradictory listing is not deleted from**
- **Found during:** Tasks 1 and 3
- **Issue:** an `ok` answer with blocked rows, or with a count different from its removable rows, would have asked for the phrase.
- **Fix:** the count is treated as unusable: no prompt, no second call.
- **Committed in:** `32d5ddd8`, `bb720b02`

**3. [Rule 2 - Missing Critical] More ways to leak the key closed**
- **Found during:** Task 1
- **Fix:** `set +x +a` (no tracing, no automatic export), `unset` before `read` (an exported variable of the same name), `curl -q` (no curlrc), and the key must match `[A-Za-z0-9._-]+` before it goes into the curl config.
- **Committed in:** `32d5ddd8`

**4. [Rule 1 - Bug] The listing call now sends a JSON body**
- **Found during:** Task 2
- **Issue:** Task 1 posted without a body or content type, which a gateway may refuse.
- **Fix:** both calls send JSON (`{}` for the listing). Not proven against a real project either way.
- **Committed in:** `e1309035`

As in the earlier plans of this run, the commits are on `docs/97-context`, the branch the shared brief pins, not on an `agent-*` branch.

**Total deviations:** 4 auto-fixed (3 missing critical, 1 bug) and one wording difference. No scope change.

## Verification

- `npx vitest run tests/gnet-test-purge-script.test.ts tests/gnet-farmin-latency-script.test.ts`: 82 tests passed.
- `test -x` and `bash -n` pass on macOS bash 3.2; the script names exactly `rpc/gnet_test_purge_delete` and `rpc/gnet_test_purge_list`.
- `npx tsc --noEmit`: 25 errors, the baseline. `npx eslint --quiet tests/gnet-test-purge-script.test.ts`: clean.

## Threat Flags

None beyond the plan's threat model.

## Known Stubs

None.

## Notes for later plans

- **100-26 / 100-27:** before migration 119 is applied the listing ends with "HTTP 404. Nothing was removed." After the apply, the first listing is also the first real proof of the request: PostgREST with the key in both `apikey` and `Authorization` (research assumption A4). HTTP 401 there points at the headers, and nothing is at risk.
- **100-27:** the owner needs a checkout that contains the script (the main checkout is stale until this branch is merged). Run the listing only; every `gnettest` reservation must appear under "Kept as evidence".

## Issues Encountered

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

The command of success criterion 2 exists and is tested. It becomes usable after the live apply of migration 119 (100-26).

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The three files exist and the six task commits are in the repository. CERT-01 is declared by later plans too, so it stays open in REQUIREMENTS.md.
