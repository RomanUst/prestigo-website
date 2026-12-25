---
phase: 98-chauffeur-vehicle-closing-charges
source: 98-REVIEW.md
updated: 2026-12-20
findings: 10
open: 0
planned: 6
fixed: 0
deferred: 4
---

# Phase 98: review finding dispositions

One row per finding in 98-REVIEW.md. Disposition is one of: open, planned (with the gap-closure plan), fixed, skipped, deferred (with a reason).

Gap closure planned 2026-12-20 (plans 98-19..98-22, all wave 1, no migration). The info findings IN-01, IN-02, IN-03 and IN-05
are not verification gaps and were left out of the gap-closure scope; IN-05 would also need migration 116.

The review found no defect in the live migrations 113, 114 and 115 that needs migration 116 on its own. IN-05 would need
one if it is closed in SQL.

| ID | Severity | Disposition | Reason | Finding |
|---|---|---|---|---|
| CR-01 | critical | planned (98-19) | confirmed by the orchestrator: neither cron has a partner guard | Reminder crons now email GNet partner passengers (status filter widened to `assigned` without a partner guard) |
| WR-01 | warning | planned (98-20) | | After a vehicle switch-off the office UI treats the released assignment as current (released driver shown, switched-off car pre-selected, Change vehicle answers no_assignment) |
| WR-02 | warning | planned (98-21) | | "Change vehicle" fails on an assigned pending or unpaid booking: the assign route does not set `bookings.driver_id` for those statuses, the vehicle route needs it |
| WR-03 | warning | planned (98-20, `security:` commit) | | A released assignment's offer link can still be answered and flips the released row back to accepted |
| WR-04 | warning | planned (98-21) | | The office calendar event can show driver A with the car of driver B after a driver change |
| IN-01 | info | deferred | info only, no must-have broken (98-VERIFICATION); outside the gap-closure scope | The driver trip sheet reads the vehicle from the token's own assignment row, not the current one |
| IN-02 | info | deferred | info only; server time is the only time by D-15; outside the gap-closure scope | A stop mark is stamped after the position wait (up to 12 s after the tap) |
| IN-03 | info | deferred | data minimisation only, route admin-guarded and no-store; outside the gap-closure scope | The GNet block reloads the full close context, positions included, only to list versions |
| IN-04 | info | planned (98-22) | | A correction sent while the waiting rate is unset silently drops the waiting lines of the version in force |
| IN-05 | info | deferred | closing it in SQL needs migration 116 (owner's explicit yes required); millisecond race, two office users | A vehicle switched off between the assign check and the write can still end up on a trip |

## Not covered by the review

- The reviewer did not run tsc, lint or tests (the orchestrator did: baseline unchanged).
- Unconfirmed against live PostgREST: `lib/driver-cabinet/profile.ts` embeds `fleet_vehicles(...)` from `drivers`. On
  prod `drivers` has exactly one foreign key to `fleet_vehicles` (`default_vehicle_id`) and `driver_assignments` has a
  single-column primary key, so no many-to-many path should be detected; confirm on deploy day that the You tab shows
  the vehicle.
- Unconfirmed against GNet: the waiting fee type and code and the vehicle `year` / `vehicleId` keys (the support email
  of 98-18 covers the first).
