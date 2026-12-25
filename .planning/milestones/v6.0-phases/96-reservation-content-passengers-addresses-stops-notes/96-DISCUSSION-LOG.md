# Phase 96: Reservation Content — Passengers, Addresses, Stops & Notes - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-16
**Phase:** 96-Reservation Content — Passengers, Addresses, Stops & Notes
**Areas discussed:** Passengers at the driver, Notes (driver vs office), Stops / price / hours, Addresses / emails / calendar

---

## Passengers at the driver

| Question | Options | Selected |
|----------|---------|----------|
| Whose phones does the driver see? | All passengers, all phones / All names, first phone only / Lead passenger only | All passengers, all phones |
| How is the name sign shown to the driver? | Own labelled line with the count / Full-screen board button / Among the notes | Own labelled line (free text) |
| More passengers than the class seats? | Accept and mark / Refuse at once / Do nothing | Accept and mark |
| Partner sent no name or phone? | Honest "not given" / Keep placeholders / You decide | Honest "not given" |

**Notes:** On the name sign the owner answered "A + make the name sign for all orders, not only GNet, with a send-to-tablet function" — the second part was recorded as a deferred idea.

---

## Notes: driver and office

| Question | Options | Selected |
|----------|---------|----------|
| Which partner notes does the driver see? | All but office ones / Only the driver note / Office decides per note | Office decides per note |
| Default state of the switch on arrival? | All on except affiliate / Only driver note on / All off | All on except affiliate |
| Note with unknown or missing context? | Office only / Treat as trip note / You decide | Office only |
| Existing GNet bookings with combined text? | Re-parse upcoming / Re-parse all / New only | Re-parse upcoming |

---

## Stops, price, hours

| Question | Options | Selected |
|----------|---------|----------|
| How do stops enter the starting price? | Distance only / Distance + stop fee / Not computed, office enters | Free text: the stop fee is calculated from the time spent at the stop |
| Which time, and when? | Actual, at close (Phase 98) / Planned, into the starting price / Both | Actual, at close |
| Hourly duration display? | Exactly as sent / Rounded hours / Both values | Exactly as sent |

**Notes:** The owner's answer on stop charges supersedes the roadmap note "partner trips take no per-stop waiting fee".

---

## Addresses, emails, calendar

| Question | Options | Selected |
|----------|---------|----------|
| How are structured addresses shown? | Line + parts in admin / Parts everywhere / Line built from parts | Line + parts in admin |
| Update the driver email and the calendar? | Yes, both / Only remove office lines / Leave | Free text: only date, from and to; no client data (client data visible only 1 hour before the trip in the app) |
| Which bookings does the 1-hour rule cover? | All bookings / GNet only / Emails only for now | All bookings |
| What counts as hidden client data? | Names, phones, name sign / Everything but date and route / Phones only | Phones only |

**Notes:** Office calendar recorded as office-only with full data and notes on separate lines; phone window recorded as "from 1 hour before pickup until the trip ends" — both stated in the closing question, not objected to.

---

## Claude's Discretion

- Board card / table display for several passengers
- Office editing of partner passengers, stops and notes
- QUOTE with stops inside the time budget
- Mapping of GNet note contexts; `phones[]`, `middleName`, phone length cap
- Whether `special_requests` keeps being written
- Labels for partner notes on the driver screen; exact form of the phone gate
- Erasure coverage for the new PII tables

## Deferred Ideas

- Name sign for all bookings with send-to-tablet
- Invoices: generation and issuing (raised twice)
- Vehicle as its own record separate from the driver, fixed or shared (Phase 98)
- Client email when the driver accepts, for site clients (raised twice; template exists)
- Charge line for actual time at stops (Phase 98)
