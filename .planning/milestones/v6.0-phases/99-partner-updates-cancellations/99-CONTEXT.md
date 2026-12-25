# Phase 99: Partner Updates & Cancellations - Context

**Gathered:** 2026-12-20
**Status:** Ready for planning

<domain>
## Phase Boundary

A partner (GNet) UPDATE is applied to every field (time, addresses, stops, passengers, notes, vehicle type), answered with success, and written to the booking history with what changed. A partner CANCEL gets an explicit answer — cancelled, or refused with a reason — that always matches the booking's state in dispatch. The assigned driver is told about a change and about a cancel, sees the new details, and the office calendar follows both (event updated on a change, removed on an accepted cancel).

Requirements: CHG-01, CHG-02, CHG-03. Robot checks: FI-19, FI-20, FI-22, FI-23.

The owner set one rule that shapes the whole phase: from 1 hour before pickup (or from the moment the driver has left, whichever comes first) a confirmed partner trip is closed to the partner — both CANCEL and UPDATE are refused with a reason and the office decides by hand (D-01, D-06).

Not in this phase: the evidence view and exchange log screens (100), continuous GPS (101), any charge to the partner for a late cancel (partner bookings skip every money path), editing of partner content by the office beyond what exists, changes to what the office itself may cancel (97 D-19 stays).

</domain>

<decisions>
## Implementation Decisions

### Partner CANCEL — when it is refused (CHG-02)
- **D-01:** A partner CANCEL on a booking that is confirmed or later is refused from 1 hour before the pickup time. Owner's own answer ("from 1 hour before the start"), replacing the status-based options that were offered.
- **D-02:** The refusal starts at whichever comes first: 1 hour before pickup OR the driver has left (`en_route` and later). A driver who left 2 hours before pickup already closes the trip to a partner cancel. A trip in progress is therefore never cancelled by the partner.
- **D-03:** A booking the office has not confirmed yet can be cancelled by the partner at any time, including inside the last hour. Nothing was promised and nobody was sent.
- **D-04:** Completed, no-show and already cancelled bookings keep today's answers (refused as finished / replay rules of Phase 95). Before the threshold a CANCEL is accepted in any open status, assigned included.
- **D-05:** When a CANCEL is refused, the partner gets `success:false` with a plain English reason, the booking status does not change, and the office sees a red marker "Partner asked to cancel — refused" with the time on the booking view, in the bookings list and on the dispatch board, plus an urgent operator email. The office then decides by hand: run the trip, cancel it on our side (97 D-19 path, CANCEL goes to GNet) or mark a no-show. The driver gets nothing on a refused cancel.

### Partner UPDATE — when it is refused and what it does to the assignment (CHG-01)
- **D-06:** The same threshold applies to UPDATE: on a confirmed-or-later booking, from 1 hour before pickup or from driver `en_route` (whichever first), the UPDATE is refused with a reason and nothing is applied. A not-yet-confirmed booking accepts an UPDATE at any time. — **Reversibility:** costly — today `gnet_apply_update` accepts an UPDATE in every open status; the refusal rule sits in the same function as the write and FI-20 grades the outcome.
- **D-07:** When an UPDATE is refused the office gets the marker "Partner asked for a change — refused", an operator email, and the list of fields "was → asked for", so the change can be entered by hand after a call with the partner. The refused request is stored; it is not applied.
- **D-08:** An accepted UPDATE that changes time or route on a trip with an assigned driver keeps the assignment. The driver stays, is notified (D-11..D-14) and sees the new details. No step back in status, nothing extra to GNet. The office replaces the driver by hand if he cannot do the new time.
- **D-09:** An accepted UPDATE that changes the vehicle class so that the assigned vehicle no longer fits the class rule (98 D-07: upgrade only, never a downgrade) removes the whole assignment — vehicle AND driver. The trip goes back to `confirmed` for a fresh assignment, the removed driver is notified, the office is alerted. Same behaviour and same GNet silence as the switched-off vehicle of 98 D-05 (GNet block shows "Partner has ASSIGNED, we show Confirmed"; the new assignment sends the new chauffeur and vehicle). A class change that the assigned vehicle still satisfies keeps the assignment.
- **D-10:** Carried forward and unchanged: note text new to the booking arrives hidden from the driver until the office switches it on (96 D-16, rule R5 in migration 110); the name sign always follows the partner; an agreed price survives the update (D-18).

### Telling the driver (CHG-01, CHG-03)
- **D-11:** Channel for both a change and a cancel: a push notification to the driver cabinet AND an email. The cancel reuses the existing "Trip cancelled" driver email (`sendDriverCancelledEmail`, already sent on site and office cancels). The change email carries only date, time, pickup, drop-off and stops — no client name, phone or notes (96 D-06).
- **D-12:** The driver is notified only about changes he can see: date and time, addresses, stops, flight, passengers, passenger count, name sign, booked duration. Hidden notes and office-only fields (partner account, requested vehicle type, affiliate note, price) trigger nothing. A new note reaches the driver when the office switches it on. The notification names what changed.
- **D-13:** The cabinet and the trip sheet show a "Changed by partner" block with a "Seen" button. Until the driver presses it the office sees a marker "driver has not seen the change yet". It does not block the trip or any driver step. — **Reversibility:** costly — it adds a new driver action and stored acknowledgement state read by the cabinet, the trip sheet, the booking view and the board.
- **D-14:** On an accepted cancel the assigned driver is notified at once (push + email) and the office calendar event is removed (FI-23). On an accepted update the calendar event is updated. The 1-hour phone rule (96 D-05, D-17) is untouched: a changed phone number is not sent in any notification.

### History and office signal (CHG-01)
- **D-15:** Partner changes are written to the booking's existing edit history (`booking_edit_audit_log`, the same feed that holds office edits), one row per changed field with old and new value, the author shown as "Partner (GNet)". Refused UPDATE and refused CANCEL requests and accepted cancels appear in the same feed. No separate partner-only list.
- **D-16:** An accepted UPDATE puts a marker "Changed by partner" on the booking view, in the bookings list and on the dispatch board until a staff member presses "Reviewed", and sends an operator email listing the changes — for every accepted UPDATE that changed something.
- **D-17:** An accepted partner cancel sits among cancelled bookings with a visible "Cancelled by partner" mark and the time (same pattern as "Declined by us", 97 D-03) and sends an operator email that names the assigned driver when there was one.
- **D-18:** When an UPDATE changes route, class or duration after a price was agreed (CONFIRMED already delivered), the agreed price stays as it is. The office sees a separate "check the price" marker with the newly computed reference figure; if the office changes the price, the partner receives it through the existing Phase 97 path (D-21 there). No automatic re-pricing of an agreed price.

### Carried forward (locked earlier — not re-discussed)
- `bookings.status` is written only through `advance_booking_status`; today's partner CANCEL branch writes the column directly and must stop doing so.
- After a partner cancel nothing more is sent to GNet for that booking (97 D-17, `gnet_mark_partner_cancel`); a step back in dispatch sends nothing (97 D-05).
- Business failures answer HTTP 200 with `success:false`; infrastructure failures answer 503 so GNet retries; the answer stays inside 3 seconds; NEW and UPDATE never wait on Google (95 D-15, RECV-02). Notifications, emails, calendar and history side effects must not delay or change the answer.
- An UPDATE for a reservation we do not hold is taken as a NEW; a NEW/UPDATE for a cancelled or finished reservation is refused (Phase 95/96 behaviour).
- Partner bookings skip every money path. No cancellation fee line is sent to the partner in this phase.
- Partner-supplied text is untrusted plain text, in the admin, in emails and in push bodies. No hard-coded prices. New EN strings need real translations in all locales.
- Security-relevant phase: commit with the `security:` prefix. The answer must never claim a state dispatch does not have.
- Migrations 111–115 are live and never edited; next number is 116 — check prod `list_migrations` and `origin/main` before picking it.
- GNet credentials stay in env; never read `.env.local`; live GNet calls only from owner-run scripts.

### Claude's Discretion
- Exact English reason phrases sent to the partner on a refused CANCEL / UPDATE, and wording of every marker, email, push and the "Changed by partner" block (in all locales where the driver surface is translated).
- How the 1-hour threshold is computed (it must use the stored pickup time in the pickup's own timezone, `gnet_bookings.pickup_tz`) and where it is enforced so the answer and the write cannot disagree (inside the same transaction as the status / update write).
- An UPDATE that arrives before the threshold but moves the pickup to less than 1 hour from now: suggested rule — accept, since the stored trip was still open; flag it in the operator email.
- Whether CANCEL and UPDATE go through `advance_booking_status` and a reworked `gnet_apply_update`, or a new RPC pair; how the refused request ("was → asked for") is stored.
- How the diff is computed for content tables (passengers, stops, notes, address parts) and how those rows are labelled in the history feed; whether hidden-note changes are logged with their text for the office.
- Which status-service profile carries the accepted partner cancel so the driver notice and calendar removal fire, and how duplicate driver notices are avoided when GNet repeats a CANCEL or UPDATE (replay is safe today).
- Shape of the "Seen" / "Reviewed" state (per booking or per update), and what happens to an unseen change when a second UPDATE arrives.
- Whether an UPDATE that changes nothing sends anything (suggested: success answer, no history row, no notice).
- What the robot needs for FI-20 and FI-23 "Needs review" to turn Pass — see the research flag in Specific Ideas.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Scope and requirements
- `.planning/ROADMAP.md` § "Phase 99: Partner Updates & Cancellations" — goal, 4 success criteria, security note, planning notes (CANCEL writes `bookings.status` directly; UPDATE overwrites flat columns; reuse of the per-field edit log)
- `.planning/REQUIREMENTS.md` — CHG-01, CHG-02, CHG-03, STAT-02, RECV-01 and the "Robot check coverage" table (FI-19, FI-20, FI-22, FI-23, FI-24)
- `.planning/PROJECT.md` — "GNet (2026-12)" context paragraph
- `.planning/phases/98-chauffeur-vehicle-closing-charges/98-CONTEXT.md` — D-05 (assignment removed, back to confirmed, GNet silent), D-07 (class rule), D-11 (vehicle-change push)
- `.planning/phases/97-reliable-status-delivery/97-CONTEXT.md` — D-03 ("Declined by us" mark pattern), D-05, D-17 (exchange closed), D-19 (office cancel of an assigned trip), D-21 (price change after CONFIRMED)
- `.planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-CONTEXT.md` — D-05, D-06, D-17 (driver visibility), D-08..D-10, D-16 (note decisions on UPDATE)
- `.planning/phases/95-reliable-intake-partner-mapping/95-CONTEXT.md` — D-11, D-15, D-16, D-17 (time as sent, 3-second answer, price gate)

### GNet external docs (not in repo)
- docs.grdd.dev — Farm In `affiliateReservation.action` UPDATE / CANCEL, expected reply shape for a refused cancel and a refused update
- docs.grdd.dev/gnet-platform/certification — what FI-19, FI-20, FI-22, FI-23 grade and at which trip stage the robot sends UPDATE and CANCEL
- Baseline robot report `0494892c-43b5-469e-a06a-87c3073e9e72` (dashboard.grdd.net → Integration robot → Certification)

### Schema
- `supabase/migrations/055_booking_edit_audit_log.sql` — `booking_edit_audit_log` (field, old_value, new_value, operator_id, changed_at, notified); the history feed of D-15
- `supabase/migrations/110_gnet_content_review_fixes.sql`, `supabase/migrations/115_stop_marks.sql` — `gnet_apply_update` (current definition is the later file); answers `updated` / `closed` only
- `supabase/migrations/111_gnet_status_pushes.sql` (~733), `supabase/migrations/112_gnet_push_review_fixes.sql` — `gnet_mark_partner_cancel`, ledger rules after a partner cancel (live; do not edit)
- `supabase/migrations/113_fleet_vehicle_assignment.sql` — vehicle on the assignment and the class rule
- `supabase/migrations/106_gnet_reservation_content.sql`, `supabase/migrations/109_gnet_reservation_content_writers.sql` — content tables and their writers

### Code to change
- `app/api/gnet/farmin/route.ts` — CANCEL branch (~186–262: direct `bookings.status` write, accepted in every status but completed / no_show, no driver notice, no calendar), UPDATE branch (~380–500: `applyUpdate`, no history, no notice, no threshold)
- `lib/gnet-intake.ts` — `findBookingForCancel`, `isClosedBookingStatus`, replay rules
- `lib/booking-status-service.ts` — side-effect profiles (`full`, `cancel-route`, `assign-route`, `payment-engine`); the partner cancel needs driver notice + calendar removal without client emails or money
- `lib/payments/cancel.ts` (~253–300) — `notifyAssignedDriver`, the existing "Trip cancelled" driver email with dedupe through the email log
- `lib/email.ts` — `sendDriverCancelledEmail`, `getAcceptedDriver`, operator alert emails (`sendGnetNewPartnerAlert`, `sendEmergencyAlert`)
- `lib/driver-cabinet/push.ts` (`sendDriverPush`), `lib/fleet-release-notify.ts` (`notifyReleasedDrivers`) — driver push and the "assignment removed" notice used by D-09
- `lib/google-calendar.ts` — `syncBookingToCalendar`, `calendarEventId`
- `app/api/admin/bookings/[id]/vehicle/route.ts`, `app/api/admin/bookings/[id]/assign/route.ts` — class rule and assignment writers (D-09 release path)
- `app/api/admin/bookings/route.ts`, `lib/landing-change.ts` — existing writers and readers of the edit log
- `components/admin/gnet/GnetBookingBits.tsx`, `components/admin/gnet/GnetPushMarker.tsx`, `components/admin/gnet/GnetPushBlock.tsx`, `lib/gnet-booking-info.ts`, `components/admin/BookingDetailPanel.tsx`, `components/admin/dispatch/BoardCard.tsx` — markers and the GNet block
- `app/(internal)/driver/trip/[token]/TripScreenForToken.tsx` and the cabinet ride loaders — "Changed by partner" block and "Seen" button
- `tests/gnet-farmin.test.ts`, `tests/helpers/gnet-ledger-double.ts` — Farm In tests and the ledger double

### Stale — do not use
- `.planning/research/*.md` — v5.0 research; not about GNet. Phase research must be fresh.

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `booking_edit_audit_log` with a history UI and per-field rows already exists for office edits; `operator_id` is nullable, so a partner author needs a marker of its own.
- `gnet_apply_update` already applies time, class, trip type, hours, luggage, flight, addresses, passenger count, lead passenger and the whole content (passengers, address parts, stops, notes) in one transaction, with partner-update note semantics.
- "Trip cancelled" driver email with email-log dedupe, `sendDriverPush`, and `notifyReleasedDrivers` (driver told his assignment was removed).
- Marker pattern on booking view / list / board from Phases 95–98 (`GnetPushMarker`, "awaiting close", "Declined by us").
- Operator alert emails in `lib/email.ts`.
- Google Calendar sync by deterministic event id.

### Established Patterns
- One status writer (`advance_booking_status`); side effects chosen by profile in `lib/booking-status-service.ts`.
- Side effects run inside `after()` with the service client and never throw into the request; the Farm In answer has a 3-second budget.
- Business state in Supabase migrations, TEXT + CHECK; SECURITY DEFINER RPCs need REVOKE from PUBLIC, anon, authenticated after DROP+CREATE.
- New tables deny-all RLS, service role only; reads through server loaders; one driver loader serves the trip sheet and the cabinet.
- Logs carry error codes only, never partner or database text.

### Integration Points
- The CANCEL branch is the only place that still writes `bookings.status` outside the single writer.
- The threshold check, the write and the answer must be one decision (same transaction), otherwise the answer can claim a state dispatch does not have.
- `gnet_apply_update` must return what changed (and a `refused` outcome) for the history, the notices and the answer.
- The assignment release path of 98 D-05 is the model for D-09.
- The driver loader is where the "Changed by partner" block and its acknowledgement are read.

</code_context>

<specifics>
## Specific Ideas

- Owner on the cancel threshold, in his own words: "from the moment of 1 hour before the start". The 1-hour mark already exists in the product as the moment the driver gets passenger phone numbers (96 D-05).
- Refused requests are not lost: the office sees what the partner asked for and acts by hand.
- **Research flag (certification risk):** FI-20 and FI-23 are "Needs review" in the baseline. Research must find out at which trip stage and how close to the pickup time the robot sends UPDATE and CANCEL. If the robot sends them on a confirmed booking inside the last hour or after EN_ROUTE, the explicit refusal with a reason must be shown to satisfy FI-22 / FI-23 ("answer matches dispatch"), and FI-20 needs an UPDATE that falls before the threshold. If the rule cannot pass the robot as decided, bring it back to the owner before planning — do not soften the rule silently.

</specifics>

<deferred>
## Deferred Ideas

- **Late-cancel fee for partners** — charging the partner when a cancel is refused or arrives late. Partner bookings skip every money path; a fee would be its own phase.
- **Driver must accept a changed trip again** — offered and not chosen; the driver stays and presses "Seen" only.
- **Automatic re-pricing of an agreed price after an UPDATE** — not chosen; the office reviews the price by hand.
- **Driver warned when a partner cancel was refused** — not chosen; office only.

</deferred>

---

*Phase: 99-Partner Updates & Cancellations*
*Context gathered: 2026-12-20*
