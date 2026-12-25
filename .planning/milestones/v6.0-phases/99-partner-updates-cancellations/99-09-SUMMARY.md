---
phase: 99-partner-updates-cancellations
plan: 09
subsystem: api
tags: [gnet, farm-in, notifications, email, push, security, tdd]

requires:
  - phase: 99-02
    provides: "parseUpdateAnswer, UPDATE_REFUSED_TEXT, driverFieldLabels, officeFieldLabel"
  - phase: 99-03
    provides: "gnetPriceCheckKey and the reference mode of the gnet.price job"
  - phase: 99-04
    provides: "public.gnet_apply_update v2 (migration 117 file, not applied)"
  - phase: 99-05
    provides: "lib/gnet-partner-notify.ts helpers and sendGnetPartnerChangeAlert"
provides:
  - "Farm In UPDATE branch: one rpc, answer and price job follow what the database did, 503 on anything else"
  - "lib/gnet-partner-notify.ts: notifyPartnerUpdate({ bookingId, outcome })"
  - "lib/email.ts: sendDriverPartnerChangeEmail, buildDriverPartnerChangeEmailHtml; alert field driverNotified"
  - "lib/fleet-release-notify.ts: options reason and writeAudit"
affects: [99-11, 99-12]

actuals:
  tokens: 18289
  tasks: 2
  commits: 4
plan_head_before: 50a34b71d69482d54c31e691469c196cc3302e65
plan_head_after: ae07ef58f5fef2e069a8503eeaf094eed333f7b1

tech-stack:
  added: []
  patterns:
    - "The office mail never carries a contact value: contacts are replaced before the alert, also inside partner free text"

key-files:
  created: []
  modified:
    - app/api/gnet/farmin/route.ts
    - lib/gnet-partner-notify.ts
    - lib/email.ts
    - lib/fleet-release-notify.ts
    - tests/gnet-farmin.test.ts
    - tests/gnet-partner-notify.test.ts

key-decisions:
  - "A driver whose offer is still pending gets no change notice (RESEARCH A6, open question 7): owner to confirm"
  - "After a D-09 release the office mail names the removed driver from release.driverId, because the answer's assignment is null"
  - "Phone numbers and e-mails inside partner notes, the name sign and passenger names are replaced in the office mail"
  - "When the trip cannot be read, the driver gets the push only: no change email with empty details"

patterns-established:
  - "notifyReleasedDrivers(released, operatorId, { reason, writeAudit }) is the one removed-driver notice; a release already logged in SQL passes writeAudit false"

requirements-completed: []  # CHG-01 is shared with plans 99-10 to 99-12 and stays open.

coverage:
  - id: D1
    description: "A partner UPDATE is answered from gnet_apply_update: success, unchanged, refused with a reason, closed, or 503"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#POST /api/gnet/farmin partner UPDATE answered from gnet_apply_update"
        status: pass
    human_judgment: true
    rationale: "The RPC is a double here; migration 117 has never been executed (plan 99-11)."
  - id: D2
    description: "The price job follows price_job: reprice, reference or nothing; a locked price is never re-priced by the route"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-farmin.test.ts#price_job null queues nothing, even when the route asked for a price"
        status: pass
    human_judgment: false
  - id: D3
    description: "The accepted driver gets a push and the Trip changed email with no passenger data"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-notify.test.ts#notifyPartnerUpdate: the assigned driver"
        status: pass
    human_judgment: true
    rationale: "Push and mail delivery and the look of the email are only proven by a live update (plan 99-12)."
  - id: D4
    description: "The office gets the changes or the refused request, without phone numbers or e-mails"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-notify.test.ts#notifyPartnerUpdate: the office"
        status: pass
    human_judgment: false
  - id: D5
    description: "A driver removed by a class change is told why, with no second audit row; the office release is unchanged"
    requirement: "CHG-01"
    verification:
      - kind: unit
        ref: "tests/gnet-partner-notify.test.ts#notifyPartnerUpdate: the removed driver"
        status: pass
      - kind: unit
        ref: "tests/admin-fleet-deactivate.test.ts#notifyReleasedDrivers"
        status: pass
    human_judgment: true
    rationale: "The reused trip-removed email text is an owner wording question (see Issues Encountered)."

duration: 6min
completed: 2026-12-21
status: complete
---

# Phase 99 Plan 09: Partner UPDATE end to end Summary

**A partner UPDATE is now answered from what `gnet_apply_update` did, queues the price job it names, tells the accepted driver what changed, tells a removed driver why, and sends the office the changes or the refused request. Proven against doubles only: migrations 116 and 117 are not applied.**

## Performance

- **Duration:** about 6 min from the start record (after the context reading)
- **Started:** 2026-12-21T23:26:56Z
- **Completed:** 2026-12-21T23:32:17Z
- **Tasks:** 2 of 2
- **Files modified:** 6

## Accomplishments

- The UPDATE branch reads the answer only through `parseUpdateAnswer`: success, unchanged, refused with a fixed sentence, closed, or 503 so GNet retries.
- `price_job` decides the job: `reprice` keeps the `u` key, `reference` queues the `c` key and writes no price state, `null` queues nothing.
- The accepted driver gets "Trip changed" (push and email: date, time, pickup, drop-off, stops, names of what changed, trip link).
- The office gets "Changed by partner" or "Partner asked for a change, refused"; a driver removed by a class change gets "Trip removed" with the reason.

## Task Commits

1. **Task 1 (tracer): UPDATE answer, price job, driver notice** - `62a026e8` (test), `c7f799c0` (security)
2. **Task 2: office emails, removed-driver notice** - `61808c0c` (test), `ae07ef58` (security)

## Verification

| Check | Result |
|---|---|
| `npx vitest run` on gnet-partner-notify, gnet-farmin, admin-fleet-deactivate, admin-fleet | 271/271 pass |
| Plus the tests that read the changed sources (15 files) | 746 pass, 3 fail: the known base failures in `tests/email-policy-block.test.ts` |
| Tracer gate: Task 1 verify re-run after its commit | 212/212 pass |
| `npx tsc --noEmit` | 25 errors, the baseline; none in the changed files |
| `npx eslint --quiet` on the changed files | clean |
| Project `verify` skill (changed files) | PASS; i18n and browser do not apply (no message keys, no UI) |
| Full test suite, live smoke | not run (orchestrator / plan 99-11) |

RED runs failed before the implementation (27 and 9 cases). `check tdd-red-evidence` was not run for this plan.

## Hand-over notes from earlier plans

- **99-05:** `notifyPartnerUpdate` sits beside `notifyPartnerCancel` and reuses its helpers; `schedulePartnerUpdateNotice` sits beside the cancel scheduler; `sendGnetPartnerChangeAlert` is reused, with one field added.
- **99-03:** the reference job is queued with `gnetPriceCheckKey(bookingId, Date.now())`.
- **99-04:** the removed driver is told the pickup date and time from before the change, as `release` carries them.
- **Owner rules:** driver emails carry no passenger phone or other passenger data. The change email has date and route, plus the time as the plan requires.
- **Migrations 116 and 117:** not applied, not edited.

## Decisions Made

See `key-decisions`. **Owner to confirm:** a driver who was offered a trip and has not accepted it is not told about a change; the offer page reads the live trip.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The office alert had no field for "was the driver told"**
- **Found during:** Task 2
- **Issue:** The plan passes `driverNotified` and requires the mail to say whether the driver was told; the type from 99-05 had neither.
- **Fix:** Added the field, a yes/no line and a line for the removed driver; the masked contacts line prints without the old/new arrow.
- **Files modified:** lib/email.ts, tests/gnet-partner-notify.test.ts
- **Committed in:** `ae07ef58`

**2. [Rule 2 - Missing critical check] Phone numbers and e-mails in partner free text**
- **Found during:** Task 2
- **Issue:** The plan masks `passenger_contacts` only, but a note, the name sign or a passenger name can carry a number or an address, and no notification may print one (D-14).
- **Fix:** Both are replaced by `[contact, open the booking]` in those fields. Addresses and stops are not filtered. The full text stays in the booking history.
- **Files modified:** lib/gnet-partner-notify.ts
- **Committed in:** `ae07ef58`

**3. [Rule 2 - Missing critical check] Unreadable data must not look like an empty trip**
- **Found during:** Task 1
- **Issue:** A failed stops read would send "new details" without the stops.
- **Fix:** The Stops row says "Open the trip to see the stops"; a failed trip read sends the push only and logs the code.
- **Committed in:** `c7f799c0`

---

**Total deviations:** 3 auto-fixed (2 Rule 2, 1 Rule 3)
**Impact on plan:** No scope change.

## Issues Encountered

- **Owner wording question:** the reused trip-removed email says the booking "has been given to another driver". After a class change the trip is only back to confirmed, so that may not be true yet. The push states the real reason. The plan asked to keep the email, so it was not changed.
- The same email labels the pickup time "(Prague)"; a partner pickup in another time zone would be labelled wrongly (also noted in 99-05). The new change email has no such label.
- A repeated UPDATE answers `unchanged` and sends nothing. If the function dies after the database commit and before `after()` finishes, that notice is not sent again. The office mail has no retry.
- The commits are on `docs/97-context`, as the orchestrator pinned, although the generic worktree rule expects an `agent-*` branch.

## Known Stubs

None.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- **99-11, deploy order:** apply migrations 116 and 117 **before** this code reaches production. With the current live function the new route answers 503 to every partner UPDATE, although that function has already written the change, and queues no price job.
- **99-12:** live check of one accepted update (driver push and email, office mail), one refused update and one class change that releases a driver.

## Self-Check: PASSED

- FOUND: app/api/gnet/farmin/route.ts, lib/gnet-partner-notify.ts, lib/email.ts, lib/fleet-release-notify.ts
- FOUND commits: 62a026e8, c7f799c0, 61808c0c, ae07ef58

---
*Phase: 99-partner-updates-cancellations*
*Completed: 2026-12-21*
