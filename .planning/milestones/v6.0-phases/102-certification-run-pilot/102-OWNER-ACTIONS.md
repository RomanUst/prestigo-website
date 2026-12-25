# Phase 102 — owner actions

Everything Phase 102 (certification run and pilot) needs from you, on one page. You asked for the preparation and were
not consulted, so **every choice on this page is provisional**. Nothing on it is confirmed, sent, answered or done.

Sections: 1 where things stand, 2 choices, 3 your questions, 4 assumptions about the robot, 5 gaps found, 6 your steps,
7 questions for GNet, 8 what the assistant does, 9 what is open.

## 1. Where things stand

**State on 2026-12-23.**

- Nothing of Phases 97 to 101 is released. The work of Phases 97 to 102 is on the local branch `docs/97-context` and is
  not pushed.
- The five migrations (116, 117, 121, 122, 123) are files only. Each of the three hold files says `decision=hold`.
- The check lists of deploy day were not run. The deferred checks of Phases 95 to 98 are open too.
- The e-mail to GNet with ten questions is not sent. The Phase 98 e-mail (waiting fee, FI-13) was sent on 2026-12-20;
  no answer is recorded.
- The second test sender and the pilot were requested on 2026-12-14. No answer from GNet is recorded.

**What exists now** (in the folder `Prestigo-wt-phase97` on your Desktop):

- The run procedure, in Russian, sections S0 to S14: `docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md`.
- Five empty record files in `.planning/phases/102-certification-run-pilot/`: `102-DEPLOY-GATE.md`,
  `102-ROBOT-RUNS.md`, `102-FI8-SECOND-SENDER.md`, `102-PILOT-TRIP.md`, `102-SIGNOFF.md` (with the draft of the
  sign-off request).
- The readiness list with 37 findings: `102-READINESS.md`, in the same folder.

**What you can do today:** read the procedure; confirm or change section 2; answer what you can in section 3; send the
e-mail to GNet with the further questions of section 7; ask GNet again about the second test sender and the pilot.

## 2. Choices awaiting your confirmation (recommended option taken)

### The six choices of the phase

1. **One run procedure, in Russian, in the repo** (D-02)
   - Choice taken (provisional): one document for you, with every screen label quoted in English as on screen.
   - Alternative: a second language version, or a page kept outside the repo.
   - Cost of changing later: low (documents only).
   - Today: the procedure is written. No step of it was tried on the live site.

2. **One robot run right after deploy day, as the progress check** (D-06)
   - Choice taken (provisional): Phases 97 to 101 are released together, so "a run after each phase" is one run. A run is
     repeated only after something changed.
   - Alternative: no progress run; run the robot once, later, when the second sender is ready.
   - Cost of changing later: none before deploy day.
   - Today: no run is recorded.

3. **You ask for the sign-off by e-mail; the repo keeps one quoted sentence** (D-16, D-17)
   - Choice taken (provisional): you send the request to support@grdd.net after FI-8 and LV-1 are graded. The repo
     records the date, who signed, the sentence word for word and where the e-mail is kept. The e-mail stays in your
     mailbox.
   - Alternative: ask another way, or keep a copy of the whole e-mail in the repo.
   - Cost of changing later: low until the request is sent.
   - Today: the draft is in `102-SIGNOFF.md`. Not sent.

4. **The pilot partner is never marked as test and the pilot trip is never removed** (D-13)
   - Choice taken (provisional): a real partner, a real driver and vehicle, a real price and real closing charges.
   - Alternative: treat the pilot as a test. It would leave statistics and the office calendar and real drivers would get
     no notices.
   - Cost of changing later: none before the day. After the trip there is nothing to change.
   - Today: written into section S11 of the procedure. No pilot is opened.

5. **A failed position check leaves FI-17 as a warning, and GNet is asked about it** (D-10)
   - Choice taken (provisional): the run goes on with position sharing off, the record says why, and GNet is asked whether
     the warning blocks the sign-off.
   - Alternative: wait for GNet's answer before the robot run (question Q-14).
   - Cost of changing later: none.
   - Today: the check was not run and position sharing is not released.

6. **CERT-03 is ticked after the sign-off, not after the removal of the test reservations** (D-18)
   - Choice taken (provisional): GNet's recorded sentence closes the requirement.
   - Alternative: tick it only after the test reservations are removed.
   - Cost of changing later: none.
   - Today: CERT-03 is open.

### Choices the planner made

7. **A fifth record file opens the first robot run**
   - Choice taken (provisional): `102-DEPLOY-GATE.md` holds one line that says the gate is open.
   - Alternative: no such file; the assistant judges from the three hold files.
   - Cost of changing later: low.
   - Today: the file exists and reads GATE CLOSED.

8. **A test holds the procedure to the code**
   - Choice taken (provisional): an automatic test fails when the procedure quotes a screen label that is not in the code.
   - Alternative: no test; the document is checked by hand before each run.
   - Cost of changing later: low (delete the test).
   - Today: the test exists and passes.

9. **The corrected close stays out of the graded case "Full lifecycle"** (finding F-06)
   - Choice taken (provisional): "Correct close" is not pressed inside the graded case, until GNet answers whether a
     second CLOSE counts as an update after the end of the trip.
   - Alternative: do it inside the case, as step 5 of section 2 of `98-OWNER-ACTIONS.md` says.
   - Cost of changing later: low (one paragraph of the procedure).
   - Today: the procedure says not to press it. Where the Phase 98 page differs, the procedure wins.

10. **The position check, the Upstash reading and the position switch are step 0 of the robot run** (finding F-03)
    - Choice taken (provisional): after the gate is open and before any graded case. The check uses an open robot
      reservation, or else one robot case started only for it, as a preparation case that is not graded.
    - Alternative: skip the check and switch position sharing on untested.
    - Cost of changing later: none.
    - Today: written into section S4 of the procedure. Not done.

11. **How the evidence hold is released is not chosen for you** (finding F-01, question Q-05)
    - Choice taken (provisional): none. Until you answer Q-05, nothing is released. Recommended: one database change that
      the assistant prepares, shows you with a plain sentence of what it changes and for which senders, and runs only on
      your yes.
    - Alternative: you run it yourself; or a small script is planned and built first.
    - Cost of changing later: none before the day. A release followed by the removal cannot be undone.
    - Today: no hold is released. No screen or script releases one.

12. **A decline and a skipped step are not tried inside a graded case** (finding F-10)
    - Choice taken (provisional): they run on separate robot reservations, after the report of the graded run is
      requested and its id is recorded.
    - Alternative: try them inside a graded case.
    - Cost of changing later: low.
    - Today: written into section S6.6 of the procedure.

13. **The sign-off and the removal are two separate live steps**
    - Choice taken (provisional): plan 102-12 records the sign-off and closes CERT-03; plan 102-13 removes the test
      reservations.
    - Alternative: one plan for both.
    - Cost of changing later: none.
    - Today: both plans are open.

14. **The extra questions for GNet stand on this page**
    - Choice taken (provisional): section 7 of this page; the ten-question draft of Phase 99 is not edited.
    - Alternative: write them into that draft, from number 11 on.
    - Cost of changing later: low.
    - Today: not sent.

### Choices made while the documents were written

15. **The wording of the procedure, of the two e-mail texts and of the record files**
    - Choice taken (provisional): as written, including the order of the steps inside each section.
    - Alternative: you name what to reword.
    - Cost of changing later: low.
    - Today: written. No e-mail is sent.

16. **The office moves a robot trip to "En Route" when the driver's button is still locked** (finding F-13)
    - Choice taken (provisional): "On my way" opens only about two hours plus travel time before the pickup, so the
      procedure has the office set the status "En Route" in the admin.
    - Alternative: wait for a robot reservation with a near pickup.
    - Cost of changing later: low.
    - Today: written into sections S4 and S6.1. Where step A of the Phase 101 position check says to press
      "On my way", the procedure wins.

17. **When no robot reservation is open, the preparation case is "Full lifecycle"**
    - Choice taken (provisional): it is the only case whose robot steps include "en route".
    - Alternative: skip step 0.
    - Cost of changing later: none.
    - Today: written into section S4.

18. **If reading the evidence takes more than two minutes, confirm first and read afterwards**
    - Choice taken (provisional): the robot's step time comes before the evidence.
    - Alternative: read everything first and risk a step that runs out of time.
    - Cost of changing later: low.
    - Today: written into section S6.1.

19. **The driver presses "Accept" only where a notice depends on it**
    - Choice taken (provisional): in the update case, the cancel case and the pilot. Without "Accept" the driver gets no
      notice of a change or a cancel. Not asked in "Full lifecycle".
    - Alternative: ask for it in every case.
    - Cost of changing later: low.
    - Today: written into sections S6.2, S6.3 and S11.

20. **The evidence is kept outside the repo**
    - Choice taken (provisional): a folder on your computer, or the work mailbox. The record only names the place.
    - Alternative: another place you name.
    - Cost of changing later: low.
    - Today: no evidence is collected.

21. **A mistake in a sent close of the pilot is corrected and reported**
    - Choice taken (provisional): use "Correct close" and tell the assistant, although GNet has not said how it counts.
    - Alternative: leave the close as it is and agree the correction with the partner.
    - Cost of changing later: none before the day.
    - Today: written into section S11.

22. **The second sender's partner record is added ahead when its account number is known** (finding F-32)
    - Choice taken (provisional): add it and mark it as test before its first reservation. If the number is not known,
      mark it right after the first reservation.
    - Alternative: never add it ahead, so that the "new partner" mark and e-mail are seen with this sender.
    - Cost of changing later: none before the first reservation.
    - Today: both ways are written into section S9.

23. **A real partner marked as test by mistake: stop first, then switch back**
    - Choice taken (provisional): confirm with the assistant that the record is a real partner, then switch test off, then
      restore its reservations.
    - Alternative: switch it off at once.
    - Cost of changing later: low.
    - Today: written into section S14, cases 8 to 10.

owner_choices=provisional

Set on 2026-12-23 because you asked for the preparation and were not consulted. Reply "confirmed", or "change" with the
item numbers.

## 3. Questions only you can answer

The first live step (plan 102-08) starts by writing your answers here. An answer holds no phone number, no surname, no
e-mail address, no price and no password: first names and platform names are enough.

Deploy day needs Q-03, Q-04 and Q-10. Q-02, Q-06 and Q-07 can wait for GNet. Q-05 and Q-09 are needed only after the
sign-off.

**Q-01.** Do you start each robot case yourself in GNet's dashboard, and is the place "Integration robot >
Certification"? The earlier pages say you do; one note calls the place "GNet Connect > Integration robot".

What the repo says: you ran the robot cases yourself on 2026-12-16 (`95-UAT.md`, test 2), and section 3 of
`99-OWNER-ACTIONS.md` has you start each case. A screenshot of the robot's page before the first run would let the
assistant correct the procedure, because the robot's controls are not known from the repo (finding F-14).

q01=

**Q-02.** Has GNet answered the request of 2026-12-14 for the second test sender and the pilot? If yes: is the second
sender ready, which account number does it use, and how is its scenario started?

With it: does the second sender send an account number of its own at all? Without one its reservations cannot be marked
as test or removed (finding F-30).

q02=

**Q-03.** Which partner records in Admin > GNet > Partners are the robot's? On 2026-12-22 two records held all GNet
reservations (23 and 4); the Phase 100 page calls both the robot's.

Read from the production database on 2026-12-23 (read-only, at the owner's request; no passenger data read):
- `gnettest` (account number `gnettest`): 23 reservations, received 2026-12-14 to 2026-12-18, every GNet reservation
  number starts with `robot-`. This is the robot's record.
- `chauffeurservices` (account number `chauffeurservices`): 4 reservations, all received on 2026-12-11 between 21:31
  and 21:42, plain numeric reservation numbers, vehicle type VAN_MINI_LUXURY, pickups on 2026-12-12 and 2026-12-15, all
  completed; nothing in them says robot or test. This is NOT the robot. Whether it is a real partner or the owner's own
  trial through GNet only the owner knows.
- `GNet - no account` (no account number): 0 reservations.
So earlier pages that call both records "the robot's" are wrong: only `gnettest` is. The owner still answers Q-03 by
saying what `chauffeurservices` is and whether it is ever to be marked as test.

The assistant can read both records, read-only, and show you their names and account numbers to confirm before you switch
anything on (finding F-09).

Owner's answer, 2026-12-24: `chauffeurservices` is a real partner, not the robot. So the robot has exactly one partner
record, `gnettest`. On deploy day only `gnettest` is marked as test sender; `chauffeurservices` is never marked as test,
its hold is never released and its reservations are never on a removal list.

q03=answered 2026-12-24: robot = `gnettest` only; `chauffeurservices` = real partner, never test

**Q-04.** Which two drivers become test drivers, and which two vehicles in Fleet fit the class the robot books? Answer
with the drivers' first names only and the vehicles by make and model - no phone number, no surname, no plate.

During the run you need both the phone and the mailbox of each test driver in your own hands: you make his taps and
read his e-mails yourself. Separate driver records set up for the run are the best. If a test driver has a cabinet, you
sign in to it on that phone before the case. Phone numbers and addresses stay in the admin and are never written here.

Read from production on 2026-12-24 (read-only): the Fleet tab holds no vehicle at all, so the two vehicle cards have to
be created by the owner before the run. Seven driver records exist. The robot's 23 earlier reservations mapped to
Business (9, mostly type SEDAN), Business Van (10) and First Class (4).

q04=answered 2026-12-24: test drivers = Roman and Denis. Vehicles not named by the owner; provisional (assistant's
recommendation, open to change): two Fleet cards of class Business, e.g. two Mercedes E-Class.

Update 2026-12-24, at the owner's request ("create the vehicles that are already in the database"): the assistant
created five Fleet cards in production from the vehicles written on the driver records that have a plate - three
Mercedes-Benz V-Class (Business Van), one E-Class (Business), one S-Class (First Class). All active, no colour, no year.
Two driver records (an E-Class and a V-Class) have no plate, so no card could be made for them. No driver was linked to
a card. This replaces the provisional vehicles above: the only class with two cards is Business Van, so the two test
vehicles are two V-Class cards unless the owner adds a second E-Class.

**Q-05.** How is the evidence hold released after the sign-off (finding F-01): by the assistant on your yes, by you in
the database console, or with a small script planned and built first?

You may also decide to keep the test reservations; then nothing is released. With your answer, say whether the hold is
put back on after the removal: today nothing puts it back and no screen shows it (finding F-31).

q05=

**Q-06.** The pilot: on which platform is the partner (the platform's name only - not the partner company's name, no
contact person), on which day, with which driver (first name only) and which vehicle (make and model)? No phone number
and nothing about the passenger belongs in this answer. (The price is typed by you on the day and is never written in
the repo.)

With it: which vehicle type will the pilot partner book, so that it has a mapping before the day? Check days before that
the pilot driver is not marked as test driver (finding F-34).

q06=

**Q-07.** If GNet opens the pilot before the second sender is ready: wait, as the decided order says, or run the pilot
first?

q07=

**Q-08.** Do you want the optional test calendar for the calendar checks on robot reservations?

q08=

**Q-09.** After the purge, do the CRM, identity and chat records that the old robot bookings created stay as they are
(finding F-11)?

q09=

**Q-10.** On which day is the hold on migrations 116, 117, 121, 122 and 123 lifted?

q10=answered 2026-12-24: "now" - the owner lifted the hold on migrations 116, 117, 121, 122, 123 and on the deploy of the
code of Phases 97-101; apply and deploy started the same day, position sharing stays off.

**Q-11.** Has the ten-question e-mail to GNet been sent? If not, when - and with the further questions of section 7 (nine, numbered 11 to 19; 16 and 17 only if needed)?

The procedure relies on its questions 1 and 4 (what turns "Needs review" into Pass, and in which form the evidence is
wanted) for the update case, the cancel case and the evidence (sections S6.2, S6.3 and S7).

q11=

**Q-12.** Has GNet answered the Phase 98 e-mail of 2026-12-20 (waiting fee code, FI-13)?

q12=

**Q-13.** Is e-mail to support@grdd.net the right way to ask for the sign-off, and who signs at GNet?

A role or a first name is enough.

q13=

**Q-14.** If the position check is refused by GNet, do you accept FI-17 as a warning (the provisional choice), or wait
for GNet's answer before the robot run?

q14=

### Also tell the assistant

Where the evidence folder is (on your computer, or the work mailbox):

evidence_folder=

## 4. What we assume about the robot

The repo does not prove these. The numbers are those of appendix A of the procedure. "The ten" are the questions of the
unsent e-mail; 11 to 19 are the questions of section 7.

- **RB-01** Each robot case grades the checks that section S1 of the procedure lists for it. Confirmed by: the report of
  the first run.
- **RB-02** The robot waits about five minutes at every step of every case. Confirmed by: you, on the robot's screen.
- **RB-03** At which stage of the trip, and how far ahead of the pickup, the robot sends the update and the cancel is not
  known; its trips so far were far more than the hour ahead where we would refuse an update. Confirmed by: question 3 of
  the ten, or you on the robot's screen.
- **RB-04** "Needs review" becomes "Pass" after a person at GNet looks at the evidence. Confirmed by: questions 1 and 4
  of the ten; question 14.
- **RB-05** A report is given on request and gets a new id each time; whether it adds up earlier runs is not known.
  Confirmed by: you, comparing two reports.
- **RB-06** FI-13 clears when GNet sees ASSIGNED on its own, before EN_ROUTE, so we wait at least 30 seconds. Confirmed
  by: question 3 of the Phase 98 e-mail (sent, no answer), or the report.
- **RB-07** The FI-16 warnings clear when the driver change and the vehicle change reach GNet as updates during the trip.
  Confirmed by: the report of the first run.
- **RB-08** FI-17 reads the driver's position while the trip is EN_ROUTE and ON_LOCATION, and needs about five minutes of
  EN_ROUTE. Confirmed by: questions 5 and 6 of the ten.
- **RB-09** How FI-18 is graded for a declined reservation and a skipped step is not known. Confirmed by: the report;
  question 16.
- **RB-10** FI-30 is graded without a robot case; it can be seen only if GNet repeats a new request. Confirmed by: the
  report; question 12.
- **RB-11** CX-1 and CX-3 need nothing from us and stay "Pass" after the sender is marked as test. Confirmed by: the
  report of the first run.
- **RB-12** How the FI-8 scenario is started and which account number the second sender uses is not known. Confirmed by:
  GNet's answer to the request of 2026-12-14; question 13.
- **RB-13** Which checks are among the 14 "not run" of the baseline report, besides FI-8 and LV-1, is not known.
  Confirmed by: you, on the report in GNet's dashboard.
- **RB-14** How GNet opens and grades the pilot, and who names the partner, is not known. Confirmed by: GNet's answer;
  question 15.
- **RB-15** What GNet does when our site answers HTTP 503 is not known. Confirmed by: question 11.
- **RB-16** The robot accepts the 5-second pause after ASSIGNED and several statuses sent quickly one after another.
  Confirmed by: the report.
- **RB-17** "Newly connected partner" means the first reservation from a sender we have not seen before. This is our
  reading. Confirmed by: you, if you know GNet's wording, or question 18.
- **RB-18** How the robot's screen shows a passed, refused or timed-out step, and what it sent, is not known. Confirmed
  by: you, on the first run.
- **RB-19** Whether a second, corrected CLOSE counts as an update after the end of the trip (FI-11) is not known.
  Confirmed by: GNet's answer to the Phase 98 e-mail.
- **RB-20** How long the robot leaves a trip on its way before it expects "on location" is not known. Confirmed by: you,
  on the robot's screen.
- **RB-21** What exactly the robot changes in the update case (date and time, address, or also the vehicle class) is not
  known. Confirmed by: you, on the robot's screen and in the change history of the booking.
- **RB-22** GNet signs off by replying to our e-mail; who signs is not known. Confirmed by: question Q-13; question 19.

You may list the numbers you can already confirm from memory of your run of 2026-12-16.

rb_confirmed=

## 5. Gaps found while writing the procedure

Nothing was built for any of them. The full entries, with options, are in `102-READINESS.md`. Each line says what decides
it. Where no question or choice decides it, the recommended way of the readiness list applies unless you say otherwise
(provisional).

- **F-01** Nothing releases a sender's evidence hold. Decided by: Q-05.
- **F-02** FI-30 has no robot case and no tool of ours. Decided by: question 12 for GNet.
- **F-03** The position check cannot be part of deploy day. Decided by: item 10.
- **F-04** FI-16 needs a second test driver and a second vehicle. Decided by: Q-04.
- **F-05** The robot's step time may not fit FI-17. Recommended: tell the assistant what the robot does in the first run.
- **F-06** The corrected close stays out of the graded case. Decided by: item 9.
- **F-07** Evidence is copied and photographed by hand. Recommended: by hand.
- **F-08** Nine questions for GNet are not in the unsent e-mail (section 7). Decided by: Q-11.
- **F-09** The robot's partner records are not named anywhere. Decided by: Q-03.
- **F-10** Decline and step skip have no robot case. Decided by: item 12; question 16.
- **F-11** The purge leaves CRM, identity and chat records. Decided by: Q-09.
- **F-12** The check lists of Phases 95 to 98 are open too. Recommended: on deploy day run what needs no robot and name
  the rest as open.
- **F-13** "On my way" is locked far ahead of the pickup. Decided by: item 16.
- **F-14** The robot's own controls are not known from the repo. Decided by: Q-01 (a screenshot of the robot's page).
- **F-15** The folder for the three scripts cannot be named. Recommended: the assistant gives you the ready command.
- **F-16** No screen lists the robot reservations still open. Recommended: the assistant reads it, read-only.
- **F-17** The bookings list can hide the booking being looked for. Recommended: choose "All".
- **F-18** The robot's "en route" window is crowded. Recommended: try both changes and FI-17, decide after the report.
- **F-19** No screen of ours shows FI-14. Recommended: read it in the report.
- **F-20** The delivery block has no line for a driver or vehicle update. Recommended: use the exchange log.
- **F-21** A status cannot be moved back. Recommended: leave it and tell the assistant.
- **F-22** Waiting at pickup must be typed in a robot run. Recommended: check the waiting rate before the run and type
  the minutes.
- **F-23** Position entries of the exchange log can be misread. Recommended: say what the hidden value is when you hand
  an entry over.
- **F-24** The Phase 99 owner page quotes old list words. Recommended: follow the procedure.
- **F-25** The driver's notice depends on the robot's clock. Recommended: confirm, assign and accept at once.
- **F-26** An update that changes the vehicle class releases the driver. Recommended: assign again and report it.
- **F-27** The run record has no field for an extra, ungraded case. Recommended: name it among the cases run.
- **F-28** The purge limit of 500 is all or nothing. Recommended: stop and report.
- **F-29** "Two test sender rows" proves nothing for FI-8. Recommended: compare the account numbers.
- **F-30** A sender without an account number cannot be marked as test. Decided by: Q-02; question 13.
- **F-31** The evidence hold stays off after the purge. Decided by: Q-05.
- **F-32** A partner added ahead gets no "New partner" mark or e-mail. Decided by: item 22; question 18.
- **F-33** No admin field shows GNet's reservation number. Recommended: record the transaction id.
- **F-34** The pilot driver may still be marked as test driver. Decided by: Q-06.
- **F-35** The office cannot see the position switch before a trip. Recommended: take it from the run record.
- **F-36** Restoring a wrongly marked partner can be blocked. Recommended: assign nobody on such a booking. If it
  happened and the test driver has not accepted yet, he declines (read from the code, never tried). Once he has
  accepted there is no way out in the admin, and under the current rules the assistant may not change the database for
  it. It is your decision: leave the booking marked as test; or allow one named database change on your yes (a new
  allowed write that you would have to grant explicitly); or have a small admin action built first.
- **F-37** FIXED IN CODE on 2026-12-23 (commit `f0eece44`, not released): a pending GNet booking can no longer be
  cancelled from the list cards, the board or the booking card, and the server refuses the request; it is refused only
  with "Decline reservation", which sends GNet your refusal with a reason. Proven by tests, not seen in a browser. The
  fix ships with deploy day and cannot be released on its own: the live site today has no "Decline reservation"
  button at all (it arrives with the same release), so until deploy day refusing a partner's reservation there still
  reaches GNet as a cancel, as it always has. Nothing for you to decide here.

## 6. Your steps, in order

The order is binding (D-05): a step starts only after the one before it. The steps that need nothing from GNet come
first; the second sender and the pilot wait for GNet, and the phase stays open until they can be graded (D-07). The
assistant writes the record files from what you report; you write nothing into them yourself.

**Where an older page differs from the run procedure, the PROCEDURE wins.** Three cases are known:

- step 5 of section 2 of `98-OWNER-ACTIONS.md` says to press "Correct close" during a robot pass: do not press it in the
  graded case;
- section 3 of `99-OWNER-ACTIONS.md` quotes the list words "Changed by partner" and "Cancelled by partner": the list now
  shows "Partner change" and "Partner cancelled";
- step A of the Phase 101 position check says to press "On my way": when that button is still locked, the office sets
  "En Route".

1. **Deploy day of Phases 97 to 101.** Say yes on that day to the migrations. Before you approve the release, check in
   Vercel (project `prestigo-site`, Settings, Environment Variables) that `GNET_POSITION_SHARING` is not `on`; if it is
   `on`, or you cannot see its value, remove it first. Then say yes to the release, run the timing check and go through
   the check lists with position sharing off.
   - Procedure: S3. Live plan: 102-08. Record: `102-DEPLOY-GATE.md`.
2. **Mark the robot's sender as test and set up the test.** Switch "Test sender" on for the robot's partner records, mark
   two test drivers, have two vehicles ready and run the purge listing, which removes nothing. This is done before any new
   robot run.
   - Procedure: S4, items 1 to 4. Live plan: 102-08. Record: `102-DEPLOY-GATE.md`, which then says the gate is open.
3. **Check the position and switch sharing on.** This is step 0 of the robot run, after the gate is open and before any
   graded case: one test position from your terminal, the Upstash reading, then the switch in Vercel, set by you.
   - Procedure: S4, items 5 and 6. Live plan: 102-09. Record: `102-ROBOT-RUNS.md`.
4. **Run the robot and grade the run.** Start the five cases one at a time, collect the evidence, ask for the report and
   read the verdicts to the assistant.
   - Procedure: S5 to S8. Live plan: 102-09. Record: `102-ROBOT-RUNS.md`.
5. **Clear what is left.** For each item that is not "Pass": a fix planned on its own, redone evidence, or a question
   that you send to GNet. Run the robot again only after something changed.
   - Procedure: S8. Live plan: 102-09. Record: `102-ROBOT-RUNS.md`.
6. **FI-8 with the second test sender**, when GNet has set it up. Give it its own partner record marked as test, start
   the scenario as GNet tells you and read FI-8 in the report.
   - Procedure: S9 and S10. Live plan: 102-10. Record: `102-FI8-SECOND-SENDER.md`.
7. **The pilot trip**, when GNet opens it. A real trip with a real partner: nothing is marked as test and nothing is
   removed.
   - Procedure: S11. Live plan: 102-11. Record: `102-PILOT-TRIP.md`.
8. **Ask for the sign-off.** Send the request to support@grdd.net yourself and give the assistant GNet's one sentence
   word for word.
   - Procedure: S12. Live plan: 102-12. Record: `102-SIGNOFF.md`.
9. **Remove the test reservations**, only after the recorded sign-off, or decide to keep them. Release the hold the way
   you chose in Q-05, read the list, then run the removal yourself.
   - Procedure: S13. Live plan: 102-13. Record: `102-SIGNOFF.md`, section "After the sign-off".

## 7. Nine more questions for GNet

They are numbered 11 to 19: 11 to 15 go now, 18 and 19 can go with them, 16 and 17 are sent only if needed. Add them to
the e-mail of section 1 of `99-OWNER-ACTIONS.md` when you send it. If that e-mail has already gone, send them as a short
follow-up. They carry no price, no password and no passenger data.

> 11. If our Farm In endpoint answers HTTP 503 during an outage on our side, does GNet retry the request, and does the Integration Robot count it against us?
> 12. FI-30 "Lost NEW acknowledgement" reads "Needs review" in report 0494892c-43b5-469e-a06a-87c3073e9e72, and the robot's Farm In list has no case for it. How is this check graded, and what should we send you?
> 13. FI-8: once the second test sender is enabled, how is the account-number scenario started, and which account number will the second sender use, so that we can register it in advance?
> 14. Where do we hand over the evidence for "Needs review" items: in the dashboard, or by e-mail to this address?
> 15. LV-1: how is the pilot trip opened - do you name the partner on another platform or do we propose one - and who grades it?

Four more came out of writing the procedure. 18 and 19 can go with the five above. Send 16 only if the report leaves
FI-18 unclear for a decline or a skipped step, and 17 only if FI-17 is still a warning after a run. If you add questions
to the first e-mail, change the number "ten" in its first sentence in your mail window.

> 16. FI-18 "Expected outcome": the Integration Robot has no case for a reservation we decline or for a skipped step. How is this check graded for those two, and is anything needed from us?
> 17. FI-17 "GPS during the trip" is still a warning in our report. Does this warning block the sign-off of the Farm In direction?
> 18. What do you mean by the "newly connected partner" scenario: the first reservation from a sender whose account number we have not seen before, or something else? Must it be shown on its own, or does the pilot cover it?
> 19. How do you give the sign-off of the Farm In direction: as a reply to our e-mail to this address, or another way, and who signs it (a name or a role)?

extra_gnet_questions=

## 8. What the assistant does and never does (D-19)

**Never:**

- sends a request to GNet or starts the robot;
- sends an e-mail;
- sets a switch or a setting in Vercel;
- runs the purge with its delete flag;
- applies a migration without your yes on that day.

**May:** read production read-only; apply the migrations on your yes; release the code only on your explicit yes (it is a
production release); fill the record files from what you report.

**Two writes that D-19 does not name.** They exist only if you choose the assistant's way in Q-05:

1. releasing the evidence hold of the test senders;
2. putting that hold back on, if the purge listing then shows anything real or anything blocked.

Each is shown to you first, with one plain sentence of what it changes and for which senders by name, and each is run
only on your yes of that moment. Until Q-05 is answered neither exists.

The list under "Правила" at the top of the procedure says what the assistant may do:

> - Помощник может, не спрашивая:
>   - читать данные боевого сайта, ничего не меняя;
>   - записывать в файлы проекта то, что вы ему сообщили.
> - Помощник может в день выпуска и только после вашего "да" в этот день (S3):
>   - применить подготовленные изменения базы;
>   - выпустить код сайта. Исправление после прогона (S8.2) делается отдельным планом и выпускается тоже только после
>     вашего "да".
> - Помощник может перед удалением тестовых заказов, только если вы выбрали этот путь в вопросе Q-05 на странице
>   `102-OWNER-ACTIONS.md`, и только после вашего "да" в ту минуту (S13):
>   - снять защиту доказательств с тестовых отправителей;
>   - вернуть эту защиту.
> - Больше ничего в базе и на боевом сайте помощник не меняет.

## 9. Open until the live days

Each live plan stays open, without a summary, until its step really happened.

- [ ] Your answers to Q-01 to Q-14 (section 3)
- [ ] Your confirmation of the provisional choices (section 2)
- [ ] The ten-question e-mail and the further questions of section 7 (nine; 16 and 17 only if needed) sent to GNet
- [ ] GNet's answers
- [ ] 102-08: deploy day and the test set-up (`102-DEPLOY-GATE.md`)
- [ ] 102-09: step 0, the robot run, its grading and any re-run (`102-ROBOT-RUNS.md`)
- [ ] 102-10: FI-8 with the second test sender (`102-FI8-SECOND-SENDER.md`)
- [ ] 102-11: the pilot trip and LV-1 (`102-PILOT-TRIP.md`)
- [ ] 102-12: the sign-off and CERT-03 (`102-SIGNOFF.md`)
- [ ] 102-13: the removal of the test reservations, or your decision to keep them (`102-SIGNOFF.md`)
