# 102 Robot page: what the screen really shows

Read by the assistant on 2026-12-24 in the owner's signed-in browser, at the owner's request. Nothing was started on the
robot page. This file replaces guesses RB-01 and following wherever they disagree with it; the procedure
(`docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md`) still has to be rewritten from it.

## Where

- Address: `https://dashboard.grdd.net/dashboard/integration-robot`. In the menu: Settings > Integration robot.
- Three tabs: `Farm In`, `Farm Out`, `Certification`.

## Tab Farm In (rehearsal, one case at a time)

- Text: the robot sends one real reservation and waits while we drive it through the ride. Each step waits up to
  5 minutes before the reservation is cancelled, except the final close-out, which is optional.
- `Test case` list, five entries: `Full lifecycle`, `Cancel after confirm`, `Pickup update after confirm`,
  `Past pickup (should be rejected)`, `Unsupported vehicle type (should be rejected)`.
- `Advanced options`: `Vehicle type` (default `Random`, with a link "Vehicle type reference") and `Reservation type`
  (default `Regular`).
- One button: `Start run`. The exchange is shown on the same page.
- GNet's documentation says a rehearsal run is not certification evidence.

## Tab Certification (the graded run)

- Section `Farm In`: two checkboxes, `We serve FBO / private jet pickups` and `We operate outside the US and Canada`;
  two optional fields, `First customer account` and `Second customer account`; one button `Run certification`.
- The text at the two fields: brokers send trips for many clients from one GNet ID; create two test customers in your
  system and enter their account numbers; the robot sends one trip for each, and you show that each landed on its own
  customer. **This is the "second test sender" of FI-8: it is set up by us on this form, not by GNet.**
- Section `Farm Out` with its own `Run certification` (not part of this milestone).
- `Reports` table. Three Farm In reports of 2026-12-14: 08:55 Not certified, 09:53 Not certified, 10:13 Needs review.

## The report of 2026-12-14 10:13 (id `0494892c-43b5-469e-a06a-87c3073e9e72`)

- Blocking checks: 79 pass, 0 fail, 11 need review, 14 not run. Warning checks: 25 pass, 3 warnings, 4 need review,
  3 not run.
- Scenarios of a certification run (twelve names seen): `fi-airport-dropoff`, `fi-passengers`, `fi-past-pickup`,
  `fi-unsupported-vehicle`, `fi-fbo`, `fi-non-us`, `fi-airport-pickup`, `fi-hourly`, `fi-stops`, `fi-notes`,
  `fi-update`, `fi-lifecycle`. Coverage line "Account number": not covered. "Real trips with partners on other
  platforms": not covered.
- Each scenario has its own `Re-run this scenario`. The report offers `Re-run 5 scenarios that failed or did not run`:
  those run again in a new report, the others are carried over as graded.
- "Needs review" checks (FI-3, FI-4, FI-5, FI-6, FI-7, FI-20, FI-23) are closed by us on the report itself: a note and
  an attached screenshot or PDF per check, then `Save`. Notes and screenshots of 2026-12-14 are already attached.
- FI-16 is a warning three times: no driver change was made during the run.
- FI-17 reads "The robot does not read GPS positions yet".
- FI-13 needs review twice: the chauffeur and EN_ROUTE were seen in the same read.
- Ten checks read "The second test sender is not set up yet" (FI-1, FI-2, FI-8, FI-10, FI-11, FI-18, FI-22, FI-24,
  CX-1, CX-3). Seven read "Waiting for a real trip with a partner on another platform during the pilot" (FI-2, FI-9,
  FI-10, FI-11, FI-14, FI-15, LV-1). FI-30 is graded by GNet by hand.
- The report says: "The robot scenarios are done. GNet opens a pilot with real partners next; the direction cannot be
  signed off until a real trip is graded."

## State of our side after this session (2026-12-24)

- `gnettest` is switched to Test sender in the admin (done in the admin by the assistant): 23 reservations marked TEST.
  `chauffeurservices` untouched.
- Test drivers are NOT set. Both drivers the owner named (Roman, Denis) hold open real trips (25 and 26 December), and
  the Test driver switch refuses a driver with an open real trip. Separate test driver records are needed.
- No robot run was started.

## Rehearsal run of 2026-12-24 (tab Farm In, case Full lifecycle)

Driven by the assistant in the owner's signed-in browser: robot page in one tab, the admin in the other. Not graded.

- Two separate test driver records were created first (`Test Driver A`, `Test Driver B`; marked Test driver, no cabinet,
  the owner's own mailbox and phone, default vehicles two V-Class cards), because the two named drivers hold real trips.
- Robot: run started 19:54:36, vehicle type SUV_LUX, our reference `PRG-20261224-F943FB`, marked GNet and TEST at arrival.
- Admin actions: partner price saved, status Confirmed, Assign driver (Test Driver A, default vehicle), status En Route,
  Change driver to Test Driver B with B's vehicle, then On Location, On Board, Completed, Close trip and Send CLOSE.
  Every status was set in the booking panel of the admin; no phone was used.
- Robot log: CONFIRMED received 19:55:53 with the price; vehicle and driver received 19:56:23; EN_ROUTE 19:57:08;
  ON_LOCATION 19:58:13; PASSENGER_ON_BOARD 19:58:27; COMPLETE 19:58:32; CLOSE 19:59:08; "Run complete — the full ride
  lifecycle was received." About four and a half minutes in all.
- Our side (read-only): eight ledger rows, all delivered with no failed attempt, among them one `update` row for the
  driver change; nine exchange-log rows; CRM and identity jobs skipped for the test booking; no identity row created.
- What the rehearsal does not show: whether the robot counts the driver change (FI-16) - only a graded report says so.
- Facts for the procedure: the robot's step clock restarts at each step; the robot page shows the exact call it waits
  for; the status list of the booking panel is enough to drive a trip, so the driver's phone is not needed for the run.

## Graded run of 2026-12-24 (tab Certification, `Run certification`)

Driven by the assistant in the owner's signed-in browser. Report id `44db28c6-e605-420e-9c21-6c1be7c2b737`, started
20:03:42, finished about 20:46. Result: **Not certified**.

Form: both checkboxes ticked (FBO / private jet pickups; outside the US and Canada); customer accounts `CERT-TEST-A` and
`CERT-TEST-B`. Both were created as partner records in the admin beforehand and switched to Test sender.

Totals: blocking 82 pass, 15 fail, 11 need review, 14 not run. Warning 34 pass, 3 warnings, 4 need review, 3 not run.
The report offers `Re-run 8 scenarios that failed or did not run`.

The run has 17 scenarios, in this order as seen: point-to-point full lifecycle; airport pickup full lifecycle; airport
drop-off cancelled after confirm; hourly full lifecycle; trip with a stop cancelled after confirm; several passengers
cancelled after confirm; notes in every field cancelled after confirm; (the eighth passed too fast to read); broker trip
for the first customer account; broker trip for the second customer account, same sender; trip with an account number
never set up; pickup update after confirm (full lifecycle); pickup in the past; vehicle type not offered; FBO pickup
cancelled after confirm; address outside the US and Canada cancelled after confirm; the seventeenth is the closing step.

Blocking failures and their causes:

- FI-14 "Missing vColor", three times: the Fleet cards created the same day have no colour. Fix: fill the colour on the
  Fleet cards (owner's data), then re-run the lifecycle scenarios.
- FI-1, FI-2, FI-18, FI-22, three times each (twelve failures): in three scenarios the robot asked for vehicle type
  SPRINTER, which is not in our vehicle-type list, and the site refused with "Vehicle type SPRINTER is not offered". The
  three were: trip with a stop, several passengers, unknown account number. The robot picks the type itself. Owner's
  choice: map SPRINTER to a class we dispatch, or keep refusing and re-run until the robot picks another type.
- The scenario "airport drop-off, cancelled after confirm" ended about twenty seconds after its reservation arrived,
  before anything could be confirmed; its booking `PRG-20261224-1DDD1B` is still pending on our side. Cause not read yet:
  see the scenario's block in the report.

What passed or changed for the better:

- FI-16 (driver change) is no longer a warning: the driver was changed during every lifecycle scenario.
- Both customer-account trips landed on their own partner records (`CERT-TEST-A`, `CERT-TEST-B`) and were cancelled by
  the robot with an accepted answer. FI-34 waits for our proof (screenshot of each booking's partner block).
- The partner UPDATE was applied and shown in the booking panel ("Changed by partner: Pickup time, From, ...").
- Pickup in the past and vehicle type COACH were refused, as expected.
- Our side: 45 status rows delivered; one first attempt failed and the retry delivered it. No booking of the run is
  non-test; no identity row and no CRM job was created for them; 68 exchange-log rows.

Still open on the report: FI-17 is a warning three times ("No position after N looks" - position sharing is off);
ten checks still read "The second test sender is not set up yet"; the needs-review checks wait for our notes and
screenshots; the pilot checks wait for a real trip.

Risk seen: the scenario "account number you never set up" sends an account such as `GNET-UNKNOWN-…`. Had the vehicle
type been one we offer, the site would have created a new partner record that is not a test sender, and the booking
would have been a real one (CRM, office calendar). Decide how to handle this before re-running that scenario.

## Owner's decision on SPRINTER (2026-12-25)

The owner keeps refusing vehicle type SPRINTER: it is not mapped to any class. A scenario in which the robot picks
SPRINTER therefore fails on our refusal and is re-run until the robot picks a type we offer; if the robot keeps
picking it, GNet is asked how a provider that does not offer the type passes those scenarios.

## Re-runs of 2026-12-25

Before the re-runs the colour `Black` was written on all five Fleet cards (owner's answer: all black).

1. `Re-run 8 scenarios that failed or did not run` on report `44db28c6…`: new report `498a81f3-ba5e-4257-9fd2-10039743c5a0`,
   started 12:07:08. Result Not certified: blocking 90 pass, 5 fail, 13 need review, 14 not run. All five failures
   (FI-1, FI-2, FI-13, FI-14, FI-18) came from one scenario, "Airport pickup through the full lifecycle": the robot got
   no reservation number, although the site accepted the reservation and answered with one (`PRG-20261225-E7FE06`).
   The other six scenarios passed; this time the robot picked vehicle types we offer for the stop and the
   several-passengers trips. The scenario "Trip from a newly connected partner" is GNet's side and did not run. The
   unknown-account scenario was not started in this re-run.
2. `Re-run this scenario` for the airport pickup only: new report `d3cf1e39-175e-45b3-9e69-df9d7c528ae0`, started
   12:28:55. **Result: Needs review. Blocking 97 pass, 0 fail, 11 need review, 14 not run. Warning 34 pass, 3 warnings,
   4 need review, 3 not run.** The three warnings are FI-17 (no driver position: position sharing is off).

A re-run of one scenario makes a new report that carries the other scenarios over as graded.

### The late answer (seen twice)

Twice the robot ended a scenario seconds after it started with "No reservation number came back", while our exchange
log holds the same reservation as accepted with HTTP 200 and a reservation number: airport drop-off on 2026-12-24
(log time 20:16:00, robot's last activity 20:15:58) and airport pickup on 2026-12-25 (log time 12:12:20). Both times
one of our own status calls to GNet had failed or timed out within the two minutes before (CONFIRMED retried at 20:12
on the 24th; COMPLETE "fetch failed" after about ten seconds at 12:10 on the 25th). So either GNet's API was slow in both
directions at those moments, or our intake answered too slowly; the server log read did not show the intake line, so
the cause is not established. Two of about thirty reservations. To do: find the intake duration of these two requests
and ask GNet for its timeout. Functions ran in region `fra1` according to the log lines, not `dub1`.

Left over on our side: two test bookings in Pending that the robot gave up on, `PRG-20261224-1DDD1B` and
`PRG-20261225-E7FE06`. They are marked TEST and GNet does not know them as accepted.

### Small things seen in the admin

- Right after a status change the delivery block can still read "Nothing sent to GNet yet." with a `Send again` button
  although the code was already delivered; pressing it then shows the raw word `nothing_to_send`.
- `Close trip` appears a few seconds after the status becomes Completed.

### State after the re-runs (read-only check)

27 status rows of the re-runs delivered, no failed attempt left open; no GNet booking of these two days is non-test; no
identity row was created for them; partner records: service record, `chauffeurservices` (real), `gnettest`,
`CERT-TEST-A`, `CERT-TEST-B` (the last three are Test senders).

### What is still open on report `d3cf1e39…`

- 11 blocking and 4 warning checks "need review": our notes and screenshots are to be attached on the report (FI-3,
  FI-4, FI-5, FI-6, FI-7, FI-20, FI-23, FI-31, FI-32, FI-34), FI-30 is graded by GNet by hand.
- 14 blocking checks "not run": the newly connected partner (GNet's second sender) and the real pilot trip.
- FI-17 stays a warning until position sharing is switched on.

### The late answer: what the timestamps show (read 2026-12-25)

The exchange-log row of an inbound request takes its time from the moment our handler starts (`receivedAt`, set first
thing in the route), not from the end. Read that way:

| Case | Robot "NEW sent" | Our handler started | Booking written | Our handling |
|---|---|---|---|---|
| 2026-12-25 airport pickup | 12:12:05 | 12:12:20.435 | 12:12:20.563 | about 0.13 s |
| 2026-12-24 airport drop-off | (robot gave up 20:15:58) | 20:16:00.435 | 20:16:00.563 | about 0.13 s |
| normal case, 2026-12-24 first scenario | 20:03:43 | about 20:03:45 | 20:03:45 | under 1 s |

So in both late cases the fifteen (or about twelve) seconds passed **before our code ran**. Our handling took about
130 ms each time. Also ruled out: the database (the slowest GNet statement on record is under one second) and Google
(a NEW never calls it; only a QUOTE does).

What is left: GNet's own delivery of the request to us, or the hosting platform before the handler (cold start or
routing). A cold start is unlikely: the first request of the day, after fifteen idle hours, arrived on time. Both late
cases came within about two minutes after one of our own calls to GNet's API had timed out or failed, which points at
slow moments on GNet's side in both directions. This is a reading of timestamps, not a proof.

Question for GNet (to add to the support e-mail): "Twice the Integration robot recorded 'No reservation number came
back' for a NEW that our endpoint received about 12-15 seconds after the robot's 'NEW sent' time and answered within
0.2 seconds with success and a reservation number (robot run 498a81f3, airport pickup, NEW sent 25/12/2026 12:12:05;
run 44db28c6, airport drop-off, 24/12/2026 about 20:15:50). What is the robot's timeout for the NEW answer, and can
you see on your side when the request left and how long the delivery took?"

Not changed: no code was changed for this.

## Proof attached to report `d3cf1e39…` (2026-12-25)

Done by the assistant in the owner's browser, at the owner's request. Each of these checks now carries a note and one
screenshot of the booking's `GNet evidence` section (or its Partner block) in our admin; after a reload the report shows
11 notes and 11 files. The checks stay "Needs review" until GNet's reviewer looks at them.

| Check | Booking | What the screenshot shows |
|---|---|---|
| FI-7 | PRG-20261224-161A8A | every note in its own field; five shown to the driver, the affiliate note office only |
| FI-34 | PRG-20261224-6D4D2A | partner block: Certification test customer A, CERT-TEST-A |
| FI-34 | PRG-20261224-7F5407 | partner block: Certification test customer B, CERT-TEST-B |
| FI-20 | PRG-20261224-6A74F8 | partner changes: pickup time and pickup address, before and after |
| FI-3 | PRG-20261225-7536A3 | pickup 2026-12-26 03:07, stored as sent |
| FI-6 | PRG-20261225-7536A3 | SUV_LUX dispatched as Business Van, marked Substitution, V-Class assigned |
| FI-23 | PRG-20261225-267901 | partner cancel: cancelled, we answered cancelled, status before Confirmed |
| FI-4 | PRG-20261225-6E8D0C | hourly: pickup and drop-off fields |
| FI-4 | PRG-20261225-752FF3 | pickup, Stop 1, drop-off in order |
| FI-5 | PRG-20261225-7019C0 | 3 passengers with names and phones, name sign |
| FI-4 | PRG-20261225-408F0A | airport SFO with flight UA 1234, drop-off |

Not attached, on purpose:

- **FI-31 Meet and greet shown (warning grade, two checks).** GNet sends `meetAndGreet` on the airport leg with three
  values: True (meet inside, in baggage claim), False (meet curbside), empty (no instruction). Our intake does not read
  this field: the booking shows "Meet & greet —" for both test trips (one sent True, one sent False), and no code path
  mentions the partner's `meetAndGreet`. This is a real gap, new since the report of 14 December. It needs code.
- **FI-32 Name sign reaches the driver (warning grade).** The name-sign text is stored and marked "Shown to the driver",
  but the partner's `namesignURL` is not read or stored, and the driver's screen was not opened to take the proof.
  Partly a gap (the link), partly proof still to take (the driver's screen).
- **FI-30 Lost NEW acknowledgement.** Graded by GNet by hand.

Tooling notes for the next time: the report page has one notes field, one file input and one Save button per
needs-review check, in page order; the note is saved with Save, the file is saved on upload; element references of the
file inputs stayed the same across saves.

## Meet and greet and name sign link: code fix and re-run (2026-12-25, afternoon)

- Code: PR #201 (merge `9cf03a56`), live. `lib/gnet-reservation-content.ts` reads `locations.<leg>.meetAndGreet`
  (GNet sends the text `True` / `False`) and the top-level `namesignURL`; both become fixed first lines of the
  driver-visible pickup (or drop-off) note. No migration.
- Re-run of one scenario, "Airport pickup through the full lifecycle": new report
  `6e46a11c-3c14-42d7-96c2-420224eb8cc5`, test booking `PRG-20261225-D53860`, all seven statuses delivered, CLOSE 16:16.
  Report: Needs review; blocking 96 pass / 0 fail / 12 review / 14 not run; warning 33 pass / 4 warnings / 4 review /
  3 not run.
- Seen live: the dispatch panel and the driver trip screen (expanded sheet) both show the meet and greet line and the
  name sign link; the driver screen also shows the name sign text.
- Attached on the new report: FI-4 (airport), FI-31 and FI-32 of this scenario, each a note and a screenshot
  (FI-32: the driver trip screen). Notes and files of the other checks were carried over by GNet.
- Still open: the second FI-31 check sits in the "FBO / private jet pickup" scenario, whose booking predates the fix
  (no note, no proof). A new warning FI-16 "No driver change was made during the run" appeared because this re-run
  did not change the driver. The dispatch panel still shows the site's own "Meet & greet" extra as a dash above the
  note; a reviewer may read that row first.

## Second FI-31 check and the driver change (2026-12-25, 16:20 to 16:35)

Three more single-scenario re-runs, each a new report that carries the notes and files of the other checks over:

| Report | Scenario | Booking | Result |
|---|---|---|---|
| `9fc09d63-759c-4dc1-96e2-f6055d246807` | FBO / private jet pickup | `PRG-20261225-25DD79` | confirmed, cancelled by the robot; `meetAndGreet` False shown as "Meet & greet: no. Curbside pickup, wait with the car." |
| `8914b079-702d-4ad2-bb24-73f156a60d30` | Airport pickup, full lifecycle | none | the robot drew SPRINTER, refused by the owner's decision; report "Not certified", 6 blocking failures |
| `33708f09-adbb-4a03-83e3-188769a34d6c` | Airport pickup, full lifecycle | `PRG-20261225-2C7719` | all statuses delivered, driver changed from Test Driver A to Test Driver B before EN_ROUTE, CLOSE 16:29 |

- **The report to show GNet is `33708f09…`**: Needs review; blocking 97 pass / 0 fail / 11 review / 14 not run; warning
  34 pass / 3 warnings (FI-17 position, three scenarios) / 4 review / 3 not run. FI-16 no longer warns.
- Proof on that report, checked after a reload: 14 checks with a note and a file, among them both FI-31 checks, FI-32
  (driver trip screen of Test Driver B) and FI-4 of the airport scenario. Empty on purpose: FI-30 (graded by GNet),
  FI-33 and FI-8 (need the unknown-account / second-sender setup on GNet's side).
- The robot draws the vehicle type at random; SPRINTER ends the scenario at once with a refusal. A re-run is the only
  remedy while SPRINTER stays refused. Worth a line in the e-mail to GNet.
- The robot's CANCEL for the FBO scenario arrived 14 s after the robot's own stated deadline (deadline 16:22:53,
  our handler start 16:23:07) and was still graded as cancelled.

## Position sharing switched on, leftovers declined (2026-12-25, evening)

Owner's words: "2 включать" (switch position sharing on) and "делай 4 и 5" (go through his open questions, do the
clean-up).

- `GNET_POSITION_SHARING=on` set in Vercel, project `prestigo-site`, Production only, plain value. Production was
  redeployed from the same commit (`9cf03a56`, deployment `dpl_9D9TSiEmcu8LAB8p62DRF5ZY766F`, READY). Before: the
  position route answered `{"status":"unavailable"}`; after: it answers 400 `Invalid payload` to an empty body, so the
  route is live. Public pages 200, farm-in without credentials 401.
- Off again: remove the setting or give it any other value, then redeploy. No code change.
- Not done: check A of the procedure (the script that asks for the GNet login) and the phone checks. No position has
  been sent to GNet yet. FI-17 stays a warning on report `33708f09…` until a scenario is re-run with a phone that has
  the test driver's trip screen open and Location allowed while the trip is en route (at least five minutes).
- Upstash plan and month usage were not read (owner's cabinet).
- The two test bookings the robot gave up on, `PRG-20261224-1DDD1B` and `PRG-20261225-E7FE06`, were declined in the
  admin (reason "Received too late"). Both are Cancelled, REJECT delivered to GNet without an error.
- PR #202 (`feat/gnet-name-sign-link`, commit `823512cf`), not merged: the partner's name sign file line is a link on
  the office card, the driver trip screen and the driver offer page; the site's own "Meet & greet" row is hidden on a
  GNet booking. 1083 tests pass, type check at the baseline, lint clean.

## PR 202 live, and the `fra1` question closed (2026-12-25, about 19:30)

- PR #202 merged (`1111c327`). The first production build failed on the known Google Fonts download flake; a redeploy
  of the same commit went READY (`dpl_CmHT5GXiyS4rZsWrJzqykSvBfS9B`). Checked in the admin on
  `PRG-20261225-2C7719`: the name sign file line is a link (new tab, `noopener noreferrer nofollow`), no site
  "Meet & greet" row, the pickup note line is there. The driver trip screen could not be checked: a closed trip shows
  only "Trip completed". It will be seen on the next scenario run.
- `fra1` in the runtime logs is the entry point nearest the caller, not where the function runs. The response header
  of live requests reads `x-vercel-id: fra1::dub1::…` for `/api/gnet/farmin`, `/api/csp-report` and `/admin/login`:
  functions run in `dub1`, as `vercel.json` says. Nothing to fix.
