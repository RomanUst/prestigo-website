---
phase: 99-partner-updates-cancellations
plan: 02
subsystem: api
tags: [gnet, typescript, pure-module, tdd, security]

requires:
  - phase: 99-01
    provides: "answer shapes of gnet_apply_cancel and the columns of gnet_partner_events (migration 116 file)"
  - phase: 96-reservation-content-passengers-addresses-stops-notes
    provides: "noteCaption and DISPLAY_NOTE_SCOPES of lib/reservation-display.ts"
provides:
  - "lib/gnet-partner-change.ts: refusal sentences, strict parsers of the two RPC answers"
  - "Changed-field vocabulary, 14-field driver allowlist, office and driver labels"
  - "Office summary of gnet_partner_events, six markers, reference-figure formatter"
affects: [99-04, 99-05, 99-06, 99-07, 99-08, 99-09, 99-10]

actuals:
  tokens: 11750
  tasks: 3
  commits: 6
plan_head_before: f44162bf57f25dabf7863520812e5849c418dff9
plan_head_after: b5691d4522bd43ede6dbf0cc059d5b22d68ccfe2

tech-stack:
  added: []
  patterns:
    - "RPC answers are parsed strictly: any unknown or partial shape is null, which the route turns into 503"
    - "Lookups keyed by a data-supplied field name use own properties only"

key-files:
  created:
    - lib/gnet-partner-change.ts
    - tests/gnet-partner-change.test.ts
  modified: []

key-decisions:
  - "A null pickup_date or pickup_time in an RPC answer is part of the contract and reads as empty text; a missing key or a non-string is still rejected"
  - "Every boolean and nullable key of the two answers must be present; nothing defaults"
  - "officeFieldLabel returns any malformed note slot (note:, note:trip:2, note:stop:x) as is"

patterns-established:
  - "One pure module names reasons, fields, labels and markers for route, notices, chips, history and driver sheet"

requirements-completed: []  # CHG-01 and CHG-02 are shared with later Phase 99 plans and stay open.

coverage:
  - id: D1
    description: "Refusal sentences and strict parsers of the cancel and update answers; anything else is null"
    requirement: "CHG-02"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-change.test.ts#parseCancelAnswer (gnet_apply_cancel)"
        status: pass
      - kind: unit
        ref: "tests/gnet-partner-change.test.ts#parseUpdateAnswer (gnet_apply_update v2)"
        status: pass
    human_judgment: false
  - id: D2
    description: "19 snapshot fields, 14 driver-visible ones, and fixed office and driver labels"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-change.test.ts#changed-field vocabulary (CHG-01)"
        status: pass
      - kind: unit
        ref: "tests/gnet-partner-change.test.ts#driverFieldLabels (D-12, D-13)"
        status: pass
      - kind: unit
        ref: "tests/gnet-partner-change.test.ts#officeFieldLabel (D-15)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Office summary, six markers in a fixed order and the reference-figure formatter"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-change.test.ts#summarizePartnerChanges (D-05, D-07, D-13, D-16, D-17, D-18)"
        status: pass
      - kind: unit
        ref: "tests/gnet-partner-change.test.ts#partnerChangeMarkers"
        status: pass
    human_judgment: false

duration: 4min
completed: 2026-12-21
status: complete
---

# Phase 99 Plan 02: Partner change vocabulary Summary

**One pure module, `lib/gnet-partner-change.ts`, now holds the partner refusal sentences, strict parsers for the two RPC answers, the changed-field list with the 14-field driver allowlist, and the office summary and markers. Nothing imports it yet.**

## Performance

- **Duration:** about 4 min
- **Started:** 2026-12-21T22:21:28Z
- **Completed:** 2026-12-21T22:25:26Z
- **Tasks:** 3 of 3
- **Files created:** 2

## Accomplishments

- `parseCancelAnswer` and `parseUpdateAnswer` accept only the shapes of migrations 116 and 117. The old `{status:'updated', booking_reference}` answer of the current function parses to null.
- `DRIVER_VISIBLE_CHANGE_FIELDS` and `driverFieldLabels` decide what the driver can be told: labels only, never values.
- `summarizePartnerChanges` and `partnerChangeMarkers` give the list, board and booking view the same six marks from the same event rows.

## Task Commits

1. **Task 1 (tracer): reasons and answer parsers** - `80918c2a` (test), `b01a0f52` (security)
2. **Task 2: field vocabulary, driver allowlist, labels** - `8919d537` (test), `e358e391` (security)
3. **Task 3: office summary, markers, formatter** - `68e26e96` (test), `b5691d45` (security)

## Verification

| Check | Result |
|---|---|
| `npx vitest run tests/gnet-partner-change.test.ts` | 141/141 pass |
| RED runs (`check tdd-red-evidence`, one per task) | RED_EVIDENCE_OK |
| `npx tsc --noEmit` | 25 errors, the baseline; none in the new files |
| `npx eslint --quiet` on both files | clean |
| Server imports in the module (`supabase`, `email`, `next/server`) | 0 |
| `€` literals in the module | 0 |
| Full test suite | not run (the orchestrator runs it between waves) |

Tracer gate: the Task 1 verify was re-run after its commit (67/67) before Task 2 started.

The `verify` steps for types, lint, tests and invariants were applied to the two files. The i18n and browser steps do not apply: no message keys and no UI.

For each RED run the module held an uncommitted stub with the new names, so the tests failed on assertions and not on a missing import.

## Decisions Made

See `key-decisions` in the frontmatter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical check] A null pickup in an RPC answer must not mean an endless 503**
- **Found during:** Task 1
- **Issue:** Migration 116 judges a missing pickup date or time as `too_close` and puts the value in its refused and cancelled answers. A parser that required two strings would reject that answer, and GNet would retry for ever. Whether the live columns allow NULL was not checked.
- **Fix:** `pickup_date` and `pickup_time` accept text or null (null reads as `''`), in the cancel answers and in the update release.
- **Files modified:** lib/gnet-partner-change.ts, tests/gnet-partner-change.test.ts
- **Committed in:** `80918c2a`, `b01a0f52`

---

**Total deviations:** 1 auto-fixed (Rule 2)
**Impact on plan:** Keeps the planned fail-closed rule without a dead end. No scope change.

Smaller additions: `formatReferenceAmount` also sets `minimumFractionDigits: 0` (same output; some older engines throw when only the maximum is below the currency default), and `PartnerEventAssignment` is exported for the embedded assignment row.

## Issues Encountered

- `officeFieldLabel('note:other')` reads "Other note (no context)", because the plan calls `noteCaption` with a null context and the field name carries none. Plan 99-07 will show this in the change history; shortening it to "Other note" is a one-line change if wanted.
- The executor's generic worktree rule allows commits only on `agent-*` branches. The commits are on `docs/97-context`, as the orchestrator pinned, like plan 99-01.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- 99-04 can import `CHANGE_FIELDS` and `DRIVER_VISIBLE_CHANGE_FIELDS` for the parity test of migration 117.
- Migration 117 must send every key of the version 2 answer, including `assignment`, `release`, `price_job` and the three booleans, with `null` or `false` where empty. An omitted key parses to null and the route answers 503.
- The update parser is checked against the shape written in plans 99-02 and 99-04; no SQL builds it yet.

## Self-Check: PASSED

- FOUND: lib/gnet-partner-change.ts, tests/gnet-partner-change.test.ts, 99-02-SUMMARY.md
- FOUND commits: 80918c2a, b01a0f52, 8919d537, e358e391, 68e26e96, b5691d45
