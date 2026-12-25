---
phase: 98-chauffeur-vehicle-closing-charges
plan: 10
subsystem: ui
tags: [fleet, admin, ui, driver-card, react, vitest]

requires:
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: fleet admin API (GET/POST /api/admin/fleet, PATCH /api/admin/fleet/[id], GET /api/admin/fleet/[id]/trips) from plan 98-06
  - phase: 98-chauffeur-vehicle-closing-charges
    provides: driver routes with default_vehicle_id, no vehicle_info / vehicle_plate writes (plan 98-07)
provides:
  - Fleet section in the admin sidebar and the /admin/fleet page
  - FleetTable (list, add, edit, switch on), FleetVehicleForm (S2), FleetSwitchOffDialog (S3)
  - driver card Default vehicle picker and drivers table Default vehicle column (S4)
affects: [98-11, 98-12, 98-17]

actuals:
  tokens: 28000
  tasks: 3
  commits: 3
plan_head_before: 0ae65f574652d855bbf7e80b6aaae3aef63ca3b6
plan_head_after: 0ce6c65f06e15b2f26849ec3364f6d4b6707171e

tech-stack:
  added: []
  patterns:
    - "A modal component owns its pending flag: the outer Modal gets a no-op onClose while the inner body reports pending"
    - "Local row updates after save, switch on and switch-off; no refetch of the fleet list"
    - "Fetch stubbed by method and URL in component tests (one router function, per-test overrides)"

key-files:
  created:
    - app/(internal)/admin/(dashboard)/fleet/page.tsx
    - components/admin/fleet/FleetTable.tsx
    - components/admin/fleet/FleetVehicleForm.tsx
    - components/admin/fleet/FleetSwitchOffDialog.tsx
    - components/admin/fleet/fleet-ui.ts
    - tests/admin-fleet-page.test.tsx
  modified:
    - components/admin/AdminSidebar.tsx
    - components/admin/DriverForm.tsx
    - components/admin/DriversTable.tsx
    - tests/AdminSidebar.test.tsx
    - tests/admin-driver-cabinet-ui.test.tsx

key-decisions:
  - "The Default for drivers list offers every driver on the roster: the drivers table has no active flag, so 'active drivers' means all of them"
  - "A switched-off vehicle's edit form hides Default for drivers (the API refuses default drivers on a switched-off vehicle with 422 vehicle_inactive)"
  - "default_driver_ids is left out of the save body when the roster is empty or failed to load, and default_vehicle_id is left out of the driver save body when the fleet failed to load, so a failed read never clears a link"
  - "DriversTable reads the fleet itself for its labels instead of taking a prop from the page, so drivers/page.tsx stays untouched"

patterns-established:
  - "fleet-ui.ts holds the fleet row type, style recipes and sortFleet / tripCount for the three fleet components"

requirements-completed: []

coverage:
  - id: D1
    description: "Sidebar Fleet entry right after Drivers; Fleet page lists vehicles in loading, empty, error and populated states, active first"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/AdminSidebar.test.tsx, tests/admin-fleet-page.test.tsx (Fleet page S1)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Add / edit vehicle form: validation copy, plate tidied on blur, 409 under the plate field, class lock, default drivers, no double submit"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/admin-fleet-page.test.tsx (Vehicle form S2)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Switch-off shows the affected trips first, confirm disabled until loaded, one PATCH {active:false, confirm:true}, never dismissible while pending"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/admin-fleet-page.test.tsx (Switch-off dialog S3, incl. the pending/unpaid result fixture)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Driver card Default vehicle select, old text as hint, empty-fleet state, save body without vehicle_info / vehicle_plate; table column"
    requirement: STAT-05
    verification:
      - kind: unit
        ref: "tests/admin-driver-cabinet-ui.test.tsx (DriverForm Default vehicle S4, DriversTable columns)"
        status: pass
      - kind: grep
        ref: "! grep -nE \"name=['\\\"]vehicle_(info|plate)['\\\"]|id=['\\\"]driver-vehicle-(info|plate)\" components/admin/DriverForm.tsx"
        status: pass
    human_judgment: false
  - id: D5
    description: "The 375px layout, hover and focus look of the Fleet page and the dialogs, and a real switch-off of a vehicle that sits on trips"
    requirement: STAT-05
    verification: []
    human_judgment: true
    rationale: "Component tests assert the scroll wrapper, sizes and copy; the visual check and the live release need a browser session and migration 113 live (plan 98-17)"

duration: 28min
completed: 2026-12-19
status: complete
---

# Phase 98 Plan 10: Fleet admin screens Summary

**A Fleet section in the admin (sidebar entry, vehicle table with add, edit and switch on, a switch-off dialog that lists the affected trips before it confirms) and a default-vehicle picker on the driver card in place of the free-text vehicle fields.**

## Performance

- **Duration:** about 28 min
- **Completed:** 2026-12-19
- **Tasks:** 3 (1 tracer, 2 auto)
- **Files created:** 6, modified: 5

## Accomplishments

- `Fleet` (icon `CarFront`) sits right after `Drivers` in the sidebar and opens `/admin/fleet`. The page shows the table with columns Vehicle, Plate, Colour, Class, Default for and a hidden Actions header, active vehicles first, a `Switched off` chip on off rows, up to two driver names then `+{N}` with a title listing all. States: `Loading...` row, `No vehicles yet` box with the `Add vehicle` button inside, `Could not load the fleet. Refresh to retry.` with `Refresh fleet`. The table scrolls inside its bordered wrapper. Long make, model and colour wrap with `overflowWrap: anywhere`.
- The vehicle form (add and edit) follows the S2 copy: labels, placeholders, helpers, `Make is required.` style messages on blur and submit, plate tidied on blur, four-digit year check, native Class select from `VEHICLE_CLASS_LABELS`, Default for drivers checkboxes (44px rows, accent colour token, 280px scroll, `currently {Short label}` suffix and the replace line), `A vehicle with this plate already exists.` under the plate field on 409, the save error above the buttons, `Saving...` with the modal not dismissible while pending, class locked with the UI-SPEC helper and the partner warning line when the vehicle is on future trips. A saved row is inserted or replaced locally with no refetch, and a driver ticked here leaves the Default for list of any other vehicle.
- Switch on PATCHes `{active:true}` at once and announces `Vehicle switched on.` through the one polite live region (error text `Could not switch the vehicle on. Try again.`).
- The switch-off dialog (`Switch off {Short label}?`) loads the trips first (`Checking trips that use this vehicle...`, confirm disabled), then shows the count line, the consequence text, the partner note when a GNet trip is listed, a real table (`Reference`, `Pickup`, `Driver`, `Result`, sticky header, 280px cap with its own scroll) with the results `Driver and vehicle removed, back to Confirmed` and `Driver and vehicle removed, status unchanged` plus the `GNet` chip, the `Default vehicle is cleared for:` line and the `On the road now, not changed:` line. Confirm sends one `{active:false, confirm:true}` through an `inFlight` ref, reads `Switching off...`, ignores a second click, and the dialog ignores Esc and scrim clicks while pending. Success marks the row switched off and announces `Vehicle switched off. {N} trips went back to the office.` A failed list load shows an alert and keeps confirm disabled; a failed release shows `Could not switch the vehicle off. Nothing was changed. Try again.`
- The driver card swaps Vehicle Info and Plate for one `Default vehicle` select (`No default vehicle` first, active vehicles as `{Short label} · {Class label}` ordered by class then make, helper line, muted `Old note on this card: ...` hint only while no default is picked, `No vehicles yet` plus the `Add a vehicle in Fleet` link for an empty fleet). The save body sends `default_vehicle_id` or `null` and never `vehicle_info` / `vehicle_plate`. The drivers table shows a `Default vehicle` column (short label, muted `-`, or muted `Old: {text}`).

## Task Commits

1. **Task 1 (tracer): Fleet in the sidebar, the page, the table and the add / edit form** - `83f1d4bc` (feat)
2. **Task 2: switch-off dialog with trip preview, switch on** - `c6f78d06` (feat)
3. **Task 3: driver card default vehicle and table column** - `0ce6c65f` (feat)

## Tracer gate

After Task 1 the tracer verify (`npx vitest run tests/AdminSidebar.test.tsx tests/admin-fleet-page.test.tsx tests/admin-no-hardcoded-colors.test.ts`, automated only) was green (90 tests); expansion continued. Final run of the four plan test files: 129 passed.

## Verification

- `npx vitest run tests/AdminSidebar.test.tsx tests/admin-fleet-page.test.tsx tests/admin-driver-cabinet-ui.test.tsx tests/admin-no-hardcoded-colors.test.ts`: 129 passed.
- `npx eslint --quiet` on the fleet folder, the sidebar, DriverForm, DriversTable, the page and the three test files: clean.
- `npx tsc --noEmit` filtered on Driver / fleet / AdminSidebar: no errors (only the 8 old `tests/` baseline errors remain).
- Grep gate on DriverForm for `name="vehicle_info|vehicle_plate"` and `id="driver-vehicle-info|plate"`: prints nothing.

## Deviations from Plan

**1. [Interpretation] New shared module `components/admin/fleet/fleet-ui.ts`**
- The three fleet components share the row type, button recipes, `sortFleet` and `tripCount`. A small module avoids copying the same style objects three times and a circular import between FleetTable and FleetSwitchOffDialog. Not in the plan's `files_modified` list.

**2. [Interpretation] "Active drivers" in the vehicle form = every driver on the roster**
- The drivers table has no active flag, so the checkbox list offers all drivers. The `No active drivers.` empty text and the skipped field apply to an empty roster.

**3. [Interpretation] Edit form of a switched-off vehicle hides Default for drivers**
- The API answers 422 `vehicle_inactive` for default drivers on a switched-off vehicle unless the same request switches it on. The form therefore does not offer the field there. Switch on, then edit.

**4. [Interpretation] Two small copy lines that the UI-SPEC does not list**
- `Vehicle saved, but the default drivers could not be linked. Edit the vehicle to try again.` (live region, when POST answers 201 with `warning: default_drivers_failed`, as 98-06 documents). The driver card shows `Could not load the fleet. Refresh to retry.` (the S1 string reused) when the fleet read fails, with the select disabled.

**5. [Interpretation] DriversTable reads the fleet itself**
- The plan allows "the same fleet fetch or passed from the page". The table fetches `/api/admin/fleet` once on mount; `app/(internal)/admin/(dashboard)/drivers/page.tsx` is unchanged. A failed read falls back to the muted dash or the old note.

**6. [Interpretation] `Driver` type**
- `default_vehicle_id`, `vehicle_info` and `vehicle_plate` are optional on `Driver`; the legacy two are read only for the hint.

**Total deviations:** 0 auto-fixes, 6 interpretation notes. **Impact:** none on the plan's contracts.

## Issues Encountered

None.

## PENDING for the orchestrator

- A visual check at 375px and in both admin themes (table scroll, dialog table cap, chip look) and a real switch-off of a vehicle that sits on a trip belong to the live proofs of plan 98-17 (needs migrations 113-115 live). No `ORCHESTRATOR_MCP_REQUIRED` step blocks this plan.
- REQUIREMENTS.md was not touched (STAT-05 is shared and ticked at phase close).

## Known Stubs

None.

## Threat Flags

None. T-98-30 (make, model, colour, plate, names, references and the old vehicle text are rendered as React text only, `overflowWrap: anywhere`, a test renders `<img onerror>` text and finds no element) and T-98-31 (preview first, confirm disabled until the list loads, `inFlight` ref, dialog not dismissible while pending, a test proves one PATCH for two clicks) are mitigated.

## Self-Check: PASSED

- Created files present: `app/(internal)/admin/(dashboard)/fleet/page.tsx`, `components/admin/fleet/FleetTable.tsx`, `components/admin/fleet/FleetVehicleForm.tsx`, `components/admin/fleet/FleetSwitchOffDialog.tsx`, `components/admin/fleet/fleet-ui.ts`, `tests/admin-fleet-page.test.tsx`.
- Commits `83f1d4bc`, `c6f78d06`, `0ce6c65f` exist on `docs/97-context`; measured `commits: 3` from the plan ledger (`0ae65f57..0ce6c65f`).
