# Phase 97: Reliable Status Delivery - Pattern Map

**Mapped:** 2026-12-18
**Files analyzed:** 27 (new and modified)
**Analogs found:** 25 / 27 (all analog paths verified git-tracked, none are install mirrors)

Line numbers below are for the files as read in this worktree.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `supabase/migrations/111_gnet_status_pushes.sql` | migration (table + 5 RPCs + backfill) | CRUD + row-lock queue | `supabase/migrations/105_gnet_intake.sql` (RPC + REVOKE/GRANT), `039_gnet_bookings.sql` (RLS), `064_integration_outbox.sql` (`outbox_claim` lock) | role-match |
| `lib/gnet-push-state.ts` | utility (pure, client-safe) | transform | `lib/booking-status.ts` ("pure, no I/O" rule) | role-match |
| `lib/gnet-push.ts` (rewrite) | service (plan + drain) | request-response, event-driven | itself (current helper, lines 111-210) + `lib/gnet-price-deliver.ts` (deps injection) | exact |
| `lib/gnet-push-deliver.ts` | service (outbox handler) | event-driven (QStash) | `lib/gnet-price-deliver.ts` | exact |
| `lib/gnet-client.ts` | service (HTTP client) | request-response | itself (`postOnce` lines 125-155) | exact |
| `lib/outbox.ts` | utility (key parser/builder) | transform | itself: `GNET_PRICE_KEY`, `gnetPriceKey` (lines 50-52, 90-100) | exact |
| `lib/outbox-labels.ts` | utility | transform | itself, `case 'gnet.price'` (line 34) | exact |
| `lib/lead-sync.ts` | service (dispatcher) | event-driven | itself, `gnet.price` branch (lines 166-172) | exact |
| `lib/email.ts` + `sendGnetPushAlert` | service (email) | event-driven | `sendGnetNewPartnerAlert` (lines 861-893) | exact |
| `lib/gnet-booking-info.ts` | service (read model) | CRUD read | itself (lines 1-89) | exact |
| `app/api/admin/bookings/[id]/gnet-decline/route.ts` | route | request-response | `app/api/admin/bookings/[id]/partner-price/route.ts` | exact |
| `app/api/admin/bookings/[id]/gnet-close/route.ts` | route | request-response | same | exact |
| `app/api/admin/bookings/[id]/gnet-resend/route.ts` | route | request-response | same | role-match |
| `app/api/admin/bookings/[id]/partner-price/route.ts` | route (modify) | request-response | itself, `force: true` call (lines 121-133) | exact |
| `app/api/admin/bookings/[id]/assign/route.ts` | route (modify) | request-response | itself (reassign branch) | exact |
| `lib/booking-status-service.ts`, `lib/driver-trip-step.ts` | service (modify callers) | request-response | themselves (push call sites ~245 / ~176) | exact |
| `lib/payments/cancel.ts` (partner branch, C1) | service (modify) | request-response | itself (~471-475) | exact |
| `app/api/gnet/farmin/route.ts` (CANCEL branch) | route (modify) | request-response | itself (~202-207) | exact |
| `components/admin/gnet/GnetBookingBits.tsx` (+ new push block, DeclineDialog, CloseTripDialog, markers) | component | request-response | itself: `GnetPriceMarker` (line 595+); `CompleteTripDialog` (inFlight ref) | role-match |
| `components/admin/BookingDetailPanel.tsx`, `BookingsTable.tsx`, `dispatch/BoardCard.tsx`, `TripEditPanel.tsx` | component (modify) | request-response | `GnetPriceMarker` usage in `BookingsTable.tsx:419,906`, `TripEditPanel.tsx:275` | exact |
| `vercel`/none | - | - | - | - |
| `tests/helpers/gnet-ledger-double.ts` | test helper | - | `tests/gnet-push.test.ts` (stateful gnet_bookings double) | role-match |
| `tests/gnet-push-engine.test.ts`, `gnet-push-deliver.test.ts` | test | event-driven | `tests/gnet-price-deliver.test.ts` | exact |
| `tests/gnet-push-alert.test.ts` | test | event-driven | `tests/gnet-new-partner-email.test.ts` | exact |
| `tests/admin-gnet-{decline,close,resend}.test.ts` | test (route) | request-response | `tests/admin-partner-price.test.ts` (per RESEARCH) | exact |
| `tests/migration-111.test.ts` | test (SQL text) | - | `tests/migration-110.test.ts` | exact |
| `tests/gnet-push-status-block.test.tsx` | test (component) | - | `tests/gnet-notes-block.test.tsx` | role-match |
| `tests/infra-vps-isolation-guard.test.ts` | test (modify allowlist) | - | entry for `lib/gnet-price-deliver.ts` (lines 139-143) | exact |

(The row "vercel/none" is a stray separator, ignore it.)

## Pattern Assignments

### `supabase/migrations/111_gnet_status_pushes.sql` (migration, row-lock queue)

**Analog:** `105_gnet_intake.sql`, `039_gnet_bookings.sql`, `064_integration_outbox.sql`

**RPC template** (105, lines 199-246). Copy the exact shape for every new RPC (plan, claim, record, manual_resend, decline, claim_auth_alert):
```sql
CREATE OR REPLACE FUNCTION public.gnet_apply_price(p_booking_id uuid, ...)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_rows integer;
BEGIN
  IF p_amount_eur IS NULL OR p_amount_eur <= 0 THEN
    RAISE EXCEPTION 'gnet_apply_price: amount_eur must be positive';
  END IF;
  UPDATE public.bookings b SET ... WHERE b.id = p_booking_id AND b.status NOT IN ('cancelled','completed','no_show') ...;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  ...
END;
$$;
REVOKE EXECUTE ON FUNCTION public.gnet_apply_price(uuid,double precision,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_apply_price(uuid,double precision,integer,integer) TO service_role;
```
Rules: schema-qualified names, signature repeated in REVOKE/GRANT, re-REVOKE after any DROP+CREATE. Closing `$$;` must sit on its own line (`migration-110.test.ts` `bodyIn` finds `\n$$;`).

**RLS lockdown for the new ledger table** (039, section 3): `ENABLE ROW LEVEL SECURITY`, four `no_public_*` policies (read/insert/update/delete), plus `REVOKE ALL ... FROM anon, authenticated`. TEXT + CHECK, never ENUM. Keep updating the legacy `last_push_*` columns from `gnet_push_record` (deploy window with old code).

**Lock pattern:** `SELECT ... FROM public.gnet_bookings WHERE booking_id = p FOR UPDATE` as the per-booking mutex; model the advisory-lock idea on `outbox_claim` in 064. Enqueue the watchdog with `PERFORM public.outbox_enqueue('gnet.push','booking',id,'gnet.push:'||id||':s'||epoch, ...)` (same call shape `gnet_intake_new` in 105 uses for `gnet.price`; open it for the exact argument order before writing).

**Status writes (decline RPC):** `PERFORM public.advance_booking_status(booking,'pending','cancelled','admin',actor,'admin_gnet_decline')` (084).

### `lib/gnet-push.ts` (engine, rewrite)

**Analog:** current file. Keep the entry signature; callers replace `force: true` with `kind: 'update'`.

**Imports and loadPushDetails stay** (lines 1-77). Reuse verbatim: `MODEL_BY_CLASS`, `FLEET_COLOUR`, `PLATE_RE`, the "best effort, returns what is known" try/catch (lines 29-77). The chauffeur block built at lines 54-72 is what an `update` row resends (D-08).

**Never-throw outer shape to keep** (lines 111-126, 203-209):
```ts
if (bookingSource !== 'gnet') return
...
try {
  const svcSupabase = createSupabaseServiceClient()   // service client inside after()
  ...
} catch (err) {
  console.error(`${logTag} unexpected error`, { bookingId, error: err instanceof Error ? err.message : String(err) })
}
```

**Price rule to keep** (lines 167-170): agreed price wins, `.toFixed(2)`, never on CANCEL/NO_SHOW (add REJECT):
```ts
const agreed = Number(gnetRow.agreed_amount_eur)
const amount = Number.isFinite(agreed) && agreed > 0 ? agreed : Number(amountEur)
```
**Remove** the claim filter (lines 131-137), the per-booking `last_push_*` claim and the auto CLOSE (lines 175-180, D-13). **Move** the fee line (line 177) into one `priceFields(total)` builder used on every price-bearing message (D-18):
```ts
[{ type: 'CHARGE', code: 'base', description: 'Transfer, all inclusive', fee: totalAmount, currency: 'EUR' }]
```
Do not import `lead-sync` or `gnet-push-deliver` from this file (VPS guard).

### `lib/gnet-push-deliver.ts` (outbox handler)

**Analog:** `lib/gnet-price-deliver.ts` (verified).

**Imports/structure** (lines 1-12, 49-79): `OutboxRow`/`OutboxStoreError` from `outbox-store`, `retryLater, skip, type DispatchResult` from `dispatch-outcomes`, `type DispatchDeps` from `lead-sync` (type only), `parseOutboxKey`; module doc states it runs only inside the QStash dispatcher. Injected deps interface (`GnetPriceStore`, `GnetPriceDeps` with `store?`, `timeoutMs?`) so tests need no network.

**Constants precedent** (lines 31, 34): `export const GNET_PRICE_MAX_ATTEMPTS = 5`, `const DEFAULT_TIMEOUT_MS = 8000`. Mirror as `GNET_PUSH_MAX_AUTO_RETRIES` / `GNET_PUSH_RETRY_SECONDS = 60`.

**Outcome helpers** (lines ~99-162): `skip(row, d, 'booking_gone' | 'booking_closed' | 'already_priced')`, `d.store.complete(row.idempotency_key, 'failed', code)`, `d.store.complete(key,'sent',null)`, `retryLater(row, code, d)`. For D-10 do NOT use `retryLater` (60/300/900 ladder): reschedule flat 60 s via `d.store.reschedule` + `d.publish(key, {delaySeconds:60, dedupSuffix:`a${row.attempts}`})`. Outbox `last_error` codes must match `^[a-z0-9_]{1,40}$`.

**Dispatcher wiring** in `lib/lead-sync.ts` (166-172), put the `gnet.push` branch next to it, before the CRM gate:
```ts
if (row.event_type === 'gnet.price') {
  try { return await deliverGnetPrice(row, d, d.gnetPrice) }
  catch (err) { return handleFailure(row, err, d) }
}
```
**Key + label:** add `'gnet.push'` to the `OutboxEventType` union (outbox.ts line 26), a regex beside `GNET_PRICE_KEY` (line 52: `^gnet\\.price:(${UUID})(?::(u\\d{9,12}))?$`), a `parseOutboxKey` branch (line 90-91), a `gnetPushKey()` builder (lines 96-100), and `case 'gnet.push': return 'GNet push'` in `outbox-labels.ts` (line 34).

### `lib/gnet-client.ts` (REJECT, fees, timeout)

**Analog:** itself. `postOnce` (lines 125-155) is where `signal: AbortSignal.timeout(10_000)` goes (fetch options at 143-149). Add `'REJECT'` to `GnetStatus` (line 8) and `providerNote` to `buildStatusBody`. `GnetFee` type already exists (line 64); `GnetPushDetails.fees` carries the one-line array. Keep `PRESTIGO_TO_GNET_STATUS` as is (REJECT is not a booking status). Same timeout in `lib/gnet-token.ts` fetches (`fetchGatewayToken`, `fetchCoreLegacyToken`). Auth-refusal classification uses `GnetTokenError` codes (`gnet-token.ts` 10-14) and `GnetClientError` `AUTH_FAILED` (client 19-23).

### `app/api/admin/bookings/[id]/gnet-{decline,close,resend}/route.ts`

**Analog:** `partner-price/route.ts` (verified).

**Imports + guard** (lines 5-28):
```ts
import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { enforceMaxBody } from '@/lib/request-guards'
const idSchema = z.string().uuid()
async function guard(): Promise<{ userId: string | null } | NextResponse> {
  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return { userId: user?.id ?? null }
}
```
**Guard order** (lines 54-73): `enforceMaxBody(request, 2_000)` -> `guard()` -> uuid 400 -> `request.json()` try/catch 400 -> zod `safeParse` 422 with `details: parsed.error.flatten()`. Then load booking, 404 / `booking_source !== 'gnet'` -> 422.

**Zod money schema to copy for close `total_eur`** (lines 15-21): `.number().positive().max(100_000).refine(n => Math.abs(n*100 - Math.round(n*100)) < 1e-6, {message:'At most two decimals'})`; add `.strict()`. Decline schema: `reason` z.enum of presets + optional `comment` trimmed single-line max 300.

**Audit log + after() push** (lines 110-133):
```ts
const { error: auditError } = await supabase.from('booking_edit_audit_log').insert([{ booking_id, field, old_value, new_value, operator_id: auth.userId }])
if (auditError) console.error('[admin/...] audit insert failed:', auditError.message)
after(() => pushGnetForTransition({ bookingId: id.data, bookingSource: 'gnet', status, amountEur, logTag: '[partner-price:gnet-push]', force: true }))
```
Decline and close use their RPC / plan call then `after(() => drain...)`. Resend awaits one drain and returns per-code results. Partner-price modification: replace `force: true` with `kind: 'update'`; on `completed` store-only (Q3/C10).

### `lib/email.ts` + `sendGnetPushAlert`

**Analog:** `sendGnetNewPartnerAlert` (lines 861-893):
```ts
const manager = process.env.MANAGER_EMAIL
if (!manager) return
const oneLine = (v) => (v ?? '').replace(/[\r\n]+/g, ' ').trim()
const base = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com').trim()
const text = [ ... `Review it here: ${base}/admin/gnet/partners` ].join('\n')
try {
  const { error } = await getResend().emails.send({ from: 'PRESTIGO System <bookings@rideprestigo.com>', to: [manager], replyTo: manager, subject, text })
  if (error) console.error('Resend GNet new partner alert error:', error.name ?? 'unknown')
} catch { ... }
```
Plain text only, CR/LF stripped, never throws, log error name only.

### `lib/gnet-booking-info.ts` (read model)

**Analog:** itself. Extend `GNET_INFO_SELECT` (line 38, explicit columns, never `raw_payload`), add a `push` field to `AdminBookingGnet`, add one extra ledger query keyed on the same `ids`, and keep the "enrichment must never break the list" try/catch returning `rows` unchanged (lines 49-66).

### Components (markers, push block, dialogs)

**Analog:** `GnetPriceMarker` (`GnetBookingBits.tsx:595-620`): props `booking: Pick<AdminBooking,...'gnet'>`, a pure `gnetHasNoPrice(booking)` predicate exported next to it, used in `BookingsTable.tsx` (lines 12, 419, 906), and `TripEditPanel.tsx` (17, 275). Add `GnetPushMarker` (red failed / awaiting close / declined chip) beside it with an exported predicate, and mount it in the same three spots plus `dispatch/BoardCard.tsx`. Dialogs follow `CompleteTripDialog` (`inFlight` ref disables double submit). Render reason/comment/error as React text only. Keep ranks/labels in `lib/gnet-push-state.ts` so client components can import them.

### Tests

- Engine/deliver: model on `tests/gnet-price-deliver.test.ts` (header comment, injected store, `dispatchOutboxKey`, `parseOutboxKey`, `outboxEventLabel` assertions, `@vitest-environment node`).
- Migration text contract: `tests/migration-110.test.ts` (`loadMigration`, `latestFunctionBody`, `bodyIn`, `norm`, `tryLoad` returns '' so a missing file fails on expectation).
- VPS guard: add an entry beside `tests/infra-vps-isolation-guard.test.ts:139-143` for `lib/gnet-push-deliver.ts` (reason >= 20 chars, same wording style).
- Rewrite claim-filter cases in `tests/gnet-push.test.ts`, mock shapes in `tests/gnet-status-push.test.ts`, body assertions in `tests/gnet-client.test.ts` (add `fees`).

## Shared Patterns

### Never block the caller
**Source:** `lib/gnet-push.ts:203-209`. Every push runs in `after()` with the service client and swallows errors. Apply to all four callers and the new routes.

### Admin route guard order
**Source:** `partner-price/route.ts:54-73` (size -> 401/403 -> 400 -> 422). Apply to decline, close, resend.

### SECURITY DEFINER RPC hardening
**Source:** `105_gnet_intake.sql:199-246`. Apply to every function in 111.

### Single status writer
`bookings.status` only through `advance_booking_status`; the decline RPC calls it, partner CANCEL (`farmin/route.ts:202-207`) currently writes directly and only needs `exchange_closed_code='PARTNER_CANCEL'` stamped.

### Plain-text operator alerts
**Source:** `lib/email.ts:861-893`. Apply to sign-in and retries-exhausted mails.

### Amount rule
Agreed price wins (`gnet-push.ts:167-170`); no price literal in `app/` or `components/` (prefill comes from the API).

## No Analog Found

| File | Role | Reason |
|---|---|---|
| Per-code delivery ledger + plan/claim/record RPC trio in 111 | queue | No per-row lease/claim queue exists besides `outbox_claim` (064); copy its lock idea, design is in RESEARCH Patterns 1-2 |
| `gnet_claim_auth_alert` throttle (CAS on `integration_config`) | utility | No CAS-throttle RPC exists; RESEARCH Pattern 7 has the shape |

## Metadata

**Analog search scope:** `lib/`, `app/api/admin/bookings/[id]/`, `components/admin/gnet/`, `supabase/migrations/`, `tests/`
**Files read in full or by range:** `lib/gnet-push.ts`, `lib/gnet-price-deliver.ts` (ranges), `partner-price/route.ts`, `lib/gnet-booking-info.ts`, `lib/outbox.ts` (ranges), `lib/lead-sync.ts` (150-200), `lib/email.ts` (861-893), `105_gnet_intake.sql` (194-250), `GnetBookingBits.tsx` (592-620), `lib/gnet-client.ts` (125-175)
**Pattern extraction date:** 2026-12-18
