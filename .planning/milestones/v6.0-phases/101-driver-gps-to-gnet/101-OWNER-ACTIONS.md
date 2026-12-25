# Phase 101 — owner actions

Everything Phase 101 (the driver's position to GNet) still needs from you, on one page: the choices made for you, the
sentences on screen, your one command, the order of deploy day, the checks that need a phone, and the questions for
GNet.

Sections: 1 where things stand, 2 choices, 3 sentences on screen, 4 the position check, 5 questions for GNet, 6 deploy
day, 7 Upstash and Vercel, 8 phone checks, 9 legal check, 10 the robot run.

## 1. Where things stand

**State on 2026-12-23.**

- **Applied:** nothing of this phase. Migration `123_driver_position.sql` is **not** applied (decision=hold, see
  `101-11-LIVE-APPLY.md`). 116 and 117 (Phase 99) and 121 and 122 (Phase 100) are not applied either, and 123 goes on
  top of them.
- **Deployed:** nothing of Phases 97 to 101. The branch `docs/97-context` is not pushed. It is checked out in
  `/Users/romanustyugov/Desktop/Prestigo-wt-phase97`. The main folder does not have this code yet.
- **Position sharing is switched off** until you turn it on. With it off nothing of this phase is visible to a driver
  or to the office.
- **What you can do today:** read sections 2 and 3 and change what you want, and answer the one new question (item 39);
  send the e-mail to GNet (section 5); read the Upstash plan and usage (section 7); do the legal check (section 9); copy
  the FI-17 wording (section 10). The rest waits for the apply and the deploy.
- **Not proven yet:** no SQL of 123 has run on a database. No request was ever sent to GNet's position service. Nothing
  was opened in a browser or on a phone. The robot check FI-17 has not been run.

This page describes the code after the fixes of the code review (plans 101-15 to 101-22) and of its re-review
(101-REVIEW-FIXES-FOLLOWUP.md), at commit `be13efac`. What the reviews found is either fixed or listed as an accepted
limit (section 2E, and one more in item 40). Migration 123 was changed in its file, because it was never applied: it now
adds ten facts to the driver's assignment, not nine.

## 2. Owner choices awaiting confirmation (recommended option applied)

You have not confirmed any of these. You told the orchestrator to go on with the recommended options, so each one is
**provisional**: the recommended option was built and you can change it. Reply with the item numbers you want changed.
An item whose last line says it was changed after the review is not what an earlier copy of this page said.

**[SQL]** means the choice lives in migration 123. While 123 is not applied, a change goes into that file. After the
apply it needs a new migration.

### 2A. The eight choices made before planning

1. **Build a minimal version, or cut the phase?** (D-01)
   - Choice taken (recommended, provisional): the minimal version. Positions come only from the open trip screen, are
     passed straight to GNet, and only delivery facts are stored.
   - Alternative: cut the phase. Phase 102 then accepts FI-17 as a known warning.
   - Cost of changing later: none. A cut now means leaving the switch off; the code and the migration stay unused.
   - Code today: the minimal version is built and switched off.

2. **Only while the trip screen is open, or also in the background?** (D-03)
   - Choice taken (recommended, provisional): only while the screen is open and visible. The display is kept awake
     where the phone allows it.
   - Alternative: a native driver app with background location.
   - Cost of changing later: high (a new app, store accounts, releases). The server side can be reused.
   - Code today: as recommended. When the driver switches to Waze or Google Maps, positions stop until he returns.

3. **How is the driver asked?** (D-09)
   - Choice taken (recommended, provisional): he is told in the "On my way" dialog and on the screen. The phone's own
     Location permission is his yes or no. Refusing changes nothing for the trip.
   - Alternative: a per-driver setting that must be on before any position is read, with the date of his consent.
   - Cost of changing later: low to medium (one column and migration, one switch, one server check).
   - Code today: as recommended. No in-app switch and no consent record.

4. **[SQL] Until when are positions sent?** (D-12)
   - Choice taken (recommended, provisional): until the passenger is on board.
   - Alternative: until the drop-off, as GNet's documentation asks.
   - Cost of changing later: low (the database function, the trip screen and the booking view rule).
   - Code today: as recommended. Nothing is accepted once "Passenger on board" was planned for GNet. A position taken
     just before that can still reach GNet a few seconds later (note a in 2E).

5. **Who turns it on, and when?** (D-25)
   - Choice taken (recommended, provisional): it ships switched off. You run one test position first (section 4) and
     the switch is turned on only if GNet answers OK.
   - Alternative: ship it switched on and watch the first robot run.
   - Cost of changing later: none.
   - Code today: on only when the Vercel setting `GNET_POSITION_SHARING` is exactly `on`. This phase set it nowhere.

6. **[SQL] Is the position kept on our side?** (D-26)
   - Choice taken (recommended, provisional): no. We keep times, a counter, failure codes and what the phone last said
     about itself.
   - Alternative: keep the last position per trip for a map (with a keeping time and erasure), or the whole route.
   - Cost of changing later: medium (new columns or a table, erasure, the purge lists, an admin view).
   - Code today: no coordinate is stored, logged, e-mailed or shown.

7. **Do positions appear in the GNet exchange log?** (D-29)
   - Choice taken (recommended, provisional): at most two rows per driver assignment, the first position GNet accepted
     and the first one it refused, with the coordinates masked.
   - Alternative: nothing in the exchange log; the booking view line is the only record.
   - Cost of changing later: low.
   - Code today: as recommended. A row is written only when GNet answered and the outcome was recorded.

8. **What does dispatch get beyond the line in the booking view?** (D-31)
   - Choice taken (recommended, provisional): a small chip on the dispatch board. No e-mail, no push, no map.
   - Alternative: no chip; or also an e-mail to the office when positions stop.
   - Cost of changing later: low for the chip. An e-mail alert also needs a frequent scheduled check, which the project
     does not have.
   - Code today: the chip `No position`, after more than two minutes of silence or when the phone cannot share.

### 2B. Decisions taken after the research

9. **[SQL] How is status delivery protected?** (A-01 and A-15) Positions use the same GNet login and token as the status
   updates, and GNet refuses a user after 10 sign-ins in 15 minutes.
   - Choice taken (recommended, provisional): a refused or a missing token makes the position path sign in to GNet at
     most **once in 15 minutes for the whole account**. For one trip, a refused token starts a fixed pause of 15 minutes
     with no new sign-in. A further refusal inside the pause does not make it longer. When it is over, the trip may sign
     in again. A position that needs a sign-in while none is allowed is **dropped**. While Upstash cannot be read, every
     position is dropped. The status push is never affected. Positions never clear the token it uses; they replace it
     only after a sign-in that succeeded.
   - Alternative: a separate GNet user and a separate token for positions. This is the right design if Check A shows
     that the location service wants another kind of user.
   - Cost of changing later: medium (a second user from GNet, two Vercel settings, a second token cache).
   - Code today: as recommended, with the fixed pause of item 23; changed after the code review.

10. **Which positions are refused?** (A-02 and A-03)
    - Choice taken (recommended, provisional): a position with a zero coordinate, coarser than one kilometre or older
      than 60 seconds is refused. The phone sends the age of the fix, not a clock time, so a wrong phone clock does no
      harm.
    - Alternative: refuse only the point where both coordinates are zero, or accept older and coarser fixes.
    - Cost of changing later: low.
    - Code today: as recommended, on the phone and again on the server.

11. **Which time does GNet get?** (A-04)
    - Choice taken (recommended, provisional): our server's time of arrival, at most 60 seconds after the fix.
    - Alternative: the time on the phone's clock.
    - Cost of changing later: low.
    - Code today: as recommended. The age the phone states for a fix can be up to about 10 seconds too young (note c in
      2E).

12. **One call per second for the whole account** (A-05)
    - Choice taken (recommended, provisional): GNet allows one request per second and does not say for whom, so we count
      it for the whole account. We take our turn immediately before each request to GNet, also before the one repeat
      after a refused token. A position that finds the turn taken is dropped, although everything else was ready. When
      Upstash cannot be read, or is not configured, nothing is sent to GNet at all.
    - Alternative: no shared turn, if GNet answers that the limit is per reservation (question 7); or send anyway when
      Upstash cannot be read.
    - Cost of changing later: low.
    - Code today: as recommended. One limit remains: the second starts when Upstash notes the turn, not when the request
      leaves, so two requests can be slightly closer together than one second; changed after the code review.

13. **A standing car** (A-06)
    - Choice taken (recommended, provisional): the phone takes a fresh position when the last one is older than 20
      seconds, so a standing car does not go silent.
    - Alternative: send only what the phone reports by itself.
    - Cost of changing later: low.
    - Code today: as recommended. One position about every 30 seconds.

14. **[SQL] One more stored fact: the time of the first refusal** (A-07)
    - Choice taken (recommended, provisional): stored, so the "first refused" log row is written once per assignment.
    - Alternative: no such fact, and a refused row each time or never.
    - Cost of changing later: low.
    - Code today: as recommended.

15. **An Upstash outage pauses positions** (A-08)
    - Choice taken (recommended, provisional): the driver's steps and status delivery are not affected; only positions
      stop. You read the Upstash plan and usage before switching on (section 7).
    - Alternative: keep sending without the one-per-second slot during an outage.
    - Cost of changing later: low.
    - Code today: as recommended.

16. **Safe before the migration, and one Vercel setting as the switch** (A-09 and A-11)
    - Choice taken (recommended, provisional): the position code does not break when it is deployed before migration
      123. The switch is the Vercel setting `GNET_POSITION_SHARING`, on only for the value `on`.
    - Alternative: a switch in the database, changed from the admin (one extra read per position).
    - Cost of changing later: low to medium.
    - Code today: as recommended. The new columns are in no existing query. With the switch on before 123, the route
      answers "unavailable" and the bookings list logs one line per load. The deploy order still applies the migrations
      first.

17. **[SQL] A booking with no GNet record, or with two** (A-10)
    - Choice taken (recommended, provisional): it never gets a position.
    - Alternative: use the newest of the records.
    - Cost of changing later: low.
    - Code today: as recommended. With two records, the booking view of a trip on its way reads "could not be read".

18. **Who makes the first real call to GNet's location service?** (A-12)
    - Choice taken (recommended, provisional): you, with the script of section 4.
    - Alternative: the site makes it on the first robot run with the switch on.
    - Cost of changing later: none.
    - Code today: the script is written and was run only against a fake, never against GNet.

19. **No separate design contract for the screens** (A-13)
    - Choice taken (recommended, provisional): the sentences were written in the plans and are listed in section 3.
    - Alternative: a design and wording review before the deploy.
    - Cost of changing later: low (wording).
    - Code today: the sentences of section 3.

20. **Questions to GNet** (A-14)
    - Choice taken (recommended, provisional): six questions were added to the support e-mail you have not sent yet.
    - Alternative: a second e-mail later, or none.
    - Cost of changing later: none until it is sent.
    - Code today: no code; see section 5.

### 2C. Smaller decisions taken while planning and building

21. **[SQL] The window closes for good** (plan 101-01)
    - Choice taken (recommended, provisional): once "Passenger on board" or a later status was planned for GNet, no
      position is accepted again, also when that planned update was later replaced by another one (superseded).
    - Alternative: only an update that was really sent, or still waits to be sent, closes the window.
    - Cost of changing later: low.
    - Code today: as recommended.

22. **[SQL] At least 10 seconds between two accepted positions of one trip** (plan 101-01)
    - Choice taken (recommended, provisional): 10 seconds. The phone sends about every 30.
    - Alternative: another number.
    - Cost of changing later: low.
    - Code today: as recommended.

23. **[SQL] The pause after a refused token, and which error code is kept** (plans 101-02 and 101-15)
    - Choice taken (recommended, provisional): the newest failure always replaces the stored code. The pause runs a
      fixed 15 minutes from the refused token that started it, and a further refusal inside those 15 minutes does not
      extend it.
    - Alternative: what was built before the review: a stored `http_401` younger than 15 minutes is not replaced by
      another code, and each further 401 moves the pause forward.
    - Cost of changing later: low.
    - Code today: as the choice says. The booking view shows the newest failure code. The end of the pause is the tenth
      fact the migration adds to the driver's assignment; changed after the code review.

24. **A position whose token GNet refused** (plans 101-14 and 101-16)
    - Choice taken (recommended, provisional): the site gets a new token when it is allowed to (items 9 and 23), but it
      sends the same position a second time **only when a turn is free** (item 12), in practice only when the refusal and
      the new token together took more than a second. So plainly: when GNet's token expires, one position is usually
      lost. It is recorded as failed with `http_401`, the pause of item 23 starts, and the next position, about 30
      seconds later, uses the new token. When the repeat does go out after a new sign-in and succeeds, it is recorded as
      delivered with the code `http_401`, so the pause starts too.
    - Alternative: wait a second for the next turn and then repeat, so that the position is not lost; and record a
      repeat that succeeded as a plain delivery.
    - Cost of changing later: low.
    - Code today: as recommended. The booking view shows an error code only in the "none for N min" sentence and only
      when it is newer than the last delivery, so a code stored next to a delivery is not shown;
      changed after the code review.

25. **What counts as delivered** (plan 101-03)
    - Choice taken (recommended, provisional): an HTTP 200 answer without status OK is **not** delivered.
    - Alternative: count every 200.
    - Cost of changing later: low.
    - Code today: as recommended.

26. **The phone is answered before GNet is called** (plan 101-05)
    - Choice taken (recommended, provisional): "accepted" means our server took the position, not that GNet has it.
    - Alternative: wait for GNet and tell the phone whether it arrived.
    - Cost of changing later: low to medium.
    - Code today: as recommended.

27. **What is dropped and never repeated** (plans 101-03, 101-13 and 101-16)
    - Choice taken (recommended, provisional): a position that waited more than 4 seconds for a sign-in or for its turn
      is dropped. A failed send is not repeated (the next position replaces it). The only repeat is after a refused
      token, only when a turn is free, and not when the new token equals the refused one. A redirect from GNet's
      location service is never followed and has its own code, `redirect` (item 46). Other refusals are stored as
      `http_` plus the status.
    - Alternative: send late positions anyway, or retry a failed send.
    - Cost of changing later: low.
    - Code today: as recommended; changed after the code review.

28. **Time limits on the server** (plans 101-03, 101-05 and 101-17)
    - Choice taken (recommended, provisional): 30 requests a minute per IP address; the rate limiter gets 1.5 seconds,
      then the request passes; the body of a request gets 2 seconds and at most 1000 bytes, also when the request does
      not declare its length (item 44); the database gets 2 seconds, then the phone is told to wait; each GNet request
      gets 3 seconds, the whole send 8, the sign-in guard 1; the route may run 20 seconds.
    - Alternative: other numbers.
    - Cost of changing later: low.
    - Code today: as listed; changed after the code review.

29. **A lost record is not repeated** (plan 101-14)
    - Choice taken (recommended, provisional): when the outcome cannot be written, that one position is missing from
      the count and one log line with the booking id is written.
    - Alternative: try the write once more.
    - Cost of changing later: low.
    - Code today: as recommended.

30. **What a position row of the exchange log keeps** (plan 101-04)
    - Choice taken (recommended, provisional): of GNet's answer only a status word and a short error text. Every
      decimal number in that text is masked, also one that is not a coordinate, and unknown fields lose name and value.
      The row is written without first checking whether the booking was erased, so it keeps the transaction id and
      GNet's reason.
    - Alternative: keep GNet's answer in full; check for erasure as other log rows do.
    - Cost of changing later: low.
    - Code today: as recommended. A place written without a decimal point or comma would not be masked; GNet's
      documented error texts hold no position.

31. **How the phone reacts** (plans 101-06, 101-18, 101-19 and 101-21)
    - Choice taken (recommended, provisional): one refused send is skipped and sharing goes on; two in a row leave
      "Sharing" (item 41). The position watch is registered again only when the driver returns to the screen after a
      refusal. A server error reads as "no connection". While the server says wait, up to six retries 5 seconds apart
      before the first accepted position, then the line says the position is not shared yet (item 40). 12 silent seconds
      count as a timeout, except during the minute that follows a return to the screen. A phone without a usable
      position for a minute with the screen shown says so (item 39); every return starts a new minute. Errors a hidden
      page gets are not counted (item 43). A "cannot share" report is repeated until the site takes it (item 42). The
      first usable position after the phone had none is sent at once.
    - Alternative: stop on a refused body, register the watch again on a timer, other numbers.
    - Cost of changing later: low.
    - Code today: as listed; changed after the code review and again after its re-review.

32. **The screen stays awake even when Location is refused** (plans 101-06 and 101-07)
    - Choice taken (recommended, provisional): awake for the whole window.
    - Alternative: let the screen sleep when the driver refused Location.
    - Cost of changing later: low.
    - Code today: as recommended.

33. **The driver's status line** (plans 101-07, 101-19 and 101-21)
    - Choice taken (recommended, provisional): seven sentences (section 3), among them the passing "Getting your
      position…"; the line sits under the address list; sharing starts and stops on the answer to a step, not at the
      next refresh; starting, sharing and paused are muted text, the four problems are amber. On every partner trip with
      the switch on, the place of the line is on the screen also before the first sentence and after
      "Passenger on board", empty and taking no room, so that a screen reader can announce what appears there.
    - Alternative: fewer sentences, another place or other colours; or a line that exists only while it has something to
      say.
    - Cost of changing later: low.
    - Code today: as recommended; changed after the code review.

34. **Where the office data comes from** (plan 101-08)
    - Choice taken (recommended, provisional): it rides in the GNet data the bookings list already loads, and is absent
      while the feature is off, so the office sees nothing.
    - Alternative: a separate read, or a "switched off" line.
    - Cost of changing later: low.
    - Code today: as recommended.

35. **What the booking view says when it does not know, and how long it waits** (plans 101-08, 101-09 and 101-20)
    - Choice taken (recommended, provisional): "could not be read" is its own state, never "no position". While EN_ROUTE
      has not reached GNet it says "waiting", also when the phone already refused Location. "Ended" shows no counts. A
      trip on its way without a driver assignment counts as nothing delivered yet. The error code appears only in the
      "none" sentence. A refusal (or "no position") the phone reported is shown until a position is accepted again, even
      if one more position reached GNet in those same seconds. A driver put on a trip that is already on its way gets
      two minutes before "none for N min" and the chip, counted from when he is put on it (not from when he accepts or
      opens it); until then the line reads "waiting for the first position".
    - Alternative: show "not shared" at once; show counts after the end; show a refusal only when it is newer than the
      last delivery; count the two minutes only from EN_ROUTE, or from when the driver accepts.
    - Cost of changing later: low.
    - Code today: as recommended; changed after the code review.

36. **When the board shows the chip** (plan 101-09)
    - Choice taken (recommended, provisional): only for "none" and "not shared". A state that could not be read raises
      no chip. The chip sits after the GNet update chips.
    - Alternative: a chip also when the state could not be read.
    - Cost of changing later: low.
    - Code today: as recommended.

37. **How your script takes its input** (plan 101-10)
    - Choice taken (recommended, provisional): it accepts input from a pipe as well as from the keyboard, and asks for
      the typed word `test` before it sends.
    - Alternative: refuse to run without a keyboard.
    - Cost of changing later: low.
    - Code today: as recommended.

38. **Other rules of the script** (plan 101-10)
    - Choice taken (recommended, provisional): a transaction id of 8 to 64 letters, digits and hyphens; no read-back
      after a failed save; a failed sign-in has its own word, `LOGIN_FAILED`; `READBACK_EMPTY` also covers three reads
      that ended in another status or no answer; each request is cut off after 20 seconds; the wording of section 4.
    - Alternative: a wider id pattern, other wording.
    - Cost of changing later: low.
    - Code today: as listed. The site itself accepts longer and other ids, so widen the pattern if a real test
      reservation has one.

### 2D. Decisions taken after the code review

Item 39 is a question to you. The others are choices made for you. All are provisional.

39. **Question for you: a sentence of its own about Precise Location?** (plans 101-18 and 101-20)
    - Choice taken (provisional): no new sentence. Some phones give only an approximate position (iPhone with
      Precise Location off, Android with approximate location only), which the site cannot use. After about a minute
      with the trip screen shown and without a usable position the driver reads the existing sentence "Your phone has no position right now. Sharing
      starts again by itself when it has one. Your trip steps work as usual." and the booking view says "Driver
      position: not shared. The driver's phone has no position."
    - Alternative: a sentence of its own that tells the driver what to change. The review gave this example, which is
      not built: "Your phone gives only an approximate position. Turn on Precise Location …".
    - Cost of changing later: low (one sentence and one rule on the phone; no database change).
    - Code today: the existing sentence; nothing on screen names Precise Location. **Please answer: keep it so, or add a
      sentence?**

40. **A new sentence while the office does not pass positions on yet** (plan 101-19)
    - Choice taken (recommended, provisional): the driver reads "Your phone has a position, but it is not shared with
      the partner yet. There is nothing to change on your phone. Sharing starts by itself." It is amber. It appears when
      the office still says wait after the six short retries (about 30 seconds), and after two "wait" answers in a row
      later in the trip.
    - Alternative: keep "Getting your position…" or "Sharing your position with the partner" until a position is
      accepted.
    - Cost of changing later: low.
    - Code today: as described. Two limits: after the phone lost its position and found it again, on a screen that had
      shared before, the first "wait" still reads "Sharing"; and if the first send after the phone recovered is refused,
      the old problem sentence stays for about 30 seconds.

41. **Two refused sends in a row read as "no connection"** (plan 101-19)
    - Choice taken (recommended, provisional): one send that our site refuses (for example "too many requests") changes
      nothing. The second in a row shows "No connection to the office, so your position is not shared right now. It
      starts again by itself." The line does not go back to "Sharing" until a position is accepted again.
    - Alternative: keep "Sharing" after refused sends; or a sentence of its own for a refusal.
    - Cost of changing later: low.
    - Code today: as described.

42. **A "cannot share" report is repeated until the site takes it** (plan 101-18)
    - Choice taken (recommended, provisional): when the phone's report that Location is refused, or that it has no
      position, is not taken, the phone sends it again every 30 seconds while the screen is shown. A repeat reads
      nothing from the phone.
    - Alternative: send it once more only, as before the review.
    - Cost of changing later: low.
    - Code today: as described. A report the site refuses for good is also repeated for the whole window.

43. **A hidden page is not held against the phone, and "paused" only after sharing** (plan 101-18)
    - Choice taken (recommended, provisional): position errors the phone reports while another app is in front are not
      counted (a refusal of Location is). "Sharing was paused while this screen was off or another app was open.
      Starting again…" is shown only after sharing, or after "no connection".
    - Alternative: count those errors; show "paused" after every return.
    - Cost of changing later: low.
    - Code today: as described. Time spent in another app or with the screen off never counts against the phone. On a
      return after more than a minute the old position is dropped, the line says paused, and the phone gets a whole new
      minute. The driver reads "no position", and the office is told so, only after that minute without a usable
      position, or sooner if the phone reports two position errors in a row. One limit: a phone that is never shown for
      a whole minute at a time does not say "no position"; the office then reads "none for N min". Changed after the
      re-review.

44. **A request that does not declare its length is read, not refused** (plan 101-17)
    - Choice taken (recommended, provisional): the site reads it and counts while it reads: it stops past 1000 bytes and
      after 2 seconds. A request that declares more than 1000 bytes is refused unread.
    - Alternative: refuse every request without a declared length. It cannot be proven here that the hosting hands the
      length on; if it does not, every position would be refused.
    - Cost of changing later: low.
    - Code today: as described.

45. **An "accepted" answer that names no trip stops sharing** (plan 101-17)
    - Choice taken (recommended, provisional): if the database ever answers "accepted" without saying for which trip,
      nothing is sent to GNet, one log line is written and sharing stops until the trip screen is loaded again. The
      driver's line goes empty.
    - Alternative: answer "wait" and try again with the next position.
    - Cost of changing later: low.
    - Code today: as described. It can happen only if the database part does not match the code.

46. **A redirect from GNet's location service is never followed** (plan 101-16)
    - Choice taken (recommended, provisional): an answer "moved elsewhere" is stored as the code `redirect`, and the
      booking view can show "Last error: redirect." It means the address setting is wrong or the service moved.
    - Alternative: follow it, which would send our token, and for some redirects the driver's coordinates, to another
      host.
    - Cost of changing later: low.
    - Code today: as described.

47. **[SQL] Every recorded refused token starts the pause** (plan 101-15)
    - Choice taken (recommended, provisional): the pause of item 23 starts also when no sign-in was made for that
      refusal (for example when the one sign-in of those 15 minutes was already used).
    - Alternative: start the pause only when a sign-in was really made for this trip.
    - Cost of changing later: low (the database function and the server).
    - Code today: as described.

48. **A phone that stays silent after a refusal keeps "Location is off"** (plan 101-21)
    - Choice taken (recommended, provisional): when a driver who refused Location returns to the screen, the minute for
      a usable position runs again. If the phone then gives something but nothing usable, the line changes to "no
      position". If it gives nothing at all, the line stays "Location is off" and the office keeps "refused".
    - Alternative: say "no position" after that minute in both cases.
    - Cost of changing later: low.
    - Code today: as described. Two limits: when the permission question is answered after more than a minute and the
      phone then gives only approximate positions, it stays on "Location is off" until the next return to the screen;
      and two position errors in a row still turn "Location is off" into "no position".

49. **Your script judges GNet's answer like the site** (plan 101-22)
    - Choice taken (recommended, provisional): status OK in any letter case counts as accepted; the token, user name and
      password are hidden in GNet's text in any letter case; with `--read-only` no word `test` is asked for, and the
      transaction id goes to GNet as part of the address of the read request.
    - Alternative: count only the exact `OK`; ask for a typed word also with `--read-only`.
    - Cost of changing later: low.
    - Code today: as described. A rarely used way of writing a password inside an answer is still not matched, so read
      the output before you forward it.

### 2E. Known limits left as they are

The code review raised the first six, its re-review the seventh, and all were left as they are. The orchestrator
decided this on 2026-12-23 (101-REVIEW-DISPOSITION.md, 101-REVIEW-FIXES-FOLLOWUP.md); you have not confirmed it. You
can overrule each one by its letter (a to g).

**a. A position can reach GNet just after "Passenger on board"**
- What it means for you: a position taken just before can arrive a few seconds (about 11 at most) after GNet got
  "Passenger on board".
- Why it was left: it is rare, and closing it would double the database cost of every position.
- Changing it would cost: a second database question before every send.

**b. The one log row of a first delivery or first refusal can be lost**
- What it means for you: when the database is slow to answer, the exchange log may lack that row. The booking view still
  shows the delivery.
- Why it was left: it is rare.
- Changing it would cost: low to medium (the database function and the server would have to remember that a row is still
  owed).

**c. The stated age of a position is approximate**
- What it means for you: the age the phone states can be up to about 10 seconds too young, and one position can be sent
  up to three times.
- Why it was left: it is within what GNet tolerates.
- Changing it would cost: low on the phone; sending every position only once means a fresh reading before each send
  (more battery).

**d. The phone may keep reading its position while the page is hidden (privacy note)**
- What it means for you: a desktop browser does this. Nothing leaves the device and nothing is sent.
- Why it was left: stopping the reading would mean a slow start on every return to the screen.
- Changing it would cost: low to build; the price is that slower start.

**e. "Sharing your position with the partner" is our server's word, not GNet's**
- What it means for you: when GNet refuses the position the driver still reads this sentence; only the office line shows
  the refusal (as "Last error", after two minutes with no delivered position). Possible other wording: "Sending your
  position to the office for the partner".
- Why it was left: the wording is your decision.
- Changing it would cost: low (one sentence). Telling the driver what GNet answered is the larger change of item 26.

**f. The board chip has one label**
- What it means for you: "No position" stands for silence and for a phone that cannot share. The reason is only in the
  title, which a touch screen does not show.
- Why it was left: the booking view line says the reason.
- Changing it would cost: low (a second label).

**g. A refused token that was cured at once still counts as the first refusal**
- What it means for you: when GNet refuses our token (for example because it expired) and the new one is ready within a
  second, that position ends as failed with `http_401` and uses up the one "first refused" row the exchange log keeps
  for the driver's assignment. A later real refusal of the same assignment (for example 403) then gets no row.
- Why it was left: nothing is wrong on screen or in delivery; the row is evidence only.
- Changing it would cost: low (the database function or the server would not count such a refusal for that row).

owner_choices=provisional

## 3. Sentences on screen (provisional copy)

All of them appear only with the switch on. Word for word as built.

### Driver trip screen (status line, partner trips on their way only)

| When | Sentence |
|------|----------|
| starting | Getting your position… |
| sharing | Sharing your position with the partner |
| Location refused | Location is off for this app, so your position is not shared with the partner. To turn it on, open your phone settings, find this app or your browser, and allow Location. Your trip steps work as usual. |
| no position from the phone | Your phone has no position right now. Sharing starts again by itself when it has one. Your trip steps work as usual. |
| paused | Sharing was paused while this screen was off or another app was open. Starting again… |
| no connection | No connection to the office, so your position is not shared right now. It starts again by itself. |
| waiting for the office | Your phone has a position, but it is not shared with the partner yet. There is nothing to change on your phone. Sharing starts by itself. |

The place of this line is on the screen, empty, before its first sentence, so that a screen reader announces it.

### "On my way" dialog

- From now until the passenger is on board, your position is shared with the partner, only while this screen is open.

### Booking view (the GNet status delivery block)

`{time}` is Prague time as in that block, `{n}` and `{N}` are whole numbers, `{code}` is one of our error codes.

| State | Sentence |
|-------|----------|
| arriving | Driver position: arriving. Last sent to GNet {time}, {n} sent so far. |
| none | Driver position: none for {N} min. |
| none, with an error code | Driver position: none for {N} min. Last error: {code}. |
| not shared, refused | Driver position: not shared. Location is refused on the driver's phone. |
| not shared, no position | Driver position: not shared. The driver's phone has no position. |
| waiting for EN_ROUTE | Driver position: waiting. EN_ROUTE has not reached GNet yet. |
| waiting for the first position | Driver position: waiting for the first position from the driver's phone. |
| not started | Driver position: not started. |
| ended | Driver position: ended. |
| could not be read | Driver position: could not be read. |

The code after "Last error:" can now also be `redirect`: GNet's location service answered "moved elsewhere", the site
did not follow it, and the address setting needs checking.

A fallback that the current rules do not produce: "Driver position: arriving. {n} sent so far."

### Dispatch board

Chip: **No position**

| When | Chip title |
|------|------------|
| none | No driver position at GNet for {N} min |
| Location refused | Driver position is not shared: Location is refused on the driver's phone |
| no position | Driver position is not shared: the driver's phone has no position |

### Exchange log (Admin > GNet > Exchange log)

- Label of the new kind: `Driver position`
- Messages: `POSITION OK`, `POSITION Failed`, `POSITION No answer`

## 4. The position check (your command)

This is the first real call to GNet's location service. Only you run it.

```bash
bash scripts/gnet-position-check.sh <transactionId> [--read-only]
```

Run it in the Terminal panel from the checkout that has the script. Until the branch is merged that is only this one:

```bash
cd /Users/romanustyugov/Desktop/Prestigo-wt-phase97
bash scripts/gnet-position-check.sh <transactionId>
bash scripts/gnet-position-check.sh <transactionId> --read-only
```

- The first form first asks you to type the word `test`, because it **sends a test position**. Use a gnettest
  reservation only, never a real trip: the partner would see the test point for about two minutes (about twelve if the
  reservation is ON_LOCATION). The point is a fixed public place in the centre of Prague, not anybody's position.
- It then asks for the GNet username and password. What you type is hidden and not stored.
- It signs in once per run, at the login the live status push also uses. GNet refuses a user after 10 sign-ins in 15
  minutes, so do not run it more than a few times in a row.
- One run makes at most five requests (one sign-in, one save, three reads). With `--read-only` it sends no position and
  makes at most four. It needs `curl` and `node`.
- The script counts GNet's `OK` in any letter case, as the site does.
- The transaction id you pass becomes part of the address of the read request, also with `--read-only`, where no word
  is asked for. Pass nothing but the transaction id as the first argument.

### Check A (required, before the switch)

1. Do deploy step 1 of section 6 (apply and deploy, position sharing off).
2. Do steps 1 and 2 of section 4 of the Phase 100 page (`100-OWNER-ACTIONS.md`): Test sender on for the gnettest
   partners, and your driver marked Test driver.
3. Take a gnettest reservation, confirm it, assign the test driver and accept the trip.
4. As the test driver, press "On my way". The trip screen shares nothing while the switch is off.
5. Wait until the booking view shows EN_ROUTE delivered.
6. Find the reservation's transaction id (not our booking reference): Admin > GNet > Exchange log, column Transaction
   ID, or the robot report in the GNet dashboard.
7. Run the command with that id, without `--read-only`.
8. Success is `SAVE_OK`, then `READBACK_OK`, then `Both steps succeeded`. Write the result below.

A **401 or 403** is a question for GNet, not a fault of the phone or of the site. The feature then stays **off**, and
Phase 102 treats FI-17 by the roadmap's cut rule.

### What each verdict line means

Only the two success lines end with exit status 0.

| Line, exact wording | Exit | What it means for you |
|---------------------|------|-----------------------|
| `READBACK_OK GNet holds a position for this reservation and gave it back.` | 0 | GNet has a position for this reservation. |
| followed, without `--read-only`, by `Both steps succeeded: GNet takes a position from this login. Position sharing may be switched on.` | 0 | Check A passed. |
| `SAVE_OK GNet accepted the test position (HTTP 200, status OK).` (the read-back still follows) | by the read-back | The save worked; wait for the read-back line. |
| `SAVE_REFUSED 400: GNet refused the position: <GNet's text>` | 1 | GNet did not like the content. Send the line to the orchestrator. |
| `SAVE_REFUSED 401: the location service does not accept this login's token: a question for GNet, not a fault of the phone. Keep position sharing switched off.` | 1 | Leave the switch off; ask GNet (question 8). |
| `SAVE_REFUSED 403: this user may not report a position for this reservation. Ask GNet which user may. Keep position sharing switched off.` | 1 | Leave the switch off; ask GNet (question 8). |
| `SAVE_REFUSED 404: GNet does not know this transaction id. Check the id of the test reservation.` | 1 | Wrong id. Check it and run again. |
| `SAVE_FAILED no answer from GNet's location service (network error or timeout). Keep position sharing switched off.` | 1 | Try again later. |
| `SAVE_FAILED HTTP 200 but GNet did not answer status OK: <GNet's text>` | 1 | Not accepted. Leave the switch off and send the line to GNet. |
| `SAVE_FAILED HTTP <status>: <GNet's text>` | 1 | Not accepted. Try later; if it stays, send the line to GNet. |
| `READBACK_EMPTY no position in three reads. GNet keeps a position for about two minutes.` | 1 | Nothing to read. After a save this is a question for GNet; with `--read-only` no recent position arrived. |
| `READBACK_REFUSED <401 or 403>: this login may not read the position back. Ask GNet before you switch position sharing on.` | 1 | Ask GNet before switching on. |
| `LOGIN_FAILED 429: GNet refuses more sign-ins for this user for now. Wait 15 minutes before the next run. No position was sent.` | 1 | Wait 15 minutes. |
| `LOGIN_FAILED GNet asks for an e-mail code. Switch e-mail verification off for this user or give it the GATEWAY role. No position was sent.` | 1 | Change the user at GNet, or ask GNet support. |
| `LOGIN_FAILED <status>: GNet refused the sign-in. Check the username and the password. No position was sent.` | 1 | Check what you typed. |
| `LOGIN_FAILED no answer from GNet's login (network error or timeout). No position was sent.` | 1 | Try again later. |
| `LOGIN_FAILED GNet's login answer was not readable (HTTP <status>). No position was sent.` | 1 | Try again later; if it stays, ask GNet. |
| `LOGIN_FAILED GNet's login answered HTTP <status> but did not report success. No position was sent.` | 1 | Try again later; if it stays, ask GNet. |
| `LOGIN_FAILED GNet's login answer holds no legacy token. No position was sent.` | 1 | A question for GNet. Leave the switch off. |

Each read also prints `Read <1-3> of 3: HTTP <status>, code <code>, timestamp <time>, position present.` (or
`no position.`). A code or a time of an unexpected form shows as `not shown`.

Before any request the script can stop with one of these (exit 1): its usage line
`Usage: bash scripts/gnet-position-check.sh <transactionId> [--read-only]`;
`Refusing: the transaction id must be 8 to 64 letters, digits and hyphens, starting with a letter or digit.`;
`curl and node are required. Nothing was sent.`; `Nothing was sent: the word test was not typed.`;
`Both the username and the password are required. Nothing was sent.`

If a real test reservation's id does not fit the `Refusing` rule, tell the orchestrator: the pattern needs widening.

### Check B (during the first robot run with the switch on)

With the trip open on the test driver's phone, run the script with `--read-only` twice, a minute apart. The
`timestamp` in the `Read` lines must move. This proves the chain from the phone to GNet. Each run signs in once.

### Check C (optional, your decision)

One run, without `--read-only`, against a gnettest reservation that is already closed, to learn what GNet answers
outside the trip. It sends one position after the end of a test reservation on purpose, which the site never does.

position_check=

## 5. Questions added to the GNet support e-mail (A-14)

The e-mail to **support@grdd.net** drafted in `99-OWNER-ACTIONS.md` section 1 had not been sent, so six questions were
added to it as numbers 5 to 10: what the robot check FI-17 reads and what turns it into Pass; positions until the
drop-off; whom the one-call-per-second limit counts; whether our login's token is accepted by the location service;
what the optional `status` field does; what GNet answers outside the trip. Its subject line now names FI-17. There is no
second e-mail.

The e-mail carries no credential, no price and no passenger data. Send it from the business mailbox; it can go today.

gnet_questions=added

support_email=later

**Provisional.** Recorded on 2026-12-23 on the orchestrator's instruction to proceed with recommended options. You have
not been asked and have not answered: the choices of section 2 and the sentences of section 3 are not confirmed, and the
e-mail has **not** been sent. When you review this page, reply "confirmed" or "change" with the item numbers, and send
the e-mail from the business mailbox. Then change `owner_choices=` (section 2), the line above and the one in
`99-OWNER-ACTIONS.md` to what you decided.

### Changes requested by the owner

None received yet.

## 6. Deploy day, in this order

1. **Apply and deploy, with position sharing off.** The orchestrator applies 116, 117, 121, 122 and 123, reloads the
   schema cache and deploys the code the same day (`101-11-LIVE-APPLY.md`, "Deploy order"). Nothing is merged before
   the migrations are applied.
   - You see: nothing new about positions. No status line on the driver's screen, no sentence in the dialog, no
     "Driver position" line in a booking, no chip.
2. **Check A** (section 4).
   - You see: the verdict lines. Stop here if it did not succeed.
3. **Upstash and Vercel check** (section 7).
4. **Switch on.** In Vercel, project `prestigo-site`, Production, set `GNET_POSITION_SHARING` to `on` and redeploy.
   - You see: on a partner trip on its way, the driver's status line; in the "On my way" dialog, the new sentence; in
     the booking view, the "Driver position" line. The function log should hold no line starting
     `[gnet-position-info]`; such a line means migration 123 is missing or a read failed.
   - You see also: the first position of the test trip is answered 200, not 408 or 413. Look in the hosting's request
     log for the position address of the trip (it ends in `/position`). 408 means the position did not arrive within 2
     seconds, 413 that it was larger than expected: switch off again and tell the orchestrator which one you saw.

position_switch=

5. **Phone checks** (section 8).
6. **Check B** during the first robot run (section 4).

**To switch off again:** remove the setting, or give it any other value, and redeploy. No code change is needed.

## 7. Before switching on: Upstash and Vercel

- One position costs about 7 billed Upstash commands. One partner trip of about an hour is about 120 positions, so
  about **840 commands per trip**. At five partner trips a day that is about 126,000 a month. (An estimate, not a
  measurement. Upstash's Free plan listed 500K commands a month when the research read it.)
- Some routes refuse when Upstash cannot answer: the admin login, the site's account login, the driver sign-in codes
  and the Chatwoot side panel. They **stop working when the monthly quota is used up**.
- Read the plan and this month's usage in the Upstash console, and the plan in the Vercel dashboard.

upstash_check=

## 8. Phone checks

All need the switch on. Use a test partner trip and the test driver, except check 8. Results are blank until you run
them.

| # | Check | Why | iOS Safari | Installed iOS app | Android Chrome |
|---|-------|-----|------------|-------------------|----------------|
| 1 | Right after "On my way" the phone asks for Location | No browser or phone was available to us | | | |
| 2 | Opening a trip that is already on its way also asks | A prompt without a tap can behave differently | | | |
| 3 | Refuse once: the line says Location is off and the steps still work. Then allow it in the phone settings and return: sharing starts | This is the way back the sentence promises | | | |
| 4 | With the trip screen open, the screen stays awake for five minutes | Positions stop when the screen sleeps | | | |
| 5 | Open the navigation app for two minutes and return: the line says paused, then sharing | Real behaviour of a hidden page is unknown | | | |
| 6 | The installed iOS app on your iOS version keeps the screen awake | Keeping the screen awake there needs iOS 18.4 | | | |
| 7 | Battery after a 30-minute approach is acceptable | High-accuracy position uses power | | | |
| 8 | The trip screen of a site booking never asks for Location for this feature (the stop marks of a booking with stops still ask, as before) | Only partner trips are shared | | | |
| 9 | With the car standing still for some minutes, the line stays at sharing | A phone may report nothing new for a standing car | | | |
| 10 | The long "Location is off" sentence reads well on a narrow screen and can be seen without scrolling | The layout was never looked at | | | |
| 13 | Allow only an approximate position (iPhone: Precise Location off for the browser or the installed app; Android: approximate location only). After about a minute with the trip screen left open the line says the phone has no position and the booking view says "not shared". Switch precise location on and return: sharing starts | What a real phone reports in this mode is unknown | | | |
| 14 | With the screen reader on (VoiceOver, TalkBack), it speaks the first sentence of the line after "On my way", also when that sentence is "Location is off ..." | No screen reader was tried | | | |
| 15 | On a narrow screen (360 px), before "On my way", the empty line adds no gap to the trip screen | The line's place is now always on the screen | | | |
| 16 | Refuse Location, return to the screen without allowing it and wait over a minute: it still says "Location is off" | A silent phone must not turn into "no position" | | | |
| 17 | Open the navigation app before the first position was sent and return: the line shows "Getting your position…", not "Sharing was paused ..." | "Paused" is only for something that was shared | | | |
| 18 | Come back from another app after more than a minute: the line says paused, then sharing. It must not say "no position" at the moment you return; note whether it says so during the following minute | Time in another app must not count against the phone | | | |
| 19 | Only when it happens: while "On my way" has not reached GNet for more than half a minute, the amber line "Your phone has a position, but ..." reads well on a narrow screen | It is three or four lines long | | | |

Screens to look at in a browser after the deploy:

| # | Check | Result |
|---|-------|--------|
| 11 | The "Driver position" line at the end of "GNet status delivery": wrapping, spacing and amber text, desktop and phone width | |
| 12 | The chip "No position" in a narrow board column. A card with three flags before it puts it into the "+N" chip, whose title names it. A touch screen does not show chip titles; the booking view line says the reason | |

## 9. Legal check (yours, not engineering)

A driver's position is personal data of a worker. It is passed to a company outside: GNet, and through it the partner.
The screen tells him. Whether his contract or the company's privacy notice for drivers must say so is your check. If
the answer asks for a recorded consent, that is a small follow-up (not built).

legal_check=

## 10. For Phase 102 (the robot run)

- The robot's FI-17 check needs a device with the test driver's trip screen open and Location allowed while the
  reservation is EN_ROUTE and ON_LOCATION. Keep it open for at least five minutes of EN_ROUTE.
- The screen starts sharing right after "On my way". If the status is changed in the admin, the screen notices within
  about 30 seconds.
- The switch must be on and Check A passed before the run.
- Before the run, copy the wording of the FI-17 row of the baseline report
  (`0494892c-43b5-469e-a06a-87c3073e9e72`, GNet dashboard, Integration robot, Certification) here:

fi17_wording=

## Deferred to deploy day

Nothing below is passed. Each item is open until a person has run it. A failure in any of them is a defect of this
phase, except a refusal by GNet itself (a question for GNet). While 123 is not applied, a SQL defect is fixed in that
file; after the apply it goes into a new migration.

- [ ] Live apply of 123 after 116, 117, 121 and 122, the smoke of 123 (`SMOKE_OK_123`) and the purge smoke of 122 run
      again. The smoke of 123 has 37 steps and the migration adds ten columns. On hold, see `101-11-LIVE-APPLY.md`.
      Plans 101-11, 101-01, 101-02, 101-15; truth: the delivery facts and the window decision work on the real database,
      and nothing is left behind
- [ ] Check A: GNet accepts one position from our login and gives it back (section 4). Plans 101-10, 101-03; truth: the
      location service takes our token and our wire format
- [ ] Upstash plan and usage, and the Vercel plan, read before the switch (section 7). Plans 101-05, 101-13; truth: the
      quota leaves room for about 840 commands per partner trip
- [ ] The switch on: `GNET_POSITION_SHARING` set to `on` in Vercel Production and redeployed (section 6). Plan 101-11
      for the order; truth: nothing is switched on before the apply and Check A
- [ ] The permission prompt after "On my way" and on opening a trip already on its way, on iOS Safari, the installed
      iOS app and Android Chrome (checks 1, 2). Plans 101-06, 101-07; truth: the driver is asked when the window opens
- [ ] A refused permission shows the help sentence, the steps still work, and allowing it again restarts sharing
      (check 3). Plan 101-07; truth: the driver has a clear prompt and the trip is never blocked
- [ ] The screen stays awake while sharing; sharing pauses with another app in front and resumes on return (checks 4,
      5, 6). Plan 101-06; truth: positions flow while the driver has the trip open
- [ ] A standing car stays at sharing, battery use is acceptable, the long sentence reads well on a narrow screen
      (checks 7, 9, 10). Plans 101-06, 101-07; truth: the feature is usable on a real phone
- [ ] Positions reach GNet during a trip with gaps under two minutes: Check B, and a growing count in the booking view.
      Plans 101-05, 101-06, 101-08, 101-09; truth: success criterion 1, and dispatch sees whether positions arrive
- [ ] Nothing is sent after "Passenger on board": the count stops and a `--read-only` run shows no newer timestamp (or
      no position after two minutes). Plans 101-01, 101-05; truth: success criterion 2
- [ ] The driver's line, the booking view line and the board chip look right (checks 10, 11, 12). Plans 101-07, 101-09;
      truth: success criterion 3 on real screens
- [ ] At most two exchange log rows for a trip, with latitude and longitude masked. Plans 101-04, 101-14; truth: the
      evidence of the call holds no position
- [ ] The function log of a trip holds no coordinate (lines starting `[driver/position]`, `[gnet/position]`,
      `[gnet-position-info]`, `[gnet/exchange-log]`). Plans 101-05, 101-14; truth: no coordinate is logged
- [ ] Status delivery keeps working during a trip that shares positions, and positions cause no more than one GNet
      sign-in in 15 minutes. Plans 101-03, 101-13; truth: the status push is never affected
- [ ] The trip screen of a site booking never asks for Location for this feature (check 8). Plan 101-07; truth: only
      partner trips are shared
- [ ] Robot check FI-17 (Phase 102, section 10); truth: GNet's own check of STAT-08
- [ ] Legal check of the drivers' contract or privacy notice (section 9); truth: passing a driver's position to GNet is
      covered
- [ ] GNet support answers the e-mail (first send it: `support_email=later`)
- [ ] Optional: Check C, one run against a closed gnettest reservation (section 4)
- [ ] The first position of the test trip is answered 200, not 408 or 413 (section 6, step 4). Plan 101-17; truth: a
      real phone's position arrives within the limits of the position address
- [ ] A phone with approximate location only ends in "no position" on the screen and "not shared" in the office
      (check 13). Plans 101-18, 101-20; truth: a phone that cannot share says so
- [ ] A screen reader speaks the first sentence of the driver's line (check 14). Plan 101-21; truth: the sentence is
      announced
- [ ] A driver put on a trip that is already on its way reads "waiting for the first position" in the booking view for
      two minutes before "none" (item 35). Plan 101-20; truth: a new driver is not reported silent at once
- [ ] After a token GNet refused, the booking view shows the newest failure code and the trip signs in again after 15
      minutes at the earliest (items 23 and 24). Plans 101-15, 101-16; truth: one refusal neither hides later failures
      nor stops the trip for good
- [ ] The other phone checks that came with the review fixes (checks 15 to 19). Plans 101-18, 101-19, 101-21; truth: the
      line says what is true after a return, a refusal and a wait
