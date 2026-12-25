# Phase 96: Reservation Content - Pattern Map

**Mapped:** 2026-12-16
**Files analyzed:** 36 (new + modified)
**Analogs found:** 34 / 36
**Scope searched:** app/api/gnet, app/api/admin/bookings, app/(internal)/driver, lib/, components/admin, supabase/migrations, tests/, scripts/. All analog paths verified git-tracked in this worktree (`git ls-files`); none are gitignored mirrors.

CONTEXT D-06 clarification applied: ALL driver emails (assignment, accepted, 24 h and 2 h reminders, cabinet offer) are in the file list.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `supabase/migrations/109_gnet_reservation_content_writers.sql` | migration (RPC + columns + erasure) | CRUD / transaction | `supabase/migrations/108_gnet_intake_review_fixes.sql` (+106 for tables, 096 for erasure body) | exact |
| `.planning/phases/96-.../96-0x-smoke-109.sql` | migration smoke | batch | `.planning/phases/95-reliable-intake-partner-mapping/95-02-smoke-106-107.sql` | exact |
| `lib/gnet-farmin-schema.ts` (moved zod) | utility / schema | transform | `app/api/gnet/farmin/route.ts` lines 30-111 | exact (move) |
| `lib/gnet-reservation-content.ts` | utility (pure mapper) | transform | `buildNotes` / `buildFlightNumber` in `app/api/gnet/farmin/route.ts:148-187` | role-match |
| `lib/reservation-display.ts` | utility (pure, client-safe) | transform | `lib/gnet-location.ts` (pure helpers) + `GnetBookingBits.gnetHasNoPrice` | role-match |
| `lib/reservation-content.ts` | service (server loader) | CRUD read | `lib/booking-stops.ts` (+ `lib/gnet-booking-info.ts` for attach) | exact |
| `app/api/gnet/farmin/route.ts` (mod) | route | request-response | itself | - |
| `lib/gnet-geo.ts` (mod) | service | request-response | itself | - |
| `lib/gnet-price-deliver.ts` (mod) | service (outbox job) | event-driven | itself | - |
| `lib/booking-stops.ts` (mod) | service | CRUD | itself | - |
| `lib/gnet-booking-info.ts` (mod/neighbour) | service | CRUD read | itself | - |
| `app/api/admin/bookings/[id]/notes/route.ts` (new) | route | request-response (PATCH) | `app/api/admin/bookings/[id]/partner-price/route.ts` | exact |
| `app/api/admin/bookings/route.ts`, `.../dispatch/route.ts` (mod) | route | request-response | `attachGnetInfo(await attachStops(...))` call at route.ts:327 | exact |
| `scripts/backfill-gnet-content.ts` | script | batch | `scripts/seed-route-prices.ts` (tsx, service client) + `infra/espocrm/backfill.mjs` (dry-run style) | role-match |
| `app/(internal)/driver/trip/[token]/TripScreenForToken.tsx` (mod) | server component loader | request-response | itself | - |
| `app/(internal)/driver/trip/[token]/TripScreen.tsx` (mod: `PassengerRow`) | component | request-response | itself, lines 907-960 | - |
| `app/(internal)/driver/trip/[token]/TripDetails.tsx` (mod) | component | request-response | itself, lines 22, 78, 183 | - |
| `app/(internal)/driver/response/page.tsx` (mod) | server component | request-response | itself, lines 144-147, 255-272 | - |
| `lib/driver-cabinet/rides.ts`, `offers.ts`, `ride-detail.ts` (mod) | service | CRUD read | themselves (`firstNameOf`) | - |
| `lib/email.ts` (mod: assignment, reminder, cabinet offer builders) | service (email) | event-driven | `driverTripDetailsRows` lines 2342-2368, `buildDriverReminderHtml` 3105+ | exact |
| `lib/driver-accept-email.ts` (mod) | service (email) | event-driven | itself, lines 56-124 | - |
| `lib/google-calendar.ts` (mod) | service | event-driven | `buildCalendarEvent` lines 143-187 | - |
| `components/admin/BookingDetailPanel.tsx` (mod) | component | request-response | itself (lines 285-337) | - |
| `components/admin/gnet/GnetBookingBits.tsx` (mod: passengers, parts, notes blocks) | component | request-response | `GnetVehicleLine`, `GnetPartnerValue` in same file | exact |
| `components/admin/TripRouteSection.tsx` (mod) | component | request-response | itself (lines 111, 117) | - |
| `components/admin/dispatch/BoardCard.tsx`, `BookingsTable.tsx` (mod) | component | request-response | themselves (BoardCard:331, BookingsTable:361,859) | - |
| `components/admin/bookingTypes.ts` (mod: optional fields) | model/type | - | itself (`gnet?: AdminBookingGnet`) | - |
| `tests/migration-109.test.ts` | test | text contract | `tests/gnet-data-model-migration.test.ts`, `tests/gnet-intake-migration.test.ts` | exact |
| `tests/gnet-reservation-content.test.ts`, `tests/reservation-display.test.ts`, `tests/reservation-content.test.ts` | test | unit | `tests/gnet-geo.test.ts`, `tests/gnet-booking-info.test.ts` | role-match |
| `tests/admin-booking-notes.test.ts` | test | route | `tests/admin-gnet-partners.test.ts` / partner-price route tests | role-match |
| `tests/backfill-gnet-content.test.ts` | test | unit | `tests/crm-backfill.test.ts` | role-match |
| existing tests to rewrite: `gnet-farmin`, `migration-096`, `driver-trip-screen`, `driver-cabinet-ride-detail`, `driver-trip`, email/cron tests | test | - | themselves | - |

No-analog: none fully; `gnet_write_content` (jsonb ordinality writer) has no existing RPC of this shape, copy the SQL conventions from 108 and the table limits from 106.

## Pattern Assignments

### `supabase/migrations/109_gnet_reservation_content_writers.sql` (migration, transaction)

**Analog:** `supabase/migrations/108_gnet_intake_review_fixes.sql` (same-signature `CREATE OR REPLACE`).

**Header and function skeleton** (108 lines 1-60):
```sql
CREATE OR REPLACE FUNCTION public.gnet_intake_new(
  p_transaction_id text, p_gnet_res_no text, p_booking_reference text, p_booking jsonb, p_raw_payload jsonb,
  p_account_number text, p_account_name text, p_requester_id text, p_requested_type text, p_mapped_class text,
  p_mapping_exact boolean, p_pickup_tz text, p_pickup_tz_source text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
...
  PERFORM pg_advisory_xact_lock(hashtextextended('gnet:farmin:' || p_transaction_id, 0));
```
Keep the 13-arg signature (content rides inside `p_booking->'content'`; a 14th arg creates an overload). Add only `IF p_booking ? 'content' THEN PERFORM public.gnet_write_content(v_booking_id, p_booking->'content'); END IF;` Keep all set-returning jsonb code in `gnet_write_content` (test forbids `jsonb_to_record*` in the intake body, `tests/gnet-intake-migration.test.ts:108-110`; body must never mention `pickup_utc`).

**Table limits to clamp to** (106 lines 24-36, 112-120): passengers `first/middle/last <=100`, `email <=200`, `phone <=50`, `position 1..50`; notes `body 1..2000`, `stop_position 1..20`, unique `(booking_id, scope, COALESCE(stop_position,0))`; CHECK `(scope='stop') = (stop_position IS NOT NULL)`.

**Writer-in-009 additions:** `visible_to_driver boolean NOT NULL DEFAULT false`, widen scope CHECK with `'other'` (DROP CONSTRAINT IF EXISTS `booking_notes_scope_check`, confirm live name first, assumption A4), `CHECK (scope <> 'affiliate' OR visible_to_driver = false)`, `bookings.booked_minutes`. After DROP+CREATE of any SECURITY DEFINER function repeat REVOKE FROM PUBLIC, anon, authenticated; GRANT service_role (108 trailing lines).

**Erasure:** full-copy the latest `erasure_anonymise_person` body (096, found via `latestFunctionBody` in `tests/helpers/latest-migration.ts`) and append DELETE of the three tables + NULL of the new `booking_stops` part columns. Do not copy from 091 (guard-bypass pattern is pinned by tests).

---

### `lib/reservation-content.ts` (service, server read loader)

**Analog:** `lib/booking-stops.ts`.

**Header/conventions** (lines 1-31): service client created inside each function, never at module load; logs carry booking ids and fixed codes only; ids chunked at 200.
```ts
import { createSupabaseServiceClient } from '@/lib/supabase'
const ID_CHUNK = 200
const STOP_COLUMNS = 'booking_id, position, address, lat, lng, wait_minutes, free_minutes, blocks, fee_per_block_eur, fee_eur'
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))
```
**Chunked read + group-by pattern** (lines 67-101): `for (let i...; i += ID_CHUNK) { .select(COLS).in('booking_id', chunk).order('position') ... Map<string, T[]> }`, throws a fixed-message Error on DB error.
**Safe variant for surfaces that must still render** (lines 113-120): `loadStopsSafe` returns `[]` and logs the id on failure; copy for the calendar/email loader.
**Attach variant (office audience):** `lib/gnet-booking-info.ts` lines 36-89: explicit column list, `rows.filter(booking_source==='gnet')`, on failure `return rows` unchanged, log `err.message` only. Do NOT add passenger columns to `GNET_INFO_SELECT` (comment on line 35, T-95-19); create a separate `attachReservationContent`.
**Isolation rule:** keep client-contact selects OUT of `lib/driver-cabinet/` (`tests/driver-cabinet-security.test.ts` scans those files for `client_phone`, `client_email`, `client_last_name`, `amount_`, `payment_`, `deposit`).

Driver audience: query `.eq('visible_to_driver', true).neq('scope','affiliate')`, serialise only `{scope, stopPosition, body}`, omit phones from the object unless `isPhoneWindowOpen(pickupMs, nowMs)`.

---

### `lib/reservation-display.ts` (pure helpers)

**Analog:** `components/admin/gnet/GnetBookingBits.tsx` lines 16-24 (`gnetHasNoPrice`, strict pure predicate) and `lib/gnet-location.ts`. Contents: `PHONE_LEAD_MS`, `isPhoneWindowOpen` (null fails closed), `isOverCapacity` using `VEHICLE_CONFIG` (`types/booking.ts:70-72`, 3/3/6), `formatBookedDuration`, placeholder detection (`GNet`, `Partner`, `unknown`, `@gnet.local`; domain constant at `lib/identity.ts:25`). Pickup instant via `pickupInstantMs` (`lib/prague-date.ts:61`), label via `formatPragueTime` (`lib/prague-calendar.ts`).

---

### `lib/gnet-reservation-content.ts` (pure mapper)

**Analog:** `buildNotes` / `buildFlightNumber` in `app/api/gnet/farmin/route.ts` lines 148-187 (this is what is replaced).

**Cleaning idiom to reuse and extend:**
```ts
const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
...
const flight = `${f?.airlineCode ?? ''}${f?.flightNumber ?? ''}`.replace(/[^A-Za-z0-9]/g, '')
return flight ? flight.slice(0, 20) : null
```
New mapper must also strip `\u0000`, keep newlines (not collapse), clamp to the migration limits, merge same-scope notes with `\n`, never emit empty `body`. Remove the account number and requested vehicle type from note text (D-09). Context map: AFFILIATE -> affiliate (never visible), DRIVER -> driver (visible), anything else/empty -> `other` (not visible, D-10). Stops keep array order; `free_minutes 0`.

---

### `app/api/gnet/farmin/route.ts` (route, request-response)

**Schema edits** (lines 30-111). Existing strict passenger schema to widen:
```ts
const NO_CRLF = /^[^\r\n]*$/
const GnetPassengerSchema = z.object({
  firstName:   z.string().max(100).regex(NO_CRLF).optional(),
  lastName:    z.string().max(100).regex(NO_CRLF).optional(),
  email:       z.string().email().max(200).regex(NO_CRLF).optional(),
  phoneNumber: z.string().max(30).regex(NO_CRLF).optional(),   // 31+ chars fails the whole payload today
})
```
Add `middleName`, `phones[]`, `commentsForDriver/Dispatcher`, `.passthrough()` (so `raw_payload` keeps every key), transform-clamp phone instead of rejecting. Zod is v4 (4.3.6). Location schema (lines 40-55) is already `.passthrough()`; `flightInfo` object should gain `.passthrough()`. Bound `namesignInstructions` and root `specialInstructions` (unbounded at lines 87-88).

**Hourly rounding to keep, plus store exact minutes** (lines 404-409):
```ts
const durationMin = Number(parsed.data.totalTripDuration)
const hours = isHourly ? Math.min(24, Math.max(1, Math.ceil((Number.isFinite(durationMin) && durationMin > 0 ? durationMin : 60) / 60))) : 0
```
**Error pattern** (lines 129-140): `businessFailure` (HTTP 200, `success:false`) vs `infraFailure` (503). A CHECK violation inside the RPC becomes a 503 retry loop, hence clamp everywhere.
**QUOTE** keeps the `QUOTE_WINDOW_MS`/`QUOTE_MIN_WAIT_MS` budget (lines 191-192) and the single Google call at line 231; pass `intermediates` there; unresolvable stop -> "Price not available right now".
First-passenger mapping (line ~439) remains for `client_*` (placeholders stay in storage, display is fixed in `reservation-display.ts`).

---

### `lib/gnet-geo.ts` (Google Routes with stops)

Extend `googleRoutesDistanceKm` (lines 56-103); body currently:
```ts
body: JSON.stringify({
  origin: toRoutesWaypoint(origin),
  destination: toRoutesWaypoint(destination),
  travelMode: 'DRIVE',
}),
```
Add `opts: { signal?, intermediates?: Waypoint[] }` and `...(opts.intermediates?.length ? { intermediates: opts.intermediates.map(toRoutesWaypoint) } : {})`. Keep field mask `routes.distanceMeters`, the `abortion()` race and the null-on-failure contract.

### `lib/gnet-price-deliver.ts` (outbox job)

Current waypoint/distance block (lines 236-247):
```ts
const origin = resolveWaypoint(ctx.pickup)
const destination = ctx.dropOff ? resolveWaypoint(ctx.dropOff) : null
if (!origin || (!isHourly && !destination)) return giveUp(row, d, store, 'no_waypoint')
...
distanceKm = await distanceKmFn(origin, destination, { signal: AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS) })
if (distanceKm === null) return retryOrGiveUp(row, d, store, 'google_failed')
```
Add `stops: GnetLocationLike[]` to `GnetPriceContext` (lines 33-48), resolve each stop with `resolveWaypoint`, any null -> `giveUp(..., 'no_waypoint')`. Hourly price ignores stops. `computeOutboundLegTotal` call unchanged (no waiting fee, D-13). Tests: extend `tests/gnet-geo.test.ts`, `tests/gnet-price-deliver.test.ts`.

---

### `lib/booking-stops.ts` (mod)

Extend `STOP_COLUMNS` (line 28-29) and `BookingStop` (lines 13-23) with an OPTIONAL `parts` object; keep the explicit field-by-field mapping (lines 83-93); never spread the row into driver props. `saveBookingStops` (lines 38-60) is the site-booking writer; the partner path writes through `gnet_write_content`, not here.

---

### `app/api/admin/bookings/[id]/notes/route.ts` (route, PATCH)

**Analog:** `app/api/admin/bookings/[id]/partner-price/route.ts` (exact). Guard order:
```ts
const bodyCheck = enforceMaxBody(request, 2_000); if (bodyCheck) return bodyCheck          // line 55
const auth = await guard(); if (auth instanceof NextResponse) return auth                   // 401/403 via getAdminUser
const id = idSchema.safeParse((await params).id) ... 400
try { body = await request.json() } catch { ... 400 }
const parsed = patchSchema.safeParse(body) ... 422 with details: parsed.error.flatten()
// booking.booking_source !== 'gnet' -> 422
```
guard helper (lines 23-28) and audit insert (lines 110-119) to copy:
```ts
const { error: auditError } = await supabase.from('booking_edit_audit_log').insert([
  { booking_id: id.data, field: 'partner_price_eur', old_value: ..., new_value: ..., operator_id: auth.userId },
])
if (auditError) console.error('[admin/partner-price.PATCH] audit insert failed:', auditError.message)
```
Use `field: 'note_visibility:<scope>'`; update with `.neq('scope','affiliate').neq('scope','name_sign')`.

---

### `app/api/admin/bookings/route.ts` and `bookings/dispatch/route.ts` (mod)

Line 327: `bookings = await attachGnetInfo(await attachStops(rpcRows))`. Chain `attachReservationContent` for `booking_source==='gnet'` rows; optional property on `AdminBooking` so fixtures keep compiling. Note existing GNet guard blocks trip-field edits (~line 783) and `stops_edit_unsupported` (466-477): add a regression test.

---

### `app/(internal)/driver/trip/[token]/TripScreenForToken.tsx` (single driver loader)

Current exits to change (lines 86-94, 241-247):
```ts
'client_first_name, client_last_name, client_phone, flight_number, flight_iata, special_requests, ' ...
passengerName: `${booking.client_first_name} ${booking.client_last_name}`.trim(),
passengerPhone: booking.client_phone || null,
clientNotes: booking.special_requests,
```
Remove `client_phone` and `special_requests` from `TRIP_SELECT` and `TripSheetBookingRow` (lines 24-67); add `booked_minutes`. Call `loadDriverReservationContent` after the `viewState` checks (same placement as `loadStopsSafe`, line 211, so invalid/reassigned links never reach the tables). Reuse `pickupInstantMs(record)` (line 226) and `currentTimeMs()` (line 107) for the gate; `viewState === 'ended'|'completed'` branches (168-185) already close the window end. Map stops explicitly (lines 212-218) and hide `wait` caption for partner stops. Test impact: `driver-trip-screen.test.tsx`, `driver-cabinet-ride-detail.test.tsx`, `driver-trip.test.ts` (add `vi.mock('@/lib/reservation-content')`).

### `TripScreen.tsx` `PassengerRow` (lines 907-960)

Becomes a list; reuse verbatim per phone:
```tsx
const dialable = phone ? phone.replace(/[^\d+]/g, '') : ''
<a href={`sms:${dialable}`} aria-label="Message passenger" data-driver-focus="" style={iconButtonStyle}><MessageSquare size={20} aria-hidden="true" /></a>
<a href={`tel:${dialable}`} aria-label="Call passenger" data-driver-focus="" style={iconButtonStyle}><Phone size={20} aria-hidden="true" /></a>
```
Props at lines 48 and 53 (`passengerPhone`, `clientNotes`) and usage at 747/758 change. Page already refreshes every 30 s (lines ~232-253), so no new timer for the gate. Styles use `var(--driver-fs-*)` and `var(--admin-text-muted)`; follow `96-UI-SPEC.md`.

### `TripDetails.tsx` (lines 22, 78, 183-185)

`clientNotes` block (`<p style={{ ...valueStyle, whiteSpace: 'pre-wrap' }}>{clientNotes}</p>`) becomes labelled note blocks (React text only, never HTML). Stops block `wait N min` / `no waiting` caption hidden for partner stops.

### `app/(internal)/driver/response/page.tsx` (lines 144-147, 255-272)

Select `...client_phone, amount_czk, special_requests` and render of Passenger/Phone/Notes: route through the same loader (phones gated, notes driver-visible only). Do not change the client price display in this phase.

---

### Driver emails (D-06, all five)

**Analog / edit points** (all in `lib/email.ts` plus `lib/driver-accept-email.ts`):
- `driverTripDetailsRows` (lines 2342-2368) shared by assignment (call ~2240) and accepted email (call ~2571). Delete rows `Passenger`, `Passenger Phone`, `Passengers`, `Luggage`, `Flight`, `Notes`; keep Pickup Date, route rows (`tripRouteRowsHtml(..., 'driver')`, stops and landing), From, To, `Your Fee`, reference. Every value stays through `escapeHtml`.
- `buildDriverReminderHtml` (line 3105; PASSENGER section ~3167-3185): drop the whole PASSENGER block (Name, Phone).
- `buildDriverCabinetOfferHtml` (line 2410): drop the `Passenger` first-name row.
- `lib/driver-accept-email.ts` lines 29-34, 62, 117-124: stop selecting `client_phone`, `special_requests`, `passengers`, names; remove the matching `DriverTripDetails` fields (`lib/email.ts` ~2319-2327 and `DriverAssignmentEmailData` ~2189-2191) and the call site in `app/api/admin/bookings/[id]/assign/route.ts`.
- Cron callers `reminder-24h`, `reminder-2h` (`ReminderEmailBooking` type) lose the fields too.
- Tests to update: `tests/driver-accept-email.test.ts`, `tests/driver-cabinet-assign-email.test.ts`, `tests/cron-reminder-24h.test.ts`, `tests/cron-reminder-2h.test.ts`; assert absence of name/phone/notes strings.

---

### `lib/google-calendar.ts` (D-07)

**Analog:** `buildCalendarEvent` lines 143-187. Existing lines to extend (office-only, full data):
```ts
b.client_phone ? `Phone: ${b.client_phone}` : null,
b.client_email ? `Email: ${b.client_email}` : null,
b.special_requests ? `\nClient notes: ${b.special_requests}` : null,
...(b.stops ?? []).map((s) => `Stop ${s.position}: ${s.address ?? 'pinned on the map'}${s.waitMinutes > 0 ? ` (wait ${s.waitMinutes} min)` : ''}`),
```
Add an optional `reservation` field on `CalendarBooking` (loaded by a `...Safe` loader like `loadStopsSafe`), emit `Passengers (N)`, `Name sign:`, `Trip note:`, `Pickup note:`, `Drop-off note:`, `Stop k note:`, `Driver note:`, `Affiliate note:`, `Other (CONTEXT):`, `Duration:` lines; plain text, no HTML. Summary line unchanged except client label via placeholder helper. Extend `tests/google-calendar-sync.test.ts`.

---

### Admin components

**`components/admin/gnet/GnetBookingBits.tsx`** (analog: its own `GnetVehicleLine`, lines 28-56): presentational, `data-testid` per booking id, text via React nodes, `wrapText = { overflowWrap: 'anywhere' }`, `mutedLabel` style, `BadgeShell family="amber" label="..."` for markers (use for "more passengers than seats"). Add `GnetPassengersBlock`, `GnetAddressParts` (disclosure), `GnetNotesBlock` (switch posting to the notes route).
**`BookingDetailPanel.tsx`**: insert next to Vehicle/Partner fields (lines 285-289); replace `Duration {booking.hours} hours` (line 303) with `formatBookedDuration`; line 337 `Notes` falls back to `special_requests` only for legacy rows.
**`TripRouteSection.tsx`** lines 111, 117: skip `Free waiting` and `Waiting at stops` for `booking_source==='gnet'`.
**`BoardCard.tsx:331`, `BookingsTable.tsx:361,859`**: replace `{client_first_name} {client_last_name}` with placeholder-aware lead passenger + `+N`; add the over-capacity badge.
**`bookingTypes.ts`**: add optional `passengers`, `booked_minutes`, `notes` (comment there says `select b.*` columns arrive free).
Tests: extend `tests/booking-detail-panel.test.tsx`, `tests/dispatch-board.test.tsx`, `tests/gnet-booking-vehicle-line.test.tsx`.

---

### `scripts/backfill-gnet-content.ts` (D-11)

**Analog:** `scripts/seed-route-prices.ts` (header comment says run with `npx tsx`, imports `createSupabaseServiceClient` from `../lib/supabase`, idempotent upsert) and `infra/espocrm/backfill.mjs` for dry-run/apply flags. Default dry-run, `--apply`, select GNet bookings with status NOT IN (`cancelled`,`completed`,`no_show`) (`lib/gnet-intake.ts` `CLOSED_BOOKING_STATUSES`) and no content rows, map `gnet_bookings.raw_payload` through `buildReservationContent`, call `gnet_write_content`, then `special_requests = NULL`, log touched ids. Never read `.env.local` from an agent; the owner/orchestrator runs it. Test with `tests/crm-backfill.test.ts` as the shape model.

---

### Tests for the migration (`tests/migration-109.test.ts`)

**Analog:** `tests/gnet-data-model-migration.test.ts` and `tests/helpers/latest-migration.ts` (`loadMigration`, `latestFunctionBody`, `latestCheckValues`; comment-stripped text, answers from the LAST definition). Pin `NOTE_SCOPES` to `latestCheckValues('booking_notes_scope_check','scope')`. `tests/migration-096.test.ts:108-114` asserts 096 is the live `erasure_anonymise_person`; change it to "superseded by 109" like its `quote_convert_to_bookings` test.

## Shared Patterns

### Service-role-only reads, deny-all tables
Source: `lib/booking-stops.ts` header (lines 4-11) and migration 106 RLS blocks. Apply to every loader/writer: service client created in-function, ids/codes in logs, no address/phone/name in logs.

### Admin guard order (401/403 -> 400 uuid -> 400 JSON -> 422 zod -> 422 not-gnet)
Source: `app/api/admin/bookings/[id]/partner-price/route.ts` lines 23-28, 54-92. Apply to the notes PATCH route.

### Business vs infra failure on the partner webhook
Source: `app/api/gnet/farmin/route.ts` lines 129-140. Business failure = 200 `success:false`; infra = 503. Never let an unclamped value reach the RPC.

### Server-side gating of driver data
Source: `TripScreenForToken.tsx` (single loader). Omit phones from the returned object, never a UI flag; notes filtered in query and serializer; a test scans serialised props for affiliate/other bodies.

### Escaping / untrusted text
Emails: `escapeHtml` on every value (`lib/email.ts` `driverTripDetailsRows`). React: text nodes only, no `dangerouslySetInnerHTML`. Calendar: plain text.

### SQL conventions
`SET search_path = ''`, schema-qualified names, TEXT + CHECK (no ENUM), REVOKE FROM PUBLIC, anon, authenticated after every DROP+CREATE of a SECURITY DEFINER function, advisory lock on a hashed key (`pg_advisory_xact_lock(hashtextextended('gnet:...' || id, 0))`).

### i18n
Admin and driver screens are English literals (no `useTranslations`); no `messages/*.json` work in this phase.

### Tests
Per-file `// @vitest-environment node` for route/migration/pure tests; migration tests via `tests/helpers/latest-migration.ts`; never `vitest related`. `npm install` is orchestrator-only (worktree has no `node_modules`).

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| `gnet_write_content` SQL body (jsonb `WITH ORDINALITY` replace/upsert) | RPC | batch write | No existing RPC replaces child rows from a jsonb array; combine 108 skeleton + 106 limits |
| `isPhoneWindowOpen` gate | utility | transform | No time-gated field exists; build on `pickupInstantMs` / `formatPragueTime` |

## Metadata

**Analog search scope:** `app/api/gnet`, `app/api/admin/bookings`, `app/(internal)/driver`, `lib/`, `components/admin`, `supabase/migrations`, `tests/`, `scripts/`
**Pattern extraction date:** 2026-12-16
