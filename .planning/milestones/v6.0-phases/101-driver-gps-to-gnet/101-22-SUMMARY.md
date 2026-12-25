---
phase: 101-driver-gps-to-gnet
plan: 22
subsystem: infra
tags: [gnet, owner-script, security, driver-position, bash, gap-closure]

requires:
  - phase: 101-driver-gps-to-gnet (101-10)
    provides: "scripts/gnet-position-check.sh and its fake-curl tests"
  - phase: 101-driver-gps-to-gnet (101-13, 101-16)
    provides: "the server's rules in lib/gnet-position.ts: saysOk and withoutToken"
provides:
  - "The owner's check counts a save as delivered by the server's rule (status OK in any letter case)"
  - "The check blanks token, username and password in GNet's text in any letter case, also in their JSON form"
  - "A header that says what the script repeats and where the transaction id goes"
affects: [101-23, 101-12, phase-102]

actuals:
  tokens: 3200
  tasks: 2
  commits: 4
commits: 4
plan_head_before: d298d0c6fa0c0e1d2233b33ca53251951ba9a486
plan_head_after: b42fd32fce8be44b69a2fc28db59366595c18abf

tech-stack:
  added: []
  patterns:
    - "Secrets are blanked by one combined, escaped, case-blind pattern, the longest first"

key-files:
  created: []
  modified:
    - scripts/gnet-position-check.sh
    - tests/gnet-position-check-script.test.ts

key-decisions:
  - "The check counts status OK in any letter case as accepted, like the site (provisional)"
  - "With --read-only no typed word is asked for; the transaction id goes to GNet in the address of the read request (provisional)"
  - "Secrets are blanked longest first in one pass, so a username inside a password cannot leave the rest of the password on screen"

requirements-completed: [STAT-08]

coverage:
  - id: D1
    description: "A 200 answer whose status is OK in any letter case is SAVE_OK; anything the server would not count as delivered is SAVE_FAILED"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position-check-script.test.ts (counts status %s as accepted, like the server; the save answers)"
        status: pass
    human_judgment: false
  - id: D2
    description: "A refusal text that repeats the token, username or password in another letter case is printed with [hidden]"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position-check-script.test.ts (secrets)"
        status: pass
    human_judgment: false
  - id: D3
    description: "An argument that is no id is never repeated; an id that passes is shown once and is in the read-back address only; the header says so"
    requirement: "STAT-08"
    verification:
      - kind: unit
        ref: "tests/gnet-position-check-script.test.ts (what becomes of the arguments)"
        status: pass
    human_judgment: false

duration: 6min
completed: 2026-12-23
status: complete
---

# Phase 101 Plan 22: The owner's check judges GNet like the server Summary

**`scripts/gnet-position-check.sh` now calls a save delivered exactly when the server would, blanks the token and login in any letter case, and its header says where the transaction id goes (review findings S-IN-05, S-IN-06).**

The script was run against the fake curl only. No request was sent to GNet and no real credential was typed.

## The two rules as they are now

1. **Delivered:** HTTP 200 and a body that is a JSON object (not an array, not null) whose `status` is a text equal to OK after upper-casing. This is `saysOk` of `lib/gnet-position.ts`.
2. **Blanked:** every non-empty one of token, username and password, in any letter case, its characters taken literally, as typed and as JSON writes it, the longest first. Each match prints as `[hidden]`. Unlike the server there is no exception for short or letters-only tokens.

## Output lines of the script

**No output line changed.** The usage line, every question and every verdict line are unchanged word for word, as are the exit codes, the requests and the hosts, so the owner page needs no new wording for them. What differs is only what fills them:

- `status` written `Ok`, `ok` or `oK` now prints `SAVE_OK GNet accepted the test position (HTTP 200, status OK).` (before: `SAVE_FAILED HTTP 200 but GNet did not answer status OK: <GNet's text>`).
- `<GNet's text>` shows `[hidden]` in more cases.

## Header of the script (comments)

The two sentences added, word for word:

> The transaction id is part of the address of the read-back request, in both modes, because GNet's read call takes it in its path and nowhere else. It is GNet's own id of a reservation and not a secret, but whatever is passed as the first argument and passes the id pattern goes to GNet in that address after the sign-in: pass nothing but the transaction id as the first argument.

> An argument that does not look like a transaction id is never repeated; an id that passes is shown once, in the question before a save.

The comment above the argument checks no longer says "An argument is never repeated"; it now says: "An argument that does not look like a transaction id is never repeated: it could be a password pasted in the wrong place. An id that passes the pattern below is shown once, in the question before a save."

## Performance

- **Duration:** about 6 min
- **Started:** 2026-12-23T02:10:27Z
- **Completed:** 2026-12-23T02:16Z
- **Tasks:** 2
- **Files modified:** 2

## Task Commits

1. **Task 1 (tracer): judge the save and blank the secrets like the server** - `c47aad64` (test), `1b2bf3cc` (security)
2. **Task 2: arguments and the header** - `c95dc6e3` (test), `b42fd32f` (security, comments only)

Red runs: Task 1, 9 of 108 failing. Task 2, 4 of 132 failing, all static checks of the header. The cases about refused arguments, the id in the address and the id shown once were **green from the start**: they pin what the script already did. Tracer gate: the task 1 verify was run again after the commit and passed; no checkpoint.

## Verification

- `tests/gnet-position-check-script.test.ts` and `tests/gnet-position.test.ts`: 2 files, 387 tests passed. `grep -rl "gnet-position-check" tests/` lists only the first.
- `bash -n` clean, script still executable, both static checks of the plan passed.
- No commit of this plan touches `app/`, `lib/` or `components/`.
- `npx tsc --noEmit`: 25 errors, the baseline, none in this test. ESLint clean on it.

## Tests changed deliberately

No existing test was edited or removed; all pass as before. Cases were only added (five rows in the table "the save answers", the rest new).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Longest secret first, in one pass**
- **Found during:** Task 1
- **Issue:** blanking username before password without regard to letter case would, for a username that stands inside the password, blank that part first and print the rest of the password.
- **Fix:** one combined pattern of all secrets, sorted by length, instead of one replacement per secret.
- **Files modified:** scripts/gnet-position-check.sh, tests/gnet-position-check-script.test.ts
- **Commit:** `1b2bf3cc`

**2. [Rule 2 - Missing critical] The JSON form of a secret is blanked too**
- **Found during:** Task 1
- **Issue:** an answer without an `error` text is printed as raw JSON, where a quote or a backslash of a password is written `\"` or `\\`, so the typed form did not match and the password was printed.
- **Fix:** each secret is also matched as `JSON.stringify` writes it.
- **Files modified:** scripts/gnet-position-check.sh, tests/gnet-position-check-script.test.ts
- **Commit:** `1b2bf3cc`

**Total deviations:** 2. No change of scope.

## Limits

A raw answer that writes a secret with another JSON escape (for example `\/` for a slash, or `\u0022` for a quote) is not matched. The server's token rule has the same limit.

## Issues Encountered

None.

## Provisional owner choices

- The script counts status OK in any letter case as accepted, like the site.
- With `--read-only` no typed word is asked for, and the transaction id goes to GNet in the address of the read request: pass nothing but the id as the first argument.

## For plan 101-23

In owner words, for the owner page:

- The check now agrees with the site: if GNet answers "OK", "Ok" or "ok", both count the position as accepted.
- `--read-only` asks for no word "test". The id you type after the script name is sent to GNet as part of the web address, so type only the transaction id there, never a password.

## Known Stubs

None.

## Next Phase Readiness

- Plan 101-23 (owner page and roadmap corrections) can follow. The usage line and verdict table of 101-10-SUMMARY.md stay valid.
- Still open until the owner's one real run: whether GNet's location service accepts our token at all.

---
*Phase: 101-driver-gps-to-gnet*
*Completed: 2026-12-23*

## Self-Check: PASSED

- Files present: scripts/gnet-position-check.sh, tests/gnet-position-check-script.test.ts.
- Commits present: c47aad64, 1b2bf3cc, c95dc6e3, b42fd32f.
