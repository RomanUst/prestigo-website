# Phase 95: Reliable Intake & Partner Mapping - Research

**Researched:** 2026-12-14
**Domain:** Public webhook hardening (Next.js 16 route on Vercel, Supabase Postgres RPC, offline timezone derivation, deferred work via the existing outbox + QStash) and a milestone-wide data model
**Confidence:** HIGH on codebase facts and the intake/idempotency design; MEDIUM on timezone accuracy and on what the robot actually sends (one read-only SQL query settles it, see Open Question 1)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
- **D-01:** A NEW whose `account.accountNumber` has no partner record is **accepted**; the partner record is created automatically with a "new, to review" state. Never refused for an unknown account. (Resolves the roadmap's "Owner decision before planning".)
- **D-02:** The "to review" state blocks nothing. Bookings of such a partner can be confirmed, assigned and driven as usual; the state is only a visible flag on the booking and in the partner list until the office marks the partner as reviewed.
- **D-03:** The office is told once: one operator email when a new partner record is auto-created (reuse the existing operator-alert email path), plus a "new partner" badge on the booking and in the partner list.
- **D-04:** A NEW with no `accountNumber` at all is accepted and lands on one service partner record ("GNet — no account"). Existing GNet bookings that carry no account number may be linked to that same record by the migration/backfill.
- **D-05:** Two different account numbers always resolve to two different partner records; an operator can add a partner in the admin ahead of time and the next NEW with that number lands on it (success criterion 5).
- **D-06:** The admin-managed mapping table is seeded with all 12 current mappings from `lib/gnet-vehicle-map.ts` unchanged, substitutions included (SUV*/VAN* → `business_van`, SEDAN_CORP/HYBRID/ECONOMY → `business`). Behaviour on day one is identical to today, so FI-27 keeps passing; the office removes or edits rows afterwards.
- **D-07:** A type with no row in the table is refused with a clear reason (business failure, HTTP 200 `success:false`), as today.
- **D-08:** Every GNet booking shows both "Requested" (the GNet type as sent) and "Dispatched" (our class). When the mapping is a substitution rather than an exact match, the line carries a "substitution" badge. Exact matches today: SEDAN, SEDAN_LUX, VAN_MINI_LUXURY — the table needs a way to mark a row as exact vs substitution.
- **D-09:** When an operator changes the class on an accepted GNet booking, "Requested" stays as the partner sent it, "Dispatched" shows the new class and the badge is recomputed. Display only — no warning dialog, nothing sent to the partner in this phase.
- **D-10:** Admin placement: a new sidebar section "GNet" with tabs "Partners" and "Vehicle types". Later phases add the fleet directory and exchange log there. It must not be mixed into the existing `accounts` admin section (that one is site customer accounts).
- **D-11:** The pickup time is stored and shown exactly as the partner sent it, with **no timezone label, offset hint or conversion** anywhere (admin, driver cabinet, trip sheet, emails). Owner: "only local time — we do not work outside our time zone." Do not add "local time, London (−1 h)" style captions.
- **D-12:** A NEW whose pickup lies in another timezone is still accepted and shown as sent; "pickup in the past" is judged against the clock at the pickup location (FI-3, FI-26). If the office does not serve that place, it declines by hand (REJECT arrives in Phase 97) — no automatic out-of-area refusal.
- **D-13:** When the pickup's timezone cannot be determined (no coordinates, unknown airport code, free-text address only), assume `Europe/Prague` and accept as today. A reservation is never refused because its timezone is unknown.
- **D-14:** In dispatch views (list, board, calendar) a GNet booking sits at its own wall-clock time, unconverted. Site bookings are untouched.
- **D-15:** NEW no longer depends on Google. If distance/starting price cannot be computed (Google down, slow, address not resolved), the booking **stays** with no distance and no starting price and shows a "price not calculated" marker. Today's `Distance calculation failed` refusal for NEW is removed. The calculation is retried a few times after the answer; no operator email for this case.
- **D-16:** A partner booking cannot be moved to CONFIRMED until it has a price — the computed starting figure or the office-entered agreed price (`gnet_bookings.agreed_amount_eur`). CONFIRMED must never reach GNet without a price (FI-12).
- **D-17:** A QUOTE request (`reservationType: QUOTE`, no booking) still needs the price inside the request. It waits for Google only within a short budget that keeps the whole answer under 3 seconds; on timeout it answers with a business failure ("price not available right now"), never a success with an empty or guessed price.
- Carried forward: partner bookings skip every money path; `bookings.status` is written only through `advance_booking_status`; existing `gnettest` robot bookings stay in production data until sign-off; GNet credentials stay in env, never read `.env.local`, live GNet calls only from owner-run scripts; commits use the `security:` prefix; business failures answer HTTP 200 with `success:false` + reason (GNet retries on non-2xx); no hard-coded prices in `app/` or `components/`.

### Claude's Discretion
- Fields on the partner record beyond the obvious (name, account number, contact, note, review state, test flag for Phase 100) and whether a partner can be deactivated.
- How timezone is derived (coordinates vs airport code vs country/city) — roadmap flags this for research; constraint is that it cannot stall the 3-second answer.
- Mechanism for finishing distance/price after the answer (e.g. `after()`/`waitUntil`, QStash, cron) and the retry count.
- Idempotency mechanism for NEW (single RPC / unique-key-first insert) as long as no booking row appears and vanishes.
- Wording of refusal reasons, the "price not calculated" marker and the short "calculating…" state.
- Exact shape of the milestone-wide tables (passengers, address parts, notes, vehicles, exchange log) — designed for Phases 96–100 readers/writers.

### Deferred Ideas (OUT OF SCOPE)
- Warning the operator / notifying the partner when the dispatched class is changed on an accepted booking — the vehicle reaches GNet at assignment (Phase 98).
- Automatic refusal of reservations outside the service area — not wanted now; manual REJECT comes in Phase 97.
- Office-agreed answers to QUOTE requests — already tracked as v2 requirement GQUOTE-01.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| RECV-01 | A NEW with a known transaction ID returns the existing reservation number and creates no second booking (no insert-then-delete); a CANCEL after a lost reply reaches that booking (FI-30, FI-2) | Single SECURITY DEFINER RPC `gnet_intake_new` under a per-transaction advisory lock (precedent: `outbox_claim`, migration 064); replay-first lookup; CANCEL lookup through the same lock |
| RECV-02 | The endpoint answers within 3 s including the first request after a deploy; no external call that can stall it (FI-1) | NEW path = auth, zod, 3 Supabase round trips, nothing else; distance/price moved to an outbox row finished by the QStash dispatcher; QUOTE gets an `AbortSignal.timeout` budget; Google fetch gets a timeout everywhere |
| RECV-03 | Pickup stored/shown as local wall-clock with no conversion; "in the past" judged in the pickup location's timezone (FI-3, FI-26) | Offline chain: coordinates (`@photostructure/tz-lookup`) → IATA table → single-zone country → `Europe/Prague`; `Intl.DateTimeFormat` wall-clock comparison; `pickup_utc` left untouched (Prague-assumed) which is exactly D-14 |
| MAP-01 | GNet type → class mapping managed in admin, booking shows requested type and dispatched class, unmapped type refused (FI-6, FI-27) | `gnet_vehicle_types` table seeded with the 12 rows, per-booking snapshot (`requested_vehicle_type`, `mapped_vehicle_class`, `mapping_exact`) on `gnet_bookings`; admin CRUD under `/admin/gnet` |
| MAP-02 | `account.accountNumber` selects a partner record; two senders → two records; partner addable from admin (FI-8) | `gnet_partners` table, auto-create inside the intake RPC (race-safe `ON CONFLICT`), service record for "no account", admin CRUD, once-only operator email |
</phase_requirements>

## Summary

The current Farm In route does five things inside the request that can stall or corrupt an answer: an unbounded `fetch` to Google Routes (no timeout, run for every action including UPDATE), a `getPricingConfig()` DB read, a bookings insert followed by a `gnet_bookings` upsert and a **delete of the just-inserted booking** when the transaction already exists, a Prague-only past check, and a code-constant vehicle map. The baseline robot report shows exactly the symptom this predicts: FI-1 passed with "one timeout after deploy" and FI-30 stayed "needs review". The fix is structural, not tuning: make the NEW path "authenticate → validate → one Postgres RPC" and push everything else (distance, price, operator email) after the answer.

Three existing project assets carry most of the weight, so almost nothing needs inventing: (1) the Phase 81 **outbox + QStash dispatcher** (`outbox_enqueue`, `/api/integrations/dispatch`, backoff, daily sweep) is the retry engine for the deferred price — a new event type `gnet.price` plus one handler; (2) **`pg_advisory_xact_lock` per aggregate** (migration 064 `outbox_claim`) is the proven pattern for race-free idempotency; (3) `lib/pragueNow()`-style `Intl.DateTimeFormat` wall-clock formatting already exists in the route and generalises to any IANA zone with no library. The only new dependency is `@photostructure/tz-lookup` (88 KB, ~4 ms load, ~0.6 µs/lookup, measured here) for coordinate → zone; airports and countries come from a small generated static table, never from a network call.

A key design consequence worth stating up front: `bookings.pickup_utc` is a **generated column** computed from `pickup_date`/`pickup_time` as Prague time (`prestigo_text_to_utc`). Leaving it untouched means every existing reader (dispatch board, calendar, Google Calendar sync, reminders) shows a GNet pickup at its own wall-clock time unconverted — which is D-11/D-14 exactly. The only place that needs the real zone is the intake's "in the past" check. Do **not** try to make `pickup_utc` zone-aware.

**Primary recommendation:** Build NEW as `parse → replay lookup → mapping lookup → local-time past check → gnet_intake_new RPC (booking + gnet row + partner + outbox row, one transaction) → respond → after(): publish QStash dispatch + once-only new-partner email`; ship the whole milestone data model as additive migrations 104–10x applied before the code deploys.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Basic Auth, zod validation, business-failure replies | API / Backend (route handler) | — | Public webhook; GNet retries on non-2xx so every refusal is HTTP 200 `success:false` |
| Exactly-once NEW, partner resolution | Database (RPC under advisory lock) | API (calls RPC) | Atomicity and race safety belong in one transaction; TS cannot give "no row appears and vanishes" |
| Pickup timezone derivation + past check | API / Backend (pure lib, no I/O) | — | Must be offline and synchronous to protect the 3 s answer |
| Distance + starting price | API / Backend (QStash-invoked dispatcher) | Database (outbox row, retry state) | Google can be slow/down; outbox gives durable, retried, signed delivery |
| Vehicle-type mapping | Database (table) | API (lookup), Browser (admin editor) | Editable without deploy; per-booking snapshot keeps history stable |
| Partner records, review state | Database | Browser (admin list/badges), API (admin CRUD) | Admin-managed data |
| CONFIRMED-needs-price gate | API (`advanceBookingStatus`) | Browser (shows the 422 reason) | The single status writer is the only choke point (`status-writers-gate` rule) |
| "New partner" operator email | API (inside `after()`) | — | Once-only signal comes from the RPC (`partner_created`), not from the email path |
| Requested/Dispatched, partner badge, price marker | Browser (admin UI) | API (enrichment query) | Display only (D-09) |

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| next | 16.2.3 (locked in package-lock) | Route handlers, `after()` | Already installed. `after()` is stable since v15.1.0 [CITED: nextjs.org/docs/app/api-reference/functions/after] |
| @supabase/supabase-js | existing | Service client, `.rpc()` | Project standard (`createSupabaseServiceClient`) |
| zod | 4.3.6 | Payload + admin input validation | Project standard; admin routes use the 400 (bad JSON) / 422 (schema) two-step |
| @upstash/qstash | ^2.10.1 | Deferred price delivery (already used by `lib/outbox.ts`) | Existing dispatcher + signature verification (`Receiver`) |
| vitest | ^4.1.1 | Tests | Project standard |

### Supporting (new)
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| @photostructure/tz-lookup | 11.8.0 (modified 2026-11-05) | lat/lon → IANA zone, offline | Only when the pickup carries valid non-(0,0) coordinates. CC0, ships `index.d.ts` (`export = tz_lookup`), `esModuleInterop` is on in tsconfig |

Measured in this session (scratch install, Node 24.14.1): `require` load 4.5 ms, first lookup 0.6 ms, 10 000 lookups 6 ms. Samples: PRG (50.1008,14.26) → Europe/Prague, LHR → Europe/London, JFK → America/New_York, DXB → Asia/Dubai, LIS → Europe/Lisbon, Dresden (51.05,13.74) → Europe/Berlin. It **throws** on invalid coordinates (999,0) and returns `Etc/GMT` for (0,0) — both must be guarded. [VERIFIED: local run, this session]

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| @photostructure/tz-lookup | `geo-tz` 8.1.11 | ~100x slower and 74 MB unpacked (892 KB bundled) — wrong for a 3 s serverless path. Its README itself says "if accuracy is important ... use geo-tz", but ~5% of mismatches are between zones with equal offsets (e.g. Vienna/Berlin), which is irrelevant for a past-check [CITED: npm readme of @photostructure/tz-lookup] |
| committed generated IATA table | `airport-timezone` npm package at runtime | 2.8 MB JSON (20 697 rows, many non-airport codes, duplicate rows) parsed at cold start. Use it only as a one-off generator input |
| `after()` + QStash | direct `after()` doing the Google call | `after()` is "best-effort ... isn't retried" [CITED: nextjs.org after docs]; the outbox gives retries and survives a crash. `after()` is used only to publish the dispatch message |
| per-minute Vercel cron | — | `vercel.json` only has daily crons (Hobby limits, see memory); QStash is the sub-minute retry engine |

**Installation:**
```bash
npm install @photostructure/tz-lookup
```
(orchestrator runs it — `npm install` is blocked in subagents per project memory.)

**Version verification:** `npm view @photostructure/tz-lookup version time.modified dist.unpackedSize` → 11.8.0, 2026-11-05T22:54:51Z, 88 016 bytes, repo `github.com/photostructure/tz-lookup`. [VERIFIED: npm registry]

## Package Legitimacy Audit

| Package | Registry | Age | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| @photostructure/tz-lookup | npm | fork of darkskyapp/tz-lookup, active 2026-11 | ~1.14M/wk | github.com/photostructure/tz-lookup | OK (seam) | Approved; found via npm README + registry, legitimacy seam returned `OK`, no postinstall |
| tz-lookup (original) | npm | last modified 2022-06 | ~1.09M/wk | github.com/darkskyapp/tz-lookup | OK (seam) | Not recommended — abandoned 2020 per the fork's README, no TS types |
| geo-tz | npm | 2026-11 | ~0.8M/wk | github.com/evansiroky/node-geo-tz | OK (seam) | Not recommended (size/speed) |
| airport-timezone | npm | 2024-04 | ~8k/wk | github.com/dereke/airport-timezone | OK (seam) | **Generator input only**, never a runtime dependency |
| airport-data-js | npm | 2026-12 (days old) | ~4.4k/wk | github.com/aashishvanand/airport-data-js | SUS (`too-new`) | Not used |

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** airport-data-js — not recommended, so no checkpoint needed.

## Architecture Patterns

### System Architecture Diagram

```
GNet ──POST /api/gnet/farmin──▶ [body-size guard] ─▶ [Basic Auth, timingSafeEqual] ─▶ [JSON + zod]
                                                                                        │
              ┌─────────────────────────── action? ─────────────────────────────────────┤
              │ CANCEL          │ NEW / UPDATE-fallthrough                │ QUOTE (no DB write)
              ▼                 ▼                                         ▼
   gnet_find_booking     replay lookup (transaction_id) ──hit──▶ 200 same reservationId
   (advisory lock,              │ miss                                    │
    waits for in-flight NEW)    ▼                                         ▼
              │          mapping lookup gnet_vehicle_types ─no row─▶ 200 success:false "Vehicle type X is not offered"
              │                 │ row                                     │
              │                 ▼                                         ▼
              │          pickup tz (offline: coords → IATA → country → Prague)
              │                 │                                  getPricingConfig + Google Routes
              │          local-now vs wall-clock ─past─▶ 200 success:false "Pickup time is in the past"
              │                 │ future                            (AbortSignal budget ≈ 1.5 s)
              │                 ▼                                         │ timeout/null
              │          RPC gnet_intake_new  ── ONE transaction ──        ▼
              │          ├ advisory lock(transaction_id)             200 success:false
              │          ├ duplicate? → return existing                "price not available right now"
              │          ├ partner upsert (service record if no acct)
              │          ├ INSERT bookings (amount_eur NULL, amount_czk 0)
              │          ├ INSERT gnet_bookings (+ snapshots, pickup_tz)
              │          └ outbox_enqueue('gnet.price:<bookingId>')
              ▼                 │
        200 cancelled/refused   ▼
                         200 {success:true, reservationId, totalAmount:'' , transactionId}
                                │
                                ▼   after() — never awaited by the response
                  ┌─ publishOutboxDispatch(key) ──▶ QStash ──▶ /api/integrations/dispatch (signed)
                  │                                              └ handler gnet.price: Google distance → getPricingConfig
                  │                                                 → computeOutboundLegTotal → UPDATE bookings (only if amount_eur IS NULL)
                  │                                                 fail → retryLater (attempt ≤ 5) → else price_calc_state='failed'
                  └─ if partner_created: dynamic import('@/lib/email') → MANAGER_EMAIL plain-text alert
```

### Recommended Project Structure
```
app/api/gnet/farmin/route.ts            # slimmed: orchestration only
lib/gnet-intake.ts                      # replay lookup, RPC wrapper, reply builders, QUOTE budget
lib/gnet-pickup-timezone.ts             # resolvePickupTimezone, wallClockNow, isPickupInPast (pure)
lib/data/airport-timezones.ts           # GENERATED (grouped tz → "LHR LGW ..."), lazy Map
lib/gnet-geo.ts                         # resolveCoords/Waypoint + Google Routes call (moved out of the route, timeout added)
lib/gnet-vehicle-types.ts               # lookupGnetVehicleType(supabase, type) — replaces lib/gnet-vehicle-map.ts
lib/gnet-price-deliver.ts               # outbox handler for event_type 'gnet.price'
lib/outbox.ts                           # + 'gnet.price' in OutboxEventType, key regex, builder
lib/lead-sync.ts                        # + dispatch branch (no CRM/Chatwoot gate: Supabase + Google only)
lib/outbox-labels.ts                    # + label 'GNet price'
lib/email.ts                            # + sendGnetNewPartnerAlert (pattern: sendNoShowRequestAlert)
lib/booking-status-service.ts           # + D-16 gate (code 'price_required')
app/api/admin/gnet/partners/…           # GET/POST, [id] PATCH (mark reviewed, edit)
app/api/admin/gnet/vehicle-types/…      # GET/POST, [type] PATCH/DELETE
app/(internal)/admin/(dashboard)/gnet/  # layout with tabs, partners/, vehicle-types/
supabase/migrations/104_…               # see "Data model"
scripts/gen-airport-timezones.mjs       # one-off generator (not run in CI)
```

### Pattern 1: Race-safe idempotent intake RPC
**What:** One `SECURITY DEFINER` function takes `pg_advisory_xact_lock(hashtextextended('gnet:farmin:' || transaction_id, 0))`, then selects by `transaction_id`; if found it returns the existing booking; otherwise it resolves the partner, inserts `bookings`, inserts `gnet_bookings`, enqueues the price outbox row, and returns `{status, booking_id, booking_reference, partner_id, partner_created}`. A failure anywhere rolls the whole call back, so no booking ever appears and vanishes.
**When to use:** NEW, and the UPDATE-with-no-existing-record fall-through (same code path).
**Precedent:** `outbox_claim` serialises per aggregate with `PERFORM pg_advisory_xact_lock(hashtextextended(v_type || ':' || v_id::text, 0));` [VERIFIED: supabase/migrations/064_integration_outbox.sql, `outbox_claim` body]. `outbox_enqueue(p_event_type, p_aggregate_type, p_aggregate_id, p_key, p_available_at)` is callable from inside another function [VERIFIED: same file].
**Example:**
```sql
-- Source: pattern from migration 064; shape recommended by this research
CREATE OR REPLACE FUNCTION public.gnet_intake_new(
  p_transaction_id text, p_gnet_res_no text, p_booking_reference text,
  p_booking jsonb, p_raw_payload jsonb,
  p_account_number text, p_account_name text, p_requester_id text,
  p_requested_type text, p_mapped_class text, p_mapping_exact boolean,
  p_pickup_tz text, p_pickup_tz_source text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_booking_id uuid; v_ref text; v_partner uuid; v_created boolean := false;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('gnet:farmin:' || p_transaction_id, 0));
  SELECT g.booking_id, b.booking_reference INTO v_booking_id, v_ref
    FROM public.gnet_bookings g JOIN public.bookings b ON b.id = g.booking_id
   WHERE g.transaction_id = p_transaction_id;
  IF FOUND THEN
    RETURN jsonb_build_object('status','duplicate','booking_id',v_booking_id,'booking_reference',v_ref);
  END IF;
  -- partner: service record when p_account_number is blank, else INSERT .. ON CONFLICT (account_number) DO NOTHING
  --   RETURNING id; if nothing returned, SELECT it. v_created := true only for the inserting call.
  -- INSERT INTO public.bookings (explicit column list read from p_booking->>'…', never jsonb_populate_record)
  -- INSERT INTO public.gnet_bookings (…, partner_id, requested_vehicle_type, mapped_vehicle_class, mapping_exact, pickup_tz, …)
  -- PERFORM public.outbox_enqueue('gnet.price','booking',v_booking_id,'gnet.price:'||v_booking_id::text, now());
  RETURN jsonb_build_object('status','created','booking_id',v_booking_id,'booking_reference',p_booking_reference,
                            'partner_id',v_partner,'partner_created',v_created);
EXCEPTION WHEN unique_violation THEN
  -- gnet_bookings_gnet_res_no_key hit by a DIFFERENT transaction_id with the same requesterResNo
  RETURN jsonb_build_object('status','res_no_conflict');
END $$;
REVOKE EXECUTE ON FUNCTION public.gnet_intake_new(text,text,text,jsonb,jsonb,text,text,text,text,text,boolean,text,text) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.gnet_intake_new(text,text,text,jsonb,jsonb,text,text,text,text,text,boolean,text,text) TO service_role;
```
(The `EXCEPTION` block makes the function body a subtransaction; the early `RETURN` for `duplicate` is before any write, so that is fine.)

### Pattern 2: Replay-first ordering in the route
Look the transaction up **before** validating mapping/time. A replay that arrives later (after the pickup minute passed, or after an office edited the mapping) must still return the original reservation number; refusing it would make GNet think the first NEW failed while a booking exists. The RPC re-checks under the lock, so the pre-lookup is an optimisation plus ordering rule, not the guard.

### Pattern 3: Pickup timezone chain (pure, no I/O)
Order: valid coordinates (not NaN, in range, not exactly 0,0) → `@photostructure/tz-lookup`; else airport (`locationType` compared **case-insensitively**, `address` = 3-letter IATA) → generated table; else 2-letter ISO `country` in the single-zone table; else `Europe/Prague`. Never throws; any exception → default (D-13).
```ts
// Source: lib/gnet-pickup-timezone.ts (recommended); Intl pattern generalised from pragueNow() in app/api/gnet/farmin/route.ts
import tzLookup from '@photostructure/tz-lookup' // export = tz_lookup (index.d.ts)
export const DEFAULT_PICKUP_TZ = 'Europe/Prague'

export function wallClockNow(tz: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',   // h23 avoids the "24:00" quirk
  }).formatToParts(now)
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`
}
// the partner's wall clock vs the location's wall clock: plain string compare, DST-safe
export const isPickupInPast = (date: string, time: string, tz: string, now?: Date) =>
  `${date}T${time}` < wallClockNow(tz, now)
```
Verified here: at 12:00Z on 2026-12-14 → Prague `13:00`, London `12:00`, Los Angeles `04:00`, Tokyo `21:00`, Auckland `2026-12-15T01:00`; an invalid zone name throws `RangeError` (catch → default); 200 constructions ≈ 37 ms total. [VERIFIED: local run]

### Pattern 4: Deferred price as an outbox event
Reuse, do not rebuild: key `gnet.price:<bookingId>` (UPDATE re-prices use `gnet.price:<bookingId>:u<epoch>` — add to the key regex like `sync.*` tags), `dispatchAfterResponse(key)` already does `after(() => publishOutboxDispatch(key, { dedupSuffix: 'p' }))` and swallows "no request scope" [VERIFIED: lib/outbox.ts lines ~198-206]. The dispatcher route verifies the QStash signature, answers 200 for every business outcome and 500 only when the store is unreachable [VERIFIED: app/api/integrations/dispatch/route.ts]. Handler behaviour:
1. Re-read booking + `gnet_bookings` (raw_payload). Skip (`skipped`) if cancelled, already has `amount_eur`, or `agreed_amount_eur > 0` (office won the race).
2. Waypoints from `raw_payload` (shared `lib/gnet-geo.ts`), Google call with `AbortSignal.timeout(8000)`.
3. `getPricingConfig()` + `computeOutboundLegTotal(...)` (same engine as today), then `UPDATE bookings SET distance_km, amount_eur, amount_czk WHERE id = $1 AND amount_eur IS NULL` (compare-and-set), `gnet_bookings.price_calc_state='done'`.
4. Failure → `retryLater(row, 'google_failed', d)` while `row.attempts < 5` (existing backoff 60 s, 300 s, 900 s, 3600 s), then `store.complete(key,'failed','price_unavailable')` and `price_calc_state='failed'`. Do not use the global `OUTBOX_MAX_ATTEMPTS = 30` for this event [VERIFIED: lib/outbox-backoff.ts]. No operator email (D-15).
5. A booking with `runType HOURLY` needs no Google (price from hours only).

### Pattern 5: Admin CRUD
Follow `app/api/admin/bookings/[id]/partner-price/route.ts` (newest shape): `enforceMaxBody` → `getAdminUser()` (401/403) → `request.json()` (400) → `zod.safeParse` (422) → service client. Page pattern: client component fetching `/api/admin/*`, `Modal` from `components/admin/Modal`, theme tokens only (`admin-theme.css`), no colour literals (AdminSidebar header comment, D-07 of Phase 86). The sidebar is a flat `navItems` array in `components/admin/AdminSidebar.tsx`; add one "GNet" item → `/admin/gnet` with a tab layout (Partners | Vehicle types) so later phases add tabs.

### Pattern 6: Display badge without a re-lookup
Snapshot at intake: `gnet_bookings.requested_vehicle_type`, `mapped_vehicle_class`, `mapping_exact`. Badge "substitution" = `!(mapping_exact && booking.vehicle_class === mapped_vehicle_class)`. That satisfies D-08 and D-09 (operator changes class → Requested unchanged, badge recomputed) and stays correct after the office later edits the mapping table.

### Anti-Patterns to Avoid
- **Insert-then-delete dedup** (current lines ~541–650): replaced by the RPC. Also remove the three `bookings.delete()` cleanup branches.
- **`jsonb_populate_record(NULL::public.bookings, p_booking)`** in the RPC: mass-assignment hole; list columns explicitly and pin the list with a migration text test.
- **Making `pickup_utc` zone-aware** or converting the stored time anywhere: breaks D-11/D-14 and every reader.
- **Awaiting Google or `getPricingConfig` on NEW/UPDATE**; **unbounded `fetch`** to Google anywhere in this route.
- **Importing `@/lib/email` statically in the route** (pulls Resend and 3 000 lines into the cold path): use `await import()` inside `after()`.
- **Caching the mapping table in module memory**: stale edits; one extra round trip is cheaper than the bug.
- **Gating intake on `is_active`/deactivation of a partner**: contradicts D-01/D-05 (never refuse for account reasons).

### Suggested plan slicing (for the planner)
1. **Wave 1 (foundations, parallel):** migrations 104+ with rolled-back smoke SQL and text tests; `gnet-pickup-timezone` + generator + data; `gnet-geo` (timeout) ; `lib/outbox.ts`/`lead-sync.ts` event wiring + `gnet-price-deliver`.
2. **Wave 2:** route rewrite (RPC, mapping lookup, tz past check, QUOTE budget, UPDATE no-Google) + once-only partner email.
3. **Wave 3:** admin APIs + pages (Partners, Vehicle types), booking enrichment (Requested/Dispatched, partner + "new" badge, price marker), sidebar.
4. **Wave 4:** D-16 gate in `advanceBookingStatus` + UI error surfacing; retire `lib/gnet-vehicle-map.ts` (keep the 12 rows as a test fixture); full-suite + `security:` commits.

Migrations must be **applied by the orchestrator through the Supabase MCP before the code ships** (executors have no Supabase MCP) and be **additive for old code**: every new column nullable or defaulted, so the still-deployed old route keeps working between migration and deploy [pattern: header of migration 089].

## Data model (migrations 104+) — designed for Phases 96–100

All new tables: RLS enabled + explicit deny policies + `REVOKE ALL … FROM anon, authenticated` (pattern of 039/064/089); TEXT + CHECK instead of enums; every `SECURITY DEFINER` function gets `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated` then `GRANT … TO service_role` (DROP+CREATE re-grants PUBLIC — always re-run). Suggested files (one concern each, each with a `*-smoke.sql` and a text test using `tests/helpers/latest-migration.ts`):

| File | Contents |
|------|----------|
| 104_gnet_partners_vehicle_types | `gnet_partners`, `gnet_vehicle_types` (+ 12-row seed), service record, backfill |
| 105_gnet_intake | `gnet_bookings` new columns, `gnet_intake_new`, `gnet_find_booking` RPCs |
| 106_gnet_reservation_content | passengers, location parts, notes, `booking_stops` extension |
| 107_gnet_fleet_exchange_log | `fleet_vehicles`, `driver_assignments.vehicle_id`, `gnet_exchange_log`, `bookings.is_test` |

**`gnet_partners`** — `id uuid pk`, `account_number text` (NULL only for the service record; `CHECK (account_number IS NULL OR char_length BETWEEN 1 AND 100)`, no CR/LF), partial unique index on `account_number WHERE account_number IS NOT NULL`, a second partial unique index `((true)) WHERE account_number IS NULL` (exactly one service record), `name text` (≤200), `contact_name/email/phone`, `note`, `review_state text CHECK IN ('to_review','reviewed')`, `source text CHECK IN ('auto','admin')`, `is_test boolean default false` (Phase 100), `notified_at timestamptz`, `created_at/updated_at`. No `is_active` in this phase (Open Question 2).
**`gnet_vehicle_types`** — `gnet_type text pk CHECK (gnet_type ~ '^[A-Z0-9_]{1,50}$')`, `vehicle_class text NOT NULL CHECK IN ('business','first_class','business_van')`, `is_exact boolean NOT NULL`, `note`, timestamps. Seed (the 12 rows, `is_exact` true for the first three only) — source of truth read this session:
```
SEDAN:           'business',  SEDAN_LUX:       'first_class',  VAN_MINI_LUXURY: 'business_van',
SEDAN_CORP:       'business', SEDAN_HYBRID:     'business',    SEDAN_ECONOMY:    'business',
VAN_MINI:         'business_van', VAN_MINI_ECONOMY: 'business_van', VAN_CORP: 'business_van',
SUV: 'business_van', SUV_LUX: 'business_van', SUV_CORP: 'business_van'
GNET_EXACT_VEHICLE_CODES = new Set(['SEDAN', 'SEDAN_LUX', 'VAN_MINI_LUXURY'])
```
[VERIFIED: lib/gnet-vehicle-map.ts:18-36] The class set matches `export type VehicleClass = 'business' | 'first_class' | 'business_van'` [VERIFIED: types/booking.ts:18]. GNet's list has 22 codes [CITED: docs.grdd.dev/platform-api/reference/vehicle-types.md]; the 10 unseeded ones (SUV_SPECIALTY, SPECIALTY, LIMO, VAN_SHARED_RIDE, VAN_CARGO, SPRINTER, BUS_MINI, BUS, COACH, GREETER) stay refused, as today.
**`gnet_bookings` additions** — `partner_id uuid REFERENCES gnet_partners ON DELETE RESTRICT` (nullable; always set by the RPC; backfilled), `account_number text` snapshot, `requester_id text`, `requested_vehicle_type text`, `mapped_vehicle_class text`, `mapping_exact boolean`, `pickup_tz text` (pattern CHECK, e.g. `^[A-Za-z0-9_+/-]{1,64}$`), `pickup_tz_source text CHECK IN ('coordinates','airport','country','default')`, `price_calc_state text CHECK IN ('pending','done','failed') DEFAULT 'pending'`. Existing columns for reference: `UNIQUE (gnet_res_no)`, `UNIQUE (transaction_id)`, `booking_id … ON DELETE RESTRICT` [VERIFIED: 039_gnet_bookings.sql:20-32].
**Backfill (inside 104):** create one partner per distinct `raw_payload->'account'->>'accountNumber'` (state `reviewed`, source `auto`, no email) and link; rows without one → service record (D-04); `requested_vehicle_type` from `raw_payload->>'preferredVehicleType'`; `price_calc_state='done'`; `pickup_tz='Europe/Prague'`, source `default`. Run a read-only orphan check first: `bookings` with `booking_source='gnet'` and no `gnet_bookings` row (leftovers of the old insert-then-delete failure branches).
**Phase 96 shapes:** `booking_passengers(id, booking_id FK CASCADE, position, first_name, middle_name, last_name, email, phone, phones jsonb array CHECK jsonb_typeof='array', UNIQUE(booking_id, position))` — GNet's sender schema has `phones[]` items `{number, type}` and a `phoneNumber` [CITED: docs.grdd.dev/platform-api/reservations/send-trip.md]; `booking_location_parts(booking_id, role IN ('pickup','dropoff'), line, city, state, postcode, country, airport_iata, airline_code, flight_number, landmark)`; **extend `booking_stops`** (roadmap says reuse, not a second table) with the same part columns + `note`, and widen `position` from `BETWEEN 1 AND 5` to the payload cap of 20 (current CHECK is `position smallint NOT NULL CHECK (position BETWEEN 1 AND 5)` [VERIFIED: 089_stops_landing_extra_charges.sql, booking_stops DDL]; the farmin zod schema allows `stops … .max(20)` [VERIFIED: route.ts:72]); `free_minutes` is NOT NULL with no default, so partner stop writers must pass 0. `booking_notes(booking_id, scope IN ('trip','pickup','dropoff','stop','name_sign','driver','affiliate'), stop_position, body ≤ 2000, UNIQUE (booking_id, scope, COALESCE(stop_position,0)))`; visibility derived from scope in code. GNet note `context` is documented only as `AFFILIATE` ("Should be set to AFFILIATE") [CITED: send-trip.md] — treat the driver-note source as unknown until Phase 96 inspects a real payload.
**Phase 98/100 shapes:** `fleet_vehicles(id, make, model, color, plate UNIQUE, year, vehicle_class NULL, active)` + `driver_assignments.vehicle_id uuid REFERENCES fleet_vehicles ON DELETE SET NULL` (note: table name `vehicles` is free but `fleet_vehicles` avoids ambiguity with `drivers.vehicle_info`/`vehicle_plate`); `gnet_exchange_log(id, booking_id NULL FK SET NULL, transaction_id, direction IN ('in','out'), kind, http_status, success, message, request_body jsonb, response_body jsonb, created_at)` with indexes `(booking_id, created_at)` and `(transaction_id)`; `bookings.is_test boolean NOT NULL DEFAULT false` (constant default = metadata-only add) so stats/calendar/driver-alert code can filter on the one table they already read — snapshot copied from `gnet_partners.is_test` at intake.
**PII note:** the passengers and exchange-log tables will hold partner passengers' names/phones; booking rows are anonymised (not deleted) by the erasure functions (migrations 075/088/089 enumerate tables), so the erasure functions must be extended when those tables start being written (96/100). Create the tables now, add the erasure coverage in the phase that writes them, and say so in the migration header.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Retry scheduler for the price | cron/setTimeout loops | `integration_outbox` + `publishOutboxDispatch` + `retryLater` | Durable, signed, leases, daily sweep re-arms lost publishes [VERIFIED: lib/outbox.ts, lib/dispatch-outcomes.ts] |
| QStash signature check | custom HMAC | existing dispatcher route (`Receiver`) | Already correct incl. trimmed `NEXT_PUBLIC_SITE_URL` gotcha |
| Coordinate → zone | polygon math / Google Timezone API | `@photostructure/tz-lookup` | Network-free; geo-tz is too heavy |
| Zone offset / DST math | manual offsets | `Intl.DateTimeFormat` with `timeZone` + string compare | Wall-clock compare needs no offsets |
| Exactly-once insert | TS check-then-insert, or insert-then-delete | one RPC under `pg_advisory_xact_lock` | Only a DB transaction closes the race |
| Operator email | new mail client | `getResend()` in `lib/email.ts`, pattern `sendNoShowRequestAlert` (MANAGER_EMAIL, plain text, never throws) [VERIFIED: lib/email.ts ~801-845] | Existing, tested path |
| Admin modal/forms/guards | new UI kit | `components/admin/Modal`, `getAdminUser`, `enforceMaxBody`, theme tokens | Project convention |
| Status write | direct `bookings.update({status})` | `advanceBookingStatus` (RPC `advance_booking_status`) | Guarded by `status-writers-gate` test |

**Key insight:** the stall risk is entirely "work that does not need to be in the answer". Anything not required to produce the reservation number is deferred.

## Common Pitfalls

### Pitfall 1: `pickup_utc` is a Prague-assumed generated column
**What goes wrong:** Someone "fixes" the stored instant for non-Prague pickups; calendar, board, reminders and driver start-gate all shift, violating D-11/D-14.
**Why:** `pickup_utc` = `prestigo_text_to_utc(pickup_date, pickup_time)`, never inserted [CITED: 84-01-smoke.sql comment and 82-12-SUMMARY, v4.0 phases].
**Avoid:** do not touch it. Consequence to document: for an out-of-zone GNet pickup, anything keyed on `pickup_utc` (2 h QStash reminder, start gate) treats it as a Prague time — accepted because the office declines unserved places by hand (D-12). Add a test that the intake writes no `pickup_utc`.
**Warning signs:** a migration or insert referencing `pickup_utc`.

### Pitfall 2: `locationType` casing
**What goes wrong:** GNet documents `locationType = "AIRPORT"` / `"ADDRESS"` [CITED: docs.grdd.dev/platform-api/sending-reservations.md] but the route compares `=== 'airport'` (case-sensitive) when deciding the airport fee: `parsed.data.locations.pickup.locationType === 'airport'` [VERIFIED: route.ts:415-417] while `resolveCoords` lowercases. Tests use lowercase fixtures. A real uppercase payload loses the airport fee in the starting price.
**Avoid:** one `isAirportLocation(loc)` helper (lowercase compare) used by tz derivation, waypoint resolution and pricing; add an uppercase fixture test.

### Pitfall 3: `(0,0)` and swapped coordinates
`tz-lookup` returns `Etc/GMT` for (0,0) and throws outside ±90/±180. Treat (0,0), NaN, out-of-range as "no coordinates" → next tier.

### Pitfall 4: A "no price" booking vs NOT NULL columns
`bookings.amount_czk` is `integer NOT NULL` with no default; `amount_eur` is nullable [VERIFIED: 82-LIVE-SCHEMA.md bookings rows]. Store `amount_czk = 0`, `amount_eur = NULL` for "not calculated". Audit readers that format money: admin list/detail must render the marker, not "€0"/"0 CZK"; stats already tolerate NULL (`COALESCE(amount_eur,0)`; `without_amount` counts it).

### Pitfall 5: UPDATE still waits on Google
Today step 9–11 computes distance and price **before** branching on action, so UPDATE also blocks on Google. Phase 95 must make UPDATE non-blocking too (RECV-02): apply flat fields as today, do **not** write amounts inline, and enqueue a re-price (`gnet.price:<id>:u<epoch>`) only when no agreed price exists. Phase 99 owns the full UPDATE rework.

### Pitfall 6: Replay of a NEW for a booking that was since cancelled
Return the original reservation number with `success:true` (idempotent replay of the same transaction). Document it; it is GNet's transaction, and CANCEL is answered separately. (Open Question 3.)

### Pitfall 7: CANCEL racing the original NEW
If the first NEW is still committing when the CANCEL arrives, a plain lookup says "No matching reservation". Make the CANCEL lookup go through `gnet_find_booking(p_transaction_id)` which takes the same advisory lock first, so it waits for the in-flight NEW.

### Pitfall 8: `gnet_res_no` unique collision
`gnet_res_no = requesterResNo ?? transactionId` and is UNIQUE; two different transactions with the same `requesterResNo` raise `unique_violation`. The RPC catches it and returns `res_no_conflict`; the route answers a business failure with a reason, never a 500.

### Pitfall 9: Cold-start budget
Module graph of the route is already light (`server-pricing` imports only `@/lib/pricing`, `@/lib/currency`; `booking-reference` only `crypto`) [VERIFIED: import lines grepped]. The remaining first-request cost is TLS + Supabase REST. Keep it that way: lazy-import email/pricing/Google code, no static import of `lib/email.ts`. Whether the project runs on Fluid compute is unknown (A3); add an owner-run post-deploy latency check (3 sequential timed calls right after a deploy) to the verification, not a code change.

### Pitfall 10: QStash unavailable (local/preview)
`publishOutboxDispatch` returns false with a payload-free log when `NEXT_PUBLIC_SITE_URL` is missing; the row stays `pending` and the daily sweep (04:00) re-publishes it. Acceptable: the booking stays and shows "calculating…"/"not calculated". Tests mock the publisher.

### Pitfall 11: Existing mocks in `tests/gnet-farmin.test.ts`
The suite (637 lines) mocks `createSupabaseServiceClient: () => ({ from: mockSupabaseFrom })` only. The new flow uses `.rpc(...)`; the mock needs `rpc: mockRpc` and the old insert/upsert/delete expectations must be rewritten, not patched.

## Code Examples

### D-16 gate in the single status writer
```ts
// lib/booking-status-service.ts — after the VALID_TRANSITIONS check, before the RPC (recommended)
if (current.booking_source === 'gnet' && to === 'confirmed') {
  const { data: g } = await supabase.from('gnet_bookings').select('agreed_amount_eur').eq('booking_id', bookingId).maybeSingle()
  const agreed = Number(g?.agreed_amount_eur)
  const amount = Number(current.amount_eur)
  if (!(agreed > 0) && !(amount > 0)) {
    return { ok: false, code: 'price_required', message: 'A partner booking needs a price before it can be confirmed' }
  }
}
// advanceResultToResponse: case 'price_required' → NextResponse.json({ error: 'price_required' }, { status: 422 })
```
`VALID_TRANSITIONS` has `pending: ['confirmed','cancelled']` so `pending → confirmed` is the one path to gate [VERIFIED: lib/booking-transitions.ts:16-27]. `partner-price` PATCH already stores `amount_eur = Math.round(agreed)` (can round to 0 for tiny values), hence checking both fields.

### QUOTE budget
```ts
const t0 = Date.now()                       // first line of POST
// … after auth/zod/pricing config:
const budgetMs = Math.max(400, 2200 - (Date.now() - t0))
const km = await googleRoutesDistanceKm(origin, dest, { signal: AbortSignal.timeout(budgetMs) }) // null on abort
if (km === null) return businessFailure('Price not available right now')
```
`AbortSignal.timeout` makes `fetch` reject with `TimeoutError`; the existing `catch` already returns null.

### Replay + CANCEL lookups
```ts
const { data: existing } = await supabase.from('gnet_bookings')
  .select('booking_id, bookings(booking_reference)').eq('transaction_id', txId).maybeSingle()
// CANCEL: await supabase.rpc('gnet_find_booking', { p_transaction_id: txId })  // takes the advisory lock first
```

### Once-only partner email
```ts
if (result.partner_created) after(async () => {
  const { sendGnetNewPartnerAlert } = await import('@/lib/email')   // lazy: keeps the cold path light
  await sendGnetNewPartnerAlert({ accountNumber, accountName, bookingReference })  // plain text, MANAGER_EMAIL, never throws
})
```
Only the transaction that inserted the partner row receives `partner_created = true`, so duplicates and races cannot send twice. The admin badge/`review_state` covers a failed send.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `unstable_after` | `after()` stable | Next 15.1.0 | Safe to import from `next/server`; but best-effort, not retried |
| insert booking → upsert gnet row → delete on duplicate | one RPC under advisory lock | this phase | no phantom booking |
| code-constant vehicle map | DB table + per-booking snapshot | this phase | admin-editable, history-stable |
| Prague-only "past" check | pickup-zone wall clock | this phase | FI-3 / FI-26 |

**Deprecated/outdated:** `lib/gnet-vehicle-map.ts` (keep rows as test fixture only); `tz-lookup` original (abandoned 2020).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The robot's FI-3/FI-26 payloads carry lat/lon or an IATA code (or a Prague/Europe place) so the chain resolves them | Pattern 3 | If it sends only free-text city + country name, tz falls to Prague and a future-at-pickup time could be wrongly refused. Settle with Open Question 1 before planning the country tier |
| A2 | GNet's answer timeout is 3 s (from roadmap/robot FI-1); docs.grdd.dev state no timeout | Summary | Budget could be tighter; design leaves ≥ 2× margin on the NEW path |
| A3 | Vercel runs these functions with cold starts that Fluid compute may or may not soften; project is on Hobby (memory: "Hobby CPU", daily crons only) | Pitfall 9 | If cold start itself exceeds 3 s the fix is outside code (warmer/plan). Measure post-deploy |
| A4 | QStash env (`QSTASH_TOKEN`, signing keys, `NEXT_PUBLIC_SITE_URL`) is still configured in production as at Phase 81 go-live | Pattern 4 | Price would only arrive via the daily sweep; check the Outbox admin page after first prod NEW |
| A5 | Account numbers are compared exact after trim (case-sensitive) | Data model | Two partners that differ only in case would split; or the reverse if GNet treats them as equal |
| A6 | Backfilled partners are `reviewed` and trigger no email | Data model | Office may prefer existing `gnettest` partner flagged to review |
| A7 | `@photostructure/tz-lookup` accuracy (≈10% mismatch on inhabited points, ≈5% when equal-offset zones are treated as equal) is acceptable for a past-check | Standard Stack | A border-adjacent pickup within minutes of "now" could be misjudged; D-13 already accepts Prague fallbacks |
| A8 | `airport-timezone` data (MIT, 2024) is accurate for the airports GNet partners use; duplicates/conflicts removed by the generator | Data model | Wrong zone for an obscure airport → falls to its wrong zone rather than Prague |
| A9 | Single-zone country → zone table (210 of 243 countries in the dataset) is useful only if `country` is an ISO-2 code; fixtures mix `'DE'` and `'Czech Republic'` | Pattern 3 | Low value if robot sends names; keep the tier optional |
| A10 | Real GNet payloads send `locationType` uppercase | Pitfall 2 | Fixture-only tests hide an airport-fee bug either way; helper fixes both |
| A11 | Replay of a NEW for a since-cancelled booking should still answer `success:true` with the original number | Pitfall 6 | GNet may expect a refusal; check against robot FI-30 wording in Phase 102 |

## Open Questions

1. **What does the robot actually send in `locations.pickup`?**
   - Known: our fixtures use IATA `address:'PRG'` with `locationType:'airport'` and lat/lon only on the drop-off; docs list `lat/lon` as optional strings [CITED: send-trip.md].
   - Unclear: whether FI-3/FI-26 test pickups outside Prague come with coordinates, an airport code, or just a city/country string.
   - Recommendation: before planning the tz tiers, run one read-only query via the Supabase MCP (orchestrator): `select raw_payload->'locations'->'pickup' as pickup, raw_payload->'account' as account from gnet_bookings order by created_at desc limit 10` — the `gnettest` robot rows are test data. Decide whether the country tier is worth building.
2. **Partner deactivation.** Recommend none in Phase 95 (intake must never refuse for account reasons). If the office wants to hide stale partners, add an `archived_at` that affects list filtering only.
3. **Replay for a cancelled booking** (Pitfall 6) — recommend `success:true` + original number.
4. **Backfill review state** (A6) — recommend `reviewed` for all existing.
5. **Migration split** — one file per concern (above) vs one `104`; recommend split so a failure in later shapes cannot block the intake migration.
6. **Airport tz/`country` tier ownership of the generated data file size (~80 KB source)** — acceptable; lazily built Map.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node.js | scripts, vitest | ✓ | v24.14.1 | — |
| npm / registry | `@photostructure/tz-lookup` | ✓ | — | — |
| `node_modules` in the phase worktree | vitest, tsc | ✗ (directory absent) | — | Orchestrator runs `npm ci` (subagents cannot) |
| Supabase MCP | migrations + smoke SQL | orchestrator only (executors have none) | — | Orchestrator applies migrations and runs smoke SQL |
| QStash (token, signing keys) | deferred price | assumed configured (A4) | — | Daily sweep re-publishes |
| Google Routes API key | deferred price, QUOTE | in prod env (not read here) | — | Booking stays "price not calculated" (D-15) |
| MANAGER_EMAIL / Resend | new-partner alert | in prod env (not read here) | — | Badge in admin |
| docs.grdd.dev | doc checks | ✓ (fetched) | — | — |

**Missing dependencies with no fallback:** none for coding; `node_modules` must exist before any test runs.
**Missing dependencies with fallback:** QStash/email as above.

## Validation Architecture

(`workflow.nyquist_validation` absent in `.planning/config.json` → enabled.)

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest ^4.1.1, jsdom default, `globals: true`, alias `@` → repo root |
| Config file | `vitest.config.ts`, setup `tests/setup.ts` |
| Quick run command | `npx vitest run tests/gnet-farmin.test.ts tests/gnet-pickup-timezone.test.ts tests/gnet-price-deliver.test.ts` |
| Full suite command | `npx vitest run` (~90 s; `vitest related` crashes here — grep `tests/` instead) |
| Other gates | `npx tsc --noEmit` (baseline: 8 old errors in `tests/` only), `npx eslint --quiet <files>`, the `verify` skill |

Migration tests are `// @vitest-environment node` text-level contract tests (comment-stripped) using `tests/helpers/latest-migration.ts` (`loadMigration`, `latestFunctionBody`), with live behaviour proven by a rolled-back `*-smoke.sql` the orchestrator runs via MCP.

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| RECV-01 | Same transactionId twice → same `reservationId`; no `bookings.delete`; RPC called per NEW; duplicate → no second booking | unit (mock rpc) | `npx vitest run tests/gnet-farmin.test.ts -t "replay"` | ❌ Wave 0 (rewrite existing file) |
| RECV-01 | RPC takes advisory lock before the select; REVOKE/GRANT present; explicit column list; `unique_violation` handled | migration text | `npx vitest run tests/gnet-intake-migration.test.ts` | ❌ Wave 0 |
| RECV-01 | Sequential duplicate + two partners in a rolled-back DO block | smoke SQL (orchestrator MCP) | `105-smoke.sql` → `SMOKE_OK_105` | ❌ Wave 0 |
| RECV-01 | CANCEL after lost reply finds booking; CANCEL waits on lock | unit + migration text | `npx vitest run tests/gnet-farmin.test.ts -t "cancel"` | ✅ file exists, cases ❌ |
| RECV-02 | NEW never calls `fetch`/`getPricingConfig`; reply shape unchanged (`totalAmount:''`) | unit | `npx vitest run tests/gnet-farmin.test.ts -t "no Google"` | ❌ Wave 0 |
| RECV-02 | QUOTE with a never-resolving fetch answers `success:false` "Price not available right now" within budget (fake timers) | unit | `npx vitest run tests/gnet-farmin.test.ts -t "quote budget"` | ❌ Wave 0 |
| RECV-02 | UPDATE does not call Google; existing amounts untouched; re-price enqueued only without agreed price | unit | `npx vitest run tests/gnet-farmin.test.ts -t "update"` | ❌ Wave 0 |
| RECV-02 | Deferred price: success, Google null → reschedule, 5th attempt → `failed` + `price_calc_state='failed'`, agreed price → skipped, compare-and-set `amount_eur IS NULL` | unit | `npx vitest run tests/gnet-price-deliver.test.ts` | ❌ Wave 0 |
| RECV-02 | `parseOutboxKey('gnet.price:…')`, label, no regression of other keys | unit | `npx vitest run tests/outbox-*.test.ts` | ✅ exists, cases ❌ |
| RECV-02 | First-request latency after a deploy | manual (owner-run timed calls) | owner script, post-deploy | manual-only: needs prod Basic Auth secret |
| RECV-03 | Table-driven tz: Prague/London/LA/Tokyo/Auckland; coords vs IATA vs country vs default; (0,0), NaN, out-of-range; invalid zone → default; DST-change days; uppercase `AIRPORT` | unit | `npx vitest run tests/gnet-pickup-timezone.test.ts` | ❌ Wave 0 |
| RECV-03 | Route: 14:30 stored as `pickup_time '14:30'` unchanged; past-at-location refused; future-at-location accepted though Prague says past; no `pickup_utc` written | unit | `npx vitest run tests/gnet-farmin.test.ts -t "pickup"` | ❌ Wave 0 |
| MAP-01 | Seed migration has exactly the 12 rows with the 3 exact; unknown type refused with reason; lookup uppercases input | migration text + unit | `npx vitest run tests/gnet-vehicle-types.test.ts` | ❌ Wave 0 (replaces `tests/gnet-vehicle-map.test.ts`) |
| MAP-01 | Admin vehicle-types API: auth 401/403, 400/422, create/update/delete | unit | `npx vitest run tests/admin-gnet-vehicle-types.test.ts` | ❌ Wave 0 |
| MAP-01 | Requested/Dispatched line + substitution badge incl. operator class change | component | `npx vitest run tests/gnet-booking-vehicle-line.test.tsx` | ❌ Wave 0 |
| MAP-02 | Unknown account → RPC `partner_created` → email once; no account → service record; two accounts → two partner ids; duplicate NEW → no second email | unit | `npx vitest run tests/gnet-farmin.test.ts -t "partner"` | ❌ Wave 0 |
| MAP-02 | Admin partners API (add ahead of time, mark reviewed, duplicate account → 409) | unit | `npx vitest run tests/admin-gnet-partners.test.ts` | ❌ Wave 0 |
| D-16 | `advanceBookingStatus` refuses gnet `pending → confirmed` without price, allows with agreed or computed amount; other sources unaffected | unit | `npx vitest run tests/booking-status-service.test.ts tests/status-writers-gate.test.ts` | ✅ files exist, cases ❌ |

### Sampling Rate
- **Per task commit:** the quick run command (≈ seconds) plus `npx tsc --noEmit` when types change.
- **Per wave merge:** `npx vitest run tests/gnet-*.test.ts tests/admin-gnet-*.test.ts tests/booking-status-service.test.ts tests/outbox-*.test.ts` and eslint on changed files.
- **Phase gate:** full `npx vitest run` green (except the documented baseline) + `verify` skill + migration smoke `SMOKE_OK_*` lines pasted into the summary before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `node_modules` in the worktree (`npm ci` by the orchestrator) and `npm install @photostructure/tz-lookup`
- [ ] `tests/gnet-pickup-timezone.test.ts`, `tests/gnet-price-deliver.test.ts`, `tests/gnet-intake-migration.test.ts`, `tests/gnet-vehicle-types.test.ts`, `tests/admin-gnet-partners.test.ts`, `tests/admin-gnet-vehicle-types.test.ts`, `tests/gnet-booking-vehicle-line.test.tsx`
- [ ] Rewrite `tests/gnet-farmin.test.ts` mocks (add `rpc`), retire `tests/gnet-vehicle-map.test.ts`
- [ ] Rolled-back smoke SQL per migration (pattern: `84-01-smoke.sql`, ends with `RAISE EXCEPTION 'SMOKE_OK_…'`)
- [ ] Golden-HTML/JSON-LD tests are not touched by this phase; no `priceValidUntil` concern.

## Security Domain

(`security_enforcement` absent → enabled; phase is `security:`-prefixed.)

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes (service-to-service) | Basic Auth with `timingSafeEqual`, fail-closed when env missing (existing `verifyBasicAuth`) — keep unchanged |
| V3 Session Management | no new surface | Admin pages use the existing Supabase session |
| V4 Access Control | yes | `getAdminUser()` on every new `/api/admin/gnet/*` route (401/403); tables deny-all RLS, service role only; `SECURITY DEFINER` RPCs `REVOKE … FROM PUBLIC, anon, authenticated` |
| V5 Input Validation | yes | zod on the payload (add `.max(100)` + `NO_CRLF` on `account.accountNumber`/`accountName`, `.max()` on transaction-adjacent strings) and on every admin body; `gnet_type` regex `^[A-Z0-9_]{1,50}$`; parameterised RPC arguments, no dynamic SQL |
| V6 Cryptography | no new | never hand-roll; QStash `Receiver` for dispatcher signatures |
| V7 Error handling / logging | yes | log keys/ids/codes only, never passenger names, phones, emails, account names in logs (pattern: dispatcher "payload-free" lines); current route logs `parsed.error.flatten()` — keep it free of values |
| V8 Data protection | yes | partner PII in new tables: deny-all, erasure coverage planned for 96/100 |
| V13 API | yes | business failures stay HTTP 200 `success:false` (GNet retries non-2xx); only auth/size failures are non-2xx |

### Known Threat Patterns for this stack
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Replayed / duplicated NEW (GNet retries, lost reply) | Tampering / Repudiation | Unique `transaction_id` + advisory-lock RPC; replay returns the original number |
| Two simultaneous identical NEWs | Tampering | Per-transaction advisory lock; second call sees the committed row |
| Partner spoofing another partner's `accountNumber` | Spoofing / Elevation | Inherent to GNet ("sender's value takes precedence" [CITED: receiving-reservations.md]); mitigate by snapshotting `requester_id` and the raw payload, showing the partner + "new, to review" badge, and never granting money paths to partner bookings |
| Flood of distinct account numbers creating partner rows / emails | DoS | Basic Auth gates the sender; email only on first creation; `account_number` length cap; no automatic cap (would break D-05) — accept and monitor |
| Mass assignment into `bookings` via `p_booking` jsonb | Tampering | explicit column list in the RPC, text test pins it; `booking_source` hard-coded `'gnet'`, `status` `'pending'` |
| Stored XSS via partner-supplied names/notes/account name in admin | Tampering | render as React text only (never `dangerouslySetInnerHTML`); email is plain text |
| SMTP header injection via account/passenger fields | Tampering | `NO_CRLF` regex (existing for passengers; add for account fields); alert email is plain text, fixed subject |
| Unbounded Google/DB wait stalling the answer | DoS | `AbortSignal.timeout` on every Google call; deferred pricing |
| Admin editing the mapping to an invalid class | Tampering | DB `CHECK` on `vehicle_class` + zod enum |
| Price-less CONFIRMED reaching GNet | Integrity | D-16 gate in `advanceBookingStatus` (single writer) |

## Project Constraints (from CLAUDE.md)
Source: `/Users/romanustyugov/Desktop/Prestigo/CLAUDE.md` (the worktree has no copy; read from the supplied project instructions).
- Type check `npx tsc --noEmit` (baseline 8 old errors in `tests/`); lint `npx eslint --quiet <files>`; tests `npx vitest run [files]` (`vitest related` crashes — grep `tests/`); full gate = `verify` skill. Dev server only via `preview_start` name `prestigo`, never `npm run dev` in Bash.
- No hard-coded `€` prices in `app/` or `components/` (pre-commit enforced) — the "price not calculated" marker and partner-price UI must not embed euro literals; amounts come from data.
- No secrets / `.env*` in commits; never read `.env.local`.
- `middleware.ts` matcher must keep excluding static/metadata extensions (not touched here).
- New EN strings in `messages/en.json` need real translations in all locales — **not applicable**: admin and driver GNet surfaces are English literals like every admin surface (`lib/outbox-labels.ts` header). If a driver-facing (i18n) string is added, translate in-session; never run `scripts/i18n-translate.mjs --dry-run` on the repo tree.
- Security work: run tests, commit with `security:` prefix (this phase is flagged security-relevant).
- Supabase migrations: TEXT + CHECK, re-REVOKE after DROP+CREATE of SECURITY DEFINER functions, additive-for-old-code, applied by the orchestrator via MCP; next number 104.
- Never create a Supabase client during render; functions run in `dub1` next to Supabase.
- Brand spelling Prestigo / rideprestigo.com. Project memory: user wants user-facing communication in Russian (orchestrator-level, not code).

## Sources

### Primary (HIGH confidence)
- Repository files read this session: `app/api/gnet/farmin/route.ts`, `lib/gnet-vehicle-map.ts`, `lib/gnet-push.ts`, `lib/booking-status-service.ts`, `lib/booking-transitions.ts`, `lib/outbox.ts`, `lib/outbox-backoff.ts`, `lib/dispatch-outcomes.ts`, `lib/lead-sync.ts` (dispatch), `app/api/integrations/dispatch/route.ts`, `app/api/cron/outbox-sweep/route.ts`, `app/api/admin/bookings/[id]/partner-price/route.ts`, `app/api/admin/drivers/route.ts`, `components/admin/AdminSidebar.tsx`, `supabase/migrations/039`, `063`, `064`, `089`, `100`, `103`, `.planning/milestones/v4.0-phases/82-…/82-LIVE-SCHEMA.md`, `types/booking.ts`, `tests/gnet-farmin.test.ts`.
- nextjs.org/docs/app/api-reference/functions/after (lastUpdated 2026-12-01): stable v15.1.0, best-effort, bounded by `maxDuration`, uses `waitUntil` on Vercel.
- docs.grdd.dev: `/platform-api/receiving-reservations.md` (CANCEL answer semantics, `account.accountNumber` = whose trip it is), `/platform-api/sending-reservations.md` ("Pickup, Drop-off, and Stop date/times are local to the pickup location and contain no timezone setting", `YYYY-MM-DDTHH:mm:ss`, IATA in `address`, `locationType` ADDRESS/AIRPORT), `/platform-api/reservations/send-trip.md` (field list, notes `context` = AFFILIATE, passenger `phones[]`, reservationType REGULAR/ONDEMAND/QUOTE, runType), `/platform-api/reference/vehicle-types.md` (22 codes), `/gnet-platform/certification` (six Farm In checks; page uses numbered checks, not FI-n ids).
- npm registry + `gsd package-legitimacy check` + local scratch install/benchmark of `@photostructure/tz-lookup`, `airport-timezone` data.

### Secondary (MEDIUM confidence)
- npm README of `@photostructure/tz-lookup` (size, speed, accuracy comparison with geo-tz, abandoned original).
- Project memory index (QStash configured at Phase 81 go-live; Hobby cron limits; migration 103/next 104; executors have no Supabase MCP).

### Tertiary (LOW confidence)
- None used as a basis for a recommendation without an `[ASSUMED]` entry above.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — one new dependency, measured and legitimacy-checked; everything else already in the repo.
- Architecture (intake RPC, outbox price, status gate): HIGH — each piece mirrors an existing in-repo pattern read this session.
- Timezone tiers 3–4 (country, airport data): MEDIUM — depends on what the robot sends (Open Question 1).
- Data model for Phases 96–100: MEDIUM — designed from the roadmap and GNet's schema; later phases may add a gap-fix migration (allowed by the roadmap).
- Pitfalls: HIGH for 1–8 (code-verified), MEDIUM for 9 (platform behaviour not measurable here).

**Research date:** 2026-12-14
**Valid until:** 2027-01-13 (stable stack; re-check docs.grdd.dev if GNet changes the Farm In contract)
