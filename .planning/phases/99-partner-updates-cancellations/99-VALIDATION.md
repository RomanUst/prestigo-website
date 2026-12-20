---
phase: "99"
slug: "partner-updates-cancellations"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-20"
---

# Phase 99 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (jsdom default, `// @vitest-environment node` per file where needed) |
| **Config file** | `vitest.config.ts` (alias `@`, setup `tests/setup.ts`) |
| **Quick run command** | `npx vitest run tests/gnet-farmin.test.ts tests/migration-116.test.ts tests/gnet-partner-change.test.ts` |
| **Full suite command** | `npx vitest run` |
| **Estimated runtime** | ~90 seconds (full suite); type check `npx tsc --noEmit` ~7 seconds |

---

## Sampling Rate

- **After every task commit:** Run the single test file of the task plus `npx tsc --noEmit`
- **After every plan wave:** Run the quick run command plus `npx vitest run tests/driver-*.test.* tests/admin-gnet-*.test.*`
- **Before `/gsd-verify-work`:** Full suite must be green (compare failures to the base worktree's known failures), then the rolled-back live smoke for migration 116, then the owner's robot pass (`Cancel after confirm`, `Pickup update after confirm`)
- **Max feedback latency:** 90 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| *filled by the planner from the PLAN.md task list* | | | | | | | | | ⬜ pending |

Requirement → test map from research (see `99-RESEARCH.md` § Validation Architecture):

| Requirement | Behavior | Test Type | Automated Command | File Exists |
|-------------|----------|-----------|-------------------|-------------|
| CHG-02 | CANCEL answer comes only from the cancel RPC result: cancelled / replay / refused / finished / not found / 503 | unit (route, rpc mock) | `npx vitest run tests/gnet-farmin.test.ts` | ✅ rewrite, ❌ W0 new cases |
| CHG-02 | Threshold, status table, replay, exchange stamp, lock order, actor/source, grants | migration text contract | `npx vitest run tests/migration-116.test.ts` | ❌ W0 |
| CHG-01 | UPDATE answers: updated / unchanged / refused / closed / 503; no price job when price locked | unit (route) | `npx vitest run tests/gnet-farmin.test.ts` | ✅ extend |
| CHG-01 | Diff, history rows, event row, dry-run rollback, class release | migration text + rolled-back smoke | `npx vitest run tests/migration-116.test.ts` | ❌ W0 |
| CHG-01 | Driver-visible change allowlist; phone-only change triggers nothing | unit | `npx vitest run tests/gnet-partner-change.test.ts` | ❌ W0 |
| CHG-01, CHG-03 | Driver push + email on update / cancel / release | unit | `npx vitest run tests/gnet-partner-notify.test.ts` | ❌ W0 |
| CHG-01 | "Changed by partner" block and Seen action | component + route | `npx vitest run tests/driver-partner-change.test.tsx tests/driver-trip-progress.test.ts` | ✅ / ❌ W0 |
| CHG-01 | Office markers, Reviewed route, history author | component + route | `npx vitest run tests/admin-gnet-partner-review.test.ts tests/booking-change-history.test.tsx` | ❌ W0 |
| CHG-03 | Calendar follows through the existing triggers | migration text + smoke token | `npx vitest run tests/migration-116.test.ts` | ❌ W0 |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `tests/migration-116.test.ts` — text contract (pattern: `tests/migration-115.test.ts`)
- [ ] `tests/gnet-partner-change.test.ts` — pure helpers (reasons, driver-visible allowlist, marker derivation, class-rule parity)
- [ ] `tests/gnet-partner-notify.test.ts` — driver notices
- [ ] `tests/driver-partner-change.test.tsx`, `tests/admin-gnet-partner-review.test.ts`, history component test
- [ ] Rolled-back live smoke SQL for migration 116 (applied by the orchestrator, executors have no Supabase MCP)
- [ ] Rewrite of the 97-05 stamp tests and the direct-update cancel tests in `tests/gnet-farmin.test.ts`

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| GNet robot cases `Cancel after confirm` and `Pickup update after confirm` turn FI-19/20/22/23 to Pass | CHG-01, CHG-02, CHG-03 | The robot runs on GNet's side and the owner confirms each status by hand | Owner runs the robot after deploy and reads the certification page |
| Ops calendar event removed after an accepted partner cancel | CHG-03 | Needs the live Google Calendar | After a robot cancel, check the ops calendar for the booking reference |
| Driver receives the push and the email | CHG-01, CHG-03 | Needs a real device and mailbox | Assign a test driver, send a partner UPDATE and a CANCEL, check both channels |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 90s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
