# Phase 95: Reliable Intake & Partner Mapping - Context

**Gathered:** 2026-12-14
**Status:** Ready for planning

<domain>
## Phase Boundary

The GNet Farm In webhook accepts a reservation exactly once (idempotent NEW by `transactionId`, no insert-then-delete), answers inside 3 seconds without waiting on Google, keeps the pickup at the pickup location's local wall-clock time, and ties each reservation to a vehicle class (mapping managed in the admin) and to a partner account (records managed in the admin). The phase also ships the whole database change set of milestone v6.0 (migrations 104+): passengers, structured address parts, per-field notes, vehicles directory, partner accounts, vehicle-type mapping, test flag, exchange log, pickup timezone.

Requirements: RECV-01, RECV-02, RECV-03, MAP-01, MAP-02. Robot checks: FI-1, FI-2, FI-3, FI-6, FI-26, FI-27, FI-30 (FI-8 capability built here, graded in Phase 102).

Not in this phase: writing/showing passengers, structured addresses, stops and per-field notes (Phase 96); status delivery, REJECT, retries (97); fleet directory screens and chauffeur/vehicle push (98); partner UPDATE/CANCEL rework (99); test-flag behaviour, exchange-log view, purge (100).

</domain>

<decisions>
## Implementation Decisions

### Partner accounts (MAP-02)
- **D-01:** A NEW whose `account.accountNumber` has no partner record is **accepted**; the partner record is created automatically with a "new, to review" state. Never refused for an unknown account. (Resolves the roadmap's "Owner decision before planning".)
- **D-02:** The "to review" state blocks nothing. Bookings of such a partner can be confirmed, assigned and driven as usual; the state is only a visible flag on the booking and in the partner list until the office marks the partner as reviewed.
- **D-03:** The office is told once: one operator email when a new partner record is auto-created (reuse the existing operator-alert email path), plus a "new partner" badge on the booking and in the partner list.
- **D-04:** A NEW with no `accountNumber` at all is accepted and lands on one service partner record ("GNet — no account"). Existing GNet bookings that carry no account number may be linked to that same record by the migration/backfill.
- **D-05:** Two different account numbers always resolve to two different partner records; an operator can add a partner in the admin ahead of time and the next NEW with that number lands on it (success criterion 5).

### GNet vehicle-type mapping (MAP-01)
- **D-06:** The admin-managed mapping table is seeded with all 12 current mappings from `lib/gnet-vehicle-map.ts` unchanged, substitutions included (SUV*/VAN* → `business_van`, SEDAN_CORP/HYBRID/ECONOMY → `business`). Behaviour on day one is identical to today, so FI-27 keeps passing; the office removes or edits rows afterwards.
- **D-07:** A type with no row in the table is refused with a clear reason (business failure, HTTP 200 `success:false`), as today.
- **D-08:** Every GNet booking shows both "Requested" (the GNet type as sent) and "Dispatched" (our class). When the mapping is a substitution rather than an exact match, the line carries a "substitution" badge. Exact matches today: SEDAN, SEDAN_LUX, VAN_MINI_LUXURY — the table needs a way to mark a row as exact vs substitution.
- **D-09:** When an operator changes the class on an accepted GNet booking, "Requested" stays as the partner sent it, "Dispatched" shows the new class and the badge is recomputed. Display only — no warning dialog, nothing sent to the partner in this phase.
- **D-10:** Admin placement: a new sidebar section "GNet" with tabs "Partners" and "Vehicle types". Later phases add the fleet directory and exchange log there. It must not be mixed into the existing `accounts` admin section (that one is site customer accounts).

### Pickup local time (RECV-03)
- **D-11:** The pickup time is stored and shown exactly as the partner sent it, with **no timezone label, offset hint or conversion** anywhere (admin, driver cabinet, trip sheet, emails). Owner: "only local time — we do not work outside our time zone." Do not add "local time, London (−1 h)" style captions.
- **D-12:** A NEW whose pickup lies in another timezone is still accepted and shown as sent; "pickup in the past" is judged against the clock at the pickup location (FI-3, FI-26). If the office does not serve that place, it declines by hand (REJECT arrives in Phase 97) — no automatic out-of-area refusal.
- **D-13:** When the pickup's timezone cannot be determined (no coordinates, unknown airport code, free-text address only), assume `Europe/Prague` and accept as today. A reservation is never refused because its timezone is unknown.
- **D-14:** In dispatch views (list, board, calendar) a GNet booking sits at its own wall-clock time, unconverted. Site bookings are untouched.

### Answering before the price is known (RECV-02)
- **D-15:** NEW no longer depends on Google. If distance/starting price cannot be computed (Google down, slow, address not resolved), the booking **stays** with no distance and no starting price and shows a "price not calculated" marker. Today's `Distance calculation failed` refusal for NEW is removed. The calculation is retried a few times after the answer; no operator email for this case.
- **D-16:** A partner booking cannot be moved to CONFIRMED until it has a price — the computed starting figure or the office-entered agreed price (`gnet_bookings.agreed_amount_eur`). CONFIRMED must never reach GNet without a price (FI-12).
- **D-17:** A QUOTE request (`reservationType: QUOTE`, no booking) still needs the price inside the request. It waits for Google only within a short budget that keeps the whole answer under 3 seconds; on timeout it answers with a business failure ("price not available right now"), never a success with an empty or guessed price.

### Carried forward (locked by ROADMAP / PROJECT — not re-discussed)
- Partner bookings skip every money path (hold, capture, no-show, extra charge).
- `bookings.status` is written only through `advance_booking_status`.
- Existing `gnettest` robot bookings stay in production data until sign-off.
- GNet credentials stay in env; never read `.env.local`; live GNet calls only from owner-run scripts.
- Commits for this phase use the `security:` prefix (public webhook: idempotency, validation, partner attribution).
- Business failures answer HTTP 200 with `success:false` + reason (GNet retries on non-2xx).
- No hard-coded prices in `app/` or `components/`.

### Claude's Discretion
- Fields on the partner record beyond the obvious (name, account number, contact, note, review state, test flag for Phase 100) and whether a partner can be deactivated.
- How timezone is derived (coordinates vs airport code vs country/city) — roadmap flags this for research; constraint is that it cannot stall the 3-second answer.
- Mechanism for finishing distance/price after the answer (e.g. `after()`/`waitUntil`, QStash, cron) and the retry count.
- Idempotency mechanism for NEW (single RPC / unique-key-first insert) as long as no booking row appears and vanishes.
- Wording of refusal reasons, the "price not calculated" marker and the short "calculating…" state.
- Exact shape of the milestone-wide tables (passengers, address parts, notes, vehicles, exchange log) — designed for Phases 96–100 readers/writers.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Scope and requirements
- `.planning/ROADMAP.md` § "Phase 95: Reliable Intake & Partner Mapping" — goal, 5 success criteria, database change set, research topics, planning notes; also the milestone-wide guardrails at the top of the v6.0 block
- `.planning/ROADMAP.md` §§ Phase 96–100 — who reads/writes the tables this phase creates
- `.planning/REQUIREMENTS.md` — RECV-01/02/03, MAP-01/02 and the "Robot check coverage" table (FI-1, FI-2, FI-3, FI-6, FI-8, FI-26, FI-27, FI-30)
- `.planning/PROJECT.md` § "Current Milestone: v6.0" and the "GNet (2026-12)" context paragraph

### GNet external docs (not in repo)
- docs.grdd.dev/gnet-platform/certification — what each robot check grades
- docs.grdd.dev — vehicle types list, Farm In payload format
- Baseline robot report `0494892c-43b5-469e-a06a-87c3073e9e72` (dashboard.grdd.net → Integration robot → Certification)

### Code to change
- `app/api/gnet/farmin/route.ts` — the webhook: Zod schema, NEW/UPDATE/CANCEL/QUOTE branches, insert-then-delete dedup (lines ~541–650), Google Routes call inside the request, `pragueNow()` past-pickup check, `buildNotes()` carrying `accountNumber` and requested type as text
- `lib/gnet-vehicle-map.ts` — the code constant to replace with the admin table; `GNET_EXACT_VEHICLE_CODES` is the exact-vs-substitution source for the seed
- `supabase/migrations/039_gnet_bookings.sql`, `supabase/migrations/103_gnet_agreed_amount.sql` — current `gnet_bookings` shape (`transaction_id` unique, `raw_payload`, `agreed_amount_eur`)
- `supabase/migrations/089_stops_landing_extra_charges.sql` — `booking_stops`, to be reused for partner stops (Phase 96) rather than a second table

### Stale — do not use
- `.planning/research/*.md` — v5.0 research (2026-11-02); not about GNet. Phase research must be fresh.

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `lib/server-pricing.ts` `computeOutboundLegTotal` + `lib/pricing-config.ts` `getPricingConfig` — starting-price engine already used by the webhook; reuse for the deferred calculation.
- `lib/booking-reference.ts` `generateBookingReference` — reservation number returned to GNet.
- `lib/request-guards.ts` `enforceMaxBody`, Basic Auth with `timingSafeEqual` in the route — keep.
- Admin CRUD patterns: `app/(internal)/admin/(dashboard)/pricing`, `zones`, `drivers`, `accounts` pages with `components/admin/Modal` and `/api/admin/*` routes (admin auth guard order, 400 vs 422 two-step parse).
- Admin shell (v5.0 Phase 86): collapsible sidebar and theme tokens — the new "GNet" section uses theme tokens, no hex literals.
- `components/admin/TripEditPanel.tsx`, `BookingsTable.tsx`, `dispatch/BoardCard.tsx` already branch on `booking_source === 'gnet'` — places for the Requested/Dispatched line and badges.
- Operator alert emails (Resend) used by payment-failure and no-show alerts — path for the "new partner" email.

### Established Patterns
- Business failure = HTTP 200 `{ success:false, message }`; only auth failures are non-2xx.
- TEXT + CHECK instead of Postgres ENUM for state columns.
- SECURITY DEFINER RPCs: after DROP+CREATE re-REVOKE EXECUTE from PUBLIC, anon, authenticated.
- Next migration number is 104.
- Functions run in Vercel `dub1` next to Supabase; never create a Supabase client during render.
- Time helpers are Prague-centric (`lib/prague-date.ts`, `lib/prague-calendar.ts`); bookings store `pickup_date` + `pickup_time` as wall-clock values already.

### Integration Points
- `app/api/gnet/farmin/route.ts` POST — idempotent intake, partner resolution, mapping lookup, timezone-aware past check, deferred pricing.
- `lib/gnet-push.ts` / confirm path — gate CONFIRMED on a price being present (D-16).
- Admin sidebar — new "GNet" entry; `/api/admin/gnet/*` routes for partners and vehicle types.
- Booking detail (admin) — Requested/Dispatched, partner name + "new partner" badge, "price not calculated" marker.

</code_context>

<specifics>
## Specific Ideas

- Owner on pickup time: show only the local time as sent; no timezone captions — the company does not operate outside its own time zone. Out-of-zone reservations are accepted for the robot's sake and declined by the office by hand.
- "Requested: SUV → Dispatched: V-Class" with a "substitution" badge is the intended look of the vehicle line.
- The partner flag is informational ("new, to review"), not an approval gate.

</specifics>

<deferred>
## Deferred Ideas

- Warning the operator / notifying the partner when the dispatched class is changed on an accepted booking — the vehicle reaches GNet at assignment (Phase 98).
- Automatic refusal of reservations outside the service area — not wanted now; manual REJECT comes in Phase 97.
- Office-agreed answers to QUOTE requests — already tracked as v2 requirement GQUOTE-01.

</deferred>

---

*Phase: 95-Reliable Intake & Partner Mapping*
*Context gathered: 2026-12-14*
