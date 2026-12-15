---
phase: 95-reliable-intake-partner-mapping
plan: 09
subsystem: admin-ui
tags: [gnet, admin-ui, partners, react, security]
requires:
  - phase: 95-reliable-intake-partner-mapping
    provides: "plan 95-04 admin API (GET/POST /api/admin/gnet/partners, PATCH /[id]) and lib/gnet-admin-schemas.ts"
provides:
  - "Admin sidebar item GNet (/admin/gnet) after Drivers, before Promos"
  - "GNet section shell: h1, subtitle, GnetTabs (Partners, Vehicle types) and the /admin/gnet redirect"
  - "Partners tab: sorted table with status chips, Add partner, Edit and Mark reviewed, every empty/loading/error state of the UI-SPEC"
affects: [95-10, 95-12]
tech-stack:
  added: []
  patterns:
    - "GNet tabs are route links (nav + aria-current), not an ARIA tablist; later phases append links to GnetTabs"
    - "Rows are inserted or replaced locally after a save, no refetch"
    - "Mark reviewed hands focus to the row's Edit button because the pressed button unmounts"
key-files:
  created:
    - app/(internal)/admin/(dashboard)/gnet/layout.tsx
    - app/(internal)/admin/(dashboard)/gnet/page.tsx
    - app/(internal)/admin/(dashboard)/gnet/partners/page.tsx
    - components/admin/gnet/GnetTabs.tsx
    - components/admin/gnet/GnetPartnersPanel.tsx
    - components/admin/gnet/GnetPartnerForm.tsx
    - tests/admin-gnet-partners-page.test.tsx
  modified:
    - components/admin/AdminSidebar.tsx
    - tests/AdminSidebar.test.tsx
key-decisions:
  - "The New partner chip appears only in the Status column; the Partner column carries just the Service record chip, so a row never shows two identical amber chips"
  - "validatePartnerFields is exported from GnetPartnerForm so the line-break rule can be unit-tested (jsdom strips newlines from text inputs, so it cannot be typed in)"
  - "A saved partner from the form is inserted with the server row; the panel re-sorts locally (in review first, then newest)"
requirements-completed: []
status: complete
commits: 6
plan_head_before: d67c7fd91925974d307448c28deed25a9b35bf0a
plan_head_after: bf0eaafbfd2216369811900733083141d1ca556c
actuals:
  tokens: 14900
  tasks: 3
  commits: 6
duration: 5 min
completed: 2026-12-14
coverage:
  - id: D1
    description: "GNet sidebar item after Drivers, highlighted on /admin/gnet and its sub-pages"
    requirement: MAP-02
    verification:
      - kind: unit
        ref: "tests/AdminSidebar.test.tsx; tests/admin-gnet-partners-page.test.tsx#AdminSidebar GNet entry (D-10)"
        status: pass
    human_judgment: false
  - id: D2
    description: "GNet shell with labelled tab nav and /admin/gnet redirect to /admin/gnet/partners"
    requirement: MAP-02
    verification:
      - kind: unit
        ref: "tests/admin-gnet-partners-page.test.tsx#GNet shell (Task 2)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Partners list with sort, status chips, service record, loading/empty/error states, literal rendering of partner text"
    requirement: MAP-02
    verification:
      - kind: unit
        ref: "tests/admin-gnet-partners-page.test.tsx#GnetPartnersPanel list (Task 1)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Add, edit and Mark reviewed with validation, 409 and save-error copy, double-submit guard, live announcement and focus handoff"
    requirement: MAP-02
    verification:
      - kind: unit
        ref: "tests/admin-gnet-partners-page.test.tsx#GnetPartnerForm add/edit, Mark reviewed (Task 3)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Visual fit of the Partners tab in both admin themes (row height, chip alignment, modal sticky action row)"
    requirement: MAP-02
    verification: []
    human_judgment: true
    rationale: "Layout and theme appearance were not rendered in a browser (no dev server per run rules); tests assert structure and copy only"
---

# Phase 95 Plan 09: GNet admin section and Partners tab Summary

The office gets a "GNet" admin section with its first tab: see every partner account (auto-created ones flagged New partner), add a partner ahead of time, edit contact data and clear the flag, all against the plan 95-04 API.

## What was built

- **Sidebar**: `GNet` item (lucide `Handshake`, present in the installed version) directly after Drivers and before Promos. The existing `startsWith` logic keeps it highlighted on `/admin/gnet/partners` and `/admin/gnet/vehicle-types`.
- **Shell**: `gnet/layout.tsx` (server, no data access) with the h1, subtitle and `GnetTabs` (`nav` named "GNet sections", two `next/link` anchors, `aria-current="page"` on the active one, 2px accent bar). `gnet/page.tsx` redirects to `/admin/gnet/partners`. `gnet/partners/page.tsx` is a thin server page rendering the panel.
- **Panel** (`GnetPartnersPanel`): one GET on mount; in-review partners first, then newest; columns Partner, Account number (monospace), Status chip, Contact (muted dash when empty), Added (en-GB date, full date-time in title), visually hidden Actions. Service record shows its chip, name and a muted dash. Loading row spans all six columns, empty state, role=alert load error with Refresh partners. Text cells truncate at 280px with a title; the table scrolls inside its bordered wrapper (minWidth 720px). No delete or deactivate control.
- **Form** (`GnetPartnerForm`, inside `Modal`): six fields in spec order with `maxLength` from `PARTNER_LIMITS`, labels linked with `htmlFor`, `aria-invalid` and `aria-describedby` on errors, validation only after a submit attempt, `submittingRef` double-submit guard, `Saving...` state, 409 copy under Account number, generic save error above the action row (the action row is the form's last child), read-only account number in edit mode with its helper.
- **Mark reviewed**: only on New partner rows; PATCH `{ review_state: 'reviewed' }`; chip flips in place, button disappears, polite live region says "Partner marked as reviewed.", focus moves to the row's Edit button; failure shows "Could not mark as reviewed. Try again." under the button and leaves the chip.

## Task commits (TDD: failing tests first, then implementation)

| Task | RED | GREEN |
| ---- | --- | ----- |
| 1 (tracer) sidebar + Partners list | c43e2c88 | cb7c4f61 |
| 2 GNet shell, tabs, redirect | eab24ab7 | 2f4febdf |
| 3 add, edit, mark reviewed | 90423d2a | bf0eaafb |

Tracer gate: the Task 1 `<verify>` (sidebar, panel, colour guard) ran green on the committed slice before Tasks 2 and 3 started.

## Verification

- `npx vitest run tests/admin-gnet-partners-page.test.tsx tests/AdminSidebar.test.tsx tests/admin-no-hardcoded-colors.test.ts tests/admin-dashboard-layout.test.tsx tests/admin-theme-css.test.ts`: 5 files, 136 tests passed (the new page test file holds 40 tests).
- `npx eslint --quiet components/admin/gnet "app/(internal)/admin/(dashboard)/gnet" components/admin/AdminSidebar.tsx tests/admin-gnet-partners-page.test.tsx`: clean.
- `npx tsc --noEmit`: 25 errors, all in `tests/` files outside this plan (same count as the worktree baseline); none in the files of this plan.
- Acceptance greps: `href: '/admin/gnet'` follows the Drivers entry; the panel contains `/api/admin/gnet/partners` and `No partners yet`; `GnetTabs` contains `aria-label="GNet sections"` and `aria-current`; `gnet/page.tsx` contains `redirect('/admin/gnet/partners')`; the form contains the 409 copy. No files under `messages/` changed.

## Deviations from Plan

None - plan executed as written. One interpretation call, recorded as a decision above: the New partner chip is shown once per row (Status column) instead of also after the name, because the UI-SPEC lists the Partner column chip as "New partner or Service record" while the Status column already carries the same chip.

## Threat model coverage

- T-95-28 (stored XSS): all partner text renders as React text; a test renders a name, account number and contact name containing markup and asserts no `<b>`, `<img>` or `<i>` element exists and the literal text is shown.
- T-95-29 (client-only validation): accepted; the server schemas of plan 95-04 stay authoritative, the client checks mirror them for UX only.

## Known Stubs

None.

## Notes for downstream plans

- `/admin/gnet/vehicle-types` is linked by `GnetTabs` but its page arrives with plan 95-10; until then the link 404s.
- Not exercised against a live database or in a browser: migration 104 is not applied yet and no dev server was started. Tests mock `fetch`.
- MAP-02 is not marked complete: the intake lookup and auto-create (other plans of this phase) finish it.

## Self-Check: PASSED

All seven created files exist on disk and the six task commits (c43e2c88, cb7c4f61, eab24ab7, 2f4febdf, 90423d2a, bf0eaafb) are present in `git log`.
