# Phase 95: Reliable Intake & Partner Mapping - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-14
**Phase:** 95-Reliable Intake & Partner Mapping
**Areas discussed:** Unknown partner account, GNet vehicle types, Local pickup time, Answer without a price

---

## Unknown partner account

### NEW with an accountNumber that has no partner record

| Option | Description | Selected |
|--------|-------------|----------|
| Accept, partner "to review" | Booking accepted, partner record auto-created with a review flag, office notified | ✓ |
| Refuse with a reason | Office must add the partner first; the partner resends | |
| Accept without a partner | Booking marked "partner not identified", linked by hand | |

**User's choice:** Accept, partner "to review" (recommended)

### What a "to review" partner's bookings can do

| Option | Description | Selected |
|--------|-------------|----------|
| Work as usual | Flag visible, blocks nothing | ✓ |
| Block confirmation | No CONFIRMED until the office approves the partner | |

**User's choice:** Work as usual (recommended)

### How the office learns about a new partner

| Option | Description | Selected |
|--------|-------------|----------|
| Email + badge in admin | One operator email on first booking, badge on booking and partner list | ✓ |
| Badge only | No email | |
| Claude's discretion | | |

**User's choice:** Email + badge (recommended)

### NEW with no accountNumber

| Option | Description | Selected |
|--------|-------------|----------|
| Shared record "GNet — no account" | Accepted, lands on one service record; old bookings can be linked there | ✓ |
| Refuse with a reason | Risk: currently passing robot checks start failing | |

**User's choice:** Shared record (recommended)
**Notes:** Partner card fields and deactivation left to planning.

---

## GNet vehicle types

### Default content of the mapping table

| Option | Description | Selected |
|--------|-------------|----------|
| Move as is | All 12 current mappings incl. substitutions | ✓ |
| Only the three exact types | Everything else refused until the office adds a row | |
| Exact + sedans/vans, no SUV | SUV types refused | |

**User's choice:** Move as is (recommended)

### Showing a substitution on the booking

| Option | Description | Selected |
|--------|-------------|----------|
| Always both + badge on substitution | "Requested: SUV → Dispatched: V-Class" with a badge | ✓ |
| Always both, no badge | | |
| Claude's discretion | | |

**User's choice:** Always both + badge (recommended)

### Admin placement

| Option | Description | Selected |
|--------|-------------|----------|
| New "GNet" section | Tabs "Partners" and "Vehicle types"; later fleet and exchange log | ✓ |
| Inside Settings | | |
| Partners separate, types in Pricing | | |

**User's choice:** New "GNet" section (recommended)

### Operator changes the class on an accepted GNet booking

| Option | Description | Selected |
|--------|-------------|----------|
| Display only | "Dispatched" updates, badge recomputed, nothing sent | ✓ |
| Display + warn the operator | Confirmation dialog "partner asked for X" | |

**User's choice:** Display only (recommended)

---

## Local pickup time

### Caption next to a non-Prague pickup time

| Option | Description | Selected |
|--------|-------------|----------|
| Caption only outside the Prague zone | "14:30 · local time, London (−1 h)" | |
| Caption on every GNet booking | | |
| No caption | | |

**User's choice:** Free text — "only local time; we do not work outside our time zone"
**Notes:** Interpreted as: no caption, no conversion anywhere.

### NEW with a pickup in another timezone

| Option | Description | Selected |
|--------|-------------|----------|
| Accept and show as sent | Past-check by the pickup's clock; office rejects by hand if not served | ✓ |
| Refuse: outside service area | Risk for robot checks FI-3 / FI-26 | |

**User's choice:** Accept and show as sent (recommended)

### Timezone cannot be determined

| Option | Description | Selected |
|--------|-------------|----------|
| Assume Prague | Never refuse for an unknown zone | ✓ |
| Refuse with a reason | | |
| Claude's discretion | | |

**User's choice:** Assume Prague (recommended)
**Notes:** Dispatch views place the booking at its wall-clock time; site bookings unchanged.

---

## Answer without a price

### Google never returns a distance for an accepted NEW

| Option | Description | Selected |
|--------|-------------|----------|
| Booking stays, office sets the price | "Price not calculated" marker, a few retries | ✓ |
| Stays + operator email | | |
| Reject as today | Only possible as a later REJECT | |

**User's choice:** Booking stays, office sets the price (recommended)

### QUOTE request when Google is too slow

| Option | Description | Selected |
|--------|-------------|----------|
| Refuse: "price not available right now" | Short wait budget, honest failure | ✓ |
| Answer without a price | | |
| Claude's discretion | | |

**User's choice:** Refuse (recommended)

### Confirming a booking that has no price

| Option | Description | Selected |
|--------|-------------|----------|
| No, price first | CONFIRMED requires a computed or office-entered price (FI-12) | ✓ |
| Yes, without a price | | |

**User's choice:** No, price first (recommended)

---

## Claude's Discretion

- Partner record fields and deactivation
- Timezone derivation method (research topic)
- Mechanism and retry count for the deferred distance/price calculation
- Idempotency mechanism for NEW
- Wording of refusal reasons and markers
- Shape of the milestone-wide tables

## Deferred Ideas

- Operator warning / partner notice on class change (vehicle reaches GNet in Phase 98)
- Automatic out-of-service-area refusal (manual REJECT in Phase 97)
- Office-agreed QUOTE answers (v2 GQUOTE-01)
