# Phase 102: GNet Integration Robot runs

Status: NO RUN RECORDED

## Rules of this file

- Filled only from what the owner reports or from read-only reads of production.
- One block per run. A run is never repeated just to see the same result (D-06).
- No passenger data, no price, no credential.
- The column "Evidence kept where" says where the evidence is kept, never its content.

## Run 1

```text
run_1_date=
run_1_report_id=
run_1_started_by=
run_1_code_commit=
run_1_position_sharing=
run_1_cases_run=
```

### Step 0 - before any graded case (D-05 step 3)

```text
(the test reservation put on its way for the position check: an open reservation of the robot's sender, or the name of the robot case started only for this, with the words "preparation, not graded"; "none" when step 0 was skipped)
run_1_step0_reservation=
(success, refused 401, refused 403, failed, or "skipped by the owner's decision")
run_1_step0_position_check=
(the reading of the Phase 101 page, or not_run)
run_1_step0_upstash=
("on" with the date of the new release, or off)
run_1_step0_position_switch=
```

The graded cases of a run start only when its four step-0 lines hold a value. A preparation case has no row in the table below and no verdict.

### Verdicts

| Check | Grade | Baseline | Verdict in this report | Ours to fix | Evidence kept where | Note |
|---|---|---|---|---|---|---|
| FI-1 Endpoint answers | Blocking | Pass (one timeout after deploy) |  |  |  |  |
| FI-2 Reservation number stored | Blocking | Pass |  |  |  |  |
| FI-3 Pickup time preserved | Blocking | Needs review |  |  |  |  |
| FI-4 Addresses preserved | Blocking | Needs review |  |  |  |  |
| FI-5 Passengers preserved | Blocking | Needs review |  |  |  |  |
| FI-6 Vehicle type mapped | Blocking | Needs review |  |  |  |  |
| FI-7 Notes land in the right places | Warning | Needs review |  |  |  |  |
| FI-8 Account number mapping | Blocking | Not run |  |  |  |  |
| FI-9 Full lifecycle arrives | Blocking | Pass |  |  |  |  |
| FI-10 Only documented codes, in order | Blocking | Pass |  |  |  |  |
| FI-11 No updates after the trip ends | Warning | Pass |  |  |  |  |
| FI-12 Price on confirm | Warning | Pass |  |  |  |  |
| FI-13 Chauffeur details at assignment | Blocking | Needs review |  |  |  |  |
| FI-14 Vehicle detail | Blocking | Pass |  |  |  |  |
| FI-15 Closing charges | Blocking | Pass |  |  |  |  |
| FI-16 Driver change handled | Warning | Warning |  |  |  |  |
| FI-17 GPS during the trip | Warning | Needs review |  |  |  |  |
| FI-18 Expected outcome | Blocking | Pass |  |  |  |  |
| FI-19 UPDATE answered | Blocking | Pass |  |  |  |  |
| FI-20 UPDATE applied | Blocking | Needs review |  |  |  |  |
| FI-22 Explicit cancel answer | Blocking | Pass |  |  |  |  |
| FI-23 Cancel answer matches dispatch | Blocking | Needs review |  |  |  |  |
| FI-24 Silent after cancel | Blocking | Pass |  |  |  |  |
| FI-26 Pickup in the past refused | Blocking | Pass |  |  |  |  |
| FI-27 Vehicle type not offered refused | Blocking | Pass |  |  |  |  |
| FI-30 Lost NEW acknowledgement | Blocking | Needs review |  |  |  |  |
| CX-1 Transaction used for one direction | Blocking | Pass |  |  |  |  |
| CX-3 Evidence from the certified GNet ID | Warning | Pass |  |  |  |  |
| LV-1 Real trip with a partner on another platform | Blocking | Not run |  |  |  |  |

### Result of the run

```text
run_1_not_run_list=
run_1_ours_to_fix=
run_1_questions_to_gnet=
(cleared, or "warning" because the position check failed, or "warning" because sharing was left off, D-10)
run_1_fi17_case=
run_1_graded=
```

## Open items (D-11)

Kind is one of: our behaviour, evidence in the wrong form, GNet's reading of its rule.

| Check | Kind | Action | Where tracked | Closed in run |
|---|---|---|---|---|

## Later runs

A later run copies the block "Run 1" as "Run N" with the prefix `run_N_`. Its step-0 lines read "as in run M" unless step 0 was done again.
