# Phase 100: Certification Tooling & Evidence - Discussion Log (Assumptions Mode)

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the analysis.

**Date:** 2026-12-22
**Phase:** 100-Certification Tooling & Evidence
**Mode:** assumptions — **the owner was not consulted.** No question was asked and no answer was given. The owner's standing instruction was to take the recommended option wherever his choice is needed and to send him the list afterwards. That list is the section "Owner choices awaiting confirmation" in 100-CONTEXT.md.
**Areas analyzed:** Test flag source, Containment (stats, calendar, drivers), Admin marking, Purge command, Exchange log, Evidence view

## Assumptions Presented

Nothing was presented to anybody. The table records what was assumed, how sure the analysis is, and the evidence.

### Test flag source
| Assumption | Confidence | Evidence |
|------------|-----------|----------|
| `bookings.is_test` is the stored truth; filters read only this column | Confident | `supabase/migrations/107_gnet_fleet_exchange_log.sql` (column exists, header names Phase 100 as the reader) |
| The flag comes from `gnet_partners.is_test` and is stamped at intake | Confident | `supabase/migrations/104_gnet_partners_vehicle_types.sql`; `gnet_intake_new` in `109_…` does not copy it today |
| Switching a partner to test marks its existing reservations | Likely | `gnettest` bookings pre-date the flag; `.planning/STATE.md` ("nothing separates them from real bookings") |
| The test flag changes nothing GNet sees | Confident | CX-1 / CX-3 are Pass today; robot Full lifecycle in `95-UAT.md` |

### Containment
| Assumption | Confidence | Evidence |
|------------|-----------|----------|
| Stats need two filters: `stats_trips()` and eight direct queries | Confident | `supabase/migrations/084_…sql` (~535); `app/api/admin/stats/route.ts` |
| Calendar is filtered in `syncBookingToCalendar` | Confident | `lib/google-calendar.ts` (single writer); `app/api/webhooks/booking-calendar/route.ts` |
| Optional separate test calendar | Unclear | `99-OWNER-ACTIONS.md` — calendar checks are run on robot bookings |
| Only a "Test driver" can hold a test reservation and gets the notices | Unclear | `99-OWNER-ACTIONS.md` lines 51–61, 115–123 — driver push and email checks on `gnettest` bookings with a test driver; a dozen sender sites found by grep |

### Admin marking
| Assumption | Confidence | Evidence |
|------------|-----------|----------|
| "TEST" badge on list, board, calendar view, booking header | Likely | `components/admin/StatusBadge.tsx` (`BadgeShell`), marker pattern of Phases 97–99 |
| Test reservations stay visible, with a list filter | Likely | the office runs robot cases from the list and the board |

### Purge command
| Assumption | Confidence | Evidence |
|------------|-----------|----------|
| Guards and the ordered delete live in database functions | Confident | RESTRICT foreign keys in `039`, `085`, `089`; `gnet_exchange_log.booking_id` SET NULL in `107` |
| Owner-run script, list first, typed confirmation | Likely | `scripts/backfill-gnet-content.ts` pattern; project rule for owner-secret commands |
| Evidence hold per test sender, released in Phase 102 | Unclear | `REQUIREMENTS.md` out-of-scope row; `ROADMAP.md` Phase 102 criterion 5 |

### Exchange log
| Assumption | Confidence | Evidence |
|------------|-----------|----------|
| Two writers: Farm In route wrapper, and the single push call site | Confident | `app/api/gnet/farmin/route.ts` (47 `return` statements in the handler file); `lib/gnet-push.ts` ~723 is the only caller of `pushGnetStatus` |
| No headers, token or credentials stored; token requests not recorded | Confident | header of migration 107; `lib/gnet-client.ts` `postOnce` (token in a header only) |
| Written after the answer, never blocks | Confident | 3-second budget (95 D-15); `after()` pattern in the route |
| Erasure blanks the bodies | Confident | `erasure_anonymise_person` in `115_stop_marks.sql` already scrubs `gnet_bookings.raw_payload` |
| No time-based cleanup | Unclear | `raw_payload` is kept without a time limit today; 98 D-26 |

### Evidence view
| Assumption | Confidence | Evidence |
|------------|-----------|----------|
| A section inside `BookingDetailPanel`, reusing existing blocks | Likely | roadmap criterion 3 ("the booking view shows in one place"); `components/admin/gnet/GnetBookingBits.tsx` |
| Push block stays the working tool; the list is the record | Confident | `components/admin/gnet/GnetPushBlock.tsx`, `lib/gnet-booking-info.ts` |
| Third tab "Exchange log" in the GNet section | Unclear | 95 D-10 reserved the place; not required by the success criteria |

## Corrections Made

None — nobody reviewed the assumptions. They were written to CONTEXT.md as decisions; the eight business choices among them are marked provisional there.

## Auto-Resolved

Each Unclear item was resolved to the recommended option without the owner:
- Existing reservations of a newly flagged sender: marked as test (D-03).
- Office calendar: nothing in the office calendar, optional separate test calendar (D-07).
- Driver notifications: only a "Test driver" can hold a test reservation and receives its notices (D-08, D-09).
- Purge run: owner-run script, no admin button (D-15).
- `gnettest` protection: evidence hold per sender (D-16).
- Log retention: kept with the booking, no cleanup by age (D-23).
- Evidence placement: section inside the booking view (D-26).
- General exchange log tab: included (D-30).

## External Research

None performed. Two open points are passed to phase research in CONTEXT.md (Specific Ideas): the full list of rows that hang on a booking, and what GNet's reviewer wants to see for the "Needs review" checks.
