# Phase 102: readiness for the certification run and the pilot

State: 2026-12-23

"Exists" means that the file, screen or script is in the repo on branch `docs/97-context`. It does not mean that it is released or was tried on production. Nothing in this file is marked as done.

The steps themselves are in the run procedure, `docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md`. Section codes (S3 to S14) point into it.

## State on 2026-12-23

- Nothing of Phases 97 to 101 is released. The work of Phases 97 to 102 is on the local branch `docs/97-context`; nothing of it is pushed or merged.
- Migrations 116, 117, 121, 122 and 123 are files only. Each hold file says NOT APPLIED with `decision=hold`: `99-11-LIVE-APPLY.md`, `100-26-LIVE-APPLY.md`, `101-11-LIVE-APPLY.md`.
- Phases 99, 100 and 101 are verified as `human_needed`. The checks of `99-UAT.md` (13 pending), `100-UAT.md` (8 pending) and the phone checks of `101-OWNER-ACTIONS.md` were not run.
- The deferred checks of `95-UAT.md`, `96-UAT.md`, `97-UAT.md` and `98-UAT.md` are open too.
- The e-mail to GNet with ten questions (`99-OWNER-ACTIONS.md` section 1) is not sent. Its line reads `support_email=later`.
- The request for the second test sender and the pilot was e-mailed on 2026-12-14. No answer is recorded in the repo.
- The Phase 98 e-mail (waiting fee code, FI-13) was sent on 2026-12-20. No answer is recorded.
- Production holds two partner records with all GNet reservations (23 and 4). None is marked as test.
- No robot run has been made since the baseline report of 2026-12-14 with the code of Phases 97 to 101.
- The record files are empty: `102-DEPLOY-GATE.md` (GATE CLOSED), `102-ROBOT-RUNS.md`, `102-FI8-SECOND-SENDER.md`, `102-PILOT-TRIP.md`, `102-SIGNOFF.md`.
- The owner page `102-OWNER-ACTIONS.md` is not written yet (plan 102-07).

## Readiness by part of the procedure

| Part | Step | Exists today | Open on 2026-12-23 | Finding |
|---|---|---|---|---|
| S3 deploy day | Apply migrations 116 and 117 | The two migration files; steps and proofs in `99-11-LIVE-APPLY.md` | Migrations not applied; the hold stands (owner) | |
| S3 deploy day | Apply migrations 121 and 122 | The two migration files; steps and proofs in `100-26-LIVE-APPLY.md` | Migrations not applied; the hold stands (owner) | |
| S3 deploy day | Apply migration 123 | The migration file; steps and proofs in `101-11-LIVE-APPLY.md` | Migration not applied; the hold stands (owner) | |
| S3 deploy day | Release the code with position sharing off | The code on `docs/97-context`; release order in `100-26-LIVE-APPLY.md` and `101-11-LIVE-APPLY.md` | Not released; waits for the applies and the owner's yes | |
| S3 deploy day | Timing check | `scripts/gnet-farmin-latency-check.sh` | Not run for this release | |
| S3 deploy day | Check lists | `95-UAT.md`, `96-UAT.md`, `97-UAT.md`, `98-UAT.md`, `98-OWNER-ACTIONS.md` section 3, `99-UAT.md`, `99-OWNER-ACTIONS.md` section 5, `100-UAT.md`, `100-OWNER-ACTIONS.md` section 6, `101-OWNER-ACTIONS.md` sections 6 to 8 | None run for this release; all need the release first | F-10, F-12 |
| S3 deploy day | Gate record | `102-DEPLOY-GATE.md` | GATE CLOSED; every line empty | |
| S4 test set-up, deploy day | Test sender switch | Admin > GNet > Partners > Edit partner > Test sender | Not released; migration 121 not applied; no sender marked | F-09 |
| S4 test set-up, deploy day | Test driver switch, two drivers | Admin > Drivers > driver card > Test driver | Not released; migration 121 not applied; no driver marked; second driver not named | F-04 |
| S4 test set-up, deploy day | Fleet vehicles, two | Admin > Fleet | Not released; vehicles for the run not named | F-04 |
| S4 test set-up, deploy day | Test calendar (optional) | Setting `GOOGLE_CALENDAR_TEST_ID`, described in `100-OWNER-ACTIONS.md` | Not released; not set | |
| S4 test set-up, deploy day | Purge listing, nothing removed | `scripts/gnet-test-purge.sh` | Not run; migration 122 not applied | |
| S4 step 0, after the gate is open | Position check | `scripts/gnet-position-check.sh`; admin > Bookings > status list | Not run; not released; needs a test reservation that is EN_ROUTE; GNet may refuse our login | F-03, F-13 |
| S4 step 0, after the gate is open | Upstash reading | `101-OWNER-ACTIONS.md` section 7 | Not read | F-03 |
| S4 step 0, after the gate is open | Position switch | Setting `GNET_POSITION_SHARING`, set by the owner in Vercel | Off; waits for the position check | F-03, F-35 |
| S5 robot run | General rules and the record | GNet portal (robot); `102-ROBOT-RUNS.md` | Not released; migrations not applied; no run recorded; robot screen known only from old notes | F-14, F-15, F-16 |
| S6.1 robot run | Case Full lifecycle | Admin > Bookings (status list, Driver and vehicle, GNet status delivery, GNet evidence, Close trip); admin > GNet > Exchange log; driver trip screen | Not released; migrations not applied; no run | F-04, F-05, F-06, F-18, F-19, F-20, F-21, F-22 |
| S6.2 robot run | Case Pickup update after confirm | Admin > Bookings (Partner changes, GNet evidence); Exchange log | Not released; migrations not applied; no run; what the robot changes is unknown | F-25, F-26 |
| S6.3 robot run | Case Cancel after confirm | Admin > Bookings (Partner changes, GNet evidence); Exchange log | Not released; migrations not applied; no run | F-17, F-25 |
| S6.4 robot run | Case Past pickup | Admin > GNet > Exchange log; admin > Bookings | Not released; migrations not applied; no run | F-17 |
| S6.5 robot run | Case Unsupported vehicle type | Exchange log; admin > GNet > Vehicle types | Not released; migrations not applied; no run | |
| S6.6 robot run | Checks without a case (FI-18, FI-30, CX-1, CX-3) | The robot's report; Exchange log search | No run; FI-30 and FI-18 (decline, skip) wait for GNet | F-02, F-10, F-27 |
| S7 robot run | Evidence collection | GNet evidence section; Exchange log with Show JSON and Copy JSON | Not released; migrations not applied; the form GNet wants is unknown (waits for GNet) | F-07, F-23 |
| S8 robot run | Grading record and open items | `102-ROBOT-RUNS.md` | Empty; some grades wait for GNet | F-05, F-06, F-08, F-24 |
| S9 second sender | Add the partner ahead | Admin > GNet > Partners > Add partner | Account number not known; waits for GNet | F-30, F-32 |
| S9 second sender | Mark it as test sender | Admin > GNet > Partners > Edit partner > Test sender | Not released; migration 121 not applied; waits for GNet | F-29, F-30 |
| S9 second sender | Scenario and FI-8 grade | GNet portal; `102-FI8-SECOND-SENDER.md` | NOT RUN; how the scenario starts is unknown (waits for GNet) | F-08, F-29 |
| S10 newly connected partner | New partner mark, office e-mail, review | Admin > GNet > Partners; admin > Bookings; office mailbox | Never tried on production (`95-UAT.md`); what GNet means by the words is not recorded (waits for GNet) | F-32 |
| S11 pilot trip | Before the day | Admin > GNet > Partners and Vehicle types; admin > Drivers, Fleet, Pricing | Waits for GNet to open the pilot; not released | F-34, F-35 |
| S11 pilot trip | Confirm with price, assign | Admin > Bookings (Partner price, Assign driver) | Waits for GNet; not released; migrations not applied | |
| S11 pilot trip | Driver steps and positions | Driver trip screen; GNet status delivery | Waits for GNet; not released; migrations not applied; switch off | F-35 |
| S11 pilot trip | Close with real charges | Admin > Bookings > Close trip | Waits for GNet; not released | |
| S11 pilot trip | Record and LV-1 grade | `102-PILOT-TRIP.md` | NOT RUN; who grades is unknown (waits for GNet) | F-08, F-33 |
| S12 sign-off | Draft of the request | English draft in `102-SIGNOFF.md` | Not sent; placeholders empty; waits for FI-8 and LV-1 | |
| S12 sign-off | Sign-off record and CERT-03 | `102-SIGNOFF.md`; `.planning/REQUIREMENTS.md` | NO SIGN-OFF RECORDED; CERT-03 open; waits for GNet | |
| S13 purge | Release of the evidence hold | Nothing: no screen and no script | Waits for the sign-off and the owner's answer (Q-05) | F-01 |
| S13 purge | Pilot record check and listing | `scripts/gnet-test-purge.sh`; a read-only read by the orchestrator | Waits for the sign-off; migration 122 not applied | F-28 |
| S13 purge | Delete | `scripts/gnet-test-purge.sh --delete`, run by the owner | Waits for the sign-off | F-28, F-31 |
| S13 purge | What the delete does not touch | None planned: CRM, identity and chat records stay | Owner's choice, not made | F-11 |
| S14 when something goes wrong | First moves per situation | Section S14 of the procedure | Never tried on production; one case has no way forward in the admin | F-36 |

## What can be done today, before deploy day

- Read the run procedure.
- Answer the owner page when plan 102-07 has written it.
- Send the e-mail to GNet with the questions.
- Name two test drivers and two vehicles on paper.
- Ask GNet again about the second test sender and the pilot.
