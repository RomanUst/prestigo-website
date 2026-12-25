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
- The owner page `102-OWNER-ACTIONS.md` is written. No question on it is answered and no choice on it is confirmed.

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
| S5 robot run | General rules and the record | GNet portal (robot); `102-ROBOT-RUNS.md` | Not released; migrations not applied; no run recorded; robot screen known only from old notes | F-14, F-15, F-16, F-37 |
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
| S11 pilot trip | Confirm with price, assign | Admin > Bookings (Partner price, Assign driver) | Waits for GNet; not released; migrations not applied | F-37 |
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
- Answer the questions of the owner page `102-OWNER-ACTIONS.md` and confirm or change its choices.
- Send the e-mail to GNet with the questions.
- Name two test drivers and two vehicles on paper.
- Ask GNet again about the second test sender and the pilot.

## Findings for the owner (D-01)

A finding is a step of the procedure for which there is no tool or screen, or a fact that can stop a live step. None of them is built in this phase, because none is small and read-only (D-01): each waits for the owner's decision on his owner page.

### F-01. Nothing releases a sender's evidence hold

- **What is missing:** no screen and no script releases the evidence hold of a sender. Phase 100 left the release to this phase and built neither.
- **Why it matters:** S13. The purge keeps every reservation of a held sender, so the delete removes nothing until the hold of the test senders is released. Releasing it is the single act that makes reservations deletable.
- **Options:** (a) the orchestrator runs one guarded database change on the owner's yes, with a read-back, and puts the hold back, also only on his yes, if the listing then shows anything real or blocked; (b) the owner runs it himself in the database console; (c) a small owner script is planned and built first.
- **Recommended (provisional):** (a). The orchestrator prepares the change, shows it with one plain sentence of what it changes and for which senders, runs it only on the owner's explicit yes on that day, then reads back and runs the purge listing. This is a recommendation only. D-19 does not list this write among what the orchestrator may do; the way is the owner's open question Q-05, with no default, and nothing is released before he answers.
- **Built in this phase: no**

### F-02. FI-30 has no robot case and no tool of ours

- **What is missing:** no robot case shows a lost NEW acknowledgement, and nothing of ours repeats a NEW.
- **Why it matters:** S6.6 and S7. FI-30 can only be shown if GNet itself repeats a request. It is "Needs review" in the baseline report and can stay so.
- **Options:** ask GNet how it grades FI-30; wait and see the first report; build a repeat tool (not recommended: GNet, not we, has to send the repeat).
- **Recommended (provisional):** ask GNet (with F-08).
- **Built in this phase: no**

### F-03. The position check cannot be part of deploy day

- **What is missing:** a test reservation that is EN_ROUTE before the graded run. Nothing creates one for us.
- **Why it matters:** S4 items 5 and 6. The gate opens with the check not run and position sharing off. The check, the Upstash reading and the switch are step 0 of the robot run (plan 102-09), each with its own line in `102-ROBOT-RUNS.md`.
- **Options:** move an open reservation of the robot's sender to EN_ROUTE; or start one robot case only for this purpose, as a preparation case, not graded.
- **Recommended (provisional):** use an open reservation of the robot's sender if one exists, else a preparation case; in both cases as step 0 of the robot run after the gate is open.
- **Built in this phase: no**

### F-04. FI-16 needs a second test driver and a second vehicle

- **What is missing:** a second driver who can be marked as test, and a second vehicle that the class of the reservation allows. They are not named.
- **Why it matters:** S4 item 2 and S6.1. A test reservation takes only test drivers, so without the second one the driver change cannot be shown.
- **Options:** name a second driver with a phone and a second vehicle; or run without the driver change and accept the FI-16 warning.
- **Recommended (provisional):** the owner names both before deploy day.
- **Built in this phase: no**

### F-05. The robot's step time may not fit FI-17

- **What is missing:** knowledge of how long the robot keeps a trip on its way. FI-17 is said to need about five minutes of EN_ROUTE (RB-08), and the robot is said to allow about five minutes per step (RB-02, RB-20).
- **Why it matters:** S6.1. The warning may stay although everything works.
- **Options:** find out in the first run; ask GNet before it.
- **Recommended (provisional):** the owner reports what the robot does in the first run; ask GNet if FI-17 is not cleared.
- **Built in this phase: no**

### F-06. The corrected close stays out of the graded case

- **What is missing:** GNet's answer on whether a second CLOSE counts as an update after the end of the trip (RB-19).
- **Why it matters:** S6.1 (FI-11). `98-OWNER-ACTIONS.md` section 2 step 5 puts "Correct close" into the robot pass; the procedure says not to press it in the graded case. The older page is not edited. The procedure wins, and the owner page of Phase 102 says so.
- **Options:** keep it out until GNet answers; test it on another test reservation; include it and risk the FI-11 warning.
- **Recommended (provisional):** keep the corrected close out of the graded case until GNet answers.
- **Built in this phase: no**

### F-07. Evidence is copied and photographed by hand

- **What is missing:** an export of the evidence.
- **Why it matters:** S7. One exchange is copied at a time and each screen is photographed by hand. It is slow, and a missed item has to be found again.
- **Options:** do it by hand; build an export later (a deferred idea of the context).
- **Recommended (provisional):** by hand. Decide about an export only if GNet asks for more than the eleven baseline items.
- **Built in this phase: no**

### F-08. Nine questions for GNet are not in the unsent e-mail

- **What is missing:** these are not among the ten questions: what GNet does on an HTTP 503 from our endpoint (RB-15, deferred in `95-UAT.md` to "before certification"); how FI-30 is graded (RB-10); how the FI-8 scenario is started and which account number the second sender uses (RB-12); where evidence is handed over; how the pilot is opened and graded (RB-14). These are questions 11 to 15 of the owner page. Writing the procedure added four more, 16 to 19: how FI-18 is graded for a decline or a skipped step (RB-09); whether an FI-17 warning blocks the sign-off; what "newly connected partner" means (RB-17); how the sign-off is given and by whom (RB-22).
- **Why it matters:** S6.6, S7, S9, S11. Without the answers some steps cannot be planned or graded.
- **Options:** add the questions when the e-mail is sent; send them as a second e-mail; ask only when a step blocks.
- **Recommended (provisional):** add 11 to 15, and 18 and 19, when the e-mail is sent; send 16 and 17 only if the report calls for them. `99-OWNER-ACTIONS.md` is not edited: the added questions stay on the Phase 102 owner page.
- **Built in this phase: no**

### F-09. The robot's partner records are not named anywhere

- **What is missing:** which of the two partner records belong to the robot is not written by name. The Phase 100 page calls both of them the robot's.
- **Why it matters:** S4 item 1, S9, S13. The wrong record marked as test is a real partner treated as a test.
- **Options:** the orchestrator reads both records, read-only, and the owner confirms; the owner reads them on the Partners tab after the release.
- **Recommended (provisional):** the owner confirms the names and account numbers from a read-only read before he switches anything on.
- **Settled 2026-12-24:** read-only read of 2026-12-23 plus the owner's answer to Q-03: the robot has one record, `gnettest` (23 reservations). `chauffeurservices` (4 reservations) is a real partner and is never marked as test. The Phase 100 page was wrong.
- **Built in this phase: no**

### F-10. Decline and step skip have no robot case

- **What is missing:** the robot's list has no case for a decline or for a skipped step (RB-09).
- **Why it matters:** S6.6. The two checks of `97-UAT.md` test 1 stay deploy-day checks on separate robot reservations, and how FI-18 grades them is unknown.
- **Options:** run them after the graded report on separate reservations; skip them; ask GNet how FI-18 is graded.
- **Recommended (provisional):** after the graded report is requested and its id recorded.
- **Built in this phase: no**

### F-11. The purge leaves CRM, identity and chat records

- **What is missing:** the purge does not remove the CRM, identity and chat records that the old robot bookings created. Phase 100 choice 21 names this phase for a clean-up, if the owner wants one.
- **Why it matters:** S13. Test contacts stay in those systems after the bookings are gone.
- **Options:** leave them; clean them by hand or through the erasure flow.
- **Recommended (provisional):** leave those records as they are.
- **Built in this phase: no**

### F-12. The check lists of Phases 95 to 98 are open too

- **What is missing:** the context names only the deploy-day checks of Phases 99 to 101. The deferred checks of `95-UAT.md` and `96-UAT.md` and the lists of `97-UAT.md` and `98-UAT.md` were not run either.
- **Why it matters:** S3. Deploy day is longer than the context suggests.
- **Options:** run all of them on deploy day; run what needs no robot and leave the rest to the robot run.
- **Recommended (provisional):** run what needs no robot on deploy day and name the rest as open in `102-DEPLOY-GATE.md`.
- **Built in this phase: no**

### F-13. "On my way" is locked far ahead of the pickup

- **What is missing:** the driver's "On my way" opens only about 2 hours plus travel time before the pickup. Robot pickups have been 14 hours and more ahead.
- **Why it matters:** S4 item 5 and S6.1. Check A of `101-OWNER-ACTIONS.md` tells the owner to press that button. The procedure gives the office status "En Route" as the other way; the later driver buttons then work.
- **Options:** the office sets "En Route"; wait for a reservation with a near pickup.
- **Recommended (provisional):** the office sets "En Route".
- **Built in this phase: no**

### F-14. The robot's own controls are not known from the repo

- **What is missing:** how a case is started, how the report is requested and what the screen shows (RB-05, RB-18).
- **Why it matters:** S5, S6, S8. The procedure can only describe these steps in plain words.
- **Options:** correct the procedure after the first run; ask the owner for screenshots of the robot's page before it.
- **Recommended (provisional):** the owner sends a screenshot of the robot's page before the first run, and the procedure is corrected from it.
- **Built in this phase: no**

### F-15. The folder for the three scripts cannot be named

- **What is missing:** the procedure holds no local path. Until the branch is released, two of the three scripts are only in the worktree of `docs/97-context`.
- **Why it matters:** S3, S4, S13. A script started in the wrong folder is not found, or is an older one.
- **Options:** the assistant gives the ready command with the folder on the day; after the release the owner updates his main checkout.
- **Recommended (provisional):** the assistant gives the ready command on the day.
- **Built in this phase: no**

### F-16. No screen lists the robot reservations still open

- **What is missing:** a view of the open reservations of the robot's sender that can still be moved to EN_ROUTE.
- **Why it matters:** S4 item 5 (step 0).
- **Options:** the orchestrator reads it, read-only; the owner looks through "Bookings" with "All" and "With test".
- **Recommended (provisional):** the orchestrator reads it, read-only.
- **Built in this phase: no**

### F-17. The bookings list can hide the booking being looked for

- **What is missing:** with the period "Future" the list does not show a cancelled booking or a pickup in the past.
- **Why it matters:** S6.3, S6.4, S6.5. "No booking" or "not cancelled" can be read wrongly.
- **Options:** choose "All" (the procedure says so in each such step); change the list's default (a product change).
- **Recommended (provisional):** choose "All".
- **Built in this phase: no**

### F-18. The robot's "en route" window is crowded

- **What is missing:** time. Two FI-16 changes (vehicle, then driver with a new trip link) and about five minutes for FI-17 fall into one robot step (RB-20). See also F-05.
- **Why it matters:** S6.1. FI-16 or FI-17 can be missed in one run.
- **Options:** make both changes at the start of the window and open the second driver's link on the same phone; give up one of the two in the first run.
- **Recommended (provisional):** try both as S6.1 says; decide after the report.
- **Built in this phase: no**

### F-19. No screen of ours shows FI-14

- **What is missing:** the vehicle detail that GNet received is read only in the robot's report.
- **Why it matters:** S6.1. The owner cannot check it during the run.
- **Options:** read the report; read the sent body of the ASSIGNED status in the exchange log.
- **Recommended (provisional):** read the report, and the exchange log if it is not "Pass".
- **Built in this phase: no**

### F-20. The delivery block has no line for a driver or vehicle update

- **What is missing:** "GNet status delivery" shows no line for an update, and its time is to the minute only.
- **Why it matters:** S6.1 and S7 (FI-16). The proof is the "Details update" row of the exchange log.
- **Options:** use the exchange log; add a line to the block (a product change).
- **Recommended (provisional):** use the exchange log.
- **Built in this phase: no**

### F-21. A status cannot be moved back

- **What is missing:** the admin has forward status moves only.
- **Why it matters:** S6.1 and S11. A status pressed by mistake stays, and GNet has already received it.
- **Options:** leave it as it is and report it; repeat the robot case. For the pilot, tell the partner.
- **Recommended (provisional):** leave it, tell the orchestrator, and decide after the report.
- **Built in this phase: no**

### F-22. Waiting at pickup must be typed in a robot run

- **What is missing:** in a robot run the trip is on board long before the scheduled pickup, so the waiting minutes are prefilled with zero. If no waiting rate is set in Pricing, no waiting line is possible.
- **Why it matters:** S6.1 (FI-15) and the close of S11.
- **Options:** the owner types the minutes; set the waiting rate for the class before the run.
- **Recommended (provisional):** both: check the rate before the run and type the minutes.
- **Built in this phase: no**

### F-23. Position entries of the exchange log can be misread

- **What is missing:** the coordinates show as `[redacted]`, and the screen explains that marker as "a value that looked like a credential". The log also stores only the first accepted and the first refused position of each driver, not every send.
- **Why it matters:** S7 (FI-17). A reviewer at GNet could read it as a password sent in a position, or as one send only.
- **Options:** say it in the covering text when the entry is handed over; change the wording of the screen (a product change).
- **Recommended (provisional):** say it in the covering text. The count in the position line shows the repeated sends.
- **Built in this phase: no**

### F-24. The Phase 99 owner page quotes old list words

- **What is missing:** section 3 of `99-OWNER-ACTIONS.md` says the list shows "Changed by partner" and "Cancelled by partner". The list chips now read "Partner change" and "Partner cancelled".
- **Why it matters:** S6.2, S6.3, S8. The owner could look for words that are not there.
- **Options:** follow the procedure, which follows the screen.
- **Recommended (provisional):** follow the procedure; the old page is not edited.
- **Built in this phase: no**

### F-25. The driver's notice depends on the robot's clock

- **What is missing:** the robot's timing of the update and the cancel is unknown (RB-02, RB-03). If it sends them before the driver has accepted, the driver gets no notice.
- **Why it matters:** S6.2, S6.3. The notice checks may not be possible in a run. They are not robot checks.
- **Options:** confirm, assign and accept at once; run the case again only for the notice (not recommended).
- **Recommended (provisional):** do the three at once and record if the notice could not be seen.
- **Built in this phase: no**

### F-26. An update that changes the vehicle class releases the driver

- **What is missing:** the procedure does not walk this branch; no robot case is known to do it (RB-21).
- **Why it matters:** S6.2 and S11. The driver would disappear from the trip and the office would have to assign again.
- **Options:** assign again as in S6.1; add the branch to the procedure if the first run shows it.
- **Recommended (provisional):** assign again and report it.
- **Built in this phase: no**

### F-27. The run record has no field for an extra, ungraded case

- **What is missing:** a line in `102-ROBOT-RUNS.md` for a case or a check outside the graded ones.
- **Why it matters:** S6.6. The extra reservations of the decline and step-skip checks could be taken for graded cases.
- **Options:** write them into `run_1_cases_run=` and mark them as not graded; add a field.
- **Recommended (provisional):** use `run_1_cases_run=`, as the procedure says.
- **Built in this phase: no**

### F-28. The purge limit of 500 is all or nothing

- **What is missing:** above 500 removable reservations the database blocks the whole run (`too_many`). No script or screen splits the set.
- **Why it matters:** S13. Running it again does not help. Today there are far fewer reservations.
- **Options:** stop and report to the owner; change the limit or add batches (a migration and a plan of its own).
- **Recommended (provisional):** stop and report.
- **Built in this phase: no**

### F-29. "Two test sender rows" proves nothing for FI-8

- **What is missing:** a single sign that the second sender landed on its own record. The robot already has two partner records.
- **Why it matters:** S9. The proof is a row whose account number differs from every robot row.
- **Options:** compare the account numbers, as S9 says.
- **Recommended (provisional):** compare the account numbers.
- **Corrected 2026-12-24:** the robot has one partner record (`gnettest`), not two; the second record is a real partner (Q-03). The proof is unchanged: a test-sender row whose account number is not `gnettest`.
- **Built in this phase: no**

### F-30. A sender without an account number cannot be marked as test

- **What is missing:** its reservations land on the service record, which cannot be a test sender, and the purge does not list them.
- **Why it matters:** S9 and S13. Such a reservation is treated as real and cannot be removed the normal way.
- **Options:** ask GNet whether the second sender sends its own account number before the scenario; if it sends none, do not run the scenario.
- **Recommended (provisional):** ask GNet first (with F-08).
- **Built in this phase: no**

### F-31. The evidence hold stays off after the purge

- **What is missing:** nothing puts the hold back, and no screen shows whether a sender is held.
- **Why it matters:** S13. Later reservations of a released test sender are removable at once.
- **Options:** leave it off; put it back after the purge the same way it was released.
- **Recommended (provisional):** the owner decides together with Q-05.
- **Built in this phase: no**

### F-32. A partner added ahead gets no "New partner" mark or e-mail

- **What is missing:** the mark and the office e-mail come only when an unknown sender creates its own record.
- **Why it matters:** S9 and S10. The "newly connected partner" scenario is then seen only with the pilot partner, and not at all if that partner's record already exists.
- **Options:** do not add the second sender ahead (then mark it as test right after its first reservation); or add it ahead and see the scenario with the pilot partner.
- **Recommended (provisional):** add it ahead if the account number is known: a reservation that counts as real for some minutes is the larger risk. The owner or GNet tells us whether the scenario must be shown on its own.
- **Built in this phase: no**

### F-33. No admin field shows GNet's reservation number

- **What is missing:** only the raw exchange body holds it.
- **Why it matters:** S11 and S13. The pilot record needs an id. The procedure has the owner take the value of the column "Transaction ID".
- **Options:** record the transaction id; show the reservation number (a product change).
- **Recommended (provisional):** record the transaction id.
- **Built in this phase: no**

### F-34. The pilot driver may still be marked as test driver

- **What is missing:** a driver used in the robot run keeps the mark. It cannot be switched off while he holds a live TEST reservation, for example an unfinished preparation case.
- **Why it matters:** S11. A real trip does not take a test driver.
- **Options:** use another driver; reassign or finish his test reservations and switch the mark off before the day.
- **Recommended (provisional):** the owner names the pilot driver and checks the mark days before the trip.
- **Built in this phase: no**

### F-35. The office cannot see the position switch before a trip

- **What is missing:** no admin screen shows whether position sharing is on. The driver sees it in the "On my way" dialog.
- **Why it matters:** S4 item 6 and S11. The owner cannot brief the driver from the screen.
- **Options:** take it from the record (`run_1_step0_position_switch=`, `position_sharing_during_pilot=`); add an indicator (a product change).
- **Recommended (provisional):** take it from the record.
- **Built in this phase: no**

### F-36. Restoring a wrongly marked partner can be blocked

- **What is missing:** if a test driver was assigned to a real partner's booking while the partner was marked as test, the restore refuses ("Change the driver first"). The admin offers only test drivers for a TEST booking and has no control that removes an assignment. Found while S14 was written, from migration 121 and the assignment screens; it was not tried on a database.
- **Why it matters:** S14 cases 8 to 10. The partner's reservations stay marked as test.
- **Options:** while the test driver has not accepted, he declines the offer and the restore can be run again (read from the code, never tried). Once he has accepted there is no way out in the admin, and the assistant may not change the database for it under the current rules. The owner then decides between: (a) leave the booking marked as test (it stays out of statistics and the office calendar, real drivers get no notices about it, and with the partner's test switch off the removal does not list it); (b) allow one named database change on his yes, which would be a NEW allowed write that he must grant explicitly; (c) have a small admin action built first, as a plan of its own.
- **Recommended (provisional):** assign nobody on a wrongly marked partner's booking (S14 case 8). If it happened, the driver declines if he still can; if he has accepted, nothing is changed until the owner has decided.
- **Built in this phase: no**

### F-37. A pending GNet booking can be cancelled from the list cards and the board

The server lets this wrong move through: a pending GNet booking is cancelled and GNet is sent CANCEL. Found by the first pass over the procedure review and then read through to the server; it was not tried.

- **What the code does:**
  - The list cards on a narrow screen (a phone) offer "Cancelled" on a pending GNet booking: their buttons come from the plain transition list (`components/admin/BookingsTable.tsx`, mobile cards). The booking card filters that option out (`components/admin/BookingDetailPanel.tsx`).
  - One tap sends it, with no dialog: a GNet booking has no money, so the move is direct (`components/admin/bookingMoves.ts`).
  - `PATCH /api/admin/bookings` refuses "cancelled" only for a booking with a card or a payment. The status service allows pending to cancelled and has no partner check for it (`lib/booking-status-service.ts`); the push plan accepts CANCEL for a cancelled booking (`gnet_push_plan`, migration 112).
  - The board's "Move to" offers it too. There the cancel dialog opens first and advises "Decline reservation"; if it is confirmed, the cancel route also lets it through and sends CANCEL (`lib/payments/cancel.ts`).
  - GNet gets CANCEL, not REJECT: no reason travels with it and the booking is not marked "Declined by us". A status cannot be moved back (F-21). What GNet does with a CANCEL for a reservation that was never confirmed is not known.
- **Why it matters:** S5, S6 and S11. In a robot run one slip spoils the case. In the pilot it is a real cancel sent to a real partner.
- **Options:** (a) hide "Cancelled" for a pending GNet booking on the list cards and the board, as the booking card does (screens only; a tab opened earlier can still send it); (b) the server refuses "cancelled" for a pending partner booking in both admin routes and points to "Decline reservation"; (c) change nothing and work from the booking card only.
- **Recommended (provisional):** (c) until something is built: in a run and in the pilot refuse only with "Decline reservation" on the booking card, and never use the status buttons on the list cards or "Move to" on a pending GNet booking. What closes the finding is (a) together with (b), with tests: a small product change planned on its own, before the pilot.
- **Built in this phase: yes, on the owner's word of 2026-12-23 ("fix the bug"), as commit `f0eece44` on `docs/97-context`: options (a) and (b) together.**
  - The status service refuses pending to cancelled for a partner booking before the write and any side effect, so `PATCH /api/admin/bookings` and the cancel route both answer 422; the cancel service refuses it before it reads or writes anything.
  - `planMove` rejects the move on every surface, and the booking card, the list cards and the board card read one helper (`uiTransitionsFor` in `lib/booking-transitions.ts`), so "Cancelled" is not offered for a pending partner booking anywhere.
  - The decline route and the partner's own cancel are unchanged (they use their own database functions).
  - Proven by tests only (`tests/booking-status-service.test.ts`, `tests/payments-cancel.test.ts`, `tests/booking-moves.test.ts`); not looked at in a browser (the admin sign-in does not work on localhost) and NOT released: it ships with the code of deploy day.
  - **The live site today works the old way, and this fix cannot be released on its own:** on `origin/main` the booking card, the list cards and the board card all offer "Cancelled" for a pending GNet booking, the server has no partner check, and there is no "Decline reservation" button at all (it arrives with the code of Phase 97, which is not released). Until deploy day, refusing a partner's reservation on the live site still reaches GNet as CANCEL. Nothing about that changed in this phase; it ends on deploy day, when the decline button and this refusal ship together.

### Gaps of the plan summaries that have no number of their own

- S4 item 5 had the driver press "Accept", which is not needed: corrected in the procedure.
- S6.1 did not tell the owner to take the two pictures that cannot be taken later: added to the procedure.
- The corrected close of the Phase 98 page: F-06. FI-30 cannot be shown on demand: F-02.
- "Reload evidence" re-reads only the lower part of the evidence section: the procedure says to reload the page for the other items.
- The pilot table's cell "Delivered to GNet" for the row "reservation received": `102-PILOT-TRIP.md` says what it holds.
