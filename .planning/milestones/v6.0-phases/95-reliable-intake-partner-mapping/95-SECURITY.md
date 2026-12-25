---
phase: "95"
slug: "reliable-intake-partner-mapping"
status: verified
# threats_open = count of OPEN threats at or above workflow.security_block_on severity (the blocking gate)
threats_open: 0
asvs_level: 1
block_on: high
register_authored_at_plan_time: true
created: "2026-12-15"
---

# Phase 95 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

Scope of this audit: the 48 threats registered in the 14 plans of Phase 95 (T-95-01 to T-95-47 plus T-95-SC).
Depth: ASVS level 1 (pattern presence in code, pinned tests, live database privileges). No search for new threats.
Code audited: worktree `Prestigo-wt-phase95`, branch `docs/95-context`, at commit `69f40d51`. The first audit ran
at `2ee3a1a6`; the second pass covers `5551ec11` (review fixes WR-03 to WR-07) and migration 108, and refreshes the
line references that moved. The new webhook code is not deployed; migrations 104–108 are live in production.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| GNet (internet) → `POST /api/gnet/farmin` | Public webhook; Basic Auth proves the sender, every field is partner-controlled | Reservation data, passenger names/phones, account identifiers |
| Farm In route → Postgres RPC | Partner payload values arrive as RPC arguments | Booking fields, raw payload |
| PostgREST (anon/authenticated) → new tables and functions | Public API keys must not reach partner data or the intake RPCs | Partner records, future passenger PII |
| Browser (admin session) → `/api/admin/gnet/*` | Operator input decides partner and class mapping | Partner and mapping records |
| Partner payload (via DB) → admin browser | Partner text rendered to operators | Account names, numbers, vehicle types |
| Route → operator email | Partner account values flow into an office email | Account number/name |
| QStash → `/api/integrations/dispatch` | Signed delivery triggers the price job | Outbox keys |
| Dispatcher → Google Routes | Partner addresses leave the system | Addresses, coordinates |
| Orchestrator (Supabase MCP) → production DB | Schema changes applied outside the deploy pipeline | DDL, backfill |
| npm registry → node_modules | Third-party code and data enter the build | `@photostructure/tz-lookup`, `airport-timezone` |
| Owner terminal → production webhook | Latency script handles the Basic Auth secret | Webhook credentials |

---

## Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation (evidence) | Status |
|-----------|----------|-----------|----------|-------------|-----------------------|--------|
| T-95-01 | Tampering | `gnet_intake_new` p_booking | high | mitigate | Explicit column list, `booking_source 'gnet'`, `status 'pending'`, `distance_km`/`amount_eur` NULL, `amount_czk 0` hard-coded — `105_gnet_intake.sql:101-116`; pinned by `tests/gnet-intake-migration.test.ts` | closed |
| T-95-02 | Elevation of Privilege | intake RPCs | high | mitigate | `SECURITY DEFINER` + `SET search_path = ''`, REVOKE from PUBLIC/anon/authenticated, GRANT service_role — `105:42-43,154-155,164-165,191-192,207-208,245-246`, repeated after the replace in `108:156-157`; live: anon/authenticated/public EXECUTE = false on all three | closed |
| T-95-03 | Tampering / Repudiation | duplicate or replayed NEW | high | mitigate | `pg_advisory_xact_lock(hashtextextended('gnet:farmin:'‖tx))` before lookup — `105:58`; smoke `duplicate_same_booking one_booking_row` in `95-07-LIVE-APPLY.md` | closed |
| T-95-04 | Information Disclosure | `gnet_partners`, `gnet_vehicle_types` | high | mitigate | RLS + 4 deny policies + REVOKE ALL — `104:73-95,149-171`; live: RLS on, 4 policies, no anon/authenticated privileges | closed |
| T-95-05 | Denial of Service | auto-created partner rows | low | accept | See Accepted Risks; length cap present — `104:41` | closed |
| T-95-06 | Tampering | `gnet_res_no` collision | medium | mitigate | `unique_violation` matched by constraint name (old and per-partner name) → `res_no_conflict` — `108:148`; uniqueness is per partner, `NULLS NOT DISTINCT` — `108:22` (live: `gnet_bookings_partner_res_no_key`); route answers business failure — `farmin/route.ts:630` | closed |
| T-95-07 | Information Disclosure | five new tables (106, 107) | high | mitigate | RLS + deny policies + REVOKE ALL on each — `106:41-63,86-108,128-150`, `107:44-66,98-120`; live: RLS on, 4 policies each, no public privileges; `tests/gnet-data-model-migration.test.ts` | closed |
| T-95-08 | Information Disclosure | erasure coverage of new PII tables | medium | transfer | No writer in this phase; handed to Phase 96 / 100 in migration headers — `106:6-7`, `107:8` | closed |
| T-95-09 | Information Disclosure | exchange log storing credentials | medium | transfer | No header/token column (test asserts); stripping owned by Phase 100 writer — `107:8-9` | closed |
| T-95-10 | Denial of Service | timezone resolver on bad coordinates | medium | mitigate | `parseCoordinates` guard + try/catch on every tier — `lib/gnet-pickup-timezone.ts:17-32,63-72,94-96`; `tests/gnet-pickup-timezone.test.ts` | closed |
| T-95-11 | Tampering | generated airport/country data | low | mitigate | 3-letter codes, Intl-valid zones only, conflicting duplicates dropped — `scripts/gen-airport-timezones.mjs:41,54,60` | closed |
| T-95-12 | Elevation of Privilege / Spoofing | `/api/admin/gnet/*` | high | mitigate | `getAdminUser()` guard before body parse and DB in GET/POST/PATCH/DELETE of all four route files; 401/403 in `tests/admin-gnet-partners.test.ts`, `admin-gnet-vehicle-types.test.ts` | closed |
| T-95-13 | Tampering | mass assignment / key edits | medium | mitigate | zod `.strict()` on all four schemas; `review_state: z.literal('reviewed')`; keys absent from patch schemas — `lib/gnet-admin-schemas.ts:73,84,86,96,105` | closed |
| T-95-14 | Tampering | mapping to an invalid class | medium | mitigate | `z.enum(GNET_VEHICLE_CLASSES)` — `gnet-admin-schemas.ts:92,101`; DB CHECK in 104 | closed |
| T-95-15 | Denial of Service | oversized admin bodies | low | mitigate | `enforceMaxBody(request, 5_000)` first in every body-carrying handler (POST ×2, PATCH ×2) | closed |
| T-95-16 | Tampering | CR/LF or HTML in partner text | medium | mitigate | `NO_CRLF` + length caps on single-line fields — `gnet-admin-schemas.ts:8,55-67,79`; DB CHECK `!~ '[\r\n]'` — `104:41` | closed |
| T-95-17 | Tampering | price-less CONFIRMED reaching GNet | high | mitigate | `price_required` gate before the RPC in `advanceBookingStatus` — `lib/booking-status-service.ts:129-150` (RPC at :180); single-writer rule in `tests/status-writers-gate.test.ts` | closed |
| T-95-18 | Information Disclosure | raw error code to operator | low | accept | See Accepted Risks | closed |
| T-95-19 | Information Disclosure | `attachGnetInfo` select | medium | mitigate | Explicit `GNET_INFO_SELECT` without raw_payload / pickup_tz — `lib/gnet-booking-info.ts:35,54`; `tests/gnet-booking-info.test.ts` | closed |
| T-95-20 | Tampering (stored XSS) | GnetPartnerValue / GnetVehicleLine | high | mitigate | No `dangerouslySetInnerHTML` in `components/admin/gnet/` or GNet admin pages (grep: 0) | closed |
| T-95-21 | Elevation of Privilege | default PUBLIC EXECUTE | high | mitigate | `95-07-LIVE-APPLY.md:30-41` (anon/authenticated = false ×3); re-checked live 2026-12-15, again after migration 108: anon, authenticated, public = false, service_role = true | closed |
| T-95-22 | Tampering | smoke data left in production | medium | mitigate | Smokes roll back; cleanup counts 0 — `95-07-LIVE-APPLY.md:82-87` | closed |
| T-95-23 | Tampering | partial / out-of-order apply | medium | mitigate | One file per call in order, constraint pre-check — `95-07-LIVE-APPLY.md:10,18` | closed |
| T-95-24 | Denial of Service | Google Routes in dispatcher | medium | mitigate | `AbortSignal.timeout` — `lib/gnet-geo.ts:66`, `lib/gnet-price-deliver.ts:244`; `GNET_PRICE_MAX_ATTEMPTS = 5` applies to handled and thrown failures — `:31,193,207` | closed |
| T-95-25 | Spoofing | forged dispatcher request | high | mitigate | QStash `Receiver.verify` on raw body, 401 without signature — `app/api/integrations/dispatch/route.ts:34-48` | closed |
| T-95-26 | Tampering | deferred price overwriting agreed price | high | mitigate | `gnet_apply_price` updates only where `agreed_amount_eur IS NULL`, one statement — `105:221-231`; handler skip — `gnet-price-deliver.ts:225-228`; smoke `agreed_price_skipped` | closed |
| T-95-27 | Information Disclosure | logs with addresses | medium | mitigate | Payload-free lines — `gnet-price-deliver.ts:166`, `gnet-geo.ts:63-100`; `tests/gnet-price-deliver.test.ts` | closed |
| T-95-28 | Tampering (stored XSS) | partners panel / form | high | mitigate | React text only; markup rendered literally — `tests/admin-gnet-partners-page.test.tsx:201-216` | closed |
| T-95-29 | Tampering | client-side validation bypass | low | accept | See Accepted Risks | closed |
| T-95-30 | Denial of Service (self-inflicted) | accidental mapping removal | low | mitigate | Consequence text, default focus on Keep mapping, pending lock — `components/admin/gnet/GnetRemoveMappingDialog.tsx:15,34,39-46` | closed |
| T-95-31 | Tampering | invalid type/class from tampered client | low | accept | See Accepted Risks | closed |
| T-95-32 | Information Disclosure | dispatch route enrichment | low | mitigate | Same `attachGnetInfo` select; admin guard first — `app/api/admin/bookings/route.ts:209,327` | closed |
| T-95-33 | Tampering (stored XSS) | requested type in list/board | medium | mitigate | React text; `^[A-Z0-9_]{1,50}$` — `gnet-admin-schemas.ts:11`, DB CHECK `104:114,135` | closed |
| T-95-34 | Spoofing | webhook caller | high | mitigate | `timingSafeEqual`, false when env missing, 401 — `farmin/route.ts:114-125,246,260` | closed |
| T-95-35 | Tampering / Repudiation | replayed NEW | high | mitigate | `lookupReplay` + `runIntake` (`gnet_intake_new`) — `lib/gnet-intake.ts:23,83`; no `.delete(` in the route (grep: 0) | closed |
| T-95-36 | Spoofing | partner sending another partner's accountNumber | medium | accept | See Accepted Risks | closed |
| T-95-37 | Tampering | CR/LF into operator email | high | mitigate | `NO_CRLF` + caps on accountName/accountNumber/callerName — `farmin/route.ts:59,92-94`; fixed subject `'New GNet partner account'` — `lib/email.ts:889`; `tests/gnet-new-partner-email.test.ts` | closed |
| T-95-38 | Denial of Service | NEW answer stalled | high | mitigate | Email in `after()` with lazy `import('@/lib/email')` — `farmin/route.ts:652-654`; never-resolving fetch test — `tests/gnet-farmin.test.ts:996-999` | closed |
| T-95-39 | Information Disclosure | partner PII in logs | medium | mitigate | Codes/ids only; zod log prints paths only — `farmin/route.ts:276`, `gnet-intake.ts:31-141` | closed |
| T-95-40 | Repudiation | success for uncommitted booking | high | mitigate | Reply only from `created`/`duplicate`; rpc error or odd shape → `error`, answered 503 so the partner retries — `gnet-intake.ts:100-143`, `farmin/route.ts:630-642`; a closed booking is refused, not confirmed — `:368,634` | closed |
| T-95-41 | Denial of Service | QUOTE waiting on Google | high | mitigate | `AbortSignal.timeout(remainingMs)` from request start — `farmin/route.ts:231`; tests at `gnet-farmin.test.ts:1171+` | closed |
| T-95-42 | Tampering | CANCEL racing NEW | medium | mitigate | `gnet_find_booking` takes the same lock — `105:175`; used by `findBookingForCancel` — `farmin/route.ts:295` | closed |
| T-95-43 | Tampering | UPDATE re-price over agreed price | medium | mitigate | Enqueue skipped when agreed — `farmin/route.ts:517-518`; SQL re-check — `105:228-231` | closed |
| T-95-44 | Information Disclosure | latency script leaking secret | medium | mitigate | `read -rs`, `curl --config -` on stdin — `scripts/gnet-farmin-latency-check.sh:40-42,69`; `tests/gnet-farmin-latency-script.test.ts` | closed |
| T-95-45 | Tampering | probe creating bookings | medium | mitigate | `ZZZ_UNMAPPED_PROBE` type, fresh transaction ids — `gnet-farmin-latency-check.sh:105-106` | closed |
| T-95-46 | Tampering | tz-lookup version drift | medium | mitigate | Exact pin `"11.8.0"` — `package.json:25` + lockfile | closed |
| T-95-47 | Tampering | airport-timezone in runtime deps | low | mitigate | Absent from `package.json` and `package-lock.json` (grep: 0) | closed |
| T-95-SC | Tampering | package installs | high | accept (plans 01–13) / mitigate (plan 14) | No installs in plans 01–13; plan 14 legitimacy check + orchestrator-only install, exact pin | closed |

*Status: open · closed · open — below high threshold (non-blocking)*
*Severity: critical > high > medium > low — only open threats at or above workflow.security_block_on count toward threats_open*
*Disposition: mitigate (implementation required) · accept (documented risk) · transfer (third-party)*

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-95-01 | T-95-05 | Basic Auth gates the sender; account number capped at 100 chars; a cap on partner count would break auto-creation (D-05) | Plan 95-01 threat model | 2026-12-15 |
| AR-95-02 | T-95-18 | UI maps the code to a fixed sentence; the message carries no booking data | Plan 95-05 threat model | 2026-12-15 |
| AR-95-03 | T-95-29 | Server schemas are authoritative; client checks are UX only | Plan 95-09 threat model | 2026-12-15 |
| AR-95-04 | T-95-31 | Server zod + DB CHECKs are authoritative | Plan 95-10 threat model | 2026-12-15 |
| AR-95-05 | T-95-36 | Inherent to GNet (sender's value wins); requester_id and raw payload snapshotted, New partner flag shown, partner bookings off every money path | Plan 95-12 threat model | 2026-12-15 |
| AR-95-06 | T-95-SC (plans 01–13) | No package installs in those plans | Plan threat models | 2026-12-15 |

Transfers: T-95-08 → Phase 96 (passengers/notes/parts erasure) and Phase 100 (exchange log); T-95-09 → Phase 100 writer.
These must appear in the threat models of those phases.

---

## Observations outside the register (non-blocking)

Not registered threats; listed so they are not lost. Source: `95-REVIEW-DISPOSITION.md`.

- WR-05 (closed in `5551ec11`): location free text, `runType` and `reservationType` now carry per-field length
  caps — `farmin/route.ts:34-47,77,85`. The body cap still relies on the `Content-Length` header (`:256`);
  candidate for a threat entry in Phase 96.
- WR-03 (closed, migration 108): a repeated NEW for a cancelled or finished booking is refused.
- WR-04 (closed in code): infrastructure failures answer 503 instead of a final refusal. How GNet reacts to a 503
  is still to be confirmed with the Integration Robot.
- WR-06, WR-07 (closed): per-partner reservation numbers; the price job gives up after five attempts on any failure.
- New in the second pass, none blocking: a 503 makes GNet retry, which is safe because NEW replays under the
  advisory lock and UPDATE / CANCEL are idempotent; no new input reaches a log line (codes only).

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-15 | 48 | 48 | 0 | /gsd-secure-phase orchestrator (L1, register from plans; auditor subagent skipped per short-circuit rule) |
| 2026-12-15 (second pass, `69f40d51`) | 48 | 48 | 0 | Orchestrator: delta of `5551ec11` + migration 108 against the register |

Evidence beyond grep: 13 test files / 439 tests passed in the worktree (gnet-farmin, intake and data-model
migrations, admin gnet routes and page, price-deliver, latency script, pickup timezone, booking info,
status-writers gate, booking-status service, new-partner email); live read-only privilege query on production for
the three functions and seven tables.
Second pass: 6 test files / 215 tests passed (gnet-farmin, intake and data-model migrations, price-deliver,
new-partner email, latency script); live query after migration 108: three functions still definer with empty
search_path, no anon/authenticated/public EXECUTE; unique constraint `(partner_id, gnet_res_no)` present.

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-15
