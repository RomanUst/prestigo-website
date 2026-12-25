# Phase 97: Reliable Status Delivery - Research

**Researched:** 2026-12-18
**Domain:** Outbound status exchange with the GNet Platform API (provider side, "Farm In"): ordered, once-only, retried delivery on Next.js 16 + Supabase + QStash outbox
**Confidence:** MEDIUM-HIGH (code facts HIGH; GNet wire behaviour for REJECT / repeated codes / bursts is documented only partly, see Assumptions Log)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Declining a partner reservation (STAT-09)**
- **D-01:** The office can decline a GNet reservation only while it is not yet confirmed. GNet receives REJECT with the reason. Once a reservation is confirmed, backing out is a cancellation and GNet receives CANCEL as today.
- **D-02:** The reason is picked from a preset list (for example: no car available, outside the service area, requested class not available, received too late — final list at Claude's discretion) with an optional free-text comment. The partner receives a ready English phrase for the picked reason plus the comment as typed. The comment is plain text.
- **D-03:** A declined reservation sits among cancelled bookings (`bookings.status = 'cancelled'`) with a visible "Declined by us" mark and the reason, in the booking view and in lists. No new booking status is added.
- **D-04:** A decline is final. The office confirms it in a dialog; afterwards the booking cannot be reopened and nothing more goes to GNet. If the partner wants the trip after all, they send a new reservation.

**Order of steps (STAT-01)**
- **D-05:** When a status is moved back in dispatch, nothing is sent to GNet. The GNet block on the booking shows a line stating what the partner has versus what we have (for example "Partner has EN_ROUTE, we show Assigned"). No warning dialog.
- **D-06:** When steps are skipped (for example Assigned straight to Passenger on board), the system sends the skipped codes in order and then the current one, so the partner always sees the full chain. Research must confirm against the robot (FI-10) that back-filled codes sent in quick succession pass.
- **D-07:** Each code reaches GNet once. After a step back, walking forward again through codes GNet already has sends nothing; only codes beyond the furthest one delivered go out. A fast double click never sends a duplicate.
- **D-08:** When the driver is changed after ASSIGNED has been delivered, the new driver's name and phone are sent to the partner right away, at any step until the trip has ended. The vehicle data comes from the same source as today (class-based model, plate from `drivers.vehicle_info` when it looks like a plate); the vehicle record is Phase 98. This moves the driver-change part of STAT-07 from Phase 98 into Phase 97 — ROADMAP.md and REQUIREMENTS.md traceability should be updated during planning. Which code carries the update (a repeated current status with the new chauffeur block, or something else GNet documents) is for research; it is the one allowed exception to D-07.

**Failed push (STAT-10)**
- **D-09:** A failed push is shown on the booking view: which code did not arrive, when, why, and when the next attempt is. The booking also carries a red marker in the bookings list and on the dispatch board.
- **D-10:** Automatic retry: 5 attempts, one minute apart. After the fifth failure automatic retries stop and only the manual re-send remains.
- **D-11:** Operator alert email in two cases: (a) GNet refuses our sign-in — sent at once, at most one such email per hour; (b) automatic retries for a booking are exhausted. A single transient failure sends no email.
- **D-12:** The "Send again" button appears on the booking only when something has not been delivered. It sends every undelivered code in order and never repeats a code GNet already has.

**End of trip and price (STAT-02, STAT-03)**
- **D-13:** CLOSE is no longer sent automatically after COMPLETE. "Completed" sends COMPLETE only; the office closes the trip with a separate "Close trip" action. — **Reversibility:** costly — it changes the existing COMPLETE-then-CLOSE behaviour in `lib/gnet-push.ts` and adds an office step that Phase 98 (charge lines, corrected CLOSE) builds on.
- **D-14:** The "Close trip" dialog shows the agreed price; the office may change the total before sending. GNet receives one all-inclusive line that equals the total. Separate lines (waiting, parking) and the corrected CLOSE are Phase 98.
- **D-15:** A completed partner trip that is not yet closed carries an "awaiting close" marker in the bookings list and on the booking view until CLOSE is delivered. No email reminder, no automatic close.
- **D-16:** A partner no-show sends NO_SHOW and then nothing more for that booking. No CLOSE follows a no-show in this phase. Research must confirm NO_SHOW is a documented code the robot accepts.
- **D-17:** Once the exchange has ended (CANCEL, REJECT, NO_SHOW or CLOSE delivered), the GNet block on the booking shows "Exchange with the partner is closed: last code X, date". Later edits to the booking, by anyone, send nothing.
- **D-18:** The partner price is always in EUR. Every message that carries a price states EUR explicitly in the form GNet reads unambiguously (FI-12); the exact field is for research.

**Carried forward (locked earlier — not re-discussed)**
- A partner booking cannot be confirmed without a price (Phase 95 D-16); the office-agreed figure `gnet_bookings.agreed_amount_eur` wins over the computed one.
- Changing the agreed price after CONFIRMED re-sends CONFIRMED with the new price (existing `force` path in the partner-price route) — keep working under the new once-only rule.
- `bookings.status` is written only through `advance_booking_status`.
- Partner bookings skip every money path (hold, capture, no-show fee, extra charge).
- A push never blocks or fails the admin or driver action that caused it.
- GNet credentials stay in env; never read `.env.local`; live GNet calls only from owner-run scripts.
- Partner-supplied and office-typed text sent or shown is plain text, never HTML.
- No hard-coded prices in `app/` or `components/`.
- Existing `gnettest` robot bookings stay in production data until sign-off.

### Claude's Discretion
- Whether retries ride the existing outbox + QStash dispatcher (`lib/outbox.ts`, as `gnet.price` does) or another scheduler — the Vercel crons run once a day, so a one-minute cadence needs QStash or similar.
- How delivery is recorded per code (the current single `last_push_status` / `last_push_error` pair cannot express "furthest delivered", back-fill or several undelivered codes) and how the crash window between claim and push is closed.
- Final wording and number of decline reasons and their English phrases; where the reason is stored.
- Wording of all admin lines, markers and the alert emails; exact placement inside the existing GNet booking block.
- How REJECT is carried on the wire (status code and reason field).
- Timestamps on back-filled codes.
- Whether the "Close trip" total, when changed, also updates `agreed_amount_eur`.

### Deferred Ideas (OUT OF SCOPE)
- Per-partner currency (CZK, USD) — not wanted; EUR only.
- Email digest or automatic close for trips left unclosed — not wanted now; marker only.
- A list of all failed pushes in the GNet admin section — not chosen; the exchange log arrives in Phase 100.
- Reopening a declined reservation locally — rejected; a decline is final.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| STAT-01 | Every dispatch step reaches GNet in order, documented codes only, never backwards: CONFIRMED, ASSIGNED, EN_ROUTE, ON_LOCATION, PASSENGER_ON_BOARD, COMPLETE, CLOSE (FI-9, FI-10, FI-18) | Per-code delivery ledger with a rank rule enforced inside one Postgres RPC under a row lock (section Architecture Patterns 1-2); real threat is concurrent `after()` callbacks, not API back-moves (Critical Finding C3) |
| STAT-02 | Nothing is sent after CANCEL, REJECT or CLOSE (FI-11, FI-24) | `exchange_closed_*` columns + status guard in the plan RPC; partner CANCEL path and the admin cancel dialog (which sends nothing today, C1) must stamp / push through the same engine |
| STAT-03 | CONFIRMED carries the agreed price, currency unambiguous (FI-12) | Only documented currency field is `fees[].currency`; send a one-line `fees` array with `currency: 'EUR'` next to `totalAmount` on every price-bearing message (Pattern 5) |
| STAT-09 | Dispatch can decline a received reservation; GNet receives REJECT with the reason (FI-18) | `REJECT` is a documented status code; GNet docs name `providerUpdateStatusByResNo` for it; reason carried in documented free-text `providerNote`; one transactional decline RPC (Pattern 6) |
| STAT-10 | Failed push visible on the booking, retried automatically, re-sendable by hand; sign-in failure alerts the operator (FI-9) | Ledger columns for error/next attempt, outbox `gnet.push` watchdog with a flat 60 s delay and 5-retry cap, `gnet_claim_auth_alert` throttle, plain-text operator emails (Patterns 3, 4, 7) |
| STAT-07 (driver-change part, moved in by D-08) | Changing the driver at any step sends the new chauffeur to GNet (FI-16, warning) | GNet documents "call whenever Driver Info changes"; repeat the furthest delivered code with the new `chauffeur` block as an `update` row; assign route must handle re-assign at en_route/on_location/on_board (C4) |
</phase_requirements>

## Summary

The current push helper (`lib/gnet-push.ts`) is a single-row claim on `gnet_bookings.last_push_status`. That model cannot express "furthest delivered", back-fill, several undelivered codes or per-code retry, and it has three concrete defects this research confirmed in code: (1) the claim filter `last_push_status <> X` lets a late, concurrently scheduled `after()` push of an earlier code go out after a later one, because two quick transitions schedule two independent pushes; (2) a failed code is only retried if nobody has pushed a different code since, otherwise it is silently lost; (3) there is no end-of-exchange rule inside the helper (today's silence after cancel rests on `VALID_TRANSITIONS` refusing to leave a terminal status). [VERIFIED: lib/gnet-push.ts:111-210, lib/booking-transitions.ts:16-27]

Recommended design: a per-code **delivery ledger** table plus three SECURITY DEFINER RPCs (plan / claim / record) that serialise all work for one booking with a row lock, so ordering, once-only delivery, back-fill, "nothing after the end" and the retry counters are decided in one place in SQL, and the TypeScript `drain` loop only sends what the RPC hands it, one code at a time, in order. Retries and the crash window are closed by enqueueing a **`gnet.push` outbox row** (watchdog) in the same transaction as the plan RPC, handled by the existing QStash-signed dispatcher with a flat 60 s reschedule and a 5-retry cap (the generic outbox ladder 60/300/900/3600... does not fit D-10). Operator alerts reuse the plain-text Resend pattern of `sendGnetNewPartnerAlert`; the sign-in alert throttle is a one-row compare-and-set in `integration_config`.

Three findings change the plan's scope and need the owner's eye: **C1** the admin "Cancel booking" dialog (`/api/admin/bookings/cancel`, profile `cancel-route`) pushes NOTHING to GNet today although the dialog text says it does; **C2** GNet's docs say a provider-side CANCEL is refused once the trip is ASSIGNED or later (only the sender can cancel), so D-01's "after confirm it is a CANCEL" fails on GNet's side for assigned+ trips; **C5** no GNet HTTP call has a timeout, which a lease-based retry design needs.

**Primary recommendation:** Build one `lib/gnet-push.ts` engine over a new `gnet_status_pushes` ledger (migration 111) with plan/claim/record RPCs; keep `pushGnetForTransition` as the single entry point for the four callers; add `gnet.push` to the outbox for retry + crash safety; add three admin routes (decline, close, resend); make every price-bearing message carry `totalAmount` plus a one-line `fees` array in `EUR`.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Ordering, once-only, end-of-exchange rule | Database (RPC under row lock) | API (`lib/gnet-push.ts` drain loop) | Only the database can serialise concurrent Vercel invocations; TS cannot [VERIFIED: callers schedule independent `after()` calls, see Architecture] |
| Sending to GNet (HTTP, token) | API / Backend (`lib/gnet-client.ts`) | — | Credentials stay server-side in env |
| Automatic retry (60 s cadence) | QStash + outbox dispatcher (`/api/integrations/dispatch`) | Database (outbox row, lease) | Vercel crons are daily [VERIFIED: vercel.json]; the outbox is already the retry carrier for `gnet.price` |
| Crash-window safety | Database (lease + watchdog outbox row) | QStash | A `sending` row with an expired lease is re-driven by the watchdog |
| Decline (REJECT) | API route + one SQL RPC (atomic marker + `pending -> cancelled` + REJECT row) | Admin UI dialog | `bookings.status` stays on `advance_booking_status` [VERIFIED: lib/booking-status-service.ts:88-220] |
| "Close trip" total | API route (validated number) | Admin UI dialog | Price comes from `agreed_amount_eur`/`amount_eur`, never typed into `app/`/`components/` as a literal |
| Failure / awaiting-close / declined markers | Admin UI (list, board, detail) | API (`attachGnetInfo` read model) | Same enrichment path as Phase 95/96 markers [VERIFIED: lib/gnet-booking-info.ts] |
| Operator alerts | API (Resend, `MANAGER_EMAIL`) | Database (throttle CAS) | Existing alert pattern [VERIFIED: lib/email.ts:861-897] |

## Standard Stack

### Core (all already in the repo, no new package)
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| next | ^16.2.3 | `after()` for fire-and-forget pushes, route handlers | Already used by all four push callers [VERIFIED: package.json:39] |
| @supabase/supabase-js | ^2.101.0 | Service client, `.rpc()` | Single DB path; RPC pattern of migrations 064/084/105 [VERIFIED: package.json:30] |
| @upstash/qstash | ^2.10.1 | Delayed dispatcher publish (`publishOutboxDispatch`) | Existing outbox carrier [VERIFIED: package.json:34] |
| resend | ^6.9.4 | Operator alert email | Existing alert pattern [VERIFIED: package.json:49] |
| zod | 4.3.6 | Strict body schemas for the three new admin routes | Repo convention [VERIFIED: package.json:55] |
| vitest | ^4.1.1 | Tests (node env per file for pure/route/migration tests) | Repo convention [VERIFIED: package.json:84] |

### Supporting (repo modules to reuse)
| Module | Purpose | When to Use |
|--------|---------|-------------|
| `lib/outbox.ts` (`enqueueOutboxEvent`, `publishOutboxDispatch`, `parseOutboxKey`) | Key builder + parser for the new `gnet.push` event | Add `'gnet.push'` to `OutboxEventType` and a key regex; the `gnet.price` regex at lib/outbox.ts is the template |
| `lib/dispatch-outcomes.ts` (`skip`, `breaker`, `retryLater`) | Outcome helpers | `skip` for "nothing undelivered"; write a flat-60 s reschedule instead of `retryLater` (its delay comes from the 60/300/900... ladder) |
| `lib/lead-sync.ts` `handleClaimed` | Dispatcher branch point | Add a `gnet.push` branch next to `gnet.price` (before the CRM gate) |
| `lib/gnet-booking-info.ts` `attachGnetInfo` | One-query read model for list + dispatch | Extend with a `push` summary |
| `lib/email.ts` `sendGnetNewPartnerAlert` | Template for the two new alert mails | Plain text, `MANAGER_EMAIL`, never throws |
| `lib/request-guards.ts` `enforceMaxBody` + `lib/supabase/server.ts` `getAdminUser` | Admin route guard order 401 → 403 → 400 → 422 | Same order as `partner-price` route |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Ledger table + RPCs | Keep `last_push_status/error` + add columns (`furthest_rank`, `retry_count`) | Cannot represent several undelivered codes, per-code error/next attempt, back-filled rows; rejected |
| `gnet.push` outbox watchdog | Vercel cron every minute | Vercel crons here are daily [VERIFIED: vercel.json crons]; sub-daily cadence is not available on the current setup |
| DB compare-and-set for the sign-in alert throttle | Upstash `SET key NX EX 3600` | Redis is fine in prod but `gnet-token.ts` falls back to memory when Upstash env is unset; the DB CAS is deterministic and testable |

**Installation:** none. No new packages.

**Version verification:** versions above are read from `package.json`; no registry lookup is needed because nothing is installed.

## Package Legitimacy Audit

No external packages are installed by this phase. Audit not applicable. **Packages removed due to [SLOP] verdict:** none. **Packages flagged [SUS]:** none.

## Architecture Patterns

### System Architecture Diagram

```
 admin PATCH status / cancel dialog / no-show confirm   driver cabinet step     assign route (driver change)   partner-price PATCH   NEW: decline / close / resend routes
                \                                          |                              |                         |                          |
                 +-----------------------------------------+------------------------------+-------------------------+--------------------------+
                                                           v   (inside after(), never blocks the caller)
                                            pushGnetForTransition({bookingId, status|kind, ...})   lib/gnet-push.ts
                                                           |
                       (1) PLAN  rpc gnet_push_plan(booking, target, kind, extras)       -- one transaction, SELECT ... FOR UPDATE on gnet_bookings row
                                 - refuse when exchange_closed_at set, or bookings.status terminal and target not CANCEL/REJECT/NO_SHOW(own)
                                 - rank(target) <= furthest delivered ?  -> insert nothing (D-05/D-07)
                                 - else insert missing chain rows CONFIRMED..target as 'pending' (back-fill, D-06); terminal codes skip back-fill
                                 - 'update' kind (driver / price): one row repeating the furthest delivered code
                                 - enqueue outbox 'gnet.push:<booking>:<tag>' (available_at = now()+90 s)  <- crash/retry watchdog
                                                           |
                       (2) DRAIN loop (TS)  repeat: rpc gnet_push_claim(booking, lease 45 s)   -- returns the HEAD row only (lowest rank not delivered, predecessors delivered, lease free)
                                 - build body (loadPushDetails + price builder) -> pushGnetStatus (timeout 10 s)
                                 - rpc gnet_push_record(row, ok|error, retry_in 60 s)  -- delivered | failed(retry n/5) | exhausted
                                 - delivered terminal code -> exchange_closed_at/_code set, remaining pending rows 'superseded'
                                 - gap 1 s between consecutive back-filled codes
                                                           |
                                         GNet  providerUpdateStatusByTransactionId/{tx}/V1   (token header)
                                                           ^
 QStash (delay 90 s / 60 s)  ->  POST /api/integrations/dispatch {key}  ->  lib/lead-sync.ts handleClaimed
                                                           |   event_type 'gnet.push'  -> lib/gnet-push-deliver.ts
                                                           |   nothing undelivered -> skip('nothing_pending')
                                                           |   failure n<5 -> reschedule +60 s, publish   |  n=5 -> exhausted: alert email once, complete 'failed'
                                                           v
                        sign-in refused (GnetTokenError AUTH_FAILED/MISSING_CREDENTIALS, GnetClientError AUTH_FAILED)
                                -> rpc gnet_claim_auth_alert(3600)  -> true: sendGnetPushAlert('signin')   (max 1/hour)

 Admin reads: attachGnetInfo -> gnet.push {furthest, failed{code,at,error,nextAt}, exchangeClosed{code,at}, declined{reason}, awaitingClose}
```

### Recommended Project Structure
```
supabase/migrations/111_gnet_status_pushes.sql   # ledger, columns on gnet_bookings, 5 RPCs, backfill
lib/gnet-push.ts                 # engine: plan + drain + body builders (no lead-sync import!)
lib/gnet-push-deliver.ts         # 'gnet.push' dispatcher handler (imports DispatchDeps type only)
lib/gnet-push-state.ts           # pure: chain, ranks, codes, classify error, decline reasons (client-safe, no I/O)
lib/gnet-client.ts               # + REJECT in GnetStatus, price builder with fees/EUR, timeout, providerNote
lib/email.ts                     # + sendGnetPushAlert
app/api/admin/bookings/[id]/gnet-decline/route.ts
app/api/admin/bookings/[id]/gnet-close/route.ts
app/api/admin/bookings/[id]/gnet-resend/route.ts
components/admin/gnet/...        # push status block, markers, DeclineDialog, CloseTripDialog
```
Keep `lib/gnet-push-state.ts` free of server imports so client components can import ranks/labels (same rule as `lib/booking-status.ts`: "Pure, no I/O, no Next imports" [VERIFIED: lib/booking-status.ts header comment]).

### Pattern 1: Per-code delivery ledger (proposed schema, discretion item)
**What:** one row per (booking, code) for chain/terminal codes, plus append-only `update` rows for allowed repeats.
```sql
-- proposed, not in repo yet
CREATE TABLE public.gnet_status_pushes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id    uuid NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
  seq           bigint GENERATED ALWAYS AS IDENTITY,
  code          text NOT NULL CHECK (code IN ('CONFIRMED','ASSIGNED','EN_ROUTE','ON_LOCATION','PASSENGER_ON_BOARD','COMPLETE','CLOSE','CANCEL','REJECT','NO_SHOW')),
  kind          text NOT NULL DEFAULT 'status' CHECK (kind IN ('status','update')),
  state         text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sending','delivered','failed','superseded')),
  retries       integer NOT NULL DEFAULT 0,     -- automatic retries used (0..5)
  last_error    text CHECK (last_error IS NULL OR char_length(last_error) <= 400),
  last_attempt_at timestamptz, next_attempt_at timestamptz, delivered_at timestamptz, lease_until timestamptz,
  extras        jsonb NOT NULL DEFAULT '{}'::jsonb,   -- REJECT: {reason_code, note}; CLOSE: {total_eur}
  created_at    timestamptz NOT NULL DEFAULT now()
);
-- "each code once": the database refuses a second status row
CREATE UNIQUE INDEX gnet_status_pushes_once ON public.gnet_status_pushes (booking_id, code)
  WHERE kind = 'status' AND state <> 'superseded';
```
Conventions that apply: TEXT + CHECK never ENUM, deny-all RLS + `REVOKE ALL ... FROM anon, authenticated` (migration 039/107 pattern), service role only, schema-qualified names, `SET search_path = ''` on SECURITY DEFINER functions, and re-`REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated` after any DROP+CREATE (project memory: PUBLIC EXECUTE re-grant gotcha). Additive only: the still-deployed old code keeps writing `last_push_*` during the deploy window, so keep updating those three columns as a denormalised summary (`gnet_push_record` does it) and migrate readers (`TripEditPanel`, `partner-price` GET) later. `last_error` stays free text here (it is NOT the outbox `last_error`, which must match `^[a-z0-9_]{1,40}$` [VERIFIED: supabase/migrations/064_integration_outbox.sql, `last_error text CHECK (last_error IS NULL OR last_error ~ '^[a-z0-9_]{1,40}$')`]).

New `gnet_bookings` columns (all nullable/defaulted): `exchange_closed_at timestamptz`, `exchange_closed_code text` (CHECK in the ten codes + `'PARTNER_CANCEL'`), `declined_at timestamptz`, `decline_reason_code text` (CHECK in the preset list), `decline_comment text` (CHECK length <= 300), `closed_total_eur numeric(10,2)` (CHECK > 0), `push_episode integer NOT NULL DEFAULT 0` (bumped by manual re-send so the 5-retry budget restarts).

### Pattern 2: Plan / claim / record RPCs (the ordering core)
- `gnet_push_plan(p_booking_id uuid, p_target text, p_kind text DEFAULT 'status', p_extras jsonb DEFAULT '{}') RETURNS jsonb`: `SELECT ... FROM gnet_bookings WHERE booking_id = p FOR UPDATE` (this IS the per-booking mutex; same idea as `pg_advisory_xact_lock` in `outbox_claim` [VERIFIED: 064_integration_outbox.sql outbox_claim]). Rules, in order: (a) not a GNet booking -> `{planned:0,reason:'no_row'}`; (b) `exchange_closed_at IS NOT NULL` -> nothing (STAT-02/D-17); (c) booking status `cancelled`/`no_show` and the target is not that terminal's own code -> nothing (covers partner CANCEL which writes status directly, see C8); (d) target is a chain code: `rank(target) <= furthest delivered or pending rank` -> nothing (D-05/D-07), otherwise insert every missing chain row up to `rank(target)` as `pending` with `ON CONFLICT DO NOTHING` (D-06); (e) target is `CANCEL`/`REJECT`/`NO_SHOW`: insert that one row, mark earlier undelivered `pending`/`failed` rows `superseded` (GNet accepts CANCEL/REJECT straight from BOOKING_REQUEST or CONFIRMED [CITED: docs.grdd.dev/platform-api/receiving-reservations.md "Cancelling from your side"]); (f) `kind='update'` (driver/price): one `update` row repeating the furthest delivered chain code, refused when nothing has been delivered yet (the next normal push will carry fresh data anyway) and when a later chain row is already pending (it will carry the same data). Finally `PERFORM public.outbox_enqueue('gnet.push','booking',id,'gnet.push:'||id||':s'||epoch,'now()+90s')`.
- `gnet_push_claim(p_booking_id uuid, p_lease_seconds int)`: returns at most ONE row: the lowest-`seq`/rank row in `pending` or retry-due `failed` (retries < 5, `next_attempt_at <= now()`) or `sending` with an expired lease, provided every earlier chain row is `delivered`/`superseded` and no row of this booking holds a live lease. Sets `sending`, `lease_until`, `last_attempt_at`. Head-of-line blocking is intentional: a later code never overtakes an undelivered earlier one (FI-10, D-12).
- `gnet_push_record(p_id uuid, p_ok boolean, p_error text, p_retry_seconds int)`: ok -> `delivered` + `delivered_at`; when the code is `CANCEL|REJECT|NO_SHOW|CLOSE` also set `exchange_closed_at/_code` and supersede remaining open rows; not ok -> `retries = retries + 1`, `state = failed`, `next_attempt_at = now() + p_retry_seconds`; returns `{state, retries, exhausted, transitioned}` so the caller knows whether to email (once). Also refreshes the legacy `last_push_status/error/pushed_at` summary.

Why this is correct under concurrency: two `after()` invocations for assigned and en_route race into `plan`; the row lock serialises them, both rows exist, and `claim` can only hand out the head, so ASSIGNED always precedes EN_ROUTE whichever invocation sends. The invocation that loses `claim` (live lease) exits; the holder's loop re-claims after every `record`, so it picks up rows planned meanwhile.

### Pattern 3: Retry carrier (answers the planning note)
Use the existing outbox + QStash dispatcher with a new event `gnet.push` (key `gnet.push:<bookingId>:s<epochSeconds>`, regex added next to `GNET_PRICE_KEY`; `OutboxEventType` union gets `'gnet.push'`; `integration_outbox.event_type` has no CHECK so no migration is needed for the type [VERIFIED: 064_integration_outbox.sql `event_type text NOT NULL`]). The handler (`deliverGnetPush`) runs `drain` with `source:'retry'`: nothing undelivered -> `skip(row,d,'nothing_pending')`; transient failure with `retries < 5` -> `d.store.reschedule(key, now+60s, code)` + `d.publish(key,{delaySeconds:60,dedupSuffix:`a${row.attempts}`})` (the flat delay is the one difference from `retryLater`, whose delay comes from `[60, 300, 900, 3600, 10800, 21600, 43200, 86400]` [VERIFIED: lib/outbox-backoff.ts:4]); on exhaustion call the alert once, then `d.store.complete(key,'failed','push_exhausted')`. The handler sits BEFORE the CRM gate like `gnet.price` [VERIFIED: lib/lead-sync.ts handleClaimed, `if (row.event_type === 'gnet.price')` branch]. The daily `outbox-sweep` re-publishes any due or lease-expired row as the last safety net [VERIFIED: app/api/cron/outbox-sweep/route.ts `dueKeys`].
Manual re-send = admin route that calls `gnet_push_manual_resend` (sets rows `failed|pending|stale sending` back to `pending`, `retries = 0`, bumps `push_episode`) and drains once with `await`, returning the per-code result to the UI; a new watchdog row (new key) is enqueued by the RPC so a failed manual attempt gets a fresh 5-retry budget.

### Pattern 4: What "5 attempts, one minute apart" means (needs owner confirmation, see Q2)
Recommended reading: the initial immediate attempt, then up to 5 automatic retries at +60 s each (so the booking shows red for about 5 minutes before exhaustion and the email). The alternative (5 attempts in total including the first) is one constant (`GNET_PUSH_MAX_AUTO_RETRIES`). Mirror `GNET_PRICE_MAX_ATTEMPTS = 5` as the named-constant precedent [VERIFIED: lib/gnet-price-deliver.ts:31].

### Pattern 5: Wire bodies (documented fields only)
`ProviderStatusUpdate` has: `status`, `griddID` (required), `resNo`, `requesterResNo`, `transactionId`, `totalAmount` (string), `providerNote` (free-form notes), `LocalTimestamp`, `UTCtimestamp`, `chauffeur`, `vehicle`, `fees[]`; there is NO top-level `currency` and NO `reason` field; currency exists only as `fees[].currency` (3-letter code) [CITED: docs.grdd.dev/platform-api/openapi.json components.schemas.ProviderStatusUpdate / Fee; docs.grdd.dev/platform-api/reference/object-model.md].
- **Price (D-18, STAT-03):** one builder `priceFields(total)` returning `{ totalAmount: total, fees: [{ type: 'CHARGE', code: 'base', description: 'Transfer, all inclusive', fee: total, currency: 'EUR' }] }`, used on EVERY message that carries a price (CONFIRMED..COMPLETE and CLOSE), so the lines always add up to the total. The line shape is already what CLOSE sends today [VERIFIED: lib/gnet-push.ts:175-178, quoted: `? [{ type: 'CHARGE', code: 'base', description: 'Transfer, all inclusive', fee: totalAmount, currency: 'EUR' }]`]. FI-12 passed in the baseline with `totalAmount` alone; the fee line only makes the currency explicit.
- **REJECT (D-02):** `status:'REJECT'`, no price, no chauffeur, `providerNote: '<English phrase for the reason>[ <office comment>]'` (plain text, single line, trimmed, <= 300 chars). The docs name `providerUpdateStatusByResNo` for REJECT; the repo already prefers `ByTransactionId` when a transaction id exists, and the docs say both accept the same payload [CITED: docs.grdd.dev/platform-api/provider-updates/update-by-transaction-id.md "Accepts the same payload"]. Whether GNet relays `providerNote` to the sender on REJECT is NOT documented (Assumption A1).
- **NO_SHOW:** `status:'NO_SHOW'`, no price (today's behaviour) [VERIFIED: lib/gnet-push.ts:169-170 excludes CANCEL and NO_SHOW from `totalAmount`].
- **CLOSE (D-14):** `priceFields(closeTotal)` where `closeTotal` is the office-confirmed total; same `fees` shape (one all-inclusive line = total).
- **Timestamps (discretion):** every code, including back-filled ones, carries the real send time (`UTCtimestamp: now.toISOString().slice(0, 19)` and Prague `LocalTimestamp` as today [VERIFIED: lib/gnet-client.ts:113-114]). Do not invent earlier times; the partner sees when we told them.

### Pattern 6: Decline as one atomic RPC (D-01..D-04)
`gnet_decline_reservation(p_booking_id, p_reason_code, p_comment, p_actor_id)`: lock the `gnet_bookings` row; require `bookings.status = 'pending'` (GNet side is then still BOOKING_REQUEST, where REJECT is documented) and `declined_at IS NULL`; set the decline columns; `PERFORM public.advance_booking_status(booking, 'pending', 'cancelled', 'admin', actor, 'admin_gnet_decline')` (the one status writer; its trigger logs the actor [VERIFIED: 084_booking_statuses_status_log.sql advance_booking_status]); insert the `REJECT` ledger row with `extras`; enqueue the watchdog; return the booking reference. The route then `after(() => drain(...))`. Transactional = no half-declined booking and no REJECT lost on a crash. The preset list (discretion, final): `no_vehicle`, `outside_area`, `class_unavailable`, `too_late`, `other`, each with a fixed English phrase held in `lib/gnet-push-state.ts` (so tests and UI share it). The cancel dialog for a `pending` partner booking should steer to Decline (a plain CANCEL from BOOKING_REQUEST is accepted by GNet but carries no reason).

### Pattern 7: Failure classification and alerts
- Transient (retry): network error/timeout, 5xx, 408, 429, 401 after the forced token refresh.
- Sign-in refused: `GnetTokenError` with `code` `AUTH_FAILED` or `MISSING_CREDENTIALS`, or `GnetClientError` `AUTH_FAILED` [VERIFIED: lib/gnet-token.ts:10-14 codes; lib/gnet-client.ts:19-23]. `NETWORK_ERROR` and `PARSE_ERROR` are not a refusal. On the first such failure call `gnet_claim_auth_alert(3600)` (INSERT ... ON CONFLICT (key) DO UPDATE ... WHERE existing timestamp older than the window RETURNING true, on `integration_config`, key `gnet_auth_alert_at`) and send `sendGnetPushAlert({kind:'signin'})` only when it returns true (D-11a "at once, at most one per hour").
- Exhausted: `gnet_push_record` returns `transitioned:true` exactly once -> one email with booking reference, code, last error, admin link (D-11b). A single transient failure sends nothing.
- Business refusal (4xx other than 401/408/429): see Open Question Q1; uniform retry is the simple default.

### Pattern 8: Admin read model and markers (D-09, D-15, D-17, D-03)
Extend `attachGnetInfo` with `push` (one extra query over the ledger for the page's booking ids; explicit column list, no `raw_payload`): `furthestDelivered`, `failed {code, at, error (<=200 chars), nextAttemptAt, retriesLeft}`, `exchangeClosed {code, at}`, `declined {reasonCode, comment}`, `awaitingClose` (status `completed`, no CLOSE delivered, exchange open), `pending` count for the "Send again" button. UI placements: GNet block of `BookingDetailPanel` (lines: "Partner has X, we show Y" when the booking's mapped code is behind the furthest delivered code; failure line with code/time/reason/next attempt; closed line), red marker in `BookingsTable` and `BoardCard` (same pattern as `GnetPriceMarker`), "Declined by us" chip with reason. React escapes text, so reason/comment render as plain text (T-97 rule; never `dangerouslySetInnerHTML`). A UI-SPEC is advisable (95-UI-SPEC and 96-UI-SPEC exist as precedent).

### Anti-Patterns to Avoid
- **Sending from the request thread based on `bookings.status` alone:** two `after()` callbacks can reorder. Always go through plan/claim.
- **Reading `last_push_status` to decide "already sent":** it is a single value; it cannot say "ASSIGNED failed, EN_ROUTE delivered".
- **Using `retryLater` for D-10:** its delay ladder is 60/300/900/3600 s.
- **Importing `lead-sync` from `lib/gnet-push.ts`:** the VPS isolation guard would flag every request-path caller transitively (see Pitfall 5).
- **Auto-CLOSE after COMPLETE:** D-13 removes lines 175-180 of today's helper; the CLOSE only goes through the Close-trip route.
- **Hard-coding a price literal in `components/` for the Close dialog:** the prefill comes from the API (`agreed_amount_eur` else `amount_eur`).

## Critical Findings (verified in code this session)

| # | Finding | Evidence | Planner impact |
|---|---------|----------|----------------|
| C1 | **The admin "Cancel booking" path sends NO CANCEL to GNet.** `advanceBookingStatus` returns before any push for `cancel-route`, and the partner branch of `cancelBooking` only sends the client mail. `git log -S pushGnetForTransition` on `lib/payments/cancel.ts` and the cancel route is empty, so it never did. The dialog text claims "the CANCEL status is pushed to GNet". Only the legacy PATCH `status:'cancelled'` path (profile `full`) pushes. | [VERIFIED: lib/booking-status-service.ts:239-242 `if (profile === 'cancel-route' \|\| profile === 'payment-engine') return result`; lib/payments/cancel.ts:471-475 `// Partner bookings: the status change was all there was to do.`; components/admin/CancelBookingDialog.tsx:473-475] | D-01 / STAT-02 need a CANCEL push on the cancel orchestrator's partner branch (through the new engine). Needs a regression test. Confirm live whether the UI really uses the dialog route for partner bookings. |
| C2 | **GNet refuses a provider-side cancel once the trip is ASSIGNED or later**; REJECT/CANCEL are accepted only while the trip is BOOKING_REQUEST or CONFIRMED. The sender must cancel. | [CITED: docs.grdd.dev/platform-api/receiving-reservations.md "Cancelling from your side": "Once the trip is ASSIGNED or later the platform refuses a provider-side cancel, and only the sender can cancel it."] | D-01's "after confirm it is a CANCEL" holds only up to CONFIRMED at GNet. For assigned+ trips the CANCEL will fail; the office needs a clear message ("GNet refused: ask the partner to cancel") and no pointless retry storm. See Q1. |
| C3 | **No API path moves a booking backwards.** `VALID_TRANSITIONS` has no backward edge and `advance_booking_status` is a compare-and-set on `p_from`. The real ordering threat is concurrency (two `after()` pushes) and direct DB edits. | [VERIFIED: lib/booking-transitions.ts:16-27 `assigned:    ['en_route', 'cancelled', 'completed'],`; tests/gnet-status-push.test.ts "backward transition assigned → confirmed returns 422"] | Rank logic still satisfies D-05/D-07; tests must cover the concurrent-reorder case, not only a back-move. |
| C4 | **Re-assign works only at status `assigned`.** The assign route inserts an assignment row for en_route/on_location/on_board but neither updates `bookings.driver_id` nor pushes. `bookings.driver_id` has exactly one writer (this route). | [VERIFIED: app/api/admin/bookings/[id]/assign/route.ts:`} else if (previousStatus === 'assigned') {` branch; grep of `driver_id` writers] | D-08 needs the reassign branch widened to `assigned, en_route, on_location, on_board` and the push changed from `force` ASSIGNED to an `update` row repeating the furthest code. Side effect to flag: `hasTripIdentity` binds the driver trip link to `booking.driver_id`, so the previous driver's link stops working mid-trip. |
| C5 | **No GNet HTTP call has a timeout.** `fetch` in `postOnce`, `fetchGatewayToken` and `fetchCoreLegacyToken` has no `AbortSignal`. A hung call would hold a claim lease or a Vercel invocation. | [VERIFIED: lib/gnet-client.ts:142-150, lib/gnet-token.ts:83-88 and 122-127] | Add `signal: AbortSignal.timeout(10_000)` (same idea as `AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS)` in gnet-price-deliver); lease 45 s > 10 s x (token + call). |
| C6 | **Outbox retry ladder does not match D-10** (60, 300, 900, 3600... and 30 attempts). | [VERIFIED: lib/outbox-backoff.ts:4,7] | Custom flat reschedule in the new handler (Pattern 3). |
| C7 | **VPS isolation guard** requires an allowlist entry for every module that is imported only by `lib/lead-sync.ts` and imports its types back. | [VERIFIED: tests/infra-vps-isolation-guard.test.ts:139-143 entry for `lib/gnet-price-deliver.ts`] | Add the same kind of entry for `lib/gnet-push-deliver.ts` (reason >= 20 chars); keep `lib/gnet-push.ts` free of any `lead-sync` import. |
| C8 | **The partner CANCEL branch writes `bookings.status` directly** (not through `advance_booking_status`) and stamps nothing on `gnet_bookings`. Rewrite is Phase 99; here it only needs to stay consistent with D-17. | [VERIFIED: app/api/gnet/farmin/route.ts:202-207 `.update({ status: 'cancelled' })`] | The plan RPC refuses non-terminal pushes when `bookings.status` is `cancelled`/`no_show` (belt) and the route stamps `exchange_closed_code='PARTNER_CANCEL'` (braces, one line). |
| C9 | **Today's CLOSE rides inside the COMPLETE call**; `last_push_status` ends at `COMPLETE` even when CLOSE failed. | [VERIFIED: lib/gnet-push.ts:175-180] | Backfill rule for existing completed rows (Pitfall 4). |
| C10 | **Partner-price PATCH is allowed on `completed` bookings** and force-pushes the current status. | [VERIFIED: app/api/admin/bookings/[id]/partner-price/route.ts comment "may still be set after the trip (completed)"] | After the exchange is closed the engine sends nothing (D-17). Before CLOSE: recommend store-only on `completed` (the Close dialog prefills from it). |

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Per-booking mutual exclusion | In-memory locks, "check then insert" in TS | `SELECT ... FOR UPDATE` on the `gnet_bookings` row inside the RPC (plus the existing `outbox_claim` advisory lock for the dispatcher) | Vercel runs many instances; only Postgres serialises them |
| Retry scheduling | New cron or `setTimeout` | `integration_outbox` + `publishOutboxDispatch(key,{delaySeconds,dedupSuffix})` + daily sweep safety net | Already signed, deduped, leased, observable in the admin outbox table |
| Status writes | Direct `bookings.update({status})` | `advance_booking_status` (also from inside the decline RPC) | Project rule; status log trigger records the actor |
| Operator email | New mail transport | `getResend()` pattern in `lib/email.ts`, `MANAGER_EMAIL` | One alert path; never throws |
| Alert throttle | Memory counter | One-row CAS on `integration_config` | Survives cold starts and many instances |
| Price/currency formatting | String concatenation in routes | One `priceFields(total)` builder + `toFixed(2)` | Lines must add up to the total; same shape CLOSE already uses |
| Admin guard/CSRF | Custom origin check | `getAdminUser` + `enforceMaxBody` + strict zod; middleware already applies the strict Origin check under `/api/admin` | Same guard order as `partner-price` and `no-show` routes [VERIFIED: app/api/admin/bookings/[id]/no-show/route.ts:12-13 comment] |

**Key insight:** every hard part (mutual exclusion, scheduling, leasing, status audit, email) already exists in this repo; the work is a small ledger plus rules in one SQL function, not new infrastructure.

## Common Pitfalls

### Pitfall 1: Existing tests encode the old model
**What goes wrong:** `tests/gnet-push.test.ts` models `gnet_bookings` as one stateful row and asserts the `last_push_status.neq.X` claim filter; `tests/gnet-status-push.test.ts` asserts `last_push_error` update shapes and "cancelled -> CANCEL"; `tests/gnet-client.test.ts` pins the exact body (no `fees`); `tests/admin-partner-price.test.ts` and `tests/driver-trip-step.test.ts` mock `pushGnetForTransition`.
**How to avoid:** rewrite the first two around a ledger double (an in-memory implementation of plan/claim/record used by engine tests), keep the callers' tests at the `pushGnetForTransition` seam, add the `fees` array to the body assertions. Budget a dedicated test-migration task (Wave 0).
**Warning signs:** red tests listing `or`-filter strings.

### Pitfall 2: Back-fill burst and GNet's own callback ordering
**What goes wrong:** GNet documents that callbacks to the SENDER are fire-and-forget and "a quick burst ... can arrive out of order". Our back-filled codes are a burst. The robot is a sender.
**Why:** [CITED: docs.grdd.dev/gnet-platform/integration-faq.md "How are callbacks delivered? Can we rely on ordering?"]. Counter-evidence: the current helper sends COMPLETE then CLOSE back to back and FI-9/FI-10 passed in the baseline [VERIFIED: lib/gnet-push.ts:172-179; REQUIREMENTS.md robot table "FI-9 ... Pass", "FI-10 ... Pass"].
**How to avoid:** send back-filled codes strictly sequentially, each awaited to a 2xx before the next, with a short gap (recommend 1000 ms constant, Assumption A4), and verify with an owner-run robot pass that deliberately skips a step.

### Pitfall 3: Head-of-line blocking hides later progress
**What goes wrong:** if ASSIGNED is stuck (GNet down), EN_ROUTE etc. wait behind it and the partner sees nothing. This is the intended D-12 behaviour, but the admin must see "N codes waiting".
**How to avoid:** show the waiting count in the failure line and keep "Send again" visible while anything is undelivered.

### Pitfall 4: Backfill of existing rows creates false "awaiting close" and false "nothing sent"
**What goes wrong:** 25 `gnet_bookings` rows exist in production [VERIFIED: 95-07-LIVE-APPLY.md "gnet_bookings rows before the apply: 25"]. Old code ended `last_push_status = 'COMPLETE'` after sending COMPLETE+CLOSE, so every historic completed trip would show "awaiting close"; and open trips would have no ledger rows, so the next transition would back-fill and re-send codes GNet already has.
**How to avoid:** migration 111 backfill: for each `gnet_bookings` row derive delivered chain rows up to `rank(last_push_status)` when `last_push_error IS NULL` (up to the previous rank when an error is set), treat `COMPLETE` + no error as `CLOSE` delivered, and stamp `exchange_closed_*` for rows whose booking is already `completed`, `cancelled` or `no_show`. Prove it in the rolled-back smoke with representative rows (`gnettest` bookings stay).

### Pitfall 5: VPS isolation guard and import direction
`lib/gnet-push-deliver.ts` is imported by `lib/lead-sync.ts` and imports its `DispatchDeps` type; it needs an allowlist entry (C7). `lib/gnet-push.ts` is imported by request-path routes and must not import `lead-sync` or `gnet-push-deliver`. Verify with `npx vitest run tests/infra-vps-isolation-guard.test.ts`.

### Pitfall 6: Outbox admin table and labels
Add `'gnet.push'` to `outboxEventLabel` (`case 'gnet.price': return 'GNet price'` is the template [VERIFIED: lib/outbox-labels.ts:34-35]) and to the `parseOutboxKey` tests (`tests/outbox.test.ts`). The outbox `last_error` codes must match `^[a-z0-9_]{1,40}$` (e.g. `push_exhausted`, `nothing_pending`).

### Pitfall 7: Dedup ids and QStash
Publishing the same dedup id twice silently drops the second message (WR-01 note in `lead-sync.ts`). Use `dedupSuffix: `a${row.attempts}`` for retries as the helpers do, and a fresh `s<epoch>` tag in the key for each plan so a later transition is not swallowed by `ON CONFLICT (idempotency_key) DO NOTHING`.

### Pitfall 8: `after()` has no request scope outside routes
`dispatchAfterResponse` already guards this (`try { after(...) } catch`). The drain must therefore also be callable directly (dispatcher, tests) and never rely on `after` internally.

### Pitfall 9: Close dialog on robot runs
With D-13 the robot "Full lifecycle" will wait for CLOSE until an operator presses "Close trip" (robot gives about 5 minutes per step per the Phase 95 UAT notes). Write it into the UAT/run notes (Phase 102 CERT-03 consumer).

### Pitfall 10: Partner-supplied text in alerts and UI
GNet error text (`readErrorDetail` keeps up to 300 chars of the response body) goes into `last_error`, the admin UI and the alert mail. Render as plain text only, strip CR/LF in mail subject/lines (as `sendGnetNewPartnerAlert` does with `oneLine`) and never log it with tokens.

## Code Examples

### Today's helper pieces that change (verbatim, for the planner's diff)
```ts
// lib/gnet-push.ts:135-137  (single-value claim; replaced by gnet_push_plan/claim)
    const claim = force
      ? claimBase
      : claimBase.or(`last_push_status.is.null,last_push_status.neq.${gnetStatus},last_push_error.not.is.null`)

// lib/gnet-push.ts:175-180  (auto CLOSE after COMPLETE; removed by D-13)
      if (gnetStatus === 'COMPLETE') {
        const fees = totalAmount
          ? [{ type: 'CHARGE', code: 'base', description: 'Transfer, all inclusive', fee: totalAmount, currency: 'EUR' }]
          : null
        await pushGnetStatus(gnetRow.gnet_res_no, 'CLOSE', totalAmount, { ...details, fees })
      }
```
```ts
// lib/gnet-client.ts:265-274  (status map; stays, REJECT is not a booking status and is requested by the decline action)
const PRESTIGO_TO_GNET_STATUS: Record<string, GnetStatus> = {
  confirmed:   'CONFIRMED',
  assigned:    'ASSIGNED',
  en_route:    'EN_ROUTE',
  on_location: 'ON_LOCATION',
  on_board:    'PASSENGER_ON_BOARD',
  completed:   'COMPLETE',
  cancelled:   'CANCEL',
  no_show:     'NO_SHOW',
}
```

### Proposed engine surface (new code, not in repo)
```ts
// lib/gnet-push-state.ts (pure)
export const GNET_CHAIN = ['CONFIRMED','ASSIGNED','EN_ROUTE','ON_LOCATION','PASSENGER_ON_BOARD','COMPLETE','CLOSE'] as const
export const GNET_TERMINAL = ['CANCEL','REJECT','NO_SHOW','CLOSE'] as const
export const GNET_PUSH_MAX_AUTO_RETRIES = 5
export const GNET_PUSH_RETRY_SECONDS = 60
export const DECLINE_REASONS = {
  no_vehicle:        'We have no vehicle available for the requested time.',
  outside_area:      'The trip is outside our service area.',
  class_unavailable: 'The requested vehicle class is not available.',
  too_late:          'The reservation reached us too late to serve it.',
  other:             'We are unable to serve this reservation.',
} as const // phrases are the discretion item; keep them here so UI + tests share them

// lib/gnet-push.ts
export async function pushGnetForTransition(input: {
  bookingId: string; bookingSource: string | null; status: string; amountEur: unknown; logTag: string
  kind?: 'status' | 'update'   // 'update' replaces `force`: driver change / agreed-price change
}): Promise<void>               // plan -> drain; never throws
export async function drainGnetPushes(bookingId: string, opts: { source: 'after' | 'retry' | 'manual'; deps?: EngineDeps }): Promise<DrainResult>
```
Callers keep today's signature; `force: true` call sites (partner-price, assign reassign) become `kind: 'update'`.

### Close-trip route shape (new, follows the `partner-price` route conventions)
```ts
// app/api/admin/bookings/[id]/gnet-close/route.ts  (guard order: size -> auth 401/403 -> uuid 400 -> JSON 400 -> zod 422)
const schema = z.object({
  total_eur: z.number().positive().max(100_000)
    .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, { message: 'At most two decimals' }),
}).strict()
// 422 unless bookings.status === 'completed' and COMPLETE delivered and exchange open; stores gnet_bookings.closed_total_eur,
// writes a booking_edit_audit_log row (field 'gnet_close_total_eur'), then plans CLOSE with extras {total_eur}.
```
Both the amount cap and two-decimal refine are copied from the existing partner-price schema [VERIFIED: app/api/admin/bookings/[id]/partner-price/route.ts `.max(100_000)` and the two-decimal `.refine`].

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| One `last_push_status` per booking, claim by inequality | Per-code ledger + rank rule + per-booking row lock | This phase | Fixes reorder, lost-failed-code, once-only |
| CLOSE auto-sent inside the COMPLETE call | Separate office "Close trip" action | D-13 | Phase 98 builds charge lines on the same action |
| `totalAmount` only | `totalAmount` + `fees[]` with `currency: 'EUR'` | D-18 | Unambiguous currency using the only documented field |
| GNet auth via Gateway account | Core login `legacy` token fallback | Phase 87/95 | A refusal of both is what raises the sign-in alert |

**Deprecated/outdated:** the code comment in `lib/gnet-push.ts` that a failed push is "never surfaced to the admin" and "at-most-once per status across a crash" [VERIFIED: lib/gnet-push.ts:80-100]; both reverse in this phase (crash window becomes at-least-once via the watchdog, which can in a rare crash repeat one code).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | GNet relays `providerNote` of a REJECT to the sender (docs define the field as "Free-form notes from the provider on this trip" but name no REJECT reason field) | Pattern 5, STAT-09 | Reason may not reach the partner; ask support@grdd.net, check with a Connect-sent test trip |
| A2 | A one-line `fees` array with `currency: 'EUR'` on CONFIRMED..COMPLETE is accepted and does not disturb FI-12/FI-15 | Pattern 5 | Robot could flag charges before CLOSE; fallback is `totalAmount` only on non-CLOSE codes with the fee line on CONFIRMED and CLOSE only |
| A3 | A repeated current code with a new `chauffeur` block is how the robot's FI-16 expects a driver change (docs: "Call this endpoint whenever there is a change in Status, Driver Info, Vehicle Info, Charge line items, or Total") | Pattern 2(f), D-08 | If GNet treats a repeated code as a protocol error the update fails (400) and shows as failed push |
| A4 | Back-filled codes sent sequentially with ~1 s gap pass FI-9/FI-10 and are seen in order by the sender | Pitfall 2 | Robot sees out-of-order callbacks; increase gap or accept as warning |
| A5 | NO_SHOW from ON_LOCATION is accepted by GNet (documented code; the robot's listed cases do not exercise it) | D-16 | Rejection shows as a failed push; no CLOSE follows by decision |
| A6 | GNet answers a refused provider CANCEL (assigned+) with a 4xx and an explanatory body (HTTP form not documented) | C2, Q1 | Failure classification may need adjusting after a live probe |
| A7 | `MANAGER_EMAIL`, `QSTASH_*`, `RESEND_API_KEY`, `NEXT_PUBLIC_SITE_URL` are set in Vercel production (the `gnet.price` job and the new-partner alert already depend on them) | Environment | Alert or retry silently skipped; the publish helper logs `code=no_site_url` |
| A8 | One drain of up to seven back-filled codes (about 7 x (token + call) + 6 s gaps) fits the `after()` budget of the calling route | Pattern 2 | Remaining codes are finished by the watchdog (self-healing), so the cost is latency not loss |
| A9 | QStash message volume (one watchdog publish per plan, plus retries) stays inside the plan quota at GNet volumes (25 rows total today) | Pattern 3 | If quota binds, enqueue the watchdog only on failure and rely on `Send again` |
| A10 | The 300-char GNet error excerpt kept by `readErrorDetail` carries no credential or personal data | Pitfall 10 | Leaks into admin UI/mail; clamp to 200 and strip |

## Open Questions (RESOLVED)

Resolution status (2026-12-18, after the owner's answers and planning): Q1, Q2, Q3 and Q6 are RESOLVED by owner decisions D-19, D-20, D-21 and D-22 (97-CONTEXT.md). Q7 is RESOLVED by plan 97-09 (Decline reservation replaces Cancel Booking for a pending partner booking; plan 97-05 adds the same hint to the cancel dialog). Q4 and Q5 cannot be settled from the docs: they are ACCEPTED RISKS, settled by the owner-run robot pass in the 97-03 post-deploy checklist (Q5 also by a question to support@grdd.net, flagged in 97-08).

1. **RESOLVED (D-19): Cancel after ASSIGNED is refused by GNet (C2).** The office may cancel locally; CANCEL is sent; a GNet refusal is shown as a red marker with a plain message and is not retried automatically (plans 97-04, 97-05, 97-09, 97-10). The HTTP form of the refusal (A6) is checked by the owner-run probe in the 97-03 checklist.
   - What we know: docs say provider-side CANCEL/REJECT only works at BOOKING_REQUEST/CONFIRMED; the admin cancel dialog sends nothing today (C1).
   - What's unclear: the HTTP answer on refusal, and what the office should be allowed to do for an assigned+ partner trip (block local cancel with "ask the partner", or cancel locally and show "GNet refused").
   - Recommendation: allow the local cancel (never strand a driver), push CANCEL, classify a 4xx on CANCEL as "refused by GNet" (no automatic retry, red marker, plain message "GNet refused the cancel; ask the partner to cancel"), and ask the owner to confirm. A live owner-run probe on a `gnettest` trip settles A6.
2. **RESOLVED (D-20): "5 attempts, one minute apart" (D-10).** The owner chose the first attempt plus 5 automatic retries (plans 97-01, 97-04, 97-06). Original question: initial attempt plus 5 retries, or 5 attempts in total? Recommendation: initial + 5 retries (one constant to flip).
3. **RESOLVED (D-21): "Changing the agreed price re-sends CONFIRMED".** The furthest code GNet already has is repeated with the new price; on a completed trip the price is stored only (plans 97-01, 97-04, 97-07). Original note: Re-sending the literal CONFIRMED after ASSIGNED looks backwards to the robot. Recommendation: the price change is an `update` row repeating the furthest delivered code (which equals CONFIRMED while the trip is only confirmed). Confirm this reading with the owner; on `completed` store-only.
4. **ACCEPTED RISK, settled by the owner-run robot pass (97-03 checklist): Does the robot accept a burst of back-filled codes (D-06)?** Plans send back-filled codes one at a time with a 1-second gap (GNET_PUSH_SEND_GAP_MS, one constant to raise). Original note: Cannot be settled from docs. Plan an owner-run robot pass that jumps steps (and keep the gap constant easy to raise).
5. **ACCEPTED RISK, settled by the owner-run robot pass (97-03 checklist) and a question to support@grdd.net: REJECT reason field.** Plans carry the reason in `providerNote` (97-02) and send REJECT through the same transaction-id endpoint as every other code; flagged in 97-08. Original note: `providerNote` is the only documented free-text carrier. Ask GNet support whether it is relayed on REJECT, and whether `ByTransactionId` is acceptable for REJECT (docs show `ByResNo` for it).
6. **RESOLVED (D-22): Close total persistence.** The confirmed total is stored in `gnet_bookings.closed_total_eur`; `agreed_amount_eur` is not overwritten (plans 97-01, 97-08). Original note: Recommendation: store the confirmed total in `gnet_bookings.closed_total_eur` and leave `agreed_amount_eur` as the agreed price (audit via `booking_edit_audit_log`); Phase 98 line items sum to it. Updating `agreed_amount_eur` would also overwrite the figure the price job and the CONFIRMED gate read.
7. **RESOLVED (plan 97-09, D-01): Pending partner booking cancelled instead of declined.** A pending partner booking offers Decline reservation in place of Cancel Booking and the status select offers no Cancelled for it; the cancel dialog says to use Decline (97-05). Original note: Recommendation: the cancel dialog for a `pending` partner booking offers Decline instead (so a reason always goes out).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node.js | tests, build | yes | v24.14.1 | none needed |
| npm | `npm ci` in the worktree | yes | 11.11.0 | none needed |
| `node_modules` in the worktree | vitest, tsc | no (worktree has none) | n/a | orchestrator runs `npm ci` once (executors cannot, per project memory) |
| Supabase MCP (apply migration 111, rolled-back smoke) | live apply | orchestrator only | n/a | executors write the SQL file and the smoke script only |
| QStash / Resend / `MANAGER_EMAIL` env | retry carrier, alerts | assumed set in prod [ASSUMED A7] | n/a | publish helper logs and the daily sweep re-arms; alert helper returns silently without `MANAGER_EMAIL` |
| GNet live API | acceptance | owner-run scripts only | n/a | unit tests with fetch doubles; robot rehearsal by the owner |

**Missing dependencies with no fallback:** none for planning. **With fallback:** `node_modules` (orchestrator installs).

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest ^4.1.1 (jsdom default; `// @vitest-environment node` per file for pure, route, migration tests) [VERIFIED: package.json:84; Phase 96 VALIDATION.md] |
| Config file | `vitest.config.ts` (setup `tests/setup.ts`, alias `@` -> repo root) |
| Quick run command | `npx vitest run tests/<file>` (never `vitest related`, it crashes here) |
| Full suite command | `npx vitest run` (~90 s per CLAUDE.md; Phase 96 notes it ran ~8 min under load, so executors run related files only) |
| Type check | `npx tsc --noEmit` (baseline 8 old errors in `tests/` only per CLAUDE.md) |

### Phase Requirements -> Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| STAT-01 | Chain order, rank rule, no earlier/duplicate code; concurrent reorder (two plans racing, claim returns head only); back-fill with gap; terminal codes skip back-fill | unit (ledger double) | `npx vitest run tests/gnet-push-engine.test.ts` | ❌ Wave 0 (replaces claim-filter cases of `tests/gnet-push.test.ts`) |
| STAT-01 | Migration text contract: unique `(booking_id, code)`, `FOR UPDATE`, claim returns one head row, REVOKE/GRANT, backfill rules | migration text | `npx vitest run tests/migration-111.test.ts` | ❌ Wave 0 |
| STAT-01 / D-05 / D-07 | Step back sends nothing; double click sends one request | unit | `npx vitest run tests/gnet-push-engine.test.ts` | ❌ Wave 0 |
| STAT-02 | After CANCEL/REJECT/NO_SHOW/CLOSE delivered nothing more (price PATCH, reassign, driver replay, status service) | unit + route | `npx vitest run tests/gnet-push-engine.test.ts tests/admin-partner-price.test.ts tests/driver-trip-step.test.ts` | ❌ Wave 0 / ✅ extend |
| STAT-02 | Admin cancel orchestrator pushes CANCEL for a partner booking (C1 regression) | unit | `npx vitest run tests/payments-cancel.test.ts` | ✅ extend |
| STAT-02 | Farm In partner CANCEL stamps the exchange closed | route | `npx vitest run tests/gnet-farmin.test.ts` | ✅ extend |
| STAT-03 / D-18 | Every price-bearing body has `totalAmount` + one `fees` line `currency: 'EUR'` equal to total; CANCEL/NO_SHOW/REJECT carry none | unit | `npx vitest run tests/gnet-client.test.ts` | ✅ extend |
| STAT-09 | Decline route: guard order 401/403/400/422, only `pending`, atomic marker + cancelled + REJECT row, plain-text note, preset phrase + comment, final | route | `npx vitest run tests/admin-gnet-decline.test.ts` | ❌ Wave 0 |
| STAT-09 | REJECT body: `status:'REJECT'`, `providerNote`, no price | unit | `npx vitest run tests/gnet-client.test.ts` | ✅ extend |
| STAT-10 | Failure recorded per code; retry cadence flat 60 s, max 5, exhaustion emails once, no email on a single failure | unit (deliver handler with doubles) | `npx vitest run tests/gnet-push-deliver.test.ts` | ❌ Wave 0 |
| STAT-10 | Sign-in failure alert at once, throttled to one per hour | unit | `npx vitest run tests/gnet-push-alert.test.ts` | ❌ Wave 0 |
| STAT-10 | Manual re-send: only undelivered codes, in order, never a delivered one; resets budget | route | `npx vitest run tests/admin-gnet-resend.test.ts` | ❌ Wave 0 |
| D-13/D-14 | COMPLETE sends no CLOSE; Close-trip route validates total, stores `closed_total_eur`, sends one line = total | route + unit | `npx vitest run tests/admin-gnet-close.test.ts tests/gnet-push-engine.test.ts` | ❌ Wave 0 |
| D-08 | Re-assign at assigned/en_route/on_location/on_board updates `driver_id` and plans an `update` row; none after terminal | route | `npx vitest run tests/admin-assign-gnet.test.ts` | ❌ Wave 0 (or extend `tests/admin-assignment.test.ts` ✅) |
| D-09/D-15/D-17/D-03 | Read model + markers (failed, awaiting close, closed line, "Partner has X, we show Y", Declined by us) | component | `npx vitest run tests/gnet-push-status-block.test.tsx` | ❌ Wave 0 |
| Outbox | `gnet.push` key parse/build, label, VPS guard allowlist | unit | `npx vitest run tests/outbox.test.ts tests/infra-vps-isolation-guard.test.ts` | ✅ extend |
| Live | Rolled-back smoke of 111 (plan/claim/record, decline, backfill) | SQL via Supabase MCP, orchestrator | `97-NN-smoke-111.sql` ends in `RAISE EXCEPTION 'SMOKE_OK_111'` | ❌ Wave 0 (convention from 96-19-smoke-110.sql) |

### Sampling Rate
- **Per task commit:** the focused test file(s) of the task + `npx tsc --noEmit`
- **Per wave merge:** `npx vitest run tests/gnet-*.test.ts tests/admin-gnet-*.test.ts tests/outbox*.test.ts tests/migration-111.test.ts tests/infra-vps-isolation-guard.test.ts tests/payments-cancel.test.ts tests/driver-trip-step.test.ts`
- **Phase gate:** full suite green (orchestrator, compare failures to a base worktree; known base failures are listed in project memory), then the live smoke, then the owner-run robot pass (FI-9, FI-10, FI-11, FI-12, FI-18, FI-24, plus a step-skip and a decline scenario)

### Wave 0 Gaps
- [ ] `tests/helpers/gnet-ledger-double.ts` - in-memory plan/claim/record so engine, deliver and route tests share one faithful model
- [ ] `tests/gnet-push-engine.test.ts`, `tests/gnet-push-deliver.test.ts`, `tests/gnet-push-alert.test.ts`
- [ ] `tests/admin-gnet-decline.test.ts`, `tests/admin-gnet-close.test.ts`, `tests/admin-gnet-resend.test.ts`
- [ ] `tests/migration-111.test.ts` (use `tests/helpers/latest-migration.ts` helpers, comment-stripped text contract)
- [ ] `tests/gnet-push-status-block.test.tsx`
- [ ] Rewrite the claim-filter cases of `tests/gnet-push.test.ts` and the mock shapes in `tests/gnet-status-push.test.ts`
- [ ] Smoke script `97-NN-smoke-111.sql` (no real personal data: `Smoke`/`example.invalid`; phone shapes `+999...` per project memory)

## Security Domain

`security_enforcement` is not set to false in `.planning/config.json` (key absent), so this section applies. The roadmap marks the phase not security-relevant (no new public surface); the three new admin routes and the dispatcher branch are internal.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes (admin routes; GNet sign-in) | `getAdminUser()` 401/403; GNet credentials only from env, never logged; token never in `last_error` (`describeToken` prints shape only [VERIFIED: lib/gnet-client.ts:162-167]) |
| V3 Session Management | no change | existing admin session |
| V4 Access Control | yes | all new routes admin-only; ledger RPCs `REVOKE EXECUTE FROM PUBLIC, anon, authenticated`, `GRANT ... TO service_role` |
| V5 Input Validation | yes | strict zod: decline `reason` enum + comment max 300 trimmed single-line, close `total_eur` positive, <= 2 decimals, <= 100 000; uuid ids; `enforceMaxBody` |
| V6 Cryptography | no | none added |
| V7/V8 Error handling & data protection | yes | clamp stored/rendered GNet error text, plain text only, no personal data in logs or ledger |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| CSRF on admin POST routes | Tampering | middleware strict Origin check under `/api/admin` (existing) |
| Stored XSS via decline comment or GNet error text rendered in admin | Tampering / Elevation | React text rendering only, plain-text columns with CHECK length, no HTML in alert mails |
| Mail header/body injection via error text | Tampering | strip CR/LF (`oneLine` helper pattern) before subject/body |
| Duplicate or out-of-order send under concurrency | Repudiation / Tampering | row lock + unique index + claim head-only |
| Replay of manual re-send / double click on Close | Tampering | server-side idempotency: the ledger refuses a second CLOSE; button disables in-flight (`inFlight` ref pattern in `CompleteTripDialog`) |
| Token or credential leakage into `last_push_error`, outbox or mail | Information disclosure | store only status code + clamped body excerpt; never the token header or env values |

## Sources

### Primary (HIGH confidence)
- Repo files opened this session: `lib/gnet-push.ts`, `lib/gnet-client.ts`, `lib/gnet-token.ts`, `lib/gnet-price-deliver.ts`, `lib/gnet-booking-info.ts`, `lib/outbox.ts`, `lib/outbox-backoff.ts`, `lib/outbox-store.ts`, `lib/dispatch-outcomes.ts`, `lib/lead-sync.ts` (dispatch branch), `lib/booking-status-service.ts`, `lib/booking-transitions.ts`, `lib/booking-status.ts`, `lib/driver-trip-step.ts`, `lib/payments/cancel.ts` (partner branch), `lib/no-show.ts`, `lib/email.ts` (alert), `app/api/admin/bookings/[id]/assign/route.ts`, `.../partner-price/route.ts`, `.../no-show/route.ts`, `app/api/admin/bookings/route.ts` (cancel gate), `app/api/gnet/farmin/route.ts` (cancel branch), `app/api/integrations/dispatch/route.ts`, `app/api/cron/outbox-sweep/route.ts`, `vercel.json`, `supabase/migrations/039, 064, 068, 084, 103, 105, 107, 108`, `tests/infra-vps-isolation-guard.test.ts`, `tests/gnet-push.test.ts`, `components/admin/CancelBookingDialog.tsx`, `.planning/REQUIREMENTS.md`, `.planning/ROADMAP.md`, `.planning/phases/97-*/97-CONTEXT.md`, Phase 95/96 VALIDATION and LIVE-APPLY files.
- GNet docs fetched this session: docs.grdd.dev `platform-api/openapi.json` (ProviderStatusUpdate, Fee, Chauffeur, Vehicle), `platform-api/provider-updates/update-by-transaction-id.md`, `update-by-resno.md`, `platform-api/reference/status-codes.md`, `platform-api/reference/object-model.md`, `platform-api/receiving-reservations.md`, `gnet-platform/certification.md`, `gnet-platform/integration-faq.md`, `llms.txt`.

### Secondary (MEDIUM confidence)
- docs.grdd.dev `gnet-platform/quick-start` and `platform-api/reference/webhook-callbacks.md` (summarised by the fetch tool; cross-checked against the OpenAPI schema above).

### Tertiary (LOW confidence)
- None used as a basis for a recommendation. The published status-code list `griddtechnologies.com/gnet-status-codes` (linked from the docs) was not fetched; the docs page above is used instead.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH - nothing new, all reused modules were opened
- Architecture: HIGH for the ledger/RPC/outbox mechanics (modelled on opened migrations 064/084/105); MEDIUM for GNet-side behaviour of back-fill bursts, repeated codes and REJECT notes (Assumptions A1-A5)
- Pitfalls: HIGH for repo-side (read in code), MEDIUM for GNet-side

**Research date:** 2026-12-18
**Valid until:** 2027-01-17 (GNet docs are versioned `V1` and the Phase 102 certification run may refine robot semantics; re-check FI wording if the robot report changes)
