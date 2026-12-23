---
phase: 102-certification-run-pilot
plan: 02
subsystem: documents
tags: [gnet, certification, records, templates, sign-off]

requires:
  - phase: 102-certification-run-pilot (plan 01)
    provides: the form of a record file, 102-ROBOT-RUNS.md
  - phase: 99-partner-updates-cancellations
    provides: hold file 99-11-LIVE-APPLY.md, layout of an e-mail draft for the owner
  - phase: 100-certification-tooling-evidence
    provides: hold file 100-26-LIVE-APPLY.md
  - phase: 101-driver-gps-to-gnet
    provides: hold file 101-11-LIVE-APPLY.md
provides:
  - "Empty gate file 102-DEPLOY-GATE.md (status GATE CLOSED) for plan 102-08"
  - "Empty record 102-FI8-SECOND-SENDER.md for plan 102-10"
  - "Empty record 102-PILOT-TRIP.md for plan 102-11"
  - "102-SIGNOFF.md with the English draft of the sign-off request and the empty sign-off record, for plans 102-12 and 102-13"
affects: [102-05, 102-06, 102-07, 102-08, 102-09, 102-10, 102-11, 102-12, 102-13]

actuals:
  tokens: 2800
  tasks: 2
  commits: 2
commits: 2
plan_head_before: 24091dfd8a020e6516c29754aacc0662987f77ba
plan_head_after: dba9191e12552ed75aed6e4a6807d9125b937fbe

tech-stack:
  added: []
  patterns:
    - "Record file: title, status line that says nothing was run, rules, then key lines in text blocks with a bracket line above each key and nothing after the equals sign"

key-files:
  created:
    - .planning/phases/102-certification-run-pilot/102-DEPLOY-GATE.md
    - .planning/phases/102-certification-run-pilot/102-FI8-SECOND-SENDER.md
    - .planning/phases/102-certification-run-pilot/102-PILOT-TRIP.md
    - .planning/phases/102-certification-run-pilot/102-SIGNOFF.md
  modified: []

key-decisions:
  - "Bracket lines name the value forms the live plans write (for example 'right after the first reservation', 'not_run', 'off'), so the later greps match"
  - "The pilot record's rule line has a second sentence: the set-up, grader and evidence fields are not facts about passenger or partner"
  - "CERT-03 is not marked complete: only GNet's recorded sign-off meets it (plan 102-12)"

requirements-completed: []

coverage:
  - id: D1
    description: "Four record files with every field of the plan, empty, each saying that nothing has been run"
    requirement: "CERT-03"
    verification:
      - kind: other
        ref: "grep loops of the Task 1 and Task 2 verify commands: every status line and key present, no value after any equals sign, no amount, token or phone-looking number"
        status: pass
    human_judgment: false
  - id: D2
    description: "English draft of the sign-off request to support@grdd.net, word for word as in the plan"
    requirement: "CERT-03"
    verification:
      - kind: other
        ref: "diff of the draft in 102-SIGNOFF.md against the draft in 102-02-PLAN.md, quote signs removed: no difference; only address support@grdd.net"
        status: pass
    human_judgment: true
    rationale: "The owner sends this e-mail himself; its wording is his to accept."

duration: 2 min
completed: 2026-12-23
status: complete
---

# Phase 102 Plan 02: Record files of the live steps and the sign-off request draft Summary

**Four empty records for the live days (deploy gate, FI-8 run, pilot trip, sign-off) and the English e-mail that asks GNet for the Farm In sign-off; nothing is marked run, passed or sent.**

## Performance

- **Duration:** about 2 min of writing and checks (start recorded 2026-12-23T17:59:59Z)
- **Completed:** 2026-12-23T18:01:48Z
- **Tasks:** 2
- **Files created:** 4

## Task Commits

1. **Task 1: the gate before the first run and the FI-8 record** - `6a22783b` (docs)
2. **Task 2: the pilot record, the sign-off record and the draft of the request** - `dba9191e` (docs)

## Record fields later plans refer to

All files are in `.planning/phases/102-certification-run-pilot/`. The fifth record, `102-ROBOT-RUNS.md`, was made by plan 102-01.

### 102-DEPLOY-GATE.md (`Status: GATE CLOSED`; filled by plan 102-08, read by 102-09)

`hold_decision`, `owner_answers_recorded`, `apply_116_117`, `apply_121_122`, `apply_123`, `schema_reload`, `code_released`, `position_sharing_at_release`, `latency_check`, `checks_97_98`, `checks_99`, `checks_100`, `checks_101_phone`, `checks_95_96_deferred`, `sender_marked_test`, `test_driver_marked`, `fleet_vehicle_ready`, `test_calendar`, `purge_listing`, `position_check_a`, `upstash_check`, `position_switch`, `gate`.

`position_check_a`, `upstash_check` and `position_switch` are written on deploy day as `not_run`, `not_run`, `off`. Only Task 3 of plan 102-08 writes `gate=open` and changes the status to `GATE OPEN`.

### 102-FI8-SECOND-SENDER.md (`Status: NOT RUN`; plan 102-10)

`gnet_reply_date`, `second_sender_ready`, `second_sender_account`, `account_known_before_first_reservation`, `second_partner_record`, `second_sender_marked_test`, `first_reservation_before_mark`, `two_records_seen`, `scenario_date`, `scenario_report_id`, `fi8_verdict`, `fi8_grade`, `new_partner_mail_received`, `new_partner_chip_seen`, `partner_marked_reviewed`, `evidence_kept_where`, `notes`.

### 102-PILOT-TRIP.md (`Status: NOT RUN`; plan 102-11)

`pilot_date`, `gnet_reservation_id`, `partner_platform`, `partner_record_test_mark`, `position_sharing_during_pilot`, `lv1_verdict`, `lv1_grade`, `graded_by`, `grade_date`, `evidence_kept_where`.

Table `Step | Time (Prague) | Delivered to GNet` with the rows: reservation received, CONFIRMED, ASSIGNED, EN_ROUTE, ON_LOCATION, PASSENGER_ON_BOARD, COMPLETE, CLOSE with charge lines.

### 102-SIGNOFF.md (`Status: NO SIGN-OFF RECORDED`; plans 102-12 and 102-13)

- Draft section: `signoff_request`.
- Sign-off record: `signoff_date`, `signoff_by`, `signoff_sentence`, `full_email_kept_where`, `signoff_recorded`, `cert03_ticked`.
- After the sign-off: `hold_release_decision`, `pilot_partner_check`, `hold_released_for`, `purge_listing_before`, `owner_read_list`, `hold_put_back`, `purge_delete`, `purge_listing_after`.

## Decisions Made

See `key-decisions`. They add wording only; no field was added, dropped or renamed.

## Provisional owner choices

- The gate file itself is a planner addition (D-05): one line opens the first robot run. Plan 102-07 lists it on the owner page.
- The wording of the e-mail draft and of the record files.

## Deviations from Plan

None - plan executed exactly as written. No product code, test, Phase 95 to 101 file, ROADMAP or REQUIREMENTS hand edit. Nothing was sent, run or pushed.

## Issues Encountered

None.

## Note for plans 102-05 and 102-11

In the pilot table, the row "reservation received" has a "Delivered to GNet" cell that has no status push behind it. Plan 102-11 asks for a time and a delivery state on all eight rows but says what "Delivered to GNet" means only for the seven statuses. The procedure (S11) or the live plan should say what goes into that one cell (for example "yes" when GNet's request was answered with success), or that it stays as a dash.

## Known Stubs

None that block this plan. Every empty line is meant to stay empty until its live day.

## Next Phase Readiness

102-03 is next (section S6.1 of the procedure). No live step can start while the hold on migrations 116, 117, 121, 122 and 123 stands.

## Self-Check: PASSED

- FOUND: the four record files
- FOUND: 6a22783b
- FOUND: dba9191e
