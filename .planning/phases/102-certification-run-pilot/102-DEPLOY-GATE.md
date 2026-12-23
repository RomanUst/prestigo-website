# Phase 102: gate before the first robot run

Status: GATE CLOSED

## Rules of this file

- Filled only from what the owner reports or from read-only reads of production. Nothing is written by hand without that.
- No passenger data, no price, no credential. A test driver is written by first name only, never with a phone number.
- Nothing has been run or applied for this gate yet.

## What this gate points at

The steps live elsewhere and are not repeated here. This file holds only one line per thing that must be true before the first robot run.

The three hold plans and the hold file that proves each apply:

- plan 99-11 (migrations 116 and 117): `99-partner-updates-cancellations/99-11-LIVE-APPLY.md`
- plan 100-26 (migrations 121 and 122): `100-certification-tooling-evidence/100-26-LIVE-APPLY.md`
- plan 101-11 (migration 123): `101-driver-gps-to-gnet/101-11-LIVE-APPLY.md`

The check lists of Phases 95 to 101, by file name: `95-UAT.md`, `96-UAT.md`, `97-UAT.md`, `98-UAT.md`, `98-OWNER-ACTIONS.md`, `99-UAT.md`, `99-OWNER-ACTIONS.md`, `100-UAT.md`, `100-OWNER-ACTIONS.md`, `101-OWNER-ACTIONS.md`.

## Fields

```text
(lift or keep, the date, in the owner's words)
hold_decision=
(yes when the questions of 102-OWNER-ACTIONS.md have his answers)
owner_answers_recorded=
(the date; the proof is in 99-partner-updates-cancellations/99-11-LIVE-APPLY.md)
apply_116_117=
(the date; the proof is in 100-certification-tooling-evidence/100-26-LIVE-APPLY.md)
apply_121_122=
(the date; the proof is in 101-driver-gps-to-gnet/101-11-LIVE-APPLY.md)
apply_123=
(the schema reload after the applies, with its date)
schema_reload=
(the date and the released commit)
code_released=
(must be off)
position_sharing_at_release=
(owner-run: scripts/gnet-farmin-latency-check.sh, PASS or FAIL)
latency_check=
(97-UAT.md, 98-UAT.md, 98-OWNER-ACTIONS.md section 3: run, or the open items by number)
checks_97_98=
(99-UAT.md, 99-OWNER-ACTIONS.md section 5: run, or the open items by number)
checks_99=
(100-UAT.md, 100-OWNER-ACTIONS.md section 6: run, or the open items by number)
checks_100=
(101-OWNER-ACTIONS.md section 8: run, or the open items by number)
checks_101_phone=
(the deferred items of 95-UAT.md and 96-UAT.md: run, or the open items by number)
checks_95_96_deferred=
(the partner records switched to test sender)
sender_marked_test=
(the drivers marked as test, by first name only)
test_driver_marked=
(the vehicles ready in Fleet, by make and model)
fleet_vehicle_ready=
(set, or not wanted)
test_calendar=
(three counts: removable, kept as evidence, blocked)
purge_listing=
(written as not_run on deploy day: the position check is step 0 of the robot run, plan 102-09, and its outcome is recorded in 102-ROBOT-RUNS.md, never here)
position_check_a=
(written as not_run on deploy day, for the same reason)
upstash_check=
(written as off on deploy day: the switch is set only in step 0 of the robot run, after a successful position check)
position_switch=
(open or closed)
gate=
```

## Rule of the gate

The gate is open only when all of this holds:

- the hold is lifted;
- the three applies and the schema reload are proven in their hold files;
- the code is released with position sharing off;
- the timing check passed;
- the sender is marked as test, the test driver is marked and a fleet vehicle is ready;
- the purge listing shows nothing removable;
- every `checks_` line says where it stands;
- the three position lines read `not_run`, `not_run` and `off`.

Why those three values: the position check needs a test reservation that is on its way, so it is not part of deploy day. It is step 0 of the robot run (plan 102-09), done after the gate is open and before any graded case, and the outcome of the check, the Upstash reading and the state of the switch are written into `102-ROBOT-RUNS.md`.

Once the gate reads open, no line of this file is changed. A check list item that itself needs a robot reservation, or position sharing switched on, is not required before the first run: it is named as open on its line. This file copies no step of the hold files or the check lists.

Who may write `gate=open`: only Task 3 of plan 102-08, after its checks.
