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
