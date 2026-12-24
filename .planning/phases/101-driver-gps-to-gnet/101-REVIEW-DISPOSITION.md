# Phase 101 review disposition

Decided by the orchestrator on 2026-12-23 (the owner is away; every choice that is his is PROVISIONAL and goes on the
owner page). Sources: `101-REVIEW-SERVER.md` (S-), `101-REVIEW-CLIENT.md` (C-). Migration 123 is not applied
anywhere, so SQL defects are fixed in `123_driver_position.sql` in place, with its text test and its smoke.

## Fix now (gap plans)

| Finding | Decision |
|---|---|
| C-CR-01 coarse fixes: neither sharing nor failing | Fix. When the held fix is too old to send, the phone gives up as `unavailable` (state + report). One start timer (about 60 s) for a phone that never had a usable fix. Sentence stays the existing `unavailable` one; a sentence of its own about Precise Location is an owner question (provisional: no new sentence). |
| C-WR-01 refused-Location report sent once | Fix. Re-send a state report that was not answered (fetch failure, 5xx, abort, 429) on a bounded timer until answered or the window ends. |
| C-WR-02 run of refused sends leaves "Sharing…" | Fix. After a bounded run of sends without `accepted`, the state leaves `sharing`. |
| C-WR-03 `wait` answers leave a wrong line | Fix. A `wait` answer gets a truthful state; an old `unavailable` / `denied` sentence clears when the phone recovers. Any new sentence is provisional owner copy. |
| C-WR-04 driver assigned inside the window reads "none for N min" at once | Fix. Count from the later of EN_ROUTE delivery and the assignment's `created_at`. |
| C-WR-05 refusal report older than the delivery stamp never shown | Fix. Decide on `gps_phone_state` alone. |
| C-WR-06 watch errors while hidden count against the phone | Fix. Errors received while the page is hidden are not counted. |
| C-IN-01 "paused… starting again" before anything was shared | Fix (state logic only). |
| C-IN-02 `stoppedForGoodRef` outlives a token change | Fix (reset on token change). |
| C-IN-05 `GnetPushBlock` prop type does not declare `booking_source` | Fix (type). |
| C-IN-07 live region mounts with its first sentence | Fix the live region (always mounted while enabled). The chip's title-only reason and single label stay: accepted, the booking view line says the reason. |
| C-IN-09 missing tests | Fix: every fixed case gets a test; add token change and strict mode. |
| S-WR-01 body cap without `content-length` | Fix. Read the body through a counting reader (1000 bytes, 2 seconds), header or not. Changed during 101-17 by the orchestrator: no 411 for a missing header, because it cannot be proven here that the platform hands the phone's content-length to the function, and a wrong guess would refuse every position. |
| S-WR-02 slot does not bound the rate reaching GNet | Fix. Take the slot right before every POST; the repeat after a 401 takes a slot of its own (no slot: no repeat, recorded as a code). |
| S-WR-03 / S-WR-04 / C-IN-06 `http_401` hides later codes; pause slides | Fix in SQL: a separate `gps_renew_paused_until` column anchored at the start of the pause; `gps_last_error` always takes the latest code. Ten `gps_` columns after this. This also settles the note of plan 101-12 (code stored next to a delivery but not shown). |
| S-WR-05 location request follows redirects | Fix. `redirect: 'manual'`; a 3xx is a failure code. |
| S-IN-03 route passes the gate's ids unchecked | Fix (shape check, refuse as `unavailable`). |
| S-IN-04 smoke step never asserts `on_board` | Fix (assert). |
| S-IN-05 script echoes its argument | Fix (never print the raw argument when it fails the id pattern; id not in a URL if the service allows a body or header, else documented). |
| S-IN-06 script and server judge GNet's answer differently | Fix (script matches the server: case-insensitive on both). |

## Accepted, no change

| Finding | Reason |
|---|---|
| S-IN-01 a position can reach GNet a few seconds after PASSENGER_ON_BOARD | Bounded (about 11 s at most) and rare; a second gate call per send would double the database cost. On the owner page. |
| S-IN-02 evidence row lost when the outcome call answers after its budget | Rare; the next first-of-kind is not re-created, but the office line still shows delivery. On the owner page. |
| C-IN-03 stated age starts at the callback; one fix can be sent three times | Within GNet's tolerance; the fresh-fix read exists for the standing car. On the owner page. |
| C-IN-04 watch stays registered while hidden | Nothing leaves the device; clearing it would cost a cold start on return. On the owner page as a privacy note. |
| C-IN-08 "Sharing your position with the partner" is our server's word | Owner copy; on the owner page. |
