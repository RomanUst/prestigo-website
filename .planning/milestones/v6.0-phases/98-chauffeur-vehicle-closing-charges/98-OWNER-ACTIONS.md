# Phase 98 — owner actions

Everything the phase still needs from the owner or from real devices. Nothing here can be done by tests.

## 1. Email to GNet support

Send from the business mailbox to **support@grdd.net**.

**Subject:** Waiting fee code on CLOSE and FI-13

> Hello,
>
> We are preparing the Farm In certification for Prestigo (baseline robot report
> 0494892c-43b5-469e-a06a-87c3073e9e72) and have three questions about `providerUpdateStatusByTransactionId`.
>
> 1. Waiting time on CLOSE. Which `Fee.type` and `Fee.code` do you expect for waiting time, both at an intermediate
>    stop and at the pickup? Today we send the base fare as type `CHARGE`, code `base`, and each waiting line as type
>    `EXTRA_SERVICE`, code `waiting`, with the currency on every line. The lines add up to `totalAmount`.
> 2. Corrected CLOSE. Your FAQ says a provider can resend CLOSE with revised amounts. Can we send a second CLOSE for the
>    same transaction with new fee lines and a new `totalAmount`, and is there a time limit on your side?
> 3. FI-13 (chauffeur details at assignment). The check was "needs review" in the report above. What exactly does the
>    robot look at: the `chauffeur` block on ASSIGNED, the time between ASSIGNED and EN_ROUTE, or something else?
>
> Thank you,
> Prestigo

The email carries no price, no credential and no client data.

**If GNet names other values for waiting:** change only `GNET_WAITING_FEE_TYPE` and `GNET_WAITING_FEE_CODE` in
`lib/gnet-close-lines.ts` (and the two assertions that pin them in `tests/gnet-close-lines.test.ts`). Nothing else
depends on the values.

support_email=sent

Sent by the owner, confirmed 2026-12-20. The answer from GNet is awaited; until it arrives the waiting lines go out as
`EXTRA_SERVICE` / `waiting`.

## 2. Robot pass FI-13..FI-16

Run after the Phase 97 and Phase 98 code is deployed, on `gnettest` robot bookings only. Robot bookings stay in
production until sign-off (milestone rule): never delete them.

Before the pass: at least one active vehicle in **Fleet** for the class the robot books, and a driver with a phone
number whose default vehicle is that car.

1. **FI-13 — chauffeur at assignment.** Open the robot booking, confirm it with a price, press **Assign driver**, pick
   the driver and the vehicle, save. Wait at least 30 seconds. Only then move the trip to En route. The system itself
   waits 5 seconds after ASSIGNED before the next code; the 30 seconds are for the robot to observe ASSIGNED as its own
   state.
2. **FI-14 — vehicle detail.** In the robot report check that the vehicle shows the make, model, colour, plate and year
   of the Fleet record, not "Mercedes-Benz E-Class, Black".
3. **FI-16 — driver and vehicle change.** While the trip is En route: press **Change vehicle** and pick another allowed
   car; then press **Change driver**, pick another driver and answer the vehicle question. Each change must appear in
   the GNet block of the booking as a delivered update.
4. Walk the trip to Completed (On location, Passenger on board, Completed).
5. **FI-15 — closing charges.** Press **Close trip**. Enter the base fare and some waiting minutes (a stop or the
   pickup), check that the total is the sum of the lines, send. After it is delivered press **Correct close**, change
   the minutes, send again. The GNet block must list two versions, the second one marked "In force".
6. Run the robot's certification report and write the results below.

FI-13=
FI-14=
FI-15=
FI-16=

If FI-13 is still "needs review", send the report id to GNet support together with the answer to question 3 above.

## 3. Deploy-day checks

| Check | Why | Owner | Result |
|-------|-----|-------|--------|
| First fleet entry by hand: add every car in **Fleet**, then pick the default vehicle on each driver card (D-04) | The fleet is empty on production; partner trips cannot be assigned without a vehicle (D-06) | Owner | |
| Stop mark on a real Android phone (Chrome) and on an iPhone (home-screen app): allow location, mark "at the stop" and "left"; then deny location and mark again (D-16) | Browser location permission cannot be tested automatically; a mark must be saved with and without a position | Owner with a driver phone | |
| The position link in the Close trip dialog opens the right place in Google Maps | Proof of where the driver was (D-16) | Owner | |
| "Vehicle changed" push arrives on the driver's phone after **Change vehicle** (D-11) | Needs a real push subscription | Owner with a driver phone | |
| "Trip removed" push and email reach the driver when a vehicle with a future trip is switched off; the trip is back in the office list (D-05) | Needs a real driver and a real mailbox | Owner | |
| A long vehicle name (make, model, colour) wraps cleanly on the driver trip sheet and in a client reminder email | Layout on a real phone and in a real mail client | Owner | |
| The "No vehicle" chip next to "GNet" and "Substitution" at the narrowest board column | Chips may clip on a narrow column | Owner | |
| Fleet, driver card, assignment dialog and Close trip dialog at phone width, in light and dark theme | No browser check was done during the build | Owner | |
| One real close and one corrected close of a test partner booking | Confirms the lines built by the app are accepted by the database check end to end | Owner | |
| One 24 h reminder for a booking in status Assigned shows the vehicle line | Reminders now also go to assigned bookings (D-23) | Owner | |
| `/driver/rides` answers with `geolocation=(self)` and `/` still with `geolocation=()` | Location is allowed on driver pages only | Claude after deploy | |

## 4. Facts from the live apply

From `98-17-LIVE-APPLY.md` (2026-12-19):

- Migrations 113, 114 and 115 are live; five smokes passed; nothing was left behind.
- Bookings in status Assigned with pickup in the next 30 days: **2** (Confirmed: 11). These 2 are the bookings that
  start receiving client reminders once the Phase 98 code is deployed (D-23).
- Fleet vehicles on production: 0. Drivers: 6, all with a phone number.
- Deploy order: the migrations are done; the Phase 97 code ships before or together with the Phase 98 code.

## Deferred to deploy day

Nothing below is passed. Each item is a human check that cannot run before the Phase 97 and Phase 98 code is deployed.
A failure in any of them is a defect of this phase: fix it in a follow-up plan (SQL changes go to migration 116 or later;
113, 114 and 115 are live and are not edited).

- [ ] Robot pass FI-13, FI-14, FI-15, FI-16 (section 2) — backs STAT-04, STAT-05, STAT-06, STAT-07; plans 98-05, 98-07, 98-08, 98-12
- [ ] First fleet entry by hand and default vehicles on the driver cards — plan 98-10 (D-04)
- [ ] Location permission states on Android and iOS, mark saved with and without a position, long vehicle label on the trip sheet — plan 98-13 (D-16, D-11)
- [ ] Position link from the Close trip dialog opens the right place — plan 98-12 (D-16)
- [ ] "Vehicle changed" push received by the driver — plan 98-07 (D-11)
- [ ] "Trip removed" push and email after a vehicle switch-off, trip back in the office list — plans 98-06 and 98-10 (D-05)
- [ ] "No vehicle" chip clipping next to "GNet" and "Substitution" at the narrowest board column — plan 98-16
- [ ] Fleet, driver card, assignment dialog and Close trip dialog at phone width in both themes — plans 98-10, 98-11, 98-12
- [ ] One real close and one corrected close of a test partner booking — plans 98-08 and 98-12 (D-19, D-21, D-22)
- [ ] 24 h reminder for an Assigned booking shows the vehicle line — plan 98-14 (D-12, D-23)
- [ ] Permissions-Policy on /driver/rides and on / after deploy — plan 98-09
- [ ] Answer from GNet support on the waiting fee type and code (D-20) — change the two constants if it differs
