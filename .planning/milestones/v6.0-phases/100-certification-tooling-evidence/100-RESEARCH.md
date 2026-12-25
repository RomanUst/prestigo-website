# Phase 100: Certification Tooling & Evidence - Research

**Researched:** 2026-12-22
**Domain:** GNet test-flag containment (stats, office calendar, driver notices), a guarded purge of test reservations, the GNet exchange log (inbound Farm In + outbound status pushes), GDPR erasure of the log, an evidence view in the admin
**Confidence:** HIGH for codebase facts (every claim tied to a file and line read this session); MEDIUM for the SQL designs (no local Postgres: nothing is parsed before the live apply); LOW for what GNet's reviewer wants to see (the public page does not define "Needs review")

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

Copied verbatim from `100-CONTEXT.md` § Implementation Decisions; only the sub-headings sit one level deeper.

#### What makes a reservation "test" (CERT-01)
- **D-01:** The stored truth is the per-booking column `bookings.is_test` (migration 107, live, no reader and no writer today). Every filter in this phase reads this one column. Nothing works out "test" at read time from the partner record.
- **D-02:** The source of the flag is the sender: `gnet_partners.is_test` (migration 104, live, not shown in the admin today). A reservation that arrives from a partner flagged as test is stamped `is_test = true` inside the intake transaction, for a NEW and for an UPDATE that is taken as a NEW. Today `gnet_intake_new` does not copy the flag — this phase adds it.
- **D-03:** The office switches "Test sender" on a partner in GNet → Partners, behind a confirm dialog that names how many existing reservations will be marked. Switching it ON marks every existing reservation of that partner as test in the same database call. This covers the existing `gnettest` bookings and the second test sender of Phase 102, whose first reservation arrives before anybody can flag it. Switching it OFF only affects future reservations: a reservation never goes from test back to real by a partner switch. The service record (the partner row with no account number) can never be flagged as test. **(provisional — owner to confirm)**
- **D-04:** The test flag changes nothing GNet sees. Answers, status pushes, the price, chauffeur and vehicle, CLOSE and charge lines go out exactly as for a real partner. The robot's Full lifecycle case keeps working and CX-1 / CX-3 stay Pass.
- **D-05:** Scope is GNet reservations only. There is no control to mark a single booking as test or to un-mark one, and no test flag for site or manual bookings.

#### Staying out of revenue statistics (CERT-01)
- **D-06:** Test reservations are excluded from every figure on `/admin/stats`. Two places enforce it: `public.stats_trips()` (the one SQL source behind `stats_conversion`, `stats_customers`, `stats_b2b`) and the eight direct `bookings` queries in `app/api/admin/stats/route.ts` (today's KPIs, month revenue, vehicle and trip-type breakdowns, the 12-month series). The roadmap note that stats "already read through SQL RPCs" is true only for the three sub-tabs. A text test pins both places.

#### Staying out of the office calendar (CERT-01)
- **D-07:** A test reservation never has an event in the office Google Calendar. It is enforced in `syncBookingToCalendar` (`lib/google-calendar.ts`), the single place every calendar write goes through: a test booking is handled as "no event" and an existing event is deleted. Marking existing reservations as test (D-03) must trigger a re-sync so their events disappear. If a second calendar id for tests is configured, test reservations are mirrored there instead; with no such setting they are mirrored nowhere. The optional test calendar exists because the calendar checks deferred from Phase 99 (event updated on a partner change, removed on a partner cancel) are run on robot bookings. **(provisional — owner to confirm)**

#### Staying out of driver notifications (CERT-01)
- **D-08:** Real drivers never receive anything about a test reservation, because a test reservation can only be assigned to a driver marked "Test driver" (a new flag on the driver record, switched on the driver form). The test driver gets the normal notices — offer, accepted, changed, cancelled, removed, reminders, pushes — so the owner can still check them on his own phone and mailbox. A blanket "no driver notice on test reservations" was not chosen: the human checks deferred from Phases 97–99 (driver push and email on a partner change and cancel) are run on `gnettest` bookings with the owner's test driver and would become impossible. **(provisional — owner to confirm)**
- **D-09:** The rule is enforced when a driver is assigned (admin API and database), in both directions: a real driver cannot be put on a test reservation, and a test driver cannot be put on a real reservation (a real passenger never gets the test driver and GNet never receives a test chauffeur for a real trip). A second guard sits at send time: a driver who is not a test driver gets nothing about a booking that is test. It covers a real driver who was already on a reservation when it became test (D-03); the confirm dialog of D-03 names such reservations.
- **D-10:** On the driver's own screens (cabinet, trip sheet) a test trip carries a visible "TEST" mark. Everything else is unchanged: phones only from 1 hour before pickup (96 D-05), emails with date and route only (96 D-06), hidden notes stay hidden.
- **D-11:** Office emails about a test reservation (new partner, partner change, refused cancel, failed push) are still sent, with "[TEST]" at the start of the subject. The office is the tester and these emails are part of the checks. Client emails are not affected — partner bookings never send them.

#### Marking in the admin (CERT-01)
- **D-12:** A "TEST" badge sits beside the booking reference in the bookings list, on the dispatch board card, in the in-app dispatch calendar and in the booking view header. The partner record shows "Test sender" in the Partners panel and next to the partner name in the booking view. Admin design tokens only (the `BadgeShell` families), no hex colours, English.
- **D-13:** Test reservations stay visible in the list and on the board — the office works the robot run there. The bookings list gets a filter "All / Hide test / Only test".

#### The purge command (CERT-01)
- **D-14:** The rules live in the database, in two functions callable by the service role only: one lists, one deletes. A booking is matched only when all of this is true: `is_test = true`, `booking_source = 'gnet'`, a `gnet_bookings` row exists, its partner is flagged test now, and the partner's evidence hold is off (D-16). If any matched booking shows a trace of money (a payment record, a Stripe id, a paid amount) the whole run stops and removes nothing. The delete removes exactly the set that was listed: it takes the count and a fingerprint of the list and refuses when they no longer match.
- **D-15:** The "one documented command" is an owner-run script in `scripts/`. Run with no flag it prints the list (reference, partner, status, pickup date, created date — no names, phones or addresses) and removes nothing. Deleting needs a flag plus typing a confirmation phrase that contains the count. The same two functions can be called by the orchestrator through SQL. There is no purge button in the admin. **(provisional — owner to confirm)**
- **D-16:** Evidence hold per sender: a partner flagged as test is on hold by default, and the purge skips every reservation of a sender on hold and lists it as "kept as evidence". Releasing the hold is a separate explicit step that belongs to Phase 102, after GNet's sign-off is recorded in the repo. With the hold on, the command cannot remove the `gnettest` bookings even by mistake. **(provisional — owner to confirm)**
- **D-17:** A purge removes the booking and everything that hangs on it in one transaction: the GNet snapshot, passengers, address parts, stops and stop marks, notes, status pushes, close lines, partner events, edit history, status log, driver assignments, email log rows, identity links and the exchange-log rows (by booking and by transaction id). A dependent row the function does not know about blocks the delete (fail closed) — it is never left orphaned. Each run leaves a record of who, when, how many and which references, with no personal data.
- **D-18:** Until sign-off the delete is proven only by a rolled-back smoke on synthetic rows. Against production only the listing is run. Nothing in this phase's plans or verification deletes a `gnettest` booking.

#### The exchange log — what is recorded (CERT-02)
- **D-19:** Two writers fill `gnet_exchange_log` (migration 107, live, empty). Inbound: the Farm In route records every authenticated request — NEW, UPDATE, CANCEL, QUOTE and a payload that failed validation — as one row holding the request and our answer. Outbound: every HTTP attempt of a status or price push, recorded where the push is sent (`drainGnetPushes` in `lib/gnet-push.ts`, the only caller of `pushGnetStatus`; the client itself does not know the booking). Token requests to GNet are never recorded. Requests that fail Basic Auth are never recorded.
- **D-20:** Stored per exchange: time, direction, kind, transaction id, booking link, HTTP status, success flag, a short message, the request body and the answer body. Never stored: headers, the Authorization value, the GNet token, Basic Auth credentials, environment values. Bodies also pass a filter that drops keys named like a credential, as a second line of defence, and are capped in size.
- **D-21:** Recording never delays or changes the answer to GNet and never fails a push. It is written after the answer; a failed write is logged with a code only. A lost log row is accepted: the log is evidence, the status ledger of Phase 97 stays the source of truth for delivery.
- **D-22:** A row is linked to its booking when the booking is known. A request answered without a booking (a refused NEW, a QUOTE) keeps its transaction id only. The booking view reads rows by booking id or by the booking's transaction id.
- **D-23:** Retention: rows are kept as long as the booking exists. There is no time-based cleanup in this phase. Rows go away with the purge (test reservations) and are blanked by erasure (D-24). The stored GNet payload on `gnet_bookings` is kept the same way today. **(provisional — owner to confirm)**
- **D-24:** GDPR erasure reaches the log. `erasure_anonymise_person` blanks the request body, the answer body and the message of every log row of an erased booking (by booking id and by transaction id); time, direction, kind and status stay; the count is reported with the other erasure counts. This is the treatment `gnet_bookings.raw_payload` has had since migration 075.
- **D-25:** Admin only. The log is read through an admin-guarded endpoint with the service client and is loaded when the view is opened. It is never part of the bookings list payload, the driver loaders, the cabinet, the trip sheet or any client page. Bodies are shown as untrusted plain text.

#### The evidence view (CERT-02)
- **D-26:** Placement: a "GNet evidence" section inside the booking view (`BookingDetailPanel`), for GNet bookings only, closed by default, read-only, in a fixed order: (1) pickup date and time exactly as the partner sent them; (2) pickup, stops in order, drop-off, with address parts and airport line; (3) passengers in the order sent; (4) vehicle — requested type → class dispatched, the substitution mark, and the vehicle actually assigned; (5) notes by field — trip, pickup, drop-off, each stop, driver, affiliate, other — with what the driver can see; (6) the applied UPDATE — time, fields changed, old → new — and any refused update; (7) the cancel answer — cancelled or refused, the reason sent, the time; (8) the exchange in time order. **(provisional — owner to confirm)**
- **D-27:** The fields the booking view already shows stay where they are. The evidence section reuses the same loaded data and components (`GnetVehicleLine`, `GnetPassengersBlock`, `GnetAddressParts`, `GnetNotesBlock`, the partner events of Phase 99, the edit history). No second mapping of the partner payload.
- **D-28:** The exchange list is one list, oldest first. An inbound exchange shows two lines from one row — "Received" and "We answered". An outbound attempt shows "We sent" and GNet's answer. Each line has the time, the kind, the HTTP status and the result; the JSON opens on demand.
- **D-29:** The existing push block (`GnetPushBlock`: delivered, failed, waiting, "Send again", close) stays as the working tool of dispatch. The exchange list is the record. A push that is waiting or was never attempted appears only in the push block.
- **D-30:** The GNet admin section gets a third tab "Exchange log": recent exchanges including those with no booking (refused NEW, QUOTE, invalid payload), read-only, paged, searchable by transaction id. Phase 95 D-10 reserved this place. **(provisional — owner to confirm)**
- **D-31:** A booking older than the log shows an honest empty state ("No exchange recorded — the log starts on {date}"). Nothing is rebuilt from the stored payload.

#### Carried forward (locked earlier — not re-decided)
- Migrations 104–115 are live and never edited. 116 and 117 (Phase 99) exist as files only; their live apply is postponed by the owner. Phase 100 SQL sits on top of 116 / 117 and goes into a NEW migration numbered 118 or later. The next free number is re-checked against production `list_migrations` and `origin/main` at apply time (see Specific Ideas — `origin/main` already holds a different `112_*` file).
- Executors cannot apply SQL, cannot `npm install`, cannot run a dev server. The phase is planned as files + text tests + a rolled-back smoke now, live apply later by the orchestrator or the owner, as in Phases 97–99.
- The existing `gnettest` robot bookings stay in production until certification passes (owner decision 2026-12-14).
- `bookings.status` is written only through `advance_booking_status`. Partner bookings skip every money path.
- The Farm In answer stays inside 3 seconds; business failures answer 200 with `success:false`, infrastructure failures 503; NEW and UPDATE never wait on Google.
- New tables are deny-all RLS, service role only; TEXT + CHECK, never ENUM; a SECURITY DEFINER function re-created with DROP + CREATE needs `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated` again.
- Logs carry codes only, never names, phones, addresses, partner text or database text.
- Partner-supplied text is untrusted plain text everywhere. No hard-coded € prices in `app/` or `components/`. Admin and driver screens are English-only.
- The driver sees passenger phones only from 1 hour before pickup; driver emails carry date and route only.
- Security-relevant phase: commit with the `security:` prefix. GNet credentials stay in env; never read `.env.local`; live GNet calls only from owner-run scripts.

### Claude's Discretion

- How the flag is stamped at intake: a re-definition of `gnet_intake_new` (the 109 body verbatim plus the flag) or a trigger on the `gnet_bookings` insert. It must be the same transaction as the intake.
- Names and shapes of the new SQL objects (partner hold column, driver test flag, purge functions, purge record), and whether the phase needs one migration or two.
- How the re-sync of calendar events is triggered when existing reservations become test (adding `is_test` to the `bookings_gcal_sync` trigger columns, or posting the sync from the flagging call).
- Names of the `kind` values (the column allows `^[a-z_]{1,40}$`), the size cap for bodies, the exact key names the credential filter drops, and what is stored for a payload that is not valid JSON (suggested: a row with a message and no body).
- Whether the pickup zone is shown beside the pickup time in the evidence section (Phase 95 kept the zone columns out of the admin info on purpose; the time "as sent" is what FI-3 grades).
- Wording of every badge, chip, dialog, empty state and email prefix; the default of the list filter (suggested: All); the label of the existing "GNet exchange" field once the evidence section also shows an exchange list.
- The fingerprint used by the purge to tie the delete to the listed set, and the batch limit.
- Where the owner-run purge script takes the service key from, following the project rule for owner-secret commands (a script run in the owner's terminal that prompts for the key; never a key in the repo or in chat).

### Deferred Ideas (OUT OF SCOPE)

- **Time-based cleanup of the exchange log** (for example blanking bodies after 12 months) — not built; see D-23.
- **Removing a driver's name and phone from outbound log rows** when a driver record is deleted — the outbound body carries the chauffeur; no driver erasure process exists today.
- **A purge button in the admin** — not chosen (D-15).
- **A test flag for site and manual bookings** — out of scope (D-05).
- **Per-booking evidence hold** — not chosen; the hold is per sender (D-16).
- **Releasing the hold and removing the `gnettest` bookings** — Phase 102, after sign-off.
- **Keeping test passengers out of the identity registry and the CRM** — to be checked by research; if it needs more than the purge, it is its own item.

**Provisional decisions (owner not consulted):** D-03, D-07, D-08 / D-09, D-15, D-16, D-23, D-26, D-30. Research serves them as written. Where the code makes one impossible or unsafe it is said in "Decisions the code contradicts" below, not re-decided here.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| CERT-01 | Test reservations are flagged as test: they stay out of revenue statistics, the ops calendar and driver notifications, and can be removed with one command. *(CX-1, CX-3)* | Pattern 1 (stamp at intake + partner switch with back-fill), Pattern 2 (stats, list filter, calendar), Pattern 3 (test-driver rule at assignment and at send time), Pattern 4 (purge: list, guarded delete, run record, owner script); Pitfalls 1-9; "Dependency graph of a booking" |
| CERT-02 | The booking view shows every field GNet asks to see as evidence, plus a log of the exchange with GNet (what arrived, what we answered, what we sent). *(FI-3, FI-4, FI-5, FI-6, FI-7, FI-20, FI-23)* | Pattern 5 (inbound capture wrapper), Pattern 6 (outbound capture hook), Pattern 7 (read APIs, evidence section, Exchange log tab), Pattern 8 (erasure reaches the log); "Evidence field map"; Pitfalls 10-16 |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

Source: `/Users/romanustyugov/Desktop/Prestigo/CLAUDE.md` (the worktree has no `CLAUDE.md` of its own).

- Type check `npx tsc --noEmit`; baseline on this branch is 25 errors, all in `tests/`. [VERIFIED: `npx tsc --noEmit | grep -c "error TS"` printed 25 this session] Lint `npx eslint --quiet <files>`. Tests `npx vitest run <files>`; never `vitest related`.
- No hard-coded `€` prices in `app/` or `components/`. The evidence section shows amounts only through existing formatters and existing components; it types no amount.
- No secrets or `.env*` in commits; never read `.env.local`. The purge script must not read an env file and must not take the service key as an argument.
- Security work: run tests, commit with the `security:` prefix. This phase is security-relevant.
- New EN strings in `messages/en.json` need translations in all locales. Admin and driver screens use hard-coded English literals (Phase 99 research verified no `useTranslations` under `app/(internal)/driver`), so this phase adds no `messages/*.json` key. [VERIFIED: 99-RESEARCH.md line 85]
- `middleware.ts` matcher: no new static extension. New admin routes sit under `/api/admin`, which the middleware already covers for CSRF (see Pattern 7).
- Vercel Preview deploys always fail (non-blocking). Dev server, browser, database and `npm install` are not available to executors.
- Marketing-content rules (no prices, no Uber comparison) do not apply: no public content changes.

## Summary

Nothing reads `is_test` and nothing writes `gnet_exchange_log` today. [VERIFIED: `grep -rn "is_test" app lib components tests` returned one hit, the migration text test `tests/gnet-data-model-migration.test.ts:227`; no `from('gnet_exchange_log')` exists in `app/` or `lib/`] Both columns and the log table have been live since migrations 104 and 107, so the phase is wiring plus two new SQL files, not a data-model phase. The wiring is wide: one stamp at intake, one back-fill call, eleven places that count or notify, two capture points, three read endpoints and four admin surfaces.

Seven findings change the plan shape compared with what CONTEXT assumed:

1. **The bookings list does not read `select('*')`.** It reads through the RPC `admin_search_bookings` (`SELECT b.*` turned into `to_jsonb`), paged in SQL. `is_test` reaches the list and the board anyway, but the filter "All / Hide test / Only test" (D-13) is impossible in TypeScript without breaking paging and totals: the RPC must be re-created with one more defaulted argument, as migration 089 did for `p_hide_cancelled`.
2. **The outbound exchange cannot be recorded from `drainGnetPushes` alone.** The request body is built inside `postOnce` in `lib/gnet-client.ts`, the answer body of a successful push is never read, `pushGnetStatus` returns `void` and can make up to three HTTP attempts in one call. The capture needs a small observer hook in the client; the write still happens in the drain (D-19 holds).
3. **A test reservation creates records outside the purge's reach.** Two triggers on `bookings` queue `lead.booking` and `sync.booking` for every GNet booking; the handlers create an EspoCRM Lead, an identity row when the lead passenger has a real email, and a Chatwoot contact. The purge can remove Supabase rows only. CONTEXT asked research to check this ("Deferred Ideas", last bullet): it needs more than the purge.
4. **Exchange rows without a booking keep passenger data for ever.** A refused NEW, a QUOTE and an invalid payload are stored with transaction id only (D-22). Erasure finds log rows through bookings (D-24), and retention is "as long as the booking exists" (D-23): for these rows there is no booking, so nothing ever blanks them.
5. **Four core tables are not in the repo.** `bookings`, `drivers`, `driver_assignments` and `email_log` were created before migration 038, the oldest file in `supabase/migrations/`. Their foreign keys and delete rules are not readable here; the purge must check the catalogue at run time and fail closed.
6. **The loaded partner-change summary holds only unreviewed events.** The evidence items "applied UPDATE" and "cancel answer" need every partner event, also the reviewed ones, so the evidence endpoint reads them itself (D-25 already asks for an endpoint loaded on open).
7. **GNet's public certification page asks for request, response and callback examples, not screenshots**, and does not define "Needs review". The exchange list is therefore the main evidence artefact; a "copy JSON" control matters more than a compact screenshot layout.

Three existing test suites pin behaviour this phase changes and will go red unless the plan names them: 17 `after()` count assertions in `tests/gnet-farmin.test.ts`, the "live definition is the 115 one" assertion in `tests/migration-115.test.ts:244`, and `tests/migration-109.test.ts:192` if `gnet_intake_new` is re-created.

**Primary recommendation:** Two new migrations on top of 116 / 117 (working numbers 118 and 119). 118 = test flag: a stamp trigger on `gnet_bookings` insert (not a re-creation of `gnet_intake_new`), the partner switch RPC with back-fill and calendar re-sync, the evidence-hold column, the driver test flag with an assignment guard trigger, `stats_trips()` and `admin_search_bookings` re-created with one added clause each. 119 = purge functions with a catalogue-checked delete and a run record, a size cap and a time index on the log, and `erasure_anonymise_person` re-created with one added statement. TypeScript then adds one pure module for the flag rules, one module for the log (redaction, cap, writers), a Farm In wrapper, a client observer, and the admin surfaces. Live apply and owner actions are the last two plans, in the style of 99-11 and 99-12.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Stamping `bookings.is_test` at intake | Database (trigger in the intake transaction) | — | D-02: same transaction as the intake; no deployed-route signature changes |
| Flagging a sender and marking its existing reservations | Database (one RPC) | API (admin route, confirm dialog) | D-03: "in the same database call"; row locks close the race with a NEW in flight |
| Stats exclusion | Database (`stats_trips()`) and API (`/api/admin/stats`) | — | D-06 names both places |
| List filter | Database (`admin_search_bookings`) | Browser (filter control) | Paging and totals are computed in SQL |
| Office calendar exclusion | API (`syncBookingToCalendar`) | Database (explicit `gcal_sync_post` from the flag RPC) | D-07: single calendar writer; re-sync on flagging |
| Test-driver rule at assignment | Database (trigger on `driver_assignments`) and API (assign route, 422) | Browser (picker shows matching drivers) | D-09: "admin API and database" |
| Test-driver rule at send time | API / Backend (one helper, called by every sender) | — | No single transport exists; a static test pins the coverage |
| Purge rules | Database (two service-role functions) | Owner script (list, confirm, delete) | D-14, D-15: rules in SQL, no admin button |
| Inbound exchange capture | API (wrapper around the Farm In handler, write in `after()`) | — | D-21: never delays or changes the answer |
| Outbound exchange capture | API / Backend (`lib/gnet-client.ts` observer, write in `drainGnetPushes`) | — | The body and the HTTP result exist only in the client |
| Exchange log read, evidence data | API (admin-guarded endpoints, service client) | Browser (evidence section, tab) | D-25: admin only, loaded on open |
| Erasure of log bodies | Database (`erasure_anonymise_person`) | API (counter in `lib/erasure-store.ts`) | D-24 |
| "TEST" marks | Frontend Server (loaders add `is_test`) | Browser (badge) | Driver loaders use explicit selects |

## Standard Stack

No new packages. Everything is built from modules already in the worktree. [VERIFIED: `package.json` lines 30-84: `@supabase/supabase-js ^2.101.0`, `next ^16.2.3` (installed 16.2.3), `react 19.2.3`, `zod 4.3.6`, `typescript ^5`, `vitest ^4.1.1`]

### Core
| Module | Where | Purpose | Why standard |
|--------|-------|---------|--------------|
| `after()` from `next/server` | imported by 20 files, incl. the Farm In route | Work after the answer | Runs even when the response failed or the handler threw; best-effort, not retried [CITED: nextjs.org/docs/app/api-reference/functions/after] |
| `gcal_sync_post(uuid)` | migration 063:21 | Queue one calendar re-sync through pg_net | The shared sender both calendar triggers already use |
| `syncBookingToCalendar` | `lib/google-calendar.ts:309` | The single calendar writer; deletes the event of a non-active booking | D-07 enforcement point |
| `admin_search_bookings` | migration `089_admin_search_bookings_hide_cancelled.sql:21` | Paged admin list and dispatch range | Latest definition; gains one argument |
| `stats_trips()` | migration 084:535 | The one SQL source of the three stats RPCs | Latest definition; gains one clause |
| `erasure_anonymise_person` | migration 115:223 | Erasure of booking data | Latest definition (116 and 117 do not re-create it) |
| `BadgeShell` | `components/admin/StatusBadge.tsx:48` | Every admin chip | Token families, `wrap` option from plan 99-19 |
| `getAdminUser`, `enforceMaxBody` | `lib/supabase/server`, `lib/request-guards.ts:94` | Admin route guard | Existing guard order |
| `logEmail` | `lib/email-log.ts` | E-mail dedupe | Unchanged |
| `loadMigration`, `latestFunctionBody` | `tests/helpers/latest-migration.ts` | Text tests of SQL | The only SQL proof executors have |

### Supporting
| Module | Purpose | When to use |
|--------|---------|-------------|
| `scripts/gnet-farmin-latency-check.sh` + `tests/gnet-farmin-latency-script.test.ts` | Owner-run script that asks for secrets with `read -rs` and hands them to curl on standard input (`--config -`); its text test runs `bash -n` and checks the executable bit | Template for the purge script and its test |
| `lib/gnet-partner-change.ts` (`CANCEL_REFUSED_TEXT`, `UPDATE_REFUSED_TEXT`, labels) | Fixed texts of refusals | Evidence item 7 shows the reason sent without a second copy of the wording |
| `components/admin/BookingChangeHistory.tsx` + `/api/admin/bookings/[id]/audit-log` | Old and new values of partner changes | Evidence item 6 reads the same route |
| `lib/outbox-store.ts` `BOOKING_COLUMNS`, `lib/lead-sync.ts` `deliverBooking`, `lib/sync-resolve.ts` `resolveBooking` | CRM lead and identity hop | Only if the owner approves keeping test passengers out of the CRM (Open Question 3) |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Stamp trigger on `gnet_bookings` | Re-create `gnet_intake_new` (109 body + one statement) | Both are in the intake transaction. Re-creation restates a 13-argument live function that every NEW goes through, with no SQL parser before the live apply, and breaks `tests/migration-109.test.ts:192` (`intake` there is the latest definition and must equal the 108 body plus one block). The trigger is about 15 lines of new SQL, touches no live function and no existing test. Recommended: trigger |
| Explicit `gcal_sync_post` in the flag RPC | Add `is_test` to the column list of trigger `bookings_gcal_sync` | The trigger route re-creates a live trigger (063:88-98) and fires on every future write of the column; the explicit call re-syncs exactly the rows the switch marked. Recommended: explicit call |
| Observer field on `GnetPushDetails` | A fifth argument of `pushGnetStatus`, or returning the attempts | A fifth argument breaks about 20 exact-arity assertions (`expect(send).toHaveBeenCalledWith('RES-1', 'COMPLETE', '120.00', expect.any(Object))`, `tests/gnet-push-engine.test.ts:461-510`); a field inside `details` passes `expect.any(Object)` and `objectContaining`. Recommended: field |
| Two migrations (118, 119) | One migration | Two files let two plans work without one executor carrying both halves; 116 / 117 set the precedent. Apply order 116, 117, 118, 119 on one day |
| Bash + curl purge script | Node script with a hidden prompt | The repo's owner-secret scripts are bash with `read -rs`; the text-test pattern exists. Recommended: bash |

**Installation:** none. **Version verification:** not applicable.

## Package Legitimacy Audit

No external packages are installed by this phase. **Packages removed due to [SLOP] verdict:** none. **Packages flagged [SUS]:** none.

## Architecture Patterns

### System Architecture Diagram

```
GNet ──POST /api/gnet/farmin──▶ POST (new thin wrapper)
                                   │  trace = { authenticated, kind, transactionId, bookingId, requestBody, receivedAt }
                                   ▼
                          handleFarmIn(req, trace)  (today's POST body, unchanged answers)
                                   │  size guard ─▶ Basic Auth ─▶ JSON ─▶ zod ─▶ CANCEL | UPDATE | QUOTE | NEW
                                   ▼
                                Response ───────────────────────────────▶ GNet (unchanged, < 3 s)
                                   │ authenticated?
                                   └─ yes ─▶ recordInboundExchange(trace, response)  [own module, own after()]
                                              redact ─▶ cap ─▶ INSERT gnet_exchange_log (direction 'in')

NEW ─▶ gnet_intake_new ─▶ INSERT gnet_bookings ─▶ trigger: partner.is_test ? UPDATE bookings SET is_test = true
                                                                              (same transaction, fires no other trigger)

Office: GNet → Partners → "Test sender" ─▶ GET preview (counts, trips with a real driver)
        confirm ─▶ POST ─▶ gnet_partner_set_test(partner, on, actor)
                             lock partner FOR UPDATE ─▶ refuse the service record
                             ON: partner.is_test = true ─▶ UPDATE bookings SET is_test = true (its reservations)
                                 ─▶ PERFORM gcal_sync_post(id) for calendar-active ones ─▶ webhook ─▶ syncBookingToCalendar
                             OFF: partner.is_test = false only

is_test readers:  stats_trips() ─▶ stats_conversion / stats_customers / stats_b2b
                  /api/admin/stats (8 queries, .eq('is_test', false))
                  admin_search_bookings(p_test) ─▶ list filter All / Hide test / Only test
                  syncBookingToCalendar: test ─▶ DELETE office event; test calendar configured ? upsert there : nothing
                  driver senders ─▶ canNotifyDriver(booking.is_test, driver.is_test) ─▶ send | silent
                  driver_assignments BEFORE INSERT trigger + assign route: booking.is_test must equal driver.is_test
                  badges: list, board, in-app calendar, booking header, partner value, driver screens, "[TEST]" office mail

Status push: drainGnetPushes ─▶ claim ─▶ send(…, { …details, onAttempt }) ─▶ lib/gnet-client postOnce
                                              each HTTP attempt ─▶ onAttempt({ body, status, text })
                 ─▶ ledger.record ─▶ recordOutboundExchanges(attempts)  (after the record, bounded, never throws)
                                       redact ─▶ INSERT gnet_exchange_log (direction 'out')

Admin read: booking view opened ─▶ GET /api/admin/bookings/[id]/gnet-evidence ─▶ exchanges (by booking, by transaction id)
                                                                              + every partner event
            GNet → Exchange log tab ─▶ GET /api/admin/gnet/exchange-log (no bodies, keyset pages, exact transaction id)
                                    ─▶ GET /api/admin/gnet/exchange-log/[id] (one row with bodies)

Owner terminal: scripts/gnet-test-purge.sh ─▶ read -rs key ─▶ rpc gnet_test_purge_list ─▶ table (no personal data)
                 --delete ─▶ typed phrase with the count ─▶ rpc gnet_test_purge_delete(count, fingerprint, actor)
                               match again ─▶ any money trace or unknown dependent ? stop : ordered delete ─▶ run record

Erasure saga ─▶ erasure_anonymise_person ─▶ (+) blank request_body, response_body, message of the person's log rows
```

### Recommended Project Structure
```
supabase/migrations/118_gnet_test_flag.sql              # drivers.is_test, gnet_partners.evidence_hold, stamp trigger,
                                                        # gnet_partner_test_preview, gnet_partner_set_test,
                                                        # assignment guard trigger, stats_trips, admin_search_bookings
supabase/migrations/119_gnet_purge_exchange_log.sql     # gnet_test_purge_runs, gnet_test_purge_list, gnet_test_purge_delete,
                                                        # log size CHECKs + created_at index, erasure_anonymise_person
.planning/phases/100-…/100-NN-smoke-118.sql, 100-NN-smoke-119.sql   # rolled-back smokes, run only by the live apply
lib/gnet-test-flag.ts                                   # pure: canNotifyDriver, assignment rule, testSubject, labels, filter values
lib/gnet-exchange-log.ts                                # pure: kinds, redact, cap, row builders; + the two writers (never throw)
lib/gnet-exchange-read.ts                               # service-client readers for the booking view and the tab
app/api/gnet/farmin/route.ts                            # POST becomes a wrapper; today's body becomes handleFarmIn(req, trace)
lib/gnet-client.ts, lib/gnet-push.ts                    # onAttempt observer; write after ledger.record
app/api/admin/stats/route.ts, lib/google-calendar.ts    # exclusion
app/api/admin/gnet/partners/[id]/test/route.ts          # GET preview, POST switch
app/api/admin/drivers/…, components/admin/DriverForm.tsx        # "Test driver"
app/api/admin/bookings/[id]/gnet-evidence/route.ts      # exchanges + partner events of one booking
app/api/admin/gnet/exchange-log/route.ts, …/[id]/route.ts       # the tab
app/(internal)/admin/(dashboard)/gnet/exchange-log/page.tsx, components/admin/gnet/GnetExchangeLogPanel.tsx,
components/admin/gnet/GnetEvidenceSection.tsx, GnetExchangeList.tsx, GnetTestBadge.tsx
scripts/gnet-test-purge.sh                              # owner-run
tests/migration-118.test.ts, migration-119.test.ts, gnet-test-flag.test.ts, gnet-exchange-log.test.ts,
tests/gnet-test-purge-script.test.ts, gnet-evidence-*.test.ts(x), admin-gnet-exchange-log.test.ts …
```

### Pattern 1: The test flag (D-01..D-05)

**Stamp at intake (same transaction, no signature change).** The current intake is `gnet_intake_new` in migration 109 (lines 222-357); 110 to 117 do not re-create it. [VERIFIED: `grep "CREATE OR REPLACE FUNCTION public.gnet_intake_new"` lists 105:25, 108:25, 109:222 only] It resolves `v_partner`, inserts the booking, then:

```sql
-- supabase/migrations/109_gnet_reservation_content_writers.sql:318-327 (verbatim)
  INSERT INTO public.gnet_bookings (
    booking_id, gnet_res_no, transaction_id, raw_payload, partner_id, account_number,
    requester_id, requested_vehicle_type, mapped_vehicle_class, mapping_exact,
    pickup_tz, pickup_tz_source, price_calc_state
  )
```

An `AFTER INSERT ... FOR EACH ROW` trigger on `public.gnet_bookings` runs inside that statement, so it is the intake transaction for a NEW and for an UPDATE taken as a NEW (both go through `runIntake`, `app/api/gnet/farmin/route.ts:544`). A replay inserts nothing and is not touched. No trigger exists on `gnet_bookings` today. [VERIFIED: `grep "CREATE TRIGGER"` over all migrations lists none on `gnet_bookings`]

The stamp `UPDATE public.bookings SET is_test = true` fires no other trigger: `bookings_gcal_sync` watches `status, pickup_utc, pickup_date, pickup_time, hours, distance_km, origin_address, destination_address, vehicle_class, passengers, luggage, client_first_name, client_last_name, client_phone, client_email, flight_number, terminal, special_requests, operator_notes, extra_child_seat, extra_meet_greet, driver_id` [VERIFIED: 063:88-98]; `bookings_crm_sync` watches `status, leg, booking_reference, pickup_utc, pickup_date, pickup_time, origin_address, destination_address, trip_type, vehicle_class, amount_eur, amount_czk, outbound_amount_czk, return_amount_czk, payment_intent_id, payment_link_id, invoice_number, booking_source, client_first_name, client_last_name, client_email, client_phone, flight_number, driver_id, user_id` [VERIFIED: 069:684-695]; `bookings_lead_outbox` and `bookings_status_log` watch `status` only [VERIFIED: 067:162-166, 084:119-123]. `is_test` is in none of them.

**Partner switch (D-03).** `gnet_partners.is_test` exists (`is_test        boolean     NOT NULL DEFAULT false`, 104:52) and no route can write it: `partnerPatchSchema` is `.strict()` with `name, contact_name, contact_email, contact_phone, note, review_state` only, and `PARTNER_COLUMNS` of both partner routes does not select it. [VERIFIED: `lib/gnet-admin-schemas.ts:77-88`; `app/api/admin/gnet/partners/[id]/route.ts:17-18`] Keep it out of the generic PATCH: the switch is its own RPC and its own route, because it is a bulk write with a confirm step.

- `gnet_partner_test_preview(p_partner_id uuid) RETURNS jsonb`: `{ is_service_record, is_test, reservations_total, reservations_to_mark, with_real_driver: [{ reference, status, pickup_date }] }`. "With a real driver" = a live assignment (not declined, `released_at IS NULL`) whose driver is not a test driver. References, status and date only.
- `gnet_partner_set_test(p_partner_id uuid, p_is_test boolean, p_actor uuid) RETURNS jsonb`:
  1. `SELECT ... FROM public.gnet_partners WHERE id = p_partner_id FOR UPDATE`. It must be `FOR UPDATE`, not a bare `UPDATE`: the intake's insert into `gnet_bookings` holds `FOR KEY SHARE` on the partner row through the foreign key (`partner_id uuid REFERENCES public.gnet_partners(id) ON DELETE RESTRICT`, 104:107), and only `FOR UPDATE` conflicts with it. Either the switch waits for the NEW in flight and then marks it, or the NEW waits for the switch and its trigger reads the committed flag. [ASSUMED: PostgreSQL row-lock conflict table, training knowledge; prove in the smoke as far as one session can, see Pitfall 6]
  2. `account_number IS NULL` → `{ status: 'service_record' }`, nothing written (D-03).
  3. ON: `is_test = true`; `UPDATE public.bookings b SET is_test = true WHERE b.is_test = false AND b.id IN (SELECT g.booking_id FROM public.gnet_bookings g WHERE g.partner_id = p_partner_id) RETURNING id, status`; for each returned row whose status is in the calendar-active list `PERFORM public.gcal_sync_post(id)`. The active list in the live trigger function is `ARRAY['confirmed','assigned','en_route','on_location','on_board','completed','no_show']`. [VERIFIED: 084:310]
  4. OFF: `is_test = false` on the partner only. No booking is written (D-03).
  5. Answer `{ status: 'on' | 'off' | 'service_record' | 'not_found', marked: n }`.
- `gnet_partners.evidence_hold boolean NOT NULL DEFAULT true` (D-16). No function, route or script of this phase sets it to false; a text test pins that. The release is Phase 102.

**Production fit.** Both partner rows that hold reservations have an account number, `review_state` 'reviewed', `source` 'migration' and `is_test = false`; no reservation sits on the service record. [VERIFIED: orchestrator prod read 2026-12-22] So the CONTEXT concern "which partner record holds the gnettest bookings" is resolved: both can be flagged.

### Pattern 2: The three exclusion surfaces

**(a) Revenue statistics (D-06).**

- `stats_trips()` latest definition is 084:535-581. Its filter is `WHERE b.leg IS DISTINCT FROM 'return' AND b.status IN ('confirmed', 'assigned', 'en_route', 'on_location', 'on_board', 'completed')`. [VERIFIED: 084:577-580] Re-create it with the body verbatim plus `AND b.is_test = false`, then `REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated` and `GRANT ... TO service_role` (084:590, 596 do this). `stats_customers` and `stats_b2b` take their trips only from `public.stats_trips()` [VERIFIED: 082:62, 166]; `stats_conversion` (latest 093:32) reads `stats_trips()` and one direct `public.bookings` branch for abandoned checkouts, gated by `identity_is_abandoned`, which is `p_status = 'unpaid' AND p_source = 'online' AND p_payment_link_id IS NULL` [VERIFIED: 069:156-169]: a GNet booking can never match it, so `stats_conversion` needs no change.
- `app/api/admin/stats/route.ts:113-120` holds the eight direct queries; each ends in `.in('status', COUNTED_STATUSES)`, where `COUNTED_STATUSES = [...REVENUE_STATUSES]` and `REVENUE_STATUSES` is `'confirmed', 'assigned', 'en_route', 'on_location', 'on_board', 'completed'`. [VERIFIED: route.ts:8, 113-120; `lib/booking-status.ts:68-75`] Add `.eq('is_test', false)` to each. The column is `NOT NULL DEFAULT false` and live, so the filter is safe before the new migrations. A source test counts eight occurrences.
- What a test reservation does to these figures today: the five revenue queries sum `amount_czk`, which the intake writes as `0` for every GNet booking (109:300-316, the `VALUES` list carries `p_mapped_class, NULL, NULL, 0`), so GNet bookings add nothing to CZK revenue; they do count in the three `count: 'exact'` KPIs, and `stats_trips()` counts their `amount_eur`. [VERIFIED: route.ts:113-120; 084:565-573]
- Other revenue readers found: (1) the EspoCRM Lead of the booking carries `opportunityAmount` (`lib/lead-mapping.ts:442-443`), see Open Question 3; (2) `panel_bookings` (084, per-person `trip_count` / `spent_eur` for the Chatwoot panel) reads bookings per identity, not a statistic; (3) the two KPI cards "Today" / "This week" of the bookings workspace count rows of `/api/admin/bookings` (`components/admin/BookingsWorkspace.tsx:257, 268`): booking counts, not revenue. Recommendation: pass the new list filter value "hide" to those two KPI fetches so robot runs do not inflate the cards; D-13 keeps test rows visible in the list itself. No price report or export route exists. [VERIFIED: grep of `amount_eur|amount_czk` readers in `app/`, `lib/`]

**(b) Bookings list filter (D-13).** `GET /api/admin/bookings` calls `supabase.rpc('admin_search_bookings', { p_query, p_start_date, p_end_date, p_trip_type, p_status, p_sort, p_offset, p_limit, p_hide_cancelled })` (route.ts:300-311); the dispatch route calls it with the first eight named arguments. [VERIFIED: `app/api/admin/bookings/route.ts:300-311`; `app/api/admin/bookings/dispatch/route.ts:71-80`] The latest definition is `089_admin_search_bookings_hide_cancelled.sql:21-36`, signature `(text, text, text, text, text, text, integer, integer, boolean)`, `SET search_path TO 'public', 'pg_temp'`, preceded by `DROP FUNCTION IF EXISTS public.admin_search_bookings(text, text, text, text, text, text, integer, integer);`. Repeat that recipe: drop the nine-argument form, create the ten-argument form with `p_test text DEFAULT NULL` (`'hide'` → `b.is_test = false`, `'only'` → `b.is_test = true`, anything else → no filter), revoke and grant again. Named-argument calls with eight or nine arguments keep resolving, so the deployed code and the dispatch route are unaffected. `origin/main` has no later definition of this function. [VERIFIED: `git grep -l "FUNCTION public.admin_search_bookings" origin/main -- supabase/migrations` ends at 089]

**(c) Office calendar (D-07).** Chain: trigger `bookings_gcal_sync` (063:88-98) and `driver_assignments_gcal_sync` (113:335-340, `AFTER INSERT OR UPDATE OF status, vehicle_id, released_at`) → `gcal_sync_post` (pg_net POST with a vault secret) → `app/api/webhooks/booking-calendar/route.ts` → `syncBookingToCalendar(bookingId)`. Only the webhook calls it. [VERIFIED: grep `syncBookingToCalendar(`] The function re-reads the booking and, when it is not active, deletes the event: `if (!isActive) { const res = await fetch(`${eventUrl}/${eventId}`, { method: 'DELETE', headers }) ...` with 404 and 410 accepted. [VERIFIED: `lib/google-calendar.ts:335-345`] So:

- Add `is_test` to the select (line 316-324). When `row.is_test` is true: always run the existing DELETE against the office calendar; then, if a test calendar id is configured, upsert the same event id there (same service account, same `buildCalendarEvent`), else return.
- A missing row (`row` null, for example after a purge) deletes from the office calendar as today and, when a test calendar is configured, from that one too: after a purge nobody knows the row was test.
- An event that already exists when the partner gets flagged disappears because step 3 of `gnet_partner_set_test` queues one sync per affected active booking; the webhook then takes the delete branch.
- Env name for the optional second calendar is new, for example `GOOGLE_CALENDAR_TEST_ID` [ASSUMED name]; without it test reservations are mirrored nowhere (D-07). The existing env names are `GOOGLE_CALENDAR_ID`, `GOOGLE_CALENDAR_SA_EMAIL`, `GOOGLE_CALENDAR_SA_KEY`. [VERIFIED: `lib/google-calendar.ts:12-13, 52-58`]

### Pattern 3: Driver notifications and the "Test driver" rule (D-08..D-11)

**The driver record.** `drivers` was created before migration 038; later files add `cabinet_enabled`, `cabinet_invited_at`, `vehicle_plate` (100:21-23) and `default_vehicle_id` (113:31-32). Add `is_test boolean NOT NULL DEFAULT false` (metadata-only). The admin list reads `select('*')` (`app/api/admin/drivers/route.ts:21-24`), so the flag reaches the table without a loader change; the create and patch schemas (`driverCreateSchema`, `driverPatchSchema`) need the new optional boolean.

**At assignment (D-09), two layers.** The only code that inserts an assignment is the assign route: `.from('driver_assignments').insert({ booking_id: bookingId, driver_id: driverId, vehicle_id: vehicleId })`. [VERIFIED: `app/api/admin/bookings/[id]/assign/route.ts:139-143`; `grep "\.insert("` over `from('driver_assignments')` call sites shows no other] No SQL function inserts one. [VERIFIED: `grep "INSERT INTO public.driver_assignments" supabase/migrations` returned nothing]

- API: read `is_test` with the driver (line 57) and the booking (line 68); when they differ answer 422 before the insert, next to the existing 422 gates (`vehicle_required`, `driver_phone_missing`, lines 124-136). Codes: `test_driver_required` (test trip, real driver) and `test_driver_not_allowed` (real trip, test driver).
- Database: `BEFORE INSERT` trigger on `public.driver_assignments` that raises when `bookings.is_test IS DISTINCT FROM drivers.is_test`. It is additive; the 116 / 117 smokes insert throwaway drivers and bookings that are both non-test, so they keep passing.
- The existing partner gates still apply to the test driver: he needs a phone and a vehicle, or the assign route refuses a partner booking. [VERIFIED: route.ts:124-136] Put it in the owner actions.

**At send time (D-09 second guard).** There is no single transport: pushes go through `sendDriverPush(supabase, driverId, payload)` (no booking in its arguments) and e-mails through ten `sendDriver*` functions in `lib/email.ts`. Every sender, with what it already reads:

| # | Sender | File:line | What it sends |
|---|--------|-----------|---------------|
| 1 | Assign route | `app/api/admin/bookings/[id]/assign/route.ts:270-321` | offer e-mail + push (cabinet) or token e-mail |
| 2 | Offer notice | `lib/driver-cabinet/offer-notify.ts:50-66` | called by 1 |
| 3 | Vehicle change | `app/api/admin/bookings/[id]/vehicle/route.ts:163` | push |
| 4 | Vehicle switched off | `app/api/admin/fleet/[id]/route.ts:105` → `lib/fleet-release-notify.ts:68-140` | push + "trip removed" e-mail |
| 5 | Driver accepted | `lib/driver-offer.ts:73` → `lib/driver-accept-email.ts:50-103` | accepted e-mail |
| 6 | 24 h reminder | `app/api/cron/reminder-24h/route.ts:134` | driver reminder e-mail |
| 7 | 2 h reminder | `app/api/cron/reminder-2h/route.ts:150` | driver reminder e-mail |
| 8 | Partner cancel / change / release | `lib/gnet-partner-notify.ts:138, 152, 266, 285, 356` | push + e-mail |
| 9 | Catch-up of lost notices | `lib/gnet-partner-notice-catchup.ts:214, 222` | calls 8 |
| 10 | Site or office cancel | `lib/payments/cancel.ts:255, 279-304` | "trip cancelled" e-mail |

(`lib/driver-offer.ts:56` `sendDriverDeclineNotification` goes to the office, not to a driver; login-code and cabinet-invite mails are not about a booking.)

Rule, as one pure helper in `lib/gnet-test-flag.ts`: `canNotifyDriver({ bookingIsTest, driverIsTest })` is false only when the booking is test and the driver is not. Senders 1 and 2 are already covered by the assignment gate; add the check anyway so one static test can require it in every file of the table. Each sender already reads the booking and the driver, so the cost is one more column in two selects; where a sender has only ids (3, 8) use one small async reader `loadDriverNoticeFlags(supabase, bookingId, driverId)`. On a failed read: allow the notice and log a code. The assignment gate is the primary control; a notice about a test trip to a real driver is a nuisance, a real notice that is not sent is a missed trip.

**Client e-mails (D-11) are already skipped for partner bookings.** `lib/booking-status-service.ts:275` runs the client e-mail block only `if (previousStatus !== to && !isPartnerBooking(...))`, line 408 returns early for a partner booking, both reminder crons set `const skipClientMail = isPartnerBooking(booking)` (`reminder-2h/route.ts:140`, `reminder-24h/route.ts:124`), and `isPartnerBooking` is `b.booking_source === 'gnet'` (`lib/booking-status.ts:147-149`). [VERIFIED: those lines] Nothing to add.

**Office e-mails "[TEST]" (D-11).** Subjects today: `'New GNet partner account'` (`lib/email.ts:891`), `` `GNet status not delivered: ${reference}` `` (933), `` `GNet status not queued: ${reference}` `` (946), and the four partner-change subjects (1072, 1089, 1103, 1115). [VERIFIED: `lib/email.ts`] One helper `testSubject(subject, isTest)` and an optional `isTest` on the data of `sendGnetPushAlert` and `sendGnetPartnerChangeAlert`. The push alert learns the reference through the injectable `loadBookingReference?: (bookingId: string) => Promise<string | null>` (`lib/gnet-push.ts:247, 595`); do not change that signature (tests inject it), add a second optional reader for the flag that defaults to false on any failure. The "new partner" mail goes out on the first reservation of a new account, before anybody can flag the sender, so it never carries the prefix.

**Driver screens (D-10).** All four loaders use explicit selects, so `is_test` must be added to each: `lib/driver-cabinet/offers.ts:22`, `lib/driver-cabinet/rides.ts:24`, `lib/driver-cabinet/ride-detail.ts:24`, and `TRIP_SELECT` of `app/(internal)/driver/trip/[token]/TripScreenForToken.tsx:112-113, 172`. The token response page `app/(internal)/driver/response/page.tsx` is the fifth driver surface. Phone timing, e-mail content and note visibility stay untouched.

### Pattern 4: The purge (D-14..D-18)

#### Dependency graph of a booking

Every foreign key to `bookings` in the repo, with its delete rule:

| Table | Rule | Evidence | Purge treatment |
|-------|------|----------|-----------------|
| `gnet_bookings.booking_id` | `ON DELETE RESTRICT` | 039:22 | delete before the booking (last child) |
| `booking_payment_events.booking_id` | `ON DELETE RESTRICT`; a `BEFORE UPDATE OR DELETE` trigger raises `'booking_payment_events is append-only'` | 085:118, 169-183 | money trace: one row stops the whole run; never deleted |
| `booking_payment_consents.booking_id` | `ON DELETE RESTRICT` | 085:206 | money trace |
| `booking_extra_charges.booking_id` | `ON DELETE RESTRICT` | 089_stops:113 | money trace |
| `booking_fee_cases.booking_id` | `ON DELETE CASCADE` | 087:305 | money trace (stop; a cascade would remove it silently) |
| `booking_payment_notes.booking_id` | `ON DELETE CASCADE` | 087:365 | money trace (stop) |
| `booking_manage_tokens.booking_id` | `ON DELETE CASCADE` | 087:340 | delete (partner bookings get no manage link, so normally none) |
| `booking_edit_audit_log.booking_id` | `ON DELETE CASCADE` | 055:26 | delete |
| `booking_identity.booking_id` | `ON DELETE CASCADE` | 069:94 | delete (the identity row itself stays, see below) |
| `booking_status_log.booking_id` | `ON DELETE CASCADE` | 084:54 | delete |
| `booking_stops.booking_id` | `ON DELETE CASCADE` | 089_stops:30 | delete |
| `booking_passengers`, `booking_location_parts`, `booking_notes` | `ON DELETE CASCADE` | 106:26, 68, 114 | delete |
| `gnet_exchange_log.booking_id` | `ON DELETE SET NULL` | 107:80 | delete FIRST, by booking id and by transaction id, or the rows survive with a NULL link |
| `gnet_status_pushes.booking_id` | `ON DELETE CASCADE` | 111:70 | delete |
| `gnet_close_versions.booking_id` (`ledger_row_id` → `gnet_status_pushes` `ON DELETE SET NULL`) | `ON DELETE CASCADE` | 114:37, 44 | delete before the ledger rows |
| `booking_stop_marks.booking_id` (`assignment_id` → `driver_assignments` `ON DELETE SET NULL`) | `ON DELETE CASCADE` | 115:31, 33 | delete before the assignments |
| `gnet_partner_events.booking_id` (`assignment_id`, `driver_id` `ON DELETE SET NULL`) | `ON DELETE CASCADE` | 116:75, 81, 82 | delete before the assignments (table exists only after 116) |
| `booking_change_requests.booking_id` | `ON DELETE CASCADE` | `origin/main:supabase/migrations/112_booking_change_requests.sql:19`; live on production, not in this branch | delete only when the table exists (`to_regclass`), and allow-list it |

Not readable from the repo (tables older than migration 038):

| Table | What is unknown | Treatment |
|-------|-----------------|-----------|
| `driver_assignments.booking_id` | delete rule | explicit `DELETE`, no reliance on the rule; it fires no trigger (`driver_assignments_gcal_sync` is `AFTER INSERT OR UPDATE`, 113:336-337) |
| `email_log.booking_id` | whether a foreign key exists; 055:13 calls the table "untracked" | explicit `DELETE` |
| `bookings` itself | any trigger older than 038 on `DELETE` | read once on production (Open Question 1) |

No foreign key at all:

| Reference | Evidence | Treatment |
|-----------|----------|-----------|
| `integration_outbox.aggregate_id` | `aggregate_id    uuid        NOT NULL`, 064:27 | delete rows with `aggregate_type = 'booking'`; a job left behind would only be skipped as `source_missing` (`lib/lead-sync.ts:322`, `lib/sync-resolve.ts:44-46`), but D-17 leaves nothing |
| `chat_leads.converted_booking_id` | `converted_booking_id uuid,`, 078:41 | stop the run when it names a matched booking |
| `erasure_requests.booking_ids` | `booking_ids    uuid[]`, 075 | stop the run when a request that is not finished names a matched booking |
| `bookings.quote_id` | 091 | stop the run when set (a partner booking never has one) |
| `gnet_bookings.partner_id` → `gnet_partners` | `ON DELETE RESTRICT`, 104:107 | the partner row stays |

**Fail closed on anything unknown (D-17).** Before deleting, the function reads `pg_catalog.pg_constraint` for every foreign key whose `confrelid` is `public.bookings`, `public.gnet_bookings` or `public.driver_assignments` and compares the referencing tables with a hard-coded allow-list (the tables above). A table outside the list ends the run with `{ status: 'blocked', reason: 'unknown_dependent', table }` and removes nothing. This is the only way to honour "a dependent row the function does not know about blocks the delete" when half of the tables cascade: without it an unknown cascading child is removed silently.

**Match rule (D-14), all true:** `b.is_test = true`, `b.booking_source = 'gnet'`, a `gnet_bookings` row exists, its partner has `is_test = true` now, and `evidence_hold = false`. Reservations that match everything except the hold are listed as "kept as evidence" (D-16).

**Money trace (D-14).** Any of: a row in `booking_payment_events`, `booking_payment_consents`, `booking_extra_charges`, `booking_fee_cases`, `booking_payment_notes`; `payment_intent_id`, `stripe_customer_id`, `stripe_payment_method_id`, `setup_intent_id`, `hold_payment_intent_id`, `payment_link_id` or `recovery_link_id` not null; `payment_state <> 'none'`; `captured_amount_minor > 0`; `paid_at` or `invoice_number` not null; `quote_id` not null. The defaults a GNet booking gets are `payment_mode ... DEFAULT 'pay_now'`, `payment_state ... DEFAULT 'none'`, `captured_amount_minor ... DEFAULT 0` (085:30-31, 45), so a clean partner booking trips none of them. The partner price (`amount_eur`, `agreed_amount_eur`, `closed_total_eur`, close versions) is NOT a money trace: a robot run always has one.

**Functions (service role only, `SECURITY DEFINER`, empty `search_path`, `REVOKE ... FROM PUBLIC, anon, authenticated` after each):**
- `gnet_test_purge_list() RETURNS jsonb`: `{ removable: [{ reference, partner, status, pickup_date, created_on }], kept_as_evidence: [...], blocked: [{ reference, reason }], count, fingerprint }`. `partner` is the account name or number; no passenger name, phone or address (D-15).
- `gnet_test_purge_delete(p_expected_count integer, p_fingerprint text, p_actor text) RETURNS jsonb`: takes one advisory lock, recomputes the set, stops on any blocked row, refuses when count or fingerprint differ, deletes in the order of the table above, writes the run record, queues `gcal_sync_post` for each removed id (the webhook finds no row and deletes any leftover event), answers `{ status: 'purged', count, run_id }`. A batch limit (suggested 200) keeps one call bounded.
- Fingerprint: `md5(string_agg(b.id::text, ',' ORDER BY b.id))`. Order by id, never by `created_at` (Pitfall 5).
- Run record: new table `gnet_test_purge_runs (id, ran_at, actor text, partner_ids uuid[], booking_count integer, booking_references text[], fingerprint text)`; deny-all RLS, `REVOKE ALL ... FROM anon, authenticated`. A booking reference is not personal data; no name, phone or address is stored (D-17).

**Identity rows.** The cascade removes `booking_identity` links. The `contact_identities` row stays: `chat_leads.identity_id` and `chat_conversations.identity_id` reference it with `ON DELETE CASCADE` (078:34, 58), so deleting an identity from a purge could remove chat history of a real person who shares the robot's e-mail address. Recommendation: the purge never deletes `contact_identities`; it reports how many purged bookings had an identity link. See Open Question 3 for stopping the records from being created.

**Owner script (D-15).** Pattern: `scripts/gnet-farmin-latency-check.sh` (asks with `read -rs -p`, pipes the secret to curl as a config on standard input with `--config -`, refuses plain http to a remote host, `set -euo pipefail`) and its text test (`bash -n`, executable bit, no `.env`, no credential in a command line). [VERIFIED: script lines 22-62; `tests/gnet-farmin-latency-script.test.ts:13-58`] `scripts/gnet-test-purge.sh <supabase-project-url>`:
- no flag: `POST <url>/rest/v1/rpc/gnet_test_purge_list`, prints the three lists as a table, removes nothing;
- `--delete`: prints the list, asks the owner to type a phrase that contains the count (for example `DELETE 12 TEST RESERVATIONS`), then calls `gnet_test_purge_delete` with the count and fingerprint of the list it just printed;
- the key travels only in curl's standard-input config (`header = "apikey: …"`, `header = "Authorization: Bearer …"`), never in an argument, an environment assignment or a file; the URL is an argument and must match `https://*.supabase.co`. [ASSUMED: PostgREST accepts an RPC call with these two headers; the repo calls RPCs only through supabase-js]
- JSON is rendered with `node -e` (Node is a repo requirement); `jq` exists on this machine (`/usr/bin/jq`) but is not guaranteed elsewhere.
- No admin route can stand in for the script: `/api/admin` mutations require an `Origin` header (`CSRF_STRICT_ORIGIN_REQUIRED` starts with `'/api/admin'`, `middleware.ts:44-45`), which a terminal call does not send. This is consistent with D-15 ("no purge button").

**What is proven when (D-18).** Text tests now; a rolled-back smoke on synthetic rows at the live apply; against production only the listing, which must show every gnettest reservation under "kept as evidence".

### Pattern 5: Exchange log, inbound (D-19..D-22)

**Schema.** The live table is exactly:

```sql
-- supabase/migrations/107_gnet_fleet_exchange_log.sql:78-90 (verbatim)
CREATE TABLE IF NOT EXISTS public.gnet_exchange_log (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id     uuid        REFERENCES public.bookings(id) ON DELETE SET NULL,
  transaction_id text        CHECK (transaction_id IS NULL OR char_length(transaction_id) <= 200),
  direction      text        NOT NULL CHECK (direction IN ('in', 'out')),
  kind           text        NOT NULL CHECK (kind ~ '^[a-z_]{1,40}$'),
  http_status    integer,
  success        boolean,
  message        text        CHECK (message IS NULL OR char_length(message) <= 1000),
  request_body   jsonb,
  response_body  jsonb,
  created_at     timestamptz NOT NULL DEFAULT now()
);
```

Indexes: `(booking_id, created_at)` and `(transaction_id)` (107:92-96). Deny-all RLS and `REVOKE ALL ... FROM anon, authenticated` (107:98-120). It has 0 rows. [VERIFIED: orchestrator prod read] **D-19..D-22 need no new column**: time, direction, kind, transaction id, booking link, HTTP status, success, message, request body and answer body all exist. Recommended additions in 119 (the table is empty, so they are instant): a size CHECK on each body, for example `CHECK (request_body IS NULL OR octet_length(request_body::text) <= 131072)`, as the database's own cap (D-20), and `CREATE INDEX ... (created_at DESC, id)` for the Exchange log tab, which lists by time without a booking.

**`created_at`.** The row is written after the answer, so the default `now()` is the write time. Pass the arrival time (inbound) or the start of the attempt (outbound) explicitly, so the list order is the real order of the exchange even when two `after()` writes land out of order.

**Wrapper.** The handler is one function of about 400 lines with 47 `return` statements (`app/api/gnet/farmin/route.ts:215-609`; counted this session). Rename today's `POST` body to `handleFarmIn(req, trace)` and make the exported `POST` a wrapper:

1. create `trace = { authenticated: false, kind: 'invalid', transactionId: null, bookingId: null, requestBody: undefined, receivedAt: new Date() }`;
2. `const res = await handleFarmIn(req, trace)` (on a throw: record http 500 with message `exception`, then rethrow);
3. `if (trace.authenticated) recordInboundExchange(trace, res)`; return `res` untouched.

`handleFarmIn` sets the trace at the points where the facts become known; these are the only edits inside the handler:

| Fact | Where it becomes known | Line |
|------|------------------------|------|
| `authenticated = true` | after `verifyBasicAuth` passed | 223-225 |
| `requestBody = raw` | after `stripUnsafeText(await req.json())` | 232 |
| `kind`, `transactionId` | after `GnetPayloadSchema.safeParse` succeeded; `action` and `isQuote` are computed at 259, 311-313 | 238-243, 259, 311 |
| `bookingId` (cancel) | `found.bookingId` | 270 |
| `bookingId` (replay of a NEW) | `replay.hit.bookingId` (`lookupReplay` returns it, `lib/gnet-intake.ts:47`) | 328-331 |
| `bookingId` (update) | `stored.booking_id` | 464, 534, 584 |
| `bookingId` (new, duplicate) | `intake.bookingId` | 575-588 |

**What "authenticated request" means here.** The order is size guard, then Basic Auth: `enforceMaxBody(req, MAX_BODY_BYTES)` (line 219) answers 413 before any auth check, and a failed `verifyBasicAuth` answers 401 (223-225). Neither is recorded (D-19). The `GET` health check is not an exchange and is not recorded. Everything after line 225 is recorded: invalid JSON (no body, message only, as CONTEXT suggests), a payload that fails zod (the raw parsed JSON, redacted and capped, kind `invalid`), an unknown `griddID`, and the four actions.

**Module boundary (required by the existing tests).** `tests/gnet-farmin.test.ts` mocks `next/server` so that every `after()` callback lands in `afterCallbacks` (lines 48-57) and asserts the exact count 17 times (`expect(afterCallbacks).toHaveLength(1)` / `toHaveLength(0)`, for example lines 1063, 1092, 1394, 1466). If the route itself called `after()` for the log, every one of those assertions would be off by one. Put the scheduling inside `lib/gnet-exchange-log.ts` (`recordInboundExchange` owns its `after()` and its try/catch) and add `vi.mock('@/lib/gnet-exchange-log', …)` to that test file, the same way `@/lib/gnet-partner-notify` is mocked at lines 63-66. The existing counts then stay true and new cases assert the mock's arguments.

**Body and answer.** The answer is read from `res.clone()` inside the `after()` callback; the route builds every answer with `Response.json` (`businessFailure` line 60-63, `infraFailure` 69-71, `intakeSuccess` in `lib/gnet-intake.ts:147-152`). `success` = the answer's `success === true`; `message` = the answer's `message`, our own fixed text, cut to 1000.

**Size cap.** `MAX_BODY_BYTES = 50_000` (line 35) is enforced by `enforceMaxBody`, which reads the `content-length` header only and returns `null` when the header is missing (`lib/request-guards.ts:94-106`). A request without that header is not capped, so the writer must measure `JSON.stringify(redacted).length` itself and, over the cap, store `{ "truncated": true, "bytes": n }` with a message instead of a partial body.

**Redaction (D-20).** Headers are never passed to the writer (the trace has no header field), so the Authorization value cannot reach it. Second line of defence: walk the body and replace the value of any key whose name matches a credential pattern (suggested: `authorization`, `auth`, `token`, `accesstoken`, `refreshtoken`, `password`, `pass`, `pw`, `secret`, `apikey`, `uid`, `credentials`, compared case-insensitively without `_` and `-`) with `'[redacted]'`. Keep the key so the redaction is visible.

**Kinds.** The column allows `^[a-z_]{1,40}$`. Proposed values (new, to be pinned by a test against that pattern): inbound `new`, `update`, `cancel`, `quote`, `invalid`; outbound `status_push`, `status_update`.

### Pattern 6: Exchange log, outbound (D-19)

`drainGnetPushes` (`lib/gnet-push.ts:715`) is the only caller of `pushGnetStatus`. [VERIFIED: `grep pushGnetStatus app lib scripts` shows `lib/gnet-push.ts` only] What it has at the send:

```ts
// lib/gnet-push.ts:758-762 (verbatim)
      try {
        const ctx = await loadContext(bookingId)
        if (!ctx) throw new Error('gnet_bookings row not found')
        const req = buildGnetPushRequest(row, ctx)
        await send(ctx.gnetResNo, req.status, req.totalAmount, req.details)
```

It knows the booking id, the ledger row (`row.id`, `row.code`, `row.kind`) and `ctx.details.transactionId`. It does not have the wire body, the HTTP status of a success, or GNet's answer:

- the body is assembled in `buildStatusBody` (`lib/gnet-client.ts:159-190`, not exported) with `UTCtimestamp` / `LocalTimestamp` taken at send time and serialised inside `postOnce` (192-222);
- `pushGnetStatus` returns `Promise<void>`; the answer text is read only when `!res.ok` (`readErrorDetail`, 251-258) and a 2xx body is dropped;
- one call makes up to three HTTP attempts: the first, a retry after a 401 with a forced token, a retry after a 400 with a non-GUID token (lines 288-315).

**Hook.** Add `onAttempt?: (a: GnetHttpAttempt) => void` to `GnetPushDetails` (not a fifth argument, see "Alternatives Considered"). `postOnce` builds the body object once, calls fetch, reads the answer text once (bounded, for example 4000 characters; a failed body read must not turn a 2xx into a failure) and calls `details.onAttempt?.({ startedAt, body, httpStatus, ok, responseText })` inside try/catch; on a fetch failure it reports `{ httpStatus: null, ok: false, error: 'network' }` before throwing. The token stays in the header (`headers: { token, 'Content-Type': 'application/json' }`, 211-214) and never enters the attempt. `buildStatusBody` picks its fields by name, so the callback is never serialised. `buildGnetPushRequest` stays pure and unchanged; the drain passes `{ ...req.details, onAttempt }`.

**Write.** After `ledger.record(...)` (771-778), not before: the lease must outlast the send (`GNET_PUSH_LEASE_SECONDS` must exceed `GNET_STATUS_PUSH_MAX_MS`, `lib/gnet-client.ts:50-60`), and a slow log insert must not sit inside that window. One row per attempt: `direction 'out'`, `kind` by `row.kind`, `booking_id`, `transaction_id`, `http_status`, `success = ok`, `message` = the code plus a short result, `request_body` = the redacted body, `response_body` = parsed JSON when the text parses, else the text as a JSON string. Awaited with a short race (suggested 2 s) and wrapped in try/catch; a failure logs a code only (D-21). A push that failed before any HTTP call (sign-in, missing setting, no context) has no attempt and gets no row; it stays visible in the push block (D-29). Token requests are in `lib/gnet-token.ts` and are never observed.

The outbound body carries the chauffeur's name and phone, the vehicle and the price (`body.chauffeur`, `body.vehicle`, `body.totalAmount`, 177-188) and `griddID` (line 172), which is the value of env `GNET_GRIDDID` (line 272). See "Decisions the code contradicts", item 3.

### Pattern 7: Read APIs, the evidence section, the tab (D-25..D-31)

**Guard order.** Every admin route in this area runs: `enforceMaxBody` (mutations) → `getAdminUser()` with 401 / 403 → id check with zod, 400 → JSON parse, 400 → schema, 422 → service client. [VERIFIED: `app/api/admin/bookings/[id]/gnet-resend/route.ts:24-41`; `app/api/admin/gnet/partners/[id]/route.ts:27-46`] CSRF is not in the routes: the middleware checks `Origin` for mutations under `/api/admin` (`CSRF_PROTECTED_PREFIXES` and `CSRF_STRICT_ORIGIN_REQUIRED` both start with `'/api/admin'`, `middleware.ts:9-10, 44-45`), so every new route there is covered without code. GET routes are read-only and carry no CSRF check, as today.

**Booking view endpoint** `GET /api/admin/bookings/[id]/gnet-evidence`: guard, uuid 400, booking read (`not_gnet` → 422), then
- the exchange rows of the booking: one query `.eq('booking_id', id)` and one `.eq('transaction_id', tx)`, merged by row id, oldest first. Never build `.or('booking_id.eq.…,transaction_id.eq.…')` with the transaction id: it is partner text of up to 200 characters and would be spliced into a PostgREST filter expression. The repo already avoids this for the list search ("eliminating any chance of filter-expression injection", `app/api/admin/bookings/route.ts:291-297`).
- every partner event of the booking, reviewed or not. The data already attached to the booking is not enough: `summarizePartnerChanges` keeps `unreviewed` events and four "newest" timestamps computed from unreviewed rows (`lib/gnet-partner-change.ts:525-553`), so an UPDATE the office already pressed "Reviewed" on is absent. Event columns to show: `kind` (`'update', 'cancel'`), `outcome` (`'applied', 'refused', 'cancelled'`), `reason_code` (`'too_close', 'in_progress'`), `fields`, `created_at`. [VERIFIED: 116:76-79, 87, 94-96] The table stores no answer text; the reason sent is `CANCEL_REFUSED_TEXT[reason]` / `UPDATE_REFUSED_TEXT[reason]` (`lib/gnet-partner-change.ts`, used at `route.ts:293, 506`), and from this phase on the exact answer is also in the inbound log row.
- old and new values: the existing `GET /api/admin/bookings/[id]/audit-log` already returns `id, field, old_value, new_value, operator_id, changed_at, notified, source` (line 34), with `source` 'gnet_partner' on partner rows. Reuse it.

**Evidence field map (D-26, D-27): what is already loaded with the booking.**

| # | Evidence | Already on the row | Existing component |
|---|----------|--------------------|--------------------|
| 1 | Pickup date and time as sent | `bookings.pickup_date`, `pickup_time` (the intake stores them unconverted, 109:302, 311; the route comment at 358-360 says "stored exactly as sent, never converted") | plain fields |
| 2 | Pickup, stops, drop-off, address parts, airport line | `origin_address`, `destination_address`, `booking.stops`, `booking.reservation.locationParts` | `GnetLegValue`, `GnetAddressParts`, `GnetAirportLine`, `TripRouteSection` |
| 3 | Passengers in the order sent | `booking.reservation.passengers` (`booking_passengers.position`) | `GnetPassengersBlock` (`components/admin/gnet/GnetBookingBits.tsx:127`) |
| 4 | Requested type → class, substitution, assigned vehicle | `booking.gnet.requested_vehicle_type`, `mapped_vehicle_class`, `mapping_exact`, `booking.trip_vehicle` | `GnetVehicleLine` (line 45), `vehicleLabel` |
| 5 | Notes by field with driver visibility | `booking.reservation.notes` | `GnetNotesBlock` (line 421) |
| 6 | Applied and refused UPDATE | not loaded once reviewed | new read (above) + audit-log route |
| 7 | Cancel answer | `partner_changes.cancelledByPartnerAt` only | new read (above) |
| 8 | Exchange in time order | not loaded | new read (above) |

Note scopes in the schema are `'trip', 'pickup', 'dropoff', 'stop', 'name_sign', 'driver', 'affiliate'` (106:115). D-26 lists "trip, pickup, drop-off, each stop, driver, affiliate, other": there is no `other` scope and there is a `name_sign` scope. The section shows the seven stored scopes.

The pickup zone columns are deliberately left out of the admin info (`GNET_INFO_SELECT` comment "no pickup_tz / pickup_tz_source", `lib/gnet-booking-info.ts:65-70`). The time as sent needs no zone; showing the zone stays a discretion item.

**Tab** `GET /api/admin/gnet/exchange-log`: rows without bodies (time, direction, kind, transaction id, booking reference through the booking link, HTTP status, success, message), newest first, keyset paging on `(created_at, id)`, optional exact match `.eq('transaction_id', q)`. `GET /api/admin/gnet/exchange-log/[id]` returns one row with bodies. `TABS` in `components/admin/gnet/GnetTabs.tsx:9-12` holds `{ href: '/admin/gnet/partners', label: 'Partners' }` and `{ href: '/admin/gnet/vehicle-types', label: 'Vehicle types' }`; its comment says later phases append links. Add `{ href: '/admin/gnet/exchange-log', label: 'Exchange log' }` and a thin page like `gnet/partners/page.tsx`.

**Rendering.** Bodies are shown as `JSON.stringify(value, null, 2)` inside a `<pre>` as React text. `message` on an outbound failure is GNet's own error text (up to 300 characters, `readErrorDetail`), so it is untrusted text as well.

**Empty state (D-31).** The date in "the log starts on {date}" is the oldest `created_at` in the table, or a fixed "no exchange has been recorded yet" while the table is empty.

**What the reviewer needs.** GNet's certification page, fetched this session, lists as evidence per test scenario: "Sanitized request, response, and callback examples captured during the test, before the trip closes" and "Expected result and what each system actually recorded, including status changes, customer-account mapping, and notes", and asks to "remove credentials, authentication headers, and real passenger details from shared examples". It does not mention screenshots and does not use the words "Needs review". [CITED: docs.grdd.dev/gnet-platform/certification; summarised by a fetch tool, LOW confidence] No planning document in the repo says what "Needs review" means; Phases 98 and 99 both parked that question for GNet support (`98-OWNER-ACTIONS.md:21`, `99-OWNER-ACTIONS.md:20-21`). Consequence: the exchange list with a "Copy JSON" control per line is what the owner will send; a compact, screenshot-friendly layout is a nice-to-have, not a requirement.

### Pattern 8: Erasure (D-24)

The latest `erasure_anonymise_person` is 115:223 (history: 075, 088, 089, 091, 096, 109, 115). It already treats the stored payload:

```sql
-- supabase/migrations/115_stop_marks.sql:339-343 (verbatim)
  UPDATE public.gnet_bookings g
     SET raw_payload = '{}'::jsonb, last_push_error = NULL
   WHERE g.booking_id = ANY (v_ids)
     AND (g.raw_payload <> '{}'::jsonb OR g.last_push_error IS NOT NULL);
  GET DIAGNOSTICS n_gnet = ROW_COUNT;
```

Re-create it as the 115 body verbatim plus three insertions: a counter variable, one statement right after the block above, and one key in the returned counts.

```sql
  UPDATE public.gnet_exchange_log x
     SET request_body = NULL, response_body = NULL, message = NULL
   WHERE (x.booking_id = ANY (v_ids)
          OR x.transaction_id IN (SELECT g.transaction_id FROM public.gnet_bookings g WHERE g.booking_id = ANY (v_ids)))
     AND (x.request_body IS NOT NULL OR x.response_body IS NOT NULL OR x.message IS NOT NULL);
  GET DIAGNOSTICS n_xlog = ROW_COUNT;
```

Time, direction, kind and status stay (D-24). The TypeScript side picks counters by name from a fixed list (`COUNT_KEYS`, `lib/erasure-store.ts:176-192`) and ignores unknown keys, so a new key `exchange_log_scrubbed` is additive: add it to `AnonymiseCounts`, to `COUNT_KEYS` and to the erasure audit table. `v_ids` comes from `erasure_booking_ids` (110:416), which already matches GNet bookings by any passenger's e-mail or phone, so a partner passenger's erasure reaches the log rows of that booking.

Do robot passengers create identity rows the purge must remove? Yes when the lead passenger has an e-mail: `client_email: lead?.email ?? GNET_CLIENT_PLACEHOLDERS.email` with the placeholder `'noreply@gnet.local'` (`lib/gnet-reservation-content.ts:33, 345`), and `identity_normalize_email` returns NULL only for the placeholder domain (069:137-148); a phone alone never creates an identity ("Rule 1: a phone alone never creates or extends an identity", 072:159). The `booking_identity` link cascades with the booking; the identity row and the CRM records do not (Pattern 4, Open Question 3).

### Anti-Patterns to Avoid
- **Computing "test" at read time from the partner.** D-01: every filter reads `bookings.is_test`. A join to `gnet_partners` in a reader would change the meaning of switching a sender OFF.
- **A log write on the answer path.** No `await` of the insert before `return`; no `after()` call in the route file (Pattern 5).
- **Logging anything but a code.** The writers log `code=…`, never a body, a transaction id text or a database message (carried rule; `tests/gnet-farmin.test.ts` asserts no partner text in logs).
- **Editing 104-117.** 116 / 117 are unapplied but belong to Phase 99.
- **A purge that relies on cascades alone.** It would leave `gnet_exchange_log` rows behind (SET NULL) and delete unknown children silently.
- **A second mapping of the partner payload for the evidence section.** D-27: reuse `booking.reservation` and the existing blocks; nothing is rebuilt from `raw_payload` or from the log bodies (D-31).
- **Touching what GNet receives.** D-04: `lib/gnet-client.ts buildStatusBody` and `lib/gnet-push.ts buildGnetPushRequest` must not read `is_test`. A source test pins it.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Removing an office calendar event | A Google call from the flag route | `gcal_sync_post` + the existing delete branch of `syncBookingToCalendar` | One writer, idempotent, already handles 404 / 410 |
| Paged list filter | Filtering the page in the browser | One argument on `admin_search_bookings` | Totals and paging live in SQL |
| Stats exclusion in three RPCs | Editing `stats_conversion`, `stats_customers`, `stats_b2b` | One clause in `stats_trips()` | The three RPCs read only that function for trips |
| Owner-secret prompt | A key in an argument, an env file or the chat | `read -rs` + curl `--config -` | Existing script and its test |
| Order of a booking delete | Guessing delete rules | The table in Pattern 4 plus the catalogue check | Four tables are not in the repo |
| Refusal wording in the evidence view | Retyped sentences | `CANCEL_REFUSED_TEXT`, `UPDATE_REFUSED_TEXT` | The text GNet received |
| Chips | New span styles or hex colours | `BadgeShell` with a token family | Two test guards forbid hard-coded colours (`tests/admin-no-hardcoded-colors.test.ts`, `tests/admin-theme-css.test.ts`) |
| Old / new values of a partner change | A new query | `/api/admin/bookings/[id]/audit-log` | Already erasure-scrubbed |
| SQL proof | A local database | `loadMigration` / `latestFunctionBody` text tests + a rolled-back smoke | No Postgres and no SQL parser here |

**Key insight:** the flag is one boolean that already exists; the risk of this phase is not in any single piece but in missing one of the places that count, notify or delete. Static coverage tests (every sender calls the helper, eight stats queries carry the filter, the foreign-key allow-list equals the table above) are worth more than deep tests of any one piece.

## Runtime State Inventory

Not a rename phase, but D-03 changes existing rows and the purge deletes rows, so state outside the code is listed.

| Category | Items Found | Action Required |
|----------|-------------|-----------------|
| Stored data | 27 GNet bookings on two partner records (23 created 2026-12-14..18, 4 on 2026-12-11), none flagged test; `gnet_exchange_log` empty [VERIFIED: orchestrator prod read] | Data change through the admin switch after deploy (D-03), not in a migration. No back-fill of the log (D-31) |
| Live service config | Google Calendar events of gnettest bookings that reached an active status; EspoCRM Leads and possibly Contacts and Chatwoot contacts created from those bookings since lead capture and CRM sync went live; QStash 2-hour reminders scheduled at confirmation (`lib/booking-status-service.ts:331`) | Calendar: removed by the re-sync of the switch. CRM / Chatwoot: outside the purge, Open Question 3. QStash: the cron re-reads the booking and the send-time guard applies; a purged booking answers `not_found` (`reminder-2h/route.ts:79`) |
| OS-registered state | None: no scheduler, service or process is named after anything this phase changes (verified by the file list of `scripts/` and `app/api/cron/`) | None |
| Secrets / env vars | Optional new `GOOGLE_CALENDAR_TEST_ID` (name proposed); the purge script needs the Supabase service-role key typed by the owner | Owner action only if he wants a test calendar; Vercel secret writes need the owner |
| Build artifacts | None | None |

## Common Pitfalls

### Pitfall 1: The list filter looks like a client-side change
**What goes wrong:** a plan adds a filter chip and filters `bookings` in the component; page 1 shows 3 rows of 20, the total is wrong.
**Why:** CONTEXT says the list reads `select('*')`; it reads `admin_search_bookings`, which pages in SQL (`app/api/admin/bookings/route.ts:300-320`).
**How to avoid:** `p_test` on the RPC, a `test` query parameter on the route, the chip in `BookingsTable`. The same parameter for the two KPI fetches.

### Pitfall 2: Seventeen `after()` assertions break
**What goes wrong:** the route calls `after()` for the log on every authenticated request; `expect(afterCallbacks).toHaveLength(0)` fails across `tests/gnet-farmin.test.ts`.
**How to avoid:** the scheduling lives in `lib/gnet-exchange-log.ts`; the test file mocks that module (Pattern 5).
**Warning signs:** `import { after }` used for the log inside `route.ts`.

### Pitfall 3: Tests that pin "the latest definition is mine"
**What goes wrong:** re-creating a function in a new file turns an older file's test red.
- `tests/migration-115.test.ts:244`: `expect(tryBody('erasure_anonymise_person')).toBe(body115)`. After 119 the latest body is the new one. The plan that re-creates the function must change this assertion to compare with the body found in file 115, and add "119 = 115 verbatim plus the three insertions" in the new test (the pattern at lines 248-251).
- `tests/migration-109.test.ts:192`: `expect(norm(intake.replace(block, ''))).toBe(norm(body108))` with `intake = tryBody('gnet_intake_new')` (line 39). This breaks only if `gnet_intake_new` is re-created; the trigger avoids it.
- `tests/booking-status-migration.test.ts:242` and `tests/booking-status-parity.test.ts:95` read the latest `stats_trips` with `toContain` on the status list: they stay green when the body is verbatim plus one clause.
- `tests/admin-search-bookings-hide-cancelled.test.ts` and `tests/admin-search-bookings-email.test.ts` read file 089 directly, not the latest definition: they stay green, but they no longer describe the live function; the new test must cover the email clause, the hide-cancelled clause and the search path again.
**How to avoid:** list these files in `files_modified` of the SQL plans.

### Pitfall 4: A re-created function is callable by everyone again
A `SECURITY DEFINER` function that is dropped and created, or created under a new signature, gets `PUBLIC EXECUTE`. `admin_search_bookings` changes signature (drop + create); `stats_trips` and `erasure_anonymise_person` are replaced in place. State `REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated;` and `GRANT EXECUTE ... TO service_role;` after every one, and for every new function, with the full argument list. Trigger functions need the revoke too (063:84-86 does it). The live-apply plan checks `has_function_privilege` for each, as 99-11 does for ten functions.

### Pitfall 5: A smoke is one transaction
`now()` is constant inside it, so a check that relies on a time difference or on ordering by `created_at` proves nothing (lesson recorded for the 116 / 117 smokes). For this phase: the purge fingerprint orders by id; the smoke compares sets and counts, never "newest first"; the exchange-log ordering is tested in TypeScript with explicit timestamps, not in SQL.

### Pitfall 6: A reservation arrives while the sender is being flagged
Without a row lock the back-fill does not see an uncommitted booking and the stamp trigger does not see an uncommitted flag: one booking stays unflagged for ever. `SELECT ... FOR UPDATE` on the partner row in the switch closes it (Pattern 1). One session cannot prove a two-session race in a rolled-back smoke; the smoke proves the lock statement exists and both orders work serially, the text test pins `FOR UPDATE`.

### Pitfall 7: The purge leaves log rows or deletes silently
`gnet_exchange_log.booking_id` is `ON DELETE SET NULL`: deleting the booking first orphans the rows with their bodies. Rows linked only by transaction id (written before the booking id was known) are found only through `gnet_bookings.transaction_id`, which must be read before `gnet_bookings` is deleted. And an unknown cascading table would be removed without anyone knowing. Order and catalogue check as in Pattern 4.

### Pitfall 8: Flagging the driver and the sender in the wrong order
D-09 is two-sided. If a "Test driver" switch refuses a driver who has live trips on real bookings, the owner cannot flag his driver before the gnettest bookings are test; if the switch refuses nothing, a test driver can sit on real trips. CONTEXT's "Order on deploy day" names the driver first. See Open Question 4; the plan must pick one rule and write the order into the owner actions.

### Pitfall 9: Code that selects a column the database does not have yet
Production runs the code of Phase 96; 111-115 are applied, 116-119 are not. [VERIFIED: orchestrator facts of 2026-12-22] `attachGnetInfo` returns the rows without any GNet information when its select fails (`lib/gnet-booking-info.ts:101-112`), which is how 99-11 describes the failure of deploying before 116. In this phase the new columns are `drivers.is_test` and `gnet_partners.evidence_hold`: keep them out of `GNET_INFO_SELECT` (add only `is_test`, live since 104), and deploy after 118 / 119. Everything else this phase reads (`bookings.is_test`, `gnet_partners.is_test`, the log table) is already live.

### Pitfall 10: The body cap that is not a cap
`enforceMaxBody` trusts `content-length` and passes a request without it (`lib/request-guards.ts:95-96`). The log writer measures the serialised body itself, and the table gets its own CHECK (Pattern 5).

### Pitfall 11: A filter string built from a transaction id
PostgREST `.or()` takes a filter expression as text. A transaction id is partner text. Two `.eq()` queries, merged (Pattern 7).

### Pitfall 12: The outbound hook changes delivery
Reading the answer body adds a step to every push. It must stay inside the existing 10-second signal (`AbortSignal.timeout(GNET_HTTP_TIMEOUT_MS)`, `lib/gnet-client.ts:217`), must never throw out of `postOnce` on a 2xx, and the observer must be wrapped: a throwing callback would otherwise fail a delivered push and make GNet receive it twice. The existing client tests (`tests/gnet-client.test.ts`, 441 lines) must pass unchanged.

### Pitfall 13: Exchange rows that no process ever blanks
Rows without a booking carry the passengers of a request we refused. Erasure and purge both work through bookings. See "Decisions the code contradicts", item 4.

### Pitfall 14: Short chips in a narrow column
The Status column of the bookings list is `size: 120` (`components/admin/BookingsTable.tsx:461-463`) and the Ref column 160 (318-320). Phase 99 review UWR-06 found chips "3 to 4 times wider than the 120px status column"; the fix was the `wrap` option of `BadgeShell` and short labels. The "TEST" badge goes beside the reference (D-12) and is four letters; anything longer in a narrow cell uses `wrap`. In the in-app dispatch calendar a block shows only `{formatMinute(startMin)} {b.booking_reference}` (`components/admin/dispatch/DispatchCalendar.tsx:448, 606`): there is no room for a badge, a text prefix plus the title and aria-label is the practical mark.

### Pitfall 15: A test reservation still sends everything to GNet, by design
D-04. An assignment to the test driver pushes his real name and phone to GNet as chauffeur. That is what the robot's Full lifecycle case needs, and the reason the test driver must be a real, reachable record. Nothing in `lib/gnet-push.ts` may branch on the flag.

### Pitfall 16: 118 / 119 applied before 116 / 117
`gnet_test_purge_delete` names `gnet_partner_events` (created by 116). plpgsql resolves table names when a statement first runs, so the function would be created without error and fail at the first purge. Apply order is 116, 117, 118, 119, and the live-apply plan re-checks the numbers first: production carries an unrelated `112_booking_change_requests`, and `origin/main` holds that file with the same number as this branch's `112_gnet_push_review_fixes.sql`. [VERIFIED: `git ls-tree origin/main supabase/migrations/`; orchestrator prod read]

## Code Examples

### Stamp trigger (118)
```sql
-- Source: this research; pattern of the trigger functions in 063 (SECURITY DEFINER, empty search_path, REVOKE).
CREATE OR REPLACE FUNCTION public.gnet_stamp_test_booking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.partner_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.gnet_partners p WHERE p.id = NEW.partner_id AND p.is_test
  ) THEN
    UPDATE public.bookings b SET is_test = true WHERE b.id = NEW.booking_id AND b.is_test = false;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gnet_stamp_test_booking() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS gnet_bookings_stamp_test ON public.gnet_bookings;
CREATE TRIGGER gnet_bookings_stamp_test
  AFTER INSERT ON public.gnet_bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.gnet_stamp_test_booking();
```

### Farm In wrapper (shape only)
```typescript
// Source: this research; app/api/gnet/farmin/route.ts. handleFarmIn is today's POST body with five trace assignments.
export async function POST(req: Request): Promise<Response> {
  const trace = newFarmInTrace()                       // lib/gnet-exchange-log.ts, pure
  let res: Response
  try {
    res = await handleFarmIn(req, trace)
  } catch (err) {
    if (trace.authenticated) recordInboundExchange(trace, null)   // http 500, message 'exception'
    throw err
  }
  if (trace.authenticated) recordInboundExchange(trace, res)      // owns its after(); never throws
  return res
}
```

### Client observer (shape only)
```typescript
// Source: this research; lib/gnet-client.ts postOnce. The token is in the header only and never reaches the attempt.
const body = buildStatusBody(gnetResNo, status, totalAmount, griddID, details)
const startedAt = new Date()
let res: Response
try {
  res = await fetch(url, { method: 'POST', headers: { token, 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(GNET_HTTP_TIMEOUT_MS) })
} catch (err) {
  report(details, { startedAt, body, httpStatus: null, ok: false, responseText: null })   // report() wraps onAttempt in try/catch
  throw new GnetClientError('NETWORK_ERROR', 'GNet status push fetch failed', undefined, err)
}
const text = await readTextOnce(res)                   // bounded; '' when the read fails; never throws
report(details, { startedAt, body, httpStatus: res.status, ok: res.ok, responseText: text })
```

### Send-time rule
```typescript
// Source: this research; lib/gnet-test-flag.ts (pure, client-safe)
/** D-09: a driver who is not a test driver gets nothing about a booking that is test. */
export function canNotifyDriver(f: { bookingIsTest: boolean; driverIsTest: boolean }): boolean {
  return !(f.bookingIsTest && !f.driverIsTest)
}
/** D-09: who may be put on which trip. */
export function assignmentRuleError(f: { bookingIsTest: boolean; driverIsTest: boolean }): 'test_driver_required' | 'test_driver_not_allowed' | null {
  if (f.bookingIsTest && !f.driverIsTest) return 'test_driver_required'
  if (!f.bookingIsTest && f.driverIsTest) return 'test_driver_not_allowed'
  return null
}
```

## UI facts for the UI-spec step

There is no UI-SPEC for this phase. A `gsd-ui-phase` step before the UI plans should start from these facts.

- **Design system:** none installable; hand-built components on the Phase 86 token system with two test guards. Tokens in `app/(internal)/admin/admin-theme.css`: text `--admin-text`, `--admin-text-muted`; surfaces `--admin-bg`, `--admin-surface`, `--admin-hover`, `--admin-input-bg`; borders `--admin-border`, `--admin-border-strong`; accent `--admin-accent`, `--admin-accent-text`, `--admin-on-accent`; danger `--admin-danger-solid`, `--admin-on-danger`; type `--admin-fs-display`, `--admin-fs-heading`, `--admin-fs-body`, `--admin-fs-label`, `--admin-fw-heading`, `--admin-fw-strong`, `--admin-font-heading`; radius `--admin-radius-sm|md|lg`; status families `--status-{ok,danger,warn,amber,info,teal,violet,neutral}-{fg,bg,border}`. [VERIFIED: token names listed from the file this session; 98-UI-SPEC.md "Design System"] Body font is Inter through `var(--font-montserrat)`. No hex colours, English literals.
- **Chips:** `BadgeShell({ family, label, wrap })`, families `'ok' | 'danger' | 'warn' | 'amber' | 'info' | 'teal' | 'violet'` plus `'neutral'` (`components/admin/StatusBadge.tsx:14, 38, 48`). Existing GNet chips and their families: `Substitution` amber, `Over capacity` amber, `Office only` neutral, `Service record` neutral, `New partner` amber (`GnetBookingBits.tsx:67, 109, 518, 573, 577`), `GNet` info and `No vehicle` amber on the board (`BoardCard.tsx:276, 337`), `Declined by us` danger, `Awaiting close` amber (`GnetPushBlock.tsx:250, 258`), the six partner-change markers with `wrap` (`GnetPartnerChangeMarker.tsx:78`). 98-UI-SPEC rule: `danger` only for an error state of the booking. A "TEST" chip is information, so `neutral` or `violet` fits the existing semantics; "Test sender" and "Test driver" likewise.
- **Reference cell of the list:** monospace reference with inline markers after it (manual, leg, and a hand-styled GNet badge at `BookingsTable.tsx:365-372`); the TEST badge joins that row. Columns: Ref 160, Pickup 140, Client 180, Type 100, Vehicle 120, Amount 160, Status 120, expand 48.
- **Filter bar:** trip-type chips `All / Transfer / Hourly / Daily / Tour` (`BookingsTable.tsx:515-521`) and an `Unpaid` toggle (733-744); the new "All / Hide test / Only test" control sits there. Filters shared with Board and Calendar go through `onFiltersChange` (`{ search, tripType }`, lines 120-125): decide whether the test filter is shared.
- **Board card:** flags are built in `flagsOf(b)` (`BoardCard.tsx:262-300`), each `{ key, label, node }`; a `test` flag is one more entry. The flag row wraps but items do not shrink.
- **In-app calendar:** see Pitfall 14.
- **Booking view:** a two-column grid of `DetailField` cells inside `BookingDetailPanel` (357-540); full-width blocks use `gridColumn: '1 / -1'`. The existing label "GNet exchange" (line 381) names the push block; D-29 keeps that block, and the discretion list asks for a label that does not collide with the exchange list ("GNet status delivery" is one option).
- **Section pattern:** no generic collapsible exists in `components/admin/` (file list checked); the evidence section "closed by default" needs a small disclosure with a button, `aria-expanded` and the data fetch on first open.
- **Dialogs:** `components/admin/Modal.tsx` (Esc, scrim, focus return, 44 px close button); the confirm dialog of the partner switch and of the driver switch use it. `GnetRemoveMappingDialog` is the nearest existing confirm.
- **Tab pages:** `GnetPartnersPanel` / `GnetVehicleTypesPanel` are the recipe (helper line, 48 px rows, hover, empty and error boxes).
- **Driver screens:** separate stylesheet and `--driver-fs-*` tokens (`app/(internal)/driver/(cabinet)/driver-cabinet.css`, `trip/driver-trip.css`); components in `app/(internal)/driver/trip/[token]/` and `components/driver/RideList.tsx`.
- **States to specify:** loading, empty (D-31), error for the evidence fetch and the tab; a body over the cap ("truncated"); an erased row (bodies blank, line kept); a failed log read must not hide the rest of the booking view.

## Sequencing advice for the planner

Executors run one at a time on this worktree; SQL first, then the TypeScript that depends on it; the tree stays green after every plan because unit tests mock the database. A split that keeps each plan at 2-3 tasks and at most about 8 files:

| Slot | Content | Depends on |
|------|---------|-----------|
| 01 | Migration 118 part 1: `drivers.is_test`, `gnet_partners.evidence_hold`, stamp trigger, `gnet_partner_test_preview`, `gnet_partner_set_test`, assignment guard trigger; `tests/migration-118.test.ts` | — |
| 02 | Migration 118 part 2: `stats_trips`, `admin_search_bookings` (`p_test`); test additions; smoke `…-smoke-118.sql` | 01 |
| 03 | Migration 119 part 1: purge run table, list and delete functions, allow-list; `tests/migration-119.test.ts` | 02 |
| 04 | Migration 119 part 2: log CHECKs and index, `erasure_anonymise_person`; fix `tests/migration-115.test.ts:244`; `lib/erasure-store.ts` counter; smoke `…-smoke-119.sql` | 03 |
| 05 | `lib/gnet-test-flag.ts` and `lib/gnet-exchange-log.ts` pure parts (rule helpers, kinds, redact, cap, row builders) with unit tests | — |
| 06 | Inbound capture: wrapper, trace, writer, `tests/gnet-farmin.test.ts` mock and new cases | 05 |
| 07 | Outbound capture: client observer, drain write, client and engine tests | 05 |
| 08 | Stats route (8 queries) and `syncBookingToCalendar` test branch, with tests | 05 |
| 09 | Driver rule, part 1: assign route gate, driver API and form ("Test driver"), picker | 05 |
| 10 | Driver rule, part 2: send-time guard in senders 3-10 and the static coverage test; "[TEST]" office subjects | 09 |
| 11 | Partner switch: preview and switch routes, schema types, panel and confirm dialog | 01 |
| 12 | Admin marks: list badge and filter (route parameter, table), board flag, calendar mark, header, partner value | 02 |
| 13 | Driver screens: `is_test` in the four loaders, the mark | 05 |
| 14 | Evidence endpoint and the evidence section with the exchange list | 06, 07 |
| 15 | Exchange log tab: two routes, page, tab link | 06 |
| 16 | Purge script, its text test, the written procedure for the listing mode | 03 |
| 17 | Live apply of 118 and 119 (checkpoint, orchestrator; style of 99-11): renumber check, apply after 116 / 117, grants, RLS, both smokes, the listing run against production | all SQL |
| 18 | Owner actions (style of 99-12): the eight provisional choices, test driver setup, order of the two switches, optional test calendar, what to send GNet | 17 |

Notes: a UI-spec step should precede slots 11-15; slots 01-04 can be two plans if the planner prefers one plan per migration with three tasks each. If the owner approves keeping test passengers out of the CRM (Open Question 3), add one small plan after 05 (two guard lines, two tests). Slot 17 stays open while the owner's hold on 116 / 117 lasts; like 99-11 it records `decision=hold` or `decision=apply-now`.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Robot bookings indistinguishable from real ones | `bookings.is_test` stamped at intake and by the sender switch | Phase 100 | Stats, calendar and driver notices can exclude them |
| Exchange visible only as the last error and the ledger state | A row per inbound request and per outbound HTTP attempt | Phase 100 | Evidence for FI-3..FI-7, FI-20, FI-23 |
| Test data removed by hand, if at all | Listed and removed by one guarded command | Phase 100 (used in Phase 102) | Repeatable robot runs |

**Deprecated / outdated:** the comment in `lib/lead-sync.ts:321` and `lib/sync-resolve.ts:45` ("GNet inserts a booking and deletes it again on a duplicate transaction") describes the route before Phase 95; the `source_missing` branch it explains is what makes a purged booking's pending jobs harmless.

## Decisions the code contradicts or makes unsafe

Said plainly, as asked. None of these is re-decided here.

1. **CONTEXT "Reusable Assets": "The admin bookings list reads `select('*')`".** It reads the RPC `admin_search_bookings`. The flag still reaches the list and the board, but D-13's filter needs an SQL change (Pattern 2b). Impact: one more live function re-created.
2. **D-19 "recorded where the push is sent (`drainGnetPushes`)".** The request body, the HTTP status of a success and GNet's answer are not available there. The write can stay in the drain only with an observer hook in `lib/gnet-client.ts` (Pattern 6). The decision holds; the capture point is two files, not one.
3. **D-20 "Never stored: … environment values".** The outbound status body contains `griddID`, read from env `GNET_GRIDDID` (`lib/gnet-client.ts:172, 272`); inbound payloads may carry the same value (`griddID: z.string().min(1).max(200).optional()`, `lib/gnet-farmin-schema.ts:63`) and it already sits in `gnet_bookings.raw_payload`. It is an account identifier, not a credential. Read literally, D-20 forbids storing it. Recommendation: keep it and say so in the threat model (CX-3 is about the certified GNet ID), or mask it; the owner or the planner decides. Flagged, not assumed.
4. **D-22 + D-23 + D-24 for rows without a booking.** "Kept as long as the booking exists" has no meaning for a refused NEW, a QUOTE or an invalid payload; erasure and purge cannot reach them; they hold passenger names and phones of requests the company refused. With the decisions as written these rows are kept for ever. Options inside the phase: (a) for an exchange that ends without a booking, store the request with passenger and contact values replaced (keys kept), which keeps the evidence that matters for FI-26 / FI-27 (time, vehicle type, answer); (b) keep full bodies and accept the gap until the deferred time-based cleanup. Recommendation: (a). This needs the owner's word because D-19 says "one row holding the request".
5. **D-27 "reuses the same loaded data … the partner events of Phase 99".** The loaded summary drops reviewed events. The evidence endpoint reads them (Pattern 7). No second mapping of the payload is involved, so the intent of D-27 holds.
6. **D-26 item 5 "other".** No such note scope exists; `name_sign` does (106:115).
7. **D-17 "identity links".** Only the link rows can be removed safely. The identity, the CRM Lead and the Chatwoot contact stay (Pattern 4, Open Question 3). "Everything that hangs on it" is true inside Supabase only.
8. **CONTEXT "Order on deploy day" (driver first, then sender) against D-09.** Depends on the rule for switching a driver to test (Pitfall 8, Open Question 4).
9. **99-11-LIVE-APPLY.md says 116 / 117 "stay editable"; this phase must not edit them.** No conflict as long as Phase 99 fixes stay in Phase 99 plans; a 116 / 117 edit after 118 / 119 are written can invalidate assumptions here (for example a renamed `gnet_partner_events` column). The live-apply plan should re-run this phase's text tests after any such edit.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | `SELECT … FOR UPDATE` on the partner row conflicts with the `FOR KEY SHARE` lock an insert into `gnet_bookings` takes through its foreign key | Pattern 1, Pitfall 6 | A reservation arriving during the switch could stay unflagged; the next switch ON would still mark it |
| A2 | No trigger older than migration 038 fires on `DELETE FROM bookings` or on `DELETE FROM driver_assignments` | Pattern 4 | The purge could have a side effect (for example a webhook) or fail; found by the smoke at the live apply |
| A3 | `email_log.booking_id` and `driver_assignments.booking_id` exist with those names (code reads and writes them) but their delete rules are unknown | Pattern 4 | None for correctness: both are deleted explicitly |
| A4 | A PostgREST RPC call with `apikey` and `Authorization: Bearer <service key>` reaches a function granted to `service_role` | Pattern 4, script | The script fails closed; fix the headers |
| A5 | The owner's test driver is a separate driver record that is not used for real trips | Pattern 3, Open Question 4 | A strict switch rule would block flagging him |
| A6 | The robot's lead passenger carries an e-mail address, so gnettest bookings created identity rows and CRM Leads | Summary 3, Pattern 8 | If not, Open Question 3 concerns only the Leads (created with or without an e-mail) |
| A7 | GNet's reviewer accepts request / response / callback examples copied from the exchange list; no screenshot is required | Pattern 7 | A compact evidence page might be asked for later (D-26 alternative, low cost) |
| A8 | `GOOGLE_CALENDAR_TEST_ID` as the name of the optional test calendar setting | Pattern 2c | Naming only |
| A9 | pg_net requests queued by `gcal_sync_post` inside a function are sent at commit and discarded on rollback | Pattern 1, 4 | The 116 smoke already relies on this (`calendar_trigger` token); a wrong assumption would show there |
| A10 | Supabase reloads the PostgREST schema cache after `DROP FUNCTION` / `CREATE FUNCTION` of `admin_search_bookings` | Pattern 2b | The list could fail until the cache reloads; 089 was applied the same way |

## Open Questions (RESOLVED)

All twelve are decided. Items 1-6 were closed by the CONTEXT addendum of 2026-12-22 and by read-only production queries of the same day; items 7-12 were closed during the research.

1. **RESOLVED (CONTEXT addendum "Production facts" 2026-12-22: foreign keys and triggers; columns named like a booking id read on production 2026-12-22, listed in plan 100-04; re-checked before the apply, plan 100-26 step 2) — The foreign keys and triggers of the tables that are not in the repo.**
   - What we know: every foreign key declared in migrations 038-117 (Pattern 4 table) and one more on production (`booking_change_requests`).
   - What's unclear: the rule of `driver_assignments.booking_id`, whether `email_log.booking_id` has a foreign key, any other table that references `bookings`, any old `DELETE` trigger.
   - Recommendation: before the purge plan is written, the orchestrator runs two read-only queries on production: `select c.conrelid::regclass as child, c.confrelid::regclass as parent, c.confdeltype from pg_constraint c where c.contype = 'f' and c.confrelid in ('public.bookings'::regclass, 'public.gnet_bookings'::regclass, 'public.driver_assignments'::regclass) order by 2, 1;` and `select tgrelid::regclass, tgname, tgtype from pg_trigger where not tgisinternal and tgrelid in ('public.bookings'::regclass, 'public.driver_assignments'::regclass);`. Not blocking: the catalogue check makes the function refuse rather than misbehave, and the smoke at the live apply reports the missing table by name.

2. **RESOLVED (CONTEXT addendum A-04: option (a), built in plan 100-06 as two keep-lists) — Passenger data in exchange rows that have no booking** ("Decisions the code contradicts", item 4).
   - Recommendation: option (a), stated to the owner as a ninth choice. Until he answers, plan (a): it is the safer default and can be relaxed later without a schema change.

3. **RESOLVED (CONTEXT addendum A-05: two skip guards, plan 100-07; existing records counted for the owner) — Test passengers in the identity registry, the CRM and Chatwoot.**
   - What we know: `bookings_lead_outbox` (067:162-166) and `bookings_crm_sync` (069:684-695) fire for every booking, GNet included; `deliverBooking` creates the Lead with source GNet and `opportunityAmount` (`lib/lead-sync.ts:314-336`, `lib/lead-mapping.ts:148, 440-453`); `resolveBooking` creates the identity and fans out `sync.espo` / `sync.chatwoot` (`lib/sync-resolve.ts:38-60`); only the placeholder e-mail domain is excluded (`lib/lead-mapping.ts:190`, 069:148).
   - What's unclear: how many such records the 27 gnettest bookings already created (a read-only count: `select o.event_type, o.status, count(*) from integration_outbox o join bookings b on b.id = o.aggregate_id where b.booking_source = 'gnet' group by 1, 2;` and `select count(*) from booking_identity bi join bookings b on b.id = bi.booking_id where b.booking_source = 'gnet';`).
   - Recommendation: two guards for the future, both tiny: `if (booking.is_test) return skip(row, d, 'test_booking')` after the read in `deliverBooking` (add `is_test` to `BOOKING_COLUMNS`, `lib/outbox-store.ts:49-52`; the code fits the `last_error` pattern `^[a-z0-9_]{1,40}$`, 064:34) and the same check before `d.identity.resolveBooking` in `resolveBooking`. Records that already exist are cleaned by hand or through the erasure flow in Phase 102. CONTEXT lists this under Deferred Ideas with "if it needs more than the purge, it is its own item": it does need more, so it is the owner's or the planner's call whether the two guards ride with this phase.

4. **RESOLVED (CONTEXT addendum A-06: sender first, then the driver; plan 100-10) — The rule for switching a driver to "Test driver".**
   - What we know: D-09 forbids both mismatches at assignment. Nothing says what happens when the flag changes on a driver who has live assignments. The gnettest bookings may already be assigned to the owner's test driver.
   - Recommendation: the switch ON is refused while the driver has a live assignment on a booking that is not test; the switch OFF is refused while he has one on a test booking. Then the deploy-day order is sender first, driver second, the reverse of CONTEXT. If the owner wants the driver flagged first, the switch must allow it and only warn. Put the choice into the owner actions.

5. **RESOLVED (CONTEXT addendum A-11: one question added to the GNet support e-mail, plan 100-27; the answer is GNet's) — What "Needs review" means for FI-3..FI-7, FI-20, FI-23.**
   - What we know: not defined on the public page; evidence wanted is request, response and callback examples (Pattern 7).
   - Recommendation: one line in the support e-mail that Phases 98 and 99 already prepared, asking whether the reviewer wants the exchange JSON, screenshots, or both. Not blocking.

6. **RESOLVED (CONTEXT addendum A-03: kept; it is an identifier, not a credential) — `griddID` in stored bodies** ("Decisions the code contradicts", item 3).
   - Recommendation: keep; record as an accepted non-secret in the threat model.

7. **RESOLVED — Which partner record holds the gnettest bookings.** Two partner records with account numbers hold all 27; none sits on the service record. Both can be flagged. [VERIFIED: orchestrator prod read 2026-12-22]

8. **RESOLVED — Does the exchange log need new columns.** No (Pattern 5). Two CHECKs and one index are recommended, not required.

9. **RESOLVED — Stamp by re-defining the intake or by a trigger.** Trigger (Standard Stack, "Alternatives Considered").

10. **RESOLVED — How the calendar re-sync is triggered on flagging.** Explicit `gcal_sync_post` from the switch RPC.

11. **RESOLVED — One migration or two.** Two (118 flag, 119 purge + log + erasure).

12. **RESOLVED — Are client e-mails affected.** No; partner bookings already skip them (Pattern 3).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | tests, script JSON rendering | yes | v24.14.1 | — |
| vitest, tsc, eslint | tests | yes (`node_modules/.bin`) | vitest ^4.1.1, typescript ^5 | — |
| bash, curl | purge script | yes | system | — |
| jq | optional in the script | yes on this machine (`/usr/bin/jq`) | — | `node -e` |
| `tsx` | none in this phase | no (`node_modules/.bin` has no `tsx`) | — | not needed: the script is bash |
| Local Postgres / `psql` / SQL parser | proving SQL | no | — | text tests + rolled-back smoke at the live apply |
| Supabase MCP (apply, smoke, read-only queries) | 118, 119, Open Questions 1 and 3 | not for executors or this agent | — | orchestrator or owner |
| Dev server, browser | UI checks | no | — | component tests; owner checks on deploy day |
| Google Calendar, Resend, web push | calendar and notice behaviour | production only | — | tests mock them; owner checks |
| GNet robot | CX-1, CX-3, evidence | owner-run | — | Phase 102 |
| Context7 / documentation MCP | library docs | not connected this session | — | official pages fetched directly |

**Missing dependencies with no fallback:** none for planning.

**Missing dependencies with fallback:** a database (text tests and smokes), a browser (component tests and owner checks).

## Validation Architecture

> `workflow.nyquist_validation` is absent from `.planning/config.json` (the file holds only `workflow._auto_chain_active` and `workflow.use_worktrees`), so validation is enabled. [VERIFIED: `.planning/config.json`]

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest ^4.1.1 (jsdom default, `// @vitest-environment node` per file where needed) |
| Config file | `vitest.config.ts` (alias `@`, setup `tests/setup.ts`) |
| Quick run command | `npx vitest run tests/migration-118.test.ts tests/migration-119.test.ts tests/gnet-test-flag.test.ts tests/gnet-exchange-log.test.ts tests/gnet-farmin.test.ts` |
| Full suite command | `npx vitest run` (~90 s; compare failures with the base worktree) |
| Type check / lint | `npx tsc --noEmit` (baseline 25, all in `tests/`); `npx eslint --quiet <files>` |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| CERT-01 | Stamp trigger: after insert on `gnet_bookings`, same transaction, partner flag read, silent UPDATE; revoke | migration text | `npx vitest run tests/migration-118.test.ts` | ❌ Wave 0 |
| CERT-01 | Switch RPC: `FOR UPDATE`, service record refused, ON marks and re-syncs, OFF writes no booking; hold column default true and never set false | migration text + smoke | `tests/migration-118.test.ts`; smoke 118 | ❌ Wave 0 |
| CERT-01 | `stats_trips` = 084 body + `is_test = false`; grants | migration text | `tests/migration-118.test.ts`, `tests/booking-status-migration.test.ts`, `tests/booking-status-parity.test.ts` | ❌ / ✅ |
| CERT-01 | Eight stats queries carry `.eq('is_test', false)` | source + route unit | `npx vitest run tests/admin-stats-main.test.ts` | ❌ Wave 0 (`tests/admin-stats-routes.test.ts` imports only the b2b, conversion and customers routes; no test imports the main route today) |
| CERT-01 | `admin_search_bookings` = 089 body + `p_test`; nine-argument form dropped; grants; route passes the parameter | migration text + route unit | `tests/migration-118.test.ts`, `tests/admin-bookings.test.ts` | ❌ / ✅ extend |
| CERT-01 | Calendar: test booking deletes the office event; test calendar used only when configured; missing row cleans both | unit (fetch mock) | `npx vitest run tests/google-calendar-sync.test.ts` | ✅ extend |
| CERT-01 | Assignment rule both ways: route 422 before the insert; trigger text | route unit + migration text | `tests/admin-assign-gnet.test.ts`, `tests/migration-118.test.ts` | ✅ extend / ❌ |
| CERT-01 | Send-time rule: pure helper; every sender file calls it (static list) | unit + source | `npx vitest run tests/gnet-test-flag.test.ts` | ❌ Wave 0 |
| CERT-01 | "[TEST]" office subjects; no prefix for a real booking | unit | `tests/gnet-push-alert.test.ts`, `tests/gnet-partner-notify.test.ts` | ✅ extend |
| CERT-01 | Marks: list badge, filter control, board flag, calendar mark, header, partner value, driver screens | component | `tests/gnet-test-badge.test.tsx` and existing list / board tests | ❌ Wave 0 |
| CERT-01 | Purge: match rule, hold, money traces, allow-list equals the dependency table, order (log first, `gnet_bookings` before `bookings`), fingerprint by id, run record without personal columns, grants, RLS | migration text + smoke | `npx vitest run tests/migration-119.test.ts`; smoke 119 | ❌ Wave 0 |
| CERT-01 | Purge script: hidden prompt, key only on standard input, https only, list by default, typed phrase with the count, `bash -n`, executable bit | script text | `npx vitest run tests/gnet-test-purge-script.test.ts` | ❌ Wave 0 |
| CERT-01 | D-04: `lib/gnet-client.ts` and `lib/gnet-push.ts` never read `is_test` | source | `tests/gnet-test-flag.test.ts` | ❌ Wave 0 |
| CERT-02 | Redaction, cap, kinds match the column pattern, row builders, explicit timestamps | unit | `npx vitest run tests/gnet-exchange-log.test.ts` | ❌ Wave 0 |
| CERT-02 | Inbound: 401 and 413 not recorded; invalid JSON, zod failure, QUOTE, NEW, UPDATE, CANCEL recorded with the right kind, transaction id and booking id; answers byte-identical to today; the existing 17 `after()` counts unchanged | route unit | `npx vitest run tests/gnet-farmin.test.ts` | ✅ extend |
| CERT-02 | Outbound: one attempt per HTTP call incl. the 401 and 400 retries; token never in an attempt; a throwing observer or a failed body read does not fail a delivered push; write after the ledger record; failed write does not change the drain result | unit | `npx vitest run tests/gnet-client.test.ts tests/gnet-push-engine.test.ts` | ✅ extend |
| CERT-02 | Evidence endpoint: 401 / 403 / 400 / 422; two `.eq` queries merged, no `.or` with partner text; every partner event; bodies as data | route unit | `npx vitest run tests/admin-gnet-evidence.test.ts` | ❌ Wave 0 |
| CERT-02 | Evidence section: closed by default, fixed order, text rendering of bodies, empty state, error state | component | `npx vitest run tests/gnet-evidence-section.test.tsx` | ❌ Wave 0 |
| CERT-02 | Exchange log tab: guard, keyset paging, exact transaction match, no bodies in the list | route unit + component | `npx vitest run tests/admin-gnet-exchange-log.test.ts` | ❌ Wave 0 |
| CERT-02 | Erasure: 119 body = 115 body + three insertions; new counter; TypeScript counter list | migration text + unit | `tests/migration-119.test.ts`, `tests/migration-115.test.ts`, `tests/erasure.test.ts` | ❌ / ✅ change |
| Security | Admin-only reads, no secrets in rows, code-only logs, grants and RLS on every new object | unit + migration text | the files above | mixed |

### Sampling Rate
- **Per task commit:** the test file of the task plus `npx tsc --noEmit`.
- **Per wave merge:** the quick run command plus `npx vitest run tests/admin-gnet-*.test.* tests/driver-*.test.* tests/migration-1*.test.ts`.
- **Phase gate:** full suite green against the base worktree's known failures, then (when the owner lifts the hold) the live apply with both rolled-back smokes and the production listing run, before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `tests/migration-118.test.ts`, `tests/migration-119.test.ts` (pattern: `tests/migration-116.test.ts`: `tryLoad`, `bodyIn`, `norm`, `positions`)
- [ ] `tests/gnet-test-flag.test.ts` (rule helpers, static sender coverage, D-04 source check)
- [ ] `tests/gnet-exchange-log.test.ts` (pure parts and the two writers with a Supabase double)
- [ ] `tests/gnet-test-purge-script.test.ts` (pattern: `tests/gnet-farmin-latency-script.test.ts`)
- [ ] `tests/admin-stats-main.test.ts` (the main stats route has no test today)
- [ ] `tests/admin-gnet-evidence.test.ts`, `tests/admin-gnet-exchange-log.test.ts`, `tests/gnet-evidence-section.test.tsx`, `tests/gnet-test-badge.test.tsx`
- [ ] Rolled-back smokes `…-smoke-118.sql` and `…-smoke-119.sql`. Suggested tokens: `stamp_at_intake`, `stamp_off_partner`, `switch_marks_existing`, `switch_off_keeps`, `service_record_refused`, `calendar_queued`, `assign_guard_both_ways`, `stats_excludes`, `search_filter`, `purge_hold_keeps`, `purge_list_no_pii`, `purge_wrong_count`, `purge_wrong_fingerprint`, `purge_money_stops`, `purge_unknown_dependent` (a throwaway table with a foreign key, created and rolled back in the same block), `purge_deletes_all` (zero rows left in every table of Pattern 4, log rows by booking and by transaction id included), `purge_real_untouched`, `purge_run_record`, `erasure_statement`, `rls`, `grants`
- [ ] Changes to existing tests: `tests/migration-115.test.ts:244`; a `vi.mock('@/lib/gnet-exchange-log', …)` in `tests/gnet-farmin.test.ts`

## Security Domain

`security_enforcement` is absent from the config, so this section applies. [VERIFIED: `.planning/config.json`]

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes (existing) | Farm In Basic Auth with `timingSafeEqual` (`route.ts:45-57`), unchanged; only requests that passed it are recorded |
| V3 Session Management | no | none added |
| V4 Access Control | yes | `getAdminUser` on every new admin route; functions `service_role` only with `REVOKE ... FROM PUBLIC, anon, authenticated`; deny-all RLS on the new table; the log never enters the list payload, the driver loaders or any client page (D-25) |
| V5 Input Validation | yes | zod on route ids and bodies (`.strict()`); exact-match transaction search; redaction and size cap before storage; DB CHECK on body size |
| V6 Cryptography | no | none added; the key of the purge script is typed, never stored |
| V7 Error handling / logging | yes | codes only; a failed log write never reaches the answer or the push result |
| V8 Data protection | yes | bodies blanked by erasure; rows removed by the purge; open point for rows without a booking |
| V13 API | yes | Farm In answers unchanged byte for byte; 200 / 503 semantics untouched |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Purge pointed at real bookings | Tampering / DoS | Five-part match in SQL, evidence hold default on with no release path in this phase, money trace stops the whole run, count + fingerprint tie the delete to the listing, typed phrase, no admin button, service role only |
| Unknown dependent rows deleted or orphaned | Tampering | Catalogue allow-list check; explicit ordered deletes; log rows first |
| Credentials in the log | Information disclosure | Headers never passed to the writer; token only in the client's header; key-name redaction; token requests not observed; a test that a body with `Authorization` / `token` keys is stored redacted |
| Partner text executed in the admin | Tampering (XSS) | Bodies and messages rendered as React text inside `<pre>`; no `dangerouslySetInnerHTML`; labels are fixed English |
| Filter-expression injection through a transaction id | Tampering | `.eq()` only, never a string-built `.or()` |
| Log flooding / oversized bodies | DoS | Only authenticated requests are recorded; serialised size cap; DB CHECK; keyset paging without bodies |
| Recording changes the partner-facing behaviour | Tampering / DoS | Write in `after()` (inbound) and after the ledger record (outbound); try/catch everywhere; a test that answers are identical with a failing writer |
| A re-created function callable by anon | Elevation | REVOKE / GRANT after every definition; `has_function_privilege` checks at the live apply |
| Test flag used to hide a real booking from statistics or the calendar | Repudiation / Tampering | Only a GNet sender can be flagged, never the service record; no per-booking control (D-05); the switch is an admin action behind a confirm dialog; recommended: an audit row per switch with the operator id (the Phase 99 "Reviewed" action is the precedent) |
| A real driver receives test traffic, or a real passenger gets the test driver | Information disclosure / Safety | Two-sided rule at assignment in the API and in the database; send-time guard; switch rule for the driver flag (Open Question 4) |
| Personal data outliving its purpose | Information disclosure | Erasure statement; purge; Open Question 2 for rows without a booking |
| Evidence shared with GNet contains real passengers | Information disclosure | GNet asks for sanitized examples; the owner copies from test reservations only; the "Copy JSON" control could warn on a booking that is not test |

## Sources

### Primary (HIGH confidence)
- Repository, opened this session with the Read tool (line ranges as cited): `app/api/gnet/farmin/route.ts` (whole), `app/api/admin/bookings/[id]/assign/route.ts` (whole), `lib/gnet-push.ts:715-779`, `lib/gnet-client.ts:160-229`, `lib/google-calendar.ts:307-346`, `app/api/admin/stats/route.ts:1-12, 102-121`, `lib/lead-sync.ts:312-337`, `lib/booking-status.ts:64-89`, `lib/gnet-booking-info.ts:62-71`, `lib/erasure-store.ts:176-205`, `lib/outbox-store.ts:46-53`, `lib/gnet-farmin-schema.ts:56-67`, `lib/request-guards.ts:92-107`, `lib/gnet-reservation-content.ts:28-37, 334-349`, `lib/email.ts:926-949`, `tests/gnet-farmin.test.ts:44-69`, `tests/migration-109.test.ts:165-194`, and migrations 039:19-32, 055:11-28, 063:86-105, 064:1-45, 067:160-167, 069:92-97, 683-696, 078:1-60, 084:52-55, 302-318, 532-583, 085:114-121, 168-183, 202-209, 087:303-306, 338-341, 363-366, 089_admin:19-40, 089_stops:28-31, 109-116, 104:37-66, 106:24-27, 66-69, 110-124, 107:76-125, 109:316-339, 111:68-71, 113:329-340, 114:35-45, 115:29-34, 333-344, 116:72-101.
- Repository, read through shell range views (`sed -n`, `cat`) and targeted greps: `lib/gnet-intake.ts`, `lib/gnet-client.ts` (whole), `lib/gnet-push.ts:100-260, 460-560, 700-832`, `lib/sync-resolve.ts:1-75`, `lib/email-log.ts`, `lib/gnet-partner-change.ts:453-600`, `lib/gnet-booking-info.ts` (whole), `lib/gnet-admin-schemas.ts`, `middleware.ts:5-55, 275-310`, the partner, driver, gnet-resend, audit-log, dispatch, booking-calendar and reminder-2h routes, `components/admin/StatusBadge.tsx`, `BookingDetailPanel.tsx:120-160, 340-545`, `BookingsTable.tsx`, `dispatch/BoardCard.tsx:236-300`, `gnet/GnetTabs.tsx`, the GNet admin pages, `scripts/gnet-farmin-latency-check.sh`, `scripts/backfill-gnet-content.ts:1-80`, `tests/helpers/latest-migration.ts`, `tests/migration-115.test.ts:236-290`, `tests/migration-116.test.ts:1-60`, `99-01-smoke-116.sql:1-60`, migrations 069:150-175, 250-320, 560-700, 072:138-200, 093:14-112, 109:205-365, 110:400-450, 115:205-600.
- Planning: `100-CONTEXT.md`, ROADMAP "Phase 100" and "Phase 102", REQUIREMENTS (CERT-01, CERT-02, robot table), STATE.md, `99-RESEARCH.md`, `99-VALIDATION.md`, `99-11-LIVE-APPLY.md`, `99-11-PLAN.md` (head), `98-UI-SPEC.md` (design system, reuse map, colour), `99-REVIEW-UI.md` (UWR-06).
- Orchestrator production read of 2026-12-22 (partner rows, booking counts, empty log, applied migrations).
- Commands run: `npx tsc --noEmit` (25 errors), `git ls-tree origin/main supabase/migrations/`, `git grep` of function definitions on `origin/main`, tool availability probes.

### Secondary (MEDIUM confidence)
- nextjs.org/docs/app/api-reference/functions/after (page dated 2026-12-01): `after` runs when the response is finished, also after an error; best-effort, not retried; usable in Route Handlers; stable since v15.1.0. The repo's own use in 20 files agrees.

### Tertiary (LOW confidence)
- docs.grdd.dev/gnet-platform/certification, fetched through a summarising tool: evidence wanted per scenario is sanitized request, response and callback examples and what each system recorded; no mention of screenshots; "Needs review" is not defined; robot trips come from the `gnettest` account. Wording may differ slightly from the page.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH. No new dependency; every module read in the worktree.
- Architecture: HIGH for the capture points, the exclusion points and the test impact; MEDIUM for the SQL (lock behaviour, catalogue check, purge order) until the rolled-back smokes run at the live apply.
- Pitfalls: HIGH. Each is tied to a line read this session.
- GNet reviewer expectations: LOW.

**Research date:** 2026-12-22
**Valid until:** 2027-01-21, or earlier if Phase 99 edits 116 / 117, if another session takes migration number 118 or 119, or if GNet answers what "Needs review" means.
