---
phase: "102"
slug: "certification-run-pilot"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-23"
---

# Phase 102 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

Phase 102 changes no product behaviour (D-01). Its autonomous plans (102-01 to 102-07) write documents and one
read-only test; its live plans (102-08 to 102-13) are owner steps recorded in files. So "validation" here means two
things: the documents are true to the source (automated), and each live step has its proof on file (manual, by record).

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (`// @vitest-environment node` in the one test file of this phase) |
| **Config file** | `vitest.config.ts` |
| **Quick run command** | `npx vitest run tests/gnet-certification-procedure.test.ts` |
| **Full suite command** | `npx vitest run` |
| **Estimated runtime** | under 10 seconds for the quick run; about 90 seconds for the full suite; `npx tsc --noEmit` about 7 seconds (base errors in other files of `tests/` only) |

There is no dev server, no database, no GNet request and no e-mail in any autonomous plan. No executor reads `.env*`.
Never use `vitest related` (it crashes here). The shell is bash 3.2 and refuses a pipeline inside `$(...)`: every
verify command of the plans is written without one.

The test reads only durable files: the procedure under `docs/gnet/`, the three owner scripts and the source files that
appendix B names. It reads `.planning/REQUIREMENTS.md` only when that file exists, so it keeps working after the
milestone is archived. The record files in the phase directory are checked by the plans' own grep commands, not by the
test.

---

## Sampling Rate

- **After every task commit:** the quick run command, plus the grep loop of that task
- **After every plan:** the quick run command once more; the orchestrator runs the full suite between plans
- **Before `/gsd-verify-work`:** the full suite at its known base; `npx tsc --noEmit` shows no error in `tests/gnet-certification-procedure.test.ts`
- **Max feedback latency:** 10 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 102-01-T1 | 102-01 | 1 | CERT-03 | T-102-01, T-102-02, T-102-03 | Every quoted label is in the source word for word as text the screen shows (the comments of the source file are taken out before the match, so a hit in a comment fails); sections are found on heading lines only; no price, secret or passenger data in the procedure; every unproven statement about the robot has its number | unit (file reads) + grep | `npx vitest run tests/gnet-certification-procedure.test.ts` and the two grep loops of the task | ❌ W0 | ⬜ pending |
| 102-01-T2 | 102-01 | 1 | CERT-03 | T-102-04, T-102-05 | One order of the live steps; the sender is marked before any run; the purge is a listing only | unit + grep | the quick run command and the task's grep loop | ✅ after T1 | ⬜ pending |
| 102-02-T1 | 102-02 | 2 | CERT-03 | T-102-08 | The gate and the FI-8 record are empty templates; no value is pre-filled | grep | the task's grep loop | ❌ W0 | ⬜ pending |
| 102-02-T2 | 102-02 | 2 | CERT-03 | T-102-06, T-102-07, T-102-09 | The pilot record leaves no place for passenger, partner or price data; the sign-off record asks for GNet's own sentence; the draft carries no secret | grep | the task's two grep commands | ❌ W0 | ⬜ pending |
| 102-03-T1 | 102-03 | 3 | CERT-03 | T-102-10, T-102-11, T-102-13 | The controls of the case are the product's own; no price or phone number is written. S6.1 keeps its machine line after this task, so the test passes on ten of its sixteen markers | unit + grep | the quick run command and the task's grep loop (which also checks that the machine line of S6.1 is still there) | ✅ | ⬜ pending |
| 102-03-T2 | 102-03 | 3 | CERT-03 | T-102-11, T-102-12 | No coordinate is written; what GNet has not confirmed is numbered as an assumption. The machine line of S6.1 is taken out here, and the test then asks for all sixteen markers | unit + grep | the quick run command and the task's grep loop | ✅ | ⬜ pending |
| 102-04-T1 | 102-04 | 4 | CERT-03 | T-102-17 | The partner-request cases are run without moving the trip on its way | unit + grep | the quick run command and the task's grep loop | ✅ | ⬜ pending |
| 102-04-T2 | 102-04 | 4 | CERT-03 | T-102-17 | The decline and the step-skip stay outside the graded cases; FI-30 is stated as a question for GNet | unit + grep | the quick run command and the task's grep loop | ✅ | ⬜ pending |
| 102-04-T3 | 102-04 | 4 | CERT-03 | T-102-14, T-102-15, T-102-16 | Evidence from test reservations only, kept outside the repo; no fix during a run | unit + grep | the quick run command and the task's grep loop | ✅ | ⬜ pending |
| 102-05-T1 | 102-05 | 5 | CERT-03 | T-102-22 | The second sender is marked before its first reservation when possible, else named for the purge | unit + grep | the quick run command and the task's grep loop | ✅ | ⬜ pending |
| 102-05-T2 | 102-05 | 5 | CERT-03 | T-102-18, T-102-20 | The pilot partner is never marked as test; no data of the real trip is written | unit + grep | the quick run command and the task's grep loop | ✅ | ⬜ pending |
| 102-05-T3 | 102-05 | 5 | CERT-03 | T-102-18, T-102-19, T-102-21 | The delete comes after the sign-off, the hold release and the owner's reading of the list | unit + grep | the quick run command and the task's grep loop | ✅ | ⬜ pending |
| 102-06-T1 | 102-06 | 6 | CERT-03 | T-102-25 | No section is left unwritten; every robot check has its step; the first move in a failure is never destructive | unit (new case) + grep + type check | the quick run command, the task's grep loop, the type-check line | ✅ extend | ⬜ pending |
| 102-06-T2 | 102-06 | 6 | CERT-03 | T-102-23 | "Exists" is not "released"; nothing is ticked | grep | the task's grep loop | ❌ W0 | ⬜ pending |
| 102-06-T3 | 102-06 | 6 | CERT-03 | T-102-24, T-102-26 | Nothing is built for a finding | grep | the task's two grep commands | ✅ after T2 | ⬜ pending |
| 102-07-T1 | 102-07 | 7 | CERT-03 | T-102-27, T-102-28, T-102-29 | Choices are labelled provisional; answer lines are empty; no secret on the page | grep | the task's two grep commands | ❌ W0 | ⬜ pending |
| 102-07-T2 | 102-07 | 7 | CERT-03 | T-102-30 | The three documents carry the same assumption and finding numbers | grep + unit | the task's two grep commands and the quick run command | ✅ | ⬜ pending |
| 102-08-T3 | 102-08 | 8 | CERT-03 | T-102-32, T-102-33, T-102-34 | The gate opens only on the hold files' own success lines, with the three position lines at not_run, not_run and off; the owner's answers and reports hold no phone number, address, amount or token | grep (after the live day) | the two grep commands of plan 102-08 Task 3 | live | ⬜ open |
| 102-09-T3 | 102-09 | 9 | CERT-03 | T-102-35, T-102-36, T-102-38 | The newest run block reads graded and nothing ours to fix under the same run number, with its four step-0 lines filled (the position check, the Upstash reading, the switch); no evidence content in the record | grep (after the run) | the two grep commands of plan 102-09 Task 3 | live | ⬜ open |
| 102-10-T3 | 102-10 | 10 | CERT-03 | T-102-41 | FI-8 Pass in the report's own words | grep (after the scenario) | the two grep commands of plan 102-10 Task 3 | live | ⬜ open |
| 102-11-T3 | 102-11 | 11 | CERT-03 | T-102-42, T-102-43 | LV-1 Pass in GNet's words; the partner's test mark off; nothing of the real trip beyond D-15 | grep (after the grade) | the two grep commands of plan 102-11 Task 3 | live | ⬜ open |
| 102-12-T3 | 102-12 | 12 | CERT-03 | T-102-46, T-102-48, T-102-49 | CERT-03 ticked only with the quoted sign-off on file; the purge section still empty; nothing of GNet's e-mail beyond the sentence, who signed and the date in the record | grep (after the sign-off) | the three grep commands of plan 102-12 Task 3 | live | ⬜ open |
| 102-13-T3 | 102-13 | 13 | CERT-03 | T-102-50, T-102-51, T-102-52, T-102-54 | The delete only after the sign-off, the check of the pilot's partner record reading clear and the owner's reading of the list; the put-back line on file; the real data confirmed present | grep + read-only read (after the purge) | the two grep commands of plan 102-13 Task 3 | live | ⬜ open |

Checkpoint tasks (102-08 T1 and T2, 102-09 T1 and T2, 102-10 T1 and T2, 102-11 T1 and T2, 102-12 T1 and T2, 102-13 T1
and T2) are verified by the record check of the task that follows them. Three of them write free text of the owner or
of GNet and run a forbidden-content check of their own right after writing, given in the context block of their plan:
102-08 T1 and T2 (the owner's answers and reports) and 102-12 T2 (GNet's sentence). Step 0 of 102-09 T1 (the position
check, the Upstash reading, the position switch) is checked by 102-09 T3 through the four step-0 lines of the run block.

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

Each "❌ W0" file is created by the first task that lists it:

- [ ] `tests/gnet-certification-procedure.test.ts` (plan 102-01 Task 1, written first and seen failing; pattern: `tests/gnet-farmin-latency-script.test.ts`)
- [ ] `docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md` (plan 102-01 Task 1: the frame; filled by 102-03, 102-04, 102-05, 102-06)
- [ ] `102-ROBOT-RUNS.md` (plan 102-01 Task 1), `102-DEPLOY-GATE.md`, `102-FI8-SECOND-SENDER.md`, `102-PILOT-TRIP.md`, `102-SIGNOFF.md` (plan 102-02)
- [ ] `102-READINESS.md` (plan 102-06), `102-OWNER-ACTIONS.md` (plan 102-07)

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| The owner can follow the procedure without a developer | CERT-03 (criterion 1) | Only he can say so | He reads it before deploy day and during the first run; anything he could not follow goes back as a correction to the procedure |
| Deploy day of Phases 97 to 101 | CERT-03 (precondition) | Production schema changes and a release need the owner's yes | Plan 102-08, through the hold plans 99-11, 100-26, 101-11; proof in their hold files; `102-DEPLOY-GATE.md` reads `gate=open`, with `position_check_a=not_run` and `position_switch=off` |
| The position check, the Upstash reading and the position switch (D-05 step 3) | CERT-03 (FI-17) | The check needs a test reservation that is on its way and the owner's GNet login; the switch is his, in Vercel | Step 0 of plan 102-09, after the gate is open and before any graded case; the four step-0 lines of the run block in `102-ROBOT-RUNS.md` hold a value (done, or skipped by his decision - then FI-17 is recorded per D-10) |
| The robot report has nothing left that is ours to fix | CERT-03 (criterion 2) | The robot runs on GNet's side and the owner starts it | Plan 102-09; `102-ROBOT-RUNS.md` holds a graded run with `ours_to_fix=none` in the same run block |
| FI-8 Pass with the second sender | CERT-03 (criterion 3) | Needs GNet's second test sender | Plan 102-10; `102-FI8-SECOND-SENDER.md` reads `fi8_grade=Pass` |
| LV-1 Pass on a real pilot trip | CERT-03 (criterion 4) | A real trip with a real partner, graded by GNet | Plan 102-11; `102-PILOT-TRIP.md` reads `lv1_grade=Pass` |
| GNet's sign-off recorded; test reservations removed only after it | CERT-03 (criterion 5) | An e-mail from GNet and a delete run by the owner | Plans 102-12 and 102-13; `102-SIGNOFF.md` reads `signoff_recorded=yes`, then its purge section is filled |
| What the robot really does (assumptions RB-01 onwards) | CERT-03 | The repo cannot prove GNet's behaviour | Each assumption is confirmed by the owner on the robot's screen or by GNet's answer, and recorded on the owner page |

---

## Validation Sign-Off

- [ ] Every autonomous task has an automated command
- [ ] The quick run command passes after every task of plans 102-01, 102-03, 102-04, 102-05, 102-06
- [ ] No watch-mode flags; feedback latency under 10 seconds
- [ ] Live steps are recorded as open, never as passed, until their record files say so

**Approval:** pending
