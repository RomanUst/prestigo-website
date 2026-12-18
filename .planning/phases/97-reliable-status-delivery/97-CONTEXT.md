# Phase 97: Reliable Status Delivery - Context

**Gathered:** 2026-12-18
**Status:** Ready for planning

<domain>
## Phase Boundary

Every dispatch step of a partner (GNet) trip reaches GNet exactly once, in order, with documented codes only. The agreed price travels with CONFIRMED in an explicit currency. Dispatch can decline a received reservation with a reason (REJECT). After CANCEL, REJECT, NO_SHOW or CLOSE nothing more is sent. A failed push is visible on the booking, retried automatically, re-sendable by hand, and a GNet sign-in failure alerts the operator.

Requirements: STAT-01, STAT-02, STAT-03, STAT-09, STAT-10 — plus the driver-change part of STAT-07, pulled in from Phase 98 by owner decision (D-08).

Not in this phase: the fleet directory and vehicle record (STAT-05), chauffeur details review (STAT-04), charge lines and the corrected CLOSE (STAT-06), partner UPDATE/CANCEL handling (Phase 99), GPS (Phase 101).

</domain>

<decisions>
## Implementation Decisions

### Declining a partner reservation (STAT-09)
- **D-01:** The office can decline a GNet reservation only while it is not yet confirmed. GNet receives REJECT with the reason. Once a reservation is confirmed, backing out is a cancellation and GNet receives CANCEL as today.
- **D-02:** The reason is picked from a preset list (for example: no car available, outside the service area, requested class not available, received too late — final list at Claude's discretion) with an optional free-text comment. The partner receives a ready English phrase for the picked reason plus the comment as typed. The comment is plain text.
- **D-03:** A declined reservation sits among cancelled bookings (`bookings.status = 'cancelled'`) with a visible "Declined by us" mark and the reason, in the booking view and in lists. No new booking status is added.
- **D-04:** A decline is final. The office confirms it in a dialog; afterwards the booking cannot be reopened and nothing more goes to GNet. If the partner wants the trip after all, they send a new reservation.

### Order of steps (STAT-01)
- **D-05:** When a status is moved back in dispatch, nothing is sent to GNet. The GNet block on the booking shows a line stating what the partner has versus what we have (for example "Partner has EN_ROUTE, we show Assigned"). No warning dialog.
- **D-06:** When steps are skipped (for example Assigned straight to Passenger on board), the system sends the skipped codes in order and then the current one, so the partner always sees the full chain. Research must confirm against the robot (FI-10) that back-filled codes sent in quick succession pass.
- **D-07:** Each code reaches GNet once. After a step back, walking forward again through codes GNet already has sends nothing; only codes beyond the furthest one delivered go out. A fast double click never sends a duplicate.
- **D-08:** When the driver is changed after ASSIGNED has been delivered, the new driver's name and phone are sent to the partner right away, at any step until the trip has ended. The vehicle data comes from the same source as today (class-based model, plate from `drivers.vehicle_info` when it looks like a plate); the vehicle record is Phase 98. This moves the driver-change part of STAT-07 from Phase 98 into Phase 97 — ROADMAP.md and REQUIREMENTS.md traceability should be updated during planning. Which code carries the update (a repeated current status with the new chauffeur block, or something else GNet documents) is for research; it is the one allowed exception to D-07.

### Failed push (STAT-10)
- **D-09:** A failed push is shown on the booking view: which code did not arrive, when, why, and when the next attempt is. The booking also carries a red marker in the bookings list and on the dispatch board.
- **D-10:** Automatic retry: 5 attempts, one minute apart. After the fifth failure automatic retries stop and only the manual re-send remains.
- **D-11:** Operator alert email in two cases: (a) GNet refuses our sign-in — sent at once, at most one such email per hour; (b) automatic retries for a booking are exhausted. A single transient failure sends no email.
- **D-12:** The "Send again" button appears on the booking only when something has not been delivered. It sends every undelivered code in order and never repeats a code GNet already has.

### End of trip and price (STAT-02, STAT-03)
- **D-13:** CLOSE is no longer sent automatically after COMPLETE. "Completed" sends COMPLETE only; the office closes the trip with a separate "Close trip" action. — **Reversibility:** costly — it changes the existing COMPLETE-then-CLOSE behaviour in `lib/gnet-push.ts` and adds an office step that Phase 98 (charge lines, corrected CLOSE) builds on.
- **D-14:** The "Close trip" dialog shows the agreed price; the office may change the total before sending. GNet receives one all-inclusive line that equals the total. Separate lines (waiting, parking) and the corrected CLOSE are Phase 98.
- **D-15:** A completed partner trip that is not yet closed carries an "awaiting close" marker in the bookings list and on the booking view until CLOSE is delivered. No email reminder, no automatic close.
- **D-16:** A partner no-show sends NO_SHOW and then nothing more for that booking. No CLOSE follows a no-show in this phase. Research must confirm NO_SHOW is a documented code the robot accepts.
- **D-17:** Once the exchange has ended (CANCEL, REJECT, NO_SHOW or CLOSE delivered), the GNet block on the booking shows "Exchange with the partner is closed: last code X, date". Later edits to the booking, by anyone, send nothing.
- **D-18:** The partner price is always in EUR. Every message that carries a price states EUR explicitly in the form GNet reads unambiguously (FI-12); the exact field is for research.

### Carried forward (locked earlier — not re-discussed)
- A partner booking cannot be confirmed without a price (Phase 95 D-16); the office-agreed figure `gnet_bookings.agreed_amount_eur` wins over the computed one.
- Changing the agreed price after CONFIRMED re-sends CONFIRMED with the new price (existing `force` path in the partner-price route) — keep working under the new once-only rule.
- `bookings.status` is written only through `advance_booking_status`.
- Partner bookings skip every money path (hold, capture, no-show fee, extra charge).
- A push never blocks or fails the admin or driver action that caused it.
- GNet credentials stay in env; never read `.env.local`; live GNet calls only from owner-run scripts.
- Partner-supplied and office-typed text sent or shown is plain text, never HTML.
- No hard-coded prices in `app/` or `components/`.
- Existing `gnettest` robot bookings stay in production data until sign-off.

### Owner answers after research (2026-12-18)
- **D-19:** Cancelling a partner trip that is already assigned or later: the office may still cancel it on our side. CANCEL is sent to GNet; if GNet refuses it (the docs say only the sender can cancel from ASSIGNED on), the booking shows a red marker with a plain message that GNet refused the cancel and the partner must cancel on their side. A refused cancel is not retried automatically. This refines D-01 for assigned-and-later trips.
- **D-20:** D-10 reads as the first attempt plus 5 automatic retries one minute apart (up to 6 sends in total). After the fifth retry fails only the manual re-send remains.
- **D-21:** Changing the agreed price after the trip has moved past CONFIRMED does not re-send the literal CONFIRMED code. The furthest code GNet already has is repeated with the new price (while the trip is only confirmed that code is CONFIRMED). Once the trip is completed the new price is stored only and nothing is sent.
- **D-22:** The total confirmed in the "Close trip" dialog is stored in its own column (`gnet_bookings.closed_total_eur`); `agreed_amount_eur` keeps the agreed price and is not overwritten. This settles the last Discretion item below.

### Claude's Discretion
- Whether retries ride the existing outbox + QStash dispatcher (`lib/outbox.ts`, as `gnet.price` does) or another scheduler — the Vercel crons run once a day, so a one-minute cadence needs QStash or similar.
- How delivery is recorded per code (the current single `last_push_status` / `last_push_error` pair cannot express "furthest delivered", back-fill or several undelivered codes) and how the crash window between claim and push is closed.
- Final wording and number of decline reasons and their English phrases; where the reason is stored.
- Wording of all admin lines, markers and the alert emails; exact placement inside the existing GNet booking block.
- How REJECT is carried on the wire (status code and reason field).
- Timestamps on back-filled codes.
- Whether the "Close trip" total, when changed, also updates `agreed_amount_eur`.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Scope and requirements
- `.planning/ROADMAP.md` § "Phase 97: Reliable Status Delivery" — goal, 5 success criteria, planning notes; also § Phase 98 (STAT-07 partly moved here by D-08; CLOSE charge lines build on D-13/D-14)
- `.planning/REQUIREMENTS.md` — STAT-01, STAT-02, STAT-03, STAT-07, STAT-09, STAT-10 and the "Robot check coverage" table (FI-9, FI-10, FI-11, FI-12, FI-16, FI-18, FI-24)
- `.planning/PROJECT.md` — "GNet (2026-12)" context paragraph
- `.planning/phases/95-reliable-intake-partner-mapping/95-CONTEXT.md` — D-12 (manual decline instead of auto refusal), D-16 (no CONFIRMED without a price)
- `.planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-CONTEXT.md` — D-03 (seat-count marker, office declines by hand), D-13 (stop time charged at close, Phase 98)

### GNet external docs (not in repo)
- docs.grdd.dev — status codes list (REJECT, NO_SHOW, CLOSE), `statusUpdateObj` fields (reason, currency, chauffeur, fees), `providerUpdateStatusByTransactionId`
- docs.grdd.dev/gnet-platform/certification — what FI-9, FI-10, FI-11, FI-12, FI-16, FI-18, FI-24 grade
- Baseline robot report `0494892c-43b5-469e-a06a-87c3073e9e72` (dashboard.grdd.net → Integration robot → Certification)

### Code to change
- `lib/gnet-push.ts` — `pushGnetForTransition`: claim-then-push per status, no ordering or end-of-exchange guard, automatic CLOSE after COMPLETE, `last_push_error` never retried
- `lib/gnet-client.ts` — `GnetStatus` (no REJECT), `PRESTIGO_TO_GNET_STATUS`, `buildStatusBody` (`totalAmount` without a currency), 401/400 token retry
- `lib/gnet-token.ts` — sign-in path (getToken2, then the Core login `legacy` token); source of the sign-in failure alert
- `lib/booking-status-service.ts` (~line 245), `lib/driver-trip-step.ts` (~176), `app/api/admin/bookings/[id]/assign/route.ts`, `app/api/admin/bookings/[id]/partner-price/route.ts` — the four callers of the push
- `lib/booking-status.ts` — status vocabulary and terminal set (no `rejected` status; D-03 keeps it that way)
- `app/api/gnet/farmin/route.ts` — partner CANCEL branch (terminal rules to stay consistent with D-17)
- `supabase/migrations/039_gnet_bookings.sql`, `supabase/migrations/103_gnet_agreed_amount.sql` — `gnet_bookings` push columns; next migration 111

### Reusable infrastructure
- `lib/outbox.ts`, `lib/outbox-backoff.ts`, `lib/outbox-store.ts`, `lib/gnet-price-deliver.ts` — outbox + QStash dispatcher with a GNet job already on it (`gnet.price`)
- `lib/qstash.ts` — delayed job scheduling
- `lib/email.ts` — `sendGnetNewPartnerAlert`, `sendEmergencyAlert` (operator alert path)
- `components/admin/gnet/GnetBookingBits.tsx`, `components/admin/BookingDetailPanel.tsx`, `components/admin/dispatch/BoardCard.tsx`, `components/admin/TripEditPanel.tsx` (shows `last_push_error` only in the partner-price note today)

### Stale — do not use
- `.planning/research/*.md` — v5.0 research; not about GNet. Phase research must be fresh.

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- Outbox with QStash dispatcher, backoff and admin store: a ready retry carrier; `gnet.price` is the precedent for a GNet job.
- Operator alert emails in `lib/email.ts`: reuse for the sign-in and retries-exhausted alerts.
- GNet booking block (`GnetBookingBits.tsx`) and the Phase 95/96 list and board markers: the place and the pattern for the new lines and markers.
- `force` re-send in the partner-price route: existing manual re-push of CONFIRMED.

### Established Patterns
- Pushes run inside `after()` with the service client and never throw into the request.
- One status writer (`advance_booking_status`); side effects are chosen by profile in `lib/booking-status-service.ts`.
- Business state lives in Supabase migrations with TEXT + CHECK columns, not enums.

### Integration Points
- The claim filter in `pushGnetForTransition` is `last_push_status <> X`, so a step back re-sends an earlier code today — the core of D-05/D-07.
- COMPLETE and CLOSE are sent in one call today; D-13 splits them.
- The cancel route (`cancel-route` profile) pushes nothing; the decline action is a new admin path that must push REJECT.
- Vercel crons are daily; a one-minute retry (D-10) cannot ride them.

</code_context>

<specifics>
## Specific Ideas

- Retry cadence stated by the owner: "5 attempts, once a minute".
- Driver change: "send the new driver's data" — immediately, at any step.
- CLOSE is an office decision, not an automatic consequence of the driver finishing the trip.

</specifics>

<deferred>
## Deferred Ideas

- Per-partner currency (CZK, USD) — not wanted; EUR only.
- Email digest or automatic close for trips left unclosed — not wanted now; marker only.
- A list of all failed pushes in the GNet admin section — not chosen; the exchange log arrives in Phase 100.
- Reopening a declined reservation locally — rejected; a decline is final.

</deferred>

---

*Phase: 97-Reliable Status Delivery*
*Context gathered: 2026-12-18*
