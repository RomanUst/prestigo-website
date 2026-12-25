# Phase 99: Partner Updates & Cancellations - Pattern Map

**Mapped:** 2026-12-20
**Files analyzed:** 17 new/modified
**Analogs found:** 17 / 17 (all analogs git-tracked in the worktree; checked `git ls-files` for the primary ones)

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `supabase/migrations/116_gnet_partner_changes.sql` (table `gnet_partner_events`, `source` column, `gnet_apply_cancel`, re-created `gnet_apply_update`) | migration / RPC | request-response, transactional CRUD | `supabase/migrations/111_gnet_status_pushes.sql` (`gnet_decline_reservation`, `gnet_mark_partner_cancel`); `113_fleet_vehicle_assignment.sql` (`fleet_deactivate_vehicle`); `110_gnet_content_review_fixes.sql` (`gnet_apply_update`) | exact |
| `.planning/phases/99-.../99-NN-smoke-116.sql` | test (rolled-back smoke) | batch | `98-01-smoke-113.sql` in phase 98 dir | exact |
| `app/api/gnet/farmin/route.ts` (CANCEL ~186-262, UPDATE `applyUpdate` ~407-500) | route | request-response | itself (same file; shape of the `outcome` union at 407-445) | exact |
| `lib/gnet-partner-change.ts` (reasons, answer parsing, labels, D-12 allowlist, class-rule constants) | utility | transform | `lib/gnet-push-state.ts` (markers + labels); `lib/fleet-release-notify.ts` `parseReleasedTrips` | role-match |
| `lib/gnet-partner-notify.ts` (driver push/email, release notice, operator emails; runs in `after()`) | service | event-driven | `lib/fleet-release-notify.ts` | exact |
| `lib/email.ts` (`sendDriverPartnerChangeEmail`, `sendGnetPartnerChangeAlert`, `cancelledBy: 'partner'`) | service | request-response | `sendGnetPushAlert` (~905-980), `sendGnetNewPartnerAlert`, `sendDriverCancelledEmail` (~2953) | exact |
| `app/api/admin/bookings/[id]/gnet-change-reviewed/route.ts` | route | request-response | `app/api/admin/bookings/[id]/gnet-resend/route.ts` | exact |
| `app/api/driver/trip/[token]/progress/route.ts` + `lib/driver-trip-step.ts` (`ack_partner_change`) | route / schema | request-response | same files, `stop_mark` variant (`driver-trip-step.ts` ~41-59) | exact |
| `app/(internal)/driver/trip/[token]/TripScreenForToken.tsx` + `TripScreen.tsx` ("Changed by partner" + Seen) | component | request-response | same files (live loader) | role-match |
| `lib/gnet-booking-info.ts` (`attachGnetInfo` + events query) | service | CRUD (read) | itself | exact |
| `components/admin/gnet/GnetBookingBits.tsx`, `GnetPushMarker.tsx` (new chips) | component | transform | `components/admin/gnet/GnetPushMarker.tsx` | exact |
| `components/admin/BookingDetailPanel.tsx`, `components/admin/dispatch/BoardCard.tsx` | component | request-response | `GnetPushMarker` consumers | role-match |
| `components/admin/BookingChangeHistory.tsx` + `app/api/admin/bookings/[id]/audit-log/route.ts` (author "Partner (GNet)", hide Notified badge) | component/route | CRUD (read) | themselves | exact |
| `lib/fleet-release-notify.ts` (reason parameter, skip audit insert) | service | event-driven | itself | exact |
| `tests/migration-116.test.ts` | test | transform | `tests/migration-115.test.ts` + `tests/helpers/latest-migration.ts` | exact |
| `tests/gnet-farmin.test.ts` (rewrite cancel cases ~1321-1459, extend update cases ~1800-2096), `tests/gnet-partner-*.test.ts` | test | request-response | `tests/gnet-farmin.test.ts` | exact |
| `lib/payments/cancel.ts` `notifyAssignedDriver` (~279-304) | service | lookup (source only; do NOT import, pulls Stripe) | re-implement in notify module | reference |

## Pattern Assignments

### `supabase/migrations/116_gnet_partner_changes.sql` (migration, transactional RPC)

**Analog 1:** `supabase/migrations/111_gnet_status_pushes.sql` lines 532-604 (`gnet_decline_reservation`).

**Lock order + status writer + REVOKE** (copy structure):
```sql
CREATE OR REPLACE FUNCTION public.gnet_decline_reservation(p_booking_id uuid, ...)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  SELECT g.exchange_closed_at, g.declined_at INTO v_closed_at, v_declined_at
    FROM public.gnet_bookings g WHERE g.booking_id = p_booking_id FOR UPDATE;   -- 1st lock
  ...
  SELECT b.status, b.booking_reference INTO v_status, v_ref
    FROM public.bookings b WHERE b.id = p_booking_id FOR UPDATE;                -- 2nd lock
  v_adv := public.advance_booking_status(p_booking_id, 'pending', 'cancelled', 'admin', p_actor_id, 'admin_gnet_decline', '{}'::jsonb);
  IF COALESCE((v_adv ->> 'applied')::boolean, false) IS NOT TRUE THEN ...
$$;
REVOKE EXECUTE ON FUNCTION public.gnet_decline_reservation(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_decline_reservation(uuid, text, text, text) TO service_role;
```
For `gnet_apply_cancel`: actor `'system'`, source `gnet_partner_cancel` (letters/underscore only, 084 allowlist); `PERFORM public.gnet_mark_partner_cancel(p_booking_id)` after the status write (111 ~733-769, never edit); RAISE if `applied` not true (route answers 503). Neither RPC calls `gnet_push_plan`.

**Analog 2:** `113_fleet_vehicle_assignment.sql` lines ~225-256 (D-09 release):
```sql
IF v_status = 'assigned' THEN
  v_adv := public.advance_booking_status(r.booking_id, 'assigned', 'confirmed', 'admin', p_actor_id, 'fleet_vehicle_off', jsonb_build_object('driver_id', NULL));
  IF COALESCE((v_adv ->> 'applied')::boolean, false) IS NOT TRUE THEN RAISE EXCEPTION '...'; END IF;
ELSE
  UPDATE public.bookings SET driver_id = NULL WHERE id = r.booking_id AND driver_id IS NOT NULL;
END IF;
UPDATE public.driver_assignments SET status = 'declined', released_at = now() WHERE id = r.assignment_id;
```
Use actor `'system'`, source `gnet_partner_update`. Return `{booking_id, booking_reference, assignment_id, driver_id, previous_status, pickup_date, pickup_time}`.

**Analog 3:** `110_gnet_content_review_fixes.sql` ~262-313 (`gnet_apply_update`): keep the 5-argument signature `(p_booking_id, p_booking, p_content, p_snapshot, p_needs_price)`, the `pg_advisory_xact_lock(hashtextextended('gnet:content:' || p_booking_id::text, 0))`, the closed guard `NOT IN ('cancelled','completed','no_show')`, and keep old answer keys (`status`, `booking_reference`, `booking_status`), adding keys only. Threshold fragment, dry-run sub-block (`BEGIN ... RAISE 'gnet_dry_run' EXCEPTION WHEN`), `pg_timezone_names` guard: RESEARCH.md Pattern 1 and 2 (use `gnet_bookings.pickup_tz`, never `pickup_utc`).

**Erasure scrub:** new table holds field names only; values go to `booking_edit_audit_log` (scrubbed per migration 115 statement). New table: deny-all RLS + `REVOKE ALL ... FROM anon, authenticated` (same block as 111 line ~125 / 115).

### `app/api/gnet/farmin/route.ts` (route)

**Analog:** same file, UPDATE `outcome` union (lines 407-445):
```typescript
let outcome: { status: 'updated'; reference: string } | { status: 'closed' } | { status: 'failed'; code: string }
try {
  const { data, error } = await supabase.rpc('gnet_apply_update', { p_booking_id: stored.booking_id, p_booking: {...}, p_content: content, p_snapshot: {...}, p_needs_price: needsPrice })
  const answer = data as { status?: unknown; booking_reference?: unknown } | null
  if (error) outcome = { status: 'failed', code: error.code ?? 'unknown' }
  else if (answer?.status === 'closed') outcome = { status: 'closed' }
  else if (answer?.status === 'updated' && typeof answer.booking_reference === 'string') ...
  else outcome = { status: 'failed', code: 'bad_answer' }
} catch { outcome = { status: 'failed', code: 'thrown' } }
if (outcome.status === 'failed') { console.error(`[gnet-farmin] update failed code=${outcome.code}`); return infraFailure('Internal error (update)') }
if (outcome.status === 'closed') return businessFailure('Reservation is cancelled or already finished')
```
Extend with `unchanged` (success, no notice) and `refused` (200 success:false + reason text) and read `changes`, `release`, `event_id`. Fix `needsPrice` (RESEARCH Pitfall 4: price locked = agreed OR delivered CONFIRMED).

**CANCEL replacement** (lines 186-262 are removed): keep `findBookingForCancel` (`lib/gnet-intake.ts`) and `businessFailure`/`infraFailure`; replace the direct `.from('bookings').update({status:'cancelled'})` and the `after()` stamp with one `rpc('gnet_apply_cancel')` and a switch on its answer (RESEARCH "Route CANCEL branch" example). `after()` wrapper pattern to copy (lines ~230-247):
```typescript
try { after(async () => { try { ... } catch { console.error('[gnet-farmin] ... failed code=exception') } }) }
catch { console.warn('[gnet-farmin] after() unavailable, ...') }
```
Logs: codes only, never partner/DB text. No `pushGnetForTransition` import (97 D-17).

### `lib/gnet-partner-notify.ts` (service, event-driven)

**Analog:** `lib/fleet-release-notify.ts` (whole file, 1-130). Copy:
```typescript
import { createSupabaseServiceClient } from '@/lib/supabase'
import { sendDriverPush } from '@/lib/driver-cabinet/push'
import { logEmail } from '@/lib/email-log'
async function attempt(label: string, id: string, run: () => Promise<unknown>): Promise<void> {
  try { await run() } catch { console.error(`[fleet-release] ${label} failed ${id}`) }
}
await attempt('push', `booking=${r.bookingId}`, () =>
  sendDriverPush(supabase, driverId, { title: '...', body: `${r.reference} ...`, url: '/driver/rides', tag: `trip-removed-${r.bookingId}` }))
const allowed = await logEmail({ bookingId, emailType: `fleet_release:${assignmentId}`, recipient: email })
if (!allowed) return
```
Whole body inside outer try/catch, ids only in logs. Dedupe keys: `driver_partner_change:<event_id>`, `partner_cancel:<bookingId>`. Push/email bodies: reference + date/time/addresses/stops only (no name/phone/notes). `parseReleasedTrips` (lines 28-47) is the model for parsing the RPC `release` object into camelCase. `notifyReleasedDrivers`: add reason parameter, skip its audit insert for D-09 (Pitfall 9; audit text is hard-coded at line 45).

### `lib/email.ts` additions

**Analog:** `sendGnetPushAlert` (~905-980): `MANAGER_EMAIL` guard, `oneLine()` flattening applied to every interpolated value including subject, plain-text body, never throws, resolves boolean:
```typescript
const manager = process.env.MANAGER_EMAIL
if (!manager) { console.error(`[email] MANAGER_EMAIL not set, ... kind=${data.kind}`); return false }
const oneLine = (v: string | null | undefined) => (v ?? '').replace(/[\r\n]+/g, ' ').trim()
```
Fixed subject without partner data; clamp lengths. Driver emails: model on `sendDriverCancelledEmail` (~2953; extend `cancelledBy: 'client' | 'prestigo'` with `'partner'`) and `sendDriverTripRemovedEmail`; HTML only via `escapeHtml`.

### `app/api/admin/bookings/[id]/gnet-change-reviewed/route.ts` (route)

**Analog:** `app/api/admin/bookings/[id]/gnet-resend/route.ts` lines 1-45:
```typescript
const idSchema = z.string().uuid()
async function guard() {
  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return { userId: user?.id ?? null }
}
export async function POST(request, { params }) {
  const bodyCheck = enforceMaxBody(request, 2_000); if (bodyCheck) return bodyCheck
  const auth = await guard(); if (auth instanceof NextResponse) return auth
  const id = idSchema.safeParse((await params).id) // 400
  ... .eq('booking_source','gnet') else 422 { error: 'not_gnet' }
```
Guard order: body cap, admin auth, id, existence 404, gnet check 422 (project API pattern).

### Driver "Seen" (`lib/driver-trip-step.ts`, progress route)

**Analog:** `driver-trip-step.ts` lines 41-59 (`stop_mark` variant):
```typescript
z.object({ action: z.literal('stop_mark'), stop: z.number().int().min(1).max(20), event: z.enum(['arrive','leave']), geo: z.unknown().optional() }).strict(),
```
Add `z.object({ action: z.literal('ack_partner_change') }).strict()`. Update filters on `assignment_id = trip.assignmentId` from `loadDriverTripForStep` (live token), never from the body (IDOR).

### Markers (`lib/gnet-booking-info.ts`, `GnetPushMarker.tsx`)

**Analog:** `components/admin/gnet/GnetPushMarker.tsx` lines 1-40:
```typescript
const FAMILY: Record<GnetPushMarkerKind, BadgeFamily> = { push_failed: 'danger', cancel_refused: 'danger', awaiting_close: 'amber', declined: 'danger' }
export function GnetPushMarker({ booking, only }) {
  if (booking.booking_source !== 'gnet') return null
  const kinds = gnetPushMarkers(push).filter(kind => !only || only.includes(kind))
```
Derive chips at render from data attached by `attachGnetInfo` (`lib/gnet-booking-info.ts` line 69, single enrichment for list, board, detail). New kinds named apart from existing `cancel_refused` (= GNet refused OUR cancel): `partner_cancel_refused`, `partner_update_refused`, `partner_changed`, `driver_not_seen`, `price_check`, `cancelled_by_partner`. Fixed labels only; never partner text.

### Tests

**Analog:** `tests/migration-115.test.ts` (lines 1-45): `loadMigration`, `latestFunctionBody` from `tests/helpers/latest-migration.ts`, `tryLoad`/`tryBody` returning `''` so assertions fail instead of crashing, `bodyIn(sql, name)`, `norm()` whitespace flattening. Assert: lock order, actor/source regex, REVOKE/GRANT, no `gnet_push_plan`, `pg_timezone_names` guard, class table parity with `ALLOWED_VEHICLE_CLASSES` (`lib/fleet.ts:16-20`). `tests/gnet-farmin.test.ts` needs rewrite of direct-update cancel tests (~1347) and the 97-05 `after()` stamp tests; keep "never pushes CANCEL back" and the no-partner-text-in-logs test (~1310-1318).

## Shared Patterns

### Single status writer
**Source:** `advance_booking_status` (084) called from SQL, as in 111 (`gnet_decline_reservation`) and 113. **Apply to:** `gnet_apply_cancel`, D-09 release. No `.update({status})` anywhere in the route.

### SECURITY DEFINER hardening
**Source:** 111 lines 547-548, 603-604. **Apply to:** every new/re-created function: `SET search_path = ''`, schema-qualified names, re-REVOKE `FROM PUBLIC, anon, authenticated`, GRANT `service_role` after CREATE OR REPLACE.

### Side effects after the answer
**Source:** route `after()` blocks + `lib/fleet-release-notify.ts`. **Apply to:** all notices; never throw, ids only in logs, no partner text in logs.

### Business 200 vs infrastructure 503
**Source:** `businessFailure` / `infraFailure` in `route.ts`. RPC error, thrown, or unknown answer shape = 503 (GNet retries).

### Calendar
Already handled by DB triggers (`bookings_gcal_sync`, `driver_assignments_gcal_sync`, 063/084/113); no TypeScript calendar code. Only add a smoke token and a migration text test.

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| Dry-run diff block (`BEGIN ... RAISE 'gnet_dry_run'` rollback sub-transaction) | SQL pattern | transform | No repo precedent; prove in the rolled-back smoke (RESEARCH Pattern 2) |
| `gnet_content_snapshot` / `gnet_snapshot_diff` helpers | SQL helpers | transform | No existing before/after diff over content tables; wrap the real writer `gnet_write_content` (110) |
| Driver "Changed by partner" block + Seen button | component | request-response | No existing acknowledge-style block on the trip sheet; compose from `TripScreen.tsx` conventions (hard-coded English, no `useTranslations` under `app/(internal)/driver`) |

## Open items for the planner
- Robot lead-time check (RESEARCH Open Question 1) must be run by the orchestrator before plans are written; if any lead is under ~1h15 the 1-hour rule goes back to the owner.
- Migration number 116: confirm against prod `list_migrations` and `origin/main` (main has an unrelated `112_booking_change_requests.sql`).
- No tests/analogs touched `.env*`; nothing here requires reading secrets.

## Metadata

**Analog search scope:** `supabase/migrations/` (084, 110, 111, 113, 115), `app/api/gnet`, `app/api/admin/bookings/[id]/gnet-resend`, `lib/` (fleet-release-notify, email, gnet-booking-info, driver-trip-step), `components/admin/gnet`, `tests/`
**Files scanned:** ~15 read in part, targeted line ranges
**Pattern extraction date:** 2026-12-20
