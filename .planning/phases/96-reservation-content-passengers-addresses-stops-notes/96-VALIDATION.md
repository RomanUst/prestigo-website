---
phase: "96"
slug: "reservation-content-passengers-addresses-stops-notes"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-16"
---

# Phase 96 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Source: `96-RESEARCH.md` § Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest ^4.1.1 (jsdom default; `// @vitest-environment node` per file for pure/route/migration tests) |
| **Config file** | `vitest.config.ts` (setup `tests/setup.ts`, alias `@` → repo root) |
| **Quick run command** | `npx vitest run tests/<file>` (never `vitest related` — it crashes in this repo) |
| **Full suite command** | `npx vitest run` |
| **Type check** | `npx tsc --noEmit` (baseline: 8 old errors in `tests/` only) |
| **Estimated runtime** | ~90 seconds (full suite), ~7 seconds (type check) |

---

## Sampling Rate

- **After every task commit:** Run the focused test file(s) of the task + `npx tsc --noEmit`
- **After every plan wave:** Run `npx vitest run tests/gnet-*.test.ts tests/driver-*.test.ts* tests/migration-*.test.ts tests/erasure*.test.ts`
- **Before `/gsd-verify-work`:** Full suite `npx vitest run` must be green, then the live smoke by the orchestrator
- **Max feedback latency:** 90 seconds

---

## Per-Task Verification Map

Task IDs filled in by the planner (2026-12-16); the requirement → test mapping below is binding.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 96-02-T1, 96-02-T2 | 96-02 | 1 | RECV-04 | T-96-05, T-96-06 | Partner text stored as plain text, clamped; a long phone no longer fails the payload | unit | `npx vitest run tests/gnet-reservation-content.test.ts` | ❌ W0 | ⬜ pending |
| 96-07-T1 | 96-07 | 2 | RECV-04 | T-96-18, T-96-19 | Route passes content in `p_booking`, `special_requests` null, lead passenger in `client_*` | route | `npx vitest run tests/gnet-farmin.test.ts` | ✅ rewrite assertions | ⬜ pending |
| 96-01-T1 | 96-01 | 1 | RECV-04/05/06, NOTE-01/02 | T-96-01, T-96-02, T-96-03 | `gnet_write_content`: clamps, ordered positions, advisory lock, upsert keeps `visible_to_driver`, SECURITY DEFINER + REVOKE/GRANT | migration text | `npx vitest run tests/migration-109.test.ts` | ❌ W0 | ⬜ pending |
| 96-02-T3 | 96-02 | 1 | RECV-05 | T-96-05 | Address parts, airport code `^[A-Z]{3}$`, flight info clamps; stop rows `free_minutes 0` | unit | `npx vitest run tests/gnet-reservation-content.test.ts` | ❌ W0 | ⬜ pending |
| 96-04-T1, 96-04-T2, 96-07-T3 | 96-04, 96-07 | 1, 2 | RECV-06 | T-96-10 | Routes request carries stops in order; a stop without waypoint → `no_waypoint`; QUOTE refuses, never guesses | unit | `npx vitest run tests/gnet-geo.test.ts tests/gnet-price-deliver.test.ts tests/gnet-farmin.test.ts` | ✅ extend | ⬜ pending |
| 96-02-T3, 96-07-T1 | 96-02, 96-07 | 1, 2 | RECV-07 | — | `booked_minutes` stored exactly; duration label; price still uses hours rounded up | unit | `npx vitest run tests/gnet-reservation-content.test.ts tests/gnet-farmin.test.ts` | ❌ W0 / ✅ | ⬜ pending |
| 96-02-T2 | 96-02 | 1 | NOTE-01 | T-96-07 | Context → scope map, defaults, affiliate never visible, unknown → `other` OFF | unit | `npx vitest run tests/gnet-reservation-content.test.ts` | ❌ W0 | ⬜ pending |
| 96-08-T1, 96-17-T1 | 96-08, 96-17 | 2, 4 | NOTE-02 | T-96-23, T-96-48 | Driver loader returns driver-visible notes only; serialized props hold no affiliate/other body | unit | `npx vitest run tests/reservation-content.test.ts` | ❌ W0 | ⬜ pending |
| 96-03-T1, 96-08-T1, 96-11-T1, 96-12-T1 | 96-03, 96-08, 96-11, 96-12 | 1, 2, 3 | D-05 | T-96-08, T-96-22, T-96-32, T-96-35 | Phones absent from the server object before pickup − 1 h (null pickup fails closed), present inside the window, never on ended links | unit / RSC | `npx vitest run tests/driver-reservation-gate.test.ts tests/driver-cabinet-ride-detail.test.tsx` | ❌ W0 + ✅ update | ⬜ pending |
| 96-03-T2 | 96-03 | 1 | D-03, D-04 | T-96-09 | `isOverCapacity` per class; honest "not given" labels instead of placeholders | unit | `npx vitest run tests/reservation-display.test.ts` | ❌ W0 | ⬜ pending |
| 96-05-T1, 96-05-T2, 96-05-T3 | 96-05 | 1 | D-06 | T-96-12, T-96-13 | Driver emails contain no client name, phone or notes | unit | `npx vitest run tests/driver-accept-email.test.ts tests/driver-cabinet-assign-email.test.ts tests/cron-reminder-24h.test.ts tests/cron-reminder-2h.test.ts` | ✅ update | ⬜ pending |
| 96-13-T1, 96-13-T2 | 96-13 | 3 | D-07 | T-96-39 | Calendar event lists passengers, stops, notes on labelled lines | unit | `npx vitest run tests/google-calendar-sync.test.ts` | ✅ extend | ⬜ pending |
| 96-16-T1, 96-16-T2 | 96-16 | 4 | D-08..D-10 | T-96-44, T-96-45, T-96-46 | Switch route: 401/403/400/422 order, affiliate refused, audit row | route | `npx vitest run tests/admin-booking-notes.test.ts` | ❌ W0 | ⬜ pending |
| 96-09-T1, 96-09-T2, 96-14-T1 | 96-09, 96-14 | 2, 3 | D-11 | T-96-27, T-96-40 | Backfill maps `raw_payload`, idempotent, skips finished bookings | unit | `npx vitest run tests/backfill-gnet-content.test.ts` | ❌ W0 | ⬜ pending |
| 96-01-T2 | 96-01 | 1 | Erasure | T-96-04 | 109 `erasure_anonymise_person` = 096 body + deletes/nulls for new tables and columns | migration text | `npx vitest run tests/migration-109.test.ts tests/migration-096.test.ts tests/erasure-payment-pii.test.ts` | ❌ W0 + ✅ update 096 pin | ⬜ pending |
| 96-10, 96-11, 96-15, 96-16, 96-17, 96-18 | 96-10..96-18 | 3, 4, 5 | UI (SC 1–5) | T-96-29, T-96-34, T-96-42 | Admin passengers/parts/notes blocks, board `+N`, over-capacity badge, driver passenger list and hint; partner text rendered as text | component | `npx vitest run tests/booking-detail-panel.test.tsx tests/dispatch-board.test.tsx tests/driver-trip-screen.test.tsx` | ✅ extend | ⬜ pending |
| 96-08-T1, 96-12-T2 | 96-08, 96-12 | 2, 3 | Isolation | T-96-36 | No client-contact select under `lib/driver-cabinet` | static | `npx vitest run tests/driver-cabinet-security.test.ts` | ✅ unchanged | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `npm install` in the worktree (orchestrator) — no command runs without it
- [ ] `tests/gnet-reservation-content.test.ts` — mapper limits, notes map, phones, stops (RECV-04..07, NOTE-01)
- [ ] `tests/reservation-display.test.ts` — phone gate, capacity, placeholders, duration label
- [ ] `tests/reservation-content.test.ts` — driver vs office loader filters
- [ ] `tests/driver-reservation-gate.test.ts` — D-05 window
- [ ] `tests/migration-109.test.ts` + a rolled-back live smoke SQL file in the phase directory (pattern: `95-02-smoke-106-107.sql`)
- [ ] `tests/admin-booking-notes.test.ts`, `tests/backfill-gnet-content.test.ts`
- [ ] Shared fixture: a GNet payload with 3 passengers (two phones each), address parts, an airport leg with `flightInfo`, 2 stops, all note contexts, hourly `totalTripDuration: '150'`

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Migration 109 applied to the live database; constraint name `booking_notes_scope_check` confirmed first | all | Executors have no Supabase access; the orchestrator applies it | Check `pg_constraint`, apply 109, run the rolled-back smoke file |
| D-11 backfill of unfinished GNet bookings | NOTE-01, NOTE-02 | Touches live data | Run the script in dry-run, review, then for real |
| Real robot payload matches the assumed shapes (driver note context, `phones[]`, stop order) | RECV-04..06, NOTE-01 | No real payload is in the repo | Send a GNet test reservation, compare stored rows with the payload |
| Routed distance through stops is the total of all legs | RECV-06 | Needs one live Google Routes call | One owner-run request with one stop |
| Driver sees phones only from 1 hour before pickup, on a real device | D-05 | Time-dependent, end to end | TEST booking with pickup in ~70 min; watch the trip sheet and the cabinet |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 90s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
