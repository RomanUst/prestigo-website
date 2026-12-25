---
phase: "97"
slug: "reliable-status-delivery"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-18"
---

# Phase 97 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Source: `97-RESEARCH.md` § Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest ^4.1.1 (jsdom default; `// @vitest-environment node` per file for pure, route and migration tests) |
| **Config file** | `vitest.config.ts` (setup `tests/setup.ts`, alias `@` -> repo root) |
| **Quick run command** | `npx vitest run tests/<file>` (never `vitest related` — it crashes here) |
| **Full suite command** | `npx vitest run` |
| **Type check** | `npx tsc --noEmit` (baseline: 8 old errors in `tests/` only) |
| **Estimated runtime** | ~90 seconds full suite (up to ~8 min under load); focused files a few seconds |

---

## Sampling Rate

- **After every task commit:** the focused test file(s) of the task + `npx tsc --noEmit`
- **After every plan wave:** `npx vitest run tests/gnet-*.test.ts tests/admin-gnet-*.test.ts tests/outbox*.test.ts tests/migration-111.test.ts tests/infra-vps-isolation-guard.test.ts tests/payments-cancel.test.ts tests/driver-trip-step.test.ts`
- **Before `/gsd-verify-work`:** full suite green (compare failures to a base worktree), then the rolled-back live smoke of migration 111, then the owner-run robot pass (FI-9, FI-10, FI-11, FI-12, FI-18, FI-24, plus a step-skip and a decline scenario)
- **Max feedback latency:** 90 seconds

---

## Per-Task Verification Map

Task IDs are filled in by the planner; the requirement-level map below is the contract each task row must trace to.

| Requirement | Behavior | Test Type | Automated Command | File Exists | Status |
|-------------|----------|-----------|-------------------|-------------|--------|
| STAT-01 | Chain order, rank rule, no earlier or duplicate code; concurrent reorder; back-fill with gap; terminal codes skip back-fill | unit (ledger double) | `npx vitest run tests/gnet-push-engine.test.ts` | ❌ W0 | ⬜ pending |
| STAT-01 | Migration text contract: unique `(booking_id, code)`, `FOR UPDATE`, claim returns one head row, REVOKE/GRANT, backfill rules | migration text | `npx vitest run tests/migration-111.test.ts` | ❌ W0 | ⬜ pending |
| STAT-01 / D-05 / D-07 | Step back sends nothing; double click sends one request | unit | `npx vitest run tests/gnet-push-engine.test.ts` | ❌ W0 | ⬜ pending |
| STAT-02 | After CANCEL/REJECT/NO_SHOW/CLOSE delivered nothing more is sent (price PATCH, reassign, driver replay, status service) | unit + route | `npx vitest run tests/gnet-push-engine.test.ts tests/admin-partner-price.test.ts tests/driver-trip-step.test.ts` | ❌ W0 / ✅ extend | ⬜ pending |
| STAT-02 | Admin cancel orchestrator pushes CANCEL for a partner booking | unit | `npx vitest run tests/payments-cancel.test.ts` | ✅ extend | ⬜ pending |
| STAT-02 | Farm In partner CANCEL stamps the exchange closed | route | `npx vitest run tests/gnet-farmin.test.ts` | ✅ extend | ⬜ pending |
| STAT-03 / D-18 | Every price-bearing body has `totalAmount` + one `fees` line with `currency: 'EUR'` equal to the total; CANCEL/NO_SHOW/REJECT carry none | unit | `npx vitest run tests/gnet-client.test.ts` | ✅ extend | ⬜ pending |
| STAT-09 | Decline route: guard order 401/403/400/422, only `pending`, atomic marker + cancelled + REJECT row, plain-text note | route | `npx vitest run tests/admin-gnet-decline.test.ts` | ❌ W0 | ⬜ pending |
| STAT-09 | REJECT body: `status:'REJECT'`, `providerNote`, no price | unit | `npx vitest run tests/gnet-client.test.ts` | ✅ extend | ⬜ pending |
| STAT-10 | Failure recorded per code; retry cadence and cap; exhaustion emails once; no email on a single failure | unit | `npx vitest run tests/gnet-push-deliver.test.ts` | ❌ W0 | ⬜ pending |
| STAT-10 | Sign-in failure alert at once, throttled to one per hour | unit | `npx vitest run tests/gnet-push-alert.test.ts` | ❌ W0 | ⬜ pending |
| STAT-10 | Manual re-send: only undelivered codes, in order, never a delivered one; resets the budget | route | `npx vitest run tests/admin-gnet-resend.test.ts` | ❌ W0 | ⬜ pending |
| D-13 / D-14 | COMPLETE sends no CLOSE; Close-trip route validates the total and sends one line equal to it | route + unit | `npx vitest run tests/admin-gnet-close.test.ts tests/gnet-push-engine.test.ts` | ❌ W0 | ⬜ pending |
| D-08 | Re-assign at assigned/en_route/on_location/on_board updates `driver_id` and plans an `update` row; none after a terminal code | route | `npx vitest run tests/admin-assign-gnet.test.ts` | ❌ W0 | ⬜ pending |
| D-09 / D-15 / D-17 / D-03 | Admin read model and markers (failed, awaiting close, closed line, declined by us) | component | `npx vitest run tests/gnet-push-status-block.test.tsx` | ❌ W0 | ⬜ pending |
| Outbox | `gnet.push` key parse/build, label, VPS guard allowlist | unit | `npx vitest run tests/outbox.test.ts tests/infra-vps-isolation-guard.test.ts` | ✅ extend | ⬜ pending |
| Live | Rolled-back smoke of migration 111 (plan/claim/record, decline, backfill) | SQL via Supabase MCP (orchestrator) | smoke script ends in `RAISE EXCEPTION 'SMOKE_OK_111'` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `tests/helpers/gnet-ledger-double.ts` — in-memory plan/claim/record shared by engine, deliver and route tests
- [ ] `tests/gnet-push-engine.test.ts`, `tests/gnet-push-deliver.test.ts`, `tests/gnet-push-alert.test.ts`
- [ ] `tests/admin-gnet-decline.test.ts`, `tests/admin-gnet-close.test.ts`, `tests/admin-gnet-resend.test.ts`
- [ ] `tests/migration-111.test.ts` (comment-stripped text contract, `tests/helpers/latest-migration.ts`)
- [ ] `tests/gnet-push-status-block.test.tsx`
- [ ] Rewrite the claim-filter cases of `tests/gnet-push.test.ts` and the mock shapes in `tests/gnet-status-push.test.ts`
- [ ] Smoke script `97-NN-smoke-111.sql` (no real personal data: `Smoke` / `example.invalid`, phone shapes `+999...`)

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| GNet certification robot scenarios FI-9, FI-10, FI-11, FI-12, FI-18, FI-24 pass | STAT-01, STAT-02, STAT-03, STAT-09 | The robot runs on GNet's side and is started by the owner | Owner runs the Farm In robot against production after deploy; record Pass/Fail per scenario |
| Robot accepts a burst of back-filled codes (step skipped in dispatch) | STAT-01 | GNet behaviour is not documented | Owner-run robot pass that jumps a step; raise the send gap if it fails |
| GNet answer to CANCEL on an assigned-or-later trip | STAT-02 | Documented as refused; the HTTP answer is unknown | Owner-run probe on a `gnettest` trip |
| Migration 111 applied live, rolled-back smoke first | STAT-01 | Executors have no Supabase MCP; the orchestrator applies it | Orchestrator runs the smoke, then applies the migration |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 90s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
