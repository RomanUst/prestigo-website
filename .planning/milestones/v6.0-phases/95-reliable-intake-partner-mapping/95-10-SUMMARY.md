---
phase: 95-reliable-intake-partner-mapping
plan: 10
subsystem: admin-ui
tags: [gnet, admin-ui, vehicle-mapping, react, security]
requires:
  - phase: 95-reliable-intake-partner-mapping
    provides: "plan 95-04 admin API (GET/POST /api/admin/gnet/vehicle-types, PATCH/DELETE /{TYPE}) and lib/gnet-admin-schemas.ts"
  - phase: 95-reliable-intake-partner-mapping
    provides: "plan 95-09 GNet admin shell and GnetTabs (the Vehicle types tab link)"
provides:
  - "Vehicle types tab at /admin/gnet/vehicle-types: sorted mapping table with Exact / Substitution chips and every loading, empty and error state of the UI-SPEC"
  - "Add and edit a mapping from the admin without a deploy (GNet type upper-cased while typing, read-only on edit, Match defaulting to Substitution)"
  - "Remove a mapping through a consequence-stating confirmation Modal with a pending lock"
affects: [95-12]
tech-stack:
  added: []
  patterns:
    - "Rows are inserted, replaced or removed locally after a mutation, no refetch (same as the Partners tab)"
    - "Destructive dialog mounted with key={target} so each opening starts without stale pending state or error; Esc, scrim and the X all route through one guarded onClose"
key-files:
  created:
    - app/(internal)/admin/(dashboard)/gnet/vehicle-types/page.tsx
    - components/admin/gnet/GnetVehicleTypesPanel.tsx
    - components/admin/gnet/GnetVehicleTypeForm.tsx
    - components/admin/gnet/GnetRemoveMappingDialog.tsx
    - tests/admin-gnet-vehicle-types-page.test.tsx
  modified: []
key-decisions:
  - "A DELETE that answers 404 is treated as removed: the mapping is already gone, which is the state the operator asked for, so the row leaves instead of an error that could never clear"
  - "The GNet type is trimmed before it is checked against GNET_TYPE_RE, so a stray space does not turn a valid type invalid"
  - "validateVehicleTypeFields is exported from the form so the validation rules can be unit-tested without typing"
requirements-completed: []
status: complete
commits: 7
plan_head_before: d1ddf5e01eae5f97525b507d90d33af4f9ed741e
plan_head_after: 51ade8afccd33a999b8bbfb66d553916562db7e1
actuals:
  tokens: 14300
  tasks: 3
  commits: 7
duration: 12 min
completed: 2026-12-14
coverage:
  - id: D1
    description: "Vehicle types tab lists every mapping alphabetically with monospace GNet type, class labels from VEHICLE_CLASS_LABELS, Exact / Substitution chips and a muted dash for an empty note; the 12 migration seed rows render with SEDAN, SEDAN_LUX and VAN_MINI_LUXURY exact"
    requirement: MAP-01
    verification:
      - kind: unit
        ref: "tests/admin-gnet-vehicle-types-page.test.tsx#GnetVehicleTypesPanel list (Task 1)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Loading row, empty state and failed-load alert with Refresh vehicle types"
    requirement: MAP-01
    verification:
      - kind: unit
        ref: "tests/admin-gnet-vehicle-types-page.test.tsx#GnetVehicleTypesPanel list (Task 1)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Add and edit a mapping: upper-casing, validation copy after submit, POST/PATCH bodies (no gnet_type on PATCH), Saving... with double-submit guard, 409 and save-error copy with input intact"
    requirement: MAP-01
    verification:
      - kind: unit
        ref: "tests/admin-gnet-vehicle-types-page.test.tsx#GnetVehicleTypeForm add (Task 2); #GnetVehicleTypeForm edit (Task 2)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Remove confirmation: consequence text, default focus on Keep mapping, pending lock (Esc, scrim, buttons, second click), failure keeps dialog and row, success removes the row without refetch and focuses Add mapping"
    requirement: MAP-01
    verification:
      - kind: unit
        ref: "tests/admin-gnet-vehicle-types-page.test.tsx#GnetRemoveMappingDialog (Task 3)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Look and feel of the tab in a browser (spacing, chip colours, modal layout in both themes)"
    requirement: MAP-01
    verification:
      - kind: manual_procedural
        ref: "open /admin/gnet/vehicle-types in light and dark admin theme; add, edit, remove one mapping"
        status: unknown
    human_judgment: true
---

# Phase 95 Plan 10: Vehicle types admin tab Summary

The GNet "Vehicle types" tab: the GNet type to dispatched class mapping is now an editable table in the admin (add, edit, remove), so the mapping no longer needs a deploy and removing a type makes the webhook refuse it.

## Accomplishments

- **List (tracer, Task 1):** the page and `GnetVehicleTypesPanel` fetch `/api/admin/gnet/vehicle-types`, sort by GNet type, and show GNet type (monospace, strong weight), Dispatched class (`VEHICLE_CLASS_LABELS`), Match chip (neutral `Exact`, amber `Substitution`), Note (muted `-` when empty) and Actions. Same toolbar, bordered scrolling wrapper and 48px rows as the Partners tab. Loading, empty and failed-load (with `Refresh vehicle types`) states match the UI-SPEC copy.
- **Add / edit (Task 2):** `GnetVehicleTypeForm` in a `Modal`. The type is upper-cased as typed, `maxLength` 50, `autoCapitalize="characters"`, read-only on edit; the class is a native select with a disabled `Choose a class` placeholder; Match is a fieldset of two radios defaulting to `Substitution`; Note `maxLength` 200. Validation copy shows only after a submit attempt. POST sends `{ gnet_type, vehicle_class, is_exact, note }`, PATCH goes to `/{TYPE}` without `gnet_type`. `Saving...` with a ref guard against a second submit; 409 shows the duplicate message under GNet type; any other failure shows the save error above the action row with the input intact. Rows are inserted or replaced locally.
- **Remove (Task 3):** `GnetRemoveMappingDialog` on top of `Modal`, titled `Remove mapping for {TYPE}?`, stating that new reservations with the type will be refused. Default focus on `Keep mapping`; the danger button uses `--admin-danger-solid` / `--admin-on-danger`. While the DELETE runs both buttons are disabled, the danger button reads `Removing...`, and Esc, scrim click and the corner X do nothing. Failure shows `Could not remove mapping. Try again.` (role alert) and leaves the dialog and row; success removes the row without a refetch and moves focus to `Add mapping`.

## Task Commits

Task 1 (tracer): `a46b3b58` test (RED), `857d89d8` feat. Task 2: `70eaeebd` test (RED), `46156e51` feat, `ce1650ab` type fix. Task 3: `e88df5ed` test (RED), `51ade8af` feat.

## Verification

- `npx vitest run tests/admin-gnet-vehicle-types-page.test.tsx tests/admin-no-hardcoded-colors.test.ts tests/admin-theme-css.test.ts`: 101 passed (36 in the new file).
- `npx eslint --quiet components/admin/gnet "app/(internal)/admin/(dashboard)/gnet/vehicle-types" tests/admin-gnet-vehicle-types-page.test.tsx`: clean.
- `npx tsc --noEmit`: 25 errors, the worktree baseline, none in GNet files.
- RED commits were run first and failed (module not found, then 16 and 10 failing tests) before the implementation went in.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Select focus ring did not type-check**
- **Found during:** Task 2, `tsc` after the first implementation commit
- **Issue:** `focusRingHandlers` is typed for `HTMLInputElement`, so spreading it on the class `<select>` failed `tsc` (TS2322).
- **Fix:** inline `onFocus` / `onBlur` handlers on the select, same pattern as the textarea in `GnetPartnerForm`.
- **Files modified:** components/admin/gnet/GnetVehicleTypeForm.tsx
- **Commit:** ce1650ab (a separate commit because the error surfaced after the Task 2 commit)

### Interpretation calls

- DELETE answering 404 is handled as success (see key-decisions); the plan's interface lists 404 as a possible answer without saying how the UI reacts.
- Edit mode puts focus on the class select (the first editable field), the type is read-only.

## Threat model coverage

- T-95-30 (accidental removal refusing live reservations): mitigated by the Modal confirmation stating the consequence, default focus on `Keep mapping`, and the pending lock; all three are covered by tests.
- T-95-31 (tampered client input): accepted; client checks mirror `GNET_TYPE_RE`, the class enum and the note limit for UX only, the server zod schemas and DB CHECKs stay authoritative.
- T-95-SC: no package installs.

## Known Stubs

None.

## Notes for downstream plans

- Not exercised against a live database or in a browser: tests mock `fetch` and no dev server was started (D5 is the manual pass).
- MAP-01 is not marked complete: the booking display of requested vs dispatched type and the webhook refusal come from other plans of this phase.
- The tab is only reachable once the GNet shell from 95-09 is present; its link target now resolves.

## Self-Check: PASSED

All five created files exist on disk and the seven commits (a46b3b58, 857d89d8, 70eaeebd, 46156e51, ce1650ab, e88df5ed, 51ade8af) are present in `git log`.
