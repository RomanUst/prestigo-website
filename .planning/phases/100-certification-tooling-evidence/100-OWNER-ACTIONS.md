# Phase 100 — owner actions

Everything Phase 100 still needs from you, on one page: the choices made for you, the order of deploy day, the purge
as a listing, and the checks that need a browser, a phone, a mailbox or the GNet robot.

## 1. Where things stand

**State on 2026-12-22.**

- **Applied:** none of the migrations 116, 117, 121, 122. Each is `decision=hold` (see `99-11-LIVE-APPLY.md` and
  `100-26-LIVE-APPLY.md`). Migration 120 is live.
- **Deployed:** nothing of Phases 97 to 100. The branch `docs/97-context` is not pushed.
- **What you can do today:** read section 2 and change what you want, and send the e-mail to GNet (section 3).
  Everything else waits for the apply and the deploy.
- **Not proven yet:** no SQL of 116, 117, 121 or 122 has run on a database, and no screen has been opened in a browser.

### Fixed: a vehicle that could not be read is no longer shown as "no vehicle"

Before, when the vehicle of a trip could not be read, the GNet status block of the booking view printed
`Vehicle: not chosen. GNet has no vehicle details.`, and the bookings list and the board printed `No vehicle`. It is
fixed in the code and reaches the screen with the deploy. New sentences (provisional copy):

- GNet status block and bookings list row: `Could not read the assigned vehicle. Reload the bookings list.`
- Board card: a grey chip `Vehicle not read`, with the same sentence as its hover text.

A vehicle that really was not chosen reads as before. The booking view of a finished trip still shows `-` under
`Assigned vehicle` when the car could not be read.

## 2. Owner choices awaiting confirmation (recommended option applied)

You have not confirmed any of these. You told the orchestrator to go on with the recommended options, so each one is
built as recommended and can be changed. "Code today" says what is built. Reply with the item numbers you want
changed. The gap-closure choices also stand in `100-REVIEW-DISPOSITION.md`.

### 2A. Choices that live in SQL — decide these BEFORE the apply

Until the apply, the change goes into migration 121 or 122. After the apply it needs a new migration.

1. **[SQL] What happens to existing reservations when a partner is switched to Test sender?** (D-03; plans 100-01,
   100-16)
   - Recommended: switching on marks all existing reservations of that partner as test. Switching off affects only new
     ones. The service record (no account number) can never be a test sender.
   - Alternative: the switch affects only future reservations, and the old ones are marked once by a separate step.
   - Cost to change: low (one database function and one dialog).
   - Code today: as recommended.

2. **[SQL] Who receives notices about a test reservation?** (D-08 / D-09; plans 100-01, 100-09 to 100-12, 100-15,
   100-28)
   - Recommended: a test reservation takes only a driver marked Test driver, and a test driver takes only test
     reservations. The office cannot override it. The test driver gets the normal notices, with no added word.
   - Alternative: no driver notice of any kind for a test reservation; any driver may be assigned; your driver checks
     move to the pilot trip.
   - Cost to change: medium (the database column and rule are in place; switching to silence is a small code change).
   - Code today: as recommended, refused by the server and by a database rule.

3. **[SQL] A Test sender switched on by mistake** (A-14, choice G-2; plans 100-31, 100-37, 100-40)
   - What the mistake does: switching it on for a real partner marks all its reservations as test. They leave the
     statistics, their office calendar events are removed and their real drivers get no more notices. Turning the
     switch off alone only affects new reservations (D-03).
   - Recommended: after switching off, the same window asks "Also restore its N reservations to real". The default
     answer is "Leave them TEST". The restore button works only after the partner's account number was typed. This
     is how you restore its reservations to real. The restore is refused while the sender is on, and as a whole while
     a test driver is assigned to any one of the reservations. A partner that is already off has a control
     "Restore TEST reservations to real..." under its switch. While the evidence hold is on, the purge cannot remove
     the reservations of a test sender, so a mistake deletes nothing.
   - Alternative: no restore in the admin, and two repair statements written here for you to run.
   - Cost to change: medium (remove the database function and the second step of the screen).
   - Code today: as recommended. The typed account number is checked on the screen and again by the server: the route
     reads the stored account number of that partner and refuses any other value, and a partner without one, before it
     calls the database. The database itself has no such guard. Over the restore question the window title is
     `Edit partner`; with nothing to restore the only button reads `Keep as it is`. A restore refused for another reason (partner gone, expired sign-in) shows the
     existing sentence "Could not change the test sender setting...".

**Do not restore the reservations of gnettest. If it happened, switch the sender on again: every reservation is marked TEST again and its office calendar event is removed.**

Why this needs saying: the database refuses a restore only while the sender is on or while a test driver is assigned,
and the gnettest reservations that exist today have no test driver. Restored, they would count in revenue statistics,
appear in the office calendar and leave the list of reservations kept as evidence. Never restore them; switch the
sender back on instead. The purge script's line about switched-off senders now says:
`Switch the sender on to list them. Restore them to real in the admin only if that sender was marked test by mistake, never for the certification test sender.`

4. **[SQL] What record is kept of who switched or restored a sender?** (planner addition, choice G-9; plans 100-01,
   100-31)
   - Recommended: two columns on the partner record (who, when). A restore overwrites the trace of the earlier switch.
     Nothing shows them in this phase.
   - Alternative: a separate audit table.
   - Cost to change: low before the apply; a new migration after it.
   - Code today: the two columns, overwritten by each switch or restore.

5. **[SQL] How are the gnettest bookings protected until GNet signs off?** (D-16; plans 100-01, 100-04)
   - Recommended: an evidence hold per test sender, on by default. The purge keeps every reservation of a sender on
     hold. Nothing in this phase turns the hold off; that is Phase 102.
   - Alternative: a hold per reservation, or no technical lock and only a written rule.
   - Cost to change: medium (a per-reservation hold needs a new column and a way to set it).
   - Code today: as recommended.

6. **[SQL] Do test reservations count in the revenue statistics?** (D-06; plans 100-02, 100-08)
   - Recommended: no, in none of the figures on the statistics page.
   - Alternative: count them.
   - Cost to change: low (one database function and the direct queries of the statistics page).
   - Code today: left out in the database function and in the page's own queries.

7. **[SQL] What if one reservation to be purged shows money?** (D-14; plans 100-04, 100-05)
   - Recommended: only a test reservation of a test sender with the hold off can be removed, and any trace of money on
     one of them stops the whole run.
   - Alternative: leave out that one reservation and remove the rest.
   - Cost to change: low before the apply; a new migration after it.
   - Code today: the whole run stops.

8. **[SQL] How large and how careful is one purge run?** (planner decisions; plans 100-04, 100-05)
   - Recommended: at most 500 reservations in one run, and the run is refused when the database has a table with a
     booking number that the purge does not know.
   - Alternative: another limit, or no column check.
   - Cost to change: low before the apply.
   - Code today: as recommended. A booking linked to another booking also stops the run.

9. **[SQL] What else holds back a purge?** (executor choices; plans 100-04, 100-05)
   - Recommended: an erasure request that is not completed (previewed, confirmed, running or failed) blocks the run.
     A booking with rows from two senders is kept if either sender is on hold.
   - Alternative: let an unfinished erasure through, or judge such a booking by one sender only.
   - Cost to change: low before the apply.
   - Code today: as recommended. A booking with a row of any real sender is never removed.

10. **[SQL] Reservations of a sender that was switched off again** (plans 100-32, 100-33)
    - Recommended: the purge listing only counts them ("Not listed: ..."); it does not list them.
    - Alternative: a fourth list in the listing.
    - Cost to change: low before the apply.
    - Code today: a count. It also takes a test reservation whose GNet row has no sender.

11. **[SQL] Numbers and number of the database files** (A-09, A-13, choice G-1; plan 100-30)
    - Recommended: two new migrations on top of 116 and 117, numbered 121 and 122 (renumbered from 118 and 119 so that
      they sort after the live 120). Apply order: 116, 117, 121, 122.
    - Alternative: none needed; any number that sorts after every applied migration works.
    - Cost to change: low before the apply (rename again).
    - Code today: 121 and 122. They are checked again on apply day.

12. **[SQL] How is a new robot reservation marked as test?** (A-10; plan 100-01)
    - Recommended: a database trigger marks it in the same step that stores it; the intake functions are not rewritten.
    - Alternative: rewrite the intake function.
    - Cost to change: low before the apply.
    - Code today: the trigger.

### 2B. Drivers, calendar and records (code; can be changed at any time)

13. **What happens to assignments when the two switches change?** (A-06; plans 100-09, 100-10, 100-28)
    - Recommended: a sender can be switched at any time, and a real driver already assigned stays (shown in the booking
      view). A driver cannot be marked Test driver while he holds a live real trip, and cannot be unmarked while he
      holds a live TEST reservation. So on deploy day: sender first, then driver.
    - Alternative: flag the driver first, with a warning instead of a refusal.
    - Cost to change: low (one route).
    - Code today: as recommended.

14. **When a real driver is held back, who is told?** (plans 100-09, 100-11, 100-12, 100-15)
    - Recommended: nobody new. The office answer on screen does not say it, no e-mail log row is written, and a real
      driver left on a booking that became test is not told that it was cancelled. Only the partner-change mail to the
      office says why the driver was not told. Cancel alerts name the driver as before.
    - Alternative: tell the office on screen each time.
    - Cost to change: low.
    - Code today: as recommended; one server log line records each held-back notice.

15. **What if the database cannot say whether the driver is a test driver?** (plans 100-09, 100-11, 100-12, 100-15)
    - Recommended: a real booking still works (assignment goes through, notice is sent, no `[TEST]` in the subject). A
      test booking is refused.
    - Alternative: refuse and send nothing whenever the read fails.
    - Cost to change: low.
    - Code today: as recommended.

16. **Does the Test driver switch ask for a confirmation?** (UI 9; plan 100-10)
    - Recommended: no; it is saved with the driver form.
    - Alternative: a confirm step that lists the driver's open trips.
    - Cost to change: low (screen only).
    - Code today: saved with the form.

17. **Which drivers do the pickers offer?** (UI 10; plan 100-28)
    - Recommended: only drivers that fit the booking. A real driver left on a TEST reservation is shown in the booking
      view only, with an amber chip; the board has no flag.
    - Alternative: show all drivers and disable the ones that do not fit.
    - Cost to change: low (screen only).
    - Code today: as recommended. When the only test driver is already assigned, "Change driver" shows
      `No test driver` with the hint and without the "none marked" line.

18. **Where does the driver see the TEST mark?** (UI 11, D-10; plans 100-20, 100-21)
    - Recommended: on every driver screen that shows the trip. Driver e-mails and pushes get no new word.
    - Alternative: also put `TEST` into the test driver's e-mails and pushes.
    - Cost to change: low.
    - Code today: screens only.

19. **The old trip link of a cancelled test trip** (plan 100-21)
    - Recommended: leave it as "Booking {reference}" without `TEST`.
    - Alternative: add `· TEST` there too.
    - Cost to change: low.
    - Code today: no mark on that one page.

20. **Office calendar: nothing at all, or a separate test calendar?** (D-07; plan 100-08)
    - Recommended: test reservations never appear in the office calendar. They are copied to a second calendar only
      if its id is set in `GOOGLE_CALENDAR_TEST_ID` (the setting name was chosen during planning). A value equal to
      the office calendar id is ignored.
    - Alternative: no calendar for test reservations at all; the calendar checks move to the pilot trip.
    - Cost to change: low (one branch in one function).
    - Code today: as recommended; the setting is not set.

21. **Records in CRM, identity registry and chat** (A-05; plans 100-05, 100-07)
    - Recommended: from now on a test reservation creates none. Records that the existing robot bookings already
      created stay as they are (see section 7). A later purge removes the booking and everything on it, but keeps the
      contact identity, the CRM lead and the chat contact.
    - Alternative: clean those records by hand or through the erasure flow (Phase 102).
    - Cost to change: low.
    - Code today: two skip rules only.

22. **The new-partner e-mail has no [TEST] prefix** (D-11; plan 100-15)
    - D-11 lists it. It is sent on the first reservation of an account nobody has seen yet, when the partner cannot be
      a test sender. The other six office subjects carry the prefix.
    - Recommended: leave that e-mail without the prefix.
    - Alternative: add the prefix there too, as D-11 says (it needs another way to know that the sender is a test one).
    - Cost to change: low.
    - Code today: never prefixed.

### 2C. List, board, calendar and booking view (screen code)

23. **Filter wording and default** (D-13, UI 2; plans 100-02, 100-17)
    - Recommended: `With test` / `Hide test` / `Only test`, starting on `With test`: test reservations stay visible.
    - Alternative: start on `Hide test`, so robot runs are out of sight until asked for.
    - Cost to change: low.
    - Code today: as recommended.

24. **Does the filter also change Board and Calendar?** (UI 3; plan 100-17)
    - Recommended: no, the list only. Board and Calendar always show test reservations.
    - Alternative: one shared filter for all three views.
    - Cost to change: low.
    - Code today: list only.

25. **Do the Today and This week cards count test reservations?** (UI 4; plan 100-17)
    - Recommended: never.
    - Alternative: they follow the list filter.
    - Cost to change: low.
    - Code today: never counted.

26. **What does the list show when the database cannot apply the test filter?** (choice G-6; plans 100-37, 100-42)
    - Recommended: the rows of the page are filtered, the totals are not, and a sign says `Test filter unavailable`
      (heading in the warning colour, sentence muted).
    - Alternative: answer an error instead of a list.
    - Cost to change: low (one branch of the route).
    - Code today: as recommended.

27. **Colour of the marks** (UI 1; plans 100-10, 100-17, 100-19)
    - Recommended: grey for `TEST`, `Test sender` and `Test driver`.
    - Alternative: violet, more eye-catching, but violet already means "en route".
    - Cost to change: low.
    - Code today: grey.

28. **TEST mark on the board card** (UI 5; plan 100-18)
    - Recommended: its own row under the reference, always visible.
    - Alternative: the first flag, which uses one of the three flag places.
    - Cost to change: low.
    - Code today: own row.

29. **TEST mark in the calendar** (UI 6; plan 100-18)
    - Recommended: the word `TEST` and a dashed border, no new colour.
    - Alternative: the word only.
    - Cost to change: low.
    - Code today: word and dashed border.

30. **One sentence in the booking view about what "test" means** (UI 7; plan 100-19)
    - Recommended: show it.
    - Alternative: the chip alone.
    - Cost to change: low.
    - Code today: shown.

31. **Where is the Test sender switch?** (UI 8; plan 100-16)
    - Recommended: in the partner edit form, with a confirm step inside the same window and a red confirm button.
    - Alternative: a row action in the Partners table.
    - Cost to change: low (screen only).
    - Code today: as recommended. Small additions: the trip list of the confirm step shows the admin's status names; a
      line under it covers finished trips; when everything is marked already the count line reads
      `0 existing reservations of this partner will be marked TEST.`

### 2D. Exchange log and GNet evidence (code)

32. **Where is the evidence shown?** (D-26, UI 12; plans 100-19, 100-29)
    - Recommended: a "GNet evidence" section inside the booking view, under the change history, closed by default, with
      the robot check ids in the headings and read-only notes. The old field is renamed `GNet status delivery`. The
      pickup time zone is not shown.
    - Alternative: the section right under the GNet fields at the top (or a separate page per booking), keeping the old
      label.
    - Cost to change: low (screen only).
    - Code today: as recommended.

33. **A general Exchange log tab in the GNet section** (D-30, UI 14; plans 100-22, 100-24)
    - Recommended: yes, a third tab that also shows requests that never became a booking; read only; search by
      transaction id plus `Only requests without a booking`; 50 rows at a time.
    - Alternative: no tab (the log only inside a booking), or the search only.
    - Cost to change: low.
    - Code today: the tab, as recommended.

34. **Search by transaction id: whole id or part of it?** (plan 100-22)
    - Recommended: the whole id only.
    - Alternative: find by part of an id.
    - Cost to change: low.
    - Code today: whole id, spaces around your input removed. An id a partner stored with such spaces is not found.

35. **How does the log tab page?** (planner decision; plan 100-22)
    - Recommended: ordinary queries that continue from the last row shown; no new database function.
    - Alternative: a database function for the paging.
    - Cost to change: low (code; a function would need a new migration after the apply).
    - Code today: as recommended.

36. **How does the exchange list read?** (UI 13; plans 100-22, 100-23)
    - Recommended: Prague time with seconds, one time per exchange; `OK` / `Refused` / `Error` for our answers and `OK`
      / `Failed` / `No answer` for GNet's; a JSON is loaded when opened; markers `[redacted]` and `[not stored]`.
    - Alternative: load every JSON with the section, so "copy all" is one press.
    - Cost to change: low.
    - Code today: as recommended. A body kept as text is shown as received; the day the log started is the Prague
      calendar day, and a booking made that day is not called "older than the log".

37. **Small behaviour of the log tab** (plans 100-24, 100-38)
    - Recommended: a row without an HTTP status reads `No HTTP answer`; an empty search removes the active search;
      "Refresh log" and a filter change close opened rows, "Show 50 older" keeps them open; search plus checkbox has
      its own empty text.
    - Alternative: any other behaviour you prefer.
    - Cost to change: low.
    - Code today: as recommended.

38. **How long is the exchange log kept?** (D-23; plans 100-03, 100-05)
    - Recommended: as long as the booking exists; removed by the purge, blanked by a GDPR erasure; no cleanup by age.
    - Alternative: blank the bodies after a fixed time (for example 12 months).
    - Cost to change: low (a scheduled cleanup can be added).
    - Code today: as recommended.

39. **Is GNet's `griddID` kept in stored bodies?** (A-03; plan 100-06)
    - Recommended: keep; it is an account identifier, not a password.
    - Alternative: remove it.
    - Cost to change: low.
    - Code today: kept.

40. **What is stored for a request that never became a booking?** (A-04, narrowed by A-15, choice G-3; plans 100-06,
    100-34)
    - Recommended: only ids, codes, counts, times and the sender's account number. No address, landmark, city, flight,
      coordinates, note, person or unknown field. You then see that a refused request had a pickup address, not what it
      was. Of our own answer it keeps the result, our fixed message, the ids, our quoted amount and the currency.
    - Alternative: keep full bodies and blank such rows after, for example, 30 days (needs a scheduled job).
    - Cost to change: low (one list in one file).
    - Code today: the strict list.

41. **A refused UPDATE that was not linked to its booking** (plan 100-13)
    - Recommended: an UPDATE refused before the stored booking is read is stored with the transaction id only, without
      names and notes, although a booking may exist.
    - Alternative: one extra lookup while GNet waits for the answer, to link it.
    - Cost to change: low.
    - Code today: stored by transaction id only.

42. **Rows written for a booking that was already erased** (A-16, choice G-4; plan 100-36)
    - Recommended: stored without personal data, also when the "erased" flag cannot be read.
    - Alternative: keep the full body when the flag cannot be read (more evidence, less data protection).
    - Cost to change: low (one line).
    - Code today: stored without personal data in both cases.

43. **How strict is the password and token filter of the log?** (plan 100-35)
    - Recommended: strict. A "Basic" or "Bearer" value counts from 12 characters; harmless names such as `loginCount`
      or `sessionTime` are hidden too.
    - Alternative: a narrower filter that keeps those names.
    - Cost to change: low.
    - Code today: strict.

44. **A copy control, and the question to GNet** (A-11; plans 100-23, 100-27)
    - Recommended: a `Copy JSON` button next to a shown JSON, and one question added to the support e-mail already
      drafted (section 3).
    - Alternative: no copy control, or a separate e-mail.
    - Cost to change: low.
    - Code today: the button is built; the question is added to the draft.

45. **Do evidence items 6 to 8 refresh by themselves?** (choice G-7; plan 100-39)
    - Recommended: no. They show when they were loaded, with `Reload evidence`. The loaded-at line stands between
      item 5 and item 6.
    - Alternative: refetch when the booking on screen changes; or the line beside the button with another sentence.
    - Cost to change: low.
    - Code today: dated, with a reload.

46. **Colour of the "Refused" chip in the evidence** (choice G-8; plans 100-29, 100-39)
    - Recommended: the danger colour, as the screen contract says.
    - Alternative: amber, and change the contract.
    - Cost to change: low.
    - Code today: danger. The word "Refused" in the exchange list stays amber.

### 2E. The purge (code)

47. **How is the purge run?** (D-15; plan 100-25)
    - Recommended: a script you run in your terminal; it lists first and removes only after a typed sentence with the
      count. No button in the admin.
    - Alternative: a button in the GNet admin section with the same two steps.
    - Cost to change: low to medium (a new admin screen on the same database functions).
    - Code today: `scripts/gnet-test-purge.sh`; `--delete` is accepted only after the address, the run record names
      `gnet-test-purge:` and your computer user, and a blocked row shows reference and reason.

48. **May the delete be fed by a pipe or a script?** (A-17, choice G-5; plan 100-33)
    - Recommended: no; delete mode runs only from a terminal.
    - Alternative: allow piped input and rely on the database checks.
    - Cost to change: low (one check).
    - Code today: terminal only. Listing still accepts a piped key.

49. **Is the evidence hold shown in the admin?** (UI 15; plan 100-16)
    - Recommended: not shown and not editable in this phase.
    - Alternative: a read-only line `Kept as evidence` on the partner.
    - Cost to change: low.
    - Code today: not shown.

### Technical corrections that also count as provisional

Decisions of the orchestrator that you are not asked to weigh unless you want to.

| Id | What it says |
|----|--------------|
| A-01 | The list filter is a database change (one more argument of the list function, in migration 121) |
| A-02 | Outgoing status pushes are recorded in two places of the code |
| A-07 | The evidence reads all partner requests of the booking, not only the unreviewed ones |
| A-08 | The evidence shows all eight kinds of notes |
| A-12 | Where the first wording did not fit the screens, the screen contract wins (for example `With test` instead of "All") |

### New and changed sentences on screen (provisional copy)

Quoted as built. Words in `{braces}` are filled in by the screen.

**GNet > Partners (switch, confirm step, restore)**

Two sentences of the screen contract are replaced:

- Under a switch that is on. Was: "On. New reservations from this partner arrive marked TEST. Turning it off does not
  unmark reservations that are already TEST." Now:
  - `On. New reservations from this partner arrive marked TEST. Turning it off affects only new reservations; restoring the marked ones to real is a separate step.`
- Last line of the turn-on confirm. Was: "This cannot be undone here. Turning the switch off later only affects new
  reservations." Now:
  - `Turning the switch off later affects only new reservations. Restoring the marked ones to real is a separate step.`

New:

- `Could not confirm the change. Close this window and check the partner before trying again.`
- `{n} reservations of this partner are still marked TEST.`
- `1 reservation of this partner is still marked TEST.`
- `If you restore them, these {n} reservations will count in revenue statistics, appear in the office calendar and take real drivers again.`
- `If you restore it, this 1 reservation will count in revenue statistics, appear in the office calendar and take real drivers again.`
- `Restore them only if this partner was marked as a test sender by mistake. If this is the certification test sender, leave them TEST. Switching the sender on again marks them TEST again.`
- `Account number of this partner: {account number}`
- `Type the account number to restore`
- `Leave them TEST`
- `Also restore its {n} reservations to real`
- `Also restore its 1 reservation to real`
- `Restoring...`
- `{n} of them have a test driver assigned. Change the driver first.`
- `1 of them has a test driver assigned. Change the driver first.`
- `This partner has no reservations marked TEST.`
- `Restore TEST reservations to real...`
- `This partner is a test sender again. Turn the switch off first.`
- `The account number does not match this partner. Nothing was restored.`
- `{n} reservations of {name} restored to real.`
- `1 reservation of {name} restored to real.`
- `{name} is now a test sender. {n} reservations of this partner are marked TEST.`
- `{name} is now a test sender. 1 reservation of this partner is marked TEST.`
- `The first 200 are listed.`
- `Completed, cancelled and no-show trips need no change.`

The sentence `Could not change the test sender setting. Nothing was changed. Try again.` is unchanged, but is now shown
only when it is proven.

**Driver assignment** (the existing hint about a test booking stays above the second sentence; in "Change vehicle" the
sentence stands under the driver's name)

- `A TEST booking takes only a test driver, and a real booking never does. Reload the page and choose again.`
- `Could not load the drivers. Close this window and open the booking again.`
- `Drivers unavailable`

**Bookings list**

- `Test filter unavailable`
- `The database could not filter by test bookings. The rows on this page are filtered; the page count includes every booking. Reload the page to try again.`
- `Vehicle not read` (board card; the list row uses the sentence about the assigned vehicle below)

**Booking view, GNet evidence**

- `Could not read this part. Reload the bookings list.`
- `Could not read the partner's vehicle request. Reload the bookings list.`
- `Notes (stored before per-field notes)`
- `Could not load the partner requests and the exchange.`
- `The fields above come from the booking.`
- `Partner changes, partner cancel and the exchange were loaded at {time}. The fields above follow the booking.`
- `Could not reload. The answer below is from {time}.`
- `Could not read the assigned vehicle. Reload the bookings list.`
- `Could not read the structured address parts of the pickup and drop-off. Reload the bookings list.`

**Exchange log tab and exchange list**

- `No request without a booking has this transaction ID`
- `The match is exact. Untick "Only requests without a booking" to see an exchange that became a booking.`
- `This part could not be shown. Reload the page.`
- `[not stored] is a value we do not keep for a request without a booking or for an erased booking: passenger and contact details, addresses, notes and fields we do not know.`
- `A request that did not become a booking is kept without passenger details, addresses and notes.`

**Office e-mail about a partner change**

- `Driver told about the change: no (this is a test reservation and he is not a test driver)`
- `The removed driver is not told: this is a test reservation and he is not a test driver.`

**Purge script (terminal)**

- `Delete mode must be run from a terminal. Nothing was removed.`
- `Not listed: {n} test reservations of senders that are switched off. They cannot be removed. Switch the sender on to list them. Restore them to real in the admin only if that sender was marked test by mistake, never for the certification test sender.`
- `Not listed: 1 test reservation of a sender that is switched off. It cannot be removed. Switch the sender on to list it. Restore it to real in the admin only if that sender was marked test by mistake, never for the certification test sender.`
- `The delete request ended with HTTP 408.`

### Three notes

- Releasing a sender's evidence hold is the single act that makes its reservations deletable. It needs the same care as
  the delete itself: a partner reservation never has a payment trace, so the money check does not protect it.
- The migrations of this phase are 121 and 122 (renumbered from 118 and 119 so that they sort after the live 120). The
  apply order is 116, 117, 121, 122.
- The listing of the purge script now also counts test reservations of senders that are switched off.

owner_choices=provisional

**Provisional.** Set by the orchestrator on 2026-12-22, on the owner's instruction to proceed with recommended options;
the owner can change it. Reply `confirmed`, or `change` with the item numbers and what you want instead.

## 3. Question added to the GNet support e-mail (A-11)

The e-mail to **support@grdd.net** drafted in `99-OWNER-ACTIONS.md` section 1 had not been sent, so one question was
added to it as number 4: what turns "Needs review" into Pass for FI-3, FI-4, FI-5, FI-6, FI-7, FI-20 and FI-23, and
whether the reviewer wants the request, answer and callback JSON, screenshots, or both. There is no second e-mail.

needs_review_question=added

support_email=later

**Provisional.** Set by the orchestrator on 2026-12-22, on the owner's instruction to proceed with recommended options;
the owner can change it. The e-mail has **not** been sent: send it from the business mailbox, then change the line
above (and the one in `99-OWNER-ACTIONS.md`) to `sent`.

## 4. Deploy day, in this order

First the database and the code: apply 116, 117, 121, 122, reload the schema cache, deploy the code the same day
(`100-26-LIVE-APPLY.md`, "Deploy order"). The orchestrator does the apply. Then:

1. **Switch Test sender on for BOTH gnettest partner records.** Admin > GNet > Partners, open each partner.
   - You see: the count of reservations that will be marked, then the reservations that have a driver who is not a
     test driver, and a red button `Mark as test sender`. Opening this step changes nothing.
   - After it: the partner shows `Test sender`, all its reservations show `TEST`, their office calendar events are
     removed, and real drivers get no more notices about them. The evidence hold stays on.
   - On 2026-12-22 the two records held 23 and 4 reservations.
2. **Mark your test driver as Test driver.** Admin > Drivers, open him. Only after step 1.
   - He needs a phone number and a vehicle (for the robot's class, see `99-OWNER-ACTIONS.md` section 3).
   - The switch is refused while he holds a live real trip. A past trip that was never set to completed, cancelled or
     no-show still counts as open: close or reassign it first.
   - After it: he can be assigned to `TEST` reservations. Where step 1 showed a real driver, change him to the test
     driver.
3. **Optional: a test calendar.** Only if you want the calendar checks on robot bookings.
   - Create a second Google calendar (not the office one), share it with the service account with "Make changes to
     events", set `GOOGLE_CALENDAR_TEST_ID` in Vercel Production and redeploy. The Vercel setting needs you.
   - You see test reservations there. One marked before the setting exists appears when it next changes, so set it up
     before step 1 if you want the existing ones at once.
4. **Run the purge listing once** (section 5).

After these steps, the robot pass of Phase 99 (`99-OWNER-ACTIONS.md` section 3) can run. A gnettest booking then takes
only your test driver. Its calendar checks (Phase 99 checks 6 and 7, and "the event is gone from the ops calendar")
can be done only in the test calendar of step 3, because test reservations are never in the office calendar.

## 5. Purge: listing only

Until GNet's sign-off only the listing is run against the live data (D-18). In the Terminal panel, from a checkout that contains the script (the main folder is old until this branch is merged):

```bash
bash scripts/gnet-test-purge.sh https://<project>.supabase.co
```

It asks for the service role key and hides what you type. Do not paste the key into a chat. It removes nothing.

The three lists:

- **Removable** — test reservations that delete mode would remove.
- **Kept as evidence** — test reservations of a sender on evidence hold. They are never removed while the hold is on.
- **Blocked** — reservations that stop a purge, each with the reason.

**Expected:** every gnettest reservation is kept as evidence, **Removable** is empty with count 0, nothing is blocked,
and the last line is `Nothing was removed. This was a listing.` Before 122 is applied the listing ends with
"HTTP 404. Nothing was removed." If it answers HTTP 401, tell the orchestrator: nothing is at risk.

purge_listing=

The delete flag (`--delete`) is **not used** before GNet's sign-off. The hold is released in Phase 102, after the
sign-off is recorded. Nothing in Phase 100 releases it.

## 6. Deploy-day checks

All of these are after the apply and the deploy. Nothing below has been run. A failure is a defect of this phase.

| # | Check | Why | Who | Result |
|---|-------|-----|-----|--------|
| 1 | List at 1280px: a test partner booking in review shows `GNet`, `TEST`, `New partner` under the reference; Status and the arrow stay in view | No browser was used | Owner | |
| 2 | List on a 375px card: the `TEST` chip beside the status chips | Layout | Owner | |
| 3 | Board, narrowest column: the `TEST` row is not clipped; a card with more than three flags still shows `TEST` and `+N` | Layout | Owner | |
| 4 | Calendar, week view with overlapping blocks and month view: `TEST` readable, dashed border visible in light and dark | Layout | Owner | |
| 5 | Booking header at 375px: long reference, chip and close button on one line, header stays on top; the note and chip look right | Layout | Owner | |
| 6 | Grey chip contrast in light, dark and driver theme; the Test driver switch and chip look right | Colour | Owner | |
| 7 | The three filter chips look like their neighbours and wrap cleanly when narrow | Layout | Owner | |
| 8 | Partner confirm step at 1280px and 375px: counts, list with its own scroll, red button; the window cannot be closed while the request runs | Layout | Owner | |
| 9 | Evidence section opens without a scroll jump; the arrow turns (no animation with reduced motion); items 1 to 5 at once, 6 to 8 after | Layout | Owner | |
| 10 | JSON box in both themes and at 375px: lines wrap, scroll inside the box, a very large body | Layout | Owner | |
| 11 | `Copy JSON` on the live site in Chrome and Safari; the pasted text is the full JSON | The clipboard needs the real site | Owner | |
| 12 | Log tab at 1280px and 768px: table scrolls in its box, opened row, `Show 50 older` without a jump, header wraps | Layout | Owner | |
| 13 | Driver phone (Android Chrome and iOS home-screen app) at 360px: chip on offer card, ride row and trip sheet | Real phones | Owner with a driver phone | |
| 14 | `TEST` reads the same in light and dark; `Test sender` and `Test driver` are capitals in dark, sentence case in light | Theme styles | Owner | |
| 15 | On a laptop set to another time zone, exchange times are still Prague time, also in Safari (no raw ISO text) | Browser date handling | Owner | |
| 16 | Keyboard: evidence button, `Reload evidence`, `Address parts`, `Show JSON`, JSON box, `Copy JSON`; focus visible in both themes; a screen reader names the JSON box | Accessibility | Owner | |
| 17 | After the switch, every gnettest reservation shows `TEST` on list, board, calendar and booking view; `Only test` shows them all, `Hide test` none | Real data | Owner | |
| 18 | Exchange log tab: search a booked transaction id with the checkbox ticked; the new empty text shows | New sentence | Owner | |
| 19 | Evidence: the loaded-at and reload-failed lines at 375px, scroll stays while reloading, an open JSON stays open, red "Refused" chip in both themes, look of the greyed reload button | Layout | Owner | |
| 20 | Restore question at 375px and 1280px; focus on `Leave them TEST`, back to the switch on closing; screen reader hears the messages; size of the text control under the switch | Layout | Owner | |
| 21 | Open the restore question of a partner that is off and only read it. **Never confirm it on gnettest or any real partner** | First run against the real database | Owner | |
| 22 | The greyed driver list and its sentence at 375px, from the booking view and the board (needs a forced failure) | Layout | Owner | |
| 23 | The `Test filter unavailable` sign at 1280px and 375px, both themes (needs a forced answer) | Layout | Owner | |
| 24 | Assignment dialog of a test booking with and without a test driver, from booking view and board; the mismatch line | Layout | Owner | |
| 25 | A real GNet booking: an applied change shows old and new values, an accepted cancel shows `Status before the cancel` | Ran only against a test double | Owner | |
| 26 | Test driver gets push and e-mail on a robot reservation, and on a partner change and cancel | Real devices and mailbox | Owner with a driver phone | |
| 27 | A real driver gets nothing about a test reservation | Real devices | Owner | |
| 28 | A gnettest event leaves the office calendar after the switch | Live calendar | Owner | |
| 29 | An office e-mail about a test reservation has `[TEST]` at the start of the subject | Real mailbox | Owner | |
| 30 | The statistics page no longer counts the robot reservations | Real data | Owner | |
| 31 | Robot: CX-1 and CX-3 stay Pass | GNet runs it | Owner | |
| 32 | Robot evidence for FI-3, FI-4, FI-5, FI-6, FI-7, FI-20, FI-23, copied from the exchange list | GNet runs it | Owner | |
| 33 | After the first robot run: one inbound and one outbound exchange of a live booking show real values, and the function log has no `erased_check` line | A failing read would blank the evidence | Owner or orchestrator | |
| 34 | A refused request in the Exchange log tab is stored without address, names or notes | Data protection | Owner | |
| 35 | Right after the deploy, **Only test** in the list answers without `Test filter unavailable` | Proves the schema reload | Owner or orchestrator | |

## 7. Records the existing robot bookings already created (A-05)

CRM leads and contacts, identity links and chat contacts created by the existing gnettest bookings:
**not read yet - step 2e of plan 100-26** (the apply is on hold). Numbers only will be written here.

These records stay as they are. After step 1 of section 4, later changes to those bookings (for example a
cancellation) are no longer synced, so an existing Lead or CRM booking keeps its last status.

## 8. What to send GNet

- Copy the request, answer and callback JSON from the exchange list of **TEST reservations only**.
- GNet asks for sanitized examples: no credentials and no real passengers. Read what you paste before you send it.
- Outgoing rows contain the chauffeur's name and phone number: use your test driver.
- Take screenshots only after the deploy, so that the vehicle fix of section 1 is on the screen.

## Declared limits

Known, written down, not built. Nothing here is a task for you.

**Data in the exchange log**

- In a request without a booking, one bare word in a code field, a name written without spaces in an id field, or a
  phone number written as digits in an id field is still stored. A genuine code with a space is replaced, and so is a
  time with a zone but no seconds. A transaction id that does not look like an id is not stored, so that row cannot be
  found by it.
- The password filter works by patterns. A credential in a form it does not know stays in an answer stored as text
  (XML, HTML tables, `&quot;`, a value without `:` or `=`, the names `username`, `login`, bare `key`). One of our own
  secrets shorter than 8 characters, or written differently (encoded, cut in two), is not replaced.
- An answer of GNet above 64000 characters is cut, and normally only its size is stored.
- An erasure that finishes in the same split second as a write leaves that one row with full bodies; run the erasure
  again.
- Outgoing rows keep the chauffeur's name and phone; there is no erasure for drivers.
- Recording has no off switch: it starts with the deploy.

**Switches and drivers**

- An assignment made in the same moment as a switch or a restore can slip through. After a switch a real driver can sit
  on a test booking; he is still sent nothing. After a restore or a driver switch a test driver can sit on a real one.
  The restore itself has no database guard for gnettest (see the warning in section 2).
- A restored reservation keeps its event in the test calendar until you remove it by hand.
- If the driver switch cannot re-read the trips, or cannot write the old value back, only a log line or an error shows
  it.
- If a switch request times out while the database still works, the screen can say nothing was changed. Trying again
  is safe. The number in the restore question is the one read when the step opened; after a restore that could not be
  confirmed, open the question again.
- Esc or the corner X on the confirm step closes the whole window and typed values are lost.
- After "test driver assigned", open the restore question again to retry.
- To read the driver list again after a failure, close the booking view, not only the assignment window.
- If the driver flag read fails, the office e-mail can say "not told" for a driver who was told.
- A second id of the office calendar (for example `primary`) entered as the test calendar is not recognised.

**Screens**

- A booking without a driver on its record reads "not chosen" for the vehicle. A GNet booking without its GNet row
  reads "Could not read the partner's vehicle request".
- If the start date of the log cannot be read, the list can say nothing was recorded yet.
- One booking shows at most 1000 exchanges; no real trip is near that.
- With the test filter unavailable, the Today and This week cards count one page only.

**Purge**

- A tool that imitates a terminal could still type the delete sentence.
- The database check cannot see a future cascade from a child table; apply day lists those links by hand.
- "More than 500" and some restore paths are proven by text checks only.

**Proof**

- Text tests cannot find a wrong column on an old table, a wrong lock or a problem between two sessions. Only the
  apply-day smokes and these checks can.
- The paging of the log and the read of a driver's trips have never run against the real database.
- Some log lines older than this phase still print database text.

## Deferred to deploy day

Nothing below is passed.

- [ ] Live apply of 116, 117, 121, 122 and the smokes of 121 and 122, plus the two Phase 99 smokes again — plan 100-26
      (on hold); truth: the schema is live, locked down and proven before the code ships
- [ ] Purge listing shows every gnettest reservation as kept as evidence, nothing removable — plans 100-04, 100-05,
      100-25 (section 5); truth: the hold protects the evidence
- [ ] Sender switch and its confirm step (checks 8, 17) — plan 100-16; truth: switching on marks all existing
      reservations after a count was shown
- [ ] Test driver and the assignment rule on a robot reservation (checks 6, 24) — plans 100-09, 100-10, 100-28; truth:
      a test booking takes only a test driver, both ways
- [ ] Real drivers silent, test driver notified (checks 26, 27, 29) — plans 100-09, 100-11, 100-12, 100-15
- [ ] Office calendar (check 28) — plan 100-08; truth: a test reservation has no office calendar event
- [ ] Statistics (check 30) — plans 100-02, 100-08; truth: test reservations are in no revenue figure
- [ ] The marks on list, board, calendar, header, booking view and driver screens (checks 1 to 7, 13, 14) — plans
      100-17, 100-18, 100-19, 100-20, 100-21
- [ ] Evidence section, exchange list with Copy JSON, log tab (checks 9 to 12, 15, 16, 25) — plans 100-22, 100-23,
      100-29, 100-24
- [ ] Exchange rows written by a real robot run, inbound and outbound: one row per request and per push attempt
      (check 32) — plans 100-13, 100-14
- [ ] CX-1 and CX-3 still Pass (check 31) — truth: the test flag changes nothing GNet sees
- [ ] Pickup-time order of the bookings list unchanged after the apply — plans 100-30, 100-43
- [ ] The restore question after switching a sender off, looked at only as far as its first screen and never confirmed
      on gnettest or on any real partner (checks 20, 21) — plans 100-31, 100-37, 100-40
- [ ] A refused request in the Exchange log tab stored without address, names or notes (check 34) — plan 100-34
- [ ] After the first robot run on production, one inbound and one outbound exchange of a live booking opened in the
      booking view: the request shows the real values, not only "[not stored]", and the function log holds no line with
      the code `erased_check` (check 33) — plan 100-36
- [ ] Right after the deploy, "Only test" pressed in the bookings list: rows are listed and the sign "Test filter
      unavailable" is not shown, which proves the schema reload of the live apply worked (check 35; rows appear once a
      sender is switched on) — plans 100-26, 100-37, 100-42
- [ ] Evidence items with their load time and "Reload evidence" (check 19) — plan 100-39
- [ ] Browser checks of the gap-closure screens (checks 18 to 23) — plans 100-38, 100-39, 100-40, 100-41, 100-42
- [ ] GNet support answers the e-mail of section 3 (first send it: `support_email=later`)
