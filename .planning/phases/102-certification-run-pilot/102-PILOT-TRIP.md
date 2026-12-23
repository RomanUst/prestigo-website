# Phase 102: pilot trip (LV-1)

Status: NOT RUN

## Rules of this file

- This file holds the date, the GNet reservation id, the partner's platform name, each status with its time and the grade, and nothing else - no passenger, no partner contact, no price (D-15). The other fields below only state the set-up of the trip, who graded it and when, and where the evidence is kept.
- The pilot is a real trip: its partner record is never marked as test and the trip is never purged (D-13).
- Filled only from what the owner reports or from read-only reads of production. Nothing is written by hand without that.
- Nothing has been run for this record yet.

## The trip

```text
(the date of the trip)
pilot_date=
(GNet's own id of the reservation - not our booking reference and not a name; plan 102-13 finds the pilot's partner record by this id, read-only, before any evidence hold is released, so this line must be filled)
gnet_reservation_id=
(the platform's name only - not the partner company's name, no contact person)
partner_platform=
(must be off)
partner_record_test_mark=
(on or off)
position_sharing_during_pilot=
```

## Statuses

The time is in Prague time. Under "Delivered to GNet": yes or no. In the row "reservation received" the cell holds our answer to the arriving reservation (the acknowledgement GNet received), not a status push.

| Step | Time (Prague) | Delivered to GNet |
|---|---|---|
| reservation received |  |  |
| CONFIRMED |  |  |
| ASSIGNED |  |  |
| EN_ROUTE |  |  |
| ON_LOCATION |  |  |
| PASSENGER_ON_BOARD |  |  |
| COMPLETE |  |  |
| CLOSE with charge lines |  |  |

## Grade

```text
(as GNet states it)
lv1_verdict=
(Pass or not Pass)
lv1_grade=
(the role at GNet)
graded_by=
(the date of the grade)
grade_date=
(where the evidence is kept, never its content)
evidence_kept_where=
```
