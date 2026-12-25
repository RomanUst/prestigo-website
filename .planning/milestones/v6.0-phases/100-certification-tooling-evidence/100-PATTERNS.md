# Phase 100: Certification Tooling & Evidence - Pattern Map

**Mapped:** 2026-12-22
**Files analyzed:** 58 new or modified (grouped into 13 families)
**Analogs found:** 52 / 58 (every analog path below is git-tracked in this worktree; the primary ones were checked with `git ls-files --error-unmatch`)

All paths are relative to the worktree root `/Users/romanustyugov/Desktop/Prestigo-wt-phase97`. Line numbers are those of
the files as read on 2026-12-22 on branch `docs/97-context`.

## Conventions that apply to every plan

| Rule | Source |
|---|---|
| Commits: `test(100-NN): failing tests for <thing>` (RED) then `security(100-NN): <what is now true>` for anything touching auth, grants, RLS, the log, the purge, driver notices; `fix(100-NN): …` for screen wording and layout; `docs(100-NN): …` for summaries | `git log` of Phase 99: `1bb606e9 test(99-19): failing tests for partner chips…` → `b8f277b2 fix(99-19): partner chips fit…`; `0804050a test(99-17)…` → `f3121628 security(99-17)…` |
| Logs carry a tag, ids and a code. Never `error.message`, never partner text, never a transaction id | `app/api/admin/bookings/[id]/audit-log/route.ts:39-40`; `lib/partner-notice-email.ts:33` |
| Admin and driver screens: hard-coded English literals as module constants; no `useTranslations`, no `messages/*.json` key | `components/admin/fleet/FleetSwitchOffDialog.tsx:24-32` |
| No `€` literal and no typed amount in `app/` or `components/` (pre-commit hook) | project `CLAUDE.md` |
| No hex / rgb / named colours in admin or driver `.ts(x)`; only `var(--admin-*)` / `var(--status-*)` | `tests/admin-no-hardcoded-colors.test.ts:23-29` (scan roots include `app/(internal)/driver/trip`, `app/(internal)/driver/(cabinet)`, `components/driver`) |
| Migrations 104-117 are never edited from this phase; a live function changes by a new file that restates its body verbatim plus the addition | `supabase/migrations/115_stop_marks.sql:218-223`, `tests/migration-115.test.ts:248-251` |
| Executors cannot run SQL: every SQL plan ships a text test and a rolled-back smoke file | `tests/migration-116.test.ts:10`, `99-01-smoke-116.sql:1-8` |

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `supabase/migrations/118_gnet_test_flag.sql` (columns, stamp trigger, switch + preview RPC, assignment guard trigger, `stats_trips`, `admin_search_bookings`) | migration | transactional CRUD | `116_gnet_partner_changes.sql` (header, columns, RPC, grants); `063_bookings_gcal_sync_trigger.sql` (trigger function + trigger); `089_admin_search_bookings_hide_cancelled.sql` (defaulted argument); `084_booking_statuses_status_log.sql:535-596` (`stats_trips`); `113_fleet_vehicle_assignment.sql:91,164` (preview + act pair) | exact |
| `supabase/migrations/119_gnet_purge_exchange_log.sql` (run table, list + delete, log CHECKs + index, `erasure_anonymise_person`) | migration | batch delete, transform | `115_stop_marks.sql:218-587` (erasure re-creation); `116:70-116` (new table); `107:75-120` (the log table) | role-match (purge core has no analog) |
| `tests/migration-118.test.ts`, `tests/migration-119.test.ts` | test | transform | `tests/migration-116.test.ts`, `tests/migration-115.test.ts`, `tests/helpers/latest-migration.ts` | exact |
| `tests/migration-115.test.ts` (line 244), `tests/erasure.test.ts` (193-207), `tests/erasure-migration.test.ts` | test (changed pin) | transform | `tests/migration-109.test.ts:244-268` (how 109's pin was re-pointed when 115 superseded it) | exact |
| `100-NN-smoke-118.sql`, `100-NN-smoke-119.sql` | test (rolled-back smoke) | batch | `99-01-smoke-116.sql`, `99-04-smoke-117.sql` | exact |
| `scripts/gnet-test-purge.sh` + `tests/gnet-test-purge-script.test.ts` | utility (owner-run) | request-response | `scripts/gnet-farmin-latency-check.sh` + `tests/gnet-farmin-latency-script.test.ts` | role-match (typed confirmation has no analog) |
| `lib/gnet-test-flag.ts` + `tests/gnet-test-flag.test.ts` | utility (pure) + static coverage test | transform | `lib/fleet.ts:12-40` (pure rule + constants); `tests/gnet-pickup-tz-confinement.test.ts` (source scan) | role-match |
| `lib/gnet-exchange-log.ts` + `tests/gnet-exchange-log.test.ts` | service (writer, owns its `after()`) | event-driven | `lib/partner-notice-email.ts:26-42` (`logStep`), `lib/gnet-partner-notify.ts:1-54` | role-match (redaction walker has no analog) |
| `app/api/gnet/farmin/route.ts` (POST → wrapper + `handleFarmIn(req, trace)`) | route | request-response | itself (`:215-243`) | exact |
| `tests/gnet-farmin.test.ts` (new mock + cases) | test | request-response | itself (`:47-68`) | exact |
| `lib/gnet-client.ts` (`onAttempt` on `GnetPushDetails`, `postOnce`), `lib/gnet-push.ts` (`drainGnetPushes`, alert flag reader) | service | request-response | themselves (`gnet-client.ts:103-119,192-222,251-258`; `gnet-push.ts:233-252,595-625,758-778`) | exact |
| `lib/gnet-exchange-read.ts`, `app/api/admin/bookings/[id]/gnet-evidence/route.ts` | service / route (read) | CRUD read | `app/api/admin/bookings/[id]/audit-log/route.ts` | exact |
| `app/api/admin/gnet/exchange-log/route.ts`, `…/[id]/route.ts` | route (read, paged) | CRUD read | `app/api/admin/custom-tours/route.ts` + `lib/custom-tours/admin-store.ts:83-99,134-169` (keyset cursor); `audit-log/route.ts` (guard) | role-match |
| `app/api/admin/gnet/partners/[id]/test/route.ts` (GET preview, POST switch) | route | request-response | `app/api/admin/fleet/[id]/trips/route.ts` (preview) + `app/api/admin/fleet/[id]/route.ts:29-117` (confirmed act) + `gnet-change-reviewed/route.ts` (RPC with operator id) | exact |
| `app/api/admin/stats/route.ts` + `tests/admin-stats-main.test.ts` | route | CRUD read | itself (`:103-121`); test mocks from `tests/admin-bookings.test.ts` (`supabaseAuthStub`) | exact / role-match |
| `lib/google-calendar.ts` + `tests/google-calendar-sync.test.ts` | service | request-response | itself (`:51-57, 309-345`) | exact |
| `app/api/admin/bookings/[id]/assign/route.ts` + `tests/admin-assign-gnet.test.ts` | route | request-response | itself (`:54-136`) | exact |
| Driver senders: `vehicle/route.ts`, `fleet/[id]/route.ts`, `lib/fleet-release-notify.ts`, `lib/driver-offer.ts`, `lib/driver-accept-email.ts`, `lib/driver-cabinet/offer-notify.ts`, `reminder-24h/route.ts`, `reminder-2h/route.ts`, `lib/gnet-partner-notify.ts`, `lib/gnet-partner-notice-catchup.ts`, `lib/payments/cancel.ts` | service | event-driven | themselves; guard shape `lib/gnet-partner-notify.ts:130-133` | exact |
| `lib/email.ts` (`testSubject`, `isTest` on two alerts) | service | request-response | `sendGnetPushAlert` `lib/email.ts:914-946` | exact |
| `app/api/admin/drivers/route.ts`, `…/[id]/route.ts`, `components/admin/DriverForm.tsx` | route / component | CRUD | themselves (`drivers/[id]/route.ts:7-60`) | exact |
| `app/api/admin/bookings/route.ts` (`test` query → `p_test`), `components/admin/BookingsTable.tsx`, `BookingsWorkspace.tsx` | route / component | CRUD read | `route.ts:286-311` (`hideCancelled`), `BookingsTable.tsx:515-521,731-746` | exact |
| `components/admin/gnet/GnetTestBadge.tsx` + `tests/gnet-test-badge.test.tsx` | component | transform | `components/admin/gnet/GnetPartnerChangeMarker.tsx` + `tests/gnet-partner-marker.test.tsx` | exact |
| `components/admin/dispatch/BoardCard.tsx`, `DispatchCalendar.tsx`, `BookingDetailPanel.tsx`, `GnetBookingBits.tsx` (`GnetPartnerValue`) | component | transform | `BoardCard.tsx:270-279`, `BookingDetailPanel.tsx:376-398` | exact |
| `components/admin/gnet/GnetPartnersPanel.tsx` + new confirm dialog | component | request-response | `components/admin/fleet/FleetSwitchOffDialog.tsx`, `GnetRemoveMappingDialog.tsx` | exact |
| `components/admin/gnet/GnetEvidenceSection.tsx`, `GnetExchangeList.tsx` + tests | component | request-response (lazy read) | `components/admin/BookingChangeHistory.tsx:118-208` (fetch state machine), `GnetPartnerChangesBlock.tsx`, `GnetPushBlock.tsx:213-232` | role-match (disclosure + JSON viewer have no analog) |
| `components/admin/gnet/GnetExchangeLogPanel.tsx`, `app/(internal)/admin/(dashboard)/gnet/exchange-log/page.tsx`, `GnetTabs.tsx` | component / page | CRUD read | `GnetPartnersPanel.tsx`, `gnet/partners/page.tsx`, `GnetTabs.tsx:9-12` | exact |
| Driver screens: `lib/driver-cabinet/{offers,rides,ride-detail}.ts`, `TripScreenForToken.tsx`, `TripScreen.tsx`, `components/driver/RideList.tsx`, `driver/response/page.tsx` | loader / component | CRUD read | `lib/driver-cabinet/rides.ts:23-24`, `RideList.tsx:95-100`, `TripScreen.tsx:781` | exact |
| `lib/erasure-store.ts` (`AnonymiseCounts`, `COUNT_KEYS`) | service | transform | itself (`:176-203`) | exact |
| `lib/outbox-store.ts`, `lib/lead-sync.ts`, `lib/sync-resolve.ts` (A-05 skip guards) | service | event-driven | themselves (`skip(row, d, 'source_missing')` at `lib/lead-sync.ts:322`) | exact (not re-read here; cited from RESEARCH Open Question 3) |
| `100-NN-PLAN.md` (live apply), `100-NN-LIVE-APPLY.md` | planning artifact | checkpoint | `99-11-PLAN.md`, `99-11-LIVE-APPLY.md` | exact |
| `100-NN-PLAN.md` (owner actions), `100-OWNER-ACTIONS.md` | planning artifact | checkpoint | `99-12-PLAN.md`, `99-OWNER-ACTIONS.md` | exact |

---

## Pattern Assignments

### 1. `supabase/migrations/118_gnet_test_flag.sql` and `119_gnet_purge_exchange_log.sql` (migration)

**Header and section style.** Analog: `supabase/migrations/116_gnet_partner_changes.sql:1-33`.
```sql
-- Migration 116: gnet_partner_changes
-- Phase 99 (plan 99-01; CHG-01, CHG-02, CHG-03) - the database side of a partner CANCEL and the schema the later Phase 99
-- plans build on.
-- Decisions: D-01 (…), D-02 (…)
--
-- Schema FILE only - applied LIVE by the orchestrator through the Supabase MCP (plan 99-11), with the rolled-back smoke
-- 99-01-smoke-116.sql run right after.
-- Additive for the deployed code: one new table, nullable columns and new functions only. 104-115 are live and not
-- edited.
--
-- What this file adds:
--   1. booking_edit_audit_log.source          who wrote a history row ('gnet_partner'); office rows stay NULL
--   …
-- Rules kept here: TEXT + CHECK, never ENUM; every object name is schema qualified; SECURITY DEFINER functions set an
-- empty search_path and are never executable by PUBLIC, anon or authenticated (REVOKE after every CREATE OR REPLACE: a
-- re-created definer function gets PUBLIC EXECUTE again).

-- == 1. booking_edit_audit_log.source =================================================================================
```
Copy: `-- Migration NNN: <name>`, the plan and requirement ids, the decision list, "Schema FILE only … applied LIVE … with
the rolled-back smoke", "Additive for the deployed code", the numbered "What this file adds" list, the "Rules kept here"
paragraph, and one `-- == N. title ====` banner per object. Plain ASCII hyphens in comments.

**Additive column.** `116:35-36` and `107:123-124`:
```sql
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;
```
Use this exact shape for `drivers.is_test boolean NOT NULL DEFAULT false` and `gnet_partners.evidence_hold boolean NOT NULL
DEFAULT true` (constant default = metadata-only add, comment at `107:17`). A named CHECK added later is guarded by a
`DO $$ … IF NOT EXISTS (SELECT 1 FROM pg_constraint …) … $$;` block (`116:38-49`); use it for the two body-size CHECKs on
`gnet_exchange_log` in 119.

**New table (purge run record).** Two conventions exist; pick ONE and pin it in the text test and the smoke:
- newest, `116:113-116` — RLS on, no policy, table rights revoked:
```sql
-- Service role only: RLS with no policy denies every row, and the public keys hold no table rights either.
ALTER TABLE public.gnet_partner_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.gnet_partner_events FROM anon, authenticated;
```
  Its test: `tests/migration-116.test.ts:168-170` (`not.toMatch(/CREATE POLICY …/)`); its smoke: `99-01-smoke-116.sql:465-475`
  (`relrowsecurity`, `count(*) … pg_policies … n <> 0`, `has_table_privilege`).
- older, `107:98-120` and `115:54-76` — four explicit `USING (false)` / `WITH CHECK (false)` policies, tested by
  `expectDenyAll` (`tests/gnet-data-model-migration.test.ts:40-47`).
Recommended: the 116 form (latest, and its smoke step can be copied unchanged).

**SECURITY DEFINER function + grants.** `116:422-459`:
```sql
CREATE OR REPLACE FUNCTION public.gnet_partner_mark_reviewed(
  p_booking_id uuid,
  p_operator_id uuid,
  p_event_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  …
  RETURN jsonb_build_object('status', 'reviewed', 'count', v_count);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_partner_mark_reviewed(uuid, uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gnet_partner_mark_reviewed(uuid, uuid, uuid[]) TO service_role;
```
Rules: full argument list in both statements; answers are `jsonb_build_object('status', '<word>', …)`; an internal helper
that only definer functions call also loses `service_role` (`116:184-185`: `… FROM PUBLIC, anon, authenticated,
service_role;`). The operator id is a `uuid` parameter here and a `text` parameter in `fleet_deactivate_vehicle(p_vehicle_id
uuid, p_actor_id text)` (`113:164`); RESEARCH names `gnet_partner_set_test(…, p_actor uuid)` and
`gnet_test_purge_delete(…, p_actor text)` — keep those two types (the script has no session, so text).

**Write `AS $$ … $$;` with the closing `$$;` at column 0, never `$function$`.** Both text-test helpers depend on it:
`tests/helpers/latest-migration.ts:42-46` looks for `AS $$` then `$$;`, and `bodyIn` (`tests/migration-116.test.ts:22-27`)
looks for `'\n$$;'`. Migration 089 uses `AS $function$ … $function$;` (`089:36,93`), so `latestFunctionBody('admin_search_bookings')`
cannot see the 089 definition today. Consequences for 118: (a) write the re-created `admin_search_bookings` with `$$`;
(b) "the 089 body verbatim plus `p_test`" must be asserted by reading file 089 directly and normalising the delimiter
(`.replace(/\$function\$/g, '$$$$')` then `norm`), not through `latestFunctionBody`; (c) never place a `$function$`
function before `$$` functions in the same file, or the helper slices across two functions.

**Defaulted-argument extension of an RPC.** Analog: `089_admin_search_bookings_hide_cancelled.sql:13-35, 58-62, 95-97`.
```sql
-- A new argument is a new signature, so the eight-argument function is dropped first: leaving both would make
-- an eight-argument call ambiguous. A re-created SECURITY DEFINER function gets the default PUBLIC EXECUTE
-- back, so it is revoked again; only service_role may call it.
DROP FUNCTION IF EXISTS public.admin_search_bookings(text, text, text, text, text, text, integer, integer);

CREATE OR REPLACE FUNCTION public.admin_search_bookings(
  …
  p_limit      integer DEFAULT 20,
  p_hide_cancelled boolean DEFAULT false
)
 RETURNS TABLE(rows jsonb, total_count bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
…
      AND (
        NOT COALESCE(p_hide_cancelled, false)
        OR b.status <> 'cancelled'
        OR b.fee_case_status = 'pending'
      )
…
REVOKE EXECUTE ON FUNCTION public.admin_search_bookings(text, text, text, text, text, text, integer, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_search_bookings(text, text, text, text, text, text, integer, integer, boolean) TO service_role;
```
118 repeats the recipe one step on: `DROP FUNCTION IF EXISTS …(text, text, text, text, text, text, integer, integer, boolean);`,
the ten-argument form with `p_test text DEFAULT NULL` last, one new `AND ( … )` clause beside the hide-cancelled one, the
search_path kept as `TO 'public', 'pg_temp'` (this function is the one exception to the empty search_path), REVOKE and
GRANT with the ten types. Keep `OR b.client_email ILIKE v_like` exactly once (pinned at
`tests/admin-search-bookings-hide-cancelled.test.ts:34`).

**Verbatim re-creation plus one clause (`stats_trips`).** Source to restate: `084_booking_statuses_status_log.sql:535-581`;
its grants `084:590, 596`. The one change is a third line in the WHERE:
```sql
  WHERE b.leg IS DISTINCT FROM 'return'
    AND b.status IN ('confirmed', 'assigned', 'en_route', 'on_location', 'on_board', 'completed');
```
`LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''` stay. Keep the status list as the LAST `IN (...)` list of the
body: `tests/booking-status-parity.test.ts:95` reads it with `parseLastStatusInList(latestFunctionBody('stats_trips'))`.

**Verbatim re-creation plus insertions (`erasure_anonymise_person`).** Source: `115_stop_marks.sql:223-587`. The statement
the new one follows, `115:339-343`:
```sql
  UPDATE public.gnet_bookings g
     SET raw_payload = '{}'::jsonb, last_push_error = NULL
   WHERE g.booking_id = ANY (v_ids)
     AND (g.raw_payload <> '{}'::jsonb OR g.last_push_error IS NOT NULL);
  GET DIAGNOSTICS n_gnet = ROW_COUNT;
```
Counter declaration style `115:238` (`n_gnet    integer := 0;`), returned key `115:553` (`'gnet_payloads_scrubbed', n_gnet,`),
grants `115:586-587`. 119 = that body + one `n_xlog integer := 0;` line + one statement block + one key
`'exchange_log_scrubbed', n_xlog`. Three insertions, each removable by `String.replace` in the test (see family 2).

**Trigger function + trigger.** Analog: `063_bookings_gcal_sync_trigger.sql:71-86, 100-105`.
```sql
CREATE OR REPLACE FUNCTION public.notify_assignment_gcal_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.gcal_sync_post(NEW.booking_id);
  RETURN NEW;
END;
$$;

-- SECURITY DEFINER functions get PUBLIC EXECUTE by default — revoke it.
REVOKE EXECUTE ON FUNCTION public.notify_assignment_gcal_sync() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS driver_assignments_gcal_sync ON public.driver_assignments;
CREATE TRIGGER driver_assignments_gcal_sync
  AFTER INSERT OR UPDATE OF status
  ON public.driver_assignments
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_assignment_gcal_sync();
```
Use for `gnet_bookings_stamp_test` (AFTER INSERT, see RESEARCH "Stamp trigger (118)") and for the assignment guard
(BEFORE INSERT on `driver_assignments`). A raising trigger: `085_payment_state_card_on_file.sql:169-184`
(`RAISE EXCEPTION 'booking_payment_events is append-only';`) — copy its shape with a fixed lower-case message that holds
no row data. `DROP TRIGGER IF EXISTS` before `CREATE TRIGGER` is the one DROP allowed in an otherwise additive file; the
scope test of 116 forbids DROP (`tests/migration-116.test.ts:64-65`), so the 118 scope test must allow exactly
`DROP TRIGGER IF EXISTS <the two new names>` and `DROP FUNCTION IF EXISTS public.admin_search_bookings(<nine types>)`.
Do NOT re-create `driver_assignments_gcal_sync` or `bookings_gcal_sync`: `tests/migration-113.test.ts:316` pins the
113 trigger text.

**Calendar re-sync from the switch RPC.** Call the existing sender, `063:21-50`: `PERFORM public.gcal_sync_post(id);`.
It is a no-op without the two vault secrets (`063:36-38`) and queues through pg_net (sent at commit).

**Preview + act pair.** Analog: `113_fleet_vehicle_assignment.sql:91` (`fleet_vehicle_trips(p_vehicle_id uuid)`, read-only
preview) and `113:164` (`fleet_deactivate_vehicle(p_vehicle_id uuid, p_actor_id text)`, the write). `gnet_partner_test_preview`
and `gnet_partner_set_test` are the same pair. Lock order inside a decision RPC: `99-PATTERNS.md` "Lock order" (first
`gnet_*` row `FOR UPDATE`, then `bookings`).

**Catalogue checks.** No function in the repo reads `pg_constraint` for foreign keys at run time. The only precedents are
the existence checks `116:40-44` (`SELECT 1 FROM pg_constraint c WHERE c.conname = … AND c.conrelid = …::regclass`) and
the smoke's catalogue reads (`99-01-smoke-116.sql:459-461` `pg_get_triggerdef`, `:466-467` `pg_class` / `pg_policies`).
Use RESEARCH Pattern 4 and Open Question 1 for the query; treat it as no-analog (see the last section).

**Existing tests these two files will move:** `tests/migration-115.test.ts:244`; `tests/erasure.test.ts:193-207`;
`tests/erasure-migration.test.ts:190-200` (reads which body? it lists keys with `toContain`, stays green);
`tests/booking-status-migration.test.ts:242`, `tests/booking-status-parity.test.ts:95` (stay green if the body is verbatim);
`tests/admin-search-bookings-hide-cancelled.test.ts` and `tests/admin-search-bookings-email.test.ts` (read file 089, stay
green, no longer describe the live function → re-assert both clauses in `tests/migration-118.test.ts`);
`tests/gnet-data-model-migration.test.ts:225-228` (pins 107 only, untouched).

---

### 2. `tests/migration-118.test.ts`, `tests/migration-119.test.ts` and the pins that move (test)

**Analog:** `tests/migration-116.test.ts:1-70` and `tests/migration-115.test.ts:230-280`.

**Skeleton** (`tests/migration-116.test.ts:1-43`):
```typescript
// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { loadMigration } from './helpers/latest-migration'

// A missing file yields '' so every assertion fails on its expectation instead of crashing the suite.
function tryLoad(name: string): string {
  try {
    return loadMigration(name)
  } catch {
    return ''
  }
}

/** The text of the one definition of `name` inside a single (comment-stripped) migration file. */
function bodyIn(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  if (start < 0) return ''
  const close = sql.indexOf('\n$$;', sql.indexOf('AS $$', start))
  return sql.slice(start, close + 4)
}

const norm = (t: string) => t.replace(/\s+/g, ' ').trim()

/** Positions of `parts` in `text`, each searched after the previous one; -1 marks a part that is missing or earlier. */
function positions(text: string, parts: string[]): number[] { … }

const m116 = tryLoad('116_gnet_partner_changes.sql')
const flat = norm(m116)
const fn = (name: string) => norm(bodyIn(m116, name))
```
`tryBody` (`tests/migration-115.test.ts:20-26`) wraps `latestFunctionBody` the same way. `positions` is the tool for
"log rows are deleted before `gnet_bookings`, `gnet_bookings` before `bookings`" (purge order) and for lock order.

**Scope block to copy** (`tests/migration-116.test.ts:51-70`, `tests/migration-115.test.ts:55-58`):
```typescript
  it('uses TEXT + CHECK, never an ENUM type', () => {
    expect(m116).not.toMatch(/CREATE\s+TYPE/i)
  })
  it('grants nothing to the public roles', () => {
    expect(m116).not.toMatch(/GRANT [^;]* TO (PUBLIC|anon|authenticated)/)
  })
  …
  it('creates exactly driver_mark_stop and re-creates erasure_anonymise_person', () => {
    const names = [...m115.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])
    expect(names.sort()).toEqual(['driver_mark_stop', 'erasure_anonymise_person'])
  })
```
The exact-name list is the guard that 118 does not re-create `gnet_intake_new` (A-10) and that neither file touches 116 /
117 functions.

**"Verbatim plus N insertions"** (`tests/migration-115.test.ts:231-251`):
```typescript
  const body115 = bodyIn(m115, 'erasure_anonymise_person')
  const body109 = bodyIn(m109, 'erasure_anonymise_person')

  // Comment lines are stripped by loadMigration, so the added statement is followed by one blank line.
  const ADDED =
    '  UPDATE public.booking_stop_marks m\n' +
    …
    '     AND (m.arrived_lat IS NOT NULL OR m.left_lat IS NOT NULL);\n\n'

  it('is the 109 definition verbatim plus exactly one statement', () => {
    expect(body115).toContain(ADDED)
    expect(body115.replace(ADDED, '')).toBe(body109)
  })
```
For several insertions use the loop of `tests/migration-109.test.ts:270-276` (`for (const stmt of ADDED) { expect(reverted).toContain(stmt); reverted = reverted.replace(stmt, '') }`).
Note `stripComments` (`tests/helpers/latest-migration.ts:17-22`) drops whole-line `--` comments only: a trailing comment on
a code line stays and breaks the equality, so write the added SQL without trailing comments.

**Grant assertions** (`tests/migration-115.test.ts:274-279`):
```typescript
    expect(body115).toContain('SECURITY DEFINER')
    expect(body115).toContain("SET search_path = ''")
    expect(m115).toContain('REVOKE EXECUTE ON FUNCTION public.erasure_anonymise_person(uuid) FROM PUBLIC, anon, authenticated;')
    expect(m115).toContain('GRANT EXECUTE ON FUNCTION public.erasure_anonymise_person(uuid) TO service_role;')
```
plus the order check `tests/migration-115.test.ts:226` (REVOKE index > CREATE index). One such block per created or
re-created function, trigger functions included.

**Parity with TypeScript.** `tests/migration-116.test.ts:4` imports `ALLOWED_VEHICLE_CLASSES` from `@/lib/fleet` and
`tests/migration-117.test.ts:4` imports `CHANGE_FIELDS`. Do the same for: the purge allow-list (a TS constant in the test
equal to the table list in the SQL), the kind values of `lib/gnet-exchange-log.ts` against `^[a-z_]{1,40}$`, and the
calendar-active status list used by `gnet_partner_set_test` against `084:310`.

**How an older pin is re-pointed when a later file supersedes it.** Precedent, `tests/migration-109.test.ts:244-268`
(commit `a9c98393 security(98-03): erasure nulls stop-mark positions…` changed it in the same commit as the new file):
```typescript
describe('109 erasure_anonymise_person', () => {
  const m096 = tryLoad('096_quote_tour_lines.sql')
  // Migration 115 (Phase 98, plan 98-03) re-creates this function with one more statement (tests/migration-115.test.ts), so
  // these tests pin the 109 definition itself, not the live one.
  const latest = bodyIn(m109, 'erasure_anonymise_person')
  …
  it('the 109 definition is not the 096 one and is superseded by 115 (pinned in tests/migration-115.test.ts)', () => {
    expect(latest).not.toBe(bodyIn(m096, 'erasure_anonymise_person'))
    expect(tryBody('erasure_anonymise_person')).not.toBe(latest)
  })
```
and `tests/migration-109.test.ts:43-49` (`'is superseded by 110 (pinned in tests/migration-110.test.ts)'`).
Apply to `tests/migration-115.test.ts:242-246`: the title becomes "…is superseded by 119 (pinned in
tests/migration-119.test.ts)", line 244 becomes `expect(tryBody('erasure_anonymise_person')).not.toBe(body115)`, a comment
names the superseding plan; everything else in that describe already reads `body115` and stays. The change goes in the
SAME commit as the 119 erasure re-creation (the tree must stay green after every plan).
`tests/migration-109.test.ts:192` breaks only if `gnet_intake_new` is re-created; A-10 chose the trigger, so it is not
touched — the 118 scope test's exact function-name list keeps it that way.

**TypeScript side of the new counter.** `lib/erasure-store.ts:176-192` (`COUNT_KEYS`) and the `AnonymiseCounts` type
(`:48`). `tests/erasure.test.ts:193-207` builds a fully typed `AnonymiseCounts` literal: adding the key to the type
without adding it there adds a `tsc` error (baseline is 25, all in `tests/`).

---

### 3. Rolled-back smokes `100-NN-smoke-118.sql`, `100-NN-smoke-119.sql` (test, batch)

**Analog:** `.planning/phases/99-partner-updates-cancellations/99-01-smoke-116.sql` (500 lines) and `99-04-smoke-117.sql`.

**Header** (`99-01-smoke-116.sql:1-12`):
```sql
-- Rolled-back smoke of migration 116 (Phase 99, plan 99-01; extended by plan 99-13).
-- Run by the orchestrator through the Supabase MCP AFTER 116 is applied (plan 99-11).
-- Leaves nothing behind: the block ends in RAISE EXCEPTION, which rolls back every row it wrote (bookings,
-- gnet_bookings, driver_assignments, drivers, ledger rows, partner events, history rows, queued pg_net calls).
-- Any failed check raises SMOKE_FAIL_116 <token> instead of SMOKE_OK_116.
-- Success looks like an error whose message starts with: SMOKE_OK_116
-- No real personal data: Smoke / Test / +999000000000 / example.invalid only. Throwaway GNet bookings are made through
-- gnet_intake_new (transaction ids SMOKE-99-01-A..H, account SMOKE-99-01), as the 95..98 smokes do.
-- What it proves (one token per rule):
--   threshold_exact        too_close at exactly pickup - 1 hour, NULL one second earlier (D-01)
```
then one line per token (the token list for 118 / 119 is in `100-VALIDATION.md:93-94`).

**Body** (`99-01-smoke-116.sql:42-52, 83, 87-94, 498-500`):
```sql
DO $$
DECLARE
  r      text := '';
  bk     jsonb := jsonb_build_object(
    'trip_type', 'transfer', 'passengers', 2, 'luggage', 1,
    'pickup_date', '2099-01-01', 'pickup_time', '10:00',
    'origin_address', 'Smoke A', 'destination_address', 'Smoke B',
    'client_first_name', 'Smoke', 'client_last_name', 'Test',
    'client_email', 'smoke@example.invalid', 'client_phone', '+999000000000'
  );
  actor  text := '00000000-0000-0000-0000-000000000099';
  …
BEGIN
  -- Step 1: threshold_exact.
  …
    IF s2 IS DISTINCT FROM 'too_close' THEN RAISE EXCEPTION 'SMOKE_FAIL_116 threshold_exact % at the mark: %', s, s2; END IF;
  …
  r := r || 'threshold_exact ';
  …
  -- Step 28: roll everything back.
  RAISE EXCEPTION 'SMOKE_OK_116 %', r;
END $$;
```
One `DO $$ … END $$;` block, one transaction, no `BEGIN;` / `ROLLBACK;` / `SAVEPOINT` statements. Each step: a comment
`-- Step N: <token>.`, checks that `RAISE EXCEPTION 'SMOKE_FAIL_<nnn> <token> <detail> %'`, then `r := r || '<token> ';`
(token + one space). The last statement raises `SMOKE_OK_<nnn> %` with `r`, so success is an error whose message lists
every token that passed.

**"This must be refused" step** (`99-01-smoke-116.sql:434-439, 451-456`):
```sql
  BEGIN
    UPDATE public.gnet_bookings SET reference_calc_state = 'running' WHERE booking_id = bkF;
    RAISE EXCEPTION 'SMOKE_FAIL_116 reference_columns state outside the list was accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
```
Use this for `assign_guard_both_ways` (the guard trigger's exception; catch its specific condition, not `OTHERS`, or the
`SMOKE_FAIL` raise would be swallowed too) and for the body-size CHECKs.

**rls and grants steps** — copy `99-01-smoke-116.sql:465-496` verbatim with the new names:
```sql
  SELECT c.relrowsecurity INTO b FROM pg_class c WHERE c.oid = 'public.gnet_partner_events'::regclass;
  SELECT count(*) INTO n FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = 'gnet_partner_events';
  IF b IS NOT TRUE OR n <> 0
     OR has_table_privilege('anon', 'public.gnet_partner_events', 'SELECT')
     …
  FOREACH s IN ARRAY ARRAY['public.gnet_apply_cancel(uuid)', 'public.gnet_partner_mark_reviewed(uuid, uuid, uuid[])'] LOOP
    IF has_function_privilege('anon', s, 'EXECUTE')
       OR has_function_privilege('authenticated', s, 'EXECUTE')
       OR NOT has_function_privilege('service_role', s, 'EXECUTE') THEN
      RAISE EXCEPTION 'SMOKE_FAIL_116 grants %', s;
    END IF;
  END LOOP;
```
(`n <> 0` policies matches the 116 RLS convention; if the plan picks the 107 four-policy form the check is `n <> 4`.)

**Trigger text check** (`99-01-smoke-116.sql:459-463`): `SELECT pg_get_triggerdef(t.oid) INTO tg FROM pg_trigger t WHERE
t.tgrelid = 'public.bookings'::regclass AND t.tgname = 'bookings_gcal_sync';` — the model for proving the two new triggers
exist on `gnet_bookings` and `driver_assignments`.

**Single-transaction lessons (binding for the new smokes).**
- `now()` is constant for the whole block. A step that needs two instants passes the clock as a parameter
  (`116:129-130` "The clock is a parameter so the smoke can prove the exact second") or uses explicit timestamps
  (`99-01-smoke-116.sql:348-350`: `now() - interval '2 hours'`). A step that cannot fail inside one transaction is labelled
  as sanity only and the proof is the text test (`99-04-smoke-117.sql:57-60`, token `history_time_equals_event`).
- Nothing may order by `created_at`: the purge fingerprint and every "which row" read order by id (`100-VALIDATION.md:28`).
- A count taken twice around a call can be disturbed by another session; say so and name a `_skipped` token for a missing
  queue table (`99-04-smoke-117.sql:53-56`, `refused_no_calendar_call`). `calendar_queued` in smoke 118 has the same
  exposure.
- A helper object created inside the block (a throwaway table with a foreign key for `purge_unknown_dependent`) is rolled
  back with it; the header must say so (`99-04-smoke-117.sql:3-5`: "…and the temporary helper function").
- Throwaway bookings are made through `gnet_intake_new` with `SMOKE-100-NN-A..` transaction ids and one `SMOKE-100-NN`
  account; plates start with `SMK`; drivers use `example.invalid`.
- Smoke 119 never names a real booking reference and never calls the delete with a partner whose hold is on, except to
  prove it is refused (D-18).

---

### 4. `scripts/gnet-test-purge.sh` + `tests/gnet-test-purge-script.test.ts` (owner-run utility)

**Analog:** `scripts/gnet-farmin-latency-check.sh` (124 lines) and `tests/gnet-farmin-latency-script.test.ts` (57 lines).
Second bash precedent for flags and precondition messages: `scripts/driver-push-vapid-setup.sh:1-45`. List-first precedent
(documented steps, dry run before anything changes): header of `scripts/backfill-gnet-content.ts:1-33`.
The untracked root helpers of the main checkout (`check-stripe-*.mjs`, `generate-login-link.mjs`, …) are not tracked and
must not be used as analogs.

**Header + safety preamble** (`gnet-farmin-latency-check.sh:1-38`):
```bash
#!/usr/bin/env bash
# Phase 95 plan 95-13 (RECV-02): time the first requests to the GNet Farm In webhook right after a production
# deploy (…). Run it yourself in the Terminal panel from anywhere:
#
#   bash scripts/gnet-farmin-latency-check.sh [webhook-url]
#
# … It asks for the webhook key and secret (typed
# hidden, never echoed). They reach curl through a config on its standard input, so they are never in a command
# line, a process list, the shell history or a file.
# …
# Exit status: 0 when every call is correct and under 3 seconds, 1 otherwise.
set -euo pipefail

URL="${1:-https://rideprestigo.com/api/gnet/farmin}"
export LC_ALL=C

case "$URL" in
  https://*|http://localhost*|http://127.0.0.1*) ;;
  *)
    echo "Refusing to send credentials to ${URL}: use an https:// URL (or localhost)." >&2
    exit 1
    ;;
esac

if ! command -v curl >/dev/null 2>&1; then
  echo "curl is required." >&2
  exit 1
fi
```

**Hidden prompt, secret only on curl's standard input** (`:40-57, 67-70`):
```bash
read -rs -p "GNet webhook key: " WEBHOOK_KEY
echo >&2
…
# Escape for a double-quoted curl config value.
escape_cfg() {
  local v="$1"
  v="${v//\\/\\\\}"
  v="${v//\"/\\\"}"
  printf '%s' "$v"
}
CREDENTIALS="$(escape_cfg "$WEBHOOK_KEY"):$(escape_cfg "$WEBHOOK_PASS")"
unset WEBHOOK_KEY WEBHOOK_PASS
…
  out="$(printf 'user = "%s"\n' "$CREDENTIALS" | curl --silent --show-error --max-time 15 --config - \
    --output "$BODY_FILE" --write-out '%{http_code} %{time_total}' "${@:2}")" || {
```
For the purge the config lines are `header = "apikey: …"` and `header = "Authorization: Bearer …"` through the same
`printf … | curl --config -`. Body file: `BODY_FILE="$(mktemp)"; trap 'rm -f "$BODY_FILE"' EXIT` (`:59-60`).
Flag parsing: `ROTATE="no"; if [ "${1:-}" = "--rotate" ]; then ROTATE="yes"; fi` (`driver-push-vapid-setup.sh:12-15`) →
`--delete`. A refusal that changes nothing prints what to do and exits 1 (`driver-push-vapid-setup.sh:41-45`).

**Not in any existing script (new for this phase):** printing a JSON answer as a table (`node -e`, RESEARCH Pattern 4),
the typed confirmation phrase with the count, and passing the listed count + fingerprint back to the delete call.

**Test of a script** (`tests/gnet-farmin-latency-script.test.ts:1-26, 47-56`):
```typescript
// @vitest-environment node
import { readFileSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
…
// Plan 95-13 (…): the owner-run post-deploy latency check. Written and unit-tested only:
// no test here runs it against a host.
const SCRIPT = join(process.cwd(), 'scripts/gnet-farmin-latency-check.sh')
const text = readFileSync(SCRIPT, 'utf8')

  it('asks for the key and secret hidden and hands them to curl on standard input', () => {
    expect(text).toContain('read -rs')
    expect(text).toContain('--config -')
  })

  it('never puts a credential in a command line, an environment assignment or an env file', () => {
    expect(text).not.toContain('-u ')
    expect(text).not.toContain('--user')
    …
    expect(text).not.toContain('.env')
  })
  …
  it('is a bash script with a valid syntax and the executable bit', () => {
    expect(text.startsWith('#!/usr/bin/env bash')).toBe(true)
    expect(text).toContain('set -euo pipefail')
    expect(() => execFileSync('bash', ['-n', SCRIPT])).not.toThrow()
    expect((statSync(SCRIPT).mode & 0o111) !== 0).toBe(true)
  })
```
Add for the purge: the delete RPC name appears only inside the `--delete` branch; the list RPC is called in both modes; no
`SUPABASE_SERVICE_ROLE_KEY=` assignment; no `-H ` / `--header ` argument with a key; the confirmation phrase contains the
count variable; the host pattern is `https://*.supabase.co`. The executable bit must be committed
(`git update-index --chmod=+x` or `chmod +x` before `git add`), or the last test fails in CI.

---

### 5. Inbound capture: `app/api/gnet/farmin/route.ts` + `lib/gnet-exchange-log.ts` (route + service)

**The handler head the wrapper keeps** (`app/api/gnet/farmin/route.ts:215-243`):
```typescript
export async function POST(req: Request): Promise<Response> {
  const startedAt = Date.now()

  // 1. Body-size guard
  const tooBig = enforceMaxBody(req, MAX_BODY_BYTES)
  if (tooBig) return tooBig

  // 2. Basic Auth
  if (!verifyBasicAuth(req.headers.get('authorization'))) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // 3. Parse JSON
  let raw: unknown
  try {
    raw = stripUnsafeText(await req.json())
  } catch {
    return businessFailure('Invalid JSON payload')
  }

  // 4. Zod validation
  const parsed = GnetPayloadSchema.safeParse(raw)
  if (!parsed.success) {
    // Issue paths only: the rejected values are partner data and never reach the log.
    console.error('[gnet-farmin] zod validation failed', parsed.error.issues.map((i) => i.path.join('.')))
    return businessFailure('Invalid payload schema')
  }
```
This whole body becomes `handleFarmIn(req, trace)`; the only edits inside are the trace assignments at the lines listed in
RESEARCH Pattern 5 (`authenticated` after `:225`, `requestBody` after `:232`, kind / transaction id after `:238-243, 259`,
booking ids at the four places). The wrapper shape is RESEARCH "Farm In wrapper (shape only)". Answers are built only by
`businessFailure` / `infraFailure` (`:60-71`) and `intakeSuccess` (`lib/gnet-intake.ts`), all `Response.json`, so
`res.clone()` in the writer always holds JSON.

**The route's existing `after()` blocks — do not add a fifth here** (`:154, 173, 193, 595`); shape, quoted in
`99-PATTERNS.md`:
```typescript
try { after(async () => { try { ... } catch { console.error('[gnet-farmin] ... failed code=exception') } }) }
catch { console.warn('[gnet-farmin] after() unavailable, ...') }
```
This double try/catch (inner: the work; outer: `after()` outside a request scope) moves INTO `lib/gnet-exchange-log.ts`
with the tag `[gnet-exchange-log]`.

**Why the scheduling lives in its own module** — the test's `next/server` mock (`tests/gnet-farmin.test.ts:47-57`):
```typescript
// after() callbacks are captured so a test can run them after the reply (pattern from booking-status-service.test.ts).
vi.mock('next/server', async (importActual) => {
  const actual = await importActual<typeof import('next/server')>()
  return {
    ...actual,
    after: (cb: () => unknown) => {
      if (afterShouldThrow) throw new Error('after() outside a request scope')
      afterCallbacks.push(cb)
    },
  }
})
```
and 17 exact counts (`expect(afterCallbacks).toHaveLength(1)` at `:1063, :1394, :1425, :1440`, `toHaveLength(0)` at
`:1092`, …). The module mock to add beside the existing ones (`tests/gnet-farmin.test.ts:62-68`):
```typescript
// Phase 99: the driver and office notices of a partner CANCEL or UPDATE, imported lazily by the route inside after().
vi.mock('@/lib/gnet-partner-notify', () => ({
  notifyPartnerCancel: mockNotifyPartnerCancel,
  notifyPartnerUpdate: mockNotifyPartnerUpdate,
}))
```
→ `vi.mock('@/lib/gnet-exchange-log', () => ({ newFarmInTrace: …real or a plain factory…, recordInboundExchange: mockRecordInbound }))`,
with the mock name added to the `vi.hoisted` list (`:8-27`). Because the route imports the module statically, the mock
factory must return every export the route uses (a missing export is a `TypeError` at import, which fails all ~2000 lines
of that file). New cases assert `mockRecordInbound.mock.calls[0]` (trace fields, the Response); the 17 counts stay.
The test's own request helper and credentials: `:87-103` (`validAuth`, `makeReq`). A "401 is not recorded" case uses a
request without the header; a "413 is not recorded" case needs a `content-length` header above `MAX_BODY_BYTES` (50 000,
`route.ts:35`) — `enforceMaxBody` reads the header only.

**Writer module — never throws, code-only log.** Analog: `lib/partner-notice-email.ts:26-42`.
```typescript
/** Runs one email_log operation. False on any database error, which is logged and never thrown. */
async function logStep(
  what: string,
  key: NoticeEmailKey,
  run: (supabase: ReturnType<typeof createSupabaseServiceClient>) => PromiseLike<{ error: { code?: string } | null }>,
): Promise<boolean> {
  const failed = (code: string) => {
    console.error(`[partner-notice-email] ${what} failed booking=${key.bookingId} code=${code}`)
    return false
  }
  try {
    const { error } = await run(createSupabaseServiceClient())
    return error ? failed(error.code ?? 'unknown') : true
  } catch {
    return failed('thrown')
  }
}
```
Copy this for the insert into `gnet_exchange_log` (tag `[gnet-exchange-log]`, `what` = `inbound write` / `outbound write`,
`code=<pg code | unknown | thrown>`; never the transaction id, never a body). Module header style: `lib/gnet-partner-notify.ts:1-12`
("Server-only. Runs only inside after(), never throws and never changes the answer GNet got. … Logs carry ids and codes
only, never partner or database text."). Service client import: `import { createSupabaseServiceClient } from '@/lib/supabase'`.

**Pure parts** (kinds, redaction, cap, row builders, the A-04 scrub of rows without a booking): constants + small pure
functions in the style of `lib/fleet.ts:12-40` (exported `as const` table, one doc line per rule naming the decision id).
The key-name walker itself has no analog (see last section).

**Existing tests that must stay green unchanged:** the "no partner text in logs" case and "never pushes CANCEL back" in
`tests/gnet-farmin.test.ts` (kept by Phase 99, `99-PATTERNS.md` "Tests").

---

### 6. Outbound capture: `lib/gnet-client.ts` + `lib/gnet-push.ts` (service)

**Where the field goes** (`lib/gnet-client.ts:103-119`):
```typescript
export type GnetPushDetails = {
  transactionId?: string | null
  providerResNo?: string | null
  chauffeur?: GnetChauffeur | null
  vehicle?: GnetVehicle | null
  /** … */
  fees?: GnetFee[] | null
  /** … */
  providerNote?: string | null
}
```
Add `onAttempt?: (a: GnetHttpAttempt) => void` here with a doc comment. `buildStatusBody` (`:159-190`) copies fields by name
(`if (details.chauffeur) body.chauffeur = details.chauffeur`), so the callback never reaches the wire.

**The one HTTP call to instrument** (`lib/gnet-client.ts:208-221`):
```typescript
  try {
    return await fetch(url, {
      method: 'POST',
      headers: {
        token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(buildStatusBody(gnetResNo, status, totalAmount, griddID, details)),
      cache: 'no-store',
      signal: AbortSignal.timeout(GNET_HTTP_TIMEOUT_MS),
    })
  } catch (err) {
    throw new GnetClientError('NETWORK_ERROR', 'GNet status push fetch failed', undefined, err)
  }
```
The body object must be built once into a variable so the attempt and the wire carry the same thing. The token stays in
`headers` only.

**Bounded, never-throwing body read** — copy the shape of `readErrorDetail` (`lib/gnet-client.ts:251-258`):
```typescript
async function readErrorDetail(res: Response): Promise<string> {
  try {
    const text = (await res.text()).replace(/\s+/g, ' ').trim()
    return text ? `: ${text.slice(0, 300)}` : ''
  } catch {
    return ''
  }
}
```
Caveat the planner must carry: a `Response` body can be read once. `pushGnetStatus` reads it again at `:317-318`
(`if (!res.ok) { const detail = await readErrorDetail(res)`). If `postOnce` consumes the text for the observer, the error
path then gets `''` and `last_push_error` loses GNet's explanation. Either read from `res.clone()` in `postOnce`, or read
once and hand the text to both. `tests/gnet-client.test.ts` (441 lines) asserts the error detail text and must pass
unchanged.

**Three call sites of `postOnce`** — `:286`, `:298` (after 401), `:314` (after 400 with a non-GUID token): one attempt
reported per call, which is what "one row per HTTP attempt" means.

**The send and the record in the drain** (`lib/gnet-push.ts:758-778`):
```typescript
      try {
        const ctx = await loadContext(bookingId)
        if (!ctx) throw new Error('gnet_bookings row not found')
        const req = buildGnetPushRequest(row, ctx)
        await send(ctx.gnetResNo, req.status, req.totalAmount, req.details)
      } catch (err) {
        failure = classifyGnetPushError(err, row.code)
        failureError = err
        console.error(
          `[gnet-push] send failed booking=${bookingId} code=${row.code} kind=${row.kind} source=${source} error=${errorClass(err)}`,
        )
      }

      const rec = await ledger.record({
        id: row.id,
        result: failure === null ? 'delivered' : failure.kind === 'refused' ? 'refused' : 'failed',
        …
        leaseUntil: row.lease_until,
      })
```
The drain passes `{ ...req.details, onAttempt }` and writes the collected attempts AFTER `ledger.record(...)`. The log line
at `:766-768` is the model for the writer's own failure line (ids + code class).

**Injectable dependency, default to the real thing** (`lib/gnet-push.ts:244-252`, `:722-725`, `:614`):
```typescript
  /** Writes the re-plan outbox row when the plan RPC failed (WR-05). Default: enqueueOutboxEventOutcome. */
  enqueue?: typeof enqueueOutboxEventOutcome
  /** Reads bookings.booking_reference for the exhausted alert. Default: the service client. */
  loadBookingReference?: (bookingId: string) => Promise<string | null>
…
    const send = deps?.send ?? pushGnetStatus
    const loadContext = deps?.loadContext ?? loadSendContext
…
      bookingReference = (await (deps?.loadBookingReference ?? loadBookingReference)(input.bookingId)) ?? 'unknown'
```
Add two optional members to `GnetPushEngineDeps` the same way: `recordExchanges?` (default: the writer of
`lib/gnet-exchange-log.ts`) and `loadBookingIsTest?` (default: a service-client read that answers `false` on any failure,
modelled on `loadBookingReference` at `:595-600`). Do NOT change the signature of `loadBookingReference` — tests inject it.
In engine tests the default writer would hit `createSupabaseServiceClient()` with no env; `setup()` at
`tests/gnet-push-engine.test.ts:54-60` builds `deps`, so add a no-op `recordExchanges` there.

**Arity and shape assertions that the change meets** (`tests/gnet-push-engine.test.ts`):
- `:461, :476, :493, :510` — `expect(send).toHaveBeenCalledWith('RES-1', 'COMPLETE', '120.00', expect.any(Object))`:
  stay green (four positional arguments).
- `:96-101, :655-660` — `expect.objectContaining({ … })`: stay green.
- **`:690-694` breaks** and must be updated in the same plan:
```typescript
    expect(send).toHaveBeenCalledWith('RES-1', 'REJECT', null, {
      transactionId: 'TX-1',
      providerResNo: 'PR-0001',
      providerNote: declineProviderNote('no_vehicle', 'Sorry about this'),
    })
```
  It is an exact object; once the drain adds `onAttempt` the equality fails. Change it to
  `expect.objectContaining({ … })` plus a separate assertion that the details hold no key other than those three and
  `onAttempt` (the test's intent: a REJECT carries no chauffeur, vehicle or price). RESEARCH states that a field "passes
  `expect.any(Object)` and `objectContaining`" — true for the other assertions, not for this one.
- `:854, :870, :888, :1021` and `tests/gnet-push.test.ts:404, 416, 450` read `mock.calls[0][3].<field>`: stay green.
- `tests/gnet-farmin.test.ts:30-34` mocks `@/lib/gnet-client` and `@/lib/gnet-push`; no change needed.

**D-04 source pin:** `lib/gnet-client.ts` and `lib/gnet-push.ts` must not contain `is_test` except inside the alert-flag
reader. Model the scan on `tests/gnet-pickup-tz-confinement.test.ts:23-34` (see family 9) and scope it to
`buildStatusBody` / `buildGnetPushRequest` bodies, since `lib/gnet-push.ts` legitimately reads the flag for "[TEST]".

---

### 7. Admin API routes (route, request-response and read)

**Mutation route.** Analog: `app/api/admin/bookings/[id]/gnet-change-reviewed/route.ts` (whole file, 80 lines). Guard order
and the 400 / 422 two-step parse, `:21-62`:
```typescript
const idSchema = z.string().uuid()
const MAX_EVENT_IDS = 100
const bodySchema = z.object({ eventIds: z.array(z.string().uuid()).min(1).max(MAX_EVENT_IDS) }).strict()

async function guard(): Promise<{ userId: string | null } | NextResponse> {
  const { user, error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  return { userId: user?.id ?? null }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // A full list of ids is about 4 KB.
  const bodyCheck = enforceMaxBody(request, 5_000)
  if (bodyCheck) return bodyCheck

  const auth = await guard()
  if (auth instanceof NextResponse) return auth

  const id = idSchema.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid booking id' }, { status: 400 })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload', details: parsed.error.flatten() }, { status: 422 })
  }
```
then `:64-74` (RPC with the operator id from the session only, code-only log, fixed error word):
```typescript
  const { data, error: rpcError } = await supabase.rpc('gnet_partner_mark_reviewed', {
    p_booking_id: id.data,
    p_operator_id: auth.userId,
    p_event_ids: parsed.data.eventIds,
  })
  if (rpcError) {
    console.error(
      `[admin/gnet-change-reviewed] mark failed booking=${id.data}${rpcError.code ? ` (${rpcError.code})` : ''}`,
    )
    return NextResponse.json({ error: 'review_failed' }, { status: 500 })
  }
```
Order: body cap → auth 401 / 403 → id 400 → JSON 400 → schema 422 (`.strict()`) → existence 404 → business 422 → write.
`export const runtime = 'nodejs'` and `export const dynamic = 'force-dynamic'` at the top. CSRF is not in the route: the
file header says "CSRF (Origin) is enforced for /api/admin by middleware" (`:9`) — every new route sits under `/api/admin`.

**Confirmed destructive step** — `app/api/admin/fleet/[id]/route.ts:64-91`:
```typescript
  if (active === false) {
    if (confirm !== true) return NextResponse.json({ error: 'confirm_required' }, { status: 422 })
    const { data: outcome, error: rpcError } = await supabase.rpc('fleet_deactivate_vehicle', {
      p_vehicle_id: id.data,
      p_actor_id: auth.userId ?? 'admin',
    })
    if (rpcError) {
      console.error(`[admin/fleet.PATCH] switch-off failed vehicle=${id.data}`)
      return NextResponse.json({ error: 'switch_off_failed' }, { status: 409 })
    }
    …
    if (result.status === 'already_off') { … }
    if (result.status !== 'switched_off') {
      console.error(`[admin/fleet.PATCH] switch-off unexpected answer vehicle=${id.data}`)
      return NextResponse.json({ error: 'switch_off_failed' }, { status: 409 })
    }
```
Use for `POST /api/admin/gnet/partners/[id]/test`: body `{ is_test: boolean, confirm: true }` (`.strict()`), the RPC's
`status` words mapped one by one (`service_record` → 422, `not_found` → 404, unknown → 409 with a fixed code).

**Preview (GET) route.** Analog: `app/api/admin/fleet/[id]/trips/route.ts:25-55` — guard, id 400, one RPC, 500 with a
fixed word, then an explicit snake_case → camelCase mapping with defaults for every field. Use for the GET half of the
partner switch.

**Read route.** Analog: `app/api/admin/bookings/[id]/audit-log/route.ts` (46 lines):
```typescript
  const { error } = await getAdminUser()
  if (error === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (error === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  // 2. Booking id from the dynamic route params (Next.js 16 — await params), checked before any read (T-99-64).
  const id = idSchema.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid booking id' }, { status: 400 })

  const supabase = createSupabaseServiceClient()
  const { data, error: dbError } = await supabase
    .from('booking_edit_audit_log')
    .select('id, field, old_value, new_value, operator_id, changed_at, notified, source')
    .eq('booking_id', id.data)
    .order('changed_at', { ascending: false })

  if (dbError) {
    // The code only: a database message can quote the values of the query (T-99-64).
    console.error('[admin/bookings/audit-log.GET] DB read failed:', dbError.code || 'unknown')
    return NextResponse.json({ error: 'DB read failed' }, { status: 500 })
  }

  // 4. A booking with zero edits returns 200 with an empty array, not 404.
  return NextResponse.json({ rows: data ?? [] })
```
Use for `gnet-evidence` and `exchange-log/[id]`: explicit column list, `.eq()` only (two queries merged by id for the
booking id and the transaction id — never `.or()` with partner text; the repo's own reason is at
`app/api/admin/bookings/route.ts:291-295`), an empty result is 200.

**Keyset paging for the tab.** Analog: `lib/custom-tours/admin-store.ts:83-99, 134-169` and
`app/api/admin/custom-tours/route.ts:28-34`:
```typescript
// Keyset pagination on (created_at desc, id desc). The cursor is opaque to the client: base64url of "<created_at>|<id>".
export function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(`${createdAt}|${id}`, 'utf8').toString('base64url')
}
export function decodeCursor(cursor: string): { createdAt: string; id: string } | null {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(cursor)) return null
  …
  return TIMESTAMP_RE.test(createdAt) && UUID_RE.test(id) ? { createdAt, id } : null
}
…
  if (cursor !== null && (cursor === '' || !decodeCursor(cursor))) {
    return NextResponse.json({ error: 'Invalid cursor' }, { status: 400, headers: NO_STORE })
  }
```
`limit + 1` rows are read and the extra one decides `nextCursor` (`:141, :169`). Note that precedent does the tuple
comparison inside an RPC (`list_custom_tour_requests(p_cursor_created_at, p_cursor_id, p_limit)`); RESEARCH puts no list
RPC in 119. With supabase-js alone a `(created_at, id) < (x, y)` filter needs an `.or()` string — acceptable only because
both parts come from a cursor validated by `TIMESTAMP_RE` / `UUID_RE`, never from partner text. The planner picks: a small
read RPC in 119, or the validated `.or()`; either way the transaction-id search stays `.eq('transaction_id', q)`.

**Do not copy** (older routes in the same area that predate the rules): `app/api/admin/gnet/partners/[id]/route.ts:56`
(`console.error('…update failed:', error.message)`), `app/api/admin/bookings/[id]/assign/route.ts:101, 146`
(`.message` in logs), `app/api/admin/drivers/[id]/route.ts:31-35` (no try/catch around `request.json()`, schema failure
answered 400). When this phase extends the driver routes it adds one optional boolean to the existing zod objects
(`drivers/[id]/route.ts:7-13`, and the `updateData` lines `:38-42`) and keeps their existing status codes —
`tests/admin-drivers.test.ts` pins them. The A-06 rule ("a driver can be switched to Test driver only while he holds no
live real trip") is a new 422 before the update, placed like the default-vehicle check at `:46-56`.

**Partner PATCH stays closed to the flag.** `lib/gnet-admin-schemas.ts:77-87` — `partnerPatchSchema` is `.strict()` with
six keys; `is_test` and `evidence_hold` are NOT added. `PARTNER_COLUMNS`
(`app/api/admin/gnet/partners/[id]/route.ts:17-18`) may gain `is_test` (live since 104) so the panel can show the chip;
it must not gain `evidence_hold` until 118 is applied (A-09).

**Route test.** Analog: `tests/admin-gnet-partner-review.test.ts:1-80`.
```typescript
// @vitest-environment node
const { mockGetAdminUser, mockFrom, mockRpc, mockSummary } = vi.hoisted(() => ({ … }))

vi.mock('@/lib/supabase/server', () => ({ getAdminUser: mockGetAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom, rpc: mockRpc }) }))

import { POST } from '@/app/api/admin/bookings/[id]/gnet-change-reviewed/route'

const params = (id = ID) => ({ params: Promise.resolve({ id }) })
/** A body with its length header, as a browser sends it: the size limit reads that header. */
const sized = (body: string) => req({ body, headers: { 'content-length': String(Buffer.byteLength(body)) } })
…
  it('401 without an admin session, before the body or anything else is read', async () => {
    mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
    const request = req()
    const res = await POST(request, params())
    expect(res.status).toBe(401)
    expect(request.bodyUsed).toBe(false)
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })
```
Copy the `vi.hoisted` + two `vi.mock` lines, the `params()` helper, the `sized()` helper for the 413 case, and the
"before the body is read" assertions. For the evidence route add: the two `.eq` calls are recorded and no `.or` is called;
the response for a non-GNet booking is 422 `not_gnet`.

---

### 8. Stats filter and calendar (route, service)

**`app/api/admin/stats/route.ts`** — the eight queries, `:113-120`:
```typescript
    supabase.from('bookings').select('id', { count: 'exact', head: true }).eq('pickup_date', todayISO).in('status', COUNTED_STATUSES),
    supabase.from('bookings').select('id', { count: 'exact', head: true }).gte('pickup_date', mondayISO).lte('pickup_date', sundayISO).in('status', COUNTED_STATUSES),
    …
    supabase.from('bookings').select('pickup_date, amount_czk').gte('pickup_date', twelveMonthsAgoISO).in('status', COUNTED_STATUSES),
```
Each gains `.eq('is_test', false)`. The source pin counts eight occurrences (`readFileSync` + `match(/…/g)).toHaveLength(8)`,
model `tests/admin-search-bookings-hide-cancelled.test.ts:34`).

**New `tests/admin-stats-main.test.ts`.** This route does NOT use the shared guard: it has a local `getAdminUser`
(`route.ts:10-16`) built on `createClient()` and `supabase.auth.getUser()`:
```typescript
async function getAdminUser() {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return { user: null, error: '401' as const }
  if (!user.app_metadata?.is_admin) return { user: null, error: '403' as const }
  return { user, error: null }
}
```
So the mocks of `tests/admin-stats-routes.test.ts:8-15` (`getAdminUser: getAdminUserMock`) do not reach it. Mock
`createClient` to return `{ auth: { getUser } }` as `tests/admin-bookings.test.ts:452-455` does
(`supabaseAuthStub.auth.getUser.mockResolvedValue({ data: { user: { id: 'admin-uid', app_metadata: { is_admin: true } } }, error: null })`),
and give the service client a chainable `from()` double that records every method call so the test can assert
`eq('is_test', false)` on each of the eight chains.

**Stats RPC.** `stats_trips()` is covered in family 1; the three sub-tab routes and `tests/admin-stats-routes.test.ts` are
not changed.

**`lib/google-calendar.ts`** — config, `:51-57`:
```typescript
function getConfig(): CalendarConfig | null {
  const calendarId = process.env.GOOGLE_CALENDAR_ID
  const email = process.env.GOOGLE_CALENDAR_SA_EMAIL
  const key = process.env.GOOGLE_CALENDAR_SA_KEY
  if (!calendarId || !email || !key) return null
  return { calendarId, email, privateKey: key.replace(/\\n/g, '\n') }
}
```
the select `:314-326` (add `is_test` to the column list) and the delete branch `:330-345`:
```typescript
  const token = await getAccessToken(cfg)
  const eventUrl = `${API_BASE}/calendars/${encodeURIComponent(cfg.calendarId)}/events`
  const eventId = calendarEventId(bookingId)
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

  const isActive =
    row && CALENDAR_ACTIVE_STATUSES.has(row.status as BookingStatus) && row.pickup_utc

  if (!isActive) {
    const res = await fetch(`${eventUrl}/${eventId}`, { method: 'DELETE', headers })
    // 404 = never created, 410 = already deleted
    if (!res.ok && res.status !== 404 && res.status !== 410) {
      throw new Error(`Calendar delete failed: ${res.status}`)
    }
    return { action: res.ok ? 'deleted' : 'skipped', reason: res.ok ? undefined : 'no_event' }
  }
```
The test branch reuses this exact DELETE (404 / 410 accepted) against the office calendar, then the same URL builder with
the optional test calendar id. Document the new env name in the header comment at `:12-13`. The result type
`CalendarSyncResult` (`:306-307`) already has `reason`; add reason words, not a new shape. The webhook route
(`app/api/webhooks/booking-calendar/route.ts`) is not changed.

**`tests/google-calendar-sync.test.ts`** — the harness to extend, `:6-28, 74-80`: `mockSelect(cols)` records the select
string (assert it contains `is_test`), `mockMaybeSingle` supplies the row, `vi.stubEnv('GOOGLE_CALENDAR_ID', …)` sets the
config, and a `calls: FetchCall[]` + `responder` pair records and answers every `fetch`. New cases: a test row → one
DELETE on the office calendar URL and no PUT/POST there; with `vi.stubEnv` of the test-calendar id → an upsert on that
URL; a missing row with the test calendar configured → DELETE on both.

---

### 9. Assignment rule and driver notice guards (route, service)

**Assign route — where the two reads and the 422 go** (`app/api/admin/bookings/[id]/assign/route.ts:55-58, 66-69, 123-136`):
```typescript
  const { data: driver, error: driverError } = await supabase
    .from('drivers')
    .select('id, name, email, cabinet_enabled, phone, default_vehicle_id')
…
    .select('id, booking_reference, pickup_date, pickup_time, origin_address, destination_address, status, booking_source, amount_eur, amount_czk, driver_price_czk, landing_date, landing_time, pickup_offset_min, vehicle_class, trip_type, tour_title')
…
  // D-06: a partner booking is never assigned without a vehicle. A site booking may be (marked "vehicle not chosen").
  if (isPartner && !vehicleId) {
    return NextResponse.json(
      { error: 'vehicle_required', message: 'A partner booking needs a vehicle before a driver can be assigned' },
      { status: 422 },
    )
  }
  // STAT-04, D-13: the partner receives the chauffeur's own phone, so a partner booking cannot go to a driver without one.
  if (isPartner && String(driver.phone ?? '').trim() === '') {
    return NextResponse.json(
      { error: 'driver_phone_missing', message: 'This driver has no phone number, add it before assigning a partner booking' },
      { status: 422 },
    )
  }
```
Copy the `{ error: '<code>', message: '<English sentence for the office>' }` + 422 shape for `test_driver_required` /
`test_driver_not_allowed`, placed before the insert at `:139-143`. Deploy-order caveat (A-09): `drivers.is_test` does not
exist until 118; adding it to the select at `:57` before the apply makes every assignment answer 404 "Driver not found"
(`:61-63`). Code and migration ship the same day, in that order.

**Pure rule module.** Analog: `lib/fleet.ts:12-40` — `ALLOWED_VEHICLE_CLASSES` (the Phase 98 class rule) is an exported
constant with a decision-id doc line, wrapped by `isVehicleAllowedForBooking` which fails closed on NULL or unknown input
("D-07: false for a NULL or unknown class on either side"). `lib/gnet-test-flag.ts` follows it: `canNotifyDriver`,
`assignmentRuleError` (RESEARCH "Send-time rule"), `testSubject`, label constants, the filter values
`['all', 'hide', 'only'] as const`. Its SQL mirror (the guard trigger) is pinned by a text test the way
`gnet_vehicle_class_allows` mirrors the class rule (`116:394-413`, `tests/migration-116.test.ts:4`).

**Test of the assign route.** Analog: `tests/admin-assign-gnet.test.ts:11-76` — `h = vi.hoisted({ adminUser, from, rpc,
push, afterCallbacks })`, `install(bookingOverrides)` with a per-table `h.from.mockImplementation`, driver fixture at
`:64-75`. Add `is_test` to both fixtures and four cases (both mismatches refused with 422 and `assignmentInserts === 0`;
both matches inserted).

**Send-time guard — the existing "nothing to send" shape** (`lib/gnet-partner-notify.ts:130-133`):
```typescript
async function tellDriverOfCancel(bookingId: string, outcome: CancelledOutcome): Promise<boolean> {
  const assignment = outcome.assignment
  if (assignment?.assignmentStatus !== 'accepted' || !assignment.driverId) return true
```
An early `return true` means "this step went through with nothing to do" — required here, because a `false` would leave
the partner event without `notified_at` and the catch-up (`lib/gnet-partner-notice-catchup.ts`) would retry for ever. The
test-flag guard returns the same way. `attempt()` (`lib/gnet-partner-notify.ts:47-54`) is the wrapper for every step:
```typescript
async function attempt(label: string, id: string, run: () => Promise<unknown>): Promise<boolean> {
  try {
    return (await run()) !== false
  } catch {
    console.error(`[gnet-partner-notify] ${label} failed ${id}`)
    return false
  }
}
```

**`lib/fleet-release-notify.ts`** — where the guard sits in the loop, `:96-119`:
```typescript
        const { data, error } = await supabase.from('drivers').select('id, email, name').in('id', driverIds)
        …
    for (const r of released) {
      if (!r.driverId) continue
      const driverId = r.driverId

      await attempt('push', `booking=${r.bookingId}`, () =>
        sendDriverPush(supabase, driverId, {
```
Add `is_test` to that one `drivers` select (after 118) and a `continue` beside `if (!r.driverId) continue`. A skipped
notice must not set `complete = false` (`:145`).

**Reminder crons** — `app/api/cron/reminder-2h/route.ts:138-152`:
```typescript
  // CR-01 (D-12, D-23): partner passengers are the partner's clients and get no Prestigo mail; …
  const skipClientMail = isPartnerBooking(booking)

  await Promise.all([
    skipClientMail
      ? undefined
      : logEmail({ bookingId: booking.id, emailType: 'reminder_2h', recipient: booking.client_email })
          .then(ok => ok ? clientReminder() : undefined),
    driver?.email
      ? logEmail({ bookingId: booking.id, emailType: 'reminder_2h', recipient: driver.email })
          .then(ok => ok ? sendDriverReminderEmail(driverReminderBooking, '2h') : undefined)
      : undefined,
  ])
```
Add `const skipDriverMail = !canNotifyDriver({ … })` next to `skipClientMail` and gate the second branch with it; the
select at `:60-75` gains `is_test` on the booking and inside `drivers!inner(name, email)`. `reminder-24h/route.ts` is the
same shape (`skipClientMail` at `:124`, driver send at `:134`).

**Emails with dedupe** — `lib/partner-notice-email.ts:68-96` (`sendPartnerNoticeEmail`) is NOT changed; the guard runs
before it is called, so no `email_log` row is written for a suppressed notice.

**"[TEST]" office subjects** — `lib/email.ts:914-946`:
```typescript
export async function sendGnetPushAlert(
  data:
    | { kind: 'signin'; detail: string; cause?: 'refused' | 'credentials_missing' | 'griddid_missing' }
    | { kind: 'exhausted'; bookingReference: string; code: string; lastError: string | null; attempts: number }
    | { kind: 'not_queued'; bookingReference: string; code: string },
): Promise<boolean> {
  const manager = process.env.MANAGER_EMAIL
  if (!manager) {
    console.error(`[email] MANAGER_EMAIL not set, GNet push alert not sent kind=${data.kind}`)
    return false
  }
  const oneLine = (v: string | null | undefined) => (v ?? '').replace(/[\r\n]+/g, ' ').trim()
  …
    subject = `GNet status not delivered: ${reference}`
```
Add optional `isTest?: boolean` to the `exhausted` and `not_queued` members and wrap the subject with
`testSubject(subject, data.isTest === true)`; the fixed prefix is a literal, every interpolated value still goes through
`oneLine`. Same for `sendGnetPartnerChangeAlert`. Tests to extend: `tests/gnet-push-alert.test.ts`,
`tests/gnet-partner-notify.test.ts`, `tests/driver-partner-emails.test.ts`.

**Static coverage test (`tests/gnet-test-flag.test.ts`).** Analog: `tests/gnet-pickup-tz-confinement.test.ts` (35 lines):
```typescript
const ROOT = process.cwd()
const DIRS = ['components', 'app/(internal)', 'app/api/admin']
const FILES = ['lib/email.ts']
const FORBIDDEN = ['pickup_tz', 'pickup_tz_source']
…
  it('scans a meaningful set of files', () => {
    expect(files.length).toBeGreaterThan(50)
  })
  it.each(FORBIDDEN)('no file under … contains "%s"', (needle) => {
    const offenders = files.filter((f) => readFileSync(f, 'utf8').includes(needle)).map((f) => f.slice(ROOT.length + 1))
    expect(offenders).toEqual([])
  })
```
Invert it: a fixed `SENDERS` list (the ten files of RESEARCH Pattern 3) and `it.each(SENDERS)('%s calls the send-time
rule', …)` asserting each source contains `canNotifyDriver(` or `loadDriverNoticeFlags(`; plus one case that greps
`lib/` and `app/api/` for `sendDriverPush(` / `sendDriver[A-Z]\w+Email(` call sites and fails on a file outside the list,
so a future sender cannot be added silently. The `offenders` + `toEqual([])` form gives a readable failure.

**Existing sender tests that need a fixture change** (each mocks the reads the guard extends): `tests/fleet-release-notify.test.ts`,
`tests/gnet-partner-notify.test.ts`, `tests/gnet-partner-notice-catchup.test.ts`, `tests/cron-reminder-24h.test.ts`,
`tests/cron-reminder-2h.test.ts`, `tests/driver-accept-email.test.ts`, `tests/driver-offer.test.ts`,
`tests/driver-cabinet-assign-email.test.ts`, `tests/admin-assign-vehicle.test.ts`, `tests/admin-fleet-deactivate.test.ts`,
`tests/partner-notice-email.test.ts` (unchanged), `tests/driver-cabinet-push.test.ts` (unchanged: the push transport itself
gets no guard).

---

### 10. Admin marks: badge, list filter, board, calendar, booking view (component)

**Chip primitive.** `components/admin/StatusBadge.tsx:38-66`:
```typescript
export type BadgeFamily = StatusFamily | 'neutral'
…
/**
 * `wrap` lets the label break onto more lines, for a chip that must fit a narrow column (partner change chips,
 * plan 99-19). Without it the badge is one line, cut with an ellipsis.
 */
export function BadgeShell({ family, label, wrap }: { family: BadgeFamily; label: string; wrap?: boolean }) {
  const fg = `var(--status-${family}-fg)`
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: '8px',
      padding: '4px 8px', backgroundColor: `var(--status-${family}-bg)`, color: fg,
      border: `1px solid var(--status-${family}-border)`, borderRadius: 'var(--admin-radius-sm)',
      …
```
Families: `ok | danger | warn | amber | info | teal | violet | neutral`. Existing meanings to keep: `danger` only for an
error state of the booking, `amber` for "needs the office", `info` for the GNet source, `neutral` for a plain fact
(`Service record`, `Reviewed` — `GnetPartnersPanel.tsx:298, 317`).

**`components/admin/gnet/GnetTestBadge.tsx`.** Analog: `components/admin/gnet/GnetPartnerChangeMarker.tsx:36-39, 58-87`.
```typescript
const wrapperStyle: React.CSSProperties = {
  display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-start', gap: '2px', minWidth: 0, maxWidth: '100%',
}
…
export function GnetPartnerChangeMarker({ booking, only }: {
  booking: Pick<AdminBooking, 'id' | 'booking_source' | 'gnet'>
  only?: ReadonlyArray<PartnerChangeMarkerKind>
}) {
  if (booking.booking_source !== 'gnet') return null
  …
          <span key={kind} data-testid={`gnet-partner-marker-${kind}-${booking.id}`} title={title} style={wrapperStyle}>
            <BadgeShell family={FAMILY[kind]} label={PARTNER_CHANGE_MARKER_SHORT_LABELS[kind]} wrap />
```
Copy: `'use client'`, a `Pick<AdminBooking, …>` prop (add `is_test` to `components/admin/bookingTypes.ts`), return `null`
when not test, a `data-testid` with the booking id, a `title` with the full sentence, a wrapper that may shrink
(`minWidth: 0, maxWidth: '100%'`), the short label inside `BadgeShell`. A header comment naming plan and decision ids, as
at `:14-22`. Labels are module constants in `lib/gnet-test-flag.ts` (as `PARTNER_CHANGE_MARKER_LABELS` live in
`lib/gnet-partner-change.ts`).

**Bookings list.** Reference cell markers, `components/admin/BookingsTable.tsx:365-372` — a hand-styled GNet badge with
legacy values (`fontSize: '11px'`, `borderRadius: '2px'`). Do NOT copy that style; place `<GnetTestBadge>` after it.
Filter controls: `:515-521` (`filterChips = [{ label: 'All', value: 'all' }, …]`) and the separate toggle `:731-746`
("Unpaid status chip — separate dimension from trip-type chips"). The test filter is a third, separate dimension with
three values; it resets the page like `handleFilterChange(setStatusFilter)(…)`.

**List route parameter.** `app/api/admin/bookings/route.ts:286-311`:
```typescript
  const hideCancelled = searchParams.get('hideCancelled') === '1' && !isHistoryView
  …
  const { data, error: dbError } = await supabase
    .rpc('admin_search_bookings', {
      p_query:      boundedSearch,
      …
      p_limit:      limit,
      p_hide_cancelled: hideCancelled,
    })
```
Read `test` from the query, allow-list it (`'hide' | 'only'`, anything else → no filter) and pass `p_test`. Suggested for
the planner: add the `p_test` key only when the value is `hide` or `only`, so the default list call keeps the nine named
arguments and still resolves if the code is ever live before 118. Existing assertions use
`expect.objectContaining({ … })` (`tests/admin-bookings.test.ts:466-469, :535`) and stay green either way; the dispatch
route and `tests/admin-bookings-dispatch.test.ts:94` (an exact argument object) are not changed.

**Board card.** `components/admin/dispatch/BoardCard.tsx:270-279`:
```typescript
  if (b.booking_source === 'gnet') {
    flags.push({
      key: 'gnet',
      label: 'GNet',
      node: (
        <span data-testid={`board-gnet-${b.id}`}>
          <BadgeShell family="info" label="GNet" />
        </span>
      ),
    })
```
One more `flags.push({ key: 'test', label: …, node: … })` right after it; `flagsOf` is exported and unit-tested through
`tests/gnet-partner-marker.test.tsx:6`.

**In-app calendar.** `components/admin/dispatch/DispatchCalendar.tsx:447-449`:
```typescript
      <span style={{ display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: 'var(--admin-fw-strong)' }}>
        {formatMinute(startMin)} {b.booking_reference}
      </span>
```
No room for a chip: a text prefix in this line plus the block's `title` / `aria-label` (RESEARCH Pitfall 14). Second
block of the same shape near `:606`; `tests/dispatch-calendar.test.tsx` asserts the block text.

**Booking view.** `components/admin/BookingDetailPanel.tsx:376-398`:
```typescript
        {booking.booking_source === 'gnet' && booking.gnet?.partner && (
          <DetailField label="Partner" value={<GnetPartnerValue booking={booking} />} />
        )}
        {booking.booking_source === 'gnet' && (
          <div style={{ gridColumn: '1 / -1' }}>
            <DetailField label="GNet exchange" value={<GnetPushBlock booking={booking} onPatched={onPatched} />} />
          </div>
        )}
        {/* Phase 99 (D-16): what the partner changed, asked for or cancelled, with the "Reviewed" press. */}
        {booking.booking_source === 'gnet' && hasPartnerChangeContent(booking.gnet?.partner_changes) && (
          <div style={{ gridColumn: '1 / -1' }}>
            <DetailField label="Partner changes" value={ … } />
```
A full-width block is `<div style={{ gridColumn: '1 / -1' }}><DetailField label="…" value={<Block … />} /></div>` with a
one-line `{/* Phase 100 (D-xx): … */}` comment. "Test sender" goes inside `GnetPartnerValue`
(`components/admin/gnet/GnetBookingBits.tsx`, chips at `:573, :577`). The label "GNet exchange" at `:381` is the one the
discretion list says may be renamed.

**"Unavailable" states to copy.** `components/admin/gnet/GnetPushBlock.tsx:213-232`:
```typescript
    <div data-testid={`gnet-push-block-${id}`} style={{ display: 'flex', flexDirection: 'column', gap: '8px', ...wrapText }}>
      {push === null ? (
        <span style={mutedLabel}>GNet exchange status unavailable.</span>
      ) : (
        …
          ) : (
            <span style={mutedLabel}>Nothing sent to GNet yet.</span>
          )}
```
`null` = "could not be read" and gets its own muted sentence; an empty result gets a different one. `BookingDetailPanel.tsx:399-400`
states the rule: "null means the partner events could not be read, which is not 'nothing from the partner'". The evidence
section needs three distinct texts: could not load (with Retry), no exchange recorded (D-31, with the log start date),
and the list.

**Component tests.** Analog: `tests/gnet-partner-marker.test.tsx:1-50` (no `@vitest-environment` line → jsdom):
```typescript
import { render, screen, waitFor, within } from '@testing-library/react'
import BookingsTable from '@/components/admin/BookingsTable'
import { BookingPanelProvider } from '@/components/admin/BookingPanelProvider'
import { flagsOf } from '@/components/admin/dispatch/BoardCard'
import { BadgeShell } from '@/components/admin/StatusBadge'

// AddressInput is a next-intl consumer; the trip-edit panel mounts it.
vi.mock('@/components/booking/AddressInput', () => ({ default: () => null }))
…
const booking = (changes, source: 'gnet' | 'online' = 'gnet') =>
  ({ id: 'b1', booking_source: source, gnet: … }) as unknown as Pick<AdminBooking, 'id' | 'booking_source' | 'gnet'>
…
/** BadgeShell: the outer span with the frame, then the dot and the label span inside it. */
const badgeOf = (chip: HTMLElement) => chip.firstElementChild as HTMLElement
const labelOf = (chip: HTMLElement) => badgeOf(chip).lastElementChild as HTMLElement
```
Layout is asserted on inline styles only ("Nothing renders in a browser here, so the layout rule is asserted on styles",
`:16`). Existing component tests that render these files and may need a fixture field: `tests/gnet-partner-marker.test.tsx`,
`tests/gnet-push-marker.test.tsx`, `tests/dispatch-calendar.test.tsx`, `tests/StatusBadge.test.tsx` (unchanged),
`tests/gnet-booking-vehicle-line.test.tsx`.

---

### 11. Evidence section, exchange list, Exchange log tab (component, page)

**Lazy read with loading / error / empty.** Analog: `components/admin/BookingChangeHistory.tsx:118-154`:
```typescript
type FetchState = 'idle' | 'loading' | 'loaded' | 'error'
…
  const [status, setStatus] = useState<FetchState>('idle')
  const [rows, setRows] = useState<AuditRow[]>([])
  const hasFetchedRef = useRef(false)

  const fetchHistory = useCallback(async () => {
    setStatus('loading')
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/audit-log`)
      if (!res.ok) throw new Error('audit_log_fetch_failed')
      const data = await res.json()
      setRows(Array.isArray(data.rows) ? data.rows : [])
      setStatus('loaded')
    } catch {
      setStatus('error')
    }
  }, [bookingId])

  useEffect(() => {
    if (hasFetchedRef.current) return
    hasFetchedRef.current = true
    fetchHistory()
  }, [fetchHistory])
```
Copy the state machine and the local row type ("deliberately NOT imported from types/database.types.ts (stale)", `:7`).
Differences: the evidence section fetches on FIRST OPEN, not on mount (D-26 "closed by default", D-25 "loaded when the
view is opened"), so the guarded effect keys on the open flag. Do NOT copy its colours: this file still uses the legacy
tokens `var(--anthracite-mid)`, `var(--warmgrey)`, `var(--copper)`, `var(--offwhite)` and pixel font sizes
(`:161-205`); new code uses `--admin-*` tokens (next excerpt). Its Prague time formatter (`:77-89`) and
`components/admin/gnet/pushTime.ts` `formatPushTime` are the two existing time formats — use `formatPushTime`, as the
GNet blocks do.

**Block styles and a guarded press.** Analog: `components/admin/gnet/GnetPartnerChangesBlock.tsx:29-31, 93-131, 183-193`:
```typescript
const wrapText: React.CSSProperties = { overflowWrap: 'anywhere' }
const mutedLabel: React.CSSProperties = { fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)' }
const dangerText: React.CSSProperties = { color: 'var(--status-danger-fg)', ...wrapText }
…
  // A second click before React re-renders must not send a second request.
  const inFlight = useRef(false)
…
      {error && (
        <div role="alert" data-testid={`gnet-partner-review-error-${id}`} style={dangerText}>
          {error}
        </div>
      )}
…
const actionButton: React.CSSProperties = {
  minHeight: '44px',
  padding: '0 24px',
  background: 'transparent',
  border: '1px solid var(--admin-accent)',
  color: 'var(--admin-accent)',
  borderRadius: 'var(--admin-radius-md)',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 'var(--admin-fw-strong)',
}
```
Event lines: `EventLine` at `:71-81` (`data-testid` per event id, text + muted time). Fixed sentences are module constants
(`:20-27`). `e.stopPropagation()` on every button inside the booking row (`:163-165`).

**Reuse for the evidence items (D-27, no second mapping).** `GnetVehicleLine` (`GnetBookingBits.tsx:45`),
`GnetPassengersBlock` (`:127`), `GnetNotesBlock` (`:421`), `GnetAddressParts`, `GnetAirportLine`; refusal sentences from
`CANCEL_REFUSED_TEXT` / `UPDATE_REFUSED_TEXT` and labels `PARTNER_REFUSAL_REASON_LABELS`, `officeFieldLabel`
(`lib/gnet-partner-change.ts`, imported at `GnetPartnerChangesBlock.tsx:5-11`); old and new values from the audit-log
route. Note scopes shown: the seven of migration 106 (A-08).

**Disclosure toggle.** Nearest precedent for the button only: `components/admin/PaymentPanel.tsx:345-354`:
```typescript
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll(v => !v)}
          style={{
            minHeight: '44px', padding: '0 8px', background: 'transparent', border: 'none',
            color: 'var(--admin-accent-text)', fontFamily: FONT, fontSize: 'var(--admin-fs-body)',
            fontWeight: 'var(--admin-fw-strong)', cursor: 'pointer',
          }}
```
There is no reusable collapsible section component (see last section).

**Copy control.** Precedent: `components/admin/DriverAssignmentSection.tsx:215-223`:
```typescript
    try {
      await navigator.clipboard.writeText(tripUrl)
      setCopyState('copied')
      setTimeout(() => setCopyState('idle'), 2000)
    } catch {
      setCopyState('failed')
    }
```
Three states (`idle | copied | failed`), a 2-second reset. Bodies render as `JSON.stringify(value, null, 2)` inside
`<pre>` as React text; no `dangerouslySetInnerHTML` anywhere (add a source assertion to the component test).

**Tab.** `components/admin/gnet/GnetTabs.tsx:9-12`:
```typescript
const TABS = [
  { href: '/admin/gnet/partners', label: 'Partners' },
  { href: '/admin/gnet/vehicle-types', label: 'Vehicle types' },
] as const
```
Append `{ href: '/admin/gnet/exchange-log', label: 'Exchange log' }`. Page: `app/(internal)/admin/(dashboard)/gnet/partners/page.tsx`
(6 lines, whole file):
```typescript
import GnetPartnersPanel from '@/components/admin/gnet/GnetPartnersPanel'

// Thin server page: no data access here. The panel loads partners through the admin API (plan 95-04).
export default function GnetPartnersPage() {
  return <GnetPartnersPanel />
}
```
Panel recipe: `components/admin/gnet/GnetPartnersPanel.tsx:49-58, 66, 150` (`loading` / `loadError` state, one `fetch` of
the list API, a `role="alert"` error box, `hovered` row state, an `announcement` string for a live region, row
`data-testid`s). Its test harness: `tests/admin-gnet-partners-page.test.tsx:8-38` (mocks `next/navigation` `usePathname`,
`next/link`, the sign-out action; imports `GnetTabs` and `GnetLayout`). That file asserts the tab list, so adding a third
tab changes its expectations — extend it in the tab plan.

---

### 12. Partner switch and driver switch (component)

**Preview-then-confirm dialog.** Analog: `components/admin/fleet/FleetSwitchOffDialog.tsx:16-32, 65-120` — the closest
match in the codebase for D-03 ("a confirm dialog that names how many existing reservations will be marked").
```typescript
// … The dialog first reads the trips the switch-off would
// release and shows them; the confirm button stays disabled until that list is loaded. Confirm sends one PATCH
// { active: false, confirm: true }. … Admin copy is English literals; theme tokens only. Every reference and name
// is React text only (T-98-30).
const LOADING = 'Checking trips that use this vehicle...'
const LIST_ERROR = 'Could not load the trips. Close this dialog and try again.'
const RELEASE_ERROR = 'Could not switch the vehicle off. Nothing was changed. Try again.'
…
    <Modal
      isOpen={vehicle !== null}
      onClose={pending ? () => {} : onClose}
      title={vehicle ? `Switch off ${vehicleShortLabel(vehicle)}?` : 'Switch off vehicle?'}
    >
      {vehicle && (
        <SwitchOffBody key={vehicle.id} … />
      )}
…
  useEffect(() => {
    let cancelled = false
    async function loadPreview() {
      try {
        const res = await fetch(`${FLEET_API}/${vehicle.id}/trips`)
        if (!res.ok) throw new Error(`status ${res.status}`)
        const json = (await res.json()) as Partial<Preview>
        if (cancelled) return
        setPreview({ trips: Array.isArray(json.trips) ? json.trips : [], … })
      } catch {
        if (!cancelled) setListError(true)
      }
```
Copy: body keyed by the record id so every opening starts clean; preview fetched on open with a `cancelled` flag; confirm
disabled until the preview is loaded; the dialog cannot be dismissed while the request runs; an `inFlight` ref against a
double click; a message helper exported for the test (`switchOffMessage`, `:47-50`). Buttons and default focus on the safe
choice: `components/admin/gnet/GnetRemoveMappingDialog.tsx:29-41, 71-89, 103-126` (`keepRef.current?.focus()`,
`secondaryButton`, `dangerButton` with `var(--admin-danger-solid)` / `var(--admin-on-danger)`). The dialog must name the
reservations that already hold a real driver (D-09, A-06) — as a list of references + date, React text only.

**Panel row chip.** `GnetPartnersPanel.tsx:298` (`{isServiceRecord && <BadgeShell family="neutral" label="Service record" />}`)
— "Test sender" sits beside it; the switch control is hidden or disabled for the service record (it can never be flagged).

**Driver form.** `components/admin/DriverForm.tsx` has no boolean control today (its only fetches are the fleet list at
`:140` and the save at `:195`; `cabinet_enabled` at `:66` is a type field, switched from a separate route). Boolean
controls exist elsewhere in the admin (`components/admin/NotificationToggles.tsx`, `components/admin/PromoCard.tsx` hold
`type="checkbox"` / `role="switch"` inputs — not read in this pass; the UI-spec step should pick one). The save path to
extend is `app/api/admin/drivers/[id]/route.ts:7-13, 38-42`. Tests: `tests/admin-drivers.test.ts`,
`tests/admin-driver-cabinet-ui.test.tsx`, `tests/assign-driver-dialog.test.tsx` (the picker: show only drivers whose flag
matches the booking).

---

### 13. Driver screens: the "TEST" mark (loader, component)

**Loaders — explicit column gates.** `lib/driver-cabinet/rides.ts:19-24`:
```typescript
/**
 * Column gate (D-04, D-11, D-12): the same safe shape as the offers select. tests/driver-cabinet-rides.test.ts asserts
 * the recorded select strings against the forbidden-column list.
 */
export const RIDE_SELECT =
  'id, status, created_at, booking_id, vehicle_id, fleet_vehicles(plate), bookings!inner(id, status, pickup_date, pickup_time, pickup_utc, origin_address, destination_address, client_first_name, vehicle_class, driver_price_czk, trip_type, tour_title)'
```
Add `is_test` inside `bookings!inner(…)` in `RIDE_SELECT`, `OFFER_SELECT` (`lib/driver-cabinet/offers.ts`),
`RIDE_DETAIL_SELECT` (`lib/driver-cabinet/ride-detail.ts`) and `TRIP_SELECT`
(`app/(internal)/driver/trip/[token]/TripScreenForToken.tsx:99`; note the string surgery at `:113` that replaces
`'tour_description), '` — append the new column where that replace still matches). The forbidden-column tests
(`tests/driver-cabinet-rides.test.ts:90-95`: `not.toMatch(/amount_|payment_|client_last_name|client_phone|client_email|deposit/)`)
stay green; add `toContain('is_test')`. `bookings.is_test` is live since 107, so these selects are safe before 118.

**Chip on the driver's screens.** The driver UI already imports the admin badge:
`components/driver/RideList.tsx:3, 95-100`:
```typescript
import { StatusBadge, type StatusBadgeVariant } from '@/components/admin/StatusBadge'
…
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '4px' }}>
        {row.badge && (
          <span style={{ display: 'flex' }}>
            <StatusBadge variant={row.badge as StatusBadgeVariant} label={BADGE_LABEL[row.badge]} />
          </span>
        )}
```
and `app/(internal)/driver/trip/[token]/TripScreen.tsx:781` (`<StatusBadge variant={badgeVariant} label={statusLabel(view.status)} />`).
So `BadgeShell` from the same module is the mark, in the same `<span style={{ display: 'flex' }}>` wrapper; the `--status-*`
tokens resolve on driver pages. Driver type sizes are `--driver-fs-*` (`RideList.tsx:88, 101`). Nothing else on these
screens changes (phone timing, hidden notes, date-and-route-only emails).
Tests: `tests/driver-cabinet-rides-ui.test.tsx`, `tests/driver-cabinet-offers-ui.test.tsx`,
`tests/driver-cabinet-ride-detail.test.tsx`, `tests/driver-trip-screen.test.tsx`, `tests/driver-response-page.test.tsx`,
`tests/driver-cabinet-isolation.test.ts` (the isolation scan: check it does not forbid importing a GNet-named module into
driver code before placing the label constants in `lib/gnet-test-flag.ts`).

---

### 14. Planning artifacts of the last two plans

**Live apply plan + evidence file.** Analog: `99-11-PLAN.md` (171 lines) and `99-11-LIVE-APPLY.md` (57 lines).

Frontmatter (`99-11-PLAN.md:1-34`): `type: execute`, `autonomous: false`, `depends_on` = every SQL and code plan,
`files_modified` = the evidence file only, `tags: [supabase, schema-push, checkpoint, security]`, and `must_haves.truths`
that spell out the numbering re-check, the order, the per-function `has_function_privilege` expectations, the smoke
tokens and "Nothing is left behind". Objective line `:37` starts with `[BLOCKING] Schema push for Phase 99: …`, and `:42`
states "No tracer task: this plan holds only the orchestrator-applied schema push (a checkpoint may not share a plan with
implementation)".

Three tasks:
1. `<task type="checkpoint:decision" gate="blocking">` (`:58-84`) — the decision the owner holds:
```xml
  <decision>Apply 116 and 117 to production now, or hold them until merge day, right before the Phase 99 code is deployed.</decision>
  <options>
    <option id="apply-now"> … <pros>…</pros><cons>…</cons></option>
    <option id="hold"> … </option>
  </options>
  <reversibility rating="one-way">Production schema change …</reversibility>
  <resume-signal>Type "apply-now" or "hold".</resume-signal>
  <acceptance_criteria>
    - the decision is the first section of 99-11-LIVE-APPLY.md as `decision=apply-now` or `decision=hold`
  </acceptance_criteria>
```
2. `<task type="checkpoint:human-action" gate="blocking">` (`:86-114`) — seven numbered orchestrator steps: numbering
   (`git fetch origin && git ls-tree --name-only origin/main supabase/migrations/` + prod `list_migrations`), read-only
   pre-checks, `apply_migration` in order stopping at the first error, grants and RLS post-checks recorded as
   `anon_execute=false` lines, the smokes run verbatim ("each MUST fail with its RAISE EXCEPTION carrying SMOKE_OK_<n>"),
   cleanup counts, write the evidence file with fixed section names.
3. `<task type="auto">` (`:116-133`) — a `grep` loop over the evidence file and a re-run of the migration text tests:
```xml
    <automated>for t in SMOKE_OK_116 SMOKE_OK_117 SMOKE_OK_110 'Numbering' 'Deploy order'; do grep -q "$t" …/99-11-LIVE-APPLY.md || exit 1; done; test "$(grep -c 'anon_execute=false' …)" -ge 10</automated>
    <fails_when>non-zero exit: a SMOKE_OK line or a required section is missing, or fewer than ten anon_execute=false lines</fails_when>
```
   with the rule "If anything is missing, stop and report; never edit the evidence by hand."

Threat table rows to mirror (`:147-152`): PUBLIC EXECUTE on new definer functions, smoke data left behind, the window
between apply and deploy, and the `T-…-SC` "No package installs in this plan" row. Output (`:168-171`): a SUMMARY and
"Commit the evidence with the `security:` prefix."

The evidence file while the hold lasts (`99-11-LIVE-APPLY.md:1-57`) — the exact state Phase 100 will also be in:
```markdown
# 99-11 Live apply of migrations 116 and 117

**Status: NOT APPLIED. Plan 99-11 is open (Task 1 decided, Tasks 2 and 3 wait for the owner).**

## Decision

decision=hold

Recorded 2026-12-22. During the Phase 99 run on 2026-12-21 the owner said the migrations will be done later (…)

## Numbering (checked 2026-12-21, must be re-checked right before the apply)
## What has NOT been proven
## Deploy order (binding)
## To do on apply day (carried from the executors)
```
Additions for Phase 100: the order is 116, 117, 118, 119, then the code the same day (A-09); the listing run of the purge
against production is a step of its own and its output (counts only) is pasted; the delete mode is never run (D-18);
"118 / 119 stay editable while the hold lasts, and this phase's text tests are re-run if Phase 99 edits 116 / 117"
(RESEARCH item 9). "Why the order is strict" (`:37-48`) is written per plan from the executors' summaries — collect the
same facts here (which screen or route breaks when the code runs before 118: the assign route's `drivers.is_test` select,
the list route's `p_test`, the partner panel's `evidence_hold`).

**Owner actions plan + file.** Analog: `99-12-PLAN.md` (146 lines) and `99-OWNER-ACTIONS.md` (304 lines).

Plan shape (`99-12-PLAN.md:1-110`): `depends_on: ["99-11"]`, `autonomous: false`, `tags: [owner, uat, gnet-robot, checkpoint]`;
task 1 `auto` writes the file and is verified by a `grep -q` loop over required strings (`:69-72`) plus a "no price, no
token, no credential" count (`:75`: `grep -cE '€[0-9]|GNET_PW|GNET_WEBHOOK_SECRET' … prints 0`); task 2
`checkpoint:human-action` records the owner's answers as `key=value` lines (`support_email=sent|later`,
`reminder_decision=keep|follow_up`); task 3 `auto` appends the section "Deferred to deploy day" and marks nothing passed
(`100-VALIDATION.md:66` already greps for that heading).

File shape (`99-OWNER-ACTIONS.md`): opening state paragraph (`:5-7`: what is applied, what is deployed, what can be done
today); numbered sections; a ready e-mail as a block quote with the sentence "The email carries no price, no credential
and no passenger data." (`:15-30`) followed by its `key=value` line and the provisional note:
```markdown
support_email=later

**Provisional.** Set by the orchestrator on 2026-12-22, on the owner's instruction to proceed with recommended options;
the owner can change it. The email has **not** been sent: the owner sends it when he reviews this file, then changes the
line above to `sent`.
```
then "Deploy-day checks" as a table (check, why, owner, result — results blank), "Deferred to deploy day" as unchecked
items each naming the plan it backs (`:131`), and the provisional choices list (`:174-177`, heading
`## Owner choices awaiting confirmation (recommended option applied or proposed)`), where each item has the choice, the
alternative, and a line `Code today: …` saying what was built and how hard it is to reverse.

For `100-OWNER-ACTIONS.md`: the eight choices of `100-CONTEXT.md` § "Owner choices awaiting confirmation" plus the
addendum items A-01..A-11 that are choices (A-04, A-05, A-06 at least), each in that format; the test-driver setup (needs
a phone and a vehicle, `assign/route.ts:124-136`); the deploy-day order (sender first, then the test driver — A-06); the
optional test calendar and its one setting; the one line added to the GNet support e-mail (A-11) — it is appended to the
question already drafted at `99-OWNER-ACTIONS.md:20-21`, not sent as a second e-mail; the counts of identity, CRM and
chat records the existing 27 bookings created (A-05), as numbers only.

---

## Shared Patterns

### SECURITY DEFINER hardening
**Source:** `supabase/migrations/116_gnet_partner_changes.sql:29-31, 458-459`; `063:83-86` for trigger functions.
**Apply to:** every function created or re-created in 118 and 119 (the stamp trigger function, the guard trigger function,
`gnet_partner_test_preview`, `gnet_partner_set_test`, `stats_trips`, `admin_search_bookings`, the two purge functions,
`erasure_anonymise_person`).
```sql
REVOKE EXECUTE ON FUNCTION public.<name>(<full argument types>) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.<name>(<full argument types>) TO service_role;
```
`SET search_path = ''` and schema-qualified names everywhere, except `admin_search_bookings`, which keeps
`SET search_path TO 'public', 'pg_temp'` (`089:35`). Trigger functions get the REVOKE and no GRANT.
Proved three times: text test (family 2), smoke `grants` token (family 3), `has_function_privilege` at the live apply.

### Service role only tables
**Source:** `116:113-116`. **Apply to:** the purge run table. No change to `gnet_exchange_log` policies (107 already
denies everything).

### Side effects after the answer, never throwing
**Source:** `lib/partner-notice-email.ts:26-42` (`logStep`), `lib/gnet-partner-notify.ts:47-54` (`attempt`),
`app/api/admin/fleet/[id]/route.ts:101-109` (`after(async () => { try { … } catch { console.error('[tag] … failed id=…') } })`).
**Apply to:** both exchange-log writers, the calendar re-sync, every driver-notice guard read.

### Code-only logs
**Source:** `app/api/admin/bookings/[id]/audit-log/route.ts:39-40`:
```typescript
    // The code only: a database message can quote the values of the query (T-99-64).
    console.error('[admin/bookings/audit-log.GET] DB read failed:', dbError.code || 'unknown')
```
**Apply to:** every new route and module. Format `[area/name.METHOD] <what> failed <id>=<uuid> code=<code>`.

### Admin guard order
**Source:** `app/api/admin/bookings/[id]/gnet-change-reviewed/route.ts:25-52` and the header of
`app/api/admin/fleet/[id]/route.ts:2` ("Order of every step: body cap, admin guard, id 400, JSON 400, schema 422, 404,
business refusal 422."). **Apply to:** the partner switch route, the evidence route, both exchange-log routes.

### Untrusted partner text
**Source:** `components/admin/fleet/FleetSwitchOffDialog.tsx:19-20` ("Every reference and name is React text only"),
`components/admin/gnet/GnetPartnerChangeMarker.tsx:16` ("Only fixed labels and a time are shown: never partner text").
**Apply to:** bodies and messages in the exchange list (React text in `<pre>`), the preview list of the switch dialog.

### New columns stay out of shared selects until the apply
**Source:** `lib/gnet-booking-info.ts:65-70` (`GNET_INFO_SELECT`, an explicit list; a failed select drops all GNet
information from the list and the board) and `99-11-LIVE-APPLY.md:39-42` (what broke when Phase 99 code ran before 116).
**Apply to:** `gnet_partners.evidence_hold` and `drivers.is_test` (not live until 118). `bookings.is_test` and
`gnet_partners.is_test` are live and may be selected now.

### Test-first commits
**Source:** the Phase 99 history (`fc183659 test(99-17): failing tests for …` → `0a45137a fix(99-17): …`).
**Apply to:** every implementation task: one RED commit with the new or changed tests, one GREEN commit with the code and
any re-pointed older pin.

---

## No Analog Found

| File / part | Role | Data Flow | Reason | Use instead |
|---|---|---|---|---|
| `gnet_test_purge_list` / `gnet_test_purge_delete` core: five-part match, money-trace stop, count + fingerprint tie, ordered multi-table delete | SQL function | batch delete | No function in the repo deletes a booking with its dependants; the erasure functions anonymise in place | RESEARCH Pattern 4 (dependency table, match rule, money traces, fingerprint); prove in smoke 119 |
| Run-time foreign-key allow-list check (`pg_catalog.pg_constraint` by `confrelid`) | SQL pattern | transform | Catalogue reads exist only as existence checks (`116:40-44`) and inside smokes | RESEARCH Pattern 4 "Fail closed on anything unknown" and Open Question 1 query; smoke token `purge_unknown_dependent` |
| Credential-key redaction walker and the A-04 scrub of passenger values in rows without a booking (`lib/gnet-exchange-log.ts`) | utility | transform | `stripUnsafeText` (`lib/gnet-farmin-schema.ts`) walks a payload but removes characters, not keys; nothing drops keys by name | RESEARCH Pattern 5 "Redaction" (key list, case- and separator-insensitive compare, value replaced, key kept) |
| Typed confirmation phrase and JSON-to-table rendering in `scripts/gnet-test-purge.sh` | script | request-response | No existing script asks for a typed phrase or prints a JSON answer | RESEARCH Pattern 4 "Owner script"; bash `read -r` + string compare; `node -e` for the table |
| `GnetEvidenceSection` collapsible section (closed by default, fetch on first open) | component | request-response | No generic disclosure component in `components/admin/`; `PaymentPanel.tsx:345-354` is a "show all" toggle only | Compose from the `aria-expanded` button, the `BookingChangeHistory` fetch state machine and the `GnetPartnerChangesBlock` styles; a `gsd-ui-phase` step should fix the layout first |
| `GnetExchangeList` JSON viewer (two lines per inbound row, JSON on demand, copy) | component | transform | No component renders a stored JSON body | `<pre>` + `JSON.stringify(value, null, 2)` as React text; copy control from `DriverAssignmentSection.tsx:215-223` |

Partial gaps worth a planner decision (analog exists but does not fit cleanly):
- **Keyset paging without an RPC** — the only keyset precedent (`lib/custom-tours/admin-store.ts`) pages inside an SQL
  function; RESEARCH's 119 has no list RPC for the exchange log.
- **A boolean control in `DriverForm`** — the form has none; pick the control in the UI-spec step.
- **Reading a `Response` body for the observer and for the error detail** — `lib/gnet-client.ts:251-258, 317-318` reads it
  once today.

## Corrections to upstream documents found while mapping

1. `100-RESEARCH.md` "Alternatives Considered" says an `onAttempt` field in `details` passes the engine test's
   assertions. One assertion is an exact object: `tests/gnet-push-engine.test.ts:690-694`. It must be updated with the
   outbound plan (family 6).
2. `tests/helpers/latest-migration.ts` cannot read a function written with `AS $function$` (migration 089). The 118
   re-creation of `admin_search_bookings` must use `$$`, and its "verbatim" test must normalise the delimiter (family 1).
3. `app/api/admin/stats/route.ts` has its own local admin guard on `createClient()`; the mocks of
   `tests/admin-stats-routes.test.ts` do not apply to the new `tests/admin-stats-main.test.ts` (family 8).
4. `tests/erasure.test.ts:193-207` is a typed `AnonymiseCounts` literal: the new counter key must be added there or the
   type-check baseline (25) grows (family 2).
5. Two RLS conventions coexist for deny-all tables (four explicit policies in 107 / 115, no policy in 116); the plan must
   name one for the purge run table because the text test and the smoke assert opposite things (family 1, family 3).

## Metadata

**Analog search scope:** `supabase/migrations/` (063, 084, 085, 089, 107, 113, 115, 116, 117), `tests/` (migration-109/115/116/117,
helpers, gnet-farmin, gnet-push-engine, gnet-farmin-latency-script, admin-gnet-partner-review, admin-assign-gnet,
google-calendar-sync, admin-stats-routes, gnet-partner-marker, admin-gnet-partners-page, gnet-pickup-tz-confinement),
`scripts/`, `app/api/gnet/farmin`, `app/api/admin/{bookings,stats,gnet,fleet,drivers,custom-tours}`, `app/api/webhooks/booking-calendar`,
`app/api/cron/reminder-2h`, `lib/` (gnet-client, gnet-push, google-calendar, fleet, fleet-release-notify, gnet-partner-notify,
partner-notice-email, email, erasure-store, gnet-booking-info, gnet-admin-schemas, custom-tours/admin-store, driver-cabinet/rides),
`components/admin/` (StatusBadge, BookingDetailPanel, BookingChangeHistory, BookingsTable, PaymentPanel, DriverAssignmentSection,
dispatch/, fleet/, gnet/), `components/driver/`, `app/(internal)/driver/trip`, `app/(internal)/admin/(dashboard)/gnet`,
`.planning/phases/99-partner-updates-cancellations/` (smokes, 99-11, 99-12, owner actions, 99-PATTERNS).
**Files scanned:** about 60, read in full or in targeted, non-overlapping line ranges.
**Not read in this pass (cited from RESEARCH only):** `lib/lead-sync.ts`, `lib/sync-resolve.ts`, `lib/outbox-store.ts`,
`lib/driver-offer.ts`, `lib/driver-accept-email.ts`, `lib/payments/cancel.ts`, `app/api/cron/reminder-24h/route.ts`,
`components/admin/NotificationToggles.tsx`, `components/admin/Modal.tsx`.
**Project skills:** none in this worktree (`.claude/skills` and `.agents/skills` absent); project rules taken from
`/Users/romanustyugov/Desktop/Prestigo/CLAUDE.md`.
**Pattern extraction date:** 2026-12-22
