# Phase 101: Driver GPS to GNet - Context

**Gathered:** 2026-12-22 (assumptions mode)
**Status:** Ready for planning — assumptions mode, owner not consulted. 8 decisions are provisional and wait for the owner (see the last section). Research is required before planning (see "Research flags").

<domain>
## Phase Boundary

GNet follows the chauffeur's position from the moment a partner trip is EN_ROUTE until the passenger is on board.

1. While a GNet trip is EN_ROUTE, and until PASSENGER_ON_BOARD, the chauffeur's position reaches GNet at most once per second and with no gap longer than two minutes while the driver has the trip open (robot FI-17).
2. Nothing is sent before EN_ROUTE or after PASSENGER_ON_BOARD, and nothing after cancel, reject or close.
3. When the phone cannot give a position (permission refused, no signal, screen asleep) the driver sees a clear prompt, the trip steps keep working, and dispatch can see whether positions are arriving.

Requirement: STAT-08. Robot check: FI-17 "GPS during the trip" (graded as a warning, "Needs review" in the baseline).

How this context was made: the owner was not available and asked for the recommended option wherever his choice is needed. No question was asked. Every decision below comes from the code, the earlier phases and GNet's public documentation (read on 2026-12-22, no call to the GNet API was made). Decisions marked **(provisional — owner to confirm)** are business choices he has not seen yet.

Not in this phase: tracking in the background or with the screen off, a native driver app, a stored route trail, a live map for the office, the customer seeing the car, positions for site or manual bookings, any change to the status steps or to the Phase 97 delivery ledger, the stop marks of Phase 98 (they keep their own position with each tap), the written run procedure and the robot re-run (102).

</domain>

<decisions>
## Implementation Decisions

### Build, minimise or cut
- **D-01:** The phase is built in its minimal form, not cut and not built in full. Minimal means: positions come only from the open trip screen, they are relayed to GNet from the request that brings them, nothing but delivery facts is stored, dispatch gets one status line. Reasons: (a) with this design the work is small — one route, one small migration without a new table, one client hook, one admin line — because the token route, the geolocation permission for `/driver/*`, the GNet token and the rate limiter already exist; (b) it clears the last baseline item of Phase 102 that is ours to fix; (c) the cost on the server is of the same order as what an open trip screen already causes (it re-renders on the server every 30 s). Why not full: background tracking is not possible from a web page and would need a native app. Why not cut: GNet's FAQ calls GPS "optional for certification, but recommended", and FI-17 would stay as an accepted warning; cutting saves little once the design is minimal. If the owner cuts the phase, nothing below is built and Phase 102 accepts FI-17. **(provisional — owner to confirm)**

### Where positions come from (the phone)
- **D-02:** One source: the driver's trip screen (`TripScreen`). The token link and the cabinet render the same screen through `TripScreenForToken`, so both are covered by one piece of client code. No other screen (cabinet lists, offers, help) reads the position.
- **D-03:** Foreground only. Positions are read while the trip screen is visible. Nothing is attempted in a service worker, nothing with the screen off, no native wrapper. While sharing is active the screen asks the browser to keep the display awake (screen wake lock) where the browser supports it; where it does not, nothing breaks. Known limit, stated honestly: when the driver switches to Waze or Google Maps (the "Navigate" button opens them) the page goes to the background and positions stop until he returns. Success criterion 1 says "while the driver has the trip open" — that is exactly what this delivers. **(provisional — owner to confirm)**
- **D-04:** Sampling and sending are separate. The phone watches its position continuously while sharing is active (high accuracy). It sends one position every 30 seconds, and at once on: the first fix, the screen becoming visible again, the connection coming back. Only the newest position is ever sent; nothing is queued on the phone and nothing is replayed after a gap. 30 seconds is GNet's own advice ("at least every 30 to 60 seconds") and gives four chances inside GNet's 120-second expiry. "At most once per second" is a ceiling, never a target.
- **D-05:** The position is asked for only on a GNet trip and only when the trip is inside the window (D-10). The browser's permission prompt appears right after the driver confirms "On my way", or when he opens a trip that is already inside the window. On a site or manual booking the screen never asks and never reads a position for this feature.
- **D-06:** Sharing stops at once when the screen learns the trip left the window (the 30-second refresh of the screen, the answer to a step, or the server's answer to a position). The watch is cleared and the wake lock released. After that the screen holds no position in memory.

### What the driver sees (success criterion 3)
- **D-07:** A small status line on the trip screen, only on a GNet trip inside the window, with these states: sharing ("Sharing your position with the partner"); permission refused (how to allow Location for the app or the browser, same help as the stop marks); no position from the phone (no signal, timeout); sharing was paused because the screen was off or another app was open (shown on return, cleared by the next position that goes out); cannot reach the office (no connection). English only. No coordinates are shown.
- **D-08:** The trip steps never depend on the position. The position code makes its own requests, separate from the step requests; a refused permission, a missing fix or a failed send never blocks, delays or changes a step, a note, a stop mark or the help chat.
- **D-09:** The driver is told plainly, and has the say through the phone's own permission. The confirm dialog of "On my way" on a GNet trip gets one sentence: his position is shared with the partner from now until the passenger is on board, only while this screen is open. There is no extra in-app switch and no consent record: refusing the browser permission is the opt-out, it has no effect on the trip, and dispatch sees that sharing is off. **(provisional — owner to confirm)**

### The window — when a position may be sent
- **D-10:** A position is accepted only when all of this is true at the moment it arrives: the booking came from GNet and has its GNet record; the exchange with GNet is still open (`exchange_closed_at` is empty — the "nothing after the end" rule of Phase 97); the booking's status is `en_route` or `on_location`; EN_ROUTE has been delivered to GNet according to the Phase 97 ledger; and no later code (PASSENGER_ON_BOARD, COMPLETE, CLOSE) has been planned for GNet. So "nothing before EN_ROUTE" and "nothing after PASSENGER_ON_BOARD" hold from GNet's point of view, not only from ours.
- **D-11:** The window closes for good. Once PASSENGER_ON_BOARD is planned for GNet, or the exchange is closed by CANCEL, REJECT, NO_SHOW, CLOSE or a partner cancel, no position is accepted again for that trip — also when the office later moves the status back in dispatch.
- **D-12:** The window ends at PASSENGER_ON_BOARD, as the roadmap and STAT-08 say. GNet's documentation asks for positions "until after the drop-off"; that wider window is not built. The narrower one is what the requirement grades, and it keeps the driver's position away from the part of the trip where the passenger is in the car. **(provisional — owner to confirm)**
- **D-13:** The decision is taken in one database function (the pattern of `driver_mark_stop`, migration 115), not in route code: identity, source, window and pacing are checked in one call. A position that was accepted is sent within the few seconds of the same request; because nothing is queued and nothing is retried later, nothing can leave after that.

### The route that receives positions (security)
- **D-14:** A new route of its own, `POST /api/driver/trip/[token]/position`, beside the existing `progress` route and under the same CSRF prefix. Not a new variant of `progress`: position traffic must not use up the 20-per-minute limit of the step taps, and the step route must stay free of any GNet client import (its header states that rule).
- **D-15:** Authentication is the trip token, as for every other write of the trip screen; the cabinet uses the same token-gated route. The token resolves to one assignment; the position is accepted only when that assignment's driver is the booking's current driver and the assignment is neither declined nor released. A driver can never send a position for a trip that is not his, and a driver who was replaced cannot send one any more.
- **D-16:** The body is strict: latitude, longitude, accuracy and the time of the fix, nothing else. Unlike a stop mark, a bad body is refused (there is nothing else to save). Not accepted: non-finite numbers, values out of range, the point 0/0 (GNet refuses it too), a fix that is too old, a fix too coarse to mean anything. The body size is capped.
- **D-17:** Pacing is enforced on the server, not trusted to the phone: at most one accepted position per assignment per 10 seconds (in the database function), plus a rate limit per IP address on the route under its own key. The route never answers with a coordinate and never tells an unknown token apart from a wrong trip.
- **D-18:** The answers tell the phone what to do, with codes only: accepted; wait (inside the trip but EN_ROUTE has not reached GNet yet — keep trying); closed (stop sharing for this trip); not available (the feature is switched off or its database part is not live — stop asking for this page load).

### Relay to GNet
- **D-19:** A position is relayed straight from the request that received it. No outbox row, no QStash job, no cron: positions are worthless after a minute, GNet keeps only the latest one, and the project's crons run once a day. One attempt, a short timeout; on a 401 the token is renewed once and the send repeated; a 400, 403 or 404 is never retried; a 5xx or a network failure is dropped — the next position replaces it.
- **D-20:** The call is GNet's location service, a different host from the status API: `POST https://location.grdd.net/api/GGPS.svc/saveGPScache`, with the `token` header (the Core login `legacy` token the project already uses) and no Basic Auth. The base URL is a setting with this default, like `GNET_API_URL`. It lives in a new small server-only module, not inside `pushGnetStatus`.
- **D-21:** The reservation is named by `transactionId` (stored for every GNet booking, never empty). The body carries the transaction id, latitude, longitude and the time. The chauffeur's name and phone are not sent again with each position — GNet already has them from ASSIGNED. Research decides whether `status` must be added (see Research flags).
- **D-22:** The time sent to GNet is our server's clock at the moment the position arrived, not the phone's clock (the rule of the stop marks: a phone cannot forge a time). The phone's own fix time is used only to refuse a stale fix.
- **D-23:** Positions are not part of the Phase 97 ledger. They create no row in `gnet_status_pushes`, start no drain, and are never "sent again". The ledger is only read (D-10).
- **D-24:** GNet's limit is one request per second. The 10-second floor per assignment keeps every single reservation far below it. If research finds the limit counts per account, one shared "one per second" slot is added and a position that gets no slot is dropped.
- **D-25:** A server-side switch, off by default. With the switch off the trip screen does not ask for the position and the route accepts nothing. It is switched on only after the owner's check of one position on a test reservation (see Specific Ideas). This also lets the feature be turned off again without a code change.

### What is stored, for how long, who sees it (privacy)
- **D-26:** No coordinate is stored on our side. The server passes the position to GNet and forgets it. What is kept, on the driver's assignment row, are delivery facts only: when a position last arrived, when one last reached GNet, when the first one did, how many did, the last failure code and its time, and the last state the phone reported (sharing, permission refused, no position). **(provisional — owner to confirm)**
- **D-27:** What follows from D-26: there is nothing to delete after a time, so no retention job; the erasure function is not changed; no route trail exists that anybody could read; and the purge of test reservations needs no change, because no new table is added (the assignment row is already on the purge's lists). No coordinate appears in a log line, an e-mail, an admin screen or an answer to the phone. Log lines carry a code and a booking id only.
- **D-28:** The phone reports why it is not sharing (permission refused, no position) through the same route, without coordinates and only when the state changes, so that dispatch sees the reason and not only the silence.
- **D-29:** The exchange log of Phase 100 gets no row per position. Per assignment at most two rows are written: the first position GNet accepted and the first one GNet refused, with latitude and longitude replaced by the log's fixed marker. That is enough evidence of the call and of GNet's answer, and it shows the owner on deploy day why GNet refuses. **(provisional — owner to confirm)**

### What dispatch sees (success criterion 3)
- **D-30:** The booking view of a GNet booking shows one line in the GNet delivery block: "Driver position" with its state — arriving (time of the last one sent to GNet and how many so far), none for N minutes, not shared (permission refused on the phone / the phone has no position), waiting (EN_ROUTE has not reached GNet yet), not started, ended. "None for N minutes" is worked out when the view is read (more than two minutes without a delivered position while the trip is inside the window); no cron watches it. Admin only, English, admin design tokens.
- **D-31:** The dispatch board card gets a small "No position" marker under the same rule, next to the existing GNet markers. No e-mail alert and no push when positions stop: with a foreground-only feed, gaps are normal and an alert would only make noise. No map and no coordinates in the admin. **(provisional — owner to confirm)**

### Test reservations and other bookings
- **D-32:** A test reservation behaves exactly like a real one for positions (100 D-04: the test flag changes nothing GNet sees). FI-17 is checked on a test reservation with the owner's test driver; the assignment rule of Phase 100 already guarantees that only a test driver is on a test trip.
- **D-33:** For site and manual bookings nothing is collected and nothing is asked. The stop marks of Phase 98 are untouched: they keep storing a position with each tap, for all bookings with stops.

### Database and delivery of the phase
- **D-34:** One new migration, working number **123** (after 122). It adds the delivery-fact columns to `driver_assignments` and the functions that take the decision of D-10 and record the outcome. No earlier migration is edited. No function guarded by `tests/migration-redefinition-guard.test.ts` is re-created. No new table that references a booking is added, so `tests/migration-122.test.ts` stays green without touching the purge lists. The number is re-checked against production and `origin/main` at apply time.
- **D-35:** The phase is planned as files + text tests + a rolled-back smoke now, live apply later. Apply and deploy order becomes: 116, 117, 121, 122, 123, then the code, then the owner's position check, then the switch on. New columns stay out of every existing select so the code does not break before the apply; the admin line and the route treat "not live yet" as "not available".
- **D-36:** What can be proven here: the decision function (text test and smoke: every refusal reason, the pacing floor, the closed window after a status moved back), the route (auth, strict body, limits, no coordinate in answers or logs), the wire body and error handling of the GNet call against a double, the screen states with a mocked geolocation. What cannot be proven here and becomes a deploy-day check with a real phone: the permission prompt, what happens with the screen off and in the background, the wake lock, the installed iOS app, and one real position accepted by GNet.

### Carried forward (locked earlier — not re-decided)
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

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Scope and requirements
- `.planning/ROADMAP.md` § "Phase 101: Driver GPS to GNet" — goal, 3 success criteria, security note, cut rule, research note; § "Phase 102" — FI-17 may stay as an accepted warning only if this phase is cut
- `.planning/REQUIREMENTS.md` — STAT-08, the "Robot check coverage" row FI-17 (Warning, Needs review)
- `.planning/PROJECT.md` — "GNet (2026-12)" context, the baseline report
- `.planning/phases/97-reliable-status-delivery/97-CONTEXT.md` — the delivery ledger, the closed exchange, D-17 (nothing after the end)
- `.planning/phases/98-chauffeur-vehicle-closing-charges/98-CONTEXT.md` — D-15, D-16, D-26 (stop marks: server time, position never blocks, erasure); `98-RESEARCH.md` R7, A8, Pattern 5 (geolocation header, iOS re-prompt, the browser read with a safe fallback)
- `.planning/phases/98-chauffeur-vehicle-closing-charges/98-UI-SPEC.md` — driver-screen design rules (sizes, tokens)
- `.planning/phases/100-certification-tooling-evidence/100-CONTEXT.md` — D-04, D-08, D-09 (test flag, test driver), D-19..D-25 (exchange log, redaction, erasure), A-09 / A-13 (migration numbers and order), the purge lists
- `.planning/phases/100-certification-tooling-evidence/100-OWNER-ACTIONS.md`, `.planning/phases/99-partner-updates-cancellations/99-OWNER-ACTIONS.md` — the owner's deploy-day list and the unsent e-mail to GNet support (this phase adds questions to it)

### GNet external docs (not in repo; read 2026-12-22)
- docs.grdd.dev/connect-api/location/save-gps.md — `saveGPScache`: URL, `token` header, body fields, answers, expiry
- docs.grdd.dev/connect-api/location/report-gps-agent-guide.md — identifiers, error handling, "send every 30 to 60 seconds", "no more than one request per second", only the latest position is kept
- docs.grdd.dev/connect-api/location/overview.md — the location service in one page (Pinger is not for reservations). Listed in the docs index but NOT read yet: `gps-grab.md`, `get-gps.md`, `read-gps-agent-guide.md`, `pinger.md` in the same folder — the researcher reads `get-gps.md` to learn how a sent position can be read back
- docs.grdd.dev/gnet-platform/integration-faq.md — "GPS is optional for certification, but recommended"; expiry 120 s, longer while ON_LOCATION; "do not add a Basic Auth header"; a 403 usually means a wrong booking id
- docs.grdd.dev/platform-api/openapi.json — the Platform API has only GET tracking calls (`getChauffeurLocationBy…`); there is no position push there
- docs.grdd.dev/gnet-platform/certification — says nothing about GPS or FI-17
- Baseline robot report `0494892c-43b5-469e-a06a-87c3073e9e72` (dashboard.grdd.net → Integration robot → Certification) — the only place where FI-17's own wording can be read

### Schema
- `supabase/migrations/115_stop_marks.sql` — `driver_mark_stop`: the pattern for a driver write decided in SQL (identity, released, declined, status gate, answer shape); the current `erasure_anonymise_person` base is in 122
- `supabase/migrations/111_gnet_status_pushes.sql`, `112_gnet_push_review_fixes.sql` — `gnet_status_pushes` (codes, states), `gnet_bookings.exchange_closed_at`, `gnet_push_chain_rank`; these functions lock the `gnet_bookings` row, which is why the position facts do not live on that row
- `supabase/migrations/113_fleet_vehicle_assignment.sql` (~335) — `driver_assignments_gcal_sync` fires only on `status`, `vehicle_id`, `released_at`; new columns on the assignment do not wake the calendar
- `supabase/migrations/100_driver_cabinet.sql` — the driver and assignment records; `039_gnet_bookings.sql` — `transaction_id NOT NULL`
- `supabase/migrations/122_gnet_purge_exchange_log.sql` (~560–625) — the purge allow-lists (tables and booking-id columns); `107_gnet_fleet_exchange_log.sql` — `gnet_exchange_log`
- `tests/migration-redefinition-guard.test.ts`, `tests/migration-122.test.ts` — the two guards a new migration must not trip

### Code to change or to copy from
- `app/api/driver/trip/[token]/progress/route.ts` — the token-gated route pattern (body cap, rate limit, uuid token, live lookup, delegate); `lib/driver-trip-step.ts` (`loadDriverTripForStep`, `hasTripIdentity`)
- `lib/stop-marks.ts` (`parseStopGeo`, the "never return or log a position" rule), `app/(internal)/driver/trip/[token]/StopMarks.tsx` (`currentPosition`, permission probe, the Location-off help text)
- `app/(internal)/driver/trip/[token]/TripScreen.tsx` (~305–330 the 30-second refresh and visibility handling; the step flow), `TripScreenForToken.tsx` (server loader, `isPartner`, `isTest`), `ConfirmStepDialog.tsx`, `NavigateChooser.tsx` (opens Waze / Google Maps — the reason the page goes to the background)
- `app/(internal)/driver/(cabinet)/rides/[assignmentId]/page.tsx` — the cabinet renders the same screen with the token
- `lib/gnet-client.ts` (`postOnce`, the 401 retry, timeouts, `GnetClientError`), `lib/gnet-token.ts` (`getGnetToken`, the Core `legacy` token, Upstash cache)
- `lib/gnet-push.ts`, `lib/gnet-push-state.ts` — the ledger engine and its codes (read only for this phase)
- `lib/gnet-exchange-log.ts`, `lib/gnet-exchange-writer.ts` — outbound kinds, redaction marker, the write-after-the-answer rule
- `lib/rate-limit.ts` — `LIMITS`, the key pattern, fail-open / fail-closed
- `next.config.ts` (~208–215) — `geolocation=(self)` already set for `/driver/:path*`; `middleware.ts` (~17) — CSRF prefix `/api/driver/trip`; the phone talks only to our own origin, so the content security policy needs no change (the call to GNet is made by the server)
- `public/driver/sw.js` — the service worker shows pushes only; it stays that way
- `components/admin/gnet/GnetPushBlock.tsx`, `GnetPushMarker.tsx`, `lib/gnet-booking-info.ts`, `components/admin/dispatch/BoardCard.tsx`, `lib/gnet-test-flag-read.ts` (the tolerant read used before a migration is live)
- `vercel.json` — crons run once a day only; functions run in `dub1`
- `tests/driver-stop-marks.test.ts`, `tests/stop-marks-ui.test.tsx`, `tests/driver-trip-progress.test.ts`, `tests/gnet-client.test.ts`, `tests/rate-limit.test.ts`, `tests/next-config-headers.test.ts`, `tests/migration-115.test.ts` — the test patterns to follow

### Stale — do not use
- `.planning/research/*.md` — v5.0 research; it lists live GPS as out of scope for that milestone and knows nothing about GNet's location service.

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- The trip screen is one component for the token link and the cabinet, and it already has a visibility-aware 30-second loop, an "online" handler and the server-truth rule (the screen re-renders from the server, never from local state).
- A token-gated driver write route with body cap, rate limit, live identity check and CSRF protection exists; the position route is a sibling of it.
- Browser geolocation is already allowed for `/driver/*` (Phase 98) and already used for stop marks, with a permission probe, a hard time cap and help text for "Location is off".
- The GNet token (`getGnetToken`) is cached in Upstash and is the Core login `legacy` token — the kind of token GNet's location service asks for.
- The ledger already knows, per booking, which codes were delivered and whether the exchange is closed; the window of D-10 is a read of facts that exist.
- The assignment row is where the driver's progress is already mirrored (`trip_progress`, `trip_progress_updated_at`); the calendar trigger ignores other columns of that row.
- The exchange log accepts new `kind` values without a migration (the column allows `^[a-z_]{1,40}$`) and has a redaction marker.

### Established Patterns
- A driver write is decided in one SECURITY DEFINER function that answers with a status and a reason; the route maps reasons to HTTP codes; no coordinate in any answer or log (migration 115, `lib/stop-marks.ts`).
- Calls to GNet have a timeout, one retry with a fresh token on 401, and typed errors; side effects never throw into the request.
- A column or function that is not live yet must not break deployed code: tolerant reads, new columns kept out of existing selects.
- Migrations ship with a text test of the SQL file and a rolled-back smoke script; the live apply is its own blocking, non-autonomous plan.
- Owner-only steps (a live call to GNet, a setting in Vercel) are listed in an OWNER-ACTIONS file with the exact command.

### Integration Points
- Nothing in the repo calls `location.grdd.net` today, and nothing reads the position continuously: `watchPosition` and the wake lock are new to the codebase.
- `lib/gnet-location.ts` already exists and is about addresses of a reservation; the new GNet location client needs a different file name.
- The rate limiter is keyed by IP and each check is one Upstash call; `getGnetToken` is another Upstash call. One position therefore costs about: one function run, two Upstash commands, two small database calls, one call to GNet.
- The route `progress` states that it imports no GNet client; the position route is the first driver route that does, which is why it is separate.
- The trip screen learns a status change made in the admin only at its next 30-second refresh; the server's answer "closed" is the faster stop signal.
- The robot runs are driven from the admin, not from a phone. For FI-17 a device with the test driver's trip screen open and Location allowed must stay open while the reservation is EN_ROUTE and ON_LOCATION; the screen starts sharing within about 30 seconds of the status change.

</code_context>

<specifics>
## Specific Ideas

- **What the repo did not know and the public docs answered (2026-12-22).** The position goes to a separate service: `POST https://location.grdd.net/api/GGPS.svc/saveGPScache`, `token` header, body with `transactionId`, `latitude`, `longitude`, `locationDateTime` and optional `status`, `chfName`, `driverId`, `vehicleId`, `phoneNo`; answer `{"status":"OK"}`; 400 bad body or zero coordinate, 401 token, 403 not the provider of this reservation, 404 reservation unknown. GNet keeps only the latest position, for about 120 seconds (about 12 minutes while the reservation is ON_LOCATION). Advice: send every 30 to 60 seconds, never more than once per second.
- **Where the roadmap and GNet's docs differ.** (1) The roadmap reads "at most once per second, no gap over two minutes" as the rule; the docs make 30–60 seconds the normal pace. (2) The roadmap stops at PASSENGER_ON_BOARD; the docs say to send until after the drop-off (D-12 keeps the roadmap). (3) The roadmap calls this "the largest single item"; with a relay-only design it is one of the smaller phases of the milestone. (4) GNet's FAQ says GPS is optional for certification.
- **The real limit of a web page.** During EN_ROUTE the driver normally has Waze or Google Maps in front, not our page. A foreground-only feed will therefore have gaps in daily use; it will be continuous in the robot run, where the owner keeps the page open. If the owner wants a feed that works in daily use, that is a native app — a different project (see Deferred).
- **Cost, as an estimate.** One position every 30 seconds for about an hour of EN_ROUTE plus waiting is about 120 positions per partner trip: 120 short function runs, about 240 Upstash commands, about 240 one-row database calls, 120 calls to GNet. The open trip screen already causes a server render with several reads every 30 seconds, so the feed roughly doubles the load of one open partner trip and adds nothing for other trips. No table grows: the facts are a handful of columns on one existing row.
- **Deploy-day order for this phase.** After 123 is live and the code is deployed with the switch off: the owner (or the orchestrator through an owner-run script) sends one position for a `gnettest` reservation that is EN_ROUTE and reads the answer; only on `{"status":"OK"}` is the switch turned on. A 403 here means the token's user may not report GPS for our company and is a question for GNet, not a bug in the phone.
- **Questions to add to the unsent e-mail to support@grdd.net** (it already waits in `99-OWNER-ACTIONS.md` / `100-OWNER-ACTIONS.md`): what exactly FI-17 measures and what turns "Needs review" into Pass; whether positions are expected after PASSENGER_ON_BOARD; whether the one-per-second limit counts per reservation or per account; whether our login user needs the GATEWAY role for the location service.
- **The driver and his data.** The position of a driver is personal data of a worker and is passed to a company outside (GNet, and through it the partner). The screen tells him (D-09). Whether his contract or the company's privacy notice for drivers must say so is the owner's check, not engineering work; it is on the owner's list.

### Research flags (to be answered before planning — unknowns, not facts)
1. **Token and role.** Is the `legacy` token of our `GNET_UID` user accepted by `location.grdd.net`? The docs say the user must belong to the provider company and suggest a user with the GATEWAY role for servers. `getGnetToken` tries the Gateway login first and falls back to Core; if the Gateway login ever starts answering, is that token valid for the location service? Only an owner-run call can settle it.
2. **Wire details.** `locationDateTime` with or without a zone suffix (the two doc pages show both), UTC or local; numbers or strings for the coordinates; whether sending both `transactionId` and `griddid` + `internalBookingId` helps or only risks a 403.
3. **The `status` field.** Is it needed for FI-17, and can it change the reservation's status at GNet or produce a status event out of order? Until answered it is not sent.
4. **FI-17 itself.** What the robot reads (probably `getChauffeurLocation…`), how often, during which statuses, whether it needs the position to move, and what the reviewer wants as evidence. The public certification page says nothing; the baseline report and GNet support are the sources.
5. **The rate limit's scope** — per reservation, per token or per company (decides D-24).
6. **What GNet answers** for a position on a reservation that is not EN_ROUTE yet, is cancelled or is closed — a second line of defence behind D-10, and the texts dispatch may see.
7. **Phones.** `watchPosition` in iOS Safari, in the installed home-screen app and in Android Chrome: what happens when the page is hidden, the screen locks or another app is in front; whether the permission is asked again at each start of the installed iOS app (98 A8); screen wake lock support by version and whether it holds in the installed iOS app; battery use of a 30-second high-accuracy watch.
8. **Hosting limits.** Function duration and `after()` on the current Vercel plan for a request that waits for GNet; the Upstash command budget on the current plan with several partner trips a day.

</specifics>

<deferred>
## Deferred Ideas

- **Tracking in the background or with the screen off** — needs a native driver app (or a wrapper with a background location service). Its own project.
- **A live map of the drivers for the office** and a stored route trail — not built; D-26 stores no coordinate.
- **Positions until the drop-off** (GNet's wider window) — not built; D-12.
- **The customer sees the car** on the booking page — never asked for; out of scope.
- **Positions for site and manual bookings** — out of scope; nothing is collected.
- **An alert to the office when positions stop** — not built; D-31.
- **Batching several drivers into one call (`GPSgrab`)** — only useful with a server-side feed; not needed for a relay per request.
- **A per-driver opt-out switch in the admin or the cabinet** — not built; the phone's permission is the switch (D-09).
- **A consent record for location sharing** — not built; if the owner's legal check asks for one, it is a small follow-up.

### Reviewed Todos (not folded)
None — no pending todo matched this phase.

</deferred>

<owner_choices>
## Owner choices awaiting confirmation

The owner was not consulted. Each item below was decided with the recommended option so planning can go on. Any of them can be changed before execution.

1. **D-01 — Build the phase, build a minimal version, or cut it?**
   - Chosen: the minimal version (positions only from the open trip screen, passed straight to GNet, nothing stored but delivery facts, one line for dispatch).
   - Why: it is small with what already exists, it clears the last item of the robot report that is ours, and GNet itself calls GPS "optional for certification, but recommended".
   - Alternative: cut the phase — Phase 102 accepts FI-17 as a known warning and nothing here is built.
   - Cost of changing later: none before planning. After execution a cut means switching the feature off (one setting); the code and the migration stay unused.

2. **D-03 — Only while the trip screen is open, or tracking that also works in the background?**
   - Chosen: only while the screen is open and visible; the display is kept awake where the phone allows it.
   - Why: a web page cannot read the position in the background or with the screen off. In daily use there will be gaps whenever the driver has Waze or Google Maps in front; in the robot run the page stays open and the feed is continuous.
   - Alternative: a native driver app with background location.
   - Cost of changing later: high — a new app, store accounts and releases; the server side built here can be reused as it is.

3. **D-09 — How is the driver asked?**
   - Chosen: he is told in the "On my way" dialog and on the screen; the phone's own Location permission is his yes or no; refusing changes nothing for the trip and dispatch sees that sharing is off. No extra switch, no consent record.
   - Why: simplest for the driver and honest; no new data to keep.
   - Alternative: an explicit per-driver setting (in the cabinet or on the driver record in the admin) that must be on before any position is read, with the date of the consent kept.
   - Cost of changing later: low to medium — one column on the driver record (migration), one switch, one check on the server. Separately, please check whether the drivers' contract or privacy notice must mention that the position goes to the partner through GNet.

4. **D-12 — Until when are positions sent?**
   - Chosen: until the passenger is on board, as the roadmap and the requirement say.
   - Why: it is what FI-17 is described to grade, and the driver's position is not shared while the passenger is in the car.
   - Alternative: until the drop-off, as GNet's documentation recommends (the partner then follows the whole ride).
   - Cost of changing later: low — one condition in the database function and one on the screen; a new migration for the function.

5. **D-26 — Is the position kept on our side?**
   - Chosen: no. The server passes it to GNet and keeps only times, a counter and failure codes.
   - Why: nothing to protect, nothing to delete later, no extra load on the database; the office does not need a map for certification.
   - Alternative: keep the last position per trip so that dispatch can open it on a map (and then decide how long it is kept and that an erasure removes it), or keep the whole trail.
   - Cost of changing later: medium — new columns or a table (migration), an addition to the erasure function and, for a table, to the purge lists of Phase 100, plus the admin view.

6. **D-29 — Do positions appear in the GNet exchange log?**
   - Chosen: at most two rows per trip — the first position GNet accepted and the first one it refused — with the coordinates masked.
   - Why: about 120 positions per trip would flood the log; two rows are enough to show GNet's reviewer the call and to show us why GNet refuses.
   - Alternative: nothing in the exchange log at all; the status line in the booking view is the only record.
   - Cost of changing later: low — one small write on or off.

7. **D-31 — What does dispatch get beyond the line in the booking view?**
   - Chosen: a small "No position" marker on the board card when a trip is on its way and no position reached GNet for more than two minutes. No e-mail, no push, no map.
   - Why: with a feed that pauses whenever the driver switches apps, an alert would fire all the time.
   - Alternative: only the line in the booking view (no board marker); or an e-mail to the office when positions stop.
   - Cost of changing later: low — screen work; an e-mail alert would also need a scheduled check, which the project does not have at minute pace today.

8. **D-25 and the deploy day — who turns it on?**
   - Chosen: the feature ships switched off. After the live apply the owner sends one test position with a script and, if GNet answers OK, the switch is turned on.
   - Why: whether GNet accepts our login for its location service can only be seen with a real call, and live calls to GNet are the owner's.
   - Alternative: ship it switched on and watch the first robot run.
   - Cost of changing later: none.

</owner_choices>

---

*Phase: 101-Driver GPS to GNet*
*Context gathered: 2026-12-22 (assumptions mode, owner not consulted)*

---

## Orchestrator addendum after research (2026-12-23)

Decisions taken by the orchestrator on the corrections and open points of `101-RESEARCH.md`. The owner was not
consulted; each item is `(provisional — owner to confirm)`.

- **A-01 (limits D-19):** a 401 from the location service refreshes the token at most once per assignment per
  15 minutes. GNet's Core login refuses after 10 logins in 15 minutes and the token cache is shared with the status
  pushes, so a refresh loop here would stop status delivery. A second 401 inside the pause is recorded as refused and
  nothing is retried.
- **A-02 (corrects D-16):** a position is refused when EITHER coordinate is 0 (GNet rejects it), not only the 0 / 0
  point.
- **A-03 (corrects D-16):** the phone sends the age of the fix in milliseconds, never its own clock time; the server
  refuses a fix older than 60 seconds. A phone with a wrong clock therefore still works.
- **A-04 (keeps D-22):** the time on the wire stays the server clock. GNet defines the field as the time recorded on
  the device; the difference is bounded by A-03 (at most 60 s). Deliberate.
- **A-05 (settles D-24):** the shared one-per-second slot is built now (one Upstash `SET NX PX 1000`), because the
  scope of GNet's limit is not documented.
- **A-06 (phone, adds to D-04):** `watchPosition` goes quiet for a standing car, so the hook takes one fresh fix
  whenever the last one is older than 20 seconds; the 30-second send then always has a position while the screen is
  open.
- **A-07 (adds to D-26 / D-29):** one more fact column, `gps_first_refused_at`, so the "first refused" exchange row
  is written once per trip without a new table. No coordinate is stored anywhere.
- **A-08 (cost guard):** one position costs about 7 Upstash commands (about 840 per trip). The route must fail OPEN
  for the driver's screen (a limiter outage never blocks his steps) and the position limiter uses its own keys, so
  an exhausted quota cannot be caused by this feature alone going unnoticed: the owner page lists the Upstash plan
  and current use as a check before switching the feature on.
- **A-09 (tolerance before the apply):** the new columns are added to NO existing select (`GNET_INFO_SELECT`,
  `ASSIGNMENT_SELECT`, `TRIP_SELECT`); the dispatch side reads them through a separate tolerant read, as Phase 100
  did for the test flag.
- **A-10 (gate):** `gnet_bookings.booking_id` is not unique; the gate refuses unless exactly one GNet row exists for
  the booking.
- **A-11 (switch):** the feature switch is an environment value and the feature is on only when it equals `on`.
- **A-12 (owner check):** the first real call to GNet's location service is the owner-run script
  `scripts/gnet-position-check.sh <transactionId> [--read-only]` designed in the research (prompts for secrets, one
  login, one position at a fixed public point for a TEST reservation, one read-back). It is built and tested against
  a fake curl only.
- **A-13 (UI copy):** no separate UI contract is written for this small phase; the plans carry the exact sentences
  for the driver's status line (D-07), the "On my way" notice (D-09), the booking-view line (D-30) and the board
  marker (D-31), in the existing design tokens, and every sentence is listed as provisional owner copy.
- **A-14 (GNet questions):** the six questions of the research (numbers 5 to 10) are added to the still-unsent
  support e-mail in `99-OWNER-ACTIONS.md` by the owner-actions plan.
- **A-15 (account-wide sign-in guard; added after the plan check, limits D-19 and A-01):** a position call signs in
  to GNet only after taking one account-wide guard (Upstash `SET prestigo:gnet:position:login 1 NX EX 900`). When the
  guard is taken, cannot be read, or Upstash is not configured, the position path does not sign in. This covers the
  401 renewal and a missing cached token alike: positions cause at most one GNet sign-in per 15 minutes for the whole
  account, whatever the number of trips, and none when that bound cannot be read. The position path reads the shared
  token from the cache only and never clears or replaces it unless a sign-in succeeded. Reason: GNet's Core login
  refuses after 10 sign-ins in 15 minutes and counts successful ones, and status delivery uses the same login and the
  same cached token. A-01 stays as the per-assignment rule on top. While the guard is taken positions are dropped;
  the status push is never affected. (provisional — owner to confirm)
