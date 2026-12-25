# Phase 100: Certification Tooling & Evidence - Context

**Gathered:** 2026-12-22
**Status:** Ready for planning — assumptions mode, owner not consulted. 8 decisions are provisional and wait for the owner (see the last section).

<domain>
## Phase Boundary

Robot runs become safe to repeat and every piece of evidence GNet asks for is one view away:

1. A reservation from a sender flagged as test is marked as test in the admin and stays out of revenue statistics, the office Google Calendar and notifications to real drivers.
2. One documented command lists and then removes test reservations with their dependent rows. It cannot match a real booking and it does not touch the existing `gnettest` bookings before sign-off.
3. The booking view shows in one place every field GNet asks to see: pickup time, addresses and stops, passengers, requested type and class dispatched, notes, the applied UPDATE and the cancel answer.
4. The booking view shows the exchange with GNet in time order — what arrived, what we answered, what we sent — for the admin only and without credentials.

Requirements: CERT-01, CERT-02. Robot checks: CX-1 and CX-3 stay Pass; FI-3, FI-4, FI-5, FI-6, FI-7, FI-20, FI-23 get their evidence.

How this context was made: the owner was not available and asked for the recommended option wherever his choice is needed. No question was asked. Every decision below comes from the code and the earlier phases. Decisions marked **(provisional — owner to confirm)** are business choices he has not seen yet.

Not in this phase: any change to what GNet receives or how a partner request is answered (95–99), continuous GPS (101), the written run procedure, the robot re-run and the release of the evidence hold after sign-off (102), a test flag for site or manual bookings, a time-based cleanup of the exchange log, removing a driver's data from the log.

</domain>

<decisions>
## Implementation Decisions

### What makes a reservation "test" (CERT-01)
- **D-01:** The stored truth is the per-booking column `bookings.is_test` (migration 107, live, no reader and no writer today). Every filter in this phase reads this one column. Nothing works out "test" at read time from the partner record.
- **D-02:** The source of the flag is the sender: `gnet_partners.is_test` (migration 104, live, not shown in the admin today). A reservation that arrives from a partner flagged as test is stamped `is_test = true` inside the intake transaction, for a NEW and for an UPDATE that is taken as a NEW. Today `gnet_intake_new` does not copy the flag — this phase adds it.
- **D-03:** The office switches "Test sender" on a partner in GNet → Partners, behind a confirm dialog that names how many existing reservations will be marked. Switching it ON marks every existing reservation of that partner as test in the same database call. This covers the existing `gnettest` bookings and the second test sender of Phase 102, whose first reservation arrives before anybody can flag it. Switching it OFF only affects future reservations: a reservation never goes from test back to real by a partner switch. The service record (the partner row with no account number) can never be flagged as test. **(provisional — owner to confirm)**
- **D-04:** The test flag changes nothing GNet sees. Answers, status pushes, the price, chauffeur and vehicle, CLOSE and charge lines go out exactly as for a real partner. The robot's Full lifecycle case keeps working and CX-1 / CX-3 stay Pass.
- **D-05:** Scope is GNet reservations only. There is no control to mark a single booking as test or to un-mark one, and no test flag for site or manual bookings.

### Staying out of revenue statistics (CERT-01)
- **D-06:** Test reservations are excluded from every figure on `/admin/stats`. Two places enforce it: `public.stats_trips()` (the one SQL source behind `stats_conversion`, `stats_customers`, `stats_b2b`) and the eight direct `bookings` queries in `app/api/admin/stats/route.ts` (today's KPIs, month revenue, vehicle and trip-type breakdowns, the 12-month series). The roadmap note that stats "already read through SQL RPCs" is true only for the three sub-tabs. A text test pins both places.

### Staying out of the office calendar (CERT-01)
- **D-07:** A test reservation never has an event in the office Google Calendar. It is enforced in `syncBookingToCalendar` (`lib/google-calendar.ts`), the single place every calendar write goes through: a test booking is handled as "no event" and an existing event is deleted. Marking existing reservations as test (D-03) must trigger a re-sync so their events disappear. If a second calendar id for tests is configured, test reservations are mirrored there instead; with no such setting they are mirrored nowhere. The optional test calendar exists because the calendar checks deferred from Phase 99 (event updated on a partner change, removed on a partner cancel) are run on robot bookings. **(provisional — owner to confirm)**

### Staying out of driver notifications (CERT-01)
- **D-08:** Real drivers never receive anything about a test reservation, because a test reservation can only be assigned to a driver marked "Test driver" (a new flag on the driver record, switched on the driver form). The test driver gets the normal notices — offer, accepted, changed, cancelled, removed, reminders, pushes — so the owner can still check them on his own phone and mailbox. A blanket "no driver notice on test reservations" was not chosen: the human checks deferred from Phases 97–99 (driver push and email on a partner change and cancel) are run on `gnettest` bookings with the owner's test driver and would become impossible. **(provisional — owner to confirm)**
- **D-09:** The rule is enforced when a driver is assigned (admin API and database), in both directions: a real driver cannot be put on a test reservation, and a test driver cannot be put on a real reservation (a real passenger never gets the test driver and GNet never receives a test chauffeur for a real trip). A second guard sits at send time: a driver who is not a test driver gets nothing about a booking that is test. It covers a real driver who was already on a reservation when it became test (D-03); the confirm dialog of D-03 names such reservations.
- **D-10:** On the driver's own screens (cabinet, trip sheet) a test trip carries a visible "TEST" mark. Everything else is unchanged: phones only from 1 hour before pickup (96 D-05), emails with date and route only (96 D-06), hidden notes stay hidden.
- **D-11:** Office emails about a test reservation (new partner, partner change, refused cancel, failed push) are still sent, with "[TEST]" at the start of the subject. The office is the tester and these emails are part of the checks. Client emails are not affected — partner bookings never send them.

### Marking in the admin (CERT-01)
- **D-12:** A "TEST" badge sits beside the booking reference in the bookings list, on the dispatch board card, in the in-app dispatch calendar and in the booking view header. The partner record shows "Test sender" in the Partners panel and next to the partner name in the booking view. Admin design tokens only (the `BadgeShell` families), no hex colours, English.
- **D-13:** Test reservations stay visible in the list and on the board — the office works the robot run there. The bookings list gets a filter "All / Hide test / Only test".

### The purge command (CERT-01)
- **D-14:** The rules live in the database, in two functions callable by the service role only: one lists, one deletes. A booking is matched only when all of this is true: `is_test = true`, `booking_source = 'gnet'`, a `gnet_bookings` row exists, its partner is flagged test now, and the partner's evidence hold is off (D-16). If any matched booking shows a trace of money (a payment record, a Stripe id, a paid amount) the whole run stops and removes nothing. The delete removes exactly the set that was listed: it takes the count and a fingerprint of the list and refuses when they no longer match.
- **D-15:** The "one documented command" is an owner-run script in `scripts/`. Run with no flag it prints the list (reference, partner, status, pickup date, created date — no names, phones or addresses) and removes nothing. Deleting needs a flag plus typing a confirmation phrase that contains the count. The same two functions can be called by the orchestrator through SQL. There is no purge button in the admin. **(provisional — owner to confirm)**
- **D-16:** Evidence hold per sender: a partner flagged as test is on hold by default, and the purge skips every reservation of a sender on hold and lists it as "kept as evidence". Releasing the hold is a separate explicit step that belongs to Phase 102, after GNet's sign-off is recorded in the repo. With the hold on, the command cannot remove the `gnettest` bookings even by mistake. **(provisional — owner to confirm)**
- **D-17:** A purge removes the booking and everything that hangs on it in one transaction: the GNet snapshot, passengers, address parts, stops and stop marks, notes, status pushes, close lines, partner events, edit history, status log, driver assignments, email log rows, identity links and the exchange-log rows (by booking and by transaction id). A dependent row the function does not know about blocks the delete (fail closed) — it is never left orphaned. Each run leaves a record of who, when, how many and which references, with no personal data.
- **D-18:** Until sign-off the delete is proven only by a rolled-back smoke on synthetic rows. Against production only the listing is run. Nothing in this phase's plans or verification deletes a `gnettest` booking.

### The exchange log — what is recorded (CERT-02)
- **D-19:** Two writers fill `gnet_exchange_log` (migration 107, live, empty). Inbound: the Farm In route records every authenticated request — NEW, UPDATE, CANCEL, QUOTE and a payload that failed validation — as one row holding the request and our answer. Outbound: every HTTP attempt of a status or price push, recorded where the push is sent (`drainGnetPushes` in `lib/gnet-push.ts`, the only caller of `pushGnetStatus`; the client itself does not know the booking). Token requests to GNet are never recorded. Requests that fail Basic Auth are never recorded.
- **D-20:** Stored per exchange: time, direction, kind, transaction id, booking link, HTTP status, success flag, a short message, the request body and the answer body. Never stored: headers, the Authorization value, the GNet token, Basic Auth credentials, environment values. Bodies also pass a filter that drops keys named like a credential, as a second line of defence, and are capped in size.
- **D-21:** Recording never delays or changes the answer to GNet and never fails a push. It is written after the answer; a failed write is logged with a code only. A lost log row is accepted: the log is evidence, the status ledger of Phase 97 stays the source of truth for delivery.
- **D-22:** A row is linked to its booking when the booking is known. A request answered without a booking (a refused NEW, a QUOTE) keeps its transaction id only. The booking view reads rows by booking id or by the booking's transaction id.
- **D-23:** Retention: rows are kept as long as the booking exists. There is no time-based cleanup in this phase. Rows go away with the purge (test reservations) and are blanked by erasure (D-24). The stored GNet payload on `gnet_bookings` is kept the same way today. **(provisional — owner to confirm)**
- **D-24:** GDPR erasure reaches the log. `erasure_anonymise_person` blanks the request body, the answer body and the message of every log row of an erased booking (by booking id and by transaction id); time, direction, kind and status stay; the count is reported with the other erasure counts. This is the treatment `gnet_bookings.raw_payload` has had since migration 075.
- **D-25:** Admin only. The log is read through an admin-guarded endpoint with the service client and is loaded when the view is opened. It is never part of the bookings list payload, the driver loaders, the cabinet, the trip sheet or any client page. Bodies are shown as untrusted plain text.

### The evidence view (CERT-02)
- **D-26:** Placement: a "GNet evidence" section inside the booking view (`BookingDetailPanel`), for GNet bookings only, closed by default, read-only, in a fixed order: (1) pickup date and time exactly as the partner sent them; (2) pickup, stops in order, drop-off, with address parts and airport line; (3) passengers in the order sent; (4) vehicle — requested type → class dispatched, the substitution mark, and the vehicle actually assigned; (5) notes by field — trip, pickup, drop-off, each stop, driver, affiliate, other — with what the driver can see; (6) the applied UPDATE — time, fields changed, old → new — and any refused update; (7) the cancel answer — cancelled or refused, the reason sent, the time; (8) the exchange in time order. **(provisional — owner to confirm)**
- **D-27:** The fields the booking view already shows stay where they are. The evidence section reuses the same loaded data and components (`GnetVehicleLine`, `GnetPassengersBlock`, `GnetAddressParts`, `GnetNotesBlock`, the partner events of Phase 99, the edit history). No second mapping of the partner payload.
- **D-28:** The exchange list is one list, oldest first. An inbound exchange shows two lines from one row — "Received" and "We answered". An outbound attempt shows "We sent" and GNet's answer. Each line has the time, the kind, the HTTP status and the result; the JSON opens on demand.
- **D-29:** The existing push block (`GnetPushBlock`: delivered, failed, waiting, "Send again", close) stays as the working tool of dispatch. The exchange list is the record. A push that is waiting or was never attempted appears only in the push block.
- **D-30:** The GNet admin section gets a third tab "Exchange log": recent exchanges including those with no booking (refused NEW, QUOTE, invalid payload), read-only, paged, searchable by transaction id. Phase 95 D-10 reserved this place. **(provisional — owner to confirm)**
- **D-31:** A booking older than the log shows an honest empty state ("No exchange recorded — the log starts on {date}"). Nothing is rebuilt from the stored payload.

### Carried forward (locked earlier — not re-decided)
- Migrations 104–115 are live and never edited. 116 and 117 (Phase 99) exist as files only; their live apply is postponed by the owner. Phase 100 SQL sits on top of 116 / 117 and goes into a NEW migration numbered 118 or later. The next free number is re-checked against production `list_migrations` and `origin/main` at apply time (see Specific Ideas — `origin/main` already holds a different `112_*` file).
- Executors cannot apply SQL, cannot `npm install`, cannot run a dev server. The phase is planned as files + text tests + a rolled-back smoke now, live apply later by the orchestrator or the owner, as in Phases 97–99.
- The existing `gnettest` robot bookings stay in production until certification passes (owner decision 2026-12-14).
- `bookings.status` is written only through `advance_booking_status`. Partner bookings skip every money path.
- The Farm In answer stays inside 3 seconds; business failures answer 200 with `success:false`, infrastructure failures 503; NEW and UPDATE never wait on Google.
- New tables are deny-all RLS, service role only; TEXT + CHECK, never ENUM; a SECURITY DEFINER function re-created with DROP + CREATE needs `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated` again.
- Logs carry codes only, never names, phones, addresses, partner text or database text.
- Partner-supplied text is untrusted plain text everywhere. No hard-coded € prices in `app/` or `components/`. Admin and driver screens are English-only.
- The driver sees passenger phones only from 1 hour before pickup; driver emails carry date and route only.
- Security-relevant phase: commit with the `security:` prefix. GNet credentials stay in env; never read `.env.local`; live GNet calls only from owner-run scripts.

### Claude's Discretion
- How the flag is stamped at intake: a re-definition of `gnet_intake_new` (the 109 body verbatim plus the flag) or a trigger on the `gnet_bookings` insert. It must be the same transaction as the intake.
- Names and shapes of the new SQL objects (partner hold column, driver test flag, purge functions, purge record), and whether the phase needs one migration or two.
- How the re-sync of calendar events is triggered when existing reservations become test (adding `is_test` to the `bookings_gcal_sync` trigger columns, or posting the sync from the flagging call).
- Names of the `kind` values (the column allows `^[a-z_]{1,40}$`), the size cap for bodies, the exact key names the credential filter drops, and what is stored for a payload that is not valid JSON (suggested: a row with a message and no body).
- Whether the pickup zone is shown beside the pickup time in the evidence section (Phase 95 kept the zone columns out of the admin info on purpose; the time "as sent" is what FI-3 grades).
- Wording of every badge, chip, dialog, empty state and email prefix; the default of the list filter (suggested: All); the label of the existing "GNet exchange" field once the evidence section also shows an exchange list.
- The fingerprint used by the purge to tie the delete to the listed set, and the batch limit.
- Where the owner-run purge script takes the service key from, following the project rule for owner-secret commands (a script run in the owner's terminal that prompts for the key; never a key in the repo or in chat).

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Scope and requirements
- `.planning/ROADMAP.md` § "Phase 100: Certification Tooling & Evidence" — goal, 4 success criteria, security note, planning notes; § "Phase 102" — sign-off and the release of the `gnettest` bookings
- `.planning/REQUIREMENTS.md` — CERT-01, CERT-02, the "Robot check coverage" table (CX-1, CX-3, FI-3..FI-7, FI-20, FI-23) and the "Out of scope" row about `gnettest` (owner decision 2026-12-14)
- `.planning/PROJECT.md` — "GNet (2026-12)" context paragraph
- `.planning/phases/95-reliable-intake-partner-mapping/95-CONTEXT.md` — D-10 (GNet admin section; exchange log reserved there), the partner record and its test flag
- `.planning/phases/96-reservation-content-passengers-addresses-stops-notes/96-CONTEXT.md` — D-05, D-06, D-16, D-17 (what the driver may see)
- `.planning/phases/97-reliable-status-delivery/97-CONTEXT.md` — the status ledger and the push block
- `.planning/phases/98-chauffeur-vehicle-closing-charges/98-CONTEXT.md` — D-07 (class rule), D-26 (erasure precedent for stop marks)
- `.planning/phases/99-partner-updates-cancellations/99-CONTEXT.md` — D-05, D-07, D-15..D-17 (partner events, history, markers)
- `.planning/phases/99-partner-updates-cancellations/99-OWNER-ACTIONS.md` — the human checks run on `gnettest` bookings with a test driver (they shape D-07 and D-08)
- `.planning/phases/99-partner-updates-cancellations/99-11-LIVE-APPLY.md` — state of the postponed apply of 116 / 117
- `.planning/phases/98-chauffeur-vehicle-closing-charges/98-UI-SPEC.md`, `.planning/phases/99-partner-updates-cancellations/99-REVIEW-UI.md` — admin design rules for GNet blocks and markers

### GNet external docs (not in repo)
- docs.grdd.dev/gnet-platform/certification — what the reviewer wants to see for FI-3..FI-7, FI-20, FI-23 and how CX-1 / CX-3 are graded
- Baseline robot report `0494892c-43b5-469e-a06a-87c3073e9e72` (dashboard.grdd.net → Integration robot → Certification)

### Schema
- `supabase/migrations/104_gnet_partners_vehicle_types.sql` — `gnet_partners.is_test`, `gnet_bookings.partner_id`, the single service record
- `supabase/migrations/107_gnet_fleet_exchange_log.sql` — `gnet_exchange_log` (booking link ON DELETE SET NULL, `kind` pattern, `message` ≤ 1000, deny-all) and `bookings.is_test`; its header lists what Phase 100 owes
- `supabase/migrations/109_gnet_reservation_content_writers.sql` — current `gnet_intake_new` (the function that must stamp the flag)
- `supabase/migrations/084_booking_statuses_status_log.sql` (~535) — current `stats_trips()`
- `supabase/migrations/063_bookings_gcal_sync_trigger.sql`, `supabase/migrations/113_fleet_vehicle_assignment.sql` (~332) — calendar triggers and their watched columns
- `supabase/migrations/115_stop_marks.sql` (~223) — current `erasure_anonymise_person` (scrubs `gnet_bookings.raw_payload`, deletes passengers and notes); `supabase/migrations/110_gnet_content_review_fixes.sql` (~416) — `erasure_booking_ids`
- `supabase/migrations/111_gnet_status_pushes.sql` — `gnet_status_pushes` ledger
- `supabase/migrations/116_gnet_partner_changes.sql`, `supabase/migrations/117_gnet_partner_update.sql` — `gnet_partner_events` (applied / refused / cancelled, fields, reason), `gnet_apply_cancel`, `gnet_apply_update`; files only, never edited from this phase
- `supabase/migrations/039_gnet_bookings.sql`, `085_payment_state_card_on_file.sql`, `089_stops_landing_extra_charges.sql` — foreign keys to `bookings` with ON DELETE RESTRICT (the purge must delete in order)
- `supabase/migrations/100_driver_cabinet.sql` — the driver record (no test flag today)

### Code to change
- `app/api/gnet/farmin/route.ts` — many return points (cancel ~254–306, replay ~320, update ~440–530, intake ~540–609); the inbound capture has to wrap the handler
- `lib/gnet-push.ts` (~715–730, `drainGnetPushes`, injectable `send`) and `lib/gnet-client.ts` (`pushGnetStatus`, `buildStatusBody`, `postOnce`, `readErrorDetail`) — the outbound capture; the token travels in a header only
- `lib/gnet-token.ts` — token requests; never recorded
- `app/api/admin/stats/route.ts` (~110–120) — the eight direct revenue queries; `app/api/admin/stats/{conversion,customers,b2b}/route.ts` — the RPC readers
- `lib/google-calendar.ts` (`syncBookingToCalendar` ~309), `app/api/webhooks/booking-calendar/route.ts`
- Driver senders: `app/api/admin/bookings/[id]/assign/route.ts`, `app/api/admin/bookings/[id]/vehicle/route.ts`, `app/api/admin/fleet/[id]/route.ts`, `app/api/cron/reminder-24h/route.ts`, `app/api/cron/reminder-2h/route.ts`, `lib/driver-offer.ts`, `lib/driver-cabinet/offer-notify.ts`, `lib/driver-cabinet/push.ts`, `lib/driver-accept-email.ts`, `lib/fleet-release-notify.ts`, `lib/gnet-partner-notify.ts`, `lib/gnet-partner-notice-catchup.ts`, `lib/payments/cancel.ts`, `lib/email.ts` (`sendDriver*`)
- `lib/gnet-booking-info.ts` (`AdminBookingGnet`, `attachGnetInfo`, `loadPartnerChangeSummary`), `components/admin/BookingDetailPanel.tsx` (~357–540), `components/admin/gnet/GnetBookingBits.tsx`, `components/admin/gnet/GnetPushBlock.tsx`, `components/admin/gnet/GnetPartnerChangesBlock.tsx`
- `components/admin/BookingsTable.tsx`, `components/admin/dispatch/BoardCard.tsx`, `components/admin/dispatch/DispatchCalendar.tsx`, `components/admin/StatusBadge.tsx` (`BadgeShell`)
- `components/admin/gnet/GnetTabs.tsx`, `GnetPartnersPanel.tsx`, `GnetPartnerForm.tsx`, `lib/gnet-admin-schemas.ts`, `app/api/admin/gnet/partners/` — the partner switch; `app/(internal)/admin/(dashboard)/gnet/` — the new tab
- `app/(internal)/admin/(dashboard)/drivers/` and its API — the "Test driver" switch
- `app/(internal)/driver/` — the "TEST" mark on the driver's screens
- `app/api/admin/bookings/[id]/gnet-resend/route.ts` — the admin guard pattern (`getAdminUser`, `enforceMaxBody`, zod id, service client)
- `scripts/backfill-gnet-content.ts` — the pattern of a documented script with a dry run first
- `tests/gnet-data-model-migration.test.ts`, `tests/gnet-farmin.test.ts`, `tests/helpers/gnet-ledger-double.ts`, `tests/migration-113.test.ts` — text tests that pin the tables and bodies this phase re-defines

### Stale — do not use
- `.planning/research/*.md` — v5.0 research; not about GNet.

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `bookings.is_test`, `gnet_partners.is_test` and `gnet_exchange_log` already exist in production (migrations 104 and 107). The admin bookings list reads `select('*')`, so `is_test` reaches the list and the board without a loader change.
- "Requested: {TYPE} → Dispatched: {Class}" with the Substitution chip already exists (`GnetVehicleLine`), as do the passenger block, address parts, airport line and the per-field notes block.
- Phase 99 partner events hold the applied UPDATE, the refused requests and the cancel answer with reason codes; the edit history holds old and new values.
- The Phase 97 ledger and `GnetPushBlock` already show what was delivered, what failed and what waits.
- `syncBookingToCalendar` is the single calendar writer and already knows how to delete an event.
- `stats_trips()` is the single SQL source of the three stats RPCs.
- The erasure function already scrubs the stored GNet payload — the same statement shape extends to the log.
- `BadgeShell` families, the GNet tabs and the marker pattern on list / board / booking view.

### Established Patterns
- Side effects run in `after()` with the service client and never throw into the request.
- A live function is changed by a new migration that re-states its body and adds one thing; the previous file is never edited.
- A destructive or one-off data step is a documented script with a listing mode first (`scripts/backfill-gnet-content.ts`); owner-secret commands run in the owner's terminal.
- Admin API routes: `getAdminUser` → 401 / 403, `enforceMaxBody`, zod-validated id, service client, error codes only in logs.
- Migrations ship with a text test of the SQL file and a rolled-back smoke script (see `99-01-smoke-116.sql`).

### Integration Points
- Nothing writes `gnet_exchange_log` and nothing reads `is_test` today: the test flag has no effect at all until this phase.
- The Farm In route has more than twenty return points; the inbound record needs one wrapper around the handler, not a call at each return.
- `pushGnetStatus` is called from one place (`drainGnetPushes`) and does not know the booking id; the outbound body carries the chauffeur's name and phone, the vehicle and the price.
- `gnet_exchange_log.booking_id` is ON DELETE SET NULL, so a purge that only deletes the booking would leave the log rows behind — the purge deletes them first.
- Several foreign keys to `bookings` are RESTRICT or have no delete rule; a plain delete of a booking fails, which is why the purge is a database function with an ordered delete.
- Driver notices are sent from about a dozen places; the assignment is the one gate they all share.

</code_context>

<specifics>
## Specific Ideas

- **Conflict found with the deferred checks of Phases 97–99.** Those phases are not deployed yet and their human checks (driver push and email on a partner change and cancel, calendar event updated and removed) are written to be run on `gnettest` bookings with the owner's test driver. A literal reading of CERT-01 ("no calendar, no driver notifications for test reservations") would make them impossible on robot bookings. D-07 (optional test calendar) and D-08 (test driver receives, real drivers never) keep both. If the owner prefers the literal reading, those checks move to the pilot trip of Phase 102.
- **Which partner record holds the `gnettest` bookings is not known from the repo.** Phase 95 UAT says the robot "uses the known account gnettest". Before the flag is switched on in production, a read-only query must confirm that these bookings sit on their own partner record and not on the service record (no account number), which can never be flagged (D-03).
- **Migration numbers.** This branch holds 111–117; `origin/main` holds `112_booking_change_requests.sql`, a different file with the same number as the live `112_gnet_push_review_fixes.sql`. "118" is the working number only; the real number is picked at apply time.
- **Order on deploy day.** After the live apply: mark the owner's test driver as "Test driver", switch "Test sender" on for the `gnettest` partner (hold stays on), then run the listing mode of the purge once — it must show every `gnettest` reservation as "kept as evidence" and nothing as removable.
- **Research flags for the planner:** (1) every table that hangs on a booking, including those with a `booking_id` and no foreign key, email logs, identity links and the CRM lead outbox — whether a test passenger from the robot creates identity or CRM records that the purge must also remove; (2) whether GNet's reviewer wants screenshots of our admin for the "Needs review" checks, which decides how compact the evidence section must be.

</specifics>

<deferred>
## Deferred Ideas

- **Time-based cleanup of the exchange log** (for example blanking bodies after 12 months) — not built; see D-23.
- **Removing a driver's name and phone from outbound log rows** when a driver record is deleted — the outbound body carries the chauffeur; no driver erasure process exists today.
- **A purge button in the admin** — not chosen (D-15).
- **A test flag for site and manual bookings** — out of scope (D-05).
- **Per-booking evidence hold** — not chosen; the hold is per sender (D-16).
- **Releasing the hold and removing the `gnettest` bookings** — Phase 102, after sign-off.
- **Keeping test passengers out of the identity registry and the CRM** — to be checked by research; if it needs more than the purge, it is its own item.

</deferred>

<owner_choices>
## Owner choices awaiting confirmation

The owner was not consulted. Each item below was decided with the recommended option so planning can go on. Any of them can be changed before execution.

1. **D-03 — What happens to existing reservations when a partner is switched to "Test sender"?**
   - Chosen: switching ON marks all existing reservations of that partner as test; switching OFF only affects future ones.
   - Why: the existing `gnettest` bookings and the first reservations of the second test sender exist before anyone can flag the sender; without this they keep counting as revenue.
   - Alternative: the switch only affects future reservations and the old ones are marked once by a separate step.
   - Cost to change later: low — one database function and one dialog; no schema change.

2. **D-07 — Office calendar: nothing at all, or a separate test calendar?**
   - Chosen: test reservations never appear in the office calendar; if a second calendar for tests is set up they appear there, otherwise nowhere.
   - Why: the calendar checks left over from Phase 99 are run on robot bookings; a separate calendar keeps them checkable without touching the office calendar. It needs nothing from the owner unless he wants it (one new calendar and one setting).
   - Alternative: no calendar for test reservations, full stop; the calendar checks move to the pilot trip.
   - Cost to change later: low — one branch in one function; no schema change.

3. **D-08 / D-09 — Driver notifications: silence for everyone, or only the test driver receives?**
   - Chosen: a test reservation can be assigned only to a driver marked "Test driver"; that driver gets the normal notices; real drivers can never be put on a test trip and so receive nothing.
   - Why: the owner's own checks of driver push and email (Phases 97–99) are run on robot bookings with his test driver; total silence would make them impossible.
   - Alternative: no driver notice of any kind on a test reservation; any driver may be assigned; the driver checks move to the pilot trip.
   - Cost to change later: medium — the chosen option adds a column on drivers (migration) and a rule in the assign path; switching to total silence afterwards is a small code change and leaves the column unused.

4. **D-15 — How is the purge run?**
   - Chosen: a script the owner runs in his terminal; it lists first and deletes only after a typed confirmation with the count. No button in the admin.
   - Why: a delete button next to daily work is a risk; the roadmap asks for "one documented command".
   - Alternative: a button in the GNet admin section with the same list-then-confirm steps.
   - Cost to change later: low to medium — a new admin route and screen on top of the same database functions; no schema change.

5. **D-16 — How are the `gnettest` bookings protected until sign-off?**
   - Chosen: an evidence hold per test sender, on by default; the purge skips senders on hold; the hold is released in Phase 102 after sign-off.
   - Why: the protection is in the database, not in a rule people must remember; one switch covers all robot runs up to the certification run.
   - Alternative: a hold per reservation (keep some runs, purge others before sign-off), or no technical lock and the rule only in the procedure.
   - Cost to change later: medium — a per-reservation hold needs a new column (migration) and a way to set it.

6. **D-23 — How long is the exchange log kept?**
   - Chosen: as long as the booking exists; removed by the purge, blanked by a GDPR erasure; no automatic cleanup by age.
   - Why: the stored GNet payload is already kept this way; the log is the evidence GNet may ask for later.
   - Alternative: blank the bodies automatically after a fixed time (for example 12 months) and keep only time, kind and status.
   - Cost to change later: low — a scheduled cleanup can be added without touching what is built now.

7. **D-26 — Where is the evidence shown?**
   - Chosen: a "GNet evidence" section inside the booking view, closed by default, with all fields in a fixed order and the exchange list at the end.
   - Why: the roadmap says "the booking view shows in one place"; the fields already live in this view.
   - Alternative: a separate read-only evidence page per booking, opened by a link from the booking view (easier to screenshot, keeps the daily view shorter).
   - Cost to change later: low — screen work only; no schema change.

8. **D-30 — A general "Exchange log" tab in the GNet section?**
   - Chosen: yes, a third tab with recent exchanges, including requests that never became a booking (refused NEW, QUOTE, invalid payload).
   - Why: those requests are visible nowhere else; Phase 95 reserved the place.
   - Alternative: no tab; the log is visible only inside a booking.
   - Cost to change later: low — the tab can be dropped or added without touching the rest.

</owner_choices>

---

*Phase: 100-Certification Tooling & Evidence*
*Context gathered: 2026-12-22 (assumptions mode, owner not consulted)*

---

## Orchestrator addendum after research (2026-12-22)

Decisions taken by the orchestrator on the open questions and contradictions of `100-RESEARCH.md`. The owner was
not consulted; every item is `(provisional — owner to confirm)` and belongs to the owner's list.

- **A-01 (corrects Reusable Assets):** the bookings list reads the RPC `admin_search_bookings`, so the D-13 filter
  (All / Hide test / Only test) is an SQL change: one more defaulted argument, as migration 089 did.
- **A-02 (refines D-19):** outbound capture is two places: an observer hook on `GnetPushDetails` in
  `lib/gnet-client.ts` (the wire body and every HTTP attempt exist only there) and the write in `drainGnetPushes`.
  No new positional argument on existing functions.
- **A-03 (D-20, `griddID`):** kept in stored bodies. It is an identifier already present in `raw_payload`, not a
  credential.
- **A-04 (closes the unsafe gap of D-22 + D-23 + D-24):** an exchange row that has NO booking (refused NEW, QUOTE,
  invalid payload) is stored with passenger and contact values replaced by a fixed marker, so no personal data is
  kept in rows that neither erasure nor purge can reach. Rows with a booking keep full bodies and follow D-23/D-24.
  Alternative: keep full bodies and add a cleanup by age. Cost to change later: low.
- **A-05 (identity registry, CRM, Chatwoot):** in scope only as two skip guards, so a NEW test reservation creates
  no identity-registry link, no CRM lead and no chat contact. Records that the 27 existing bookings may already have
  created stay as they are and are listed for the owner (counts by the read-only queries of the research). The
  purge removes only the booking's own link rows, never an identity (D-17 stays as corrected by the research).
- **A-06 (D-09, order on deploy day):** the rule is two-sided but the switch is not blocked by history. A driver can
  be switched to "Test driver" only while he holds no live real trip; a sender can be switched to "Test sender" at
  any time, and an assignment of a real driver that already exists on one of its reservations stays, with the
  send-time guard keeping him silent and the office shown that the assignment no longer fits the rule. Deploy-day
  order therefore stays: sender first, then the test driver.
- **A-07 (D-27):** the evidence endpoint reads ALL partner events of the booking itself; the loaded partner-change
  summary holds only unreviewed ones.
- **A-08 (D-26 item 5, corrected 2026-12-22 after the UI contract):** the `other` note scope DOES exist (migration
  109 line 39; `DISPLAY_NOTE_SCOPES` has eight scopes). The evidence shows all eight scopes as a read-only list; the
  research statement that there is no `other` scope was wrong.
- **A-12 (corrections from the UI contract and the pattern map, binding for the plans):** `100-UI-SPEC.md` section
  "Where CONTEXT meets the existing UI" overrides the wording of D-12 (calendar and board placement of the TEST
  mark), D-13 (the chip is labelled `With test`, not `All`), D-27 (notes in the evidence are a read-only list,
  `GnetNotesBlock` is not mounted twice), D-28 (one time, status and result per exchange) and D-31 (the evidence read
  returns the day of the oldest log row); its 16 provisional choices join the owner's list. `100-PATTERNS.md` section
  "Corrections to the research" is binding too: the engine test at `tests/gnet-push-engine.test.ts:690-694` moves to
  `objectContaining`; `admin_search_bookings` in 118 is written with `$$` and its "089 verbatim" test reads file 089
  directly; the main stats route test needs the `auth.getUser` stub; `tests/erasure.test.ts:193-207` gains the new
  counter key; the purge run table uses the migration 116 RLS form (RLS on, no policy).
- **A-09 (migrations):** two new migrations on top of the unapplied 116 / 117, working numbers 118 (test flag) and
  119 (purge, exchange log, erasure). Numbers are re-checked on production and origin/main at apply time.
  116 / 117 are not edited from this phase; if Phase 99 edits them again, this phase's text tests are re-run.
  Apply and deploy order: 116, 117, 118, 119, then the code the same day. New columns stay out of
  `GNET_INFO_SELECT` so the code does not break before the apply.
- **A-10 (intake stamp):** the flag is stamped by a trigger on `gnet_bookings` insert in the same transaction; the
  intake functions are not re-created.
- **A-11 ("Needs review"):** one line is added to the GNet support e-mail of `99-OWNER-ACTIONS.md` asking what turns
  "Needs review" into Pass. GNet's public certification page asks for request / response / callback examples, so
  the exchange list gets a copy control.

### Production facts read by the orchestrator on 2026-12-22 (read-only)

- Two partner records hold all reservations (23 and 4), both with an account number, `is_test = false`,
  `review_state = 'reviewed'`, `source = 'migration'`. No reservation sits on a record without an account number.
  No booking has `is_test = true`. `gnet_exchange_log` is empty.
- Foreign keys that point at `bookings` (child → ON DELETE): `booking_change_requests` c, `booking_edit_audit_log` c,
  `booking_extra_charges` RESTRICT, `booking_fee_cases` c, `booking_identity` c, `booking_location_parts` c,
  `booking_manage_tokens` c, `booking_notes` c, `booking_passengers` c, `booking_payment_consents` RESTRICT,
  `booking_payment_events` RESTRICT, `booking_payment_notes` c, `booking_status_log` c, `booking_stop_marks` c,
  `booking_stops` c, `bookings.linked_booking_id` SET NULL, `driver_assignments` SET NULL, `email_log` SET NULL,
  `gnet_bookings` RESTRICT, `gnet_close_versions` c, `gnet_exchange_log` SET NULL, `gnet_status_pushes` c
  (c = CASCADE). At `driver_assignments`: `booking_stop_marks.assignment_id` SET NULL. Nothing points at
  `gnet_bookings`. Migrations 116 / 117 (not applied) add their own tables on top of this list.
- Triggers: `bookings`: `bookings_crm_sync`, `bookings_gcal_sync`, `bookings_lead_outbox` (row, after),
  `bookings_status_log`; `driver_assignments`: `driver_assignments_gcal_sync`. None on `gnet_bookings`.
  The purge must account for what these triggers do on DELETE (calendar webhook, CRM and lead outbox).

---

## Orchestrator addendum after the code review (2026-12-22)

Decisions taken for the gap-closure round (plans 100-30 to 100-43). The owner was not consulted; every item is
`(provisional — owner to confirm)`. The full list, with alternatives, is in `100-REVIEW-DISPOSITION.md`.

- **A-13 (corrects A-09, migration numbers and order):** `origin/main` was merged into this branch and brought
  migration 120 (`admin_search_bookings` ordered by pickup time), which is live on production. This phase's two
  migrations are therefore renumbered: 118 becomes **121** (`121_gnet_test_flag.sql`) and 119 becomes **122**
  (`122_gnet_purge_exchange_log.sql`), with their tests and smokes. Wherever this file, the research, the pattern
  map or the plans and summaries 100-01 to 100-29 say 118 or 119, they mean 121 and 122. **Apply and deploy order:
  116, 117, 121, 122, then the code the same day.** `admin_search_bookings` in 121 is the 120 body plus `p_test`
  (this replaces the A-12 sentence about reading file 089).
- **A-14 (adds to D-03, keeps it):** switching a sender OFF still un-marks nothing. A sender that was marked by
  mistake has an explicit, separate restore (per sender, refused while the sender is on or while a test driver is
  assigned; on screen it needs the typed account number). The database does not stop a restore on the true test
  sender once it is switched off: the reservations of gnettest must not be restored, and switching the sender on
  again undoes it. D-05 is unchanged: no control for a single booking.
- **A-15 (narrows A-04 and replaces choice 5 of plan 100-06):** an exchange row without a booking keeps only known
  non-personal structural values (ids, codes, counts, times, the sender's account number). Addresses, landmarks,
  cities, flights, notes, person containers under any key, every unknown field and every unknown key name are
  replaced by the marker.
- **A-16 (adds to D-24):** an exchange row written for a booking that is already erased is stored like a row without
  a booking; the decision is taken at write time, after the answer to GNet.
- **A-17 (adds to D-15):** delete mode of the purge script runs only from a terminal.
