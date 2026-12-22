# Phase 101: Driver GPS to GNet - Discussion Log (Assumptions Mode)

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the analysis.

**Date:** 2026-12-22
**Phase:** 101-Driver GPS to GNet
**Mode:** assumptions — **the owner was not consulted.** No question was asked and no answer was given. The owner's standing instruction was to take the recommended option wherever his choice is needed and to send him the list afterwards. That list is the section "Owner choices awaiting confirmation" of `101-CONTEXT.md`.
**Areas analyzed:** Build or cut, Position source on the phone, Window and security gate, Relay to GNet, Storage and privacy, Dispatch view, Test and non-GNet bookings, Migration and delivery

The codebase analysis was done in this session directly (no analyzer subagent was spawned). No todo matched the phase. There is no `.planning/METHODOLOGY.md`.

## Assumptions Presented

Nothing was presented to anybody. The table records what was assumed, how sure the analysis is, and the evidence.

### Build or cut
| Assumption | Confidence | Evidence |
|------------|-----------|----------|
| A minimal build is cheaper than the roadmap expects ("largest single item") | Likely | token route, geolocation header, GNet token and rate limiter already exist: `app/api/driver/trip/[token]/progress/route.ts`, `next.config.ts` (~213), `lib/gnet-token.ts`, `lib/rate-limit.ts` |
| FI-17 is not required for certification | Likely | docs.grdd.dev/gnet-platform/integration-faq.md ("optional for certification, but recommended"); `.planning/REQUIREMENTS.md` (FI-17 Warning) |
| Minimal build is the recommended option | Unclear | business choice; auto-resolved, see below |

### Position source on the phone
| Assumption | Confidence | Evidence |
|------------|-----------|----------|
| One client place covers the token link and the cabinet | Confident | `app/(internal)/driver/(cabinet)/rides/[assignmentId]/page.tsx` renders `TripScreenForToken` with the token |
| Geolocation is already permitted on `/driver/*` | Confident | `next.config.ts` (~208–215), `tests/next-config-headers.test.ts` |
| Foreground only; the page is in the background while the driver navigates | Likely | `NavigateChooser.tsx` opens Waze / Google Maps as plain links; `public/driver/sw.js` handles pushes only; device behaviour itself not testable here |
| 30-second send interval | Likely | GNet agent guide (30–60 s, expiry 120 s); `TripScreen.tsx` already refreshes every 30 s |
| Permission asked only on a GNet trip inside the window | Likely | `StopMarks.tsx` asks on the tap; `TripScreenForToken.tsx` knows `isPartner` |

### Window and security gate
| Assumption | Confidence | Evidence |
|------------|-----------|----------|
| The gate belongs in one SQL function | Confident | `supabase/migrations/115_stop_marks.sql` (`driver_mark_stop`), `lib/stop-marks.ts` |
| The window can be read from existing facts (status, ledger rows, closed exchange) | Confident | `supabase/migrations/111_gnet_status_pushes.sql`, `112_gnet_push_review_fixes.sql` |
| EN_ROUTE must be delivered to GNet before a position goes out | Likely | success criterion 2 read from GNet's side; ledger states in 111 |
| A separate route, not a `progress` variant | Confident | `progress/route.ts` header ("imports no GNet client"), `lib/rate-limit.ts` (20 per minute, keyed by IP) |
| Window ends at PASSENGER_ON_BOARD although GNet's docs say "after the drop-off" | Unclear | `.planning/ROADMAP.md` criterion 2 vs. report-gps-agent-guide.md; auto-resolved |

### Relay to GNet
| Assumption | Confidence | Evidence |
|------------|-----------|----------|
| The endpoint is `saveGPScache` on `location.grdd.net` with the `token` header | Likely | docs.grdd.dev/connect-api/location/save-gps.md; not verified by a call |
| Our cached token is the right kind (`legacy`) | Unclear | `lib/gnet-token.ts` (Gateway first, then Core `legacy`); docs mention the GATEWAY role; research flag 1 |
| No queue, no retry; relay in the request | Confident | GNet keeps only the latest position; `vercel.json` crons are daily; `lib/outbox.ts` is for work that must not be lost |
| `transactionId` is always available | Confident | `supabase/migrations/039_gnet_bookings.sql` (`transaction_id NOT NULL`) |
| Positions stay out of the ledger | Confident | `lib/gnet-push-state.ts` (codes), unique index "each code once" in 111 |

### Storage and privacy
| Assumption | Confidence | Evidence |
|------------|-----------|----------|
| No coordinate stored; delivery facts on `driver_assignments` | Unclear | business choice; auto-resolved. Technical support: `113_…sql` (~335) calendar trigger ignores other columns; ledger functions lock `gnet_bookings`; no realtime subscription found in the admin |
| No new table means the purge lists and both guard tests are untouched | Confident | `supabase/migrations/122_gnet_purge_exchange_log.sql` (~560–625), `tests/migration-122.test.ts`, `tests/migration-redefinition-guard.test.ts` |
| Exchange log: no row per position; two masked rows per trip | Unclear | `lib/gnet-exchange-log.ts` (kinds, marker), `107_…sql` (`kind` pattern); auto-resolved |

### Dispatch view
| Assumption | Confidence | Evidence |
|------------|-----------|----------|
| One line in the GNet delivery block, computed at read time | Likely | `components/admin/gnet/GnetPushBlock.tsx`, `lib/gnet-booking-info.ts`; no minute-level scheduler exists |
| Board marker, no alert | Unclear | `components/admin/gnet/GnetPushMarker.tsx`, `BoardCard.tsx`; auto-resolved |

### Test and non-GNet bookings
| Assumption | Confidence | Evidence |
|------------|-----------|----------|
| Test reservations send positions like real ones | Confident | `lib/gnet-test-flag.ts` header (100 D-04), assignment rule |
| Nothing collected for site and manual bookings | Confident | success criteria name GNet trips only; `booking_source` is on the loaded trip record |

### Migration and delivery
| Assumption | Confidence | Evidence |
|------------|-----------|----------|
| One new migration, working number 123, files + tests + smoke now | Confident | `supabase/migrations/` ends at 122; 100 A-13 |
| Device behaviour is a deploy-day human check | Confident | executors have no browser and no phone (carried rule) |

## Corrections Made

No corrections — nobody reviewed the assumptions. The owner will see the provisional decisions as a list.

## Auto-Resolved

Unclear items, each resolved with the recommended option and marked `(provisional — owner to confirm)` in CONTEXT.md:
- Build, minimise or cut: minimal build (D-01)
- Foreground only vs. background tracking: foreground only (D-03)
- How the driver is asked: on-screen notice plus the phone's permission, no extra switch (D-09)
- End of the window: PASSENGER_ON_BOARD (D-12)
- Storage: no coordinate stored (D-26)
- Exchange log: two masked rows per trip (D-29)
- Dispatch: board marker, no alert (D-31)
- Switch off by default, turned on after the owner's test position (D-25, owner choice 8)

## External Research

Read from GNet's public documentation on 2026-12-22 (no call to the GNet API, no project data sent):
- The position push is `POST https://location.grdd.net/api/GGPS.svc/saveGPScache` with the `token` header (legacy token), body `transactionId` or `griddid` + `internalBookingId`, `latitude`, `longitude`, `locationDateTime`, optional `status` and chauffeur fields; answers 200 `{"status":"OK"}`, 400, 401, 403, 404, 500 (Source: docs.grdd.dev/connect-api/location/save-gps.md)
- Send every 30 to 60 seconds while moving, at most one request per second, only the latest position is kept, 120 seconds retention, longer while ON_LOCATION, stop after the drop-off (Source: docs.grdd.dev/connect-api/location/report-gps-agent-guide.md)
- "GPS is optional for certification, but recommended"; no Basic Auth on these calls; a 403 usually means a wrong booking id (Source: docs.grdd.dev/gnet-platform/integration-faq.md)
- The Platform API has only GET tracking calls and no position push (Source: docs.grdd.dev/platform-api/openapi.json)
- The certification page does not mention GPS or FI-17 (Source: docs.grdd.dev/gnet-platform/certification)

Not resolved by this reading (kept as research flags in CONTEXT.md): whether our login is accepted by the location service, the exact time format, the role of `status`, what FI-17 measures, the scope of the rate limit, phone behaviour in the background.
