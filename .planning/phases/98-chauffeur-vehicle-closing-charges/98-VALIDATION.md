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

Filled by the planner (2026-12-19). Task ids are `<plan>-T<n>`. Every task has an automated command; no three consecutive tasks lack one. Checkpoint tasks (98-17-T1/T2, 98-18-T2) are owner/orchestrator actions verified by the evidence-file checks of the task that follows them.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 98-01-T1 | 98-01 | 1 | STAT-05 (D-01, D-05) | T-98-01, T-98-02 | switch-off is one locked transaction, no GNet push, service-role only | migration text | `npx vitest run tests/migration-113.test.ts` | ❌ W0 | ⬜ pending |
| 98-01-T2 | 98-01 | 1 | STAT-05, STAT-06 (D-18, D-27) | — | plate normalised unique, class required, free-minute pair separate | migration text | `npx vitest run tests/migration-113.test.ts` | ❌ W0 | ⬜ pending |
| 98-01-T3 | 98-01 | 1 | STAT-05 | T-98-01 | rolled-back live smoke prepared | file check | `grep -q 'SMOKE_OK_113' .planning/phases/98-chauffeur-vehicle-closing-charges/98-01-smoke-113.sql` | ❌ W0 | ⬜ pending |
| 98-02-T1 | 98-02 | 1 | STAT-06 (D-19, D-21, D-22) | T-98-04, T-98-05, T-98-06 | lines recomputed in SQL; only CLOSE corrections pass a closed exchange | migration text | `npx vitest run tests/migration-114.test.ts tests/migration-111.test.ts tests/migration-112.test.ts` | ❌ W0 | ⬜ pending |
| 98-02-T2 | 98-02 | 1 | STAT-06 (D-21) | T-98-05 | manual resend carve-out inside the window only | migration text | `npx vitest run tests/migration-114.test.ts tests/migration-111.test.ts` | ❌ W0 | ⬜ pending |
| 98-02-T3 | 98-02 | 1 | STAT-06 | T-98-05 | rolled-back live smoke prepared | file check | `grep -q 'SMOKE_OK_114' .planning/phases/98-chauffeur-vehicle-closing-charges/98-02-smoke-114.sql` | ❌ W0 | ⬜ pending |
| 98-03-T1 | 98-03 | 1 | STAT-06 (D-15, D-16) | T-98-07, T-98-08 | server time only, own driver, on board, bad position dropped | migration text | `npx vitest run tests/migration-115.test.ts` | ❌ W0 | ⬜ pending |
| 98-03-T2 | 98-03 | 1 | STAT-06 (D-26) | T-98-09 | erasure nulls mark coordinates | migration text | `npx vitest run tests/migration-115.test.ts tests/migration-109.test.ts tests/erasure-migration.test.ts tests/erasure-payment-pii.test.ts tests/migration-096.test.ts` | ❌ W0 | ⬜ pending |
| 98-04-T1 | 98-04 | 1 | STAT-05 (D-07) | T-98-10 | only documented vehicle keys; no constant colour; class rule | unit | `npx vitest run tests/fleet-rule.test.ts tests/fleet-wire.test.ts tests/gnet-client.test.ts` | ❌ W0 | ⬜ pending |
| 98-04-T2 | 98-04 | 1 | STAT-05 | — | current assignment = newest live row of the booking's driver | unit | `npx vitest run tests/fleet-vehicle.test.ts` | ❌ W0 | ⬜ pending |
| 98-04-T3 | 98-04 | 1 | STAT-06 (D-17, D-18, D-19) | T-98-11 | integer cents; sum(fees) = totalAmount; no zero lines on the wire | unit | `npx vitest run tests/gnet-close-lines.test.ts` | ❌ W0 | ⬜ pending |
| 98-05-T1 | 98-05 | 2 | STAT-04, STAT-05 | T-98-12 | ASSIGNED carries the card phone and the fleet vehicle; no guess | unit | `npx vitest run tests/gnet-push.test.ts` | ✅ extend | ⬜ pending |
| 98-05-T2 | 98-05 | 2 | STAT-06, STAT-04 | T-98-13 | CLOSE from the stored version; ASSIGNED observe gap | unit | `npx vitest run tests/gnet-push-engine.test.ts tests/gnet-push.test.ts` | ✅ extend | ⬜ pending |
| 98-05-T3 | 98-05 | 2 | STAT-06 (D-21), STAT-07 | T-98-13 | ledger double mirrors 114 (window, carve-out) | ledger double | `npx vitest run tests/gnet-push-engine.test.ts tests/gnet-push.test.ts tests/gnet-push-deliver.test.ts tests/gnet-push-alert.test.ts` | ✅ extend | ⬜ pending |
| 98-06-T1 | 98-06 | 2 | STAT-05 (D-03) | T-98-14, T-98-16 | admin-only, strict schema, plate 409 | route | `npx vitest run tests/admin-fleet.test.ts` | ❌ W0 | ⬜ pending |
| 98-06-T2 | 98-06 | 2 | STAT-05 (D-01, D-05) | T-98-14, T-98-15 | class lock, confirm required, preview | route | `npx vitest run tests/admin-fleet.test.ts` | ❌ W0 | ⬜ pending |
| 98-06-T3 | 98-06 | 2 | STAT-07 (D-05) | T-98-15, T-98-17 | release + driver notice, no GNet push, no vehicle in driver email | route | `npx vitest run tests/admin-fleet-deactivate.test.ts tests/admin-fleet.test.ts` | ❌ W0 | ⬜ pending |
| 98-07-T1 | 98-07 | 2 | STAT-04, STAT-05 (D-06, D-07) | T-98-18 | class rule, partner vehicle and phone required (422) | route | `npx vitest run tests/admin-assign-vehicle.test.ts tests/admin-assign-gnet.test.ts tests/admin-assignment.test.ts tests/driver-cabinet-assign-email.test.ts` | ❌ W0 | ⬜ pending |
| 98-07-T2 | 98-07 | 2 | STAT-07 (D-08, D-10, D-11) | T-98-19, T-98-20, T-98-21 | vehicle change in place, update push, office only | route | `npx vitest run tests/admin-vehicle-change.test.ts` | ❌ W0 | ⬜ pending |
| 98-07-T3 | 98-07 | 2 | STAT-05 (D-01, D-02) | T-98-18 | driver card default vehicle validated; free text no longer written | route | `npx vitest run tests/admin-drivers.test.ts tests/admin-assignment.test.ts` | ✅ extend | ⬜ pending |
| 98-08-T1 | 98-08 | 2 | STAT-06 (D-18, D-19, D-24, D-25) | T-98-22, T-98-23 | total never accepted from the client; rate of the booked class | route + unit | `npx vitest run tests/gnet-close-data.test.ts tests/admin-gnet-close.test.ts` | ✅ rewrite | ⬜ pending |
| 98-08-T2 | 98-08 | 2 | STAT-06 (D-21, D-22) | T-98-24, T-98-25 | correction within 30 days; versions with chips | route + unit | `npx vitest run tests/admin-gnet-close-correct.test.ts tests/gnet-booking-info.test.ts tests/admin-gnet-close.test.ts tests/gnet-push-state.test.ts tests/gnet-push-status-block.test.tsx` | ❌ W0 | ⬜ pending |
| 98-08-T3 | 98-08 | 2 | STAT-06 (D-27) | — | free-minute pair 0..240, airport >= city | route | `npx vitest run tests/admin-settings.test.ts` | ✅ extend | ⬜ pending |
| 98-09-T1 | 98-09 | 2 | STAT-06 (D-15, D-16) | T-98-26, T-98-27, T-98-29 | stop mark: server time, bad position dropped, rate limit and identity kept | route | `npx vitest run tests/driver-stop-marks.test.ts tests/driver-trip-step.test.ts tests/driver-trip-progress.test.ts` | ❌ W0 | ⬜ pending |
| 98-09-T2 | 98-09 | 2 | D-16 | T-98-28 | geolocation allowed on `/driver/*` only | unit | `npx vitest run tests/next-config-headers.test.ts` | ✅ extend | ⬜ pending |
| 98-15-T1 | 98-15 | 2 | STAT-05 (D-02) | — | per-ride plate from the ride's vehicle | unit | `npx vitest run tests/driver-cabinet-rides.test.ts tests/driver-cabinet-rides-ui.test.tsx tests/driver-cabinet-offers-ui.test.tsx` | ✅ extend | ⬜ pending |
| 98-15-T2 | 98-15 | 2 | STAT-05 (D-01, D-05) | T-98-40 | You tab default vehicle; released rows excluded from stats | unit | `npx vitest run tests/driver-cabinet-you.test.ts tests/driver-cabinet-you-ui.test.tsx tests/driver-cabinet-rides.test.ts` | ✅ extend | ⬜ pending |
| 98-16-T1 | 98-16 | 2 | STAT-05 (D-02, D-06) | T-98-42 | board shows the car and the No vehicle chip | route + component | `npx vitest run tests/admin-bookings-dispatch.test.ts tests/dispatch-board.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ✅ extend | ⬜ pending |
| 98-16-T2 | 98-16 | 2 | STAT-05 (D-02) | — | list second line; Assigned vehicle cell | component | `npx vitest run tests/booking-detail-panel.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ✅ extend | ⬜ pending |
| 98-16-T3 | 98-16 | 2 | STAT-06 (D-15) | T-98-41 | actual stop times, no coordinates in lists | unit + component | `npx vitest run tests/booking-stops.test.ts tests/trip-route-section.test.tsx tests/admin-bookings-dispatch.test.ts` | ✅ extend | ⬜ pending |
| 98-10-T1 | 98-10 | 3 | STAT-05 (D-03, D-04) | T-98-30 | Fleet section, add vehicle, tokens only | component | `npx vitest run tests/AdminSidebar.test.tsx tests/admin-fleet-page.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ❌ W0 | ⬜ pending |
| 98-10-T2 | 98-10 | 3 | STAT-05 (D-05) | T-98-31 | preview before switch-off, single submit | component | `npx vitest run tests/admin-fleet-page.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ❌ W0 | ⬜ pending |
| 98-10-T3 | 98-10 | 3 | STAT-05 (D-01, D-04) | T-98-30 | default vehicle picker; old text as hint only | component | `npx vitest run tests/admin-driver-cabinet-ui.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ✅ extend | ⬜ pending |
| 98-11-T1 | 98-11 | 3 | STAT-05 (D-06, D-07, D-09) | T-98-32 | picker = server rule (class parity) | component | `npx vitest run tests/assign-driver-dialog.test.tsx tests/DriverAssignmentSection.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ❌ W0 | ⬜ pending |
| 98-11-T2 | 98-11 | 3 | STAT-07 (D-08, D-09) | T-98-33 | vehicle-only change never re-posts the assignment | component | `npx vitest run tests/assign-driver-dialog.test.tsx tests/DriverAssignmentSection.test.tsx` | ❌ W0 | ⬜ pending |
| 98-11-T3 | 98-11 | 3 | STAT-07 | — | change history labels | component | `npx vitest run tests/booking-change-history.test.tsx` | ✅ extend | ⬜ pending |
| 98-12-T1 | 98-12 | 3 | STAT-06 (D-15, D-16, D-19) | T-98-34, T-98-35 | dialog sends base and minutes only; no typed euro | component | `npx vitest run tests/gnet-push-dialogs.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ✅ rewrite | ⬜ pending |
| 98-12-T2 | 98-12 | 3 | STAT-06 (D-21, D-22) | — | versions list, correction window | component | `npx vitest run tests/gnet-push-status-block.test.tsx tests/gnet-push-dialogs.test.tsx tests/gnet-push-marker.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ✅ extend | ⬜ pending |
| 98-12-T3 | 98-12 | 3 | STAT-06 (D-18, D-27) | — | settings card validation | component | `npx vitest run tests/pickup-free-wait-settings.test.tsx tests/no-show-wait-settings.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ❌ W0 | ⬜ pending |
| 98-13-T1 | 98-13 | 3 | STAT-05 (D-02, D-11) | — | trip sheet reads the fleet vehicle | unit + component | `npx vitest run tests/driver-trip.test.ts tests/driver-trip-screen.test.tsx tests/driver-cabinet-ride-detail.test.tsx` | ✅ extend | ⬜ pending |
| 98-13-T2 | 98-13 | 3 | STAT-06 (D-15, D-16) | T-98-36, T-98-37 | stop buttons, position optional, no coordinates shown | component | `npx vitest run tests/stop-marks-ui.test.tsx tests/driver-trip-screen.test.tsx tests/admin-no-hardcoded-colors.test.ts` | ❌ W0 | ⬜ pending |
| 98-13-T3 | 98-13 | 3 | STAT-05, STAT-06 | — | cabinet and token page identical | component | `npx vitest run tests/driver-trip-screen.test.tsx tests/driver-cabinet-ride-detail.test.tsx tests/driver-trip.test.ts` | ✅ extend | ⬜ pending |
| 98-14-T1 | 98-14 | 3 | STAT-05 (D-12, D-23) | T-98-38, T-98-39 | reminder vehicle row escaped; assigned bookings included | route | `npx vitest run tests/cron-reminder-24h.test.ts` | ✅ extend | ⬜ pending |
| 98-14-T2 | 98-14 | 3 | STAT-05 (D-23) | — | 2 h reminder same rules | route | `npx vitest run tests/cron-reminder-2h.test.ts tests/cron-reminder-24h.test.ts` | ✅ extend | ⬜ pending |
| 98-14-T3 | 98-14 | 3 | STAT-05 (D-02) | — | calendar Car line; cancel path without free text | unit | `npx vitest run tests/google-calendar-sync.test.ts tests/payments-cancel-notices.test.ts tests/payments-cancel.test.ts` | ✅ extend | ⬜ pending |
| 98-17-T3 | 98-17 | 3 | STAT-05, STAT-06, STAT-07 (D-28) | T-98-43, T-98-44 | live apply evidence: grants, five smokes | file check + migration text | `npx vitest run tests/migration-113.test.ts tests/migration-114.test.ts tests/migration-115.test.ts tests/migration-111.test.ts tests/migration-112.test.ts` | ❌ W0 | ⬜ pending |
| 98-18-T1 | 98-18 | 4 | STAT-04..07 (D-20) | T-98-45 | owner email and robot procedure written | file check | `grep -q 'support@grdd.net' .planning/phases/98-chauffeur-vehicle-closing-charges/98-OWNER-ACTIONS.md` | ❌ W0 | ⬜ pending |
| 98-18-T3 | 98-18 | 4 | STAT-04..07 | — | deferred checks recorded, none dropped | file check | `grep -q 'Deferred to deploy day' .planning/phases/98-chauffeur-vehicle-closing-charges/98-OWNER-ACTIONS.md` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

Each "❌ W0" file is created by the first task that lists it (tests written first, red, then the code):

- [ ] `tests/fleet-rule.test.ts`, `tests/fleet-wire.test.ts`, `tests/fleet-vehicle.test.ts` — 98-04-T1/T2 (STAT-05 rule and wire shape)
- [ ] `tests/gnet-close-lines.test.ts` — 98-04-T3 (STAT-06 line maths)
- [ ] `tests/admin-assign-vehicle.test.ts`, `tests/admin-vehicle-change.test.ts` — 98-07-T1/T2; `tests/admin-fleet.test.ts`, `tests/admin-fleet-deactivate.test.ts` — 98-06
- [ ] `tests/gnet-close-data.test.ts`, `tests/admin-gnet-close-correct.test.ts` — 98-08
- [ ] `tests/driver-stop-marks.test.ts` — 98-09-T1; `tests/stop-marks-ui.test.tsx` — 98-13-T2
- [ ] `tests/admin-fleet-page.test.tsx` — 98-10; `tests/assign-driver-dialog.test.tsx` — 98-11; `tests/pickup-free-wait-settings.test.tsx` — 98-12
- [ ] `tests/migration-113.test.ts`, `tests/migration-114.test.ts`, `tests/migration-115.test.ts` and the smokes `98-01-smoke-113.sql`, `98-02-smoke-114.sql`, `98-03-smoke-115.sql` — 98-01..98-03 (convention of `97-13-smoke-112.sql`)
- [ ] `tests/helpers/gnet-ledger-double.ts` follows the 114 ledger rules — 98-05-T3

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Robot FI-13, FI-14, FI-15, FI-16 pass | STAT-04..07 | Graded only by the GNet Integration Robot; live GNet calls are owner-run | Owner runs the robot after deploy: assign, wait at least 30 s, then EN_ROUTE; change vehicle mid-trip; close, then send a corrected close |
| Position captured on a real phone | D-16 | Browser geolocation permission cannot be exercised in vitest | Open a trip with stops in the driver cabinet on a phone, mark a stop, check the point in the close dialog |
| Live migration apply and smoke | all | Supabase apply is orchestrator-only with owner go-ahead | Apply, run the smoke file, expect `SMOKE_OK_<n>` |
| Push "vehicle changed" arrives | D-11 | Needs a real push subscription | Change the vehicle of an assigned trip, check the driver's phone |
| Long vehicle label wraps on the sheet and in an email client | D-02, D-12 | Real email clients and phones | Enter a long make/model/colour, open the trip sheet and a reminder email (98-18 checklist) |
| "No vehicle" chip not clipped next to GNet and Substitution | D-06 | Visual check at the narrowest board column | Dispatch board at its narrowest column (98-18 checklist) |
| First fleet entry by hand | D-04 | Office data entry after deploy | Office adds every car in Fleet and sets driver defaults (98-18 checklist) |
| Waiting fee type/code confirmed by GNet | D-20 | External answer from support@grdd.net | Owner sends the 98-OWNER-ACTIONS.md email; change two constants if GNet answers differently |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 30s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
