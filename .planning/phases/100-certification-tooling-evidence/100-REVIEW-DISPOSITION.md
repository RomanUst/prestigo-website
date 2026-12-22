---
phase: 100-certification-tooling-evidence
source: 100-REVIEW.md (SQL and purge tooling), 100-REVIEW-SERVER.md (server-side TypeScript), 100-REVIEW-UI.md (office and driver screens)
updated: 2026-12-22
findings: 44
planned: 40
deferred: 1
declared_accepted: 3
---

# Phase 100: review finding dispositions

One row per finding of the three reviews. Disposition is one of: `planned in 100-NN`, `deferred` (with a reason),
`declared-accepted` (with a reason). Where one finding has several parts, the reason says which part goes where.

Gap closure planned 2026-12-22 as plans 100-30 to 100-42 (thirteen plans). Nothing is executed yet.

Execution order by wave, one executor at a time: 1 = 100-30; 2 = 100-31, 100-32; 3 = 100-33, 100-34, 100-37;
4 = 100-35; 5 = 100-36; 6 = 100-38, 100-40, 100-41; 7 = 100-39, 100-42; then 100-26 (wave 8, orchestrator and owner)
and 100-27 (wave 9). First the renumbering, then SQL, then the script and TypeScript, then the screens. No gap plan
depends on 100-26 or 100-27; 100-26 depends on all of them.

No database, no SQL parser and no browser exist on the planning or executing machine. Every SQL statement of the gap
plans is proven by reading, by text tests and by the rolled-back smokes that run for the first time in plan 100-26.

## Renumbering 118→121 and 119→122 (why)

On 2026-12-22 `origin/main` was merged into this branch (commit `6779beb3`). It brought
`supabase/migrations/120_admin_search_bookings_pickup_time_sort.sql`, which is APPLIED LIVE on production: it re-defines
the nine-argument `admin_search_bookings` with `pickup_time` as the second sort key. Production has exactly one
function of that name; its latest migrations are 120 and 115. Migrations 116 and 117 (Phase 99) and this phase's two
migrations are files only.

This phase's test-flag migration was written before that and rebuilt `admin_search_bookings` from the 089 body. Two
things would have gone wrong (100-REVIEW.md CR-01):

- on production, applied after 120, it would have silently put the old order back in the bookings list, on the
  dispatch board and in the calendar range;
- on a database built from the files it sorted BEFORE 120, so 120 would have added a second overload beside the
  ten-argument one, and every call with eight or nine arguments would have become ambiguous.

Plan 100-30 therefore does this, first and alone:

| Was | Is |
|---|---|
| `supabase/migrations/118_gnet_test_flag.sql` | `supabase/migrations/121_gnet_test_flag.sql` |
| `supabase/migrations/119_gnet_purge_exchange_log.sql` | `supabase/migrations/122_gnet_purge_exchange_log.sql` |
| `tests/migration-118.test.ts` | `tests/migration-121.test.ts` |
| `tests/migration-119.test.ts` | `tests/migration-122.test.ts` |
| `100-02-smoke-118.sql` (tokens `SMOKE_OK_118`, `SMOKE_FAIL_118`) | `100-02-smoke-121.sql` (`SMOKE_OK_121`, `SMOKE_FAIL_121`) |
| `100-05-smoke-119.sql` (tokens `SMOKE_OK_119`, `SMOKE_FAIL_119`) | `100-05-smoke-122.sql` (`SMOKE_OK_122`, `SMOKE_FAIL_122`) |

- **Apply order everywhere: 116, 117, 121, 122, then the code the same day.** 121 and 122 are working numbers,
  re-checked against production and `origin/main` on apply day (plan 100-26), as 118 and 119 were.
- 116 and 117 keep their numbers: they do not touch `admin_search_bookings`, they belong to Phase 99 and are not
  edited from this phase.
- Section 8 of 121 is rebuilt from the 120 body (the tenth argument `p_test` and its filter are the only additions).
- **Not rewritten, on purpose:** the PLAN and SUMMARY files of the finished plans 100-01 to 100-29, 100-PATTERNS.md,
  100-RESEARCH.md and the decision text of 100-CONTEXT.md (an addendum A-13 points here). Wherever they say 118 or
  119 they mean the files that are now 121 and 122. 100-26-PLAN.md, 100-27-PLAN.md and (by plan 100-30)
  100-VALIDATION.md carry the new names, because the orchestrator and the owner read them on apply day.

## SQL and purge tooling (100-REVIEW.md)

| ID | Severity | Disposition | Reason / what closes it | Finding |
|---|---|---|---|---|
| CR-01 | critical | planned in 100-30 | Renumbered to 121 / 122; section 8 rebuilt from the 120 body; the verbatim test reads file 120; a new guard test fails when a later migration re-defines admin_search_bookings, stats_trips or erasure_anonymise_person without this phase's clauses; smoke step for the pickup-time order. Plan 100-26 compares the live definition with file 120 before the apply. | Migration 118 rebuilds admin_search_bookings from 089 and reverts the pickup-time ordering of main's migration 120 |
| WR-01 | warning | planned in 100-32 | The parity test reads every migration from 116 on (directory listing) for booking id columns and for foreign keys to bookings, gnet_bookings and driver_assignments; the detector is tested on synthetic SQL. | No test guards the purge allow-list against a later migration that adds a booking-id column |
| WR-02 | warning | planned in 100-31, 100-37, 100-40 | A database function restores the reservations of a sender that is off (100-31), a guarded route calls it (100-37), the switch offers it as an explicit second step (100-40). Provisional owner choice, see below. | A sender switched on by mistake cannot be repaired, and the new trigger then refuses real drivers on its trips |
| WR-03 | warning | planned in 100-32 | Smoke steps for the two-sender rule and for referenced_elsewhere. too_many stays text-only and the smoke header says so. | The 119 smoke never runs three safety branches of the scan |
| IN-01 | info | planned in 100-32 | The helper table of the last data step references driver_assignments. | The last data step of the 119 smoke locks bookings |
| IN-02 | info | planned in 100-33 | Delete mode is refused when standard input is not a terminal; the tests keep delete mode through a two-condition test-only switch. | The confirmation phrase is read from standard input, so it can be piped |
| IN-03 | info | planned in 100-33 | Every 5xx on the delete is "outcome unknown, list again", exit status 3. | HTTP 500 on the delete is reported as "Nothing was removed" |
| IN-04 | info | planned in 100-32, 100-33 | A count, not a list: sender_off_count in the scan and the listing (100-32), printed by the script (100-33). | Test reservations of a sender that was switched off appear in no list |
| IN-05 | info | planned in 100-31 | The switch locks its bookings in id order and marks only bookings of source gnet; the preview counts the same. | The switch back-fill locks bookings in no fixed order and does not filter by booking source |
| IN-06 | info | declared-accepted | A text test cannot run SQL. What it could catch better is closed by 100-30 (the live base, any dollar tag) and 100-32 (the allow-lists). The rest (a wrong column on an old table, a wrong lock mode, two sessions) is proven only by the smokes of plan 100-26. | What the text tests cannot catch |
| IN-07 | info | planned in 100-32 | Both CHECKs are added NOT VALID and validated in their own exception block. | Exchange-log size CHECKs are validated at once |
| IN-08 | info | declared-accepted | No SQL change is right: a partner reservation never has a payment trace, by design. Recorded for the owner by plan 100-27: releasing a hold is the single act that makes a sender's reservations deletable. | The money-trace block does not protect real partner reservations |

## Server side (100-REVIEW-SERVER.md)

| ID | Severity | Disposition | Reason / what closes it | Finding |
|---|---|---|---|---|
| SWR-01 | warning | planned in 100-34 | Strict allow-list by path and value shape for bodies without a booking; unknown keys replaced by default; key names checked; table-driven adversarial tests. Changes provisional choice 5 of plan 100-06. | The A-04 scrub keeps free-typed location fields and misses person containers |
| SWR-02 | warning | planned in 100-36 | Both writers read bookings.anonymised_at at write time, off the answer path, and scrub like a row without a booking; fail closed on a failed read. | A booking that was already erased gets new exchange rows with full bodies |
| SWR-03 | warning | planned in 100-35 | Parsed before it is cut (the observer gets the answer up to the body cap), unwrapped one level, text-level redaction for what stays a text; the token replaced without regard to case. | An answer of GNet that is stored as a string skips the key filter |
| SWR-04 | warning | planned in 100-37, 100-42 | The route filters the fallback page by the stored flag and marks the answer (100-37); the list shows "Test filter unavailable" (100-42). | The test-filter fallback answers the unfiltered list as if it were filtered |
| SIN-01 | info | planned in 100-35, 100-36 | Key names (100-35); the values of our own four GNet credentials, passed in by the writer (100-36). | The credential key filter misses common names |
| SIN-02 | info | planned in 100-35 | The value rule needs a credential shape, searches the whole text and replaces only the credential. | The value rule redacts ordinary text and sees a credential only at the start |
| SIN-03 | info | planned in 100-36 | The inbound read and insert share the 2-second budget of the outbound write. | The inbound write has no time bound |
| SIN-04 | info | planned in 100-35 | Numbers that jsonb expands are stored in their short text form. | A sender can make its own request leave no row |
| SIN-05 | info | planned in 100-34, 100-36 | safeExchangeId (100-34); the route sets the trace's id before the schema check (100-36). | A payload that fails validation is stored without its transaction id |
| SIN-06 | info | planned in 100-35 | The too-large marker moves under a reserved key that incoming bodies cannot carry. The log table is empty, so no stored row changes. | A partner body can imitate the "too large" marker |
| SIN-07 | info | planned in 100-35 | One definition: all three NULL. | Two definitions of "erased" |
| SIN-08 | info | planned in 100-37 | A second read after the write, with a write-back and the existing refusal. Residual window declared below. | The driver switch race is covered in one direction only |
| SIN-09 | info | planned in 100-31, 100-37, 100-40 | test_total in the switch answer (100-31), testTotal in the route (100-37), the announcement (100-40). Its second half is WR-02. | A repeated partner switch answers marked 0, and a wrong switch has no way back |
| SIN-10 | info | deferred | The repeated log lines exist only while the code runs ahead of migration 121; code and SQL go live the same day, after which they stop. A module-level memo would add state for that one window. | Before migration 118 the tolerant paths log on every use |
| SIN-11 | info | planned in 100-37 | The one line of the bookings route. The lines of the assign route and of the calendar writer are older than this phase and sit in files no gap plan touches: left as they are and named in the 100-37 summary. | Old log lines in the changed files still print database text |
| SIN-12 | info | declared-accepted | The deploy rule (SQL first, the code the same day; A-09 and plan 100-26) covers it; the review itself needs nothing if the order is kept. | The capture has no switch and starts with the deploy |
| SIN-13 | info | planned in 100-35 | Second point (the error detail is cleaned before it reaches last_push_error and the alert e-mail) and third point (the row builder cleans its own texts). First point (the partner-change mail asks the rule twice) is left: the file is not touched by a gap plan and the difference needs a failing driver-flag read. Fourth point (two ids of one calendar) is an owner setting. | Small points |

## Office and driver screens (100-REVIEW-UI.md)

| ID | Severity | Disposition | Reason / what closes it | Finding |
|---|---|---|---|---|
| UWR-01 | warning | planned in 100-39 | Items 3, 4 and 5 decide from what was loaded; the old Notes field is shown for a reservation from before Phase 96; the error sentence no longer claims completeness. | Evidence items say "nothing was sent" when the content was not read, or sits in the old Notes field |
| UWR-02 | warning | planned in 100-39 | The option without an automatic refetch: items 6 to 8 show their load time beside "Reload evidence". | Items 6 to 8 stay as they were at opening while items 1 to 5 follow the poll |
| UWR-03 | warning | planned in 100-38, 100-39 | Element guards on receipt for the log tab and the exchange list, and an error boundary around the tab (100-38); the same for the evidence answer and its mount (100-39). | One bad element in a list answer throws during render, and the admin has no error boundary |
| UWR-04 | warning | planned in 100-40 | After a thrown request or a 5xx the step reads the state: done, proven unchanged, or "could not confirm". | The Test sender switch prints "Nothing was changed" when it cannot know that |
| UWR-05 | warning | planned in 100-42 | The scan walks the import graph from the driver roots and pins the table name and the route addresses. | The static admin-only scan follows direct imports only |
| UWR-06 | warning | planned in 100-38 | The combination of search and checkbox has its own empty state. | Search plus "Only requests without a booking" denies a transaction that exists |
| UWR-07 | warning | planned in 100-41 | The section passes "the list was not read"; the dialog has its own sentence for it. | A failed read of the driver list makes the dialog say "No driver is marked Test driver." |
| UWR-08 | warning | planned in 100-38 | The two cases are made lighter and get an explicit time-out. | Two cases of the log panel test timed out under parallel load |
| UIN-01 | info | planned in 100-39 | The chip follows the contract's colour table (danger). | The Refused chip of evidence items 6 and 7 is amber |
| UIN-02 | info | planned in 100-39 | The pointer needs an inbound cancel in the exchange rows. | "The exact answer is in the exchange below." is shown whenever any exchange row exists |
| UIN-03 | info | planned in 100-39 | A reload keeps the previous answer on screen. | "Reload evidence" replaces items 6 to 8 with three loading lines |
| UIN-04 | info | planned in 100-40 | One muted line when the list is cut. | The list of trips with a real driver is cut at 200 without a word |
| UIN-05 | info | planned in 100-41 | The dialog asks for a fresh driver list after a refusal by the rule. | After a rule refusal the dialog keeps the list that caused it |
| UIN-06 | info | planned in 100-35 | The same fix as SIN-06. | The too_large state is recognised by the shape of the stored JSON |
| UIN-07 | info | planned in 100-38 | The JSON box becomes a named group. | The JSON box is focusable and labelled but has no role |

## Provisional owner choices made in this round

The owner is unavailable and told the orchestrator to proceed with the recommended option wherever his choice is
needed and to send him the list afterwards. Every item below was built with the recommended option and can be
reversed; the SQL ones only before the live apply. Plan 100-27 puts all of them on the owner's page.

| # | Choice | Built (recommended) | Alternative | Plans | How to reverse |
|---|---|---|---|---|---|
| G-1 | Numbers of this phase's migrations | 121 and 122, applied in the order 116, 117, 121, 122 | none: any number that sorts after every applied migration works | 100-30 | rename again before the apply |
| G-2 | A sender marked test by mistake (WR-02) | An explicit restore per sender, reachable after switching off and from a partner that is off; refused while the sender is on and while a test driver is assigned; switching off alone still un-marks nothing (D-03 unchanged) | No restore in the admin; the repair statements written into the owner's page | 100-31, 100-37, 100-40 | remove the function from 121 before the apply, and the second step of the screen |
| G-3 | What is stored for a request without a booking (SWR-01; replaces choice 5 of plan 100-06 and narrows A-04) | Strict allow-list by path and shape: ids, codes, counts, times, the sender's account number. No address, landmark, city, zip, country, coordinates, flight, note, name sign, person container or unknown field | Keep full bodies and blank rows without a booking by age (for example 30 days) | 100-34 | the path table of lib/gnet-exchange-log.ts |
| G-4 | Rows written for an erased booking (SWR-02) | Stored like a row without a booking; when the erased flag cannot be read the bodies are scrubbed too (fail closed) | Keep the full body when the flag cannot be read | 100-36 | one line of the writer |
| G-5 | Purge delete mode (IN-02) | Only from a terminal; the key and the phrase cannot be piped in | Keep piped input and rely on the database gates | 100-33 | one check in the script |
| G-6 | Fallback of the test filter (SWR-04) | The page is filtered by the stored flag, the totals are not, and the list shows "Test filter unavailable" | Answer an error instead of a list when the database cannot filter | 100-37, 100-42 | the fallback branch of the route |
| G-7 | Evidence items 6 to 8 (UWR-02) | Dated answer with "Reload evidence"; no automatic refetch when the booking changes | Refetch when the booking on screen changes | 100-39 | one effect in the section |
| G-8 | Colour of the "Refused" chip in the evidence (UIN-01) | Danger, as the contract's colour table says; plan 100-29 had built amber | Keep amber and change the contract | 100-39 | two words in the section |
| G-9 | Trace of a restore | The partner row's two trace columns are overwritten by a restore (who restored, when) | A separate audit table | 100-31 | before the apply only |
| G-10 | New and changed sentences on screen | Every sentence listed in the summaries of plans 100-33 and 100-38 to 100-42 is provisional copy. Two contract sentences are replaced: the helper of a switch that is on and the last line of the turn-on confirm no longer say the switch cannot be undone | The owner's own wording | 100-33, 100-38 to 100-42 | module constants |

## Design decisions

- **Renumbering mechanics (100-30).** `git mv` for the six files so history follows them; mechanical replacement by
  fixed rules at a listed set of lines (26 source and test files, one to three comment or title lines each), checked
  by a negative search over those folders. No UI string names a migration number. Historical plan and summary files
  are left alone and this file is the one place that explains it.
- **The helper for `$function$` (100-30).** `tests/helpers/latest-migration.ts` gets a NEW export,
  `latestFunctionDefinition(name)`, that reads a definition with any dollar tag and names its file.
  `latestFunctionBody` is not changed: it looks for the plain tag only, and for a function that an older file wrote
  with a named tag (two guard functions of migration 099) it answers a wider slice today. Whether the tests that read
  them would pass on the exact text was not checked, and 35 test files import the helper, so its three existing
  exports are left exactly as they are. The verbatim comparison with file 120 normalises the tag
  in the test, as the 089 comparison did. The guard against later re-definitions uses the new export.
- **WR-02 (100-31).** One function per sender, not a per-booking un-mark (D-05 keeps single bookings out of scope)
  and not an automatic un-mark on OFF (D-03). It restores every test reservation of the sender, however it was
  marked: if the sender was flagged by mistake, the ones stamped at intake meanwhile are real too. The whole call is
  refused while one candidate has a test driver assigned: simpler than skipping single reservations, it keeps D-09
  (a real trip never has a test driver), and it protects the robot's own reservations, which carry the owner's test
  driver. A booking that also has a row of another test sender is not restored (the mirror of the purge's two-sender
  rule). The calendar is re-synced by the same call the switch uses.
- **SWR-01 (100-34).** Allow-list by PATH, not by key name, plus a value shape per path. A person container is
  dropped because its path is not on the list, not because its name was recognised, so `leadPassenger`, `traveler`
  or any invented key needs no rule. A listed key inside such a container is dropped too. Key names themselves are
  kept only as plain identifiers. Shapes stop an e-mail or a sentence typed into an id, code, count or time field.
  The same rule decides the transaction_id column of a row without a booking.
- **SWR-02 (100-36).** The check is at write time and off the answer path: the inbound writer reads the flag inside
  its `after()` callback, the outbound writer inside its 2-second budget. No lookup of the Farm In route changes.
  A row of an erased booking keeps its link and its transaction id (they are the booking's own and already stored)
  and loses its bodies' free text.
- **SWR-04 (100-37).** The rows already carry `is_test` (live since migration 107), so the route can honour the
  filter on the page it has. It cannot correct the total, which is why the answer is marked and the list says so.
- **Order.** Ordering-only dependencies (100-34 on the SQL plans; 100-40 and 100-41 on 100-36) keep the sequence
  SQL, then TypeScript, then screens; they are named as such in those plans.

## Declared limits

Declared, not built:

- **Shapes cannot read minds (100-34).** One bare word typed into a code field and an id-shaped text typed into an id
  field survive in a row without a booking.
- **Text redaction is a pattern (100-35).** A credential in a form the patterns do not know stays in an answer that
  is stored as text. A credential value of ours shorter than 8 characters is not replaced by value (100-36).
- **Erasure and a write in the same moment (100-36).** An erasure that commits between the writer's read and its
  insert leaves that one row with full bodies. Erasure is an admin-confirmed job and can be run again.
- **Driver switch (100-37).** An assignment that commits after the route's second read is still possible; the window
  is a few milliseconds and the database trigger covers one of its two directions.
- **Restore and the optional test calendar (100-31).** A restored reservation keeps its event in the test calendar
  (`GOOGLE_CALENDAR_TEST_ID`, optional and unset today) until it is removed by hand; the office calendar event comes
  back by itself.
- **Smoke coverage (100-31, 100-32).** `too_many`, the source filter of the switch and the queued calendar call of
  the restore are pinned by text tests only. Two-session behaviour (the stamp and the switch, the purge locks) is
  still reasoned from the lock statements.
- **SIN-10, SIN-11 (rest), SIN-13 (first and fourth point), IN-06, IN-08, SIN-12:** see their rows above.
- **Not verified by anyone yet:** every SQL statement on a database, every screen in a browser, the keyset paging
  and the nested read of the driver trips against PostgREST. The lists are in 100-REVIEW*.md "Not verified" and go
  to the deploy-day checks of plan 100-27.

## Plans 100-26 and 100-27

Both were updated by the planner on 2026-12-22 and are still open:

- **100-26 (live apply, not autonomous):** new file names and numbers; apply order 116, 117, 121, 122; a new step
  1b that compares the live definition of `admin_search_bookings` with file 120 and counts its overloads before 121
  is applied; the grants list has eleven functions (`gnet_partner_restore_real(uuid, uuid)` is new); post-checks for
  the pickup-time order, the overload count and the validated size CHECKs; the smoke of 122 locks
  `driver_assignments`; `depends_on` includes the gap plans 100-30 to 100-42. It stays the non-autonomous leaf before
  100-27.
- **100-27 (owner actions, not autonomous):** the item "cannot be undone" is replaced by the restore; the choices
  G-1 to G-10 and the new sentences join the owner's list; three notes (the evidence hold, the terminal, the
  numbers); the deferred checks name the gap plans.
