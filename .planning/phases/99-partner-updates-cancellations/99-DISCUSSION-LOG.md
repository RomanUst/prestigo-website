# Phase 99: Partner Updates & Cancellations - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-20
**Phase:** 99-Partner Updates & Cancellations
**Areas discussed:** Cancel refusal threshold, UPDATE on an assigned trip, Driver notification, History and office signal

---

## Cancel refusal threshold

### From which status is a partner CANCEL refused as "trip in progress"?

| Option | Description | Selected |
|--------|-------------|----------|
| From "passenger on board" (recommended) | Cancel accepted en route and on location; refused only with the client in the car | |
| From "driver on location" | Accepted en route; refused once the driver stands at the pickup | |
| From "driver left" (en_route) | Roadmap example; refused as soon as the driver has left | |

**User's choice:** Other — "from the moment of 1 hour before the start" (time-based, not status-based).

### Does the 1-hour rule cover every partner booking or only confirmed ones?

| Option | Description | Selected |
|--------|-------------|----------|
| Only confirmed and later (recommended) | A not-yet-confirmed booking can be cancelled at any time | ✓ |
| Any booking | Refused inside the last hour even when the office has not confirmed | |

### Driver left earlier than 1 hour before pickup and a CANCEL arrives

| Option | Description | Selected |
|--------|-------------|----------|
| Refuse: trip already started (recommended) | Refusal starts at whichever comes first: 1 hour before pickup or driver en route | ✓ |
| Cancel: only time decides | Accepted until the 1-hour mark even with the driver on the way | |

### What does the office see when a partner cancel is refused?

| Option | Description | Selected |
|--------|-------------|----------|
| Marker + operator email (recommended) | Red marker on booking, list and board, urgent email; office decides by hand | ✓ |
| Marker only | No email | |
| Marker + email + driver push | Driver also warned | |

---

## UPDATE on an assigned trip

### Until when is a partner UPDATE accepted?

| Option | Description | Selected |
|--------|-------------|----------|
| Until the trip ends (recommended) | Applied always; driver told at once | |
| Same as cancel: refused from 1 hour / driver left | Refused with a reason; office edits by hand | ✓ |
| Last hour: minor fields only | Passengers, notes, flight, drop-off accepted; time, pickup, class refused | |

**Notes:** The owner chose the stricter rule over the recommendation; the same threshold now closes the trip to both CANCEL and UPDATE.

### Partner changed time or route on a trip with an assigned driver (before the threshold)

| Option | Description | Selected |
|--------|-------------|----------|
| Driver stays and is notified (recommended) | Assignment kept; office replaces the driver by hand if needed | ✓ |
| Driver must confirm again | "Awaiting driver confirmation" until he accepts the change | |
| Remove the driver, back to the office | Assignment removed on a time change | |

### Partner raised the class and the assigned vehicle no longer fits

| Option | Description | Selected |
|--------|-------------|----------|
| Remove vehicle and driver, back to the office (recommended) | Same as a switched-off vehicle in Phase 98 | ✓ |
| Keep, red marker for the office | Assignment untouched; office changes the vehicle | |
| Refuse such an UPDATE | Class change after assignment not accepted | |

### Refused UPDATE: scope and what the office gets

| Option | Description | Selected |
|--------|-------------|----------|
| Confirmed only; marker, email and "was → asked for" (recommended) | Office can enter the change by hand | ✓ |
| Same, without the field list | Office asks the partner by phone | |

---

## Driver notification

### Channel for a change and a cancel

| Option | Description | Selected |
|--------|-------------|----------|
| Push + email (recommended) | Cancel reuses the existing "Trip cancelled" email; change email carries date and route only | ✓ |
| Push only | | |
| Email only | | |

### Which partner changes are reported to the driver

| Option | Description | Selected |
|--------|-------------|----------|
| Only what the driver can see (recommended) | Time, addresses, stops, flight, passengers, name sign, duration; hidden notes trigger nothing | ✓ |
| Time and route only | | |
| Any change | Generic "trip changed, open the cabinet" | |

### Acknowledgement that the driver saw the change

| Option | Description | Selected |
|--------|-------------|----------|
| Yes: "Seen" button (recommended) | Office sees "driver has not seen the change yet"; does not block the trip | ✓ |
| No, the notification is enough | | |

---

## History and office signal

### Where the office sees partner changes

| Option | Description | Selected |
|--------|-------------|----------|
| In the booking's general edit history (recommended) | Same feed as office edits, author "Partner (GNet)"; refused requests included | ✓ |
| Separate block in the GNet section | | |
| Both | | |

### How the office notices an accepted UPDATE

| Option | Description | Selected |
|--------|-------------|----------|
| Marker until "Reviewed" + email (recommended) | Marker on booking, list and board; email listing the changes for every UPDATE | ✓ |
| Marker until "Reviewed" only | | |
| Email only for assigned trips | | |

### Agreed price after a change of route, class or duration

| Option | Description | Selected |
|--------|-------------|----------|
| Price stays, "check the price" marker (recommended) | Office sees the new reference figure and decides | ✓ |
| Price stays silently | | |
| Recompute and send automatically | | |

### How the office learns about an accepted partner cancel

| Option | Description | Selected |
|--------|-------------|----------|
| Mark + operator email (recommended) | "Cancelled by partner" with the time; email names the driver if assigned | ✓ |
| Mark only | | |
| Email only if a driver was assigned | | |

---

## Claude's Discretion

- Reason phrases for the partner, wording of markers, emails, pushes and the "Changed by partner" block.
- How and where the 1-hour threshold is computed and enforced; an UPDATE that moves the pickup inside the last hour.
- RPC shape for CANCEL / UPDATE, storage of refused requests, diff of content tables.
- Status-service profile for the partner cancel; duplicate notices on a repeated CANCEL / UPDATE.
- Shape of the "Seen" and "Reviewed" state; an UPDATE that changes nothing.

## Deferred Ideas

- Late-cancel fee for partners.
- Driver must accept a changed trip again.
- Automatic re-pricing of an agreed price after an UPDATE.
- Driver warned when a partner cancel was refused.
