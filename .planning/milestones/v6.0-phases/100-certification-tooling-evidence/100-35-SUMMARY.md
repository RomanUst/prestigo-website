---
phase: 100-certification-tooling-evidence
plan: 35
subsystem: security
tags: [gap-closure, gnet, exchange-log, redaction, security, tdd]

requires:
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-exchange-log.ts (100-06, 100-34): markers, key filter, path allow-list, row builders"
  - phase: 100-certification-tooling-evidence
    provides: "lib/gnet-client.ts onAttempt observer (100-14)"
provides:
  - "redactText: redaction of an answer or error text that no key filter can see into"
  - "An answer of GNet is parsed before it is cut; JSON held in a JSON text is unwrapped one level"
  - "Wider credential key names, a narrow Basic/Bearer value rule, short form of huge and tiny numbers"
  - "A too-large marker under a reserved key, one definition of an erased row"
affects: [100-36, 100-38, 100-27]

estimate:
  tokens: 85000
  tasks: 3
actuals:
  tokens: 10191
  tasks: 3
  commits: 6
commits: 6
plan_head_before: 05cedd61e91f925b16112741a6465bdeefca6a6a
plan_head_after: 949a7c4a5ab15591e97338ae4398bbaf31f8a05d

tech-stack:
  added: []
  patterns:
    - "Parse an outside answer before it is cut; what stays a text is redacted as text"
    - "A marker of ours sits under a reserved key prefix that the filter renames on every incoming body"

key-files:
  created: []
  modified:
    - lib/gnet-exchange-log.ts
    - lib/gnet-client.ts
    - tests/gnet-exchange-log.test.ts
    - tests/gnet-client.test.ts
    - tests/gnet-exchange-writer.test.ts
    - tests/admin-gnet-exchange-log.test.ts

key-decisions:
  - "The observed answer of GNet is cut only at the 64000 body cap of the log; the token of the push is removed in any letter case, from the log copy and from the error detail"
  - "A Basic or Bearer credential is one only with at least 12 characters of the token alphabet; only that part is replaced (provisional, owner review)"
  - "The text redaction knows the same common names as the key filter (cookie, session, signature, jwt, private, access and webhook key), more than the plan listed"
  - "The too-large marker is stored as {\"$prestigo_too_large\": true, bytes}; an incoming key that starts with $prestigo is stored as [unknown key]"
  - "An erased row is one whose request, answer and message are all NULL"

patterns-established:
  - "A test that needs the stored marker imports TOO_LARGE_MARKER_KEY, never types it"

requirements-completed: [CERT-02]

coverage:
  - id: D1
    description: "A long, double-encoded, cut or HTML answer of GNet is stored without the credentials the filter knows"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-log.test.ts#buildOutboundRow: a long, wrapped or non-JSON answer keeps no credential"
        status: pass
      - kind: unit
        ref: "tests/gnet-client.test.ts#pushGnetStatus: onAttempt, one report per HTTP attempt"
        status: pass
    human_judgment: false
  - id: D2
    description: "The error detail that reaches last_push_error and the alert e-mail carries no known credential and not the token"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-client.test.ts#the error detail of a rejected push carries no credential value"
        status: pass
    human_judgment: false
  - id: D3
    description: "Common credential key names are redacted, ordinary words stay, huge numbers keep a short form"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-log.test.ts#redactCredentials: keys that name a credential"
        status: pass
    human_judgment: false
  - id: D4
    description: "Too large and erased are shown only when that is what happened; the inbound row cleans its own text"
    requirement: CERT-02
    verification:
      - kind: unit
        ref: "tests/gnet-exchange-log.test.ts#a body of an outside party cannot imitate the too-large marker"
        status: pass
      - kind: unit
        ref: "tests/admin-gnet-exchange-log.test.ts#says too_large with the byte count for the truncation marker"
        status: pass
    human_judgment: false
  - id: D5
    description: "The owner accepts that a text redaction is a pattern, with the limits listed below"
    requirement: CERT-02
    verification: []
    human_judgment: true
    rationale: "No body carries a credential today and no real error page of GNet was available; only the owner can accept the remaining forms"

duration: 9min
completed: 2026-12-22
status: complete
---

# Phase 100 Plan 35: An answer of GNet is filtered in every form Summary

**An answer of GNet is now parsed before it is cut, unwrapped once and redacted as text when it stays a text; the key filter knows the common credential names, spares "Basic sedan", keeps huge numbers short, and the "too large" marker cannot be imitated.**

## Performance

- **Duration:** about 9 min
- **Started:** 2026-12-22T19:25:17Z
- **Completed:** 2026-12-22T19:34:00Z
- **Tasks:** 3
- **Files modified:** 6

## Accomplishments

- SWR-03: the client hands the observer up to 64000 characters (was 4000), so a long JSON answer is still JSON for the key filter. Error pages and cut answers go through `redactText`.
- SIN-13 (second point): the error detail goes through `redactText` before the cut at 300 characters.
- SIN-01, SIN-02, SIN-04: wider key names, a value rule that needs a credential shape, short text form for numbers jsonb would write digit by digit.
- SIN-06/UIN-06, SIN-07, SIN-13 (third point): reserved marker key, one definition of erased, `buildInboundRow` cleans its own message and transaction id.
- Delivery is unchanged: the body sent, the retry on 401 and the thrown errors are the same; only the error message text is cleaned.

## Credential lists, as written

- **Words** (whole key or one word of it): `auth`, `key`, `login`, `pass`, `pw`, `pwd`, `uid`, `username`. A key that ends in `pw` or `pwd` counts too (GNETPW). Words are split at separators, at lower-to-upper and between an acronym and the next word.
- **Parts** (anywhere in the normalised key): `accesskey`, `apikey`, `authorization`, `bearer`, `cookie`, `credential`, `gnetuid`, `jwt`, `passphrase`, `passwd`, `password`, `privatekey`, `secret`, `session`, `signature`, `token`.
- **Names in a text** (`name: value` or `name=value`): `authorization`, `token`, `password`, `passwd`, `passphrase`, `secret` (also `secret_key`), `api key`, `access key`, `private key`, `webhook key`, `signature`, `cookie`, `session` (also `session id`), `jwt`, `pwd`, `pw`.
- **Value rule** (one pattern for stored values and for `redactText`): `\b((?:basic|bearer)\s+)[A-Za-z0-9._~+/=-]{12,}`.

## Exports of lib/gnet-exchange-log.ts (for 100-36)

- **Added:** `redactText(text: string): string`, `RESERVED_KEY_PREFIX` (`$prestigo`), `TOO_LARGE_MARKER_KEY` (`$prestigo_too_large`).
- **Changed type:** `TruncatedBody` is `{ $prestigo_too_large: true; bytes: number }` (was `{ truncated: true; bytes }`). The log is empty on production, so no data migrates.
- **Same signature, changed result:**
  - `redactCredentials`: replaces only the credential inside a value (was the whole value), turns numbers of 1e21 or more and below 1e-6 into text, renames a `$prestigo...` key to `[unknown key]`, redacts more keys.
  - `capBody`, `bodyView`: the new marker form.
  - `isErasedExchange`: an empty message is no longer erased.
  - `buildInboundRow`: cleans message and transaction id.
  - `buildOutboundRow`: an answer is unwrapped one level; a text answer is redacted.
- `lib/gnet-client.ts`: no export changed. It now imports `EXCHANGE_BODY_MAX_BYTES`, `REDACTED_MARKER` and `redactText` from the pure module.
- For the own-secret check of 100-36: values can now be partly redacted strings, so compare by "contains", not by equality.

## Task Commits

1. **Task 1 (tracer): long, wrapped or text answers** - `821f9869` (test), `556c0024` (security)
2. **Task 2: key names, value rule, numbers** - `81724490` (test), `a5a4bd80` (security)
3. **Task 3: marker, erased, own cleaning** - `7bb640ea` (test), `949a7c4a` (security)

Tracer gate: the Task 1 verify was run again after its commit (583 of 583) before Task 2.

## Tests and checks

- All 23 test files that mention the module, its writer, its reader or the client: 1599 passed.
- `npx tsc --noEmit`: 25 errors, the baseline; none added.
- `npx eslint --quiet` on the two source files: clean.
- **No live call to GNet and no database were used.**

Expectations that changed on purpose: `Bearer abc.def.ghi` and `bearer abc` are kept now (under 12 characters); a Basic value loses only the credential; the client cut moved from 4000 to 64000; an empty message is not erased; the old marker form is shown as json.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] The text redaction knows more names than the plan listed**
- **Found during:** Task 2
- **Issue:** the key filter would know cookie, session, signature, jwt and the key names, while an error page echoing the same values as text would keep them.
- **Fix:** the same names were added to the text pattern, with cases.
- **Files modified:** lib/gnet-exchange-log.ts, tests/gnet-exchange-log.test.ts
- **Committed in:** `a5a4bd80`

**2. [Rule 2 - Missing critical] The token is also removed from the error detail**
- **Found during:** Task 1
- **Issue:** an answer that repeats the token without a `name:` before it would reach `last_push_error` and the alert e-mail.
- **Fix:** `errorDetail` removes the token of the call, in any letter case, before `redactText`.
- **Files modified:** lib/gnet-client.ts, tests/gnet-client.test.ts
- **Committed in:** `556c0024`

**Total deviations:** 2 auto-fixed (missing safeguards). No file outside the plan's list.

## TDD Gate Compliance

Each task has a `test(100-35)` commit with failing cases (31, 51 and 15 failures) before its `security(100-35)` commit.

## Provisional owner choices

1. The 12-character shape for a Basic or Bearer credential.
2. The wider list of names in a text (deviation 1).
3. Wider key names also redact harmless keys that hold them, for example `loginCount` or `sessionTime`.

No new sentence is shown on screen in this plan.

## Declared limits

A text redaction is a pattern: a credential in a form it does not know stays.

- A string **inside a parsed JSON answer** (for example `{"debug":"password=x"}`, or a field that holds JSON as text) gets the key filter and the Basic/Bearer rule only, not the name-and-value pattern. Only an answer that is a text as a whole goes through `redactText`. The token of the push is removed everywhere.
- Not caught in a text: XML elements (`<Password>x</Password>`), HTML table cells, `&quot;` quotes, a value without `:` or `=`, and the names `username`, `login` or a bare `key` (also `?key=` in an address).
- An unquoted value ends at the first space, comma, semicolon or `&`; what follows stays. An object written after a credential name in a cut text keeps its inner values unless their names are known.
- A Basic or Bearer credential under 12 characters stays; a word of 12 letters or more after "Basic" (for example "Basic transportation") is redacted.
- An answer above 64000 characters is cut there and stored as the too-large marker; its `bytes` is the size of the cut copy, not of GNet's answer. If redaction shortens the cut copy below the cap, the cut text is stored.
- A token shorter than 8 characters or of letters only is not treated as a secret.

## Issues Encountered

None.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 100-36 edits the same module next: see the export list above. It handles the values of our own secrets in the writer and `safeExchangeId` in the Farm In route.
- 100-38: `components/admin/gnet/GnetExchangeList.tsx` was not changed here.

---
*Phase: 100-certification-tooling-evidence*
*Completed: 2026-12-22*

## Self-Check: PASSED

The six changed files, this summary and the six task commits exist.
