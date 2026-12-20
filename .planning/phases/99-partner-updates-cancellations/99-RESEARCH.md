# Phase 99: Partner Updates & Cancellations - Research

**Researched:** 2026-12-20
**Domain:** GNet Farm In `UPDATE` / `CANCEL` handling (Next.js route + Supabase SECURITY DEFINER RPCs), driver notices, office markers, history
**Confidence:** MEDIUM-HIGH (codebase facts HIGH; robot behaviour and GNet reply semantics for a refused UPDATE are NOT documented and stay MEDIUM/LOW)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Partner CANCEL — when it is refused (CHG-02)**
- **D-01:** A partner CANCEL on a booking that is confirmed or later is refused from 1 hour before the pickup time. Owner's own answer ("from 1 hour before the start"), replacing the status-based options that were offered.
- **D-02:** The refusal starts at whichever comes first: 1 hour before pickup OR the driver has left (`en_route` and later). A driver who left 2 hours before pickup already closes the trip to a partner cancel. A trip in progress is therefore never cancelled by the partner.
- **D-03:** A booking the office has not confirmed yet can be cancelled by the partner at any time, including inside the last hour. Nothing was promised and nobody was sent.
- **D-04:** Completed, no-show and already cancelled bookings keep today's answers (refused as finished / replay rules of Phase 95). Before the threshold a CANCEL is accepted in any open status, assigned included.
- **D-05:** When a CANCEL is refused, the partner gets `success:false` with a plain English reason, the booking status does not change, and the office sees a red marker "Partner asked to cancel — refused" with the time on the booking view, in the bookings list and on the dispatch board, plus an urgent operator email. The office then decides by hand: run the trip, cancel it on our side (97 D-19 path, CANCEL goes to GNet) or mark a no-show. The driver gets nothing on a refused cancel.

**Partner UPDATE — when it is refused and what it does to the assignment (CHG-01)**
- **D-06:** The same threshold applies to UPDATE: on a confirmed-or-later booking, from 1 hour before pickup or from driver `en_route` (whichever first), the UPDATE is refused with a reason and nothing is applied. A not-yet-confirmed booking accepts an UPDATE at any time. — **Reversibility:** costly — today `gnet_apply_update` accepts an UPDATE in every open status; the refusal rule sits in the same function as the write and FI-20 grades the outcome.
- **D-07:** When an UPDATE is refused the office gets the marker "Partner asked for a change — refused", an operator email, and the list of fields "was → asked for", so the change can be entered by hand after a call with the partner. The refused request is stored; it is not applied.
- **D-08:** An accepted UPDATE that changes time or route on a trip with an assigned driver keeps the assignment. The driver stays, is notified (D-11..D-14) and sees the new details. No step back in status, nothing extra to GNet. The office replaces the driver by hand if he cannot do the new time.
- **D-09:** An accepted UPDATE that changes the vehicle class so that the assigned vehicle no longer fits the class rule (98 D-07: upgrade only, never a downgrade) removes the whole assignment — vehicle AND driver. The trip goes back to `confirmed` for a fresh assignment, the removed driver is notified, the office is alerted. Same behaviour and same GNet silence as the switched-off vehicle of 98 D-05 (GNet block shows "Partner has ASSIGNED, we show Confirmed"; the new assignment sends the new chauffeur and vehicle). A class change that the assigned vehicle still satisfies keeps the assignment.
- **D-10:** Carried forward and unchanged: note text new to the booking arrives hidden from the driver until the office switches it on (96 D-16, rule R5 in migration 110); the name sign always follows the partner; an agreed price survives the update (D-18).

**Telling the driver (CHG-01, CHG-03)**
- **D-11:** Channel for both a change and a cancel: a push notification to the driver cabinet AND an email. The cancel reuses the existing "Trip cancelled" driver email (`sendDriverCancelledEmail`, already sent on site and office cancels). The change email carries only date, time, pickup, drop-off and stops — no client name, phone or notes (96 D-06).
- **D-12:** The driver is notified only about changes he can see: date and time, addresses, stops, flight, passengers, passenger count, name sign, booked duration. Hidden notes and office-only fields (partner account, requested vehicle type, affiliate note, price) trigger nothing. A new note reaches the driver when the office switches it on. The notification names what changed.
- **D-13:** The cabinet and the trip sheet show a "Changed by partner" block with a "Seen" button. Until the driver presses it the office sees a marker "driver has not seen the change yet". It does not block the trip or any driver step. — **Reversibility:** costly — it adds a new driver action and stored acknowledgement state read by the cabinet, the trip sheet, the booking view and the board.
- **D-14:** On an accepted cancel the assigned driver is notified at once (push + email) and the office calendar event is removed (FI-23). On an accepted update the calendar event is updated. The 1-hour phone rule (96 D-05, D-17) is untouched: a changed phone number is not sent in any notification.

**History and office signal (CHG-01)**
- **D-15:** Partner changes are written to the booking's existing edit history (`booking_edit_audit_log`, the same feed that holds office edits), one row per changed field with old and new value, the author shown as "Partner (GNet)". Refused UPDATE and refused CANCEL requests and accepted cancels appear in the same feed. No separate partner-only list.
- **D-16:** An accepted UPDATE puts a marker "Changed by partner" on the booking view, in the bookings list and on the dispatch board until a staff member presses "Reviewed", and sends an operator email listing the changes — for every accepted UPDATE that changed something.
- **D-17:** An accepted partner cancel sits among cancelled bookings with a visible "Cancelled by partner" mark and the time (same pattern as "Declined by us", 97 D-03) and sends an operator email that names the assigned driver when there was one.
- **D-18:** When an UPDATE changes route, class or duration after a price was agreed (CONFIRMED already delivered), the agreed price stays as it is. The office sees a separate "check the price" marker with the newly computed reference figure; if the office changes the price, the partner receives it through the existing Phase 97 path (D-21 there). No automatic re-pricing of an agreed price.

**Carried forward (locked earlier — not re-discussed)**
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

### Deferred Ideas (OUT OF SCOPE)
- **Late-cancel fee for partners** — charging the partner when a cancel is refused or arrives late. Partner bookings skip every money path; a fee would be its own phase.
- **Driver must accept a changed trip again** — offered and not chosen; the driver stays and presses "Seen" only.
- **Automatic re-pricing of an agreed price after an UPDATE** — not chosen; the office reviews the price by hand.
- **Driver warned when a partner cancel was refused** — not chosen; office only.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| CHG-01 | A partner UPDATE is applied to every field (time, addresses, stops, passengers, notes, vehicle), is recorded in the booking history, and the assigned driver is told about the change. *(FI-19, FI-20)* | Section "Pattern 2: gnet_apply_update v2" (one transaction: threshold, write, diff, history rows, event row, D-09 release); "Pattern 5" driver notice; "Pattern 6" Seen block; history `source` column (Pitfall 8) |
| CHG-02 | A partner CANCEL gets an explicit answer — cancelled, or refused with a reason — that matches the booking's state in dispatch; a trip in progress is never cancelled silently. *(FI-22, FI-23)* | Section "Pattern 1: gnet_apply_cancel" (decision, status CAS and exchange stamp in one transaction, answer built from the RPC result); robot analysis |
| CHG-03 | On an accepted cancel the assigned driver is notified and the calendar event is removed. *(FI-23)* | Calendar already follows via DB triggers (verified, Pitfall 3); driver notice "Pattern 5"; `sendDriverCancelledEmail` needs a `'partner'` variant |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

Source: `/Users/romanustyugov/Desktop/Prestigo/CLAUDE.md` content as injected into this session (no `CLAUDE.md` exists in the worktree; `.claude/` there holds only `launch.json`, no `skills/`). [VERIFIED: Bash `ls` of worktree `.claude`]

- Type check `npx tsc --noEmit` (baseline: 8 old errors in `tests/` only). Lint `npx eslint --quiet <files>`. Tests `npx vitest run [files]`; `vitest related` crashes here, grep `tests/` instead. Full gate = the `verify` skill.
- No hard-coded `€` prices in `app/` or `components/`; the D-18 "reference figure" must be rendered from a number via the existing price formatting, never a typed amount (pre-commit enforces).
- No secrets / `.env*` in commits; never read `.env.local`.
- Security work: run tests, commit with the `security:` prefix (this phase is security-relevant).
- New EN strings in `messages/en.json` need real translations in all locales. The driver cabinet, trip sheet and admin use hard-coded English (no `useTranslations` under `app/(internal)/driver`) so Phase 99 adds no `messages/*.json` keys. [VERIFIED: grep `useTranslations|getTranslations` in `app/(internal)/driver` returned nothing]
- Golden-HTML / JSON-LD snapshot tests must normalise `priceValidUntil` (not touched here).
- `middleware.ts` matcher: no new static extensions are introduced.
- Vercel Preview deploys always fail (missing Supabase env) — non-blocking.

## Summary

Phase 99 turns the two thinnest branches of `app/api/gnet/farmin/route.ts` into decision-grade operations. Today the CANCEL branch writes `bookings.status = 'cancelled'` straight from the route in every status except `completed`/`no_show` (route.ts:202-208) and then stamps the exchange closed in `after()`; the UPDATE branch calls `gnet_apply_update` (migration 110), which overwrites flat columns and replaces the content tables in every open status, with no refusal, no diff, no history, no driver notice. The owner's rule (D-01/D-02/D-06) is a time-and-status threshold that must be decided in the same transaction as the write; the only way to make the answer incapable of claiming a state dispatch does not have is to move both decisions into SECURITY DEFINER RPCs that lock the booking row, read status and clock under the lock, and return what they did. Both RPCs already have in-repo precedents to copy: `gnet_decline_reservation` (lock `gnet_bookings` then `bookings`, call `advance_booking_status` in SQL) and `fleet_deactivate_vehicle` (step back to `confirmed`, decline + `released_at`).

Three research findings change the plan shape. (1) The office calendar **already** follows a status change and a content write through DB triggers (`bookings_gcal_sync`, `driver_assignments_gcal_sync`), so CHG-03's calendar half needs no TypeScript code, only a test/smoke that the new write path still touches the watched columns. (2) Today's UPDATE path can silently re-price a booking whose price was already delivered with CONFIRMED but never "agreed by hand" (`needsPrice = !(agreed > 0)`, and `gnet_apply_price` only skips on `agreed_amount_eur IS NOT NULL`): D-18 must key on "CONFIRMED delivered OR agreed", not on `agreed_amount_eur` alone. (3) The robot cannot be proven against the 1-hour rule from the docs: GNet's certification page says explicit answers of both kinds pass for CANCEL ("Both answers pass; a cancel that is acknowledged but not acted on, or acted on but not acknowledged, does not") but says nothing about UPDATE refusal, the pickup lead time the robot uses, or what "Needs review" means. The one input that decides the risk (how far ahead of now the robot sets pickup) is in production data and must be read by the orchestrator BEFORE planning; if the lead is under ~1h15 the rule must go back to the owner, as the research flag requires.

**Primary recommendation:** One migration (116) adds a small `gnet_partner_events` table, an additive `source` column on `booking_edit_audit_log`, a `gnet_apply_cancel` RPC and a re-created `gnet_apply_update` (same 5-argument signature, richer answer: `updated | unchanged | refused | closed`, `changes`, `release`, `event_id`). Writes, threshold, diff, history rows, event row, exchange stamp and the D-09 release all happen inside those RPCs; the route only maps the answer to the Farm In reply and schedules notices in `after()`.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| 1-hour / driver-left threshold decision | Database (RPC, same txn as write) | — | Answer and write must be one decision; DB clock and pickup tz live there (D-06 reversibility note, CONTEXT "Integration Points") |
| Status change to `cancelled` | Database (`advance_booking_status` called inside the RPC) | — | Single status writer; CAS under the row lock; 084 trigger logs the actor |
| Diff of changed fields + history rows | Database (inside `gnet_apply_update`) | — | Atomic with the write: a history row can never be missing for an applied change |
| Farm In reply (success / reason text) | API route (`app/api/gnet/farmin/route.ts`) | — | Maps the RPC answer; 200 for business, 503 for infrastructure |
| Driver push + email, operator emails | API / Backend (`after()` module) | — | Must not delay or change the 3 s answer; failures logged by code only |
| Calendar event removal / update | Database triggers → pg_net → webhook | API (existing `syncBookingToCalendar`) | Already wired on `bookings.status` and watched columns; no new code |
| "Changed by partner" block + Seen | Frontend Server (trip-sheet loader, one for token page and cabinet) | API (`/api/driver/trip/[token]/progress` variant) | One loader serves both screens; ack is a token-gated write |
| Office markers (view, list, board) | Frontend Server (`attachGnetInfo` enrichment) | Browser (chips) | `attachGnetInfo` is the single enrichment point for list, board, detail |
| Reviewed ack | API (admin route, admin guard) | Database | Staff action, audited |

## Standard Stack

No new packages. Everything is built from modules that already exist in the worktree.

### Core
| Module | Where | Purpose | Why standard |
|--------|-------|---------|--------------|
| `advance_booking_status` RPC | migration 084 | The one status writer (CAS, actor logged) | Carried-forward decision; already called from SQL by `gnet_decline_reservation` (111) and `fleet_deactivate_vehicle` (113) |
| `gnet_find_booking` | migration 105 | Cancel/update lookup that waits on the intake advisory lock | Keeps the NEW-vs-CANCEL race closed (RECV-01) |
| `gnet_mark_partner_cancel` | migration 111 | Closes the exchange (`PARTNER_CANCEL`) and supersedes open ledger rows | Live, never edited; call it with `PERFORM` inside the new cancel RPC |
| `booking_edit_audit_log` | migration 055 | History feed (D-15) | Existing feed + UI (`BookingChangeHistory`) |
| `sendDriverPush` | `lib/driver-cabinet/push.ts` | Driver web push, never throws | Existing transport; same-origin `/driver/...` URL guard |
| `sendDriverCancelledEmail` | `lib/email.ts` | "Trip cancelled" driver email | D-11 reuse; add a third `cancelledBy` value |
| `notifyReleasedDrivers` | `lib/fleet-release-notify.ts` | "Assignment removed" notice | D-09 reuse; needs a reason parameter (Pitfall 9) |
| `attachGnetInfo` | `lib/gnet-booking-info.ts` | One query enriches every GNet row of a list/board | Single place to add the new markers |
| `logEmail` | `lib/email-log.ts` | 10-minute dedupe per (booking, type, recipient) | Existing email dedupe; per-event type key |

### Supporting
| Module | Purpose | When to use |
|--------|---------|-------------|
| `lib/fleet.ts` `ALLOWED_VEHICLE_CLASSES` | Class rule to mirror in SQL for D-09 | Parity test between SQL table and TS constant |
| `lib/reservation-display.ts` `PHONE_LEAD_MS` | The existing "1 hour" constant | Name the new threshold constant next to it; do not reuse the phone constant for the refusal rule |
| `pickCurrentAssignment` (`lib/fleet.ts`) | Which assignment is "current" | Mirror in SQL for the notice target and D-09 release |
| `tests/helpers/latest-migration.ts` | `loadMigration`, `latestFunctionBody` | Text contract test of migration 116 |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| New RPC pair | Keep route-side logic + TS `advanceBookingStatus` | Rejected: a TS-side threshold check followed by a separate write can disagree with the answer (CONTEXT "Integration Points"); also TS status service validates transitions with `VALID_TRANSITIONS`, which has no `assigned → confirmed` edge needed by D-09 |
| Re-create `gnet_apply_update` | New function `gnet_partner_update` | Re-creating keeps ONE UPDATE writer (no second, unguarded one left callable). Cost: old deployed route meets the new answer shape during the deploy window (a `refused` answer reads as `bad_answer` → 503 → GNet retries). Acceptable; same trade 110 made |
| Values of refused request in a new table | Values in `booking_edit_audit_log` | Use the audit log: its erasure scrub already wipes non-allowlisted field values (migration 115 statement), so no new PII table and no third re-creation of `erasure_anonymise_person` |

**Installation:** none. **Version verification:** not applicable (no registry packages). `npm view` / package legitimacy gate skipped: no package is added.

## Package Legitimacy Audit

No external packages are installed by this phase. **Packages removed due to [SLOP] verdict:** none. **Packages flagged [SUS]:** none.

## Architecture Patterns

### System Architecture Diagram

```
GNet ──POST /api/gnet/farmin (Basic Auth, <=50 KB, zod, strip NUL)──▶ route.ts
   │
   ├─ action = CANCEL ─▶ gnet_find_booking (waits on intake lock)
   │        │               └─ none ─▶ 200 {success:false,"No matching reservation"}
   │        ▼
   │   rpc gnet_apply_cancel(booking_id)   ┌──────── ONE TRANSACTION ────────┐
   │        │                              │ lock gnet_bookings, bookings    │
   │        │                              │ status/clock/pickup_tz decision │
   │        │                              │ accept: advance_booking_status  │
   │        │                              │         + gnet_mark_partner_cancel
   │        │                              │         + audit rows + event row │
   │        │                              │ refuse: event row + audit row   │
   │        ▼                              └─────────────────────────────────┘
   │   answer {status: cancelled|replay|refused|finished, driver?, ...}
   │        ├─ cancelled ─▶ 200 success:true ─▶ after(): driver push+email, operator email
   │        ├─ replay    ─▶ 200 success:true  (no notice)
   │        └─ refused   ─▶ 200 success:false + reason ─▶ after(): operator email (urgent)
   │
   ├─ action = UPDATE ─▶ readStored (gnet_bookings) ─▶ rpc gnet_apply_update v2
   │        │             lock → decision → [refused: dry-run diff in sub-block, store, roll back write]
   │        │                              → [applied: write, snapshot diff, audit rows, event row,
   │        │                                 price flag, D-09 release of assignment if class no longer fits]
   │        ├─ updated   ─▶ 200 success:true ─▶ after(): driver notice (if driver-visible change),
   │        │                                   released driver notice (D-09), operator email, price job/check
   │        ├─ unchanged ─▶ 200 success:true (no row, no notice)
   │        ├─ refused   ─▶ 200 success:false + reason ─▶ after(): operator email with was→asked
   │        └─ closed    ─▶ 200 success:false "Reservation is cancelled or already finished"
   │
   └─ NEW / QUOTE: unchanged

DB triggers (unchanged): bookings_status_log, bookings_gcal_sync, driver_assignments_gcal_sync ─▶ pg_net ─▶ calendar webhook
Office: attachGnetInfo(+ gnet_partner_events) ─▶ list chip / board chip / booking view block ─▶ POST reviewed
Driver: TripScreenForToken (+ unseen events of the live assignment) ─▶ "Changed by partner" block ─▶ progress route {action:'ack_partner_change'}
```

### Recommended Project Structure
```
supabase/migrations/116_gnet_partner_changes.sql      # table, audit source column, helpers, two RPCs
.planning/phases/99-.../99-0N-smoke-116.sql            # rolled-back smoke (98-01-smoke-113.sql pattern)
lib/gnet-partner-change.ts                             # pure: reasons, answers, summary types, field labels, parity constants
lib/gnet-partner-notify.ts                             # after() side effects: driver notice, release notice, operator emails
lib/email.ts                                           # + sendDriverPartnerChangeEmail, sendGnetPartnerChangeAlert, 'partner' cancelledBy
app/api/gnet/farmin/route.ts                           # CANCEL + UPDATE branches call the RPCs
app/api/admin/bookings/[id]/gnet-change-reviewed/route.ts   # "Reviewed" (admin guard, audit)
app/api/driver/trip/[token]/progress/route.ts          # + { action: 'ack_partner_change' } variant
lib/driver-trip-step.ts                                # schema variant + ack function
app/(internal)/driver/trip/[token]/TripScreenForToken.tsx + TripScreen.tsx   # block + Seen button
lib/gnet-booking-info.ts + components/admin/gnet/*     # markers on list/board/view
components/admin/BookingChangeHistory.tsx + audit-log route   # author + labels
tests/migration-116.test.ts, tests/gnet-partner-*.test.ts ...
```

### Pattern 1: `gnet_apply_cancel(p_booking_id uuid)` (new, SECURITY DEFINER, empty search_path)

**What:** One call that locks, decides, writes and answers. Copy the lock order of `gnet_decline_reservation` (`gnet_bookings ... FOR UPDATE` first, then `bookings ... FOR UPDATE`) so no lock inversion exists with the push engine or the vehicle switch-off. [VERIFIED: supabase/migrations/111_gnet_status_pushes.sql:558-561, 575-576; 113:182-185, 204-207]

**Decision table (all read under the locks, DB clock):**

| Stored status | Condition | Result | Writes |
|---------------|-----------|--------|--------|
| (no gnet row / no booking) | — | `not_gnet` → route answers "No matching reservation" | none |
| `completed`, `no_show` | — | `finished` → `success:false` "Reservation already finished" (today's text) | none, no event (D-04) |
| `cancelled` | — | `replay` → `success:true` (today: the old UPDATE matched a cancelled row and answered success) | stamp exchange if still open; no notice |
| `unpaid`, `pending` | any time | accept (D-03) | cancel |
| `confirmed`, `assigned` | `now() < pickup − 1 h` | accept (D-04) | cancel |
| `confirmed`, `assigned` | `now() >= pickup − 1 h` | `refused` / `too_close` (D-01) | event + audit |
| `en_route`, `on_location`, `on_board` | any time | `refused` / `in_progress` (D-02) | event + audit |

Accept path (inside the same transaction): read the live assignment (driver, assignment id, trip token) BEFORE the status write, call `advance_booking_status(id, <status>, 'cancelled', 'system', 'gnet_partner', 'gnet_partner_cancel', '{}')`, raise if `applied` is not true (the row lock makes a miss impossible; a raise rolls back and the route answers 503), then `PERFORM public.gnet_mark_partner_cancel(id)`, insert one `booking_edit_audit_log` row (`field 'partner_cancel'`, old = previous status, new = `'cancelled'`, `source 'gnet_partner'`) and one `gnet_partner_events` row (`kind 'cancel'`, `outcome 'cancelled'`, assignment id/driver id). Return `{status:'cancelled', booking_reference, previous_status, driver_id, assignment_id, trip_token?, pickup_date, pickup_time, event_id}`.

**Constraints to respect (verbatim):**
- Actor allowlist: `IF p_actor_type IS NULL OR p_actor_type NOT IN ('admin', 'driver', 'system') THEN RAISE EXCEPTION 'invalid actor type'` and the source must match `v_source !~ '^[a-z_]{1,40}$'` or it is stored NULL. [VERIFIED: supabase/migrations/084_booking_statuses_status_log.sql:151-153, 106-108] So the partner is actor `system`, source `gnet_partner_cancel` (letters and underscore only).
- The SQL function does not validate transitions (only the TypeScript service does with `VALID_TRANSITIONS`, which reads `assigned:    ['en_route', 'cancelled', 'completed']` and has no `confirmed` target), which is why the SQL step back in D-09 is possible, exactly as 113 did. [VERIFIED: lib/booking-transitions.ts:14-25; 113:238-246]

**Threshold fragment (UTC instant from the pickup's own zone, guarded against a zone name PostgreSQL does not know):**
```sql
-- Source: pattern from 113 (lock order) + this research. pickup_date / pickup_time cast through text so the
-- expression is correct whether the columns are text, date or time. Zone guard: a name missing from pg_timezone_names
-- would raise inside AT TIME ZONE and turn every UPDATE/CANCEL for that booking into a permanent 503.
v_tz := COALESCE(
  (SELECT n.name FROM pg_catalog.pg_timezone_names n WHERE n.name = v_g_tz LIMIT 1),
  'Europe/Prague');
v_pickup := ((v_b.pickup_date::text || ' ' || v_b.pickup_time::text)::timestamp) AT TIME ZONE v_tz;
v_within_hour := now() >= v_pickup - interval '1 hour';
```
`pickup_tz` is a stored CHECK-validated name (`'^[A-Za-z0-9_+/-]{1,64}$'`) that the TypeScript side validated through `Intl`, not through PostgreSQL's tz database. [VERIFIED: supabase/migrations/104_gnet_partners_vehicle_types.sql:120-124; lib/gnet-pickup-timezone.ts:14-20]

**Do not use `bookings.pickup_utc`** for this decision: it is a database-generated column that the intake "never writes ... dispatch views keep the partner's wall-clock time (D-14)" [VERIFIED: supabase/migrations/105_gnet_intake.sql:20-22] and its generation expression is not in any repo migration (created before 038), so whether it follows the pickup zone or Prague is [ASSUMED] Prague. D-01 explicitly demands `gnet_bookings.pickup_tz`.

### Pattern 2: `gnet_apply_update` v2 (CREATE OR REPLACE, same 5-argument signature)

Current definition (verbatim facts): returns `jsonb_build_object('status', 'closed')` when no open booking matched, else `'status', 'updated', 'booking_reference', v_ref, 'booking_status', v_status`; the guard is `AND b.status NOT IN ('cancelled', 'completed', 'no_show')`; it takes `pg_advisory_xact_lock(hashtextextended('gnet:content:' || p_booking_id::text, 0))`. [VERIFIED: supabase/migrations/110_gnet_content_review_fixes.sql:262, 281, 284-286, 309-313]

New flow inside the function:
1. Advisory lock (same key), `gnet_bookings ... FOR UPDATE`, `bookings ... FOR UPDATE` (this order).
2. Closed statuses → `{status:'closed'}` (unchanged text on the route).
3. Threshold (same table as Pattern 1, judged on the STORED pickup, status read under lock). Refused → compute the diff WITHOUT keeping the write (see "Dry-run diff" below), insert event + audit rows (`partner_request:<field>` field names), return `{status:'refused', reason:'too_close'|'in_progress', changes}`.
4. Applied: `before := gnet_content_snapshot(id)`; the existing write + `gnet_write_content(..., true)` + stale price reset + snapshot update; `after := gnet_content_snapshot(id)`; `changes := gnet_snapshot_diff(before, after)`. Empty `changes` → `{status:'unchanged'}` and NO event/audit row (CONTEXT suggestion). Otherwise insert one audit row per change (shared `changed_at`, `source 'gnet_partner'`, `operator_id NULL`) and one event row (`kind 'update'`, `outcome 'applied'`, `fields text[]`, `assignment_id` of the live assignment, price-check flag).
5. D-09: if the class changed and a live assignment's vehicle class is not in the mirrored allowed table for the NEW class, release it in the same transaction (see Pattern 4).
6. Return `{status:'updated', booking_reference, booking_status, changes:[{field,old,new,driver_visible}], release:{...}|null, price_check, event_id, pickup_moved_inside_hour}`. Add keys only; the old keys stay.

**Dry-run diff for a refused request (recommended mechanism):** plpgsql `BEGIN ... EXCEPTION` creates a sub-transaction; local variables survive the rollback while database changes do not (PostgreSQL PL/pgSQL docs, "Trapping Errors"). Inside the block: run the same write, take the `after` snapshot, assign `v_changes := diff(...)`, then `RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'gnet_dry_run'`; catch only that message. This reuses the real writer's clamping (`left(btrim(..))`, 50 passengers, 20 stops, note rules R1-R6), so "asked for" is exactly what would have been stored, and nothing is duplicated in a second normaliser. [CITED: postgresql.org/docs/current/plpgsql-control-structures.html#PLPGSQL-ERROR-TRAPPING] — confirm in the rolled-back smoke (a refused UPDATE must leave the booking and content tables byte-identical).

### Pattern 3: Where each status-dependent effect lives

- Calendar (CHG-03, D-14): nothing to add in TypeScript. `bookings_gcal_sync` fires `AFTER INSERT OR UPDATE OF status, pickup_utc, pickup_date, pickup_time, hours, distance_km, origin_address, destination_address, vehicle_class, passengers, luggage, client_first_name, ... driver_id` and calls `gcal_sync_post` when the new OR old status is active; the active list in the live function is `ARRAY['confirmed','assigned','en_route','on_location','on_board','completed','no_show']`; `driver_assignments_gcal_sync` fires on `status, vehicle_id, released_at`. `syncBookingToCalendar` DELETEs the event for any non-active status. [VERIFIED: supabase/migrations/063_bookings_gcal_sync_trigger.sql:87-101 (column list), 084:310, 113:336-340; lib/google-calendar.ts:335-344] A cancel through `advance_booking_status` therefore queues the removal; a pg_net call is sent at commit. Prove it with the smoke (queued request after the cancel, as 98-01's `calendar_trigger` token does).
- Exchange close (97 D-17): `PERFORM public.gnet_mark_partner_cancel(...)` inside the cancel RPC instead of the route's `after()` stamp. This also removes the window "booking cancelled, exchange not yet stamped". The existing three tests of plan 97-05 assert the `after()` stamp and must be rewritten.
- GNet silence: neither RPC calls `gnet_push_plan`; the D-09 step back never plans anything (113 precedent).

### Pattern 4: D-09 assignment release (class no longer fits)

Mirror `fleet_deactivate_vehicle` for one booking (same statements, `source 'gnet_partner_update'`): locate the booking's current assignment (newest row whose driver is the booking's driver, not `declined`, `released_at IS NULL`; `pickCurrentAssignment` semantics, and per 98-21 the newest row must itself be live), join its `fleet_vehicles.vehicle_class`, test against a SQL mirror of the class rule:
`business → {business, first_class, business_van}`, `first_class → {first_class}`, `business_van → {business_van}` [VERIFIED: lib/fleet.ts:16-20]. If it does not fit: `assigned` → `advance_booking_status(id,'assigned','confirmed','system',NULL,'gnet_partner_update', {"driver_id": null})`; any other pre-start status → `UPDATE bookings SET driver_id = NULL`; then `UPDATE driver_assignments SET status='declined', released_at=now()` (113:248-252). Return the released trip (`driver_id`, `assignment_id`, `previous_status`, reference, pickup) so TypeScript can call `notifyReleasedDrivers`. A parity test must compare the SQL table to `ALLOWED_VEHICLE_CLASSES`. A class change cannot happen on a started trip (refused earlier), so no started-trip branch is needed.

### Pattern 5: Notices (after the answer, never throwing)

New module `lib/gnet-partner-notify.ts`, mirrored on `lib/fleet-release-notify.ts` (all inside try/catch, log ids only, never partner text):
- **Accepted cancel**: if the RPC returned a driver → `sendDriverPush` (title "Trip cancelled", body = reference + date/time only, `url '/driver/rides'`, tag `partner-cancel-<bookingId>`) + email via `sendDriverCancelledEmail` with `cancelledBy: 'partner'` (extend the union `'client' | 'prestigo'`, [VERIFIED: lib/email.ts:2953]; builder lead text for `'partner'`). The private `notifyAssignedDriver` in `lib/payments/cancel.ts` (lines 279-304) filters `status = 'accepted'`; extract/export or re-implement the same lookup in the new module; do not import from `lib/payments/cancel.ts` (it pulls Stripe code).
- **Accepted update**: only when at least one change has `driver_visible = true` and there is a live accepted assignment: push (title "Trip changed", body "<ref>: date/time/pickup/stops changed. Open the trip.") + new `sendDriverPartnerChangeEmail` (date, time, pickup, drop-off, stops only; no client name/phone/notes). Dedupe key `driver_partner_change:<event_id>` through `logEmail`.
- **Release (D-09)**: `notifyReleasedDrivers` with a reason parameter (Pitfall 9).
- **Operator emails** (MANAGER_EMAIL, plain text, fixed subject without partner data, every interpolated value flattened to one line and clamped): refused cancel (urgent), refused update (with was → asked for), accepted update (changes list, flag "pickup moved inside the last hour", "check the price"), accepted cancel (names the assigned driver when there was one), release alert. Reuse the style of `sendGnetNewPartnerAlert` / `sendGnetPushAlert`. [VERIFIED: lib/email.ts:861-897, 912-980]
- Replay-safe by construction: notices fire only for the call whose RPC answer was `cancelled` / `updated`; a repeated identical CANCEL answers `replay`, a repeated identical UPDATE finds an empty diff (`unchanged`). The 10-minute `logEmail` window is a second line of defence, not the primary one (it is a non-atomic read-then-insert). [VERIFIED: lib/email-log.ts:29-57]

### Pattern 6: "Changed by partner" + Seen + Reviewed

State lives in `gnet_partner_events` (one row per partner request that did something):
`id, booking_id, kind ('update'|'cancel'), outcome ('applied'|'refused'|'cancelled'), reason_code (null | 'too_close'|'in_progress'|'finished'), answer_message (our own fixed text, no partner data), fields text[] (field names only), assignment_id, driver_id, assignment_removed, price_check, reference_amount_eur, created_at, reviewed_at, reviewed_by, driver_seen_at`. Deny-all RLS, `REVOKE ALL ... FROM anon, authenticated`, service role only (same block as 115). It holds names of fields, never values: all values (old / new / was / asked) go to `booking_edit_audit_log`, whose erasure scrub already blanks every field outside the accounting allowlist. [VERIFIED: supabase/migrations/115_stop_marks.sql:320-331]

- Driver block: `TripScreenForToken` reads unseen `applied` events for the booking's CURRENT assignment (`assignment_id = assignment.id AND driver_seen_at IS NULL`) and shows "Changed by partner" with the field names; the new values are already on the sheet because the loader reads live tables. A second UPDATE before "Seen" just adds a row; one press marks all rows of that assignment seen. A replacement driver (new assignment id) sees nothing, since he gets a fresh sheet.
- Seen action: add `z.object({ action: z.literal('ack_partner_change') }).strict()` to `driverTripRequestSchema` (the union currently ends with the `stop_mark` object) and a `case` in the progress route; the update must filter on `assignment_id = trip.assignmentId` taken from `loadDriverTripForStep` (token resolved live), never from the body. [VERIFIED: lib/driver-trip-step.ts:41-59; app/api/driver/trip/[token]/progress/route.ts:62-120]
- Office markers: extend the explicit select of `attachGnetInfo` consumers with one extra query on `gnet_partner_events` for the page's booking ids (unreviewed rows + the latest cancel row), build the chips from pure helpers in `lib/gnet-partner-change.ts`, name them apart from the existing GNet-refused-OUR-cancel marker (`'cancel_refused'` already means "GNet refused cancel", [VERIFIED: lib/gnet-push-state.ts:227-234]): use `partner_cancel_refused`, `partner_update_refused`, `partner_changed`, `driver_not_seen`, `price_check`, `cancelled_by_partner`.
- Reviewed: admin route in the `gnet-resend` shape (admin guard 401/403, uuid param, `enforceMaxBody`, audit row). [VERIFIED: app/api/admin/bookings/[id]/gnet-resend/route.ts:1-60]

### Anti-Patterns to Avoid
- **Deciding in TypeScript, writing in SQL.** The threshold, the status read and the write must be one locked transaction; a route-side `select status` followed by a write recreates the exact disagreement this phase exists to remove.
- **Judging the hour on `pickup_utc` or on Prague wall clock.** Use `gnet_bookings.pickup_tz` (robot trips are located by coordinates; the Phase 95 lifecycle booking was `America/Los_Angeles`, [VERIFIED: 95-UAT.md line 23]).
- **Storing partner values in a new table.** It would force a third re-creation of `erasure_anonymise_person`; use the audit log.
- **Echoing a partner CANCEL back to GNet.** Carried decision (97 D-17, test "never pushes CANCEL back"): neither RPC plans a push; the route must not import `pushGnetForTransition`.
- **Putting the "Notified" badge on partner history rows.** `BookingChangeHistory` renders `Notified` / `Not notified` for every row; partner rows would read "Not notified" although the driver was told (Pitfall 8).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Status change + actor log | A second `UPDATE bookings SET status` | `advance_booking_status` called inside the RPC | CAS under lock, `bookings_status_log` trigger, carried-forward rule |
| Exchange close after a partner cancel | A new stamp | `gnet_mark_partner_cancel` | Live, supersedes open ledger rows; 112 made the ledger safe on its own |
| Vehicle/driver release | A new release algorithm | The `fleet_deactivate_vehicle` statements (113:238-252) | Same semantics, same GNet silence, same calendar trigger |
| Driver push | New web-push code | `sendDriverPush` | VAPID env, 404/410 pruning, URL guard |
| Operator mail | New transport | `getResend().emails.send` as in `sendGnetNewPartnerAlert` | One-line flattening, fixed subject, never throws |
| Calendar removal | A TS call to Google | The existing DB triggers | Already fire on status and on watched columns |
| Diff of content tables | A second normaliser of partner JSON | Snapshot before/after around the real writer `gnet_write_content` | Clamps and note rules R1-R6 stay in one place |
| Time-zone maths | JS offset arithmetic | `AT TIME ZONE` with a `pg_timezone_names` guard | DST-correct, same clock as the write |

**Key insight:** every behaviour this phase needs already exists once in the repo (decline RPC, vehicle release, edit log, push, markers). The work is wiring them behind one locked decision, not inventing new mechanisms.

## Common Pitfalls

### Pitfall 1: The answer and the dispatch state disagree
**What goes wrong:** the route reads status, decides "accept", then the driver advances to `en_route` before the write; or the write succeeds but the answer says refused.
**Why:** read and write in separate round trips (today's route does `UPDATE ... .not('status','in',...)` then a second `select` to explain a miss, route.ts:202-224).
**How to avoid:** Pattern 1; the route's answer is a pure function of the RPC result. The driver step is a CAS (`WHERE b.status = p_from`) that waits on our row lock and then matches 0 rows. [VERIFIED: 084:175-177]
**Warning signs:** any `supabase.from('bookings')` call left in the CANCEL branch; tests that assert `.update({status:'cancelled'})` (tests/gnet-farmin.test.ts:1347).

### Pitfall 2: A permanent 503 from a time-zone name
**What goes wrong:** `AT TIME ZONE 'Europe/Kyiv'` (or any name PostgreSQL's tzdata lacks) raises, the RPC rolls back, the route answers 503, GNet retries for ever.
**How to avoid:** the `pg_timezone_names` guard shown in Pattern 1; smoke token with a bogus zone name proving the fallback to Prague.

### Pitfall 3: Assuming calendar work is needed
**What goes wrong:** a task "remove the calendar event in `after()`" duplicates the trigger and can double-delete or race it.
**Reality:** the triggers already cover cancel and update (Pattern 3). Add only a test that the RPC path moves a status the trigger watches and a smoke token that a pg_net call is queued.

### Pitfall 4: Silent re-pricing of a price that was already delivered
**What goes wrong:** the route sets `needsPrice = !(agreed > 0)` (route.ts:411-412) and `gnet_apply_update` clears `amount_eur` only while `pending`; for a `confirmed` booking whose CONFIRMED already went out with `amount_eur` (no hand-agreed `agreed_amount_eur`), the queued `gnet.price` job overwrites `amount_eur` (`gnet_apply_price` skips only when `agreed_amount_eur IS NOT NULL`, [VERIFIED: 105:221-229]) and the next ledger `update` row would carry a different price than the partner was told (price is read at send time as agreed ?? booking amount, [VERIFIED: lib/gnet-push.ts:516 region]).
**How to avoid:** decide "price locked" in SQL as `agreed_amount_eur > 0 OR a delivered CONFIRMED row exists in gnet_status_pushes`; when locked and the update changed route, class, trip type or duration set `price_check = true` and do NOT queue the re-price job; the "reference figure" (D-18) is computed by a job variant that writes a new column (`gnet_bookings.reference_amount_eur`) instead of `bookings.amount_eur` (the job today ends with `skip(..., 'agreed_price')` for an agreed booking, lib/gnet-price-deliver.ts:`if (ctx.agreedAmountEur !== null && ctx.agreedAmountEur > 0)`). A pending (not confirmed) booking keeps today's behaviour (clear + re-price).

### Pitfall 5: Deploy ordering against the live database
**What goes wrong:** migration 116 is applied by the orchestrator first; the old deployed route meets `status:'refused'` / `'unchanged'` and treats it as `bad_answer` (503); or the new route is deployed first and calls a missing RPC.
**How to avoid:** apply 116 live first (additive: new table, nullable column, new function, re-created function keeping old keys), then deploy; document the short window in the live-apply note. Re-REVOKE after `CREATE OR REPLACE`: `REVOKE EXECUTE ON FUNCTION ... FROM PUBLIC, anon, authenticated; GRANT ... TO service_role;` (memory: DROP+CREATE re-grants PUBLIC EXECUTE; 110 and 113 do this after every definition).

### Pitfall 6: Migration number collision on `origin/main`
`origin/main` carries `112_booking_change_requests.sql` (unrelated manage-link table) while this branch has `112_gnet_push_review_fixes.sql`; main has no 111 or 113-115. [VERIFIED: `git ls-tree origin/main supabase/migrations/` vs worktree listing] Prod already has 111-115 applied through the MCP. Use 116 only after the orchestrator confirms prod `list_migrations` and re-checks `origin/main`; keep the file-order assumption of `latestFunctionBody` (filename sort) in mind when two files share `112_`.

### Pitfall 7: Refused UPDATE that still changes something
`gnet_apply_update` also replaces `gnet_bookings.raw_payload` and `gnet_write_content` deletes and re-inserts children. In the refused path nothing may persist: the dry-run block must roll everything back, including the advisory-lock-protected content rows. Smoke must compare the booking, passengers, stops, parts, notes and `raw_payload` before and after a refused UPDATE.

### Pitfall 8: History UI shows the wrong author and badge
`BookingChangeHistory` prints `group.operatorId ?? 'Unknown operator'` and a Notified badge per row; partner rows have `operator_id NULL`. Add `source` to the audit read route select and the `AuditRow` type, print "Partner (GNet)" for `source = 'gnet_partner'`, hide the Notified badge for those rows, and add labels (`partner_cancel`, `partner_request:*`, note fields). [VERIFIED: components/admin/BookingChangeHistory.tsx:207, 232-235; app/api/admin/bookings/[id]/audit-log/route.ts:30]

### Pitfall 9: `notifyReleasedDrivers` hard-codes the vehicle switch-off wording
It writes the audit row text `Driver and vehicle removed: vehicle switched off` and the push body "was taken off your list by the office". [VERIFIED: lib/fleet-release-notify.ts:45, 96-98] For D-09 skip its audit insert (the RPC already wrote the row) and pass a reason so the text is not wrong. Its email is deduped as `fleet_release:<assignmentId>`; keep it.

### Pitfall 10: Stale 2-hour reminder after a time change
`scheduleQStashReminder` runs once at confirmation (booking-status-service.ts:327-333) with the pickup at that time; `reminder-2h` re-reads the booking live and skips unless `confirmed`/`assigned`. [VERIFIED: app/api/cron/reminder-2h/route.ts "Skip silently unless confirmed or assigned"] After a partner moves the pickup, the QStash call still fires at the OLD 2h-before time with the new time inside the text; a later move produces none. Low severity for partner bookings (client mail is skipped for partners) but the driver reminder is real. Optional: re-schedule on an accepted time change (`scheduleQStashReminder` in `after()`); not a decision of CONTEXT, so flag to the planner/owner (Open Question 6).

### Pitfall 11: Stop marks vs a stop-list change (migration 115 note)
115 left "what happens to existing marks when a partner UPDATE changes the stop list" to this phase. Resolved by D-06: marks are written only while the booking is `on_board` (`driver_mark_stop` refuses otherwise, 115:153-156) and an UPDATE on `en_route`-or-later is refused, so no mark can exist when stops are replaced. [VERIFIED: 115:153-156] Add one smoke/test assertion rather than code.

### Pitfall 12: Logging partner text
Logs carry codes only (carried convention; test at tests/gnet-farmin.test.ts:1310-1318 asserts no name/phone/address/note leaks). New code paths (emails, notices, refusals) must follow it; operator emails flatten values to one line and clamp length; HTML is never built from partner text except through `escapeHtml`.

## Code Examples

### Route CANCEL branch after the change (shape only)
```typescript
// Source: this research; replaces app/api/gnet/farmin/route.ts:186-262
const found = await findBookingForCancel(supabase, parsed.data.transactionId)
if (!found.ok) return infraFailure('Internal error (cancel)')
if (!found.bookingId) return businessFailure('No matching reservation')

const outcome = await applyPartnerCancel(supabase, found.bookingId) // rpc gnet_apply_cancel; never throws
switch (outcome.status) {
  case 'failed':    return infraFailure('Internal error (cancel)')          // 503: GNet retries, the RPC is idempotent
  case 'not_gnet':  return businessFailure('No matching reservation')
  case 'finished':  return businessFailure('Reservation already finished')
  case 'refused':   scheduleCancelRefusedNotice(outcome); return businessFailure(CANCEL_REFUSED_TEXT[outcome.reason])
  case 'cancelled': scheduleCancelledNotices(outcome)                        // after(): driver + operator
  // falls through: replay answers success too, with no notice
  case 'replay':    return Response.json({ success: true, reservationId: outcome.reference, transactionId: parsed.data.transactionId })
}
```

### Reason texts (Claude's discretion; plain English, no partner data, no contact details invented)
```typescript
export const CANCEL_REFUSED_TEXT = {
  too_close:   'Cancellation refused: pickup is less than 1 hour away. Please contact Prestigo dispatch.',
  in_progress: 'Cancellation refused: the driver is on the way or the trip is in progress. Please contact Prestigo dispatch.',
} as const
export const UPDATE_REFUSED_TEXT = {
  too_close:   'Change refused: pickup is less than 1 hour away. Please contact Prestigo dispatch.',
  in_progress: 'Change refused: the driver is on the way or the trip is in progress. Please contact Prestigo dispatch.',
} as const
```

### Progress route variant (driver "Seen")
```typescript
// Source: lib/driver-trip-step.ts:41-59 pattern
z.object({ action: z.literal('ack_partner_change') }).strict(),
// route: case 'ack_partner_change': result = await ackPartnerChange({ supabase, trip }) // UPDATE ... WHERE assignment_id = trip.assignmentId
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Route writes `bookings.status` directly (Phase 49/87-07) | RPC decides and calls `advance_booking_status` | Phase 99 | Last direct status writer removed |
| UPDATE overwrites in every open status (110) | Threshold refusal + diff + history | Phase 99 | FI-20 outcome graded on a real decision |
| Exchange stamp after the reply (97-05, `after()`) | Stamp inside the cancel transaction | Phase 99 | No window between "cancelled" and "exchange closed" |

**Deprecated/outdated:** the `after()` stamp of 97-05 and its three tests; the "No echo" test must keep asserting that no GNet push is planned.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The robot sets a pickup lead time well above 1 h 15 min for "Cancel after confirm" and "Pickup update after confirm" | Robot analysis | If the lead is short the rule refuses the robot's UPDATE/CANCEL and FI-20/FI-23 may not turn Pass; must go back to the owner before planning |
| A2 | GNet accepts `success:false` + `message` as the reply to a refused UPDATE (docs define it only for CANCEL and for rejecting a NEW) | Pattern 2, route | A refused UPDATE might be read as an error by GNet; ask support@grdd.net |
| A3 | `bookings.pickup_utc` is generated from the Prague wall clock | Pattern 1 | Only matters for the choice not to use it; the decision uses `pickup_tz` either way |
| A4 | "A new note reaches the driver when the office switches it on" (D-12) means the note becomes visible on the sheet, not that a notification is sent on switch-on | Pattern 5 | If a notification is wanted, `admin_set_note_visibility` route needs a driver push (small) |
| A5 | A live assignment that has no vehicle keeps its assignment on a class change (nothing to mismatch) | Pattern 4 | A partner booking should always have a vehicle (98 D-06); if not, office sees the class change in the marker anyway |
| A6 | An offered-but-not-accepted assignment (status pending) of a `confirmed` booking is treated like an assigned driver only for D-09 release, not for change notices | Pattern 5 | A pending offer could show a stale trip; low, offer pages read live data |
| A7 | GNet's Basic Auth key is the only partner authorisation (a transaction id cannot be forged across partners) | Security | Existing trust boundary, unchanged by this phase |
| A8 | PostgreSQL's `pg_timezone_names` contains the zone names produced by the `@photostructure/tz-lookup` / `Intl` resolver for robot trips | Pitfall 2 | Covered by the fallback to Prague; the fallback makes the threshold slightly off, never a 503 |

## Open Questions (RESOLVED)

All seven questions below are resolved; each carries a `RESOLVED:` line naming the resolution and the plan that carries it. The original question text is kept for the record.

1. **Robot lead time (BLOCKS planning the rule as decided).**
   - RESOLVED: verified on production by the orchestrator on 2026-12-20 (read-only query, no passenger columns): all 27 existing GNet bookings had pickup lead times of about 14 h to 24 h, about 3.5 days, or 413 days, none under 1 h 15 min, so the 1-hour / driver-left rule (D-01, D-02, D-06) stands as decided (implemented by 99-01 `gnet_partner_refusal` / `gnet_apply_cancel` and 99-04 `gnet_apply_update` v2); the robot pass is an owner-run post-deploy step and the support@grdd.net question (FI-20 / FI-23 meaning, robot lead time) is an owner follow-up, not a blocker, both carried by 99-12 (`99-OWNER-ACTIONS.md`).
   - What we know: robot cases are `Full lifecycle`, `Cancel after confirm`, `Pickup update after confirm`, `Past pickup`, `Unsupported vehicle type`; the owner confirms each status by hand and the robot gives about 5 minutes per step; the lifecycle booking `PRG-20261216-702269` had `pickup_tz America/Los_Angeles`. [VERIFIED: 95-UAT.md line 23; 97-RESEARCH.md Pitfall 9] GNet's page: both a success and a `success:false` + message pass a cancel, "a cancel that is acknowledged but not acted on, or acted on but not acknowledged, does not". [CITED: docs.grdd.dev/gnet-platform/certification]
   - What's unclear: how far ahead the robot sets `locations.pickup.time`, and what the robot's UPDATE changes and when. The docs do not say what FI-20 "applied" or FI-23 "Needs review" mean.
   - Recommendation: before `plan-phase` writes plans, the orchestrator reads production (read-only, Supabase MCP): `select b.booking_reference, b.created_at, b.pickup_date, b.pickup_time, g.pickup_tz, ((b.pickup_date::text||' '||b.pickup_time::text)::timestamp at time zone g.pickup_tz) - b.created_at as lead from public.gnet_bookings g join public.bookings b on b.id = g.booking_id where b.booking_source = 'gnet' order by b.created_at desc limit 30;` (no passenger columns). If every lead is over about 1 h 15 min the rule stands and the robot pass is an owner-run post-deploy step (like 97/98). If any lead is shorter, the rule cannot pass the "Pickup update after confirm" case as decided: return to the owner, do not soften silently (CONTEXT research flag). Also send one question to support@grdd.net: what FI-20 "applied" and FI-23 "answer matches dispatch" check, the robot's pickup lead time, and the expected reply to a refused UPDATE.

2. **Refused-UPDATE semantics at GNet (A2).** What GNet does with the trip when a provider answers an UPDATE with `success:false` is undocumented ("Not covered in the page": modification rules). Recommendation: keep `success:false` + message (same shape as every other business refusal) and ask GNet support in the same email as Question 1.
   - RESOLVED: reply shape kept as `success:false` + a plain English reason (same as every other business refusal): 99-09 answers a refused UPDATE `200 {success:false, message: UPDATE_REFUSED_TEXT[reason]}` (texts from 99-02); the question to GNet goes in the same support email as Question 1, carried by 99-12.

3. **Reference figure for D-18.** A hand-agreed price blocks the existing price job (`skip 'agreed_price'`). Recommendation: a job variant (outbox key tag, e.g. `c`) that computes the figure and writes `gnet_bookings.reference_amount_eur` only; marker "Check the price" shows it, cleared by "Reviewed". If the planner wants less scope: store `price_check = true` without a figure in this phase and say so; D-18 asks for the figure, so default to building it.
   - RESOLVED: recommendation adopted, the figure is built (no reduced scope): 99-01 adds `gnet_bookings.reference_amount_eur`, 99-04 answers `price_job 'reference'` + `price_check` for a locked price, 99-03 adds the `c`-tagged `gnet.price` reference run writing only `reference_amount_eur`, 99-09 queues it, 99-06 / 99-10 show it on the "Check the price" marker, cleared by "Reviewed".

4. **What "Reviewed" clears.** Recommendation: one "Reviewed" press clears every unreviewed event of the booking (changed, refused cancel, refused update, price check); the "driver has not seen" marker clears only by the driver's Seen (or when the assignment ends).
   - RESOLVED: recommendation adopted: 99-01 `gnet_partner_mark_reviewed` clears every unreviewed partner event of the booking and does not touch the driver's Seen state; 99-10 adds the admin "Reviewed" press; 99-08 clears the driver-not-seen marker through the driver's own "Seen" (`ack_partner_change`).

5. **Pickup moved inside the last hour by an accepted UPDATE.** Accept (stored trip was still open) and flag in the operator email, per CONTEXT. Design note: because the rule is judged on the stored pickup, a partner can move a trip away and then cancel; that is the consequence of the owner's rule, not a bug.
   - RESOLVED: recommendation adopted: 99-04 judges the rule on the stored pickup, applies the UPDATE and returns `pickup_moved_inside_hour` (smoke case `moved_inside_hour`); 99-09 flags it in the "Changed by partner" office email.

6. **Stale 2-hour reminder after a time change (Pitfall 10).** Optional re-schedule; ask the owner or leave documented.
   - RESOLVED: asked of the owner, not built in this phase: 99-12 records the owner's answer as `reminder_decision=keep` or `reminder_decision=follow_up` in `99-OWNER-ACTIONS.md`; a follow-up answer becomes a later item, no reminder code changes in Phase 99.

7. **Pending (not accepted) driver offers on a changed trip.** Not in D-08..D-14; leave untouched unless the owner wants the offered driver told.
   - RESOLVED: left untouched by design (D-08..D-14 name the assigned driver only; assumption A6): 99-05 (cancel) and 99-09 (update) notify only an accepted assignment, a pending offer gets no notice and its offer page reads the live trip; recorded as a flagged discretion note in 99-09 for the verifier and the owner.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node / npm / vitest | tests | yes (repo toolchain; `node_modules` present in worktree) | per `package.json` | — |
| Supabase MCP (live apply, smoke, read-only robot query) | migration 116 | Not available to this research agent or to gsd-executors (project memory: executors have no Supabase MCP) | — | Orchestrator applies 116 and runs the rolled-back smoke, as in 97/98 |
| Resend, VAPID push env | notices | Production only; tests mock them | — | Notices are no-ops without env (`pushConfigured()`), mail is non-fatal |
| GNet live API / robot | FI-19..FI-23 proof | Owner-run only | — | Unit tests + smoke; owner robot pass after deploy |

**Missing with no fallback:** none for planning. The robot lead-time query (Open Question 1) needs the orchestrator's Supabase MCP.

## Validation Architecture

> `workflow.nyquist_validation` is absent from `.planning/config.json` (only `workflow._auto_chain_active` and `workflow.use_worktrees` are present), so validation is enabled. [VERIFIED: .planning/config.json]

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest (jsdom default, `// @vitest-environment node` per file where needed) |
| Config file | `vitest.config.ts` (alias `@`, setup `tests/setup.ts`) |
| Quick run command | `npx vitest run tests/gnet-farmin.test.ts tests/migration-116.test.ts tests/gnet-partner-change.test.ts` |
| Full suite command | `npx vitest run` (~90 s; compare failures to a base worktree) |
| Type check / lint | `npx tsc --noEmit` ; `npx eslint --quiet <files>` |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| CHG-02 | CANCEL answer comes only from `gnet_apply_cancel` result: cancelled / replay / refused (too_close, in_progress) / finished / not found / 503 on RPC error | unit (route, rpc mock) | `npx vitest run tests/gnet-farmin.test.ts` | ✅ rewrite cases at lines 1321-1459 (❌ Wave 0 for new cases) |
| CHG-02 | Route holds no direct `bookings` write and no `pushGnetForTransition` / `pushGnetStatus` call | static + unit | same file ("update (WR-06): applyUpdate holds ..." style source assertion) | ❌ Wave 0 |
| CHG-02 | Threshold, status table, replay, stamp inside RPC, lock order, actor/source, REVOKE/GRANT | migration text contract | `npx vitest run tests/migration-116.test.ts` | ❌ Wave 0 |
| CHG-01 | UPDATE answers: updated / unchanged / refused / closed / 503; reasons; no price job when price locked | unit (route) | `npx vitest run tests/gnet-farmin.test.ts` | ✅ extend (cases at 1800-2096) |
| CHG-01 | Diff + history rows + event row + dry-run rollback + D-09 release + class-rule parity with `lib/fleet.ts` | migration text contract + rolled-back live smoke | `tests/migration-116.test.ts`; `99-NN-smoke-116.sql` (orchestrator) | ❌ Wave 0 |
| CHG-01 | Driver visibility of changes (D-12 allowlist), phone-only change triggers nothing (D-14) | unit | `npx vitest run tests/gnet-partner-change.test.ts` | ❌ Wave 0 |
| CHG-01/03 | Driver push + email on update / cancel / release; one per event; no PII; escaping; `cancelledBy:'partner'` | unit | `npx vitest run tests/gnet-partner-notify.test.ts tests/driver-cancelled-email.test.ts` | ❌ Wave 0 |
| CHG-01 | "Changed by partner" block, Seen action, token/assignment binding, no write when assignment differs | component + route | `npx vitest run tests/driver-partner-change.test.tsx tests/driver-trip-progress.test.ts` | ✅ progress test exists; ❌ new cases |
| CHG-01 | Markers (list, board, view), Reviewed route (401/403/422/audit), history author + no Notified badge | component + route | `npx vitest run tests/gnet-booking-info.test.ts tests/admin-gnet-partner-review.test.ts tests/booking-change-history.test.tsx` | ✅/❌ mixed |
| CHG-03 | Calendar follows: cancelled status and watched columns are in the trigger lists | migration text + smoke | `tests/migration-116.test.ts` (pins that no TS calendar call was added) + smoke token `calendar_trigger` | ❌ Wave 0 |
| Security | No partner text in logs; HTML-escaped; no secrets; admin guard; driver token live check | unit | `npx vitest run tests/gnet-farmin.test.ts tests/driver-cabinet-security.test.ts` | ✅ existing patterns |

### Sampling Rate
- **Per task commit:** the single test file of the task plus `npx tsc --noEmit` (7 s).
- **Per wave merge:** the quick run command above plus `npx vitest run tests/driver-*.test.* tests/admin-gnet-*.test.*`.
- **Phase gate:** full suite green (orchestrator compares to base worktree known failures), then rolled-back live smoke, then owner robot pass (`Cancel after confirm`, `Pickup update after confirm`, FI-19/20/22/23/24) before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `tests/migration-116.test.ts` — text contract (pattern: `tests/migration-115.test.ts`, `latestFunctionBody`)
- [ ] `tests/gnet-partner-change.test.ts` — pure helpers (reasons, D-12 allowlist, marker derivation, class-rule parity with `ALLOWED_VEHICLE_CLASSES`)
- [ ] `tests/gnet-partner-notify.test.ts` — notices (mock `sendDriverPush`, `logEmail`, Resend; pattern: fleet-release tests)
- [ ] `tests/driver-partner-change.test.tsx`, `tests/admin-gnet-partner-review.test.ts`, history component test
- [ ] `99-NN-smoke-116.sql` rolled-back smoke with tokens (suggested): `threshold_cancel` (pending accepts in last hour; confirmed refuses at -59 min and accepts at -61 min; en_route refuses at any time), `bogus_tz_fallback`, `replay_cancel`, `exchange_stamped`, `calendar_queue`, `refused_update_no_trace` (booking, content tables, raw_payload identical), `update_diff_rows`, `unchanged_no_rows`, `release_class` (assigned back to confirmed, assignment declined + released_at, no gnet_status_pushes row), `price_locked`, `grants`
- [ ] Rewrite of the 97-05 stamp tests and the direct-update cancel tests in `tests/gnet-farmin.test.ts`

## Security Domain

`security_enforcement` is absent from config, so this section applies. [VERIFIED: .planning/config.json]

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes (existing) | Farm In Basic Auth with `timingSafeEqual` (route.ts:37-49), unchanged |
| V3 Session Management | no | Driver ack uses the existing permanent trip token, validated live on every request |
| V4 Access Control | yes | Admin guard on "Reviewed"; ack bound to the live assignment of the token; RPCs `service_role` only (REVOKE FROM PUBLIC, anon, authenticated) |
| V5 Input Validation | yes | Existing zod payload schema + `stripUnsafeText`; new routes `.strict()` zod; RPC clamps via `gnet_write_content` |
| V6 Cryptography | no | none added |
| V7 Error handling / logging | yes | Codes only, never partner or database text |
| V8 Data protection | yes | New columns hold field names, no values; values live in the erasure-scrubbed audit log |
| V13 API | yes | 200 for business refusals, 503 for infrastructure; 50 KB body cap |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Answer claims a state dispatch does not have (TOCTOU between check and write) | Tampering / Repudiation | Decision + write in one locked transaction; answer derived from the RPC result |
| Partner text in emails / push / admin (HTML or header injection) | Tampering | `escapeHtml`, plain-text operator mails with one-line flattening and length clamp, fixed subjects, no partner text in push bodies except fixed field names |
| Replayed CANCEL/UPDATE causing duplicate driver notices | Spoofing / DoS | Notices only for the call that changed state; empty diff → `unchanged`; `logEmail` second guard |
| Driver "Seen" for another driver's trip (IDOR) | Elevation | `assignment_id` taken from the live token lookup, never from the body |
| Lock inversion / deadlock with push engine or vehicle switch-off | DoS | Same order as `gnet_decline_reservation`: advisory → `gnet_bookings` → `bookings` → `driver_assignments` |
| Permanent 503 loop from bad zone | DoS | `pg_timezone_names` guard |
| Partner flooding refused requests | DoS | Body cap exists; events are one row per request, small; optional cap on events per booking per hour (planner's discretion) |
| Stale-driver notice to a released driver | Information disclosure | Notices target the CURRENT accepted, non-released assignment only; released trips use the "removed" notice |
| PII persisted past erasure | Information disclosure | No values in new tables; values only in `booking_edit_audit_log` (scrubbed) |

## Sources

### Primary (HIGH confidence)
- Repository, read this session: `app/api/gnet/farmin/route.ts`; `lib/gnet-intake.ts`; `lib/booking-status-service.ts`; `lib/booking-transitions.ts`; `lib/payments/cancel.ts` (header, 279-304); `lib/fleet-release-notify.ts`; `lib/driver-cabinet/push.ts`; `lib/email.ts` (driver emails 2941-3083, alerts 761-980); `lib/email-log.ts`; `lib/fleet.ts`; `lib/reservation-display.ts`; `lib/gnet-booking-info.ts`; `lib/gnet-push-state.ts`; `lib/gnet-price-deliver.ts`; `lib/outbox.ts` (gnetPriceKey); `lib/gnet-pickup-timezone.ts`; `app/(internal)/driver/trip/[token]/TripScreenForToken.tsx`; `app/api/driver/trip/[token]/progress/route.ts`; `lib/driver-trip-step.ts`; admin routes `gnet-resend`, `gnet-decline`, `partner-price`, `vehicle`, `audit-log`; `components/admin/BookingChangeHistory.tsx`, `components/admin/gnet/GnetPushMarker.tsx`.
- Migrations: 055, 063 (trigger), 084 (`advance_booking_status`, gcal active list), 105 (`gnet_apply_price`), 110 (`gnet_write_content`, `gnet_apply_update`), 111 (ledger, `gnet_decline_reservation`, `gnet_mark_partner_cancel`), 113 (release, class trigger), 115 (`driver_mark_stop`, erasure body).
- Tests/precedents: `tests/gnet-farmin.test.ts` (1321-1459, 1800-2139), `tests/migration-115.test.ts`, `tests/helpers/latest-migration.ts`, `98-01-smoke-113.sql`.
- Planning: 99-CONTEXT.md, REQUIREMENTS.md robot table (FI-19..FI-24), 95-UAT.md, 96-UAT.md, 97-RESEARCH.md, STATE.md.
- `git ls-tree origin/main supabase/migrations/` (migration collision check).

### Secondary (MEDIUM confidence)
- docs.grdd.dev/gnet-platform/certification (fetched this session): robot table (Cancels → `Cancel after confirm`, Updates → `Pickup update after confirm`), "Both answers pass; a cancel that is acknowledged but not acted on, or acted on but not acknowledged, does not."
- docs.grdd.dev/platform-api/receiving-reservations.md (fetched): one endpoint for NEW/UPDATE/CANCEL; CANCEL `success:true` → recorded cancelled; `success:false` + message → "the trip stays live on both sides"; "Answer one or the other every time."; the provider-side cancel rule ("Once the trip is ASSIGNED or later the platform refuses a provider-side cancel") concerns OUR outbound CANCEL, not this phase.
- docs.grdd.dev/gnet-platform/integration-faq.md (fetched): `transactionId` stays the same through UPDATE and CANCEL; explicit decline is valid.
- PostgreSQL PL/pgSQL error trapping semantics (training knowledge, to be proven by the smoke).

### Tertiary (LOW confidence)
- GNet behaviour on a refused UPDATE, the robot's pickup lead time and the meaning of "Needs review": not documented; see Open Questions 1-2.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — no new dependencies; every module read in the worktree this session.
- Architecture: HIGH for the RPC design and calendar finding (direct precedents read); MEDIUM for the dry-run diff mechanism until proven in the smoke.
- Robot compatibility: LOW-MEDIUM — docs confirm explicit answers pass for CANCEL only; UPDATE refusal and lead time unknown.
- Pitfalls: HIGH — each tied to a read line range.

**Research date:** 2026-12-20
**Valid until:** 2027-01-19 (GNet docs are versioned and the Phase 102 robot run may refine semantics; re-check FI wording if the robot report changes)
