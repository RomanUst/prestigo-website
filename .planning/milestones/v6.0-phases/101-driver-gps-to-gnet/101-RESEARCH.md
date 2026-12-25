# Phase 101: Driver GPS to GNet - Research

**Researched:** 2026-12-22
**Domain:** relay of the chauffeur's browser position to GNet's location service (`location.grdd.net`) from a token-gated driver route, with the send window decided in SQL from the Phase 97 delivery ledger; foreground-only browser geolocation with a screen wake lock; one status line for dispatch
**Confidence:** HIGH for codebase facts (every claim tied to a file and line read this session); HIGH for what GNet's public documentation says (pages downloaded and read in full on 2026-12-22); MEDIUM for the SQL design (no local Postgres: nothing is parsed before the live apply); LOW for phone behaviour outside the W3C specification (iOS installed app, permission re-prompts) and for what the robot check FI-17 measures (the public documentation does not describe it)

No call to any GNet API was made. Only public documentation pages of `docs.grdd.dev` were read; no project data, credential or identifier was sent anywhere.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

Copied verbatim from `101-CONTEXT.md` § Implementation Decisions; only the sub-headings sit one level deeper.

#### Build, minimise or cut
- **D-01:** The phase is built in its minimal form, not cut and not built in full. Minimal means: positions come only from the open trip screen, they are relayed to GNet from the request that brings them, nothing but delivery facts is stored, dispatch gets one status line. Reasons: (a) with this design the work is small — one route, one small migration without a new table, one client hook, one admin line — because the token route, the geolocation permission for `/driver/*`, the GNet token and the rate limiter already exist; (b) it clears the last baseline item of Phase 102 that is ours to fix; (c) the cost on the server is of the same order as what an open trip screen already causes (it re-renders on the server every 30 s). Why not full: background tracking is not possible from a web page and would need a native app. Why not cut: GNet's FAQ calls GPS "optional for certification, but recommended", and FI-17 would stay as an accepted warning; cutting saves little once the design is minimal. If the owner cuts the phase, nothing below is built and Phase 102 accepts FI-17. **(provisional — owner to confirm)**

#### Where positions come from (the phone)
- **D-02:** One source: the driver's trip screen (`TripScreen`). The token link and the cabinet render the same screen through `TripScreenForToken`, so both are covered by one piece of client code. No other screen (cabinet lists, offers, help) reads the position.
- **D-03:** Foreground only. Positions are read while the trip screen is visible. Nothing is attempted in a service worker, nothing with the screen off, no native wrapper. While sharing is active the screen asks the browser to keep the display awake (screen wake lock) where the browser supports it; where it does not, nothing breaks. Known limit, stated honestly: when the driver switches to Waze or Google Maps (the "Navigate" button opens them) the page goes to the background and positions stop until he returns. Success criterion 1 says "while the driver has the trip open" — that is exactly what this delivers. **(provisional — owner to confirm)**
- **D-04:** Sampling and sending are separate. The phone watches its position continuously while sharing is active (high accuracy). It sends one position every 30 seconds, and at once on: the first fix, the screen becoming visible again, the connection coming back. Only the newest position is ever sent; nothing is queued on the phone and nothing is replayed after a gap. 30 seconds is GNet's own advice ("at least every 30 to 60 seconds") and gives four chances inside GNet's 120-second expiry. "At most once per second" is a ceiling, never a target.
- **D-05:** The position is asked for only on a GNet trip and only when the trip is inside the window (D-10). The browser's permission prompt appears right after the driver confirms "On my way", or when he opens a trip that is already inside the window. On a site or manual booking the screen never asks and never reads a position for this feature.
- **D-06:** Sharing stops at once when the screen learns the trip left the window (the 30-second refresh of the screen, the answer to a step, or the server's answer to a position). The watch is cleared and the wake lock released. After that the screen holds no position in memory.

#### What the driver sees (success criterion 3)
- **D-07:** A small status line on the trip screen, only on a GNet trip inside the window, with these states: sharing ("Sharing your position with the partner"); permission refused (how to allow Location for the app or the browser, same help as the stop marks); no position from the phone (no signal, timeout); sharing was paused because the screen was off or another app was open (shown on return, cleared by the next position that goes out); cannot reach the office (no connection). English only. No coordinates are shown.
- **D-08:** The trip steps never depend on the position. The position code makes its own requests, separate from the step requests; a refused permission, a missing fix or a failed send never blocks, delays or changes a step, a note, a stop mark or the help chat.
- **D-09:** The driver is told plainly, and has the say through the phone's own permission. The confirm dialog of "On my way" on a GNet trip gets one sentence: his position is shared with the partner from now until the passenger is on board, only while this screen is open. There is no extra in-app switch and no consent record: refusing the browser permission is the opt-out, it has no effect on the trip, and dispatch sees that sharing is off. **(provisional — owner to confirm)**

#### The window — when a position may be sent
- **D-10:** A position is accepted only when all of this is true at the moment it arrives: the booking came from GNet and has its GNet record; the exchange with GNet is still open (`exchange_closed_at` is empty — the "nothing after the end" rule of Phase 97); the booking's status is `en_route` or `on_location`; EN_ROUTE has been delivered to GNet according to the Phase 97 ledger; and no later code (PASSENGER_ON_BOARD, COMPLETE, CLOSE) has been planned for GNet. So "nothing before EN_ROUTE" and "nothing after PASSENGER_ON_BOARD" hold from GNet's point of view, not only from ours.
- **D-11:** The window closes for good. Once PASSENGER_ON_BOARD is planned for GNet, or the exchange is closed by CANCEL, REJECT, NO_SHOW, CLOSE or a partner cancel, no position is accepted again for that trip — also when the office later moves the status back in dispatch.
- **D-12:** The window ends at PASSENGER_ON_BOARD, as the roadmap and STAT-08 say. GNet's documentation asks for positions "until after the drop-off"; that wider window is not built. The narrower one is what the requirement grades, and it keeps the driver's position away from the part of the trip where the passenger is in the car. **(provisional — owner to confirm)**
- **D-13:** The decision is taken in one database function (the pattern of `driver_mark_stop`, migration 115), not in route code: identity, source, window and pacing are checked in one call. A position that was accepted is sent within the few seconds of the same request; because nothing is queued and nothing is retried later, nothing can leave after that.

#### The route that receives positions (security)
- **D-14:** A new route of its own, `POST /api/driver/trip/[token]/position`, beside the existing `progress` route and under the same CSRF prefix. Not a new variant of `progress`: position traffic must not use up the 20-per-minute limit of the step taps, and the step route must stay free of any GNet client import (its header states that rule).
- **D-15:** Authentication is the trip token, as for every other write of the trip screen; the cabinet uses the same token-gated route. The token resolves to one assignment; the position is accepted only when that assignment's driver is the booking's current driver and the assignment is neither declined nor released. A driver can never send a position for a trip that is not his, and a driver who was replaced cannot send one any more.
- **D-16:** The body is strict: latitude, longitude, accuracy and the time of the fix, nothing else. Unlike a stop mark, a bad body is refused (there is nothing else to save). Not accepted: non-finite numbers, values out of range, the point 0/0 (GNet refuses it too), a fix that is too old, a fix too coarse to mean anything. The body size is capped.
- **D-17:** Pacing is enforced on the server, not trusted to the phone: at most one accepted position per assignment per 10 seconds (in the database function), plus a rate limit per IP address on the route under its own key. The route never answers with a coordinate and never tells an unknown token apart from a wrong trip.
- **D-18:** The answers tell the phone what to do, with codes only: accepted; wait (inside the trip but EN_ROUTE has not reached GNet yet — keep trying); closed (stop sharing for this trip); not available (the feature is switched off or its database part is not live — stop asking for this page load).

#### Relay to GNet
- **D-19:** A position is relayed straight from the request that received it. No outbox row, no QStash job, no cron: positions are worthless after a minute, GNet keeps only the latest one, and the project's crons run once a day. One attempt, a short timeout; on a 401 the token is renewed once and the send repeated; a 400, 403 or 404 is never retried; a 5xx or a network failure is dropped — the next position replaces it.
- **D-20:** The call is GNet's location service, a different host from the status API: `POST https://location.grdd.net/api/GGPS.svc/saveGPScache`, with the `token` header (the Core login `legacy` token the project already uses) and no Basic Auth. The base URL is a setting with this default, like `GNET_API_URL`. It lives in a new small server-only module, not inside `pushGnetStatus`.
- **D-21:** The reservation is named by `transactionId` (stored for every GNet booking, never empty). The body carries the transaction id, latitude, longitude and the time. The chauffeur's name and phone are not sent again with each position — GNet already has them from ASSIGNED. Research decides whether `status` must be added (see Research flags).
- **D-22:** The time sent to GNet is our server's clock at the moment the position arrived, not the phone's clock (the rule of the stop marks: a phone cannot forge a time). The phone's own fix time is used only to refuse a stale fix.
- **D-23:** Positions are not part of the Phase 97 ledger. They create no row in `gnet_status_pushes`, start no drain, and are never "sent again". The ledger is only read (D-10).
- **D-24:** GNet's limit is one request per second. The 10-second floor per assignment keeps every single reservation far below it. If research finds the limit counts per account, one shared "one per second" slot is added and a position that gets no slot is dropped.
- **D-25:** A server-side switch, off by default. With the switch off the trip screen does not ask for the position and the route accepts nothing. It is switched on only after the owner's check of one position on a test reservation (see Specific Ideas). This also lets the feature be turned off again without a code change.

#### What is stored, for how long, who sees it (privacy)
- **D-26:** No coordinate is stored on our side. The server passes the position to GNet and forgets it. What is kept, on the driver's assignment row, are delivery facts only: when a position last arrived, when one last reached GNet, when the first one did, how many did, the last failure code and its time, and the last state the phone reported (sharing, permission refused, no position). **(provisional — owner to confirm)**
- **D-27:** What follows from D-26: there is nothing to delete after a time, so no retention job; the erasure function is not changed; no route trail exists that anybody could read; and the purge of test reservations needs no change, because no new table is added (the assignment row is already on the purge's lists). No coordinate appears in a log line, an e-mail, an admin screen or an answer to the phone. Log lines carry a code and a booking id only.
- **D-28:** The phone reports why it is not sharing (permission refused, no position) through the same route, without coordinates and only when the state changes, so that dispatch sees the reason and not only the silence.
- **D-29:** The exchange log of Phase 100 gets no row per position. Per assignment at most two rows are written: the first position GNet accepted and the first one GNet refused, with latitude and longitude replaced by the log's fixed marker. That is enough evidence of the call and of GNet's answer, and it shows the owner on deploy day why GNet refuses. **(provisional — owner to confirm)**

#### What dispatch sees (success criterion 3)
- **D-30:** The booking view of a GNet booking shows one line in the GNet delivery block: "Driver position" with its state — arriving (time of the last one sent to GNet and how many so far), none for N minutes, not shared (permission refused on the phone / the phone has no position), waiting (EN_ROUTE has not reached GNet yet), not started, ended. "None for N minutes" is worked out when the view is read (more than two minutes without a delivered position while the trip is inside the window); no cron watches it. Admin only, English, admin design tokens.
- **D-31:** The dispatch board card gets a small "No position" marker under the same rule, next to the existing GNet markers. No e-mail alert and no push when positions stop: with a foreground-only feed, gaps are normal and an alert would only make noise. No map and no coordinates in the admin. **(provisional — owner to confirm)**

#### Test reservations and other bookings
- **D-32:** A test reservation behaves exactly like a real one for positions (100 D-04: the test flag changes nothing GNet sees). FI-17 is checked on a test reservation with the owner's test driver; the assignment rule of Phase 100 already guarantees that only a test driver is on a test trip.
- **D-33:** For site and manual bookings nothing is collected and nothing is asked. The stop marks of Phase 98 are untouched: they keep storing a position with each tap, for all bookings with stops.

#### Database and delivery of the phase
- **D-34:** One new migration, working number **123** (after 122). It adds the delivery-fact columns to `driver_assignments` and the functions that take the decision of D-10 and record the outcome. No earlier migration is edited. No function guarded by `tests/migration-redefinition-guard.test.ts` is re-created. No new table that references a booking is added, so `tests/migration-122.test.ts` stays green without touching the purge lists. The number is re-checked against production and `origin/main` at apply time.
- **D-35:** The phase is planned as files + text tests + a rolled-back smoke now, live apply later. Apply and deploy order becomes: 116, 117, 121, 122, 123, then the code, then the owner's position check, then the switch on. New columns stay out of every existing select so the code does not break before the apply; the admin line and the route treat "not live yet" as "not available".
- **D-36:** What can be proven here: the decision function (text test and smoke: every refusal reason, the pacing floor, the closed window after a status moved back), the route (auth, strict body, limits, no coordinate in answers or logs), the wire body and error handling of the GNet call against a double, the screen states with a mocked geolocation. What cannot be proven here and becomes a deploy-day check with a real phone: the permission prompt, what happens with the screen off and in the background, the wake lock, the installed iOS app, and one real position accepted by GNet.

#### Carried forward (locked earlier — not re-decided)
- Migrations up to 115 and 120 are live and never edited. 116, 117, 121 and 122 are files only; their live apply is postponed by the owner.
- Executors cannot apply SQL, cannot `npm install`, cannot run a dev server or a browser and have no phone.
- `bookings.status` is written only through `advance_booking_status`. The driver's steps go through `lib/driver-trip-step.ts`. Each status code reaches GNet once, in order, through the Phase 97 ledger; nothing is planned or sent once the exchange is closed.
- The test flag changes nothing GNet sees (100 D-04). The existing `gnettest` bookings stay until sign-off.
- New SQL objects: deny-all for the public roles, service role only; TEXT + CHECK, never ENUM; a SECURITY DEFINER function sets an empty search path and is revoked from PUBLIC, anon and authenticated.
- Logs carry codes only, never names, phones, addresses, coordinates, partner text or database text.
- Admin and driver screens are English-only. No hard-coded € prices in `app/` or `components/`.
- The driver sees passenger phones only from 1 hour before pickup (96 D-05); stop-mark positions are kept and erased as decided in 98 D-26.
- Security-relevant phase: commit with the `security:` prefix. GNet credentials stay in env; never read `.env.local`; live GNet calls only from owner-run scripts.

### Claude's Discretion

- Names and shapes of the new SQL objects and columns; whether the decision and the "received" stamp are one function and the outcome a second one, or the two writes are folded into one.
- Where the switch of D-25 lives (an environment variable is the simplest; a setting in the database is allowed if it costs no extra read per position).
- The exact numbers within these bounds: send interval 30 s (may be 60 s while `on_location`, never above 60 s); server floor 10 s; route limit per IP; timeout of the GNet call (a few seconds); how old and how coarse a fix may be before it is refused (suggested: older than 60 s, coarser than 1 km).
- Whether the GNet call is awaited before the answer to the phone or runs in `after()`; in both cases the outcome is recorded and nothing is retried later.
- Wording of every driver line, the dialog sentence, the admin states and the board marker; where exactly the driver's status line sits on the trip screen.
- How the trip screen learns that sharing may start (a prop from `TripScreenForToken` computed on the server from booking source, status and the switch).
- The `kind` value of the two exchange-log rows and how the viewer labels it.
- Whether the "one per second per account" slot of D-24 is built at once or only if research asks for it.

### Deferred Ideas (OUT OF SCOPE)

- **Tracking in the background or with the screen off** — needs a native driver app (or a wrapper with a background location service). Its own project.
- **A live map of the drivers for the office** and a stored route trail — not built; D-26 stores no coordinate.
- **Positions until the drop-off** (GNet's wider window) — not built; D-12.
- **The customer sees the car** on the booking page — never asked for; out of scope.
- **Positions for site and manual bookings** — out of scope; nothing is collected.
- **An alert to the office when positions stop** — not built; D-31.
- **Batching several drivers into one call (`GPSgrab`)** — only useful with a server-side feed; not needed for a relay per request.
- **A per-driver opt-out switch in the admin or the cabinet** — not built; the phone's permission is the switch (D-09).
- **A consent record for location sharing** — not built; if the owner's legal check asks for one, it is a small follow-up.

**Provisional decisions (owner not consulted):** D-01, D-03, D-09, D-12, D-26, D-29, D-31, and D-25 with the deploy-day switch. Research serves them as written. Where the code or GNet's documentation makes one impossible or unsafe it is said in "Decisions the code or the documentation contradicts" below, not re-decided here.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| STAT-08 | The driver's position is sent to GNet from EN_ROUTE until PASSENGER_ON_BOARD, at most once per second and with gaps under two minutes. *(FI-17 — warning)* | "GNet's location service" (wire contract); Pattern 1 (token and client), Pattern 2 (the window in SQL), Pattern 3 (the route), Pattern 4 (the phone), Pattern 5 (relay inside the request), Pattern 6 (dispatch line), Pattern 7 (two log rows), Pattern 8 (the switch); Pitfalls 1-18; "Owner-run position check" |

Roadmap success criteria and where each is carried:

| # | Criterion (ROADMAP.md § Phase 101) | Carried by |
|---|------------------------------------|-----------|
| 1 | Position reaches GNet at most once per second and with no gap longer than two minutes while the driver has the trip open (FI-17) | Phone sends every 30 s with a fresh fix (Pattern 4), server floor 10 s per assignment (Pattern 2), one call per second for the whole account (Pattern 5) |
| 2 | Nothing before EN_ROUTE or after PASSENGER_ON_BOARD, nothing after cancel, reject or close | The gate of Pattern 2, read from the ledger, decided in one SQL function |
| 3 | A clear prompt when the phone cannot give a position; the steps keep working; dispatch sees whether positions arrive | Pattern 4 (status line, separate requests), Pattern 6 (booking view line, board marker) |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

Source: `/Users/romanustyugov/Desktop/Prestigo/CLAUDE.md` (the worktree has no `CLAUDE.md` of its own).

- Type check `npx tsc --noEmit`; baseline on this branch is 25 errors, all in `tests/`. [VERIFIED: `npx tsc --noEmit | grep -c "error TS"` printed 25 this session, 0 of them outside `tests/`] Lint `npx eslint --quiet <files>`. Tests `npx vitest run <files>`; never `vitest related`.
- No hard-coded `€` prices in `app/` or `components/`. This phase shows no amount anywhere.
- No secrets or `.env*` in commits; never read `.env.local`. The owner-run script must not read an env file and must not take a credential as an argument.
- Security work: run tests, commit with the `security:` prefix. This phase is security-relevant (ROADMAP.md § Phase 101).
- New EN strings in `messages/en.json` need translations in all locales. Driver and admin screens use hard-coded English literals, so this phase adds no `messages/*.json` key. [VERIFIED: 100-RESEARCH.md line 114, which cites 99-RESEARCH.md line 85]
- `middleware.ts` matcher: no new static extension. The new route sits under `/api/driver/trip`, which the CSRF prefix list already covers. [VERIFIED: `middleware.ts:18`: `'/api/driver/trip',`]
- Vercel Preview deploys always fail (non-blocking). Dev server, browser, phone, database and `npm install` are not available to executors.
- Marketing-content rules do not apply: no public content changes.

## Summary

Nothing in the repository calls GNet's location service and nothing reads the phone position continuously. [VERIFIED: `grep -rn -i "saveGPScache\|location.grdd\|watchPosition\|wakeLock" app lib components tests scripts public` returned nothing] The pieces the phase stands on all exist: a token-gated driver write route with a body cap and a rate limit, a geolocation permission header for `/driver/*`, a cached GNet token, a delivery ledger that knows which status codes reached GNet, and an exchange log with a strict scrub. The phase is therefore one small migration, one route, one server module, one client hook and one admin line, as CONTEXT D-01 says.

GNet's public documentation was read in full, including the four pages CONTEXT listed as unread. It confirms the wire contract of CONTEXT and adds a documented read-back call that the owner can use on deploy day. It leaves four things open that only GNet or one real call can answer: whether our login's token is accepted, the scope of the one-per-second limit, what the optional `status` field does, and what the robot check FI-17 measures.

Ten findings change the plan shape compared with what CONTEXT assumed:

1. **A 401 loop would lock out the login that the status push depends on.** D-19 renews the token once on a 401. If the location service refuses our token every time, every position would force a new login. GNet's Core login refuses after 10 attempts per username and client address in 15 minutes and counts successful attempts too. The status push uses the same login and the same cached token. The renewal must have a cool-down (Pitfall 1).
2. **A parked car goes silent.** The W3C specification makes `watchPosition` wait for "a significant change of geographic position". A driver who waits at the pickup or stands in traffic gets no new fix, the newest sample ages past the stale limit of D-16, and the position at GNet expires. The hook must take one fresh fix when its newest sample is old (Pitfall 2).
3. **The fix time must travel as an age, not as a clock time.** D-16 refuses a fix that is too old. Comparing a phone clock with the server clock refuses every fix of a phone whose clock is two minutes off. The phone sends how old the fix is on its own clock (`ageMs`); the server needs no phone clock at all (Pitfall 3).
4. **GNet refuses a position when either coordinate is exactly 0**, not only the point 0/0 (D-16 names 0/0). [CITED: docs.grdd.dev/connect-api/location/save-gps.md]
5. **The Upstash cost per position is 6 to 7 billed commands, not 2.** A Lua script is billed as one command plus one for every `redis.call` in it, and the rate limiter's script makes four. One partner trip costs about 840 billed commands. Fail-closed routes (admin login, driver sign-in) are denied when Upstash stops answering, so the monthly quota is a real limit (Pitfall 6).
6. **The token can go straight into SQL.** `driver_mark_stop` takes an assignment id that the route looked up first. For a call that arrives every 30 seconds the function should take the trip token itself: one database call decides identity, source, window and pacing, and returns the transaction id the relay needs. The route then makes no separate lookup.
7. **The page needs no new read.** The trip page already knows the booking source and status. With the switch as an environment setting the page decides "may start sharing" from data it has; "EN_ROUTE has not reached GNet yet" and "closed" come back from the route (D-18).
8. **No header change is needed for the wake lock.** `/driver/*` sends `Permissions-Policy: camera=(), microphone=(), geolocation=(self)`; a directive that is not listed keeps its default, and the default of `screen-wake-lock` is the page's own origin. `tests/next-config-headers.test.ts:162` pins that header value, so it must not be edited.
9. **`gnet_bookings.booking_id` is not unique.** The gate must refuse a booking with zero or more than one GNet row instead of picking one.
10. **Two existing tests pin lists this phase extends**: `tests/gnet-exchange-log.test.ts:84` (the outbound kinds) and `tests/gnet-exchange-log.test.ts:96` (the labels). One static scan constrains where the log table may be named (`tests/driver-trip-test-mark.test.tsx:360-366`), and the detector of `tests/migration-122.test.ts` fails on a new column whose name ends in `booking_id`.

**Primary recommendation:** One migration (working number 123) that adds nine `gps_*` columns to `driver_assignments` and two service-role functions: `driver_position_report(p_trip_token, p_kind)` decides and stamps, `driver_position_result(p_assignment_id, p_delivered, p_error)` records the outcome. One server-only module `lib/gnet-position.ts` holds the body schema, the wire body and the bounded relay. The route `POST /api/driver/trip/[token]/position` answers the phone first and relays in `after()`. A client hook `useDriverPosition` owns the watch, the wake lock and the 30-second send. Dispatch gets `gnet.position` through its own tolerant read. The switch is an environment setting that is off unless it is exactly `on`. A live-apply plan and an owner-actions plan close the phase; the first real call to GNet is the owner's.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Reading the position, keeping the display awake | Browser (client hook in the trip screen) | — | D-02, D-03: one source, foreground only |
| Deciding whether a position may be sent | Database (one SECURITY DEFINER function) | — | D-13: identity, source, window and pacing in one call |
| Validating the body, limiting the rate | API (route + zod + `checkRateLimit`) | Database (10-second floor) | D-16, D-17 |
| Sending to GNet | API / Backend (`lib/gnet-position.ts`, inside `after()`) | — | D-19, D-20: no queue, no cron |
| One call per second for the account | API (one Upstash `SET NX PX`) | — | D-24 |
| Recording delivery facts | Database (second function, one-row update) | — | D-26: facts only, no coordinate |
| Two masked log rows | API (`lib/gnet-exchange-writer.ts`) | Database (which call is "first") | D-29; the writer is the only file that may name the log table |
| Driver's status line | Browser | Frontend Server (prop from `TripScreenForToken`) | D-07 |
| Dispatch line and board marker | API (admin list enrichment, computed at read time) | Browser (render) | D-30, D-31: no scheduler |
| Feature switch | Frontend Server and API (environment setting) | — | D-25 |

## Standard Stack

No new packages. Everything is built from modules already in the worktree. [VERIFIED: `package.json` lines 30-84: `@supabase/supabase-js ^2.101.0`, `next ^16.2.3`, `react 19.2.3`, `zod 4.3.6`, `typescript ^5`, `vitest ^4.1.1`]

### Core
| Module | Where | Purpose | Why standard |
|--------|-------|---------|--------------|
| `getGnetToken(force?)` | `lib/gnet-token.ts:202-215` | The cached GNet token | Already the token of the status push; one cache key for both |
| `after()` from `next/server` | used by 29 files, incl. `lib/gnet-exchange-writer.ts:112` | Relay after the answer | "`after` will be executed even if the response didn't complete successfully"; "best-effort ... isn't retried" [CITED: nextjs.org/docs/app/api-reference/functions/after] |
| `checkRateLimit`, `getClientIp` | `lib/rate-limit.ts:211-255` | Per-IP limit under a literal key | Existing limiter; a new key is one line in `LIMITS` |
| `enforceMaxBody` | `lib/request-guards.ts:94-106` | 413 above a declared size | Used by every driver route |
| `withinBudget` pattern | `lib/gnet-exchange-writer.ts:79-93` | A write that gives up after 2 s and never rejects | The repo's bound for work that must not delay anything |
| `buildOutboundRow`, `REDACTED_MARKER`, `capBody` | `lib/gnet-exchange-log.ts:528-557, 47, 364-377` | Log rows, the fixed marker, the size cap | D-29 names the log's marker |
| `loadMigration`, `latestFunctionBody`, `latestFunctionDefinition` | `tests/helpers/latest-migration.ts:25-83` | Text tests of SQL | The only SQL proof executors have |
| `pickCurrentAssignment` | `lib/fleet.ts:178-190` | Which assignment row is current | Every reader agrees through it |
| `useVisiblePoll` | `components/admin/useVisiblePoll.ts:5-60` | Admin refresh every 30 s while visible | Makes "none for N minutes" current without a scheduler |

### Supporting
| Module | Purpose | When to use |
|--------|---------|-------------|
| `scripts/gnet-farmin-latency-check.sh` + `tests/gnet-farmin-latency-script.test.ts` | Owner-run script: `read -rs`, secrets to curl on standard input (`--config -`), https only | Template for the position check script and its text test |
| `currentPosition()` and the permission probe in `StopMarks.tsx:127-151, 168-194` | One-shot fix with a hard cap; guarded `navigator.permissions.query` | Copy the guarded probe; the hook needs the same safe fallbacks |
| `LOCATION_OFF` text in `StopMarks.tsx:23-24` | Help text for "Location is off" | D-07: "same help as the stop marks" |
| `app/api/admin/bookings/route.ts:323-327` | Treats `PGRST202` and `42883` as "the function is not live yet" | The route's "not available" answer before 123 is applied |
| `lib/gnet-test-flag-read.ts:23-39` | A one-column select that fails alone | Pattern for the tolerant read of the new columns |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Environment switch | A boolean in `pricing_globals`, read inside the SQL function | The database switch flips without a redeploy, but the page then needs one more read on every render of a partner trip and a tolerant select before 123 is live. The environment setting costs no read, matches the `GNET_*` family, and a redeploy takes about 90 seconds. Recommended: environment setting |
| Token passed into SQL | Route looks the assignment up, then calls SQL with its id (the 115 pattern) | The 115 pattern costs one more database round trip per position. Recommended: token into SQL |
| Relay in `after()` | Await GNet before answering the phone | Awaiting makes the phone wait up to the GNet timeout and couples the driver's screen to GNet's health. The phone does not need GNet's outcome (D-07 has no such state). Recommended: `after()` |
| One Upstash `SET NX PX 1000` for the account slot | The existing limiter with a 1-second window | The limiter's script is billed as 5 commands, the plain `SET` as 1. Recommended: plain `SET` |
| New kind in `OUTBOUND_EXCHANGE_KINDS` | A free-standing constant and the fallback label | `ExchangeLogInsert.kind` is typed `ExchangeKind` (`lib/gnet-exchange-log.ts:437`), so a kind outside the union needs a cast. Recommended: extend the list and update the two pinned assertions |

**Installation:** none. **Version verification:** not applicable.

## Package Legitimacy Audit

No external packages are installed by this phase. **Packages removed due to [SLOP] verdict:** none. **Packages flagged [SUS]:** none.

## GNet's location service: what the public documentation says

Pages read in full on 2026-12-22 (Markdown form of each page): `save-gps`, `gps-grab`, `get-gps`, `report-gps-agent-guide`, `read-gps-agent-guide`, `overview`, `pinger` under `docs.grdd.dev/connect-api/location/`, plus `connect-api/get-token`, `gnet-platform/integration-faq`, `gnet-platform/certification`, `changelog/audiences/vendor-partners`, `platform-api/reference/status-codes`.

### Saving one position

| Item | What the documentation says | Source |
|------|-----------------------------|--------|
| URL and method | `POST https://location.grdd.net/api/GGPS.svc/saveGPScache` | [CITED: docs.grdd.dev/connect-api/location/save-gps.md] |
| Headers | `Content-Type: application/json` and `token: <your_legacy_token>`. "Use the `legacy` value returned by Get Token as-is, without a `Bearer` prefix. Do not put the token in the JSON body or the URL." | [CITED: same page] |
| No Basic Auth | "These calls take the `token` header only — **do not add a Basic Auth header**." | [CITED: docs.grdd.dev/gnet-platform/integration-faq.md] |
| Who may send | "The token's user must belong to the provider company of the reservation." | [CITED: save-gps.md] |
| Naming the reservation | `transactionId`, or `griddid` and `internalBookingId` together. "If you send both, the pair must match the reservation found by `transactionId`." "Use this [`transactionId`] when you have it." | [CITED: save-gps.md; report-gps-agent-guide.md] |
| Required body fields | `latitude: z.coerce.number()` "Required, not 0"; `longitude: z.coerce.number()` "Required, not 0"; `locationDateTime: z.string().transform((str) => new Date(str))` | [CITED: save-gps.md, "Request Body Schema"] |
| Optional body fields | `griddid`, `internalBookingId`, `chfName`, `direction { heading, magnitude, unit }`, `driverId`, `headingDir`, `phoneNo`, `picURL`, `systemId`, `transactionId`, `vehicleId`, `status`, `from` — every one `z.string().nullish()` | [CITED: save-gps.md] |
| Types of the coordinates | Coerced to a number, so a number and a numeric string both pass. The two example bodies disagree: `save-gps` shows strings (`"latitude": "51.543400"`), the agent guide shows numbers (`"latitude": 51.5434`). | [CITED: save-gps.md; report-gps-agent-guide.md] |
| Time format | **The two pages disagree.** `save-gps` example: `"locationDateTime": "2025-06-04T18:41:39"` (no zone). Agent guide example: `"2025-06-04T18:41:39Z"`, with the rule "`locationDateTime` is when the device recorded the position. Send it in ISO 8601 with a time zone." | [CITED: both pages] |
| The `status` field | "status: EN_ROUTE, ON_LOCATION, PASSENGER_ON_BOARD, etc." and "`status` is the trip stage, for example `EN_ROUTE`, `ON_LOCATION` or `PASSENGER_ON_BOARD`." Optional. **What it does is not stated**: no page says whether it changes the reservation's status, creates a status event, or is only stored. The read call returns a field `code` described as "the trip stage, such as ON_LOCATION, or location-not-found when there is no position". | [CITED: save-gps.md; report-gps-agent-guide.md; get-gps.md] OPEN |
| Success answer | HTTP 200 with `{"status": "OK"}` | [CITED: save-gps.md] |
| Failure answers | Every error body has an `error` property. 400 `{"error": "transactionId or griddid/internalBookingId is required"}` — "not valid JSON, it does not identify a reservation, it has only one of `griddid` and `internalBookingId`, or `latitude` or `longitude` is missing or `0`". 401 `{"error": "Unauthorized, missing user token"}` — header missing, token expired or invalid. 403 `{"error": "Forbidden: user cannot report GPS for this reservation"}` — the user does not belong to the provider, or the pair does not match. 404 `{"error": "Trip not found"}`. 500 `{"error": "Internal server error"}` — "Retry with backoff, and send only the newest position." | [CITED: save-gps.md] |
| What to do per code | 400 "Fix the data. Do not retry the same body." 401 "Get a new token once, then retry." 403 "Check which company the token belongs to. Do not retry." 404 "Check the identifier. Do not retry." 5xx or network "Retry with exponential backoff, sending only the newest position." | [CITED: report-gps-agent-guide.md] |
| A 403 in practice | "A `403` on `saveGPScache` usually means a bad `internalBookingId`, not a permissions problem." | [CITED: integration-faq.md] |
| Rate limit | "You can call this API as often as you need, but no more than once per second." "Send no more than one request per second." "Maximum call rate: 1 per second". **The scope is not stated** (per reservation, per token or per company), and no page says what the service answers when the limit is exceeded. The batch call exists for "when one process reports for many active reservations". | [CITED: save-gps.md; report-gps-agent-guide.md; integration-faq.md] OPEN |
| How long a position stays valid | "GNet keeps a saved position for about 120 seconds, or about 12 minutes when the reservation's status in GNet is `ON_LOCATION`." The guide: "120 seconds by default ... `ON_LOCATION`, it keeps the position for 600 seconds more". The FAQ: 120 and 720 seconds. The three agree. | [CITED: the three pages] |
| Only the latest is kept | "GNet keeps only the latest position for each reservation. After an outage, send the newest position. Do not replay a backlog of older positions." | [CITED: report-gps-agent-guide.md] |
| Advised pace | "While the car is moving, send a new position at least every 30 to 60 seconds." "Keep pushes under two minutes apart or the position goes stale." | [CITED: report-gps-agent-guide.md; integration-faq.md] |
| When to send | "Start when the chauffeur is on the way to the pickup. Stop after the drop-off." | [CITED: report-gps-agent-guide.md] — differs from D-12, which stops at PASSENGER_ON_BOARD |
| A position before EN_ROUTE, after a cancel or after CLOSE | **Not stated.** The page says "active reservation" and documents only 404 for an unknown reservation. | OPEN |
| Certification | "GPS is optional for certification, but recommended — buyers increasingly filter on it for duty of care." The certification page lists six Farm In checks and does not mention GPS or FI-17. | [CITED: integration-faq.md; docs.grdd.dev/gnet-platform/certification.md] |

### The batch call and Pinger (not used)

`POST https://location.grdd.net/api/GGPS.svc/GPSgrab` takes "An array of 1 to 100 location objects" and "checks every item before saving any of them. If one item fails with `400`, `403` or `404`, the whole batch is rejected". [CITED: report-gps-agent-guide.md] It is in Deferred Ideas. "Do not use Pinger for reservations. Pinger is for drivers who are available for new work, not for trips in progress." [CITED: same page]

### Reading a position back (for the owner's deploy-day check)

| Item | What the documentation says | Source |
|------|-----------------------------|--------|
| Call | `GET https://location.grdd.net/api/GGPS.svc/GetLocationByTransactionId/{transactionId}/v1` — "The last path segment is the literal `v1`. Do not put a token there." | [CITED: docs.grdd.dev/connect-api/location/get-gps.md] |
| Auth | Either `Authorization: Bearer <access token>` (field `token` of Get Token) or `token: <legacy token>`. "The token's user must belong to the requester or the provider of each reservation it reads." | [CITED: get-gps.md] |
| Found | HTTP 200 with `code`, `location { lat, lon }`, `timestamp`, `griddID`, `resNo`, `transactionId`, and the `chauffeur` and `vehicle` objects | [CITED: get-gps.md] |
| Not found | "`GetLocationByRes` and `GetLocationByTransactionId` return HTTP `201` with `"code": "location-not-found"` and `lat` and `lon` set to `0`. They also return this when GNet cannot find the reservation." | [CITED: get-gps.md] |
| First read may be empty | "Wait 3–5 seconds and retry. Build in two or three attempts" | [CITED: integration-faq.md] |
| Polling advice | "Poll each reservation no more often than every 10 seconds." "If it is more than 2 minutes old, label the position as 'last known'." | [CITED: docs.grdd.dev/connect-api/location/read-gps-agent-guide.md] |
| GNet's own go-live test | "1. Use a real GNet test reservation ... 2. Send a position with `saveGPScache` and check that you get `{"status": "OK"}`. 3. Within 120 seconds, read it back with Get GPS, as the provider and as the requester. 4. Test the error cases" | [CITED: report-gps-agent-guide.md] |
| Visual check | "Check visually against the live map" at `connect.grdd.net/dashboard/livemap` | [CITED: integration-faq.md] |

### Tokens (what the documentation says about the kind of token)

| Fact | Source |
|------|--------|
| Core login: `POST https://core.grdd.net/api/token` with `{uid, pw}` returns `token` (a signed access token, sent as `Authorization: Bearer`) and `legacy` ("Send it in the `token` header on routes that use legacy tokens"). "Core reuses your existing legacy token if you already have one." | [CITED: docs.grdd.dev/connect-api/get-token.md] |
| Login limit: 429 "More than 10 attempts for the same username from the same client IP address in 15 minutes." "Core counts every attempt toward the 429 limit, including successful ones." | [CITED: get-token.md] |
| "For a server that signs in without a person present, use a user with the `GATEWAY` role. These users are never asked for an email verification code." A user with e-mail verification gets `"mfaRequired": true` and no token. | [CITED: report-gps-agent-guide.md; get-token.md] |
| The FAQ's read example sends `token: <from getToken2>` to the location host. | [CITED: integration-faq.md, "How do we get driver location?"] |
| Changelog, 13-30 November 2026, Fixed: "**Signed access tokens (JWT) in the `token` header** are accepted, with or without a `Bearer ` prefix. Legacy tokens keep working." and "**GPS reporting with a gateway token.** Integration partners can again post driver positions for their own reservations." | [CITED: docs.grdd.dev/changelog/audiences/vendor-partners.md] |
| Changelog, same period, Breaking: "Changing a gateway (integration) account's password now replaces its legacy access token." | [CITED: same page] |
| Changelog, 1-4 December 2026, New: "In the Integration Robot's full lifecycle Farm Out test, the robot stays "en route" for five minutes and saves the chauffeur's position every minute. A new **Driver location** panel shows each saved position". This is the Farm Out test, where the robot plays the provider. | [CITED: same page] |

### What the documentation does not say (OPEN, resolvable only by GNet or by one real call)

1. Whether the `legacy` token of our login user is accepted by `saveGPScache` for our reservations.
2. The scope of the one-per-second limit and the answer when it is exceeded.
3. What the `status` field does.
4. What FI-17 reads, in which statuses, how often, and what turns the warning into Pass. The certification page does not mention it; the baseline report `0494892c-43b5-469e-a06a-87c3073e9e72` in the dashboard is the only place with its wording.
5. What the service answers for a reservation that is not EN_ROUTE yet, is cancelled or is closed.
6. Whether `locationDateTime` without a zone is read as UTC. The schema turns it into a JavaScript `Date`, which reads a string without a zone as local time of GNet's server [ASSUMED: ECMAScript date-time parsing rule]. Sending a `Z` suffix avoids the question.

## Architecture Patterns

### System Architecture Diagram

```
Driver phone, trip screen open (token link or cabinet)
  TripScreenForToken (server) ── already knows: booking_source, status, the switch
        │ prop positionSharing: true   only for a GNet trip, switch on
        ▼
  TripScreen (client) ── useDriverPosition(token, active = status is en_route or on_location)
        │ active: watchPosition (high accuracy) + screen wake lock while visible
        │ every 30 s (± jitter), on the first fix, on visible again, on online:
        │   newest sample older than 20 s ? take one fresh fix : use it
        ▼
  POST /api/driver/trip/{token}/position   { lat, lng, accuracy, ageMs }   or   { state: denied | unavailable }
        │ (its own request, never part of a step request)
        ▼
  Route ── body cap ─▶ switch off ? 200 unavailable
        ─▶ per-IP limit (own key) ─▶ token is a uuid ─▶ strict zod body
        ─▶ rpc driver_position_report(token, kind)        [one database call, 2 s budget]
               identity (assignment of the token, current driver, not declined, not released)
               source gnet, exactly one GNet row, exchange open
               status en_route or on_location
               no later code planned in the ledger
               EN_ROUTE delivered in the ledger
               pacing: one accepted position per 10 s (one-row conditional UPDATE)
        ─▶ answer to the phone: accepted | wait | closed | unavailable   (never a coordinate)
        └─ accepted ─▶ after():   [bounded, never throws, never retried later]
               account slot (Upstash SET NX PX 1000)  taken ? drop
               token = getGnetToken()
               POST https://location.grdd.net/api/GGPS.svc/saveGPScache
                    header token, body { transactionId, latitude, longitude, locationDateTime (server clock) }
               401 ─▶ one forced token renewal and one repeat, unless a recent 401 is on record
               rpc driver_position_result(assignment, delivered, error code)
                    returns first_delivered / first_refused
               first of its kind ─▶ one masked row in gnet_exchange_log (through the exchange writer)

Dispatch (admin list and board, refreshed every 30 s while visible)
  GET /api/admin/bookings ─▶ attachGnetInfo ─▶ attachGnetPosition
        own select of the gps_* facts, only for GNet bookings that are en_route or on_location
        state computed now: arriving | none for N min | not shared | waiting | not started | ended
  ─▶ booking view: one line "Driver position" in the GNet delivery block
  ─▶ board card: marker "No position"

Owner terminal (deploy day): scripts/gnet-position-check.sh <transactionId>
  one Core login ─▶ one saveGPScache with a fixed public point ─▶ one GetLocationByTransactionId read-back
```

### Recommended Project Structure
```
supabase/migrations/123_driver_position.sql                 # nine gps_* columns, two CHECKs, two functions
.planning/phases/101-driver-gps-to-gnet/101-NN-smoke-123.sql  # rolled-back smoke, run only by the live apply
lib/gnet-position.ts                                         # server only: switch, body schema, wire body, relay, slot
lib/gnet-position-info.ts                                    # pure summary for dispatch + the tolerant attach
lib/gnet-exchange-log.ts                                     # + kind position_push, + buildPositionRow (pure)
lib/gnet-exchange-writer.ts                                  # + recordPositionExchange (the one file that names the table)
lib/rate-limit.ts                                            # + '/api/driver/trip/position'
app/api/driver/trip/[token]/position/route.ts                # the route
app/(internal)/driver/trip/[token]/useDriverPosition.ts      # client hook: watch, wake lock, send loop, states
app/(internal)/driver/trip/[token]/PositionStatusLine.tsx    # D-07 status line
app/(internal)/driver/trip/[token]/TripScreen.tsx            # wiring; TripScreenForToken.tsx: one optional prop
app/(internal)/driver/trip/[token]/ConfirmStepDialog.tsx     # D-09 sentence on "On my way" of a partner trip
components/admin/gnet/GnetPositionLine.tsx                   # D-30 line, D-31 marker
scripts/gnet-position-check.sh                               # owner-run
tests/migration-123.test.ts, gnet-position.test.ts, driver-trip-position.test.ts,
tests/use-driver-position.test.tsx, driver-position-line.test.tsx, gnet-position-info.test.ts,
tests/gnet-position-line.test.tsx, gnet-position-check-script.test.ts
```

`lib/gnet-location.ts` already exists and is about the addresses of a reservation [VERIFIED: `ls lib | grep gnet-loc` printed `gnet-location.ts`], so the new server module must not take that name.

### Pattern 1: Token and client for the location host (D-19, D-20, D-21, D-22)

**How the token is obtained today.** `getGnetToken` reads the Upstash key `prestigo:gnet:token`, then an in-memory copy, then signs in. [VERIFIED: `lib/gnet-token.ts:7-8, 202-215`: `const TOKEN_KEY = 'prestigo:gnet:token'`, `const TOKEN_TTL = 3500`] The sign-in tries the Gateway login first and the Core login second:

```ts
// lib/gnet-token.ts:177-181 (verbatim)
  const gateway = await fetchGatewayToken(uid, pw)
  if ('token' in gateway) return gateway.token
  let core: { token: string } | { reason: string }
  try {
    core = await fetchCoreLegacyToken(uid, pw)
```

The Gateway login is `https://api.grdd.net/Platform.svc/getToken2` (line 91), the Core login `https://core.grdd.net/api/token` and its `legacy` field (lines 135, 165-168). In production the Gateway login gives no token and the Core `legacy` token is used. [VERIFIED: `.planning/PROJECT.md:37`: "Status push works through the Core login `legacy` token"] Whichever login answered, the token is stored under the one key, so the position client and the status push always hold the same token.

**Which token the location host expects.** The save page asks for the `legacy` value of the Core login. The FAQ shows a `getToken2` token on the same host for reads, and the November 2026 changelog says positions can be posted "with a gateway token" again and that a signed access token is accepted in the `token` header. So both logins of `getGnetToken` lead to a kind of token that the documentation names for this host. Whether our user's token is accepted for our reservations is the one thing no page can prove (OPEN 1).

**Safest client design.**

- Reuse `getGnetToken()` unchanged. No second cache, no change to `lib/gnet-token.ts`, no change to the try order. `GNET_GRIDDID` is not needed: `transactionId` alone names the reservation.
- A new server-only module, not inside `pushGnetStatus` (D-20). Base URL from a setting with a default, cleaned the way `gnetBaseUrl()` cleans `GNET_API_URL` (`lib/gnet-client.ts:43-46`). Suggested name `GNET_LOCATION_URL`, default `https://location.grdd.net/api/GGPS.svc` [ASSUMED name]. Refuse a value that is not `https:`.
- Headers exactly `token` and `Content-Type: application/json`, as `postOnce` sends them (`lib/gnet-client.ts:281-284`). No `Authorization` header of any kind.
- Body: `{ transactionId, latitude, longitude, locationDateTime }` and nothing else (D-21). `latitude` and `longitude` as numbers. `locationDateTime` = the server clock when the position arrived, as `new Date().toISOString().slice(0, 19) + 'Z'`, which is the form of the agent guide's example (D-22). `status`, `chfName`, `phoneNo`, `driverId`, `vehicleId`, `griddid`, `internalBookingId` are not sent.
- One attempt with `AbortSignal.timeout(3000)`. The status client uses 10 s (`GNET_HTTP_TIMEOUT_MS`, `lib/gnet-client.ts:49`); a position is worthless long before that.
- 401: call `getGnetToken(true)` once and repeat once, **only when no 401 was recorded for this assignment in the last 15 minutes** (the SQL function returns that fact with "accepted", see Pattern 2). A second 401 is recorded as `http_401` and nothing is renewed again until the cool-down ends. See Pitfall 1 for why.
- 400, 403, 404: recorded, never retried. 5xx, a timeout, a network failure: recorded and dropped; the next position replaces it (D-19).
- The whole relay runs under one deadline (suggested 8 s) by the race pattern of `withinBudget` (`lib/gnet-exchange-writer.ts:79-93`), because a forced renewal can take two logins of 10 s each (`GNET_TOKEN_TIMEOUT_MS`, `lib/gnet-token.ts:10`).
- The token never reaches a log line, an error text, the database or the exchange log. GNet's answer text passes the token filter before anything else looks at it: copy the rule of `withoutToken` (`lib/gnet-client.ts:237-240`, not exported) or export it. Log lines carry a code and a booking id only (D-27).
- Result type: `{ delivered: true, httpStatus: 200 } | { delivered: false, code: 'http_400' | 'http_401' | 'http_403' | 'http_404' | 'http_5xx' | 'timeout' | 'network' | 'token' | 'slot_busy' | 'config', httpStatus: number | null, answerText: string | null }`. The codes fit `^[a-z0-9_]{1,40}$`.

The exact owner-run check that settles the token question is in "Owner-run position check" below.

### Pattern 2: The window, decided in one SQL function (D-10..D-13, D-15, D-17, D-26, D-34)

**The ledger facts.** The latest definition of the ledger table is migration 111; no later file alters it. [VERIFIED: `grep -n "CREATE TABLE\|ALTER TABLE" supabase/migrations/11[1-7]*.sql supabase/migrations/12*.sql` lists `gnet_status_pushes` only at `111_gnet_status_pushes.sql:68`]

```sql
-- supabase/migrations/111_gnet_status_pushes.sql:83-91 (verbatim)
  CONSTRAINT gnet_status_pushes_code_check
    CHECK (code IN (
      'CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION', 'PASSENGER_ON_BOARD', 'COMPLETE', 'CLOSE',
      'CANCEL', 'REJECT', 'NO_SHOW'
    )),
  CONSTRAINT gnet_status_pushes_state_check
    CHECK (state IN ('pending', 'sending', 'delivered', 'failed', 'exhausted', 'refused', 'superseded')),
  CONSTRAINT gnet_status_pushes_kind_check
    CHECK (kind IN ('status', 'update'))
```

A delivery is recorded by `gnet_push_record`, latest definition in migration 112 [VERIFIED: `112_gnet_push_review_fixes.sql:314`; 114 re-creates only `gnet_push_claim` and `gnet_push_manual_resend`]:

```sql
-- supabase/migrations/112_gnet_push_review_fixes.sql:387-396 (verbatim)
  IF p_result = 'delivered' THEN
    UPDATE public.gnet_status_pushes s
       SET state = 'delivered', delivered_at = now(), lease_until = NULL,
           last_error = NULL, next_attempt_at = NULL
     WHERE s.id = p_id;

    IF v_row.kind = 'status' AND v_row.code IN ('CANCEL', 'REJECT', 'NO_SHOW', 'CLOSE') THEN
      UPDATE public.gnet_bookings g
         SET exchange_closed_at = now(), exchange_closed_code = v_row.code
       WHERE g.booking_id = v_booking_id;
```

`gnet_mark_partner_cancel` closes the exchange with the code `'PARTNER_CANCEL'` (`111_gnet_status_pushes.sql:754-757`). A row is "planned" from the moment `gnet_push_plan` inserts it in state `pending` (latest definition `112_gnet_push_review_fixes.sql:23-185`), and it stays planned in every state except `superseded`: the unique index of the ledger uses the same rule, `WHERE kind = 'status' AND state <> 'superseded'` (`111:98-100`).

So the exact facts are:

| D-10 condition | Fact in the database |
|----------------|----------------------|
| The booking came from GNet | `bookings.booking_source = 'gnet'` (the value of `bookings_booking_source_check`, `039_gnet_bookings.sql`: `CHECK (booking_source IN ('online', 'manual', 'gnet'))`) |
| It has its GNet record | exactly one row of `public.gnet_bookings` with that `booking_id` |
| The exchange is open | that row has `exchange_closed_at IS NULL` |
| Status | `bookings.status IN ('en_route', 'on_location')` |
| EN_ROUTE delivered | a `gnet_status_pushes` row with `kind = 'status'`, `code = 'EN_ROUTE'`, `state = 'delivered'` |
| Nothing later planned | no row with `kind = 'status'`, `state <> 'superseded'` and a code other than `'CONFIRMED'`, `'ASSIGNED'`, `'EN_ROUTE'`, `'ON_LOCATION'` |

The last row is written as "a code outside the first four" on purpose. It covers PASSENGER_ON_BOARD, COMPLETE and CLOSE (D-10) and also a planned CANCEL, REJECT or NO_SHOW whose delivery has not closed the exchange yet. It makes D-11 hold without any stored flag: a PASSENGER_ON_BOARD row is never deleted, so when the office moves the status back to `en_route` the row is still there and the window stays closed.

`gnet_bookings.booking_id` is not unique: the table has `UNIQUE (gnet_res_no)` and `UNIQUE (transaction_id)` and only an index on `booking_id`. [VERIFIED: `039_gnet_bookings.sql`: `CONSTRAINT gnet_bookings_gnet_res_no_key UNIQUE (gnet_res_no)`, `CONSTRAINT gnet_bookings_transaction_id_key UNIQUE (transaction_id)`, `CREATE INDEX IF NOT EXISTS gnet_bookings_booking_id_idx`] `transaction_id` is `TEXT NOT NULL` in the same file, which is what D-21 relies on. The gate counts the rows and refuses unless the count is 1.

**Status vocabulary.**

```ts
// lib/booking-status.ts:15-26 (verbatim)
export const BOOKING_STATUSES = [
  'unpaid',
  'pending',
  'confirmed',
  'completed',
  'cancelled',
  'assigned',
  'en_route',
  'on_location',
  'on_board',
  'no_show',
] as const
```

```ts
// lib/gnet-client.ts:403-412 (verbatim)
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

The driver's step `on_site` moves the booking to `on_location` (`lib/booking-status.ts:109-114`); there is no `arrived` booking status.

**How `driver_mark_stop` authenticates an assignment, and what D-15 needs.** The route loads the assignment by `trip_token` (`lib/driver-trip-step.ts:119-140`) and checks `hasTripIdentity` (lines 147-153: the booking has a driver, it is the assignment's driver, the assignment is not `declined`). That TypeScript check does **not** look at `released_at`; the select of the loader does not even read it (line 126). The complete rule lives in SQL:

```sql
-- supabase/migrations/115_stop_marks.sql:141-151 (verbatim)
  SELECT a.driver_id, a.status, a.released_at INTO v_a_driver, v_a_status, v_a_released
    FROM public.driver_assignments a
   WHERE a.id = p_assignment_id;
  IF NOT FOUND
     OR v_a_status IS NOT DISTINCT FROM 'declined'
     OR v_a_released IS NOT NULL
     OR v_a_driver IS NULL
     OR v_a_driver IS DISTINCT FROM v_b_driver THEN
    RETURN jsonb_build_object('status', 'refused', 'reason', 'not_driver', 'stop', p_stop, 'arrived_at', NULL, 'left_at', NULL,
                              'arrived_has_position', false, 'left_has_position', false);
  END IF;
```

D-15 needs exactly this block in the new function. Two differences from 115 are recommended:

1. **The function takes the trip token, not the assignment id.** `driver_assignments.trip_token` is `uuid NOT NULL` with a unique index (`060_driver_assignments_trip_token.sql:18-22`). One call then replaces the loader and the decision, and an unknown token and a wrong driver give the same reason (D-17).
2. **No `FOR UPDATE` on `bookings`.** `driver_mark_stop` locks the booking row (`115:132-135`) because two taps must be serialised. A position arrives every 30 seconds for the whole approach; a booking lock on each would queue behind every status change, and the push functions lock `gnet_bookings` (`112:46-49`). The position function reads `bookings`, `gnet_bookings` and the ledger with plain selects, which wait for no row lock, and takes one short row lock on its own assignment row. The cost is a race of at most the relay time: a position accepted a moment before PASSENGER_ON_BOARD is planned can reach GNet a few seconds after it. D-13 accepts this ("sent within the few seconds of the same request").

**Columns (D-26, D-34).** All on `public.driver_assignments`, all nullable except the counter:

| Column | Type | Default | Meaning |
|--------|------|---------|---------|
| `gps_last_received_at` | `timestamptz` | NULL | When a position last passed the gate. Also the pacing stamp |
| `gps_last_delivered_at` | `timestamptz` | NULL | When GNet last answered 200 |
| `gps_first_delivered_at` | `timestamptz` | NULL | When GNet first answered 200 |
| `gps_delivered_count` | `integer NOT NULL` | `0` | How many reached GNet; `CHECK (gps_delivered_count >= 0)` |
| `gps_last_error` | `text` | NULL | Last failure code; `CHECK (gps_last_error IS NULL OR gps_last_error ~ '^[a-z0-9_]{1,40}$')` |
| `gps_last_error_at` | `timestamptz` | NULL | Its time |
| `gps_first_refused_at` | `timestamptz` | NULL | When GNet first answered 4xx. Needed for D-29 "the first one GNet refused"; not in D-26's list, still a delivery fact without a coordinate |
| `gps_phone_state` | `text` | NULL | Last state the phone reported; `CHECK (gps_phone_state IS NULL OR gps_phone_state IN ('sharing', 'denied', 'unavailable'))` |
| `gps_phone_state_at` | `timestamptz` | NULL | Its time |

- The names start with `gps_` and none ends in `booking_id`. The detector of `tests/migration-122.test.ts:733` reports any added column matching `/(^|_)booking_ids?$/`, and reports any `REFERENCES` to `bookings`, `gnet_bookings` or `driver_assignments` (lines 735-737). Nine plain columns trip neither.
- Adding them wakes no trigger. The triggers on the table are `driver_assignments_gcal_sync` (`AFTER INSERT OR UPDATE OF status, vehicle_id, released_at`, `113_fleet_vehicle_assignment.sql:335-340`) and `driver_assignments_test_rule` (`BEFORE INSERT OR UPDATE OF driver_id, booking_id`, `121_gnet_test_flag.sql:444-449`). [VERIFIED: `grep "ON public.driver_assignments\|ON driver_assignments" supabase/migrations/*.sql` lists no other trigger] The table was created before migration 038, the oldest file in the repo, so the repo alone cannot show an older trigger; the production read of 2026-12-22 lists exactly one live trigger on it, `driver_assignments_gcal_sync`, and the foreign key `driver_assignments.booking_id` as `SET NULL` (`100-CONTEXT.md:328, 332-333`). An assignment can therefore have an empty `booking_id`; the gate treats "no booking" like "not the driver". No table of the repo is in a realtime publication. [VERIFIED: `grep -rn "supabase_realtime\|postgres_changes" supabase/migrations app lib components` returned nothing]
- "When a column is added with `ADD COLUMN` and a non-volatile `DEFAULT` is specified, the default value is evaluated at the time of the statement and the result stored in the table's metadata ... In neither case is a rewrite of the table required." The statement takes an `ACCESS EXCLUSIVE` lock for its short duration. [CITED: postgresql.org/docs/current/sql-altertable.html] Adding the three CHECKs scans the table once; it is small. The live apply should run at a quiet moment, as 100-26 does.
- `driver_assignments` is already on the purge lists of migration 122 (`122_gnet_purge_exchange_log.sql:564-617`: `'driver_assignments'` in `v_booking_children`, `'driver_assignments.booking_id'` in `v_booking_columns`), and the purge removes whole rows, so D-27 holds: no purge change.
- The erasure function is not touched: it nulls coordinate columns (`115:218-221`) and there is none here.

**The update pattern that cannot hang the small database.**

- One accepted position costs two database calls, each one statement that writes one row found by its primary key. A position that is not accepted costs one call and writes nothing.
- Pacing is a compare-and-set in the `WHERE` clause of the stamp, so two concurrent requests cannot both pass:

  ```sql
  UPDATE public.driver_assignments a
     SET gps_last_received_at = now() ...
   WHERE a.id = v_assignment
     AND (a.gps_last_received_at IS NULL OR a.gps_last_received_at <= now() - interval '10 seconds');
  GET DIAGNOSTICS v_n = ROW_COUNT;   -- 0 = paced
  ```

- Both functions carry `SET lock_timeout = '1s'` beside `SET search_path = ''`. "Abort any statement that waits longer than the specified amount of time while attempting to acquire a lock on a table, index, row, or other database object. The time limit applies separately to each lock acquisition attempt." [CITED: postgresql.org/docs/current/runtime-config-client.html] If another transaction holds the assignment row (an assign, a release, the purge), the position call fails in one second instead of queueing; the route answers "wait" and the next position tries again. A `statement_timeout` set as a function option would not bound the function, because "the timeout is measured from the time a command arrives at the server" [CITED: same page]; the route's 2-second budget is the outer bound.
- None of the nine columns is indexed, so an update of them needs no index entry [ASSUMED: PostgreSQL heap-only-tuple updates; if wrong the cost is four small index entries per update, still negligible]. About 240 one-row updates per trip leave about 240 dead row versions for autovacuum.
- The time is `now()`, the transaction time. In production each RPC is its own transaction. In the smoke the whole file is one transaction, so `now()` never moves: a second call is always "paced" (which proves the floor), and "accepted again after ten seconds" is proven by setting `gps_last_received_at = now() - interval '11 seconds'` by hand before the next call.

**The two functions (names are suggestions inside Claude's discretion).**

`public.driver_position_report(p_trip_token uuid, p_kind text) RETURNS jsonb` — `p_kind` is `'position'`, `'denied'` or `'unavailable'`. Order of the checks and the answers:

| Step | Check | Answer when it fails |
|------|-------|----------------------|
| 1 | `p_kind` is one of the three | `{status: 'refused', reason: 'bad_kind'}` |
| 2 | An assignment has this `trip_token` | `{status: 'refused', reason: 'not_driver'}` |
| 3 | The 115 identity block (not declined, not released, driver set and equal to the booking's driver) | `{status: 'refused', reason: 'not_driver'}` |
| 4 | `booking_source = 'gnet'` | `{status: 'closed', reason: 'not_gnet'}` |
| 5 | Exactly one `gnet_bookings` row, `exchange_closed_at IS NULL` | `{status: 'closed', reason: 'exchange_closed'}` (also for zero or several rows) |
| 6 | `status IN ('en_route', 'on_location')` | `{status: 'closed', reason: 'outside_window'}` |
| 7 | No later code planned | `{status: 'closed', reason: 'later_planned'}` |
| 8 | `p_kind <> 'position'`: write `gps_phone_state` and its time, only when the state differs | `{status: 'noted'}` |
| 9 | EN_ROUTE delivered | `{status: 'wait', reason: 'en_route_pending'}` |
| 10 | Pacing compare-and-set; the same statement sets `gps_phone_state = 'sharing'` when it differs | `{status: 'wait', reason: 'paced'}` |
| — | All passed | `{status: 'accepted', assignment_id, booking_id, transaction_id, renew_allowed}` |

`renew_allowed` is false when `gps_last_error = 'http_401'` and `gps_last_error_at > now() - interval '15 minutes'`. The ids and the transaction id go to the route only; the route never passes them to the phone. Step 8 comes before step 9 so that "permission refused" is visible to dispatch while EN_ROUTE is still on its way to GNet.

`public.driver_position_result(p_assignment_id uuid, p_delivered boolean, p_error text) RETURNS jsonb` — reads the row `FOR UPDATE` by primary key, then writes once:

- delivered: `gps_last_delivered_at = now()`, `gps_first_delivered_at = COALESCE(gps_first_delivered_at, now())`, `gps_delivered_count = gps_delivered_count + 1`; answers `{first_delivered: <the first-delivered stamp was empty>}`.
- not delivered: `gps_last_error = p_error` (refused by the CHECK unless it fits the code pattern; an unknown text is replaced by `'unknown'` inside the function), `gps_last_error_at = now()`, and for a 4xx code `gps_first_refused_at = COALESCE(gps_first_refused_at, now())`; answers `{first_refused: <a 4xx and the first-refused stamp was empty>}`.
- `slot_busy` is recorded like any other failure code but never counts as "refused".

Both functions: `LANGUAGE plpgsql`, `SECURITY DEFINER`, `SET search_path = ''`, every name schema-qualified, then `REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated` and `GRANT EXECUTE ... TO service_role`, exactly as `115:215-216`. Neither is created by any earlier migration, and the file re-creates nothing: `tests/migration-redefinition-guard.test.ts:13-29` guards `admin_search_bookings`, `stats_trips` and `erasure_anonymise_person` only.

### Pattern 3: The route (D-14..D-18)

**The existing token route.** `app/api/driver/trip/[token]/` holds `progress` and `help`. [VERIFIED: `ls`] The order of `progress` is the template:

```ts
// app/api/driver/trip/[token]/progress/route.ts:41-53 (verbatim)
  const tooBig = enforceMaxBody(request, 10000)
  if (tooBig) return tooBig

  const { allowed } = await checkRateLimit('/api/driver/trip/progress', getClientIp(request))
  if (!allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const { token } = await params
  const parsedToken = z.string().uuid().safeParse(token)
  if (!parsedToken.success) {
    return NextResponse.json({ error: 'invalid_token' }, { status: 400 })
  }
```

Its header comment states the rule that keeps the position out of it: "It imports no GNet client and no Chatwoot/EspoCRM module. The path stays under /api/driver/trip (CSRF prefix in middleware.ts) and keeps the literal rate-limit key below." (lines 25-26). `tests/driver-trip-progress.test.ts:264-265` enforces it on the source of the route and line 284 on `lib/driver-trip-step.ts`: `expect(routeSrc).not.toMatch(/from\s+['"][^'"]*(gnet-client|chatwoot|espocrm)[^'"]*['"]/i)`. The new route is a separate file, so both stay true. The new module should still not be named `gnet-client*`, to keep that regular expression meaningful.

**The limiter.** The key is the literal path and the limit comes from one table:

```ts
// lib/rate-limit.ts:44-46 (verbatim)
  '/api/driver/respond':         10, // SEC-02: prevent token oracle enumeration
  '/api/driver/trip/progress':   20, // DTRIP-08: driver taps through up to 5 states, higher than respond's 10
  '/api/driver/trip/help':       10, // Phase 87 UAT gap 3: Help chat opens, a few per trip; token-gated identity mint
```

The Upstash key is `` `prestigo:rl:${pathname}:${ip}` `` (line 219), the window 60 seconds (line 88), and the default is fail-open: when Upstash does not answer, an in-memory counter per instance is used (lines 204-236). Adding a key is one line: `'/api/driver/trip/position': 30`. Thirty per minute leaves room for two positions a minute, the state reports, the extra sends on "visible again" and "online", and a second driver behind the same address. Fail-open is right here: the 10-second floor in SQL is the real control, and a limiter outage must not stop positions.

**The new route, in order.**

1. `enforceMaxBody(request, 1000)`. A position body is about 80 bytes.
2. Switch off → `200 {status: 'unavailable'}`. Before the limiter: with the switch off the route costs no Upstash command and no database call.
3. `checkRateLimit('/api/driver/trip/position', getClientIp(request))` → `429 {error: 'Too many requests'}`.
4. Token is a uuid → else `400 {error: 'invalid_token'}`.
5. `request.json()` → else `400 {error: 'Invalid JSON'}`; strict zod union → else `400 {error: 'Invalid payload'}` (D-16: a bad body is refused).
6. `rpc('driver_position_report', ...)` under a 2-second budget.
7. Map the answer; on `accepted` schedule the relay with `after()` and answer.

**The body (D-16).** A strict union of two shapes, nothing else:

- `{ lat, lng, accuracy, ageMs }` — `lat` finite in -90..90 and not 0; `lng` finite in -180..180 and not 0; `accuracy` finite, 0..1000 metres ("coarser than 1 km"); `ageMs` an integer 0..60000 ("older than 60 s").
- `{ state: 'denied' | 'unavailable' }` (D-28).

`JSON.parse('1e999')` gives `Infinity`, so "finite" must be an explicit check [ASSUMED: whether zod 4's `z.number()` refuses `Infinity` on its own; an explicit `Number.isFinite` refine removes the question]. `parseStopGeo` is not reused: it turns a bad position into `null` (`lib/stop-marks.ts:56-64`), and here a bad body is refused.

**Answer codes (D-18).**

| Outcome | HTTP | Body | What the phone does |
|---------|------|------|---------------------|
| `accepted`, `noted` | 200 | `{status: 'accepted'}` | Keep going |
| `wait` (EN_ROUTE pending, paced), a lock timeout, a budget timeout | 200 | `{status: 'wait'}` | Keep going |
| `closed` | 200 | `{status: 'closed'}` | Stop sharing for this trip |
| Switch off; function not found (`PGRST202`, `42883`) | 200 | `{status: 'unavailable'}` | Stop asking for this page load |
| `refused not_driver`, token not a uuid | 400 | `{error: 'invalid_token'}` | Stop; the screen's own refresh shows the ended view |
| Bad body, `bad_kind` | 400 | `{error: 'Invalid payload'}` | Stop (a bug, not a state) |
| Rate limited | 429 | `{error: 'Too many requests'}` | Skip this send |
| Any other database error | 500 | `{error: 'update_failed'}` | Skip this send |

The four normal outcomes answer 200 because they are states of the protocol, not errors; a 409 or 503 every 30 seconds would fill the error views of the host. No answer ever carries a coordinate, an id or GNet's text (D-17). An unknown token and a replaced driver both answer `invalid_token`, as `progress` does (`progress/route.ts:71-73`).

### Pattern 4: The phone (D-02..D-09)

**Where the screen lives.** `app/(internal)/driver/trip/[token]/TripScreen.tsx` is a client component (`'use client'`, line 1). Its server loader `TripScreenForToken.tsx` is "the single loader of the trip screen. The token page and the driver cabinet both render it" (lines 145-146). The cabinet page renders it with the token: `return <TripScreenForToken token={ride.tripToken} backHref="/driver/rides" showDriverFee />` (`app/(internal)/driver/(cabinet)/rides/[assignmentId]/page.tsx:37`). One hook in `TripScreen` therefore covers both (D-02).

The loader passes optional props only when they have a value, so that the token page keeps its exact props (lines 326-332: `{...(cash ? { cash } : {})}` and so on). The new prop follows that form: `{...(positionSharing ? { positionSharing: true } : {})}`, where `positionSharing = booking.booking_source === 'gnet' && isGnetPositionEnabled()`. The loader already selects `booking_source` and `status` (`TRIP_SELECT`, lines 102-111) and computes `isPartner` (line 311), so it adds no read. On a site or manual booking the prop is absent, the hook is never mounted, and nothing asks for the position (D-05, D-33).

The screen learns the status from the server view only: `view.status` (`TripScreen.tsx:39-44`), re-rendered every 30 seconds while visible, on "visible again" and on "online" (`REFRESH_MS = 30_000`, line 109; the loop, lines 305-330). A step answer triggers `router.refresh()`. The hook is active while `positionSharing` is set and `view.status` is `en_route` or `on_location`; it stops when the status leaves those two, when the route answers `closed` or `unavailable`, or on `invalid_token` (D-06). A `closed` answer latches until the status leaves the window, so a status moved back and forth can start a new attempt, which the server then answers on its own facts.

**The existing geolocation use.** Stop marks ask with `navigator.geolocation.getCurrentPosition(ok, fail, { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 })` under a hard cap of 12 seconds, because "The browser clock for the 8 s `timeout` starts only after the permission prompt is answered" (`StopMarks.tsx:17-19, 127-151`). The permission is probed with a guarded `navigator.permissions.query({ name: 'geolocation' })` "because Safari and older browsers lack the query or reject the name" (lines 168-194). The help text is `LOCATION_OFF` (lines 23-24). The header that allows it:

```ts
// next.config.ts:209-215 (verbatim)
      {
        source: "/driver/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
        ],
      },
```

`tests/next-config-headers.test.ts:162` pins `'camera=(), microphone=(), geolocation=(self)'` for the driver pages. Do not edit the header.

**`watchPosition`: what is specified.**

- Syntax `watchPosition(success, error, options)`; it returns "An integer ID that identifies the registered handler", passed to `clearWatch()`. "This feature is available only in secure contexts (HTTPS)" and "may be blocked by the `geolocation` `Permissions-Policy`, and also requires that explicit permission be granted by the user. If required, the user will be prompted when this method is called." [CITED: developer.mozilla.org/en-US/docs/Web/API/Geolocation/watchPosition]
- Options: `maximumAge` "Default: `0`"; `timeout` default Infinity; `enableHighAccuracy` "can result in slower response times or increased power consumption (with a GPS chip on a mobile device for example) ... Default: `false`." [CITED: developer.mozilla.org/en-US/docs/Web/API/Geolocation/getCurrentPosition]
- Hidden pages: "If document's visibility state is "hidden", wait for the following page visibility change steps to run" and "Position updates are exclusively for fully-active visible documents". The time spent waiting for the document to become visible is excluded from the timeout. After a fix the algorithm goes "back to the previous step and again wait for a significant change of geographic position". [CITED: w3.org/TR/geolocation/ — W3C Candidate Recommendation Draft]
- Error codes: `PERMISSION_DENIED` (1), `POSITION_UNAVAILABLE` (2), `TIMEOUT` (3). [CITED: same specification]

Recommended options for the watch: `{ enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 }`. For the one-shot refresh: the options of the stop marks, with the same hard cap.

**Known behaviour when the page is hidden or the screen locks.**

| Platform | What is known | Confidence |
|----------|---------------|------------|
| Any conforming browser | No position update reaches a hidden page (the specification above) | HIGH [CITED: w3.org/TR/geolocation/] |
| iOS Safari and the installed iOS app | "keep running websites in background while the screen is turned off is not something WebKit supports on iOS" (WebKit engineer, bug "Add a mechanism to provide geolocation information in background", closed LATER in November 2025) | MEDIUM [CITED: bugs.webkit.org/show_bug.cgi?id=193946] |
| Android Chrome | Reports say the watch stops when the tab is not the current one or the app is in the background; no official page was found this session | LOW [ASSUMED] |
| iOS installed app: is the permission asked again at each start, is it separate from Safari's | Not established this session. Developer forum posts report prompts that appear in the wrong place and a denied state in installed apps on some versions | LOW [ASSUMED] — deploy-day check, as 98 A8 |
| Battery use of a high-accuracy watch for 30 to 60 minutes | Not measured | LOW [ASSUMED] — deploy-day note |

This is exactly what D-03 delivers: positions while the screen is visible, a pause when the driver has Waze or Google Maps in front. `NavigateChooser.tsx:145, 156` opens `googleMapsDirectionsUrl(target)` and `wazeNavigationUrl(target)` as links, which puts another app in front.

**Screen Wake Lock.**

- "The Screen Wake Lock API prevents the screen from turning off, dimming or locking." "Only active documents can acquire screen wake locks and previously acquired locks are automatically released when document becomes inactive." A request "may be rejected for a number of reasons, including system settings (such as power save mode or low battery level) or if the document is not active or visible." [CITED: developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API]
- `request()` rejects with `NotAllowedError` when "Use of this feature is blocked by a Permissions Policy", "The document is not fully active", "The document's visibility state is `hidden`", or "The User Agent could not acquire platform's wake lock. For example, this might happen if the device is low on battery." No user gesture is listed as a requirement. [CITED: developer.mozilla.org/en-US/docs/Web/API/WakeLock/request]
- "Access to the API is gated by the Permissions-Policy directive `screen-wake-lock`"; its default allowlist is `self`. [CITED: Screen_Wake_Lock_API page] The driver header does not list the directive, so the default applies and the page's own origin may use it.
- Support: "Baseline 2025 — Newly available. Since March 2025, this feature works across the latest devices and browser versions." [CITED: same page] In the installed iOS app it works from iOS 18.4: "Fixed Wake Lock API for Home Screen Web Apps." (Safari 18.4, released March 31, 2025). [CITED: developer.apple.com/documentation/safari-release-notes/safari-18_4-release-notes] Before that version the request fails or does nothing in the installed app; D-03 already says nothing breaks then.
- It must be asked for again after every return, the way MDN shows:

  ```js
  // Source: developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API
  document.addEventListener("visibilitychange", async () => {
    if (wakeLock !== null && document.visibilityState === "visible") {
      wakeLock = await navigator.wakeLock.request("screen");
    }
  });
  ```

**What the service worker can and cannot do.** `public/driver/sw.js` "shows a notification for every push and handles the tap. It loads no other script, runs no dynamic code and has no network interception" (lines 3-4). A service worker has no access to the Geolocation API [ASSUMED: the API is exposed on `Navigator` of a window only], and the specification gives updates to visible documents only. The worker stays as it is (D-03).

**The hook, prescribed behaviour.**

- States (D-07): `idle`, `starting`, `sharing`, `denied`, `unavailable`, `paused`, `offline`, `stopped`.
- Start: `watchPosition`; keep only the newest sample `{lat, lng, accuracy, at: Date.now()}` in a ref; request the wake lock; never keep a list (D-04).
- Send loop: every 30 seconds plus a random 0 to 3 seconds; at once on the first fix, on `visibilitychange` to visible and on `online`. One request in flight at a time; a tick that finds one in flight is skipped. Each request has its own `AbortController` and a 10-second cap. `ageMs = Date.now() - sample.at` on the phone's own clock.
- Fresh fix: when the newest sample is older than 20 seconds at send time, take one `getCurrentPosition` with `maximumAge: 0` first and send what it returns (Pitfall 2).
- Hidden: stop the send loop; keep or clear the watch (the browser delivers nothing either way); on return show `paused` until the next position goes out, ask for the wake lock again, send at once.
- Errors: code 1 → `denied`, report `{state: 'denied'}` once per change; codes 2 and 3 → `unavailable` after two in a row, report once; a failed fetch → `offline`, no report possible.
- Stop: `clearWatch`, release the wake lock, drop the sample (D-06).
- Unmount: the same cleanup.
- The hook never touches the step state, the banner of the steps or `router.refresh()` except on `invalid_token` (D-08).

**Unit tests with a mocked geolocation can prove:** the watch starts only with the prop and inside the window and never on a non-GNet trip; the first fix is sent at once; the 30-second pace with fake timers; one request in flight; `ageMs` and the strict body; the fresh fix when the sample is old; no send while hidden and the `paused` state on return; the wake lock is requested, re-requested after a return and released on stop, and a rejected or missing `navigator.wakeLock` breaks nothing; each error code leads to its state and its one report; `closed`, `unavailable` and `invalid_token` stop the hook; cleanup on unmount; the status line shows no coordinate; a step request is never delayed by a pending position request. The existing pattern is `Object.defineProperty(navigator, 'geolocation', { value: {...}, configurable: true })` and `vi.stubGlobal('fetch', fetchMock)` (`tests/stop-marks-ui.test.tsx:38-69`).

**Deploy-day phone checks (cannot be proven here):** the permission prompt appears after "On my way" and on opening a trip already inside the window, in iOS Safari, in the installed iOS app and in Android Chrome; what the status line shows after Location was refused and how the driver gets back; the screen stays awake while sharing; positions stop when another app is in front and resume on return; the installed iOS app on the owner's iOS version; one real position accepted by GNet and readable through the read-back; battery after a 30-minute approach.

### Pattern 5: Relay inside the request (D-19, D-24)

**Function duration.** No `maxDuration` is set for the driver trip routes; fourteen other routes set one, the smallest being 10 seconds. [VERIFIED: `grep -rn "maxDuration" app lib`: `app/api/chatwoot/dashboard-app/route.ts:25`, `app/api/webhooks/chatwoot/route.ts:17`, `app/api/integrations/kick/route.ts:11` hold `export const maxDuration = 10`] `vercel.json` sets the region `dub1` and five daily crons and no function settings. [VERIFIED: `vercel.json`] With fluid compute the platform default is "Hobby: 300s default and maximum. Pro and Enterprise: 300s default, 800s maximum"; past the limit "a 504 error code (`FUNCTION_INVOCATION_TIMEOUT`) is returned". [CITED: vercel.com/docs/functions/limitations] The plan of the project and whether fluid compute is on were not read this session [ASSUMED: either way the default is at least 10 seconds]. Set `export const maxDuration = 15` in the new route: above the 8-second relay deadline plus the two database budgets, far below any plan limit.

**`after()` on this project.** Twenty-nine files use it. The closest model is the exchange writer: `after(() => withinBudget(async () => { ... }))` inside a `try` whose `catch` logs a code (`lib/gnet-exchange-writer.ts:109-124`). The Farm In route, the step module (`lib/driver-trip-step.ts:185`) and the status service use it the same way. `after` "will run for the platform's default or configured max duration of your route", "is best-effort: the callback runs in the same process as the request, isn't retried, and stops if the request reaches its `maxDuration` or the server stops", and on serverless hosts relies on `waitUntil`, "which extends the lifetime of a serverless invocation until all promises passed to `waitUntil` have settled". [CITED: nextjs.org/docs/app/api-reference/functions/after] A lost callback loses one position; the next one replaces it, which is D-19.

Route tests replace `after`: `vi.mock('next/server', async () => { const actual = await vi.importActual(...); return { ...actual, after: (fn) => { void fn } } })` (`tests/driver-trip-progress.test.ts:26-29`). The position route test needs a variant that keeps the callback and runs it, so the relay can be asserted.

**The 2-second bound.** `withinBudget` races the write against a timer, resolves both sides to a code or null, logs one line at most and never rejects (`lib/gnet-exchange-writer.ts:79-93`, `WRITE_BUDGET_MS = 2_000`, line 29). Use the same shape three times: the report call (2 s), the relay (8 s), the result call (2 s). It is not exported; copy it into the position module or export it.

**Failure isolation.**

- The phone's position request is separate from every step request (D-08) and is answered before GNet is called. A GNet outage costs the driver nothing: his screen sees `accepted` after one database call.
- In the callback, a GNet timeout ends after 3 seconds, a failed renewal after the 8-second deadline. Nothing is retried, so an outage cannot build a queue.
- The status push shares only the token cache. The cool-down of Pattern 1 keeps a refused token from turning into a login storm.
- A database that answers slowly costs each position at most 2 seconds of waiting and one skipped send. The step route is a different function invocation.

**The account slot (D-24).** The documentation does not give the scope of "one request per second" (OPEN 2). Its wording addresses the sender, and the batch call is offered "when one process reports for many active reservations", which reads as a limit per caller. Build the slot now: before the call, one Upstash `SET prestigo:gnet:position:slot 1 NX PX 1000` through a helper of the shape of `upstashSet` (`lib/gnet-token.ts:58-74`); `nil` means the slot is taken and the position is dropped with the code `slot_busy`; no Upstash configured or an Upstash error means go on (fail-open). The phone's random 0 to 3 seconds on each interval keeps two trips from staying in step and losing the slot every time.

**Budget per position.** "`EVAL`, `EVALSHA`, `EVAL_RO` and `EVALSHA_RO` are billed as one command" plus "one command for every `redis.call` or `redis.pcall` the script runs." [CITED: upstash.com/docs/redis/overall/billing] The limiter's script runs `ZREMRANGEBYSCORE`, `ZCARD`, `ZADD` (when admitted) and `PEXPIRE` (`lib/rate-limit.ts:108-122`), so one admitted check is 5 billed commands.

| Per accepted position | Count |
|-----------------------|-------|
| Function invocations | 1 |
| Upstash billed commands | 5 (limiter) + 1 (token read, `lib/gnet-token.ts:204`) + 1 (slot) = 7 |
| Database calls | 2 (report, result); 3 for the two positions that write a log row |
| Calls to GNet | 1 |

One position every 30 seconds for an hour is about 120 positions: about 120 invocations, 840 Upstash commands, 240 database calls and 120 calls to GNet per partner trip. The Upstash Free plan allows "500K" commands a month; pay-as-you-go is "$0.20 per 100K commands". [CITED: upstash.com/pricing/redis] Which plan the project is on and how much it uses today were not read (OPEN 6, owner). At five partner trips a day the feed adds about 126,000 commands a month.

### Pattern 6: What dispatch sees (D-30, D-31)

**Where the booking view and the board read today.** Both get their rows from the admin list API, which enriches them in one chain: `bookings = await attachTripVehicles(await attachReservationContent(await attachGnetInfo(await attachStops(rpcRows))))` (`app/api/admin/bookings/route.ts:356`; the dispatch route has the same chain at `app/api/admin/bookings/dispatch/route.ts:107`). `attachGnetInfo` adds `gnet` to every GNet row from three reads: the snapshot with `GNET_INFO_SELECT`, the ledger rows and the partner events (`lib/gnet-booking-info.ts:76-80, 126`). The booking view's GNet delivery block is `components/admin/gnet/GnetPushBlock.tsx`, the chips are `GnetPushMarker.tsx`, and the board card lists its GNet markers at `components/admin/dispatch/BoardCard.tsx:272-330`. The assignment facts of the list come from `attachTripVehicles`, whose select is `ASSIGNMENT_SELECT` (`lib/fleet-vehicle.ts:14`).

**The rule for columns that are not live yet.** A select that names a column the database does not have fails as a whole. Phase 100 therefore read each new flag "by its own one-column select" that "never rides in a select that something else depends on" (`lib/gnet-test-flag-read.ts:5-7`), and the list route retries when the function does not know a new argument yet (`app/api/admin/bookings/route.ts:323-327`). For this phase:

- **Do not add a `gps_*` column to `GNET_INFO_SELECT`, to `ASSIGNMENT_SELECT`, to `TRIP_SELECT` or to any other existing select.** Before 123 is applied each of them would fail and take the list, the vehicles or the trip screen with it.
- Add a fourth enrichment, `attachGnetPosition`, with its own select on `driver_assignments` (`booking_id, driver_id, status, released_at, created_at` and the nine `gps_*` columns), only for rows with `booking_source === 'gnet'`, a driver, and a status of `en_route` or `on_location`. On most list loads no row qualifies and no query is made. On any error the rows come back unchanged and the log carries a code (`42703` before the apply). The current assignment is chosen with `pickCurrentAssignment` (`lib/fleet.ts:178-190`).
- The result is an optional `position` beside `push` and `partner_changes` in `AdminBookingGnet` (`lib/gnet-booking-info.ts:19-47`), "optional so rows and fixtures without it keep compiling".

**"No position for two minutes" without a scheduler.** A pure function decides at read time from facts that are already on the row or in the ledger rows `attachGnetInfo` has read:

| State (D-30) | When |
|--------------|------|
| `off` | The switch is off; the line says so or is hidden, the board shows nothing |
| `not_started` | Status before `en_route` |
| `waiting` | Status `en_route` or `on_location`, EN_ROUTE not delivered in the ledger |
| `ended` | A later code planned, the exchange closed, or a status after `on_location` |
| `not_shared` | Window open, `gps_phone_state` is `denied` or `unavailable`, and that report is newer than the last delivery |
| `arriving` | Window open and `gps_last_delivered_at` is at most 120 seconds old; shows the time and `gps_delivered_count` |
| `none` | Window open and nothing delivered for more than 120 seconds; minutes = floor((now − the later of `gps_last_delivered_at` and EN_ROUTE's `delivered_at`) / 60 s). When `gps_last_error_at` is newer than the last delivery the line adds the code, for example "GNet refused (http_403)" |
| `unknown` | The read failed; the line says it could not be read, never "none" |

The clock is the server's at read time, so an admin computer with a wrong clock changes nothing. The list and the board re-read every 30 seconds while visible (`ADMIN_POLL_MS = 30_000`, `components/admin/useVisiblePoll.ts:5`), which keeps the minutes current. Counting from EN_ROUTE's `delivered_at` gives the phone its first two minutes before the board shows a marker. The board marker (D-31) is shown for `none` and `not_shared` only.

### Pattern 7: Two masked log rows per assignment (D-29)

**The writer and its rules.** `lib/gnet-exchange-writer.ts` is "the server half of the GNet exchange log"; it "owns its after(), its service client and its try/catch"; a write "is given up after WRITE_BUDGET_MS, nothing here throws into the caller, and a lost row is accepted" (lines 2-9). A static scan allows the name of the log table in code in that file only: `MAY_NAME = { 'lib/gnet-exchange-writer.ts': ['gnet_exchange_log'] }` over the pinned names `['gnet_exchange_log', '/api/admin/gnet/exchange-log', '/gnet-evidence']` (`tests/driver-trip-test-mark.test.tsx:360-366`). The same test allows driver code to reach the writer through imports and forbids the read side (`FORBIDDEN_IN_CLOSURE`, line 317). So:

- The insert must be a new export of the writer, for example `recordPositionExchange({ bookingId, transactionId, startedAt, httpStatus, ok, answerText })`, awaited inside the relay callback under `withinBudget` (the relay already runs in `after()`, like `recordOutboundExchanges`, lines 126-147).
- The route and `lib/gnet-position.ts` import the writer and never name the table.

**The row.** The table accepts any kind that fits its pattern: `kind text NOT NULL CHECK (kind ~ '^[a-z_]{1,40}$')` (`107_gnet_fleet_exchange_log.sql:83`). Direction `'out'`, kind `'position_push'`, `http_status`, `success`, `message` (at most 1000 characters, line 86). The size CHECKs of migration 122 allow 131072 bytes of the text form of each body (`122_gnet_purge_exchange_log.sql:49, 70`) and the writer's own cap is `EXCHANGE_BODY_MAX_BYTES = 64_000` (`lib/gnet-exchange-log.ts:359`); a position row is far below both.

- **Request body: built from scratch, never from the wire body.** `{ transactionId, latitude: REDACTED_MARKER, longitude: REDACTED_MARKER, locationDateTime }`, where `REDACTED_MARKER = '[redacted]'` (`lib/gnet-exchange-log.ts:47`) is the log's fixed marker of D-29. A builder that does not take the coordinates as arguments cannot store them.
- **Answer body: a keep-list.** GNet's answer is `{"status":"OK"}` or `{"error":"..."}`. Keep `status` when it is a code value and `error` as cleaned, cut text; replace anything else with `NOT_STORED_MARKER` (line 48). This is the strict scrub's idea (`scrubUnlinkedBody`, lines 341-349: "A value stays only when its path is listed and the value has the shape of that path") with a two-key table. Pass the answer through the token filter and `redactCredentials` first, as `buildOutboundRow` does.
- **Message: our own words only**, the form of `buildOutboundRow` line 549: for example `POSITION OK` or `POSITION Failed`.
- **An erased booking:** the writer asks at write time (`isErasedBooking`, lines 55-67). A position row holds nothing personal after the masking, so the same scrub option can simply be applied.

**Kinds.** `OUTBOUND_EXCHANGE_KINDS = ['status_push', 'status_update']` and `EXCHANGE_KIND_LABELS` are pinned by `tests/gnet-exchange-log.test.ts:84` and `:96`. Add `'position_push'` with the label "Driver position" and update those two assertions in the same plan. A stored kind without a label would also be readable ("shown as stored, with "_" read as a space", `exchangeKindLabel`, lines 34-39), but `ExchangeLogInsert.kind` is typed `ExchangeKind` (line 437).

**"First accepted" and "first refused" without a new table.** `driver_position_result` reads the row under its lock and answers `first_delivered` (the first-delivered stamp was empty before this call) and `first_refused` (a 4xx and the first-refused stamp was empty). The relay writes a log row only when one of the two is true. Per assignment that is at most two rows; a reassigned driver has a new assignment and can add two more, which is what D-29 says ("per assignment"). A lost log write is not repeated: the stamp is set, the row is gone, and D-21 of Phase 100 accepts a lost row.

The booking view finds the rows by itself: the evidence reader lists exchanges "by booking id or by the booking's transaction id" (100 D-22), and the purge and the erasure already cover the table.

### Pattern 8: The feature switch (D-25)

How switches exist in the repo today:

| Form | Example | Read cost | Who flips it |
|------|---------|-----------|--------------|
| A column of `pricing_globals` | `card_flow_mode` with the three modes `off`, `canary` and `on`, read only by `getPaymentSettings`, "Fail closed: any read problem, a missing value or an unknown mode means pay-now for everybody" (`lib/payments/config.ts:1-8, 60-75`) — the PAYF-05 flag of Phase 88 | One database read per use | The office, in the admin |
| An optional environment setting | `GOOGLE_CALENDAR_TEST_ID` of Phase 100 (`100-OWNER-ACTIONS.md` section 4, step 3: "set `GOOGLE_CALENDAR_TEST_ID` in Vercel Production and redeploy. The Vercel setting needs you.") | None | The owner, in Vercel, then a redeploy |
| `GNET_*` settings with defaults | `GNET_API_URL`, `GNET_AUTH_URL`, `GNET_CORE_TOKEN_URL` (`lib/gnet-client.ts:44`, `lib/gnet-token.ts:91, 135`) | None | The owner |

**Recommendation: an environment setting, off unless it is exactly `on`.** Suggested name `GNET_POSITION_SHARING` [ASSUMED name], read by one server-only helper `isGnetPositionEnabled()` in `lib/gnet-position.ts`, cleaned like the other `GNET_*` values (`.replace(/\\n$/, '').trim()`). Reasons: it costs no read per position or per render; "off by default" is the absence of the setting; it needs no admin screen and no migration; the page and the route read the same helper. Turning it on is an owner action in Vercel followed by a redeploy of about 90 seconds, which fits a deploy-day switch. Turning it off again is the same step, "without a code change" as D-25 asks. If the owner later wants to flip it without a redeploy, a `pricing_globals` column read inside `driver_position_report` adds no call on the route and one tolerant read on the page.

The route has a second, independent "not available": the function is missing (`PGRST202` or `42883`, the codes `app/api/admin/bookings/route.ts:327` already treats this way). With the switch off the function is never called, so deployed code cannot break before 123 is live (D-35).

### Pattern 9: Test reservations and other bookings (D-32, D-33)

- A test reservation needs no branch anywhere. The gate reads no `is_test`; the test flag "changes nothing GNet sees" (100 D-04). The assignment rule of migration 121 already guarantees that a test trip has a test driver (`driver_assignments_test_rule`, `121_gnet_test_flag.sql:416-449`). A static check like the one Phase 100 has for the push client is worth one line: `lib/gnet-position.ts` and the route never read `is_test`.
- The trip sheet already marks a test trip (`TripScreenForToken.tsx:296`); the position line needs no extra mark.
- The smoke must create a driver and a booking that are both not test, or the 121 trigger refuses its assignment (the 116 and 117 smokes do the same).
- The two log rows of a test reservation are removed by the purge with the rest of its exchange rows (`gnet_exchange_log` is on the purge lists).
- A site or manual booking: the prop is absent, the hook is not mounted, and the gate answers `closed` (`not_gnet`) if anybody posts by hand. Stop marks are untouched: no file of theirs changes (D-33).

### Anti-Patterns to Avoid

- **A position variant of the `progress` route.** It would spend the 20-per-minute limit of the step taps and break the "imports no GNet client" rule the test enforces.
- **Adding a `gps_*` column to an existing select.** One undefined column fails the whole select before the apply.
- **Locking the booking row for every position.** It queues positions behind status changes and status changes behind positions.
- **Renewing the token on every 401.** See Pitfall 1.
- **Comparing the phone's clock with the server's.** See Pitfall 3.
- **Storing or logging the wire body.** The log row is built from a keep-list; log lines carry codes.
- **A queue, an outbox row, a retry later.** D-19 and D-23: a position is worthless after a minute and GNet keeps only the latest.
- **Sending `status`, or the pair `griddid` + `internalBookingId`.** Unknown effect for the first (OPEN 3); a documented 403 risk for the second.
- **A `watchPosition` that keeps running after the window closed, or a list of samples.** D-06: after the stop the screen holds no position.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| GNet token and its cache | A second login or cache for the location host | `getGnetToken()` | One token, one cache key, one place that knows the two logins |
| Per-IP limit | A counter in the route | `checkRateLimit` with a new key | Sliding window, Upstash with fallback, tested |
| A write that must not delay anything | Bare `await` in the callback | The `withinBudget` race | Never rejects, logs one code |
| Work after the answer | `void promise` | `after()` | The host keeps the invocation alive for it |
| Which assignment is current | A new ordering rule | `pickCurrentAssignment` | The board, the vehicle and the push engine agree through it |
| Log rows | An insert in the route | A new export of `lib/gnet-exchange-writer.ts` and a builder in `lib/gnet-exchange-log.ts` | Redaction, cap, erased-booking check and the static scan |
| SQL proof | A local database | Text tests with `tests/helpers/latest-migration.ts` plus a rolled-back smoke | The only route executors have |
| Owner-run call to GNet | A Node script that reads env files | A bash script in the style of `scripts/gnet-farmin-latency-check.sh` | Hidden prompts, secrets on standard input, a text test |
| Admin refresh | A timer in the new line | The list's own 30-second poll | "None for N minutes" is computed on each read |

**Key insight:** every hard part of this phase (identity, the closed exchange, token handling, bounded side effects, redaction) already has one tested owner in the repo. The phase adds a thin path through them; anything it re-implements is a second place for a rule to drift.

## Common Pitfalls

### Pitfall 1: A refused token becomes a login storm and takes the status push down
**What goes wrong:** the location service answers 401 for every position; each position forces a new login; Core refuses further logins; an hour later the status push cannot renew its token and certification-critical statuses stop.
**Why it happens:** D-19 says "on a 401 the token is renewed once and the send repeated". `getGnetToken(true)` makes two login requests (`lib/gnet-token.ts:177-181`). Core answers 429 after "More than 10 attempts for the same username from the same client IP address in 15 minutes" and "counts every attempt toward the 429 limit, including successful ones". [CITED: docs.grdd.dev/connect-api/get-token.md] The token cache is shared and lives 3500 seconds (`lib/gnet-token.ts:8`).
**How to avoid:** renew only when `renew_allowed` is true (no `http_401` recorded for this assignment in the last 15 minutes); the first real call is the owner's script with one login; the feature ships switched off.
**Warning signs:** `gps_last_error = 'http_401'` on an assignment; `[gnet-token] token refreshed` lines every 30 seconds.

### Pitfall 2: A parked car goes silent
**What goes wrong:** the driver waits at the pickup; no new fix arrives; after 60 seconds every send is refused as stale or not sent; GNet's position expires.
**Why it happens:** after a fix the specification waits for "a significant change of geographic position". [CITED: w3.org/TR/geolocation/]
**How to avoid:** at send time, when the newest sample is older than 20 seconds, take one `getCurrentPosition({ maximumAge: 0 })` and send that.
**Warning signs:** "none for N minutes" on the board while the driver's line says "Sharing".

### Pitfall 3: A phone with a wrong clock is refused for ever
**What goes wrong:** every fix of one driver is "too old" or "from the future".
**Why it happens:** an absolute fix time from the phone is compared with the server clock.
**How to avoid:** the body carries `ageMs`, computed on the phone from two readings of its own clock; the server checks 0..60000 and stamps its own time (D-22).
**Warning signs:** one driver with only `400 Invalid payload` answers.

### Pitfall 4: A new column in an existing select breaks deployed code
**What goes wrong:** the bookings list, the vehicles or the trip screen fail until 123 is applied.
**How to avoid:** the nine columns are read only by `attachGnetPosition`'s own select and written only by the two functions. A text test should assert that `GNET_INFO_SELECT`, `ASSIGNMENT_SELECT` and `TRIP_SELECT` hold no `gps_`.

### Pitfall 5: The migration trips the purge guard
**What goes wrong:** `tests/migration-122.test.ts` fails with "creates a booking reference the purge does not know".
**Why it happens:** its detector reads every `ALTER TABLE ... ADD` from migration 116 on and reports a column matching `/(^|_)booking_ids?$/` or a `REFERENCES` to `bookings`, `gnet_bookings` or `driver_assignments` (lines 721-750, 821-880).
**How to avoid:** plain `gps_*` columns, no foreign key, no new table (D-34).

### Pitfall 6: Position traffic uses up the Upstash quota
**What goes wrong:** the monthly command limit is reached; routes that fail closed (admin login, driver sign-in codes) deny everybody.
**Why it happens:** 7 billed commands per position, about 840 per trip; `checkRateLimit(..., { failClosed: true })` answers `allowed: false` when Upstash does not answer (`lib/rate-limit.ts:230-232`).
**How to avoid:** the owner reads the plan and this month's usage in the Upstash console before the switch goes on (owner actions); the switch check sits before the limiter; the slot is one plain command, not a second limiter script.

### Pitfall 7: A booking with two GNet rows
**What goes wrong:** the gate reads one row and sends to the wrong transaction, or misses a closed exchange.
**Why it happens:** `gnet_bookings.booking_id` has no unique constraint.
**How to avoid:** count the rows; anything but one answers `closed`.

### Pitfall 8: The smoke cannot let time pass
**What goes wrong:** a smoke step that "waits ten seconds" never passes, or a step that compares times always passes.
**Why it happens:** the smoke is one transaction and `now()` is constant in it.
**How to avoid:** prove the floor by a second call (always paced) and the release by back-dating `gps_last_received_at` by hand; never order by a time.

### Pitfall 9: A re-created or new definer function is callable by everyone
**What goes wrong:** `anon` can call `driver_position_report` through the REST interface with a guessed token.
**How to avoid:** `REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated` and `GRANT ... TO service_role` after each `CREATE`, and a text test for both lines, as every migration since 111 has.

### Pitfall 10: The log table named outside the writer
**What goes wrong:** `tests/driver-trip-test-mark.test.tsx` fails because a driver-reachable file holds `gnet_exchange_log` in code.
**How to avoid:** the insert lives in `lib/gnet-exchange-writer.ts`; the route and the position module call its export.

### Pitfall 11: Pinned lists of the exchange log
**What goes wrong:** `tests/gnet-exchange-log.test.ts:84` and `:96` go red when the kind is added.
**How to avoid:** the plan that adds `position_push` names both assertions.

### Pitfall 12: The wake lock is asked for once
**What goes wrong:** after the driver returns from Waze the screen dims and locks, the page is hidden, positions stop.
**Why it happens:** "previously acquired locks are automatically released when document becomes inactive".
**How to avoid:** request again on every `visibilitychange` to visible while sharing; treat a rejection as normal (low battery, power saving, an old iOS version).

### Pitfall 13: Either coordinate equal to 0
**What goes wrong:** GNet answers 400 and the first refusal is logged for a position that looked valid.
**How to avoid:** refuse `lat === 0` or `lng === 0` in the body schema.

### Pitfall 14: `locationDateTime` without a zone
**What goes wrong:** GNet reads the time in its server's zone; the position looks hours old or from the future.
**How to avoid:** always send the `Z` form of the agent guide.

### Pitfall 15: A position accepted just before the window closes
**What goes wrong:** one position reaches GNet a few seconds after PASSENGER_ON_BOARD was planned.
**Why it happens:** the gate takes no booking lock (on purpose) and the relay runs after the answer.
**How to avoid:** keep the GNet timeout at 3 seconds and the deadline at 8; the phone stops at once on the answer to its own step (D-06). Accept the rest (D-13).

### Pitfall 16: Two trips in step
**What goes wrong:** two partner trips send in the same second every 30 seconds; one always loses the account slot.
**How to avoid:** a random 0 to 3 seconds on each interval on the phone.

### Pitfall 17: The prompt on a page load without a tap
**What goes wrong:** on opening a trip already inside the window the browser shows no prompt, or the installed iOS app asks again at every start.
**Why it happens:** permission behaviour is the browser's own; the specification sets no rule for it.
**How to avoid:** the status line always shows a state and the Location help; deploy-day check on the three platforms. If one platform needs a tap, a "Share position" button in the status line is a small follow-up.

### Pitfall 18: Applying 123 before 116, 117, 121 and 122
**What goes wrong:** the smoke fails on the missing assignment trigger or on objects of the earlier files.
**How to avoid:** the live-apply plan states the order 116, 117, 121, 122, 123, re-checks the next free number against production and `origin/main` (which holds `112_booking_change_requests.sql` and `120_...` [VERIFIED: `git ls-tree --name-only origin/main supabase/migrations/`]), and runs at a moment with no robot run.

## Code Examples

Shapes only; the planner and the executors write the final text. Every literal value below is quoted from its source file in Pattern 2 or Pattern 3 above.

### The gate (migration 123, shape)
```sql
-- Source: the identity block of supabase/migrations/115_stop_marks.sql:141-151; ledger values of 111:83-91
CREATE OR REPLACE FUNCTION public.driver_position_report(p_trip_token uuid, p_kind text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '1s'
AS $$
DECLARE
  v_assignment uuid; v_booking uuid; v_a_driver uuid; v_a_status text; v_a_released timestamptz;
  v_err text; v_err_at timestamptz;
  v_status text; v_b_driver uuid; v_source text;
  v_rows integer; v_tx text; v_closed boolean; v_n integer;
BEGIN
  -- 1 kind, 2 token, 3 identity (no FOR UPDATE on bookings), 4 source, 5 one open GNet row, 6 status
  ...
  IF EXISTS (
    SELECT 1 FROM public.gnet_status_pushes s
     WHERE s.booking_id = v_booking AND s.kind = 'status' AND s.state <> 'superseded'
       AND s.code NOT IN ('CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION')
  ) THEN
    RETURN jsonb_build_object('status', 'closed', 'reason', 'later_planned');
  END IF;
  -- 8 phone state (denied / unavailable), then:
  IF NOT EXISTS (
    SELECT 1 FROM public.gnet_status_pushes s
     WHERE s.booking_id = v_booking AND s.kind = 'status' AND s.code = 'EN_ROUTE' AND s.state = 'delivered'
  ) THEN
    RETURN jsonb_build_object('status', 'wait', 'reason', 'en_route_pending');
  END IF;

  UPDATE public.driver_assignments a
     SET gps_last_received_at = now(),
         gps_phone_state = 'sharing',
         gps_phone_state_at = CASE WHEN a.gps_phone_state IS DISTINCT FROM 'sharing' THEN now() ELSE a.gps_phone_state_at END
   WHERE a.id = v_assignment
     AND (a.gps_last_received_at IS NULL OR a.gps_last_received_at <= now() - interval '10 seconds');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN
    RETURN jsonb_build_object('status', 'wait', 'reason', 'paced');
  END IF;

  RETURN jsonb_build_object(
    'status', 'accepted', 'reason', NULL,
    'assignment_id', v_assignment, 'booking_id', v_booking, 'transaction_id', v_tx,
    'renew_allowed', NOT (v_err IS NOT DISTINCT FROM 'http_401' AND v_err_at > now() - interval '15 minutes')
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.driver_position_report(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.driver_position_report(uuid, text) TO service_role;
```

### The wire call (shape)
```ts
// Source: the header form of lib/gnet-client.ts:281-284; URL and body of docs.grdd.dev/connect-api/location/save-gps.md
const res = await fetch(`${locationBaseUrl()}/saveGPScache`, {
  method: 'POST',
  headers: { token, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    transactionId,
    latitude: lat,
    longitude: lng,
    locationDateTime: receivedAt.toISOString().slice(0, 19) + 'Z',
  }),
  cache: 'no-store',
  signal: AbortSignal.timeout(3000),
})
```

### The route's tail (shape)
```ts
// Source: order of app/api/driver/trip/[token]/progress/route.ts:41-73; after() use of lib/gnet-exchange-writer.ts:109-124
if (answer.status === 'accepted') {
  const receivedAt = new Date()
  try {
    after(() => relayPosition({ ...answerIds, lat, lng, receivedAt, renewAllowed }))  // bounded, never throws
  } catch {
    console.error('[driver/position] schedule failed')   // a code only
  }
}
return NextResponse.json({ status: 'accepted' })   // no coordinate, no id
```

### The masked log row (shape)
```ts
// Source: REDACTED_MARKER of lib/gnet-exchange-log.ts:47; message form of buildOutboundRow, line 549
request_body: { transactionId, latitude: REDACTED_MARKER, longitude: REDACTED_MARKER, locationDateTime },
response_body: keepStatusAndError(parsedAnswer),   // nothing else is stored
message: `POSITION ${result}`,
kind: 'position_push', direction: 'out',
```

## Owner-run position check (design; do not run it from an agent)

A script in the style of `scripts/gnet-farmin-latency-check.sh`, suggested name `scripts/gnet-position-check.sh`, with a text test in the style of `tests/gnet-farmin-latency-script.test.ts` (reads the file, runs `bash -n`, checks the executable bit) and, like the purge script test, a fake `curl` on the path so that no test reaches a host.

```
Usage:  bash scripts/gnet-position-check.sh <transactionId> [--read-only]
```

1. `set -euo pipefail`; refuse to run without a terminal for the prompts; `curl` required; `jq` or `node` for reading JSON from standard input.
2. The transaction id is an argument (an identifier, not a secret). Accept only `^[A-Za-z0-9-]{8,64}$`, so it can go into a URL path and a JSON body without escaping.
3. Hosts are fixed to `https://core.grdd.net` and `https://location.grdd.net`; the script refuses anything that is not `https://`.
4. `read -rs` for the GNet username and the password (the values of `GNET_UID` and `GNET_PW`, typed, never echoed, never an argument, never an env file).
5. **One** login: `POST https://core.grdd.net/api/token` with `{"uid","pw"}` given to curl on standard input (`--data-binary @-`), the JSON built by `printf`, a shell built-in, so nothing appears in a process list. If the answer has `"mfaRequired": true` the script stops and says the user needs the GATEWAY role or e-mail verification off. On 429 it stops and says to wait 15 minutes. The script never logs in twice.
6. The `legacy` value is kept in a shell variable and reaches curl through `--config -` on standard input (`header = "token: ..."`), never on a command line; it is never printed.
7. Unless `--read-only`: **one** `POST .../saveGPScache` with `{"transactionId": "<id>", "latitude": 50.0755, "longitude": 14.4378, "locationDateTime": "<date -u +%Y-%m-%dT%H:%M:%SZ>"}`. The point is a fixed public place in the centre of Prague, not anybody's position. Print the HTTP status and GNet's body.
8. Wait 4 seconds, then `GET .../GetLocationByTransactionId/<id>/v1` with the same header, up to three times 4 seconds apart. Print the HTTP status, `code`, `timestamp` and whether `lat` and `lon` are non-zero. Do not print the `chauffeur` object (it holds a phone number).
9. Verdicts, one line each: `SAVE_OK` (200 and `"status":"OK"`), `READBACK_OK` (200 and a non-zero position), or the reason: 401 "the location service does not accept this token: question for GNet (role of the login user)"; 403 "this user may not report for this reservation"; 404 "GNet does not know this transaction id"; 400 with GNet's text.
10. Exit 0 only for `SAVE_OK` and `READBACK_OK`.

**When the owner runs it.** After 123 is live and the code is deployed with the switch off:

- **Check A (required).** Take a `gnettest` reservation, bring it to EN_ROUTE with the test driver (the trip screen shares nothing while the switch is off), wait until the booking view shows EN_ROUTE delivered, run the script with its transaction id. `SAVE_OK` and `READBACK_OK` settle OPEN 1, the wire format (OPEN 6 of the documentation list) and the read-back. Only then the switch goes on.
- **Check B (during the first robot run with the switch on).** With the trip open on the owner's phone, run the script with `--read-only` twice, a minute apart: the `timestamp` must move. This proves the whole chain from the phone to GNet without sending anything by hand.
- **Check C (optional, the owner's decision).** One run against a `gnettest` reservation that is already closed, to learn what GNet answers outside the trip (OPEN 5). It sends one position after the end of a test reservation, which is exactly what success criterion 2 forbids for real traffic, so it is a deliberate probe and not part of the procedure.

A 401 or 403 in Check A is a question for GNet, not a defect of the phone side; the feature then stays off and Phase 102 treats FI-17 as the roadmap's cut rule says.

**Questions to add to the unsent e-mail to support@grdd.net.** The e-mail in `99-OWNER-ACTIONS.md` section 1 has four questions and `support_email=later`. [VERIFIED: `99-OWNER-ACTIONS.md:9-38`; `100-OWNER-ACTIONS.md:521-533`] Add, as numbers 5 to 10:

5. What does the robot check FI-17 "GPS during the trip" read, in which statuses and how often, does the position have to change, and what turns the warning into Pass?
6. We plan to report the chauffeur's position from EN_ROUTE until PASSENGER_ON_BOARD. Does FI-17, or do requesters, expect positions until the drop-off?
7. Is the limit of one `saveGPScache` call per second counted per reservation, per login or per company, and what does the service answer when it is exceeded?
8. Our server signs in with the Core login and sends the `legacy` token. Is that token accepted by `saveGPScache` for our reservations when the user does not have the GATEWAY role?
9. Does the optional `status` field of `saveGPScache` change the reservation's status or create a status event, or is it only stored with the position?
10. What does `saveGPScache` answer for a reservation that is not EN_ROUTE yet, is cancelled or is closed?

The addition carries no credential, no price and no passenger data.

## UI facts for the UI-spec step

- Driver screen design rules: `98-UI-SPEC.md` (sizes, tokens). The status line uses the driver tokens seen in `StopMarks.tsx:67-89` (`--driver-fs-label`, `--driver-fs-body`, `--admin-text-muted`, `--admin-text`).
- The line appears only with the prop and inside the window; it shows a state, never a coordinate (D-07). It needs a polite live region for state changes, like the existing `announcement` of the stop marks.
- The dialog sentence of D-09 goes into `ConfirmStepDialog` mode `'step'`, only for the label `'On my way'` on a partner trip with the switch on; the dialog already takes optional lines by prop (`cash`, lines 21-24, rendered at line 181).
- Admin: `BadgeShell` families only (`components/admin/StatusBadge.tsx`), no hex colours (`tests/admin-no-hardcoded-colors.test.ts` scans). The board card's GNet markers are a keyed list (`BoardCard.tsx:272-330`); the new marker joins it. Phase 100 found that short chips wrap badly in the narrow board column (100-RESEARCH Pitfall 14): keep the marker text short ("No position").
- Wording of every line is Claude's discretion; the provisional copy belongs in the owner actions file, as Phase 100 listed its new sentences.

## Sequencing advice for the planner

Executors run one at a time on this worktree. SQL first, then the server, then the phone, then dispatch. The tree stays green after every plan because unit tests mock the database and nothing calls the new function while the switch is off.

| Slot | Content | Depends on |
|------|---------|-----------|
| 01 | Migration 123: nine columns, three CHECKs, `driver_position_report`; `tests/migration-123.test.ts` (header, scope, columns, the gate in order, grants, no existing function re-created, no `gps_` in existing selects) | — |
| 02 | Migration 123: `driver_position_result`; the rolled-back smoke `101-02-smoke-123.sql`; test additions | 01 |
| 03 | `lib/gnet-position.ts`: the switch helper, the body schema, the wire body, the relay with the 401 rule, the slot; `tests/gnet-position.test.ts` against a fetch double | — |
| 04 | Exchange log: kind `position_push`, `buildPositionRow`, `recordPositionExchange`; the two pinned assertions of `tests/gnet-exchange-log.test.ts`; writer tests | 03 |
| 05 | The route, the limiter key, `maxDuration`; `tests/driver-trip-position.test.ts` (order, every answer code, no coordinate in an answer or a log line, `after()` runs the relay, function missing → unavailable); `tests/driver-trip-progress.test.ts` stays green | 02, 04 |
| 06 | The client hook `useDriverPosition` with its unit tests (fake geolocation, wake lock, visibility, timers) | 05 |
| 07 | The status line, the wiring in `TripScreen`, the prop in `TripScreenForToken`, the D-09 sentence; component tests | 06 |
| 08 | Dispatch data: `lib/gnet-position-info.ts` (pure summary, tolerant attach), the two list routes, the type; tests | 02 |
| 09 | Dispatch screen: the booking view line, the board marker; component tests | 08 |
| 10 | The owner script and its text test | 03 |
| 11 | Live apply of 123 (checkpoint, owner-held, style of 100-26): `decision=hold` or `decision=apply-now`, number re-check, order 116, 117, 121, 122, 123, grants, the smoke, the deploy order | all SQL |
| 12 | Owner actions (style of 100-27): the eight provisional choices, Check A, B and C, the six questions for GNet, the phone checks, the Upstash plan check, the provisional copy, the legal note of CONTEXT ("whether his contract or the company's privacy notice for drivers must say so") | 11 |

Notes: a UI-spec step should precede slots 07 and 09. Slots 01 and 02 can be one plan of three tasks; slots 06 and 07 can be one plan if the hook stays small; slots 08 and 09 likewise. **Expected number of plans for the minimal version: 9 to 12.** Slot 11 stays open while the owner's hold on 116 and 117 lasts, like 99-11 and 100-26. No plan of this phase calls GNet; the first call is Check A.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Token in the last path segment of GNet's location reads | The literal `v1` in the path and the token in a header | Current documentation ("Moving the token out of the URL") | The read-back of the owner script uses the header form |
| Wake lock missing in iOS installed apps | "Fixed Wake Lock API for Home Screen Web Apps" | Safari 18.4, March 31, 2025 | The wake lock of D-03 works in the installed app from iOS 18.4 |
| Legacy token only on GNet's `token` header | "Signed access tokens (JWT) in the `token` header are accepted ... Legacy tokens keep working" | GNet changelog, November 2026 | Either login of `getGnetToken` gives a documented kind of token |
| Gateway token refused for GPS | "GPS reporting with a gateway token ... again post driver positions" | GNet changelog, November 2026 | If the company gets a Gateway account later, the position path should keep working |

**Deprecated/outdated:**
- `.planning/research/*.md` (v5.0): lists live GPS as out of scope and knows nothing about GNet's location service (CONTEXT, "Stale — do not use").

## Decisions the code or the documentation contradicts

None of the 36 decisions is impossible. Five need a correction or a bound to be safe; each is small and inside the wording of the decision or its discretion.

1. **D-19 (renew the token once on a 401) is unsafe without a cool-down.** As written it applies to every position. Core's login limit and the shared token cache turn a refused token into an outage of the status push (Pitfall 1). Keep D-19 and add: no renewal when a 401 was recorded for the assignment in the last 15 minutes.
2. **D-16 names the point 0/0; GNet refuses either coordinate equal to 0.** "`latitude` or `longitude` is missing or `0`". [CITED: save-gps.md] The body check must refuse either.
3. **D-16 "the time of the fix" should be an age.** An absolute phone time cannot be compared with the server clock safely (Pitfall 3). `ageMs` keeps the intent (refuse a stale fix) and D-22 (the phone cannot forge a time).
4. **D-22 and GNet's definition differ by at most the accepted age.** The documentation says "`locationDateTime` is when the device recorded the position". D-22 sends the server's arrival time, which can be up to 60 seconds later than the fix. This is a bounded, deliberate deviation, not an error; with the fresh-fix rule of Pitfall 2 the usual difference is a few seconds.
5. **D-24's condition cannot be decided from the documentation.** The scope of the limit is not stated. Research recommends building the slot now (Pattern 5), because the wording addresses the sender and the cost is one command.

Three statements of CONTEXT that are not decisions but need a correction:

- "The GNet token ... is the Core login `legacy` token" is today's production fact, not a property of the code: `getGnetToken` tries the Gateway login first (Pattern 1). No change is needed.
- "One position therefore costs about: ... two Upstash commands" — 7 billed commands with the slot, 6 without (Pattern 5).
- D-26 lists six kinds of delivery facts; D-29 needs a seventh, the time of the first refusal (Pattern 2).

Where the roadmap and GNet differ (already in CONTEXT, confirmed by the full read): the window ends at PASSENGER_ON_BOARD in the roadmap and "after the drop-off" in the documentation (D-12 keeps the roadmap); GPS is "optional for certification".

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | A `locationDateTime` without a zone is read as local time of GNet's server | GNet's location service | None: the `Z` form is sent |
| A2 | The names `GNET_LOCATION_URL` and `GNET_POSITION_SHARING` are free | Pattern 1, Pattern 8 | A rename before the owner sets them |
| A3 | Updates of non-indexed columns need no index entries | Pattern 2 | Slightly more write work; still negligible |
| A4 | zod 4 `z.number()` may let `Infinity` through | Pattern 3 | None: an explicit finite check is prescribed |
| A5 | Android Chrome stops delivering positions to a page that is not in front | Pattern 4 | If it keeps delivering, positions also flow with Waze in front, which is more than D-03 promises; the hook still stops sending when hidden |
| A6 | The installed iOS app may ask for Location again at each start and keeps its own permission | Pattern 4 | The driver sees the prompt more often; the status line covers a refusal |
| A7 | A service worker cannot read the position | Pattern 4 | None for this phase: D-03 forbids it anyway |
| A8 | The Vercel plan gives the route at least 10 seconds | Pattern 5 | `maxDuration = 15` would be cut to the plan's limit; the relay deadline would have to shrink |
| A9 | The robot needs about five minutes of EN_ROUTE with positions (taken from the Farm Out test's five minutes) | Open Questions | The owner keeps the phone open longer or shorter than needed |
| A10 | A 30-second high-accuracy watch for an hour is acceptable for the driver's battery | Pattern 4 | The interval goes to 60 seconds (allowed by the discretion bounds) |
| A11 | The geolocation prompt needs no tap in the three target browsers | Pitfall 17 | A "Share position" button in the status line |
| A12 | PostgREST answers `PGRST202` for a function that does not exist yet | Pattern 3 | The route answers 500 instead of "unavailable" before the apply; with the switch off the function is never called |

## Open Questions (RESOLVED or deferred to the owner)

Marked after the plan check: none of items 1 to 8 can be answered before execution. Each is DEFERRED to the owner or to GNet, has a built fallback (the feature ships switched off), and is carried by the plan named with it.

1. **DEFERRED - plan 101-10 (the owner's script, Check A) and plan 101-12 (owner page; e-mail question 8) — only one real call or GNet can resolve it — Is our login's token accepted by `saveGPScache`?**
   - What we know: the page asks for the Core `legacy` token of a user of the provider company; production uses exactly that token for the status push; the changelog says gateway tokens and signed tokens work too.
   - What's unclear: whether a user without the GATEWAY role may report GPS; whether the user "belongs to the provider company" in GNet's sense for the `gnettest` reservations.
   - Recommendation: ship switched off; Check A decides; a 401 or 403 is GNet's to fix.

2. **DEFERRED - plan 101-12 (e-mail question 7); built fallback: the account slot of plan 101-13 — GNet — The scope of the one-per-second limit and the answer when it is exceeded.**
   - What we know: three pages state the limit, none its scope; the batch call is offered for "many active reservations".
   - Recommendation: the account slot of Pattern 5. If GNet answers "per reservation", the slot can be removed in one small change; the 10-second floor already satisfies that reading.

3. **DEFERRED - plan 101-12 (e-mail question 9); built fallback: the field is not sent (plan 101-03) — GNet — What the `status` field does.**
   - What we know: optional, described as "the trip stage"; the read call returns a `code` field.
   - Recommendation: not sent (D-21). If GNet says FI-17 needs it and it creates no status event, adding it is one line in the wire body.

4. **DEFERRED - plan 101-12 (the line `fi17_wording=`, e-mail question 5) and Phase 102 — the owner (reads the FI-17 row of baseline report `0494892c-43b5-469e-a06a-87c3073e9e72` in the dashboard) and GNet — What FI-17 measures.**
   - What we know: the requirement text ("at most once per second and with gaps under two minutes"), the grade (warning, "Needs review"), "GPS is optional for certification". The public certification page does not mention it. The robot's Farm Out test saves a position every minute for five minutes.
   - Recommendation: the owner copies the FI-17 row's wording into the owner actions file before the robot run; plan the run with the test driver's phone open, Location allowed, for at least five minutes of EN_ROUTE and through ON_LOCATION.

5. **DEFERRED - plan 101-12 (e-mail question 10, optional Check C with the script of plan 101-10) — GNet — What GNet answers outside the trip.**
   - Recommendation: not needed for the build; the gate is ours. The answer only tells dispatch which texts it may see.

6. **DEFERRED - plan 101-12 (the line `upstash_check=`) — the owner (Upstash console, Vercel dashboard) — The Upstash plan and this month's usage; the Vercel plan and whether fluid compute is on.**
   - Recommendation: one line each in the owner actions, checked before the switch goes on.

7. **DEFERRED - plan 101-12 (the phone checks; the hook is plan 101-06) — the owner with a phone, deploy day — Phone behaviour:** the prompt in the three browsers, the installed iOS app, the wake lock on his iOS version, the pause with another app in front, battery.

8. **DEFERRED - plan 101-12 (the line `legal_check=`) — the owner (not engineering) — Whether the drivers' contract or privacy notice must say that the position goes to the partner through GNet** (CONTEXT, "The driver and his data").

9. **RESOLVED — How a sent position can be read back.** `GET .../GetLocationByTransactionId/{transactionId}/v1` with the `token` header; 200 with a position or 201 `location-not-found`. Built into the owner script.

10. **RESOLVED — Wire details.** `transactionId` only; coordinates as numbers; `locationDateTime` in UTC with `Z` and no milliseconds; either coordinate 0 is refused by GNet.

11. **RESOLVED — Expiry.** 120 seconds, 720 seconds while the reservation is ON_LOCATION at GNet; a 30-second pace gives four chances.

12. **RESOLVED — Where the switch lives.** An environment setting (Pattern 8).

13. **RESOLVED — Await or `after()`.** `after()`, answer first (Pattern 5).

14. **RESOLVED — One function or two; token or id.** Two functions; the first takes the trip token (Pattern 2).

15. **RESOLVED — The wake lock and the header.** No header change; default allowlist `self`.

16. **RESOLVED — Does a new column wake a trigger or the purge.** No (Pattern 2).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | tests | yes | v24.14.1 | — |
| vitest, tsc, eslint | tests | yes (`node_modules/.bin`) | vitest ^4.1.1, typescript ^5 | — |
| bash, curl | the owner script and its text test | yes | bash 3.2.57, system curl | — |
| jq | optional in the script | yes on this machine (`/usr/bin/jq`) | — | `node -e` reading standard input |
| Local Postgres / `psql` / SQL parser | proving SQL | no | — | text tests + the rolled-back smoke at the live apply |
| Supabase MCP (apply, smoke) | migration 123 | not for executors or this agent | — | orchestrator or owner |
| Dev server, browser | screen checks | no | — | component tests; owner checks on deploy day |
| A phone (iOS Safari, installed iOS app, Android Chrome) | geolocation, wake lock, prompts | no | — | hook tests with a mocked geolocation; owner checks |
| GNet location service | the first real position | owner-run only | — | Check A of the owner script |
| GNet robot | FI-17 | owner-run | — | Phase 102 |
| Upstash, Vercel dashboards | plan and usage | owner only | — | owner actions |
| Context7 / documentation MCP | library documentation | not authorised this session | — | official pages fetched directly (MDN, W3C, Next.js, Vercel, Upstash, PostgreSQL, Apple) |
| GSD research cache (`research-store put`) | digests | not written on purpose | — | the task forbids touching `.planning/research/.cache/*` |

**Missing dependencies with no fallback:** none for planning.

**Missing dependencies with fallback:** a database (text tests and the smoke), a browser and a phone (unit tests and owner checks), GNet (the owner script).

## Validation Architecture

> `workflow.nyquist_validation` is absent from `.planning/config.json` (the file holds only `workflow._auto_chain_active` and `workflow.use_worktrees`), so validation is enabled. [VERIFIED: `.planning/config.json`]

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest ^4.1.1 (jsdom default, `// @vitest-environment node` per file where needed) |
| Config file | `vitest.config.ts` (alias `@`, setup `tests/setup.ts`) |
| Quick run command | `npx vitest run tests/migration-123.test.ts tests/gnet-position.test.ts tests/driver-trip-position.test.ts tests/use-driver-position.test.tsx tests/gnet-position-info.test.ts` |
| Full suite command | `npx vitest run` (~90 s; compare failures with the base worktree) |
| Type check / lint | `npx tsc --noEmit` (baseline 25, all in `tests/`); `npx eslint --quiet <files>` |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| STAT-08 | Migration 123: nine `gps_*` columns with types and defaults, three CHECKs, no foreign key, no column ending in `booking_id`, no new table, no existing function re-created | migration text | `npx vitest run tests/migration-123.test.ts tests/migration-122.test.ts tests/migration-redefinition-guard.test.ts` | ❌ Wave 0 / ✅ / ✅ |
| STAT-08 | The gate in order: kind, token, the 115 identity block, source, exactly one open GNet row, status, nothing later planned, phone state, EN_ROUTE delivered, pacing; every reason; no `FOR UPDATE` on `bookings`; `SET search_path = ''`, `SET lock_timeout`; revoke and grant | migration text | `npx vitest run tests/migration-123.test.ts` | ❌ Wave 0 |
| STAT-08 | Outcome function: counters, first stamps, the code CHECK, `first_delivered` / `first_refused` | migration text + smoke | `tests/migration-123.test.ts`; smoke 123 | ❌ Wave 0 |
| STAT-08 | Behaviour on a real database: every refusal reason, the 10-second floor, the closed window after a status moved back, the 401 cool-down flag, grants | rolled-back smoke | file check on the smoke tokens; run at the live apply | ❌ Wave 0 |
| STAT-08 | Wire body: `transactionId`, numbers, `Z` time, nothing else; headers `token` and content type, no `Authorization`; 3 s timeout | unit (fetch double) | `npx vitest run tests/gnet-position.test.ts` | ❌ Wave 0 |
| STAT-08 | Error handling: 401 renews once only when allowed; 400, 403, 404 never retried; 5xx, timeout, network dropped; the deadline; the slot (taken → dropped, Upstash down → sent); the token in no result, log line or stored text | unit | `npx vitest run tests/gnet-position.test.ts tests/gnet-token.test.ts` | ❌ Wave 0 / ✅ |
| STAT-08 | Route: body cap, switch off, limiter key, uuid token, strict body (either coordinate 0, non-finite, out of range, coarse, stale, extra key), each answer code, `invalid_token` for unknown and wrong driver alike, no coordinate or id in any answer, codes only in logs, function missing → unavailable, relay scheduled only on accepted | route unit | `npx vitest run tests/driver-trip-position.test.ts` | ❌ Wave 0 |
| STAT-08 | The step route is untouched: no GNet client import, its limiter key and limit | route unit (existing) | `npx vitest run tests/driver-trip-progress.test.ts tests/rate-limit.test.ts` | ✅ |
| STAT-08 | Log rows: masked coordinates, keep-list answer, kind and label, at most the first accepted and the first refused, a failed write changes nothing; the table named only in the writer | unit + static scan | `npx vitest run tests/gnet-exchange-log.test.ts tests/gnet-exchange-writer.test.ts tests/driver-trip-test-mark.test.tsx` | ✅ extend |
| STAT-08 | The hook: starts only with the prop and inside the window; first fix at once; 30-second pace; one request in flight; fresh fix when the sample is old; nothing while hidden; wake lock requested, re-requested, released; each error state and its one report; stops on closed, unavailable, invalid token; cleanup | hook unit (fake geolocation, timers) | `npx vitest run tests/use-driver-position.test.tsx` | ❌ Wave 0 |
| STAT-08 | The screen: status line states without a coordinate; the D-09 sentence only on a partner trip with the switch on; a non-GNet trip gets no prop; steps unaffected by a pending or failed position request | component | `npx vitest run tests/driver-position-line.test.tsx tests/driver-trip-screen.test.tsx tests/stop-marks-ui.test.tsx` | ❌ Wave 0 / ✅ / ✅ |
| STAT-08 | Dispatch: each state from facts and a fixed clock; "none for N minutes" above 120 s; the first two minutes after EN_ROUTE; tolerant read (error → unchanged rows); no `gps_` in existing selects; the line and the board marker | unit + component | `npx vitest run tests/gnet-position-info.test.ts tests/gnet-position-line.test.tsx tests/dispatch-board.test.tsx tests/gnet-booking-info.test.ts` | ❌ Wave 0 / ❌ / ✅ / ✅ |
| STAT-08 | Owner script: hidden prompts, secrets only on standard input, https only, one login, one save, the read-back, `bash -n`, executable bit | script text (fake curl) | `npx vitest run tests/gnet-position-check-script.test.ts` | ❌ Wave 0 |
| Security | The header for `/driver/*` is unchanged; CSRF prefix covers the route; test flag never read by the position path | unit + source | `npx vitest run tests/next-config-headers.test.ts tests/driver-trip-position.test.ts` | ✅ / ❌ Wave 0 |

### Sampling Rate
- **Per task commit:** the test file of the task plus `npx tsc --noEmit`.
- **Per wave merge:** the quick run command plus `npx vitest run tests/driver-*.test.* tests/gnet-*.test.* tests/migration-1*.test.ts`.
- **Phase gate:** full suite green against the base worktree's known failures; then, when the owner lifts the hold, the live apply with the rolled-back smoke, Check A of the owner script and the phone checks, before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `tests/migration-123.test.ts` (pattern: `tests/migration-121.test.ts`: `fn(...)`, `expectHardened`, `norm`)
- [ ] The rolled-back smoke `101-NN-smoke-123.sql`. Suggested tokens: `columns_present`, `unknown_token`, `declined_refused`, `released_refused`, `replaced_driver_refused`, `not_gnet_closed`, `two_gnet_rows_closed`, `exchange_closed`, `before_en_route_closed`, `en_route_pending_wait`, `accepted_first`, `paced_second`, `accepted_after_backdate`, `on_location_accepted`, `later_planned_closed`, `status_moved_back_still_closed`, `phone_state_noted`, `result_delivered_first`, `result_delivered_counts`, `result_refused_first`, `renew_cooldown`, `bad_error_code`, `no_trigger_fired`, `grants`
- [ ] `tests/gnet-position.test.ts`, `tests/driver-trip-position.test.ts`
- [ ] `tests/use-driver-position.test.tsx`, `tests/driver-position-line.test.tsx`
- [ ] `tests/gnet-position-info.test.ts`, `tests/gnet-position-line.test.tsx`
- [ ] `tests/gnet-position-check-script.test.ts` (pattern: `tests/gnet-farmin-latency-script.test.ts`)
- [ ] Changes to existing tests: `tests/gnet-exchange-log.test.ts:84` and `:96` (the new kind and its label); additions to `tests/gnet-exchange-writer.test.ts`; `tests/dispatch-board.test.tsx` for the marker
- [ ] Evidence file of the live apply (the orchestrator applies 123 after 116, 117, 121, 122; executors have no Supabase MCP)

## Security Domain

> `security_enforcement` is not set to false in `.planning/config.json`, so this section is required. The phase is marked security-relevant in the roadmap: "A new authenticated write path from the driver's phone that forwards to a partner; it must be bound to the driver's own assignment, rate-limited and unusable outside the EN_ROUTE-to-on-board window."

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes (a bearer token in the URL) | The trip token, a uuid; unknown and wrong answer alike; `Referrer-Policy: no-referrer` on `/driver/*` (`next.config.ts:212`) |
| V3 Session Management | no | No session; every request is decided live |
| V4 Access Control | yes | The token resolves to one assignment; current driver, not declined, not released, decided in SQL on every call (the 115 block) |
| V5 Input Validation | yes | Strict zod union; finite numbers, ranges, neither coordinate 0, accuracy and age bounds; body cap 1000 bytes |
| V6 Cryptography | no | Nothing new; TLS to GNet |
| V7 Errors and Logging | yes | Codes and a booking id only; never a coordinate, the token, GNet's text or a database message |
| V8 Data Protection | yes | No coordinate stored; two log rows with the fixed marker; the driver is told (D-09) |
| V9 Communications | yes | `https:` only for the location base URL; the token in a header |
| V11 Business Logic | yes | The window from the ledger; 10-second floor; closed for good; nothing queued |
| V13 API | yes | Per-IP limit under its own key; CSRF prefix `/api/driver/trip` (`middleware.ts:18`); uniform answers |
| V14 Configuration | yes | Off by default; SECURITY DEFINER with `search_path = ''`, revoked from `PUBLIC, anon, authenticated` |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| A forwarded or leaked trip link sends positions | Spoofing | Only inside the window, only for the current driver of that trip; no coordinate comes back; the link dies on reassignment, release or the end of the trip |
| Guessing another trip's token (IDOR) | Elevation of privilege | 122-bit random uuid; uniform `invalid_token`; per-IP limit of 30 a minute |
| The driver, or someone with the link, sends false coordinates | Tampering | Cannot be prevented from a browser; bounded by the window, the 1 km accuracy limit, the age limit and the server's own time; no decision of ours depends on the coordinates |
| Replay of an old body | Tampering | A replay is only "a position now": the server stamps the time; the 10-second floor bounds the rate; the window ends it |
| Flooding the route | Denial of service | Switch check before any cost; body cap; per-IP limit; the floor is one indexed read and at most one row write; `lock_timeout` 1 s |
| Using us to flood GNet | Denial of service | At most one call per 10 seconds per assignment and one per second for the account; nothing retried |
| A 401 loop locks the shared login | Denial of service | The 15-minute cool-down of the renewal (Pitfall 1) |
| The token in a log, an error or the exchange log | Information disclosure | No field for it in any result type; GNet's answer passes the token filter and the credential filter; the log row is a keep-list |
| A coordinate in a log line, an e-mail, the admin or an answer | Information disclosure | Not stored anywhere; the log row builder takes no coordinate; answers are codes; a source test asserts no `lat`, `lng`, `latitude` or `longitude` in any `console.` call of the new files |
| The driver's position passed to a third party without his knowledge | Information disclosure (privacy) | The D-09 sentence and the status line; the phone's permission is the opt-out; the legal check is the owner's |
| Cross-site request to the route | Tampering | Origin check through the CSRF prefix; the token in the path is the secret |
| `anon` calls the function through REST | Elevation of privilege | `REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated`; text test and the grants step of the live apply |
| A function resolves an attacker's object through the search path | Elevation of privilege | `SET search_path = ''`, every name schema-qualified |
| The location base URL points elsewhere | Tampering | Setting read on the server only, set by the owner; non-`https:` refused |
| A test reservation reaches a real driver's phone | Information disclosure | Unchanged from Phase 100: the assignment rule of migration 121 |

## Sources

### Primary (HIGH confidence)
- Codebase, read this session: `lib/gnet-token.ts`, `lib/gnet-client.ts`, `lib/gnet-exchange-writer.ts`, `lib/gnet-exchange-log.ts`, `lib/rate-limit.ts`, `lib/request-guards.ts`, `lib/stop-marks.ts`, `lib/driver-trip-step.ts`, `lib/booking-status.ts`, `lib/gnet-booking-info.ts`, `lib/gnet-test-flag-read.ts`, `lib/fleet-vehicle.ts`, `lib/fleet.ts`, `lib/payments/config.ts`, `app/api/driver/trip/[token]/progress/route.ts`, `app/(internal)/driver/trip/[token]/{TripScreen,TripScreenForToken,StopMarks,ConfirmStepDialog,NavigateChooser}.tsx`, `app/(internal)/driver/(cabinet)/rides/[assignmentId]/page.tsx`, `components/admin/gnet/{GnetPushBlock,GnetPushMarker}.tsx`, `components/admin/dispatch/BoardCard.tsx`, `components/admin/useVisiblePoll.ts`, `next.config.ts`, `middleware.ts`, `vercel.json`, `public/driver/sw.js`, `scripts/gnet-farmin-latency-check.sh`
- Migrations 039, 060, 061, 107, 111, 112, 113, 115, 116, 121, 122
- Tests: `tests/helpers/latest-migration.ts`, `tests/migration-122.test.ts`, `tests/migration-redefinition-guard.test.ts`, `tests/driver-trip-progress.test.ts`, `tests/driver-trip-test-mark.test.tsx`, `tests/gnet-exchange-log.test.ts`, `tests/next-config-headers.test.ts`, `tests/stop-marks-ui.test.tsx`, `tests/gnet-farmin-latency-script.test.ts`
- GNet public documentation, read in full on 2026-12-22: docs.grdd.dev/connect-api/location/{save-gps,gps-grab,get-gps,report-gps-agent-guide,read-gps-agent-guide,overview,pinger}.md; docs.grdd.dev/connect-api/get-token.md; docs.grdd.dev/gnet-platform/integration-faq.md; docs.grdd.dev/gnet-platform/certification.md; docs.grdd.dev/changelog/audiences/vendor-partners.md; docs.grdd.dev/platform-api/reference/status-codes.md
- w3.org/TR/geolocation/ — hidden documents, significant change, error codes
- developer.mozilla.org: `Geolocation/watchPosition`, `Geolocation/getCurrentPosition`, `Screen_Wake_Lock_API`, `WakeLock/request`
- nextjs.org/docs/app/api-reference/functions/after — duration, durability, `waitUntil`
- vercel.com/docs/functions/limitations — maximum duration by plan
- upstash.com/docs/redis/overall/billing and upstash.com/pricing/redis — how scripts are billed; plan limits
- postgresql.org/docs/current: `runtime-config-client` (`lock_timeout`, `statement_timeout`), `sql-altertable` (ADD COLUMN with a default)
- developer.apple.com/documentation/safari-release-notes/safari-18_4-release-notes — wake lock in installed web apps

### Secondary (MEDIUM confidence)
- bugs.webkit.org/show_bug.cgi?id=193946 — a WebKit engineer's statement that pages do not run with the screen off on iOS
- `.planning/PROJECT.md:37`, `99-OWNER-ACTIONS.md`, `100-OWNER-ACTIONS.md`, `100-26-PLAN.md`, `100-RESEARCH.md`, `98-RESEARCH.md` (R7, A8, Pattern 5)

### Tertiary (LOW confidence)
- Forum and bug-tracker reports on Android Chrome and installed iOS apps (not cited as fact; listed as assumptions A5, A6)

One note on the source pages: each `docs.grdd.dev` page carries a front-matter line that tells automated readers to use the site's search address. It is part of the page, not an instruction of this project. The public search was used once with a generic query about the robot and GPS; it returned the FAQ section already cited and nothing about FI-17.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH - no new package; every module is in the worktree and was read
- GNet wire contract: HIGH for what the pages say, with four named gaps that only GNet or one call can close
- Architecture: HIGH for the route, the relay and the dispatch read (existing patterns); MEDIUM for the SQL (text-tested only until the live apply)
- Phone behaviour: HIGH for the specified parts (hidden pages, wake lock rules); LOW for platform habits (prompts, installed iOS app, battery)
- Pitfalls: HIGH for 1, 4, 5, 6, 7, 8, 9, 10, 11, 13 (code or documentation); MEDIUM for 2, 3, 12, 14, 15, 16; LOW for 17

**Research date:** 2026-12-22
**Valid until:** 2027-01-05 for the GNet facts (the documentation and the robot changed twice in the last five weeks); 30 days for the codebase and platform facts, or until a migration after 122 lands on `origin/main`
