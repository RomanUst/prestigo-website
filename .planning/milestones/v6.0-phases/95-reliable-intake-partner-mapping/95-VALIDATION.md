---
phase: "95"
slug: "reliable-intake-partner-mapping"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-14"
---

# Phase 95 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Source: `95-RESEARCH.md` § Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest ^4.1.1 (jsdom default, `globals: true`, alias `@` → repo root) |
| **Config file** | `vitest.config.ts`, setup `tests/setup.ts` |
| **Quick run command** | `npx vitest run tests/gnet-farmin.test.ts tests/gnet-pickup-timezone.test.ts tests/gnet-price-deliver.test.ts` |
| **Full suite command** | `npx vitest run` |
| **Estimated runtime** | quick: a few seconds · full: ~90 seconds |

Other gates: `npx tsc --noEmit` (baseline: 8 old errors in `tests/` only), `npx eslint --quiet <files>`, the `verify` skill.
`vitest related` crashes in this repo — select test files by name instead.

Migration tests are `// @vitest-environment node` text-level contract tests using `tests/helpers/latest-migration.ts`; live behaviour is proven by a rolled-back `*-smoke.sql` that the orchestrator runs through the Supabase MCP (executors have no Supabase access).

---

## Sampling Rate

- **After every task commit:** Run the quick run command, plus `npx tsc --noEmit` when types change
- **After every plan wave:** Run `npx vitest run tests/gnet-*.test.ts tests/admin-gnet-*.test.ts tests/booking-status-service.test.ts tests/outbox-*.test.ts` and eslint on changed files
- **Before `/gsd-verify-work`:** Full suite must be green (except the documented baseline), `verify` skill PASS, migration smoke `SMOKE_OK_*` lines recorded in the summary
- **Max feedback latency:** 90 seconds

---

## Per-Task Verification Map

Task IDs are assigned by the planner; rows are keyed by requirement until plans exist.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| TBD | TBD | TBD | RECV-01 | TBD | Same transactionId twice returns the same reservation number; no `bookings.delete`; no second booking | unit (mock rpc) | `npx vitest run tests/gnet-farmin.test.ts -t "replay"` | ❌ W0 (rewrite) | ⬜ pending |
| TBD | TBD | TBD | RECV-01 | TBD | Intake RPC takes the advisory lock before the select; EXECUTE revoked from PUBLIC, anon, authenticated; `unique_violation` handled | migration text | `npx vitest run tests/gnet-intake-migration.test.ts` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | RECV-01 | TBD | CANCEL after a lost reply finds the booking | unit | `npx vitest run tests/gnet-farmin.test.ts -t "cancel"` | ✅ file, cases ❌ | ⬜ pending |
| TBD | TBD | TBD | RECV-02 | TBD | NEW never calls Google or the pricing config; reply shape unchanged | unit | `npx vitest run tests/gnet-farmin.test.ts -t "no Google"` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | RECV-02 | TBD | QUOTE with a never-resolving fetch answers `success:false` within budget | unit (fake timers) | `npx vitest run tests/gnet-farmin.test.ts -t "quote budget"` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | RECV-02 | TBD | UPDATE does not call Google; existing amounts untouched | unit | `npx vitest run tests/gnet-farmin.test.ts -t "update"` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | RECV-02 | TBD | Deferred price: success, reschedule, fail after the retry cap, skip when an agreed price exists | unit | `npx vitest run tests/gnet-price-deliver.test.ts` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | RECV-02 | — | Outbox key for the price job parses; other keys unaffected | unit | `npx vitest run tests/outbox-*.test.ts` | ✅ file, cases ❌ | ⬜ pending |
| TBD | TBD | TBD | RECV-03 | TBD | Timezone resolution by coordinates, airport code, country, default; invalid input falls back to Europe/Prague | unit (table-driven) | `npx vitest run tests/gnet-pickup-timezone.test.ts` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | RECV-03 | TBD | Pickup time stored as sent; past-at-location refused; future-at-location accepted | unit | `npx vitest run tests/gnet-farmin.test.ts -t "pickup"` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | MAP-01 | TBD | Seed has the 12 current rows with 3 exact; unknown type refused with a reason | migration text + unit | `npx vitest run tests/gnet-vehicle-types.test.ts` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | MAP-01 | TBD | Vehicle-types admin API: 401/403, 400/422, create/update/delete | unit | `npx vitest run tests/admin-gnet-vehicle-types.test.ts` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | MAP-01 | — | Requested/Dispatched line and substitution badge, including operator class change | component | `npx vitest run tests/gnet-booking-vehicle-line.test.tsx` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | MAP-02 | TBD | Unknown account creates one partner and one email; no account lands on the service record; two accounts give two partners | unit | `npx vitest run tests/gnet-farmin.test.ts -t "partner"` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | MAP-02 | TBD | Partners admin API: add ahead of time, mark reviewed, duplicate account → 409 | unit | `npx vitest run tests/admin-gnet-partners.test.ts` | ❌ W0 | ⬜ pending |
| TBD | TBD | TBD | D-16 | TBD | GNet `pending → confirmed` refused without a price; other sources unaffected | unit | `npx vitest run tests/booking-status-service.test.ts tests/status-writers-gate.test.ts` | ✅ files, cases ❌ | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `node_modules` in the worktree (`npm ci`, run by the orchestrator) and `npm install --save-exact @photostructure/tz-lookup@11.8.0` plus `airport-timezone` (`--no-save`), run by the orchestrator in plan 95-14's blocking checkpoint
- [ ] `tests/gnet-pickup-timezone.test.ts` — RECV-03
- [ ] `tests/gnet-price-deliver.test.ts` — RECV-02
- [ ] `tests/gnet-intake-migration.test.ts` — RECV-01
- [ ] `tests/gnet-vehicle-types.test.ts` — MAP-01 (replaces `tests/gnet-vehicle-map.test.ts`)
- [ ] `tests/admin-gnet-partners.test.ts` — MAP-02
- [ ] `tests/admin-gnet-vehicle-types.test.ts` — MAP-01
- [ ] `tests/gnet-booking-vehicle-line.test.tsx` — MAP-01
- [ ] Rewrite the mocks in `tests/gnet-farmin.test.ts` (add `rpc`)
- [ ] Rolled-back smoke SQL per migration, ending with `RAISE EXCEPTION 'SMOKE_OK_…'`

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| First request after a deploy answers in under 3 seconds | RECV-02 | Needs the production Basic Auth secret and a real cold start | Owner runs a timed-call script in the terminal right after a deploy; record the timings |
| Sequential duplicate NEW and two partners against the live schema | RECV-01, MAP-02 | Executors have no Supabase access | Orchestrator runs the rolled-back smoke SQL through the Supabase MCP and records `SMOKE_OK_*` |
| GNet robot checks FI-1, FI-2, FI-3, FI-6, FI-26, FI-27, FI-30 | all | The robot runs on GNet's side | Owner starts the certification robot in the GNet dashboard after deploy |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 90s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
