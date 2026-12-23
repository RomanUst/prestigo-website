# Phase 99 — owner actions

Everything the phase still needs from the owner, from GNet or from real devices. Nothing here can be done by tests.

**State on 2026-12-22:** migrations 116 and 117 are **not** applied (decision=hold, see `99-11-LIVE-APPLY.md`) and the
Phase 99 code is not deployed. Every robot step and every device check below is **after 116, 117 and the code are
live**. Only the email in section 1 can be sent today.

## 1. Email to GNet support

Send from the business mailbox to **support@grdd.net**.

**Subject:** FI-17, FI-20 / FI-23 and the reply to a refused UPDATE

> Hello,
>
> We are preparing the Farm In certification for Prestigo (baseline robot report
> 0494892c-43b5-469e-a06a-87c3073e9e72) and have ten questions.
>
> 1. In that report FI-20 "UPDATE applied" and FI-23 "Cancel answer matches dispatch" show "Needs review". What exactly
>    do these two checks look at, and what turns "Needs review" into Pass?
> 2. For a confirmed trip we will refuse an UPDATE from 1 hour before the pickup, or once the driver has left. We answer
>    `success: false` with a reason, the same way as for a refused CANCEL. What does GNet then do with the trip, and is
>    this the reply you expect?
> 3. At which trip stage, and how far ahead of the pickup, does the Integration Robot send UPDATE and CANCEL?
> 4. What turns "Needs review" into Pass for FI-3, FI-4, FI-5, FI-6, FI-7, FI-20 and FI-23, and does the reviewer want the request, answer and callback JSON, screenshots, or both?
> 5. What does the robot check FI-17 "GPS during the trip" read, in which statuses and how often, does the position have to change, and what turns the warning into Pass?
> 6. We plan to report the chauffeur's position from EN_ROUTE until PASSENGER_ON_BOARD. Does FI-17, or do requesters, expect positions until the drop-off?
> 7. Is the limit of one saveGPScache call per second counted per reservation, per login or per company, and what does the service answer when it is exceeded?
> 8. Our server signs in with the Core login and sends the legacy token. Is that token accepted by saveGPScache for our reservations when the user does not have the GATEWAY role?
> 9. Does the optional status field of saveGPScache change the reservation's status or create a status event, or is it only stored with the position?
> 10. What does saveGPScache answer for a reservation that is not EN_ROUTE yet, is cancelled or is closed?
>
> Thank you,
> Prestigo

The email carries no price, no credential and no passenger data.

support_email=later

**Provisional.** Set by the orchestrator on 2026-12-22, on the owner's instruction to proceed with recommended options;
the owner can change it. The email has **not** been sent: the owner sends it when he reviews this file, then changes the
line above to `sent`.

## 2. Robot lead time (verified 2026-12-20)

Read on production by the orchestrator while the phase was planned (read-only query, no passenger columns): all 27
existing GNet bookings had a pickup lead time of about 14 h to 24 h, about 3.5 days, or 413 days. **None was under
1 h 15 min.**

So the 1-hour / driver-left rule (D-01, D-02, D-06) stands as decided and does not block the robot's "Cancel after
confirm" and "Pickup update after confirm" cases. This describes past robot bookings; GNet has not stated it as a
promise (question 3 of the email).

## 3. Robot pass FI-19, FI-20, FI-22, FI-23, FI-24

Run only after the **Deploy order** in `99-11-LIVE-APPLY.md` is complete (116, then 117, then the code the same day).
Work on `gnettest` robot bookings only. Robot bookings stay in production until certification passes (milestone rule):
never delete them.

Before the pass: at least one active vehicle in **Fleet** for the class the robot books, and a test driver with a phone
number whose default vehicle is that car. Use a test driver whose phone and mailbox you can see. The robot is in the
GNet dashboard under **Integration robot > Certification**; it allows about 5 minutes per step, so have the admin open.

### Pickup update after confirm (FI-19, FI-20)

1. Start the case. Open the new `gnettest` booking in the admin and confirm it with a price.
2. Press **Assign driver**, pick the test driver, and accept the trip as that driver. A driver who has not accepted gets
   no change notice.
3. Leave the trip as it is and let the robot send the UPDATE.
4. In the bookings list the booking shows **Changed by partner**. In the booking view, **Change history** has rows by
   **Partner (GNet)** with the old and new values. The new pickup matches what the robot sent.
5. In the robot report, note the result of FI-19 and FI-20.

FI-19=
FI-20=

### Cancel after confirm (FI-22, FI-23, FI-24)

1. Start the case. Confirm the new booking with a price.
2. Assign the test driver and accept the trip as that driver.
3. Do not move the trip to En route. Let the robot send the CANCEL.
4. Check, in this order:
   - the answer in the robot report (FI-22);
   - the booking status is Cancelled and the list shows **Cancelled by partner** with the time (FI-23);
   - the driver received the "Trip cancelled" push and email, and the office received "Cancelled by partner";
   - the event is gone from the ops calendar;
     (Since Phase 100 a test reservation is never in the office calendar: once the sender is marked "Test sender", do
     this in the optional test calendar (`GOOGLE_CALENDAR_TEST_ID`) or on a real partner booking; the same applies to
     checks 6 and 7 of section 5 and to the two calendar items under "Deferred to deploy day".)
   - after the cancel nothing more is sent to GNet for this booking: the GNet block of the booking shows no new status
     (FI-24).
5. Note the results. If FI-20 or FI-23 still shows "Needs review", send the new report id to GNet support with question 1.

FI-22=
FI-23=
FI-24=

## 4. Reminder after a partner time change

The driver's 2-hour reminder is scheduled once, when the booking is confirmed, for the pickup time at that moment. If the
partner later moves the pickup, the reminder still fires 2 hours before the **old** time (with the new time in its text),
and no reminder is scheduled for the new time (RESEARCH Pitfall 10).

- **keep** — leave it as it is; the driver still gets the "Trip changed" push and email when the partner moves the time.
- **follow_up** — re-schedule the reminder when a partner time change is accepted, as a small separate change after this
  phase. Not built in Phase 99.

reminder_decision=follow_up

**Provisional, awaiting owner confirmation.** Set by the orchestrator on 2026-12-22, on the owner's instruction to
proceed with recommended options; the owner can change it to `keep`. Reason for the recommendation: a reminder at the
wrong time to a driver is a real operational risk, and the fix is a small re-schedule outside this phase.

## 5. Deploy-day checks

All of these are after 116, 117 and the code are live. The apply-day steps themselves are in `99-11-LIVE-APPLY.md`.

To produce a refused request on purpose: run the robot case once more on a new booking (after the graded pass) and move
the trip to En route before the robot sends its UPDATE or CANCEL.

| # | Check | Why | Owner | Result |
|---|-------|-----|-------|--------|
| 1 | Right after the deploy, open the bookings list and the dispatch board on real data | The new partner events query has only run against a test double | Owner | |
| 2 | "Trip changed" push and email arrive on a real phone and mailbox; the new details are right and there is no passenger data | Needs a real push subscription and a real mailbox (CHG-01) | Owner with a driver phone | |
| 3 | "Changed by partner" email arrives at the office | Sent once, with no retry | Owner | |
| 4 | "Trip cancelled" push and email arrive; the wording says the partner cancelled | Needs a real phone and mailbox (CHG-03) | Owner with a driver phone | |
| 5 | "Seen" pressed on the trip link sheet and, after a second update, in the driver cabinet; each press clears the office "Driver has not seen the change" mark | Never seen on a real phone (D-13) | Owner with a driver phone | |
| 6 | The ops calendar event shows the new details after a partner change. Since Phase 100 a test reservation is never in the office calendar: once the sender is marked "Test sender", do this in the optional test calendar (`GOOGLE_CALENDAR_TEST_ID`) or on a real partner booking. | The calendar follows through a database trigger that no test runs (CHG-03) | Owner | |
| 7 | The ops calendar event is removed after a partner cancel. Since Phase 100 a test reservation is never in the office calendar: once the sender is marked "Test sender", do this in the optional test calendar (`GOOGLE_CALENDAR_TEST_ID`) or on a real partner booking. | Same trigger; no application code removes the event (CHG-03) | Owner | |
| 8 | A refused CANCEL sends the urgent email to the office, and the booking is unchanged | Sent once, with no retry (D-05) | Owner | |
| 9 | A refused UPDATE sends "Partner asked for a change, refused" to the office, and nothing on the booking changed | The refusal has never run against a database (D-06, D-07) | Owner | |
| 10 | A partner UPDATE that changes the vehicle class releases the driver: "Trip removed" push and email, trip back to confirmed (D-09) | Needs a real driver. No robot case is known to change the class; leave blank if it cannot be produced | Owner | |
| 11 | Partner chips: the short labels wrap inside the status column at 1280px and on the narrowest board column, and a refused partner cancel shows its time under the chip | The layout is checked by style tests only; it has not been seen in a browser | Owner | |
| 12 | **Reviewed** on a partner booking clears the marks, and Change history gets a "Partner changes reviewed" row | First real run of the route | Owner | |
| 13 | Change history of a partner booking opens, names "Partner (GNet)" and shows field names as words | It reads a column that migration 116 adds | Owner | |
| 14 | A partner UPDATE on a trip in progress whose pickup time has passed is answered with the "Change refused" reason and is marked for the office | The database now decides this before "Pickup time is in the past"; it has never run (99-20, 99-15) | Owner | |
| 15 | A partner UPDATE that needs a price shows its price job in Admin > Outbox right away | The database now queues the job itself; it has never run (99-14, 99-15) | Owner | |
| 16 | After the apply, the price job of a confirmed partner booking writes no price | The price lock after confirmation has only run against text tests and test doubles (99-14, 99-15) | Owner | |

## Deferred to deploy day

Nothing below is passed. Each item is a human check that cannot run before migrations 116 and 117 and the Phase 99 code
are live. A failure in any of them is a defect of this phase. While 116 and 117 are not applied, a SQL defect is fixed in
those two files; after the apply it goes into a new migration.

- [ ] Robot pass FI-19, FI-20, FI-22, FI-23, FI-24 (section 3) — plans 99-04, 99-05, 99-09; truths: a partner UPDATE is
      applied to every field and answered (CHG-01), a CANCEL answer matches what dispatch did (CHG-02, CHG-03)
- [ ] Partner cancel: driver push and email, office mail, calendar event removed, urgent mail on a refused cancel
      (checks 4, 7, 8) — plan 99-05; truths: the accepted driver is told of an accepted cancel, a refused cancel reaches
      the office only, the calendar event is removed by the database trigger (CHG-02, CHG-03, D-05, D-14). Since Phase 100 a test reservation is never in the office calendar: once the sender is marked "Test sender", do this in the optional test calendar (`GOOGLE_CALENDAR_TEST_ID`) or on a real partner booking.
- [ ] Partner chips on the list and at the narrowest board column, list and board open on real data (checks 1, 11) —
      plan 99-06; truth: partner changes and refusals are marked on the list and the board with fixed labels (D-05, D-07,
      D-13, D-16, D-17)
- [ ] Change history of a partner booking (check 13) — plan 99-07; truth: partner rows are named "Partner (GNet)" with
      no Notified badge (D-15)
- [ ] "Seen" on a real phone, on the trip link sheet and in the cabinet, clears the office mark (check 5) — plan 99-08;
      truth: one press confirms every unseen partner change of the assignment (D-13)
- [ ] Change notices: driver push and email, office mails, refused update, class change that releases a driver, calendar
      event updated (checks 2, 3, 6, 9, 10) — plan 99-09; truths: the accepted driver is told what changed, the office
      gets the changes or the refused request (CHG-01, D-07, D-09). Since Phase 100 a test reservation is never in the office calendar: once the sender is marked "Test sender", do this in the optional test calendar (`GOOGLE_CALENDAR_TEST_ID`) or on a real partner booking.
- [ ] **Reviewed** clears the marks and writes the history row (check 12) — plan 99-10; truth: the office confirms
      partner changes in one press (D-15, D-16)
- [ ] GNet support answers the email of section 1 (first send it: `support_email=later`)

Backlog candidate for the roadmap (not built in Phase 99): re-schedule the driver's 2-hour reminder when a partner time
change is accepted (`reminder_decision=follow_up`, provisional).

## Apply-day corrections

For whoever runs the live apply (plan 99-11). The gap plans did not edit `99-11-LIVE-APPLY.md`; the follow-up fixes
after them wrote these points into it.

- The grants check covers ten functions, not nine: `gnet_partner_mark_reviewed` now takes three arguments and the
  re-created `gnet_apply_price` is on the list (`99-11-PLAN.md` is already corrected).
- The item "time one `gnet_apply_cancel`" because of the zone-catalogue lookup is obsolete: plan 99-13 removed that
  lookup, and timing one cancel is optional now.
- Between the apply of 117 and the code deploy the still-deployed route queues its own price job next to the one the
  database queued, which is harmless (a second job, or a short "failed" price state that the job overwrites) and is one
  more reason to deploy the same day.
- Step `refused_no_calendar_call` of the 117 smoke counts `net.http_request_queue` twice. If another session's call
  leaves the queue between the two counts, the step fails: run the smoke again.

## Owner choices awaiting confirmation (recommended option applied or proposed)

Raised by the executors of this phase. The owner has not decided any of them. He told the orchestrator to go on with
the recommended options and reviews them afterwards, so everything built here is provisional and he can reverse it.
"Code today" says what the code does on 2026-12-22, after the gap plans (99-13 to 99-20) and the follow-up fixes. A
change that is in the SQL can be reversed in migration 116 or 117 only before the live apply. The reminder question is in
section 4.

1. **History row "Partner changes reviewed" shows a "Not notified" badge** (99-07).
   - Recommended: hide the badge on that row only.
   - Alternative: keep it.
   - Code today: no badge on that row (plan 99-19). The choice is provisional; one condition in the history brings the
     badge back.
2. **History label "Other note (no context)"** (99-02, 99-07; also in the Partner changes block, 99-10).
   - Recommended: shorten to "Other note".
   - Alternative: keep.
   - Code today: "Other note" in Change history, in the Partner changes block and in the office change email (plan
     99-19). The notes block of a booking keeps "Other note (no context)". The choice is provisional; one line brings
     the long label back.
3. **A second partner update that lands between the sheet's last 30-second refresh and the driver's "Seen" press is also
   marked seen** (99-08). The driver is not shown it and the office mark clears.
   - Recommended: send the block's `at` with the press and stamp only events created at or before it.
   - Alternative: accept the narrow window.
   - Code today: the press sends the time of the block on screen, and nothing created after it is marked seen (plan
     99-18). The choice is provisional; dropping that limit brings the old behaviour back.
4. **A driver with a pending, not yet accepted, offer gets no change notice** (99-09).
   - Recommended: keep (the offer page shows the live trip).
   - Alternative: notify him too.
   - Code today: follows the recommendation.
5. **The reused "Trip removed" email says the booking "has been given to another driver"** (99-09). After a class change
   the trip is only back to confirmed, so that may not be true yet. The push already states the real reason.
   - Recommended: give this case its own sentence.
   - Alternative: keep.
   - Code today: after a partner class change the email has its own sentence, which says the partner changed the vehicle
     class (plan 99-18). The choice is provisional; one condition brings the old sentence back.
   - The sentence the code sends now, for your approval: `Booking {reference} on {date} at {time} was taken off your list because the partner changed the vehicle class. You do not need to do anything.`
6. **Driver emails label the pickup time "(Prague)" even for a pickup in another time zone** (99-05, 99-09: the "Trip
   cancelled" and "Trip removed" emails; the new "Trip changed" email has no label).
   - Recommended: drop the label for partner trips.
   - Alternative: keep.
   - Code today: the label is dropped in the two emails this phase sends ("Trip cancelled" and "Trip removed" after a
     partner request). It stays in the office-cancel and vehicle switch-off emails of a partner trip, which are older
     code (plan 99-18). The choice is provisional.
7. **"Reviewed" clears every unreviewed event of the booking** (99-10), including one that arrived after the office opened
   it and was never on screen. The event stays in Change history and its operator email is sent anyway.
   - Recommended: pass the shown event ids to `gnet_partner_mark_reviewed`. This changes migration 116, so it is possible
     only while 116 is not applied: decide before the apply.
   - Alternative: keep.
   - Code today: only the events that were on screen are cleared; one press covers at most 100 (plans 99-13 and 99-17).
     The choice is provisional; the SQL part can be reversed only before the apply.
8. **Two flagged plan assumptions in the cancel rule** (99-01): a partner CANCEL on a booking whose pickup cannot be read
   is refused; a repeated CANCEL after a refusal writes a second refused event.
   - Recommended: keep both.
   - Alternative: change them in 116 before the apply.
   - Code today: the first half is kept. The second half was narrowed (plan 99-13): a repeated refused CANCEL leaves one
     record per 10 minutes while nobody pressed Reviewed, because a lost answer makes GNet repeat the same request and
     that must not look like two requests. This replaces the recommendation to keep a second record every time.
     This is provisional, and it is in the migration file only, which has never run against a database.
9. **Long chip labels sit in a 120px status column** (99-06) and may widen it or be cut.
   - Recommended: check on deploy day (check 11).
   - Alternative: shorten the labels before the deploy.
   - Code today: the labels were shortened now, because the code review rated the long ones a defect, and the chips may
     wrap (plan 99-19). The check on deploy day stays: the layout has not been looked at in a browser. The choice is
     provisional.
10. **Is a confirmed partner booking re-priced when the partner changes it?** (99-14, 99-15)
    - Recommended: no. The agreed price stays; this matches the price lock decided for this phase (D-18).
    - Alternative: keep re-pricing until CONFIRMED is delivered to GNet.
    - Code today: once the office has confirmed, a change of route, class or duration gives a reference figure and
      "Check the price" instead of a new price; a change of date or time alone asks for nothing. This is provisional.
11. **What happens to a price job that was stopped because the price is locked?** (99-15)
    - Recommended: keep what is built.
    - Alternative: the same, plus a panel text of its own for the rare case without any amount (not built).
    - Code today: no price is written. The job ends "done" if the booking has an amount or an agreed price; otherwise
      the office is asked to enter the partner price. The panel helper of a confirmed booking without a price now says
      that no price is calculated automatically after confirmation, and the Outbox page explains the two job codes.
      This is provisional.
12. **"Reviewed" also clears a price check whose figure has not arrived** (99-17).
    - Recommended: accept for now.
    - Alternative: keep the price check until the figure arrives.
    - Code today: one press clears it, and the figure is then shown nowhere. This is provisional.
13. **When is a notice that was not sent tried again?** (99-16)
    - Recommended: only when GNet repeats the request within 1 hour.
    - Alternative: a regular sweep that sends what is still unsent.
    - Code today: no sweep. An older unsent notice is never sent. A repeat can also send a second copy of an email or
      push that had already gone out. This is provisional.
14. **"Driver has not seen the change" stays when the same driver is assigned again** through a new assignment (99-17).
    - Recommended: accept.
    - Alternative: one condition that compares the event's assignment with the current one clears the mark (not built).
    - Code today: the mark stays until he presses "Seen" on the earlier link or the trip ends.
15. **A repeated refused UPDATE with the same asked values** (99-20).
    - Recommended: one record per 10 minutes while nobody pressed Reviewed.
    - Alternative: record every repeat.
    - Code today: as recommended, in migration 117 only. A repeat that asks for another value is recorded again.
      This is provisional.
16. **Short chip labels in the bookings list and on the dispatch board** (99-19).
    - Recommended: keep the short labels. The full sentence and the time are in the chip title and in the booking view.
    - Alternative: other wording, or the full sentences again.
    - Code today: "Cancel refused by us", "Change refused by us", "Partner change", "Change not seen", "Check price",
      "Partner cancelled". The refused cancel and the partner cancel also show their time under the chip. This is
      provisional.
17. **A change of the pickup time zone alone** moves the pickup moment (99-20). Is the driver told?
    - Recommended: tell the driver, the same as for a time change.
    - Alternative: keep it for the office only.
    - Code today: **built as recommended (provisional)**, in the code and in migration 117. The driver who accepted the
      trip gets "Pickup time changed" (push, email, "Changed by partner" block). No zone is named, so the date and the
      clock time he sees are the same as before: only the moment they stand for has moved. The 2-hour reminder and the
      calendar do not use the zone and do not move; the time from which the driver sees the passenger's phone number does
      follow the new zone. To reverse: remove `pickup_tz` from the two driver-visible lists (the SQL one only before the
      apply).
18. **An identical resend whose pickup has passed in the meantime** (99-20).
    - Recommended: keep.
    - Alternative: answer it as "unchanged".
    - Code today: on a booking the office has not confirmed yet it is answered "past", so no price job is published and
      no unsent notice is caught up.
19. **The office reassigns the trip between a lost request and GNet's retry** (99-16).
    - Recommended: accept.
    - Alternative: check the current assignment before a late notice is sent (not built).
    - Code today: the earlier driver can still get the change notice.

### Fixed after the gap plans (not a choice)

An email of a partner notice could be lost for good: the email log wrote its row before the send, so GNet's repeat within
10 minutes of a failed send counted the email as sent (99-16). Fixed by the follow-up fixes:

- A send that fails removes its row, so the next repeat sends again, also inside 10 minutes. A notice is marked complete
  only after its emails were accepted. This covers the driver's "Trip cancelled", "Trip changed" and "Trip removed"
  (class change) emails and the office mails. Booking confirmations, reminders and the other emails work as before.
- What remains: a failed email is sent again only when GNet repeats the request within 1 hour (choice 13). When GNet got
  its answer there is no repeat, and that email is not tried again.
- While the database cannot remove the row of a failed send, a repeat within those 10 minutes sends nothing and leaves
  the notice incomplete; a later repeat sends it.
- Proven by unit tests with doubles only. No real email was sent and no database was used.
