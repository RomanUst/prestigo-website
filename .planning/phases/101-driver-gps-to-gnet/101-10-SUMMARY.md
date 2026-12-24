---
phase: 101-driver-gps-to-gnet
plan: 10
subsystem: infra
tags: [gnet, owner-script, security, driver-position, bash]

requires:
  - phase: 101-driver-gps-to-gnet (101-03)
    provides: "buildPositionWireBody, the wire shape the script's one position copies"
provides:
  - "scripts/gnet-position-check.sh: owner-run check with one sign-in, one fixed public position and a read-back"
  - "tests/gnet-position-check-script.test.ts: behaviour against a fake curl, static pins, repo guard on the two location calls"
affects: [101-11, 101-12, phase-102]

actuals:
  tokens: 9900
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 556b20bfbe74bb8c0e143e317626df46ed4ae611
plan_head_after: 7515742f11a31088f8a5e56b82c40ab7d5536cab

tech-stack:
  added: []
  patterns:
    - "Fake curl and fake sleep first on PATH, writing one shared sequence file, so order and waits are testable"
    - "The test's run helper asserts after EVERY run that no secret is in an argument, an environment or the output"

key-files:
  created:
    - scripts/gnet-position-check.sh
    - tests/gnet-position-check-script.test.ts
  modified: []

key-decisions:
  - "The check counts a login as good only with success true and a legacy token, the same test the server makes"
  - "The transaction id must start with a letter or digit, so --read-only can never be taken for an id"
  - "The read-back shows GNet's code only when it is words and its timestamp only when it has the form of a time"

patterns-established:
  - "Owner scripts blank the token and the login in any GNet text before printing it"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "One command signs in once, sends one fixed public position for a test reservation, reads it back and names every answer in a fixed verdict line"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position-check-script.test.ts (one full run; the login answers; the save answers; the read-back; --read-only; the typed confirmation)"
        status: pass
    human_judgment: false
  - id: D2
    description: "No credential, token, coordinate or chauffeur detail reaches an argument, an environment, a file or the output; two fixed hosts"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position-check-script.test.ts (secrets; no coordinate and nothing about a chauffeur; hostile answers; static pins)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The application never reads a position back from GNet; only lib/gnet-position.ts names the save call"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position-check-script.test.ts (who may name the location calls)"
        status: pass
    human_judgment: false
  - id: D4
    description: "GNet's real location service accepts our login's token and gives the position back"
    requirement: "STAT-08"
    verification: []
    human_judgment: true
    rationale: "The script was only run against a fake curl. Only the owner's one real run on a test reservation can show this."

duration: 8min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 10: Owner-run position check Summary

**`scripts/gnet-position-check.sh` lets the owner learn with one GNet sign-in and one harmless position whether the location service accepts our login, without any way to leak the credential or show a position.**

The script was only run against the fake curl. No request was sent to GNet. One extra offline call of the real `/usr/bin/curl` went to a closed local port (`127.0.0.1:9`) to check that it takes the flags and the config line (exit 7, connection refused).

## Usage

```
bash scripts/gnet-position-check.sh <transactionId> [--read-only]
```

It asks, in this order: the word `test` (not with `--read-only`), then `GNet username:` and `GNet password:` (both hidden). It needs `curl` and `node`.

**Greatest number of requests per run: five** (one login, one save, three reads). With `--read-only` four.

## Verdict lines (for the owner page, plan 101-12)

`<...>` is filled in at run time. Only the two success lines end with exit status 0.

| Line, exact wording | Exit |
|---------------------|------|
| `READBACK_OK GNet holds a position for this reservation and gave it back.` | 0 |
| followed, without `--read-only`, by `Both steps succeeded: GNet takes a position from this login. Position sharing may be switched on.` | 0 |
| `SAVE_OK GNet accepted the test position (HTTP 200, status OK).` (the read-back still follows) | by the read-back |
| `SAVE_REFUSED 400: GNet refused the position: <GNet's text>` | 1 |
| `SAVE_REFUSED 401: the location service does not accept this login's token: a question for GNet, not a fault of the phone. Keep position sharing switched off.` | 1 |
| `SAVE_REFUSED 403: this user may not report a position for this reservation. Ask GNet which user may. Keep position sharing switched off.` | 1 |
| `SAVE_REFUSED 404: GNet does not know this transaction id. Check the id of the test reservation.` | 1 |
| `SAVE_FAILED no answer from GNet's location service (network error or timeout). Keep position sharing switched off.` | 1 |
| `SAVE_FAILED HTTP 200 but GNet did not answer status OK: <GNet's text>` | 1 |
| `SAVE_FAILED HTTP <status>: <GNet's text>` | 1 |
| `READBACK_EMPTY no position in three reads. GNet keeps a position for about two minutes.` | 1 |
| `READBACK_REFUSED <401 or 403>: this login may not read the position back. Ask GNet before you switch position sharing on.` | 1 |
| `LOGIN_FAILED 429: GNet refuses more sign-ins for this user for now. Wait 15 minutes before the next run. No position was sent.` | 1 |
| `LOGIN_FAILED GNet asks for an e-mail code. Switch e-mail verification off for this user or give it the GATEWAY role. No position was sent.` | 1 |
| `LOGIN_FAILED <status>: GNet refused the sign-in. Check the username and the password. No position was sent.` | 1 |
| `LOGIN_FAILED no answer from GNet's login (network error or timeout). No position was sent.` | 1 |
| `LOGIN_FAILED GNet's login answer was not readable (HTTP <status>). No position was sent.` | 1 |
| `LOGIN_FAILED GNet's login answered HTTP <status> but did not report success. No position was sent.` | 1 |
| `LOGIN_FAILED GNet's login answer holds no legacy token. No position was sent.` | 1 |

Each read also prints `Read <1-3> of 3: HTTP <status>, code <code>, timestamp <time>, position present.` (or `no position.`); a code or time of an unexpected form shows as `not shown`.

Before any request (exit 1): the usage line `Usage: bash scripts/gnet-position-check.sh <transactionId> [--read-only]`; `Refusing: the transaction id must be 8 to 64 letters, digits and hyphens, starting with a letter or digit.`; `curl and node are required. Nothing was sent.`; `Nothing was sent: the word test was not typed.`; `Both the username and the password are required. Nothing was sent.`

## Performance

- **Duration:** about 8 min
- **Completed:** 2026-12-23
- **Tasks:** 3
- **Files:** 2 created

## Task Commits

1. **Task 1 (tracer): one full run** - `0c86a173` (test), `d41b463e` (security)
2. **Task 2: refusals, --read-only, every verdict** - `26a91942` (test), `7ba3320a` (security)
3. **Task 3: secrets, hostile answers, static pins** - `a5c2a21f` (test), `7515742f` (security)

Each test commit was run red first (7 of 7, 40 of 54, 7 of 92 failing). Tracer gate: the task 1 verify was run again after the commit and passed; no checkpoint.

## Verification

- `tests/gnet-position-check-script.test.ts`, `gnet-farmin-latency-script.test.ts`, `gnet-test-purge-script.test.ts`: 3 files, 208 tests passed; the two older files are unchanged.
- `bash -n` clean, script mode 100755, static verify of task 3 passed.
- `npx tsc --noEmit`: 25 errors, the baseline, none in the new test. ESLint clean on it.

## Decisions Made

See `key-decisions`. No file under app/, lib/ or components/ was touched.

## Deviations from Plan

**1. [Rule 2 - Missing critical] Four hardenings the plan did not name**
- **Found during:** Task 3
- **Issue:** `bash -x` would have traced the password; a variable of the same name exported by the caller would have carried the typed password into the environment of curl and node; a GNet refusal text could repeat the token; the `code` and `timestamp` fields of a read answer could carry a number that is a coordinate or a phone.
- **Fix:** `set +x +a` and `unset` of the secret-holding names at the top; the token, username and password are blanked as `[hidden]` in GNet's text; code and timestamp are shown only in their expected form. A legacy token with a space or a line end is refused, so it cannot add a line to the curl config.
- **Files modified:** scripts/gnet-position-check.sh, tests/gnet-position-check-script.test.ts
- **Commit:** `7515742f`

**2. [Rule 1 - Bug avoided] The id pattern is one step tighter than the plan's**
- `--read-only` alone is 11 letters and hyphens and would have passed "8 to 64 letters, digits and hyphens" as an id, so the first character must be a letter or digit (Task 2, `7ba3320a`).

**Total deviations:** 2. No change of scope.

## Issues Encountered

None.

## Provisional owner choices

- The script accepts its input from a pipe as well as from a terminal, because it only ever sends one harmless position.
- The typed word `test` before a position is sent. The question: `Transaction <id>: a test position is about to be sent to GNet. The reservation must be a TEST reservation. Type the word test to go on:`
- The transaction id pattern `^[A-Za-z0-9][A-Za-z0-9-]{7,63}$`. The Farm In accepts any id of 1 to 200 characters, so an id with another character or shorter than 8 would be refused by the script; widen the pattern if a real test reservation has one.
- No read-back after a failed save.
- A failed sign-in has its own verdict word, `LOGIN_FAILED`.
- `READBACK_EMPTY` also covers three reads that ended in another status or no answer; the `Read n of 3` lines show which.
- Each request is cut off after 20 seconds.
- The other sentences in the table above.

## Known Stubs

None.

## Threat Flags

None: the script's calls are those of the plan's threat model.

## Next Phase Readiness

- Plan 101-12 can copy the usage line and the table. The script exists only on branch `docs/97-context` until it is merged, so the owner page must name a checkout that has it.
- Still open until the owner's run: whether GNet accepts our token at all (D4).

## Self-Check: PASSED

- Files present: scripts/gnet-position-check.sh, tests/gnet-position-check-script.test.ts.
- Commits present: 0c86a173, d41b463e, 26a91942, 7ba3320a, a5c2a21f, 7515742f.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*
