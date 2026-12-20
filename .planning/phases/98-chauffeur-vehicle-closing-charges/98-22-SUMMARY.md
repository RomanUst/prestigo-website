---
phase: 98-chauffeur-vehicle-closing-charges
plan: 22
subsystem: api
tags: [gap-closure, gnet, close, charge-lines, admin-ui, IN-04]
status: complete

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: plan 98-04 lib/gnet-close-lines.ts, plan 98-08 gnet-close-correct route, plan 98-12 GnetCloseTripDialog (no-rate rule)
provides:
  - versionBeingCorrected and correctionDropsWaiting (pure, client-safe) in lib/gnet-close-lines.ts
  - POST gnet-close-correct answers 422 waiting_rate_missing before gnet_close_correct when the rate is unset and the version being corrected has a charged waiting line
  - Correct close dialog blocking line (gnet-close-correction-rate-blocked) and disabled Send in that case
affects: [98-verification]

requirements-completed: []
actuals:
  tokens: 9000
  tasks: 2
  commits: 2
plan_head_before: c451f07fe1465e851cf2ee8c9645e1fc1c1b31a6
plan_head_after: 521a6ae84daa927665986d23d75fbc8ac942d934

key-files:
  created: []
  modified:
    - lib/gnet-close-lines.ts
    - app/api/admin/bookings/[id]/gnet-close-correct/route.ts
    - components/admin/gnet/GnetCloseTripDialog.tsx
    - tests/gnet-close-lines.test.ts
    - tests/admin-gnet-close-correct.test.ts
    - tests/gnet-push-dialogs.test.tsx

key-decisions:
  - "IN-04 is closed by refusal, not by re-sending the lines at the old snapshot rate: D-17 and D-25 tie every waiting line to the current admin rate of the booked class. The office sets the rate and corrects again inside the 30-day window."
  - "The version being corrected is the one in force, else the newest stored (the same rule the dialog already used for its start values); one shared helper now serves the dialog start values, the dialog block and the route."
  - "No SQL change: gnet_close_correct (migration 114) is untouched; the refusal sits before the RPC, so no version, ledger row or audit row is written."

duration: 10min
completed: 2026-12-20
---

# Phase 98 Plan 22: Corrected CLOSE refused when it would drop charged waiting lines Summary

A corrected CLOSE with the waiting rate unset is refused (server 422 `waiting_rate_missing`, dialog blocking line) when the version being corrected carries a charged waiting line, so the lines can no longer vanish at GNet without the office knowing (review IN-04).

## Tasks

| Task | Name | Commit |
| ---- | ---- | ------ |
| 1 (tracer) | The correction route refuses a rate-less correction that would drop charged waiting lines | c19d9366 |
| 2 | Correct close shows why it cannot send and keeps Send disabled | 521a6ae8 |

## What changed

- `lib/gnet-close-lines.ts`: `versionBeingCorrected(versions, inForceVersion)` (in force, else newest stored, else null) and `correctionDropsWaiting(rateEur, version)` (true only for rate null and a line with `chargedMinutes > 0`). Structural parameter types; no import from `lib/gnet-close-data.ts`, so the module stays client-safe.
- `gnet-close-correct/route.ts`: after the not_closed / window_over checks and before `closeLinesFromBody`, answers 422 `{ error: 'waiting_rate_missing' }` when the helper trips. First-close route not touched.
- `GnetCloseTripDialog.tsx`: in mode `correct`, a role="alert" line `This correction would remove the waiting lines of version N. Set the waiting rate for {class} in Pricing first.` (testid `gnet-close-correction-rate-blocked`) under the existing rate-missing line; `canSend` and `confirm()` both exclude it. `startValues` now uses `versionBeingCorrected`. Errors use the existing `errorStyle`; no new colours, no new message keys, no euro literal.

## Unchanged behaviour (covered by tests)

- Correction with no charged line and no rate: still sends the base fare only (98-12), 200.
- First close with no rate: still sends the base fare only.
- Correction with a rate set: lines rebuilt from the current rate of the booked class (D-17, D-19, D-25).

## Verification

- `npx vitest run tests/gnet-close-lines.test.ts tests/admin-gnet-close-correct.test.ts tests/admin-gnet-close.test.ts`: 3 files, 98 tests passed.
- `npx vitest run tests/gnet-push-dialogs.test.tsx tests/admin-no-hardcoded-colors.test.ts`: 2 files, 61 tests passed.
- Wider check of every test that references the touched modules: `npx vitest run tests/gnet-close-lines.test.ts tests/admin-gnet-close-correct.test.ts tests/admin-gnet-close.test.ts tests/gnet-push-dialogs.test.tsx tests/admin-no-hardcoded-colors.test.ts tests/gnet-push-status-block.test.tsx tests/gnet-push-engine.test.ts`: 7 files, 300 tests passed.
- `npx eslint --quiet` on the three source files and `tests/gnet-push-dialogs.test.tsx`: no output.
- `npx tsc --noEmit 2>&1 | grep -cE "^(app|lib|components)/"`: 0.
- Acceptance greps: `correctionDropsWaiting` / `versionBeingCorrected` exports 1 each; route references it; no `gnet-close-data` import line in `lib/gnet-close-lines.ts`; `gnet-close-correction-rate-blocked` appears once in the dialog; no euro literal added.

## Deviations from Plan

- One test of my own was wrong on the first run (the "version in force, not an older one" case used an in-force number that pointed at the charged version); fixed in the test, not the code, before the commit. No production-code deviation.
- No test outside the plan list needed a fixture change.

## Deferred / not in this plan

IN-01, IN-02, IN-03, IN-05 (needs migration 116), the human and deploy-day checks of 98-VERIFICATION.md, robot checks FI-13..FI-16, and GNet's answer on the waiting fee code stay open for the verifier. No Known Stubs. No new trust boundary beyond the plan's threat model (T-98-55 and T-98-56 mitigated).

## Self-Check: PASSED

Files and commits c19d9366, 521a6ae8 exist; the SUMMARY `commits: 2` is measured with `git rev-list --count` from the ledger base.
