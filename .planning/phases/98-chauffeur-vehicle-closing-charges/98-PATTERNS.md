# Phase 98: Chauffeur, Vehicle & Closing Charges - Pattern Map

**Mapped:** 2026-12-19
**Files analyzed:** 41 (new and modified, grouped)
**Analogs found:** 38 / 41 (every analog path verified git-tracked in this worktree; none is an install mirror)

Line numbers are for files as read in worktree `/Users/romanustyugov/Desktop/Prestigo-wt-phase97`. Format follows `97-PATTERNS.md`. The UI contract (surfaces S1-S15) is in `98-UI-SPEC.md`; this map covers code analogs only.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `supabase/migrations/113_*.sql` (default vehicle, released_at, settings cols, calendar trigger, `fleet_deactivate_vehicle`) | migration | CRUD + RPC | `107_gnet_fleet_exchange_log.sql` (table/RLS), `111_gnet_status_pushes.sql` (RPC) | exact |
| `supabase/migrations/114_*.sql` (marks, `gnet_close_versions`, `gnet_close_trip_lines`, `gnet_close_correct`, claim/resend carve-out, erasure) | migration | row-lock queue | `112_gnet_push_review_fixes.sql` (re-create claim, re-REVOKE), `111` `gnet_close_trip` | exact |
| `.planning/phases/98-*/98-NN-smoke-113.sql`, `-114.sql` | smoke | rolled-back SQL | `97-13-smoke-112.sql` | exact |
| `lib/fleet.ts` (class rule, plate normalise, wire map) | utility (pure) | transform | `lib/gnet-push-state.ts` (pure, client-safe) | role-match |
| `lib/fleet-vehicle.ts` (newest-assignment loader) | service | CRUD read | `lib/driver-cabinet/assignments.ts` `newestAssignmentByBooking` | role-match |
| `lib/gnet-close-lines.ts` | utility (pure) | transform | `lib/stops.ts` `extraWaitingBlocks` + `lib/gnet-client.ts` `gnetBaseFee` | role-match |
| `lib/stop-marks.ts` | service | CRUD (RPC wrapper) | `lib/driver-trip-step.ts` | role-match |
| `lib/gnet-push.ts` (`loadPushDetails`, `GnetSendContext.closeVersion`) | service (modify) | request-response | itself, lines 50-101 | exact |
| `lib/gnet-client.ts` (`GnetVehicle` + year/vehicleId, CLOSE fees) | service (modify) | request-response | itself, lines 74-80, 103-127, 177 | exact |
| `lib/gnet-booking-info.ts` (`correctableUntil`, `canResend`) | service (modify) | CRUD read | itself | exact |
| `lib/driver-trip-step.ts` (`stop_mark` union variant) | service (modify) | request-response | itself, lines 41-48 | exact |
| `app/api/admin/fleet/route.ts`, `fleet/[id]/route.ts`, `fleet/[id]/trips/route.ts` | route | CRUD | `app/api/admin/gnet/vehicle-types/route.ts` | exact |
| `app/api/admin/bookings/[id]/vehicle/route.ts` | route | request-response | `app/api/admin/bookings/[id]/gnet-close/route.ts` + assign route reassign branch | exact |
| `app/api/admin/bookings/[id]/gnet-close/route.ts` (rewrite), `gnet-close-correct/route.ts` | route | request-response | `gnet-close/route.ts` (current) | exact |
| `app/api/admin/bookings/[id]/assign/route.ts` (modify) | route | request-response | itself, lines 83-86, 134-163 | exact |
| `app/api/admin/drivers/route.ts`, `drivers/[id]/route.ts` | route (modify) | CRUD | themselves, lines 11-12, 54-55 | exact |
| `app/api/driver/trip/[token]/progress/route.ts` | route (modify) | request-response | itself | exact |
| `app/api/admin/settings/route.ts` (two free-minute columns) | route (modify) | CRUD | itself, no-show pair lines 17-18, 44-45, 86 | exact |
| `app/api/cron/reminder-24h/route.ts`, `reminder-2h/route.ts`, `lib/email.ts` | route/service (modify) | event-driven | themselves | exact |
| `lib/google-calendar.ts`, `lib/payments/cancel.ts` | service (modify) | event-driven | themselves | exact |
| `lib/driver-cabinet/{profile,rides}.ts`, `components/driver/RideList.tsx`, `(tabs)/you/page.tsx` | service/component (modify) | CRUD read | themselves | exact |
| `app/(internal)/driver/trip/[token]/{TripScreenForToken,TripScreen,TripDetails}.tsx` | component (modify) | request-response | themselves | exact |
| `next.config.ts` (`/driver/:path*` Permissions-Policy) | config | - | itself, lines 206-210 | exact |
| `app/(internal)/admin/(dashboard)/fleet/page.tsx`, `components/admin/fleet/*` | page/component | CRUD | `drivers/page.tsx`, `components/admin/gnet/GnetVehicleTypesPanel.tsx` + `GnetVehicleTypeForm.tsx` | exact |
| `components/admin/AdminSidebar.tsx` | component (modify) | - | itself, `navItems` | exact |
| `components/admin/DriverForm.tsx`, `DriversTable.tsx`, `DriverAssignmentSection.tsx` | component (modify) | CRUD | themselves | exact |
| `components/admin/gnet/GnetCloseTripDialog.tsx` (rewrite), `GnetPushBlock.tsx` (versions) | component | request-response | `GnetCloseTripDialog.tsx` (current) | exact |
| `tests/helpers/gnet-ledger-double.ts` (extend) | test helper | - | itself | exact |
| `tests/gnet-close-lines.test.ts`, `fleet-wire.test.ts` | test (unit) | - | `tests/gnet-client.test.ts` | role-match |
| `tests/admin-fleet*.test.ts`, `admin-vehicle-change.test.ts`, `admin-gnet-close.test.ts` (rewrite) | test (route) | - | `tests/admin-gnet-close.test.ts` | exact |
| `tests/migration-fleet-113.test.ts`, `migration-gnet-close-114.test.ts` | test (SQL text) | - | `tests/migration-111.test.ts`, `migration-112.test.ts` (use `tests/helpers/latest-migration.ts`) | exact |
| `tests/driver-stop-marks.test.ts` | test (route) | - | `tests/driver-trip.test.ts` | role-match |
| `tests/next-config-headers.test.ts` (extend) | test | - | itself, line 40-45, 73 | exact |
| `tests/gnet-push.test.ts` `wire()` rewrite, cron/cabinet fixture updates | test (modify) | - | themselves | exact |
| `tests/AdminSidebar.test.tsx`, `admin-fleet-page.test.tsx` | test (component) | - | `tests/gnet-push-dialogs.test.tsx` | role-match |

## Pattern Assignments

### Migrations 113 / 114 (migration, CRUD + row-lock queue)

**Analogs:** `107_gnet_fleet_exchange_log.sql` (tables), `111_gnet_status_pushes.sql` + `112_gnet_push_review_fixes.sql` (RPCs).

**Table + RLS pattern** (107:22-66). Every new table (`booking_stop_marks`, `gnet_close_versions`) uses TEXT+CHECK, deny-all RLS:
```sql
CREATE TABLE IF NOT EXISTS public.fleet_vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  make text NOT NULL CHECK (char_length(make) BETWEEN 1 AND 60),
  vehicle_class text CHECK (vehicle_class IS NULL OR vehicle_class IN ('business','first_class','business_van')),
  ...
  CONSTRAINT fleet_vehicles_plate_key UNIQUE (plate)
);
ALTER TABLE public.fleet_vehicles ENABLE ROW LEVEL SECURITY;      -- 107:44
REVOKE ALL ON public.fleet_vehicles FROM anon, authenticated;     -- 107:66
```
`gnet_set_updated_at()` from 104 is shared; do not redefine (107 comment). Marks table: NO FK to `booking_stops` (R8, 109:124 deletes and re-inserts stops).

**RPC template** (111:611-618, 673-674). Copy for `gnet_close_trip_lines`, `gnet_close_correct`, `driver_mark_stop`, `fleet_deactivate_vehicle`:
```sql
CREATE OR REPLACE FUNCTION public.gnet_close_trip(p_booking_id uuid, p_total_eur numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
...
REVOKE EXECUTE ON FUNCTION public.gnet_close_trip(uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_close_trip(uuid, numeric) TO service_role;
```
Keep the old 2-arg `gnet_close_trip` (mixed deploy window). New functions get new names.

**Re-creating claim / manual_resend with a carve-out:** copy the 112 body character for character, add the narrow carve-out, re-state REVOKE/GRANT right after each (112:187-188, 295-296, 446-447 show the cadence; project gotcha: DROP+CREATE re-grants PUBLIC EXECUTE). Closed-exchange refusal to carve out: 112:230-232 (`IF v_closed_at IS NOT NULL THEN RETURN jsonb_build_object('row', NULL, 'reason', 'exchange_closed', ...`). Do NOT route the corrected CLOSE through `gnet_push_plan` (112:64-66 refuses closed exchange); `gnet_close_correct` inserts the `kind='update', code='CLOSE'` row itself and enqueues the watchdog with the key format `'gnet.push:' || id || ':s' || epoch` (112:175-181).

**Erasure:** copy `erasure_anonymise_person` from 109:366 verbatim (as 109 did for 096) and add one statement nulling mark coordinates next to 109:519-524 (`UPDATE public.booking_stops bs SET address = NULL, lat = NULL, lng = NULL`).

**Calendar trigger** (063:101-105): re-create as `AFTER INSERT OR UPDATE OF status, vehicle_id, released_at ON public.driver_assignments`.

**Release RPC:** step the booking back with `advance_booking_status(booking, 'assigned', 'confirmed', 'admin', actor, 'fleet_vehicle_off', '{"driver_id": null}')` exactly as `gnet_decline_reservation` calls it (111:581; 084:159-177 patch allowlist). Release marks the newest assignment `status='declined', released_at=now()` (R12). Live `driver_assignments.status` CHECK must be read by the orchestrator first (R16).

**Numbering:** 111/112 are live and never edited; confirm the next free number with `git ls-tree origin/main supabase/migrations/` plus prod `list_migrations` before naming files (112 is double-used).

---

### `.planning/phases/98-*/98-NN-smoke-113.sql` / `-114.sql` (smoke)

**Analog:** `.planning/phases/97-reliable-status-delivery/97-13-smoke-112.sql`

Header convention (lines 1-40): rolled-back `DO $$` block, ends in `RAISE EXCEPTION 'SMOKE_OK_113'`, any failed check raises `SMOKE_FAIL_113 <step>`, one token per proven rule, throwaway data only (`Smoke / Test / +999000000000 / example.invalid`), throwaway GNet bookings via `gnet_intake_new`:
```sql
DO $$
DECLARE
  r text := '';
  bk jsonb := jsonb_build_object('trip_type','transfer','passengers',2,'luggage',1,
    'pickup_date','2099-01-01','pickup_time','10:00', ... 'client_email','smoke@example.invalid', ...);
  actor text := '00000000-0000-0000-0000-000000000112';
```
Prove: release step-back, correct-within-window / refused-after (shift `exchange_closed_at`), claim carve-out only for CLOSE `update` rows, mark idempotency, `grants_locked`.

---

### `lib/gnet-push.ts` `loadPushDetails` (service, request-response) — modify

**Analog:** itself, lines 50-101 (read in full). Replace `MODEL_BY_CLASS` / `FLEET_COLOUR` / `PLATE_RE` (lines 29-40) and the `drivers.vehicle_info` branch (95-98) with one fleet read. Keep:
- read errors THROW (`throw new Error('drivers read failed')`, WR-06) so the watchdog retries;
- the `vehicleType` from `raw_payload.preferredVehicleType` stays the partner's requested type (73-74);
- chauffeur block build (names split, `phoneNumber` only if present) stays.
```ts
const [firstName, ...rest] = String(driver.name ?? '').trim().split(/\s+/)
const chauffeur: GnetChauffeur = { chauffeurId: String(driver.id) }
if (driver.phone) chauffeur.phoneNumber = String(driver.phone)
```
Change: vehicle block built by `fleetVehicleToGnet(...)` from the newest assignment (`lib/fleet-vehicle.ts`), and OMITTED when no vehicle (never the constant, Pitfall 7).

### `lib/gnet-client.ts` (modify)

Lines 74-80: `export type GnetVehicle = { make?; model?; plateNo?; vColor?; vehicleType? }` → add `year?: string`, `vehicleId?: string`. Keep proven keys `plateNo`/`vColor`. CLOSE fees ride the existing seam (line 177): `body.fees = details.fees?.length ? details.fees : [gnetBaseFee(amount)]`; base line shape at 119-127 `type: 'CHARGE', code: 'base', description: 'Transfer, all inclusive'`. Waiting lines `type 'EXTRA_SERVICE', code 'waiting'` behind two named constants (A2). Currency from `GNET_PRICE_CURRENCY` (`lib/gnet-push-state.ts:73`).

---

### `app/api/admin/fleet/route.ts`, `[id]/route.ts`, `[id]/trips/route.ts` (route, CRUD)

**Analog:** `app/api/admin/gnet/vehicle-types/route.ts` (lines 1-90 read).

**Guard + imports + exports** (1-20):
```ts
import { NextResponse } from 'next/server'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
async function guard(): Promise<{ userId: string | null } | NextResponse> {
  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return { userId: user?.id ?? null }
}
```
**POST order** (44-77): `enforceMaxBody(request, 5_000)` → guard → JSON 400 → zod `safeParse` 422 with `details: parsed.error.flatten()` → insert with explicit column list → `error.code === '23505'` → 409 (plate duplicate) → generic 500 with a log carrying no personal data. Zod schemas go beside `lib/gnet-admin-schemas.ts` (strict). Deactivate: `PATCH {active:false, confirm:true}` calls `fleet_deactivate_vehicle` RPC (not `advanceBookingStatus`: no TS edge `assigned→confirmed`, `lib/booking-transitions.ts:20`).

### `app/api/admin/bookings/[id]/gnet-close/route.ts` + `gnet-close-correct/route.ts` (route, request-response)

**Analog:** `app/api/admin/bookings/[id]/gnet-close/route.ts` current (lines 1-60 read).

**Imports/schema/guard** (6-34):
```ts
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { deliverPlannedGnetPushes } from '@/lib/gnet-push'
import { loadGnetPushSummary } from '@/lib/gnet-booking-info'
const idSchema = z.string().uuid()
const closeSchema = z.object({ total_eur: z.number().positive().max(100_000)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, { message: 'At most two decimals' }) }).strict()
```
**Order** (36-60): `enforceMaxBody(request, 2_000)` → guard → uuid 400 → JSON 400 → zod 422 → booking read (`id, status, booking_source`) → business refusal → RPC → `after(() => deliverPlannedGnetPushes(...))`. New schema: `{ base_eur, lines:[{kind:'stop'|'pickup', position?, minutes 0..480}] }` strict; NO amount fields (D-19); server rebuilds lines with `lib/gnet-close-lines.ts`; `waiting_rate_missing` 422 when minutes>0 and no rate. Add GET for prefill + versions.

### `app/api/admin/bookings/[id]/vehicle/route.ts` (route, request-response)

**Analog:** `gnet-close/route.ts` (guard order above) + assign route reassign branch `assign/route.ts:152-160`:
```ts
after(() => pushGnetForTransition({
  bookingId, bookingSource: 'gnet', status: previousStatus, amountEur: booking.amount_eur,
  logTag: '[assign:gnet-reassign]', kind: 'update',
}))
```
Update the newest assignment's `vehicle_id` in place (NEVER a new assignment row: resets offer to pending). Refuse terminal bookings. Add `sendDriverPush` (`lib/driver-cabinet/push.ts`) after commit.

### `app/api/admin/bookings/[id]/assign/route.ts` (modify)

Insert `driver_assignments` with `vehicle_id` at lines 83-86; add schema `{driver_id, vehicle_id?}` with the pre-checks from RESEARCH Pattern 2 (`vehicle_required`, `driver_phone_missing`, `vehicle_inactive`, class rule from `lib/fleet.ts`); on the first-assign path for GNet also `pushGnetForTransition({kind:'update'})`. Reassign branch 134-163 unchanged.

### `app/api/driver/trip/[token]/progress/route.ts` + `lib/driver-trip-step.ts` (modify)

**Analog:** `lib/driver-trip-step.ts:41-48`:
```ts
export const driverTripRequestSchema = z.union([
  z.object({ step: z.enum(DRIVER_STEPS) }).strict(),
  z.object({ note: z.string().max(2000) }).strict(),
  z.object({ action: z.literal('request_no_show') }).strict(),
  z.object({ action: z.literal('confirm_cash') }).strict(),
])
```
Add a strict variant `{ action: 'stop_mark', stop: int 1..20, event: 'arrive'|'leave', geo?: {...} }`. Identity: `hasTripIdentity(trip)` (lines ~132-138: `trip.booking.driver_id !== null && trip.assignmentDriverId === trip.booking.driver_id && ...`). Loader `loadDriverTripForStep` (97-120) is one read-only select by `trip_token`; the file never writes `bookings` (header invariant) so the mark goes through the new RPC. Bad `geo` is dropped, not 400 (D-16). Rate-limit key `'/api/driver/trip/progress'` and CSRF prefix `'/api/driver/trip'` already cover it (no middleware change).

### `next.config.ts` (config, modify)

Global header at ~163-164: `value: "camera=(), microphone=(), geolocation=()"`. Override in the existing entry (206-210):
```ts
{ source: "/driver/:path*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
```
add `{ key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" }`. Assert with the `matching()/headerOf()` helpers in `tests/next-config-headers.test.ts:40-45`; line 73 pins `/embed` to the global value (must stay). Security work: commit with `security:` prefix.

### `components/admin/gnet/GnetCloseTripDialog.tsx` (component, request-response) — rewrite

**Analog:** itself (183 lines; lines 1-30 read). Keep the shell: `'use client'`, `Modal` from `'../Modal'`, `errorStyle, inputBaseStyle, labelStyle` from `'../adminFieldStyles'`, `GnetPushSummary` type, the `inFlight` ref (double-click guard, Pitfall 6), `BUTTON_BASE` token styles (`var(--admin-radius-md)`, `var(--admin-fs-body)`; no colour literals: `tests/admin-no-hardcoded-colors.test.ts`), `GENERIC_ERROR` copy. Replace `parseCloseTotal` single total with base field + per-stop/pickup minutes rows; amounts and total are read-only and come from the API (no `€` literal in `components/`).

### `components/admin/AdminSidebar.tsx` (modify)

`navItems` (line ~35-51): add right after Drivers
`{ href: '/admin/drivers', label: 'Drivers', icon: Car },` → `{ href: '/admin/fleet', label: 'Fleet', icon: <lucide icon> },`. `tests/AdminSidebar.test.tsx` pins the list. Colours live in `app/(internal)/admin/admin-theme.css` only.

### Fleet page/components (`components/admin/fleet/*`)

**Analog:** `components/admin/gnet/GnetVehicleTypesPanel.tsx` + `GnetVehicleTypeForm.tsx` (panel + `Modal` + field styles), page shell `app/(internal)/admin/(dashboard)/drivers/page.tsx`. UI layout is dictated by 98-UI-SPEC S1-S15.

### Drivers CRUD (`app/api/admin/drivers/route.ts`, `[id]/route.ts`, `DriverForm.tsx`, `DriversTable.tsx`)

Remove lines 11-12 (`vehicle_info`, `vehicle_plate` safeString) and 54-55 (insert) per R-table; add `default_vehicle_id: z.string().uuid().nullable().optional()`. Keep `phone: parsed.data.phone ?? ''` (line 53, NOT NULL) and refuse phone-less drivers only on partner assign. Old text shown as hint only (D-04).

### Reminder crons, email, calendar, cancel (modify)

- `app/api/cron/reminder-24h/route.ts:58-61`: `drivers!inner(name, email, vehicle_info)` and `.in('status', ['confirmed'])` → structured vehicle from newest assignment, widen to `['confirmed','assigned']`. `reminder-2h/route.ts:62,74,105` same (`if (booking.status !== 'confirmed')` skip). Owner confirmation needed (Open Question 1).
- `lib/email.ts:3027,3037,3052,3095-3098`: `DriverInfo.vehicle_info`, `getAcceptedDriver` `.find(da => da.status === 'accepted')` (do NOT extend; R11), client row uses `escapeHtml` (3098); driver emails get no vehicle line (96 D-06).
- `lib/google-calendar.ts:318` selects `vehicle_info` unused; description line 272 `Vehicle: <class label>` → add car line.
- `lib/payments/cancel.ts:282` drop `vehicle_info` from the select.

---

## Shared Patterns

### Admin route guard order
**Source:** `app/api/admin/bookings/[id]/gnet-close/route.ts:36-60`, `vehicle-types/route.ts:44-77`
**Apply to:** every new `/api/admin/*` route: `enforceMaxBody` → `getAdminUser` (401/403) → uuid 400 → JSON 400 → zod 422 (`details: flatten()`) → 404 → 422 business refusal → RPC → `after()` push. CSRF is the existing middleware Origin check under `/api/admin`.

### Push never blocks the action
**Source:** `app/api/admin/bookings/[id]/assign/route.ts:152-160`
**Apply to:** vehicle route, assign route, close/correct routes: every GNet or driver push sits in `after(() => ...)`; a failed push never fails the office action.

### SECURITY DEFINER RPC + lock-down
**Source:** `111_gnet_status_pushes.sql:611-618, 673-674`; `112:187-188`
**Apply to:** all new/re-created functions in 113/114: `SECURITY DEFINER SET search_path = ''`, then `REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO service_role;` after every `CREATE OR REPLACE`.

### Deny-all tables
**Source:** `107:44, 66`
**Apply to:** `booking_stop_marks`, `gnet_close_versions`: `ENABLE ROW LEVEL SECURITY` + `REVOKE ALL ... FROM anon, authenticated`.

### Money in integer cents, client sends minutes only
**Source:** `lib/stops.ts` (`extraWaitingBlocks` line 98, `MAX_EXTRA_WAIT_MIN` 19) + `lib/gnet-client.ts` base fee line
**Apply to:** `lib/gnet-close-lines.ts`, close routes, SQL re-check of `total = base + sum(lines)`. Rate: `getPricingConfig().waitingRate[booking.vehicle_class]` from `lib/pricing-config.ts`. Unit-test `sum(fees) === totalAmount`.

### Error/log hygiene
**Source:** `lib/booking-stops.ts` header ("logs carry booking ids and fixed codes only")
**Apply to:** stop marks and close lines: never log coordinates or addresses; render office/partner text as React text, `escapeHtml` in email HTML.

### Test migration contracts
**Source:** `tests/helpers/latest-migration.ts` (`latestFunctionBody`, `loadMigration`), `tests/migration-111.test.ts`, `migration-112.test.ts`
**Apply to:** 113/114 tests. The old 111/112 claim assertions are evaluated against the LAST definition, so keep the carve-out narrow to leave them true.

### Ledger test double
**Source:** `tests/helpers/gnet-ledger-double.ts` (header lines 1-22; injectable clock `setNow/advance`)
**Apply to:** extend with claim carve-out, `correctClose` (30-day window, supersede-unsent, version counter), resend carve-out; update the header comment to cite the new migration.

## No Analog Found

| File | Role | Data Flow | Reason |
|------|------|-----------|--------|
| Browser geolocation helper in the driver trip sheet (`currentPosition()`) | component util | browser API | No `navigator.geolocation` use in the repo; use the RESEARCH snippet (timeout 8000, maximumAge 0, resolve null on error) |
| `gnet_close_correct` window logic (derived `exchange_closed_at + 30 days`) | RPC | row-lock queue | Only the claim/plan/record RPCs are close in shape; build from 112 patterns, no existing "re-open one code" precedent |
| Stop-mark RPC `driver_mark_stop` (server-time upsert under booking lock) | RPC | CRUD | Nearest is `advance_booking_status` (084) for locking style; no per-stop mark table exists |

## Metadata

**Analog search scope:** `supabase/migrations`, `lib`, `app/api/admin`, `app/api/driver`, `components/admin`, `tests/helpers`, `next.config.ts`, phase 97 artifacts
**Files scanned:** ~25 read or sectioned, plus tracked-file listing (`git ls-files`) for gnet components and test helpers
**Pattern extraction date:** 2026-12-19
