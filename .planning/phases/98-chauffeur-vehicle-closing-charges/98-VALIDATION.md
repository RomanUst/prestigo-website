---
phase: "98"
slug: "chauffeur-vehicle-closing-charges"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-19"
---

# Phase 98 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Source: `98-RESEARCH.md` § Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest ^4.1.1 (jsdom default; `// @vitest-environment node` per route, pure and migration file) |
| **Config file** | `vitest.config.ts` (setup `tests/setup.ts`, alias `@` → repo root) |
| **Quick run command** | `npx vitest run tests/<file>` (never `vitest related`) |
| **Full suite command** | `npx vitest run` (orchestrator only, ~8 min) plus `npx tsc --noEmit` |
| **Estimated runtime** | ~5 seconds per targeted run; ~480 seconds full suite |

---

## Sampling Rate

- **After every task commit:** Run the task's targeted `npx vitest run tests/<file>` command
- **After every plan wave:** Run `npx vitest run` and `npx tsc --noEmit` (orchestrator)
- **Before `/gsd-verify-work`:** Full suite green apart from the 11 known base failures; tsc errors only in `tests/`
- **Max feedback latency:** 30 seconds for targeted runs

---

## Per-Task Verification Map

Filled by the planner. Requirement-to-test map to start from:

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| TBD | TBD | 0/1 | STAT-05 | — | only documented vehicle keys sent; no constant colour | unit | `npx vitest run tests/fleet-wire.test.ts` | ❌ W0 | ⬜ pending |
| TBD | TBD | 1 | STAT-05 | — | fleet vehicle of the newest assignment is read | unit | `npx vitest run tests/gnet-push.test.ts` | ✅ extend | ⬜ pending |
| TBD | TBD | 1 | STAT-05 (D-06, D-07) | TBD | class rule and partner "no vehicle" enforced server side (422) | route | `npx vitest run tests/admin-assign-vehicle.test.ts` | ❌ W0 | ⬜ pending |
| TBD | TBD | 1 | STAT-04 | — | ASSIGNED carries chauffeur name, phone and vehicle | unit | `npx vitest run tests/gnet-push-engine.test.ts` | ✅ extend | ⬜ pending |
| TBD | TBD | 2 | STAT-07 | TBD | vehicle-only change plans one update row, refused on a closed exchange | route + ledger double | `npx vitest run tests/admin-vehicle-change.test.ts tests/gnet-push-engine.test.ts` | ❌ W0 | ⬜ pending |
| TBD | TBD | 2 | STAT-05 (D-05) | TBD | deactivate preview, release RPC, driver notice, no GNet push | route + migration text | `npx vitest run tests/admin-fleet-deactivate.test.ts` | ❌ W0 | ⬜ pending |
| TBD | TBD | 1 | STAT-06 | — | blocks, cents, sum(fees) = totalAmount, no zero lines | unit | `npx vitest run tests/gnet-close-lines.test.ts` | ❌ W0 | ⬜ pending |
| TBD | TBD | 2 | STAT-06 | TBD | total never accepted from the client; missing rate → 422 | route | `npx vitest run tests/admin-gnet-close.test.ts` | ✅ rewrite | ⬜ pending |
| TBD | TBD | 2 | STAT-06 (D-21) | TBD | correction only within 30 days, only CLOSE update rows pass the closed exchange | ledger double + migration text | `npx vitest run tests/gnet-push-engine.test.ts` | ✅ extend | ⬜ pending |
| TBD | TBD | 2 | STAT-06 (D-15, D-16) | TBD | stop mark: server time, bad position dropped, CSRF and rate limit kept | route | `npx vitest run tests/driver-stop-marks.test.ts` | ❌ W0 | ⬜ pending |
| TBD | TBD | 2 | D-16 | TBD | geolocation allowed on `/driver/*` only | unit | `npx vitest run tests/next-config-headers.test.ts` | ✅ extend | ⬜ pending |
| TBD | TBD | 3 | D-12, D-23 | — | reminder emails: vehicle line, assigned bookings included | route | `npx vitest run tests/cron-reminder-24h.test.ts tests/cron-reminder-2h.test.ts` | ✅ extend | ⬜ pending |
| TBD | TBD | 3 | D-02 | — | cabinet, trip sheet, calendar, cancel path read the fleet vehicle | unit | `npx vitest run tests/driver-cabinet-rides.test.ts tests/driver-trip.test.ts tests/google-calendar-sync.test.ts` | ✅ extend | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `tests/fleet-wire.test.ts` — STAT-05 wire shape
- [ ] `tests/gnet-close-lines.test.ts` — STAT-06 line maths
- [ ] `tests/admin-assign-vehicle.test.ts`, `tests/admin-vehicle-change.test.ts`, `tests/admin-fleet-deactivate.test.ts` — assignment, change, release
- [ ] `tests/driver-stop-marks.test.ts` — stop marks
- [ ] migration text tests and rolled-back smoke files for each new migration (convention of `97-13-smoke-112.sql`)
- [ ] `tests/helpers/gnet-ledger-double.ts` follows every ledger rule change

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Robot FI-13, FI-14, FI-15, FI-16 pass | STAT-04..07 | Graded only by the GNet Integration Robot; live GNet calls are owner-run | Owner runs the robot after deploy: assign, wait at least 30 s, then EN_ROUTE; change vehicle mid-trip; close, then send a corrected close |
| Position captured on a real phone | D-16 | Browser geolocation permission cannot be exercised in vitest | Open a trip with stops in the driver cabinet on a phone, mark a stop, check the point in the close dialog |
| Live migration apply and smoke | all | Supabase apply is orchestrator-only with owner go-ahead | Apply, run the smoke file, expect `SMOKE_OK_<n>` |
| Push "vehicle changed" arrives | D-11 | Needs a real push subscription | Change the vehicle of an assigned trip, check the driver's phone |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 30s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
