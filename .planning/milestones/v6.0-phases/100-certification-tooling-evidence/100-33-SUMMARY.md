---
phase: 100-certification-tooling-evidence
plan: 33
subsystem: infra
tags: [gap-closure, gnet, purge, owner-script, security, bash]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "plan 100-25: scripts/gnet-test-purge.sh and its fake-curl tests; plan 100-32: sender_off_count in the listing"
provides:
  - "delete mode of the owner's purge command only from a terminal"
  - "HTTP 408 and every 5xx on the delete reported as outcome unknown, exit status 3"
  - "one listing line with the number of test reservations under switched-off senders"
affects: [100-26, 100-27, 102]

actuals:
  tokens: 2300
  tasks: 3
  commits: 6
plan_head_before: c8a0c3503c6b8c1e7283268e841fd7a5acb9103c
plan_head_after: dbddd727e5d9d4bd0006baeaff5249bbe4dab8b1
commits: 6

tech-stack:
  added: []
  patterns:
    - "A test-only switch of an owner script needs a fixed sentence and a target that cannot be real"

key-files:
  created: []
  modified:
    - scripts/gnet-test-purge.sh
    - tests/gnet-test-purge-script.test.ts

key-decisions:
  - "Only a 4xx other than 408 on the delete says nothing was removed; 408, 5xx, any other status and no answer say the outcome is unknown"
  - "Delete mode needs standard input to be a terminal; the harness uses a switch that also needs a host starting with not-a-real-project-"
  - "The singular form of the switched-off line is grammatical (it, a sender), not the plural sentence with the number 1"

requirements-completed: [CERT-01]

coverage:
  - id: D1
    description: "A 408 or 5xx on the delete is reported as outcome unknown with exit status 3; other 4xx as nothing removed"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "npx vitest run tests/gnet-test-purge-script.test.ts (delete mode)"
        status: pass
    human_judgment: false
  - id: D2
    description: "A piped --delete is refused before the key prompt; from a terminal delete mode works"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "tests/gnet-test-purge-script.test.ts (delete mode needs a terminal)"
        status: pass
      - kind: manual_procedural
        ref: "one-off run in a pseudo-terminal against a fake curl: exit 0, two calls, key not echoed"
        status: pass
    human_judgment: true
    rationale: "No committed test runs delete mode from a terminal, and the owner's Terminal panel was not tried."
  - id: D3
    description: "The listing says how many test reservations sit under switched-off senders"
    requirement: "CERT-01"
    verification:
      - kind: unit
        ref: "tests/gnet-test-purge-script.test.ts (listing mode, sender_off_count cases)"
        status: pass
    human_judgment: true
    rationale: "The sentence is provisional copy for the owner."

duration: 7min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 33: Owner purge command, terminal-only delete and truthful answers Summary

**The purge script now deletes only when a person types at a terminal, reports a 408 or 5xx on the delete as "outcome unknown, list again", and says how many test reservations sit under switched-off senders (IN-02, IN-03, IN-04).**

**The script was only run against a fake curl.** It was never run against a real address or database, no key was used, and no delete touched any data.

## Performance

- **Duration:** about 7 min
- **Started:** 2026-12-22T19:02:33Z
- **Completed:** 2026-12-22T19:09:00Z
- **Tasks:** 3
- **Files modified:** 2

## Task Commits

1. **Task 1 (tracer):** `8ab502f1` (test, 2 cases red), `647cea9d` (security)
2. **Task 2:** `9ccb2471` (test, 10 cases red), `31fe3171` (security)
3. **Task 3:** `a6beedbc` (test, 4 cases red), `dbddd727` (security)

Tracer gate: verify is automated only and `human_verify_mode` is end-of-phase; it was re-run after the commit and passed.

## Exit statuses

| Exit | Meaning |
|------|---------|
| 0 | listed, removed, or nothing to remove |
| 1 | nothing was removed: refused (also a piped `--delete`), blocked, wrong phrase, no usable key or listing, or a 4xx other than 408 on the delete |
| 2 | wrong arguments or address |
| 3 | the delete was sent and its outcome is not known (no answer, 408, 5xx, any other status, unreadable answer): list again |

## The test-only switch (exact contract)

- Name `GNET_TEST_PURGE_PIPED_INPUT`; the only value that enables it is `only-in-the-test-harness`. Anything else, empty included, is the same as unset.
- Second condition: the host of the address starts with `not-a-real-project-`.
- Effect: delete mode may read the key and the phrase from a standard input that is not a terminal. Nothing else changes.

A Supabase project reference has no hyphen, so no reference can match. Not checked: a chosen (vanity) Supabase subdomain may contain hyphens; matching would still need such a subdomain to start with that prefix and the variable to hold the sentence.

## Verification

- `npx vitest run tests/migration-122.test.ts tests/gnet-test-purge-script.test.ts` (the two files that name the script's functions or the new key): 221 passed; the script file alone 108.
- `bash -n` clean on macOS bash 3.2; the plan's grep check of Task 2 passes.
- `npx eslint --quiet tests/gnet-test-purge-script.test.ts`: clean. `npx tsc --noEmit`: 25 errors, the baseline.
- One-off pseudo-terminal run of `--delete` without the switch, fake curl first on PATH: exit 0, two calls, the key not echoed.

## Provisional owner choices

- **G-5:** delete mode only from a terminal; the key and the phrase cannot be piped in. To reverse: one check in the script.
- **New refusal line:** "Delete mode must be run from a terminal. Nothing was removed."
- **New listing line, several:** "Not listed: 3 test reservations of senders that are switched off. They cannot be removed. Switch the sender on to list them, or restore them to real in the admin."
- **New listing line, one:** "Not listed: 1 test reservation of a sender that is switched off. It cannot be removed. Switch the sender on to list it, or restore it to real in the admin."
- **New wording for 408 on the delete:** "The delete request ended with HTTP 408." followed by the existing "outcome is not known" sentence.

## Deviations from Plan

None in behaviour. One wording choice: the plan gave the plural sentence and asked that with a count of 1 it read "1 test reservation"; the rest of the singular sentence was made to agree with it.

As in the earlier plans of this run, the commits are on `docs/97-context`, the branch the shared brief pins, not on an `agent-*` branch.

## Issues Encountered

None.

## Open point for the owner page (plan 100-27)

The new line ends with "or restore them to real in the admin". The counter of migration 122 does not leave out reservations on evidence hold. If `gnettest` were ever switched off, its held reservations would be in this number, and the owner is told never to restore those (plan 100-31). The database has no guard against that restore. The owner page should say: for `gnettest`, switch the sender on again; do not restore. The sentence was built as the plan words it.

## Notes for later plans

- **100-27:** `--delete` must be run in the Terminal panel; a command that pipes the key or the phrase is refused. Listing still accepts a piped key. A tool that fakes a terminal (`expect`, `script`) can still feed the phrase: the rule stops a plain pipe, not deliberate automation.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Ready for plan 100-34.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The two changed files and this summary exist; commits 8ab502f1, 647cea9d, 9ccb2471, 31fe3171, a6beedbc and dbddd727 exist.
