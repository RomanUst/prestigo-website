---
phase: 95-reliable-intake-partner-mapping
plan: 04
subsystem: api
tags: [gnet, admin-api, zod, security, supabase]
requires: []
provides:
  - "lib/gnet-admin-schemas.ts: client-safe zod schemas, limits and row types for partners and vehicle types"
  - "GET/POST /api/admin/gnet/partners and PATCH /api/admin/gnet/partners/[id] (no delete path)"
  - "GET/POST /api/admin/gnet/vehicle-types and PATCH/DELETE /api/admin/gnet/vehicle-types/[type]"
  - "error codes duplicate_account and duplicate_type (409)"
affects: [95-09, 95-10, 95-12]
tech-stack:
  added: []
  patterns:
    - "admin guard order: enforceMaxBody -> getAdminUser (401/403) -> JSON parse (400) -> zod safeParse (422) -> service client"
    - "strict zod schemas: immutable keys (account_number, gnet_type, source) and review_state settable only to reviewed"
    - "empty optional text normalised to null through z.preprocess"
key-files:
  created:
    - lib/gnet-admin-schemas.ts
    - app/api/admin/gnet/partners/route.ts
    - app/api/admin/gnet/partners/[id]/route.ts
    - app/api/admin/gnet/vehicle-types/route.ts
    - app/api/admin/gnet/vehicle-types/[type]/route.ts
    - tests/admin-gnet-partners.test.ts
    - tests/admin-gnet-vehicle-types.test.ts
  modified: []
key-decisions:
  - "Partner list ordering (to_review first, then newest) is done in TypeScript on top of an order('created_at' desc) query, so it does not depend on the query alone"
  - "Partner note may be multi-line (length cap only); every single-line field uses NO_CRLF"
  - "Whitespace-only optional contact fields are stored as NULL, never as empty strings"
requirements-completed: []
status: complete
commits: 6
plan_head_before: c90762fc2f2c33321256dc7f98b00928f4663a63
plan_head_after: f7840d7e34fc1fe17e3bceb403353dada9b0acee
actuals:
  tokens: 9300
  tasks: 3
  commits: 6
---

# Phase 95 Plan 04: Admin GNet partner and vehicle-type API Summary

Authenticated, strictly validated CRUD routes for GNet partner accounts and the GNet type to class map, with no partner delete path and an immutable account number and type key.

## What was built

- **Schema module** `lib/gnet-admin-schemas.ts` (zod only, client-safe): `NO_CRLF`, `GNET_TYPE_RE`, `GNET_VEHICLE_CLASSES`, `PARTNER_LIMITS`, `MAPPING_NOTE_MAX`, the four strict schemas and the `GnetPartnerRow` / `GnetVehicleTypeRow` types.
- **Partners**: `GET` (to_review first, then newest), `POST` (stores `review_state: reviewed`, `source: admin`; trimmed account number; 409 `duplicate_account` on Postgres 23505), `PATCH /[id]` (name, contact fields, note, mark reviewed; strict schema, at least one key; 404 on unknown id). No `DELETE` is exported.
- **Vehicle types**: `GET` ordered by `gnet_type` ascending, `POST` (409 `duplicate_type`), `PATCH /[type]` and `DELETE /[type]` (path segment decoded and checked against `GNET_TYPE_RE`; 404 when nothing matched).
- Every write handler runs `enforceMaxBody(5_000)` first; every route runs `getAdminUser()` before any parse or database call.

## Task commits (TDD: failing tests first, then implementation)

| Task | RED | GREEN |
| ---- | --- | ----- |
| 1 (tracer) partners list/create + schema module | a26ff973 | 5eff3b12 |
| 2 partner PATCH | 4d0e182d | 87f1aafb |
| 3 vehicle-type CRUD | c4c77ee8 | f7840d7e |

Tracer gate: the end-to-end `<verify>` of Task 1 (20 tests) was re-run green before expanding to Tasks 2 and 3.

## Verification

- `npx vitest run tests/admin-gnet-partners.test.ts tests/admin-gnet-vehicle-types.test.ts`: 2 files, 68 tests passed.
- `npx eslint --quiet lib/gnet-admin-schemas.ts app/api/admin/gnet`: clean.
- `npx tsc --noEmit`: no errors in any file of this plan (other pre-existing test-file errors in the worktree are out of scope).
- A test asserts `GNET_VEHICLE_CLASSES` equals the sorted keys of `VEHICLE_CLASS_LABELS`.

## Deviations from Plan

None - plan executed as written. One in-task correction: the first GET implementation relied on the query ordering alone, and the list-order test (whose mock ignores `order`) failed; the route now sorts to_review first then by `created_at` desc itself.

## Threat model coverage

- T-95-12: `getAdminUser()` precedes every parse and DB call; 401/403 tested on every handler.
- T-95-13: strict schemas; `account_number`, `gnet_type`, `source` are immutable; `review_state` only settable to `reviewed`.
- T-95-14: class enum equals the `VEHICLE_CLASS_LABELS` keys (tested) in addition to the DB CHECK.
- T-95-15: `enforceMaxBody(5_000)` first in every write handler; 413 tested before auth.
- T-95-16: `NO_CRLF` on every single-line field; length caps equal the migration 104 CHECKs.

## Known Stubs

None.

## Notes for downstream plans

- Migration 104 is not yet applied live (plan 95-07); tests mock the service client. The routes were not exercised against a real database.
- MAP-01 and MAP-02 are not marked complete: the admin pages (plans 95-09 and 95-10) and the intake route (95-12) finish those requirements.

## Self-Check: PASSED

All seven created files exist and the six task commits are present in `git log`.
