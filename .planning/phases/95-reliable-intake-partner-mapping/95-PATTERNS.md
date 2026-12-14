# Phase 95: Reliable Intake & Partner Mapping - Pattern Map

**Mapped:** 2026-12-14
**Files analyzed:** 27 new/modified
**Analogs found:** 25 / 27 (all analog paths are git-tracked; verified for the ones named below)
**Worktree:** `/Users/romanustyugov/Desktop/Prestigo-wt-phase95` (latest migration on disk: `103_gnet_agreed_amount.sql`, so next is 104)

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `supabase/migrations/104_gnet_partners_vehicle_types.sql` | migration | CRUD + seed + backfill | `supabase/migrations/103_gnet_agreed_amount.sql` + `039_gnet_bookings.sql` (RLS/REVOKE) | role-match |
| `supabase/migrations/105_gnet_intake.sql` (RPCs `gnet_intake_new`, `gnet_find_booking`) | migration (SECURITY DEFINER RPC) | request-response, advisory lock | `supabase/migrations/064_integration_outbox.sql` (`outbox_claim`, `outbox_enqueue`, REVOKE/GRANT) | exact (pattern) |
| `supabase/migrations/106_*`, `107_*` (content + fleet/log/is_test) | migration | CRUD | `089_stops_landing_extra_charges.sql` (`booking_stops`, additive header) | role-match |
| `supabase/migrations/10x-smoke.sql` (rolled-back) | smoke SQL | batch | `.planning/quick/quote-send-tbc-099-smoke.sql` | exact |
| `tests/gnet-intake-migration.test.ts` | test (migration text) | transform | `tests/helpers/latest-migration.ts` consumers (e.g. grep `latestFunctionBody` in `tests/`) | exact |
| `app/api/gnet/farmin/route.ts` (modify: slim) | route | request-response | itself, lines 520-650 (the code being replaced) | exact |
| `lib/gnet-intake.ts` | service | request-response | `app/api/gnet/farmin/route.ts` helpers + `lib/outbox.ts` `enqueueOutboxEvent` (rpc wrapper, never throws) | role-match |
| `lib/gnet-pickup-timezone.ts` | utility (pure) | transform | `pragueNow()` in `app/api/gnet/farmin/route.ts`; 95-RESEARCH Pattern 3 | role-match |
| `lib/data/airport-timezones.ts` + `scripts/gen-airport-timezones.mjs` | generated data / script | batch | none (see No Analog) | none |
| `lib/gnet-geo.ts` | service | request-response (external API) | Google Routes block inside `app/api/gnet/farmin/route.ts` (move + add timeout) | exact |
| `lib/gnet-vehicle-types.ts` | service | CRUD read | `lib/gnet-vehicle-map.ts` (shape of `mapGnetVehicle`) | exact |
| `lib/gnet-price-deliver.ts` | service (outbox handler) | event-driven | `lib/noshow-alert.ts` `deliverNoShowAlert` (store + skip/retry result) | exact |
| `lib/outbox.ts` (modify: `gnet.price`) | utility | event-driven | itself (`ALERT_CUSTOM_TOUR_KEY`, `customTourAlertKey`, `SYNC_KEY` tag) | exact |
| `lib/lead-sync.ts` (modify: dispatch branch) | service | event-driven | itself, `alert.no_show` branch lines 208-219 | exact |
| `lib/outbox-labels.ts` (modify) | utility | transform | itself, `alert.*` cases | exact |
| `lib/email.ts` (add `sendGnetNewPartnerAlert`) | service | request-response | `sendNoShowRequestAlert` lines 804-855 | exact |
| `lib/booking-status-service.ts` (D-16 gate, code `price_required`) | service | request-response | itself lines 108-130, `advanceResultToResponse` 331-345 | exact |
| `app/api/admin/gnet/partners/route.ts`, `[id]/route.ts` | route | CRUD | `app/api/admin/bookings/[id]/partner-price/route.ts` (+ `app/api/admin/zones/route.ts` list GET) | exact |
| `app/api/admin/gnet/vehicle-types/route.ts`, `[type]/route.ts` | route | CRUD | same as above | exact |
| `app/(internal)/admin/(dashboard)/gnet/layout.tsx`, `partners/page.tsx`, `vehicle-types/page.tsx` | component (page + tabs) | CRUD | `app/(internal)/admin/(dashboard)/zones/page.tsx` (thin server page) + a client component fetching `/api/admin/*` (see `components/admin/ZoneMap`, `Modal`) | role-match |
| `components/admin/GnetPartnersPanel.tsx`, `GnetVehicleTypesPanel.tsx` | component (client) | CRUD | `components/admin/ZoneMap.tsx` / drivers page client (fetch + `Modal`) | role-match |
| `components/admin/AdminSidebar.tsx` (modify: add "GNet") | component | n/a | itself, `navItems` lines 37-52 | exact |
| `components/admin/BookingsTable.tsx`, `TripEditPanel.tsx`, `dispatch/BoardCard.tsx` (modify: Requested/Dispatched, partner + new badge, price marker) | component | request-response | `BookingsTable.tsx` gnet badge lines 280-295 | exact |
| `tests/gnet-farmin.test.ts` (rewrite mocks: add `rpc`) | test | request-response | itself lines 1-50 | exact |
| `tests/gnet-pickup-timezone.test.ts`, `gnet-price-deliver.test.ts`, `gnet-vehicle-types.test.ts`, `admin-gnet-*.test.ts` | test | transform / CRUD | `tests/gnet-farmin.test.ts`, `tests/booking-status-service.test.ts` (vi.hoisted) | role-match |
| `lib/gnet-vehicle-map.ts` (retire; rows to test fixture) | utility | transform | n/a | n/a |

## Pattern Assignments

### `supabase/migrations/105_gnet_intake.sql` (SECURITY DEFINER RPC, advisory lock)

**Analog:** `supabase/migrations/064_integration_outbox.sql`

Advisory-lock + definer header (lines 128-137) and grants (237-244):
```sql
CREATE OR REPLACE FUNCTION public.outbox_claim(p_key text, p_lease_seconds integer)
RETURNS SETOF public.integration_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
...
REVOKE EXECUTE ON FUNCTION public.outbox_claim(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outbox_claim(text, integer) TO service_role;
```
Lock call: `PERFORM pg_advisory_xact_lock(hashtextextended(v_type || ':' || v_id::text, 0));` (use `'gnet:farmin:' || p_transaction_id`). Call `public.outbox_enqueue('gnet.price','booking',v_booking_id,'gnet.price:'||v_booking_id::text, now())` from inside the RPC (signature `outbox_enqueue(text,text,uuid,text,timestamptz)`).
Full function skeleton is in 95-RESEARCH.md Pattern 1; copy it. List `bookings` columns explicitly (no `jsonb_populate_record`); the insert column list must match `bookingsRow` in `app/api/gnet/farmin/route.ts` lines 543-567 (booking_source `'gnet'`, status `'pending'`, `amount_eur` NULL, `amount_czk` 0, never `pickup_utc`).
Always re-REVOKE after any DROP+CREATE. RLS-on + deny policies + `REVOKE ALL ... FROM anon, authenticated` per `039_gnet_bookings.sql` for new tables. TEXT + CHECK, never ENUM.

### `supabase/migrations/104_*` / additive `gnet_bookings` columns

**Analog:** `supabase/migrations/103_gnet_agreed_amount.sql`
```sql
ALTER TABLE public.gnet_bookings
  ADD COLUMN IF NOT EXISTS agreed_amount_eur numeric(10,2)
  CHECK (agreed_amount_eur IS NULL OR agreed_amount_eur > 0);
```
Header comment style: one-paragraph purpose + "NULL = ..." semantics. Every new column nullable or defaulted so old route keeps working (089 header pattern). Seed the 12 vehicle rows from `lib/gnet-vehicle-map.ts` lines 18-36 (`is_exact` true only for SEDAN, SEDAN_LUX, VAN_MINI_LUXURY).

### `app/api/gnet/farmin/route.ts` (route, request-response)

**Analog:** itself. Replace lines 541-650 (insert, upsert, three `bookings.delete()` cleanups, duplicate lookup) with: replay lookup, mapping lookup, tz past check, one `supabase.rpc('gnet_intake_new', {...})`, then `after()` for publish and email. Keep reply shape:
```ts
return Response.json(
  { success: true, reservationId: insertedBooking.booking_reference, totalAmount: UNPRICED, transactionId: parsed.data.transactionId },
  { status: 200 },
)
```
Keep `businessFailure(msg)` (HTTP 200 `success:false`), Basic Auth `timingSafeEqual`, `enforceMaxBody`. Remove the `Distance calculation failed` refusal for NEW and the pre-branch Google call (UPDATE too). Fix `locationType === 'airport'` (line ~415-417) with a lowercase helper. Add `.max(100)` + no-CRLF regex on `account.accountNumber/accountName` in the zod schema.

### `lib/outbox.ts` (add `gnet.price`)

**Analog:** itself. Mirror the custom-tour entries:
```ts
| 'alert.custom_tour'   // add | 'gnet.price' to OutboxEventType
const ALERT_CUSTOM_TOUR_KEY = new RegExp(`^alert\\.custom_tour:(${UUID})$`)
export function customTourAlertKey(inquiryId: string): string { return `alert.custom_tour:${inquiryId}` }
m = ALERT_CUSTOM_TOUR_KEY.exec(key)
if (m) return { eventType: 'alert.custom_tour', aggregateId: m[1], leadStatus: null }
```
For the re-price key use the `SYNC_KEY`-style tag form (`^gnet\.price:(UUID)(?::(u\d{9,12}))?$`, return `tag`). Publish with existing `dispatchAfterResponse(key)` (lines ~198-206, swallows no-request-scope) or `publishAfterResponse`. The single TS write path is `enqueueOutboxEvent` (rpc `outbox_enqueue`); inside the intake RPC enqueue in SQL instead.

### `lib/lead-sync.ts` (dispatch branch) and `lib/outbox-labels.ts`

**Analog:** `lib/lead-sync.ts` lines 208-219:
```ts
if (row.event_type === 'alert.no_show') {
  if (!d.chatwootConfig || !d.chatwoot) return breaker(row, 'chatwoot_unconfigured', d)
  try { return await deliverNoShowAlert(row, d, d.noShowAlert) }
  catch (err) { return handleFailure(row, err, d) }
}
```
Add a `gnet.price` branch BEFORE the `if (!d.crm || !d.config) return breaker(...)` gate (line ~243), with no CRM/Chatwoot gate (Supabase + Google only). Labels: add `case 'gnet.price': return 'GNet price'` in `lib/outbox-labels.ts` next to `alert.*` cases (default returns the raw type).

### `lib/gnet-price-deliver.ts` (outbox handler)

**Analog:** `lib/noshow-alert.ts` lines 137-175 (`deliverNoShowAlert` wraps `run`, logs `key= outcome= code=` payload-free; `store.load` returns null -> `skip(row, d, 'booking_gone')`; injectable `deps`/store for tests; parse tag from `parseOutboxKey(row.idempotency_key)`). Use `retryLater` while `row.attempts < 5`, then `store.complete(key,'failed','price_unavailable')` (do not use global `OUTBOX_MAX_ATTEMPTS`). Compare-and-set `UPDATE bookings ... WHERE id=$1 AND amount_eur IS NULL`; skip when cancelled or `agreed_amount_eur > 0`. Pricing: `getPricingConfig` + `computeOutboundLegTotal` as in the route today.

### `lib/email.ts` (`sendGnetNewPartnerAlert`)

**Analog:** `sendNoShowRequestAlert` lines 804-855:
```ts
const manager = process.env.MANAGER_EMAIL
if (!manager) return
...
try {
  const { error } = await getResend().emails.send({
    from: 'PRESTIGO System <bookings@rideprestigo.com>',
    to: [manager], replyTo: manager,
    subject: `No-show requested — ${data.bookingReference}`, text,
  })
  if (error) console.error('Resend no-show request alert error:', error)
} catch (err) { console.error('Resend no-show request alert exception:', err) /* Non-fatal */ }
```
Plain text, fixed subject, link `${base}/admin/gnet/partners` with `base = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com').trim()`. In the route import it lazily: `const { sendGnetNewPartnerAlert } = await import('@/lib/email')` inside `after()`, only when RPC returns `partner_created`.

### `lib/booking-status-service.ts` (D-16 gate)

**Analog:** itself. Insert after the `VALID_TRANSITIONS` check (lines 120-127) and before the RPC patch build; extend the result `code` union (line 81) with `'price_required'` and add to `advanceResultToResponse` (lines 331-345):
```ts
case 'invalid_transition':
  return NextResponse.json({ error: result.message }, { status: 422 })
// add:
case 'price_required':
  return NextResponse.json({ error: 'price_required' }, { status: 422 })
```
Gate body is in 95-RESEARCH "Code Examples"; check both `gnet_bookings.agreed_amount_eur > 0` and `bookings.amount_eur > 0`. Tests: extend `tests/booking-status-service.test.ts` and keep `tests/status-writers-gate.test.ts` green (status written only via `advance_booking_status`).

### `app/api/admin/gnet/**` (admin CRUD routes)

**Analog:** `app/api/admin/bookings/[id]/partner-price/route.ts`

Guard + order (lines 13-28, 54-75):
```ts
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'

async function guard(): Promise<{ userId: string | null } | NextResponse> {
  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return { userId: user?.id ?? null }
}
// PATCH: enforceMaxBody -> guard -> id safeParse (400) -> request.json() try/catch (400 'Invalid JSON')
//        -> schema.safeParse (422 { error:'Invalid payload', details: parsed.error.flatten() }) -> service client
```
Error mapping: DB read/update failure -> 500 `{ error: 'DB read failed' | 'DB update failed' }`; not found -> 404. Duplicate `account_number` -> 409 (catch Postgres `23505`). List GET: `app/api/admin/zones/route.ts` lines 25-39 (`.select('*').order(...)`, return `{ zones: data }`; use `{ partners }`, `{ vehicleTypes }`). Vehicle-type zod: `gnet_type` `^[A-Z0-9_]{1,50}$`, `vehicle_class` enum `business|first_class|business_van`. Audit write pattern (non-fatal log) at lines 110-119 if needed.

### `app/(internal)/admin/(dashboard)/gnet/**` and `components/admin/Gnet*Panel.tsx`

**Analog:** `app/(internal)/admin/(dashboard)/zones/page.tsx` (thin server page rendering a client component, h1 style with CSS vars `var(--font-cormorant)`, `var(--offwhite)`); client panel fetches `/api/admin/*` and uses `components/admin/Modal`. Theme tokens only (`var(--status-info-bg)` etc.), no hex literals, no euro literals. Render partner-supplied text as React text only. Follow 95-UI-SPEC.md for layout and copy.

### `components/admin/AdminSidebar.tsx`

**Analog:** itself lines 37-52: add `{ href: '/admin/gnet', label: 'GNet', icon: <lucide icon> }` to `navItems`; active check is `pathname.startsWith(item.href)` (line 210) so tabs under `/admin/gnet/*` stay active. Do not touch `/admin/accounts`.

### `components/admin/BookingsTable.tsx` / `TripEditPanel.tsx` / `BoardCard.tsx` (badges, Requested/Dispatched)

**Analog:** `BookingsTable.tsx` lines 280-295 (gnet badge):
```tsx
{row.original.booking_source === 'gnet' && (
  <span data-testid={`gnet-badge-${row.original.id}`}
    style={{ marginLeft: '8px', background: 'var(--status-info-bg)', color: 'var(--status-info-fg)',
      border: '1px solid var(--status-info-border)', fontSize: '11px', fontWeight: 500,
      textTransform: 'uppercase', letterSpacing: '0.08em', padding: '4px 8px', ...
```
Reuse this token set for "substitution", "new partner", "price not calculated" chips. Substitution rule (Research Pattern 6): `!(mapping_exact && booking.vehicle_class === mapped_vehicle_class)`. Show `amount_eur === null` as marker, never a zero amount.

### `tests/gnet-farmin.test.ts` (rewrite mocks)

**Analog:** itself lines 1-50. Keep the `vi.hoisted` + `vi.mock('@/lib/supabase', ...)` shape but change to `createSupabaseServiceClient: () => ({ from: mockSupabaseFrom, rpc: mockRpc })`; keep `vi.stubGlobal('fetch', mockFetch)` and the env setup (`GNET_WEBHOOK_KEY`, etc.); add a `next/server` `after` capture (see `afterCallbacks` array in `tests/booking-status-service.test.ts` lines 1-8). Mock `@/lib/outbox` publisher.

### Migration text tests

**Analog:** `tests/helpers/latest-migration.ts` (`loadMigration(name)` strips `--` comment lines; `latestFunctionBody(name)` returns the last `CREATE OR REPLACE FUNCTION public.<name>(` body). Use `// @vitest-environment node`; assert `pg_advisory_xact_lock` precedes the SELECT, REVOKE/GRANT present, explicit column list, no `pickup_utc`, 12 seed rows with 3 exact.

## Shared Patterns

### Business failure = HTTP 200 `success:false`
**Source:** `app/api/gnet/farmin/route.ts` (`businessFailure`). Apply to every refusal in the webhook (unknown vehicle type, past pickup, res_no conflict, QUOTE price timeout). Only auth/size failures are non-2xx.

### Admin route guard order
**Source:** `app/api/admin/bookings/[id]/partner-price/route.ts` lines 23-75. Apply to all `/api/admin/gnet/*`.

### SECURITY DEFINER hygiene
**Source:** `064_integration_outbox.sql` lines 237-244. `SET search_path = ''`, fully-qualified `public.` names, REVOKE FROM PUBLIC, anon, authenticated, GRANT to service_role; re-run after any DROP+CREATE.

### Never throw from side-channel helpers
**Source:** `lib/outbox.ts` `enqueueOutboxEvent` / `dispatchAfterResponse` and `sendNoShowRequestAlert`. Log codes/ids only, never names, phones, account names.

### Payload-free logging
**Source:** `lib/noshow-alert.ts` line 143 (`key=... outcome=... code=...`).

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| `lib/data/airport-timezones.ts`, `scripts/gen-airport-timezones.mjs` | generated data/script | batch | No generated static data tables exist. Use 95-RESEARCH Pattern 3 and generator notes (input `airport-timezone`, one-off, never a runtime dep). |
| `lib/gnet-pickup-timezone.ts` tz lookup | utility | transform | Only a Prague-only `pragueNow()` exists; generalise per 95-RESEARCH Pattern 3 (`@photostructure/tz-lookup`, `Intl.DateTimeFormat` with `hourCycle: 'h23'`, guard (0,0), NaN, out-of-range; never throws). |

## Metadata

**Analog search scope:** `app/api/gnet`, `app/api/admin`, `app/(internal)/admin`, `components/admin`, `lib/*outbox*`, `lib/lead-sync.ts`, `lib/noshow-alert.ts`, `lib/email.ts`, `lib/booking-status-service.ts`, `supabase/migrations`, `tests/`
**Files read:** ~14 (targeted ranges)
**Tracked-source check:** analogs are all under tracked app/lib/components/supabase/tests paths; no `.gsd/capabilities` mirrors referenced. (`git ls-files` confirmed for `lib/outbox.ts`, `zones/page.tsx`, `partner-price/route.ts`, `.planning/quick/*-smoke.sql`.)
**Pattern extraction date:** 2026-12-14
