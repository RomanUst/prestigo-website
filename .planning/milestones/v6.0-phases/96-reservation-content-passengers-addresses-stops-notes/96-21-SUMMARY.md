---
phase: 96-reservation-content-passengers-addresses-stops-notes
plan: 21
subsystem: gnet-input-hardening
tags: [gnet, input-validation, calendar, security, gap-closure]
status: complete

requires:
  - phase: 96-04
    provides: "resolveWaypoint and the gnet.price job reading raw_payload stops"
  - phase: 96-13
    provides: "office calendar reservation lines"
provides:
  - "resolveWaypoint routes a landmark together with a city as 'landmark, city, country' (WR-09); a bare landmark still fails closed"
  - "Office calendar description: '<' and '>' escaped once over the whole text, continuation lines of every partner or client value indented (WR-08)"
  - "stripUnsafeText drops __proto__, constructor and prototype keys at every depth (IN-01), covering the Farm In route and the backfill"
affects: [96-22, office-calendar, gnet-farmin]

actuals:
  tokens: 9000
  tasks: 3
  commits: 3
commits: 3
plan_head_before: c18ef5c7395effebc96134c72727d2f236219706
plan_head_after: 5a5610326d7482238849c649980ed211853740d5

key-files:
  modified:
    - lib/gnet-location.ts
    - lib/gnet-geo.ts
    - lib/google-calendar.ts
    - lib/gnet-farmin-schema.ts
    - tests/gnet-geo.test.ts
    - tests/gnet-price-deliver.test.ts
    - tests/google-calendar-sync.test.ts
    - tests/gnet-reservation-content.test.ts

key-decisions:
  - "A landmark is routable only with a non-empty city; country is appended when sent. Order stays coordinates, airport, address, landmark"
  - "Calendar escaping: only '<' and '>' (once, over the joined description); '&' stays as typed so 'Meet & greet' keeps reading correctly. The summary and location fields are plain text in Google and are left unescaped"
  - "Plan-checker note applied: indentLines also covers origin, destination, stop addresses, flight number and terminal, client phone and email, client name and note context. It runs for site bookings as well; a value without a line break is unchanged, and no pinned site-booking expectation broke, so no narrowing to GNet was needed"
  - "Line breaks covered: CRLF, CR, LF, NEL, U+2028, U+2029, all written as one LF followed by two spaces"
  - "Prototype keys are checked after the NUL / lone surrogate clean-up, so '__pro<NUL>to__' is dropped too"

requirements-completed: [RECV-06, NOTE-01, RECV-04]

coverage:
  - id: D1
    description: "A stop (or pickup / drop-off) with a landmark and a city is priced by the gnet.price job; a bare landmark gives up with no_waypoint and never calls Google"
    requirement: "RECV-06"
    verification:
      - kind: unit
        ref: "tests/gnet-price-deliver.test.ts#prices through a stop given only by landmark and city (WR-09)"
        status: pass
      - kind: unit
        ref: "tests/gnet-geo.test.ts#routes a landmark with a city as \"landmark, city, country\""
        status: pass
    human_judgment: false
  - id: D2
    description: "No '<' or '>' from partner or client text reaches the office calendar description, and a line break cannot start a forged labelled line"
    requirement: "NOTE-01"
    verification:
      - kind: unit
        ref: "tests/google-calendar-sync.test.ts#leaves no < or > anywhere when every partner value carries an HTML link and a script tag"
        status: pass
      - kind: unit
        ref: "tests/google-calendar-sync.test.ts#a line break in an address, a stop address or a flight number cannot start a labelled line"
        status: pass
    human_judgment: false
  - id: D3
    description: "stripUnsafeText never turns an own __proto__ / constructor / prototype key into a prototype"
    requirement: "RECV-04"
    verification:
      - kind: unit
        ref: "tests/gnet-reservation-content.test.ts#stripUnsafeText drops a prototype key hidden by a NUL character (the check runs on the cleaned key)"
        status: pass
    human_judgment: false
---

# Phase 96 Plan 21: Partner input hardening Summary

A landmark-and-city stop is now priced, partner text in the office calendar is inert text, and the payload copy cannot carry a prototype key.

## Accomplishments

- **WR-09 (tracer, 6b61b76e):** `resolveWaypoint` falls back to `landmark, city, country` after coordinates, airport and address. `GnetLocationLike` gained an optional `landmark`. The job test proves the stored payload stop `{ landmark, city, country }` reaches Google as `{ address: 'Old Town Square, Prague, CZ' }` and stores a price; a stop with only a landmark still ends in `no_waypoint` with no Google call.
- **WR-08 (e318a124):** `buildCalendarEvent` escapes `<` and `>` once over the joined description and indents continuation lines of every partner or client value by two spaces. The 96-13 pass-through case now expects `Affiliate note: &lt;b&gt;x&lt;/b&gt; & &lt;script&gt;1&lt;/script&gt;`. A test fills every partner field with a link plus a script tag and asserts no `<` or `>` remains.
- **IN-01 (5a561032):** `stripUnsafeText` skips `__proto__`, `constructor` and `prototype` keys after cleaning, at every depth and inside arrays.

## Verification

- `npx vitest run tests/gnet-*.test.ts tests/booking-status-parity.test.ts tests/backfill-gnet-content.test.ts tests/google-calendar-sync.test.ts tests/gnet-reservation-content.test.ts`: 20 files, 597 tests, all pass.
- `npx tsc --noEmit`: 25 errors, all in tests/ (baseline, none added).
- `npx eslint --quiet` on the eight changed files: clean.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Line-forging coverage widened (plan-checker note)**
- **Found during:** Task 2
- **Issue:** The plan indented only notes, name sign, passenger names, client notes, operator notes and client name. Origin, destination, stop addresses, flight number, terminal, phone, email and the other-note context are also partner-supplied for a GNet booking.
- **Fix:** Applied `indentLines` to those as well; added tests with a newline in an address, a stop address, a flight number, phone and email. Applied to site bookings too (no behaviour change without a line break).
- **Files modified:** lib/google-calendar.ts, tests/google-calendar-sync.test.ts
- **Commit:** e318a124

**2. [Test-authoring fix] NUL-key test**
- A first draft built the JSON text with a raw NUL; fixed to use the `\u0000` escape so the parsed key really contains a NUL. No product code involved.

Otherwise the plan was executed as written. The summary and `location` fields of the calendar event are deliberately not escaped (plain text in Google).

## Known Stubs

None.

## Threat Flags

None. T-96-64, T-96-65, T-96-66 and T-96-67 are mitigated as planned.

## Notes for the orchestrator

- No database change, no migration, no deploy step. The route-level QUOTE proof for WR-09 stays in plan 96-22 (owns tests/gnet-farmin.test.ts).
- The project `verify` skill was replaced by its equivalent commands (targeted tests, tsc, eslint) because the run was scoped to the plan's files.

## Self-Check: PASSED

Files and commits verified (6b61b76e, e318a124, 5a561032 on docs/96-context).
