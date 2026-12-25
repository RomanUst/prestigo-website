# Phase 98: Chauffeur, Vehicle & Closing Charges - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-19
**Phase:** 98-Chauffeur, Vehicle & Closing Charges
**Areas discussed:** Fleet and drivers, Vehicle on the trip, Charge lines, Corrected close; second round: Vehicle in client emails, Driver and vehicle change, Waiting at pickup, Switched-off vehicle

---

## Fleet and drivers

| Question | Option | Selected |
|----------|--------|----------|
| How is a vehicle tied to a driver? | Default vehicle on the driver card (Recommended) | ✓ |
| | Pick every time | |
| | List of allowed vehicles per driver | |
| What happens to the free-text vehicle field? | Keep as is (Recommended) | |
| | Replace everywhere | ✓ (via free text) |
| | Hide in admin | |
| Where does the fleet list live? | Own "Fleet" section (Recommended) | ✓ |
| | Tab in Drivers | |
| | Tab in the GNet section | |
| How is the fleet filled the first time? | Office enters by hand (Recommended) | ✓ |
| | Auto-migrate from the text | |
| | Owner provides a list | |

**User's choice:** default vehicle; free text on the old field: "split into 2 subjects, driver separately, vehicle separately, the driver can always be changed and the vehicle separately"; confirmed next turn: "yes, driver and vehicle are 2 different subjects, for everyone not only GNet".
**Notes:** On placement the owner added "from where it can be linked to a driver or to an affiliate" — affiliates do not exist as records; deferred. On first fill: "by hand for now, later all data is entered at registration of a company or solo driver" — self-registration deferred. The owner also named future checks: insurance, STK, TZD on the vehicle, expired licence on the driver — deferred.

---

## Vehicle on the trip

| Question | Option | Selected |
|----------|--------|----------|
| Assign with no vehicle chosen? | Partner bookings: no; site bookings: yes with a mark (Recommended) | ✓ |
| | No for all bookings | |
| | Always allowed | |
| Vehicle of another class? | Warn but allow (Recommended) | |
| | Forbid | |
| | No check | |
| Which class order counts as an upgrade? | E → S, E → V (Recommended) | ✓ |
| | Only E → S | |
| | E → S, E → V, V → S | |
| Who changes the vehicle of an assigned trip? | Office only (Recommended) | ✓ |
| | Office and driver | |
| Which driver phone does the partner get? | Driver's own number (Recommended) | ✓ |
| | Office number | |
| | Separate work number on the card | |
| Driver changed — what about the vehicle? | Vehicle stays (Recommended) | |
| | New driver's default is taken | |

**User's choice:** class question answered in free text: "only an upgrade is allowed, not a downgrade". Driver-change question answered in free text: "both can happen; the request to change the driver also asks which vehicle".
**Notes:** none.

---

## Charge lines

| Question | Option | Selected |
|----------|--------|----------|
| Which lines besides the base fare? | Waiting, parking, other (Recommended) | |
| | Plus tolls and night surcharge | |
| | Only waiting and parking | |
| Where does the waiting time come from? | Office types minutes (Recommended) | |
| | Driver marks it in the cabinet | ✓ |
| | Office types the amount | |
| How do minutes become an amount? | Class rate, 15-minute blocks, no free minutes (Recommended) | ✓ |
| | Class rate plus free minutes | |
| | Separate partner rate | |
| Driver forgot to press | Office corrects minutes (Recommended) | ✓ |
| | Office corrects minutes and amount | |
| | Driver marks only | |
| Which bookings get the stop buttons? | Every booking with stops (Recommended) | ✓ |
| | Partner trips only | |

**User's choice:** lines answered in free text: "for now only waiting, calculated from the time the driver presses in the app that he is standing at an intermediate stop". Rate answered "A + tracking of the driver's real position, to avoid misunderstandings and to confirm where and when the driver was".
**Notes:** Position stored with each mark in this phase; continuous tracking stays in Phase 101.

---

## Corrected close

| Question | Option | Selected |
|----------|--------|----------|
| How long / how many times? | 30 days, any number of times (Recommended) | ✓ |
| | No limit | |
| | Once | |
| What can be changed, how is the total built? | Base + minutes, total computed (Recommended) | ✓ |
| | Minutes only | |
| What is shown afterwards? | Every version (Recommended) | ✓ |
| | Latest only | |

**User's choice:** all recommended options.
**Notes:** none.

---

## Second round

| Question | Option | Selected |
|----------|--------|----------|
| Vehicle in client reminder emails | Make, model, colour, plate (Recommended) | ✓ |
| | Without the plate | |
| | Class only | |
| How does the driver learn of a vehicle change? | Push + cabinet (Recommended) | ✓ |
| | Cabinet only | |
| | Push and email | |
| Waiting at the pickup as a charge line? | No, stops only (Recommended) | |
| | Yes, after free minutes | ✓ |
| Free minutes at the pickup | 15 min, airport 60 min (Recommended) | ✓ |
| | 15 minutes everywhere | |
| | No free minutes | |
| Vehicle switched off while on future trips | Warning and marks (Recommended) | ✓ (extended) |
| | Cannot be switched off | |
| | Nothing changes | |
| What is removed from those trips? | Vehicle only (Recommended) | |
| | Vehicle and driver | ✓ |

**User's choice:** switched-off vehicle answered "A + already assigned bookings go back to the office for re-assignment"; clarified: vehicle and driver are both removed.
**Notes:** none.

---

## Claude's Discretion

- How ASSIGNED stays observable before EN_ROUTE (FI-13).
- Storage of the default vehicle, fate of `vehicle_info` / `vehicle_plate`, the `year` field on the wire.
- Table shapes for stop marks, closing lines and CLOSE versions; source of pickup waiting.
- Trips in progress when their vehicle is switched off.
- Board and list display, all wording, rounding and caps, missing waiting rate.

## Deferred Ideas

- Vehicle compliance checks (insurance, STK, TZD); driver compliance checks (licence).
- Affiliate companies and linking vehicles to them; self-registration of companies and solo drivers.
- Parking, tolls and other charge lines.
- Continuous position tracking (Phase 101).
- Driver changing the vehicle in the cabinet.
