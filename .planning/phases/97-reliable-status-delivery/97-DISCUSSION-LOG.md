# Phase 97: Reliable Status Delivery - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-18
**Phase:** 97-Reliable Status Delivery
**Areas discussed:** Declining a partner reservation, Step back and skipped steps, Failed push, End of trip and price

---

## Declining a partner reservation

| Question | Option | Selected |
|----------|--------|----------|
| Until when can the office decline? | Only before confirmation (later = CANCEL) | ✓ |
| | Until the trip starts (always REJECT) | |
| How is the reason given? | Preset list + optional comment | ✓ |
| | Free text only | |
| | List only | |
| Where does a declined reservation sit? | Among cancelled, marked "Declined by us" | ✓ |
| | Separate "Rejected" status | |
| Is a decline final? | Yes, cannot be reopened | ✓ |
| | Can be reopened locally (GNet not told) | |

**User's choice:** all recommended options.
**Notes:** none.

---

## Step back and skipped steps

| Question | Option | Selected |
|----------|--------|----------|
| What does the office see after a step back? | A line on the booking (partner has X, we have Y) | ✓ |
| | Warning dialog before the step back | |
| | Nothing | |
| Skipped steps | Send the skipped codes in order, then the current | ✓ |
| | Current step only | |
| | Claude decides after research | |
| Forward again after a step back | Each code once, no resend | ✓ |
| | Send again | |
| Driver changed after ASSIGNED | Leave to Phase 98 | |
| | Do it now | |

**User's choice:** recommended for the first three; for the driver change the user typed "посылаем данные нового водителя" (send the new driver's data).
**Notes:** Follow-up asked when the update goes out: "Right away, at any step" (selected) vs "Only before departure". This moves the driver-change part of STAT-07 from Phase 98 into Phase 97.

---

## Failed push

| Question | Option | Selected |
|----------|--------|----------|
| Where is a failure visible? | Booking view + marker in list and board | ✓ |
| | Booking view only | |
| | Plus a list of all failures in the GNet section | |
| Automatic retries | Frequent and short (1, 5, 15 min … about a day) | |
| | Until it succeeds (several days) | |
| | Claude decides | |
| When does the operator get an email? | Sign-in failure + retries exhausted | ✓ |
| | Sign-in failure only | |
| | Any failure | |
| "Send again" button | Everything undelivered, in order | ✓ |
| | Any status on demand | |

**User's choice:** recommended, except retries — the user typed "5 попыток раз в минуту" (5 attempts, once a minute).
**Notes:** none.

---

## End of trip and price

| Question | Option | Selected |
|----------|--------|----------|
| When does CLOSE go out? | Automatically right after "completed" | |
| | Separate office button | ✓ |
| Partner no-show | NO_SHOW and silence | ✓ |
| | NO_SHOW then CLOSE with the price | |
| | Claude decides | |
| Show that the exchange is closed? | A line on the booking | ✓ |
| | Do not show | |
| Currency of the price | Always EUR | ✓ |
| | Per-partner currency | |
| "Close trip" dialog | Total can be changed | ✓ |
| | Confirmation only | |
| Trip completed but not closed | "Awaiting close" marker | ✓ |
| | Marker + daily email | |
| | Automatic close after 24 h | |

**User's choice:** as marked.
**Notes:** Choosing a separate CLOSE button departs from today's automatic COMPLETE-then-CLOSE.

---

## Claude's Discretion

- Retry carrier (outbox + QStash or other), per-code delivery record, crash-window handling
- Decline reasons list and English phrases; storage of the reason
- Admin wording and placement; alert email wording
- REJECT wire format; timestamps on back-filled codes
- Whether a changed close total updates `agreed_amount_eur`

## Deferred Ideas

- Per-partner currency
- Email digest / automatic close for unclosed trips
- List of all failed pushes in the GNet section (exchange log is Phase 100)
- Reopening a declined reservation locally
