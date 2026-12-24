# Phase 102: FI-8 with GNet's second test sender

Status: NOT RUN

## Rules of this file

- Filled only from what the owner reports or from read-only reads of production. Nothing is written by hand without that.
- No passenger data, no price, no credential.
- Nothing has been run for this record yet.

## The test mark of the second sender (D-12)

The second sender is marked as test before its first reservation when its account number is known in time. When the partner record only appears with the first reservation, it is marked right after, and that first reservation is named in the field for the purge (`first_reservation_before_mark`).

## Fields

```text
(the date of GNet's reply)
gnet_reply_date=
(what GNet says about the second sender being set up, with the date if it gives one)
second_sender_ready=
(the test account as GNet names it)
second_sender_account=
(yes or no)
account_known_before_first_reservation=
(added ahead with Add partner, or created on arrival)
second_partner_record=
(before the first reservation, right after the first reservation, or no)
second_sender_marked_test=
(none, or our booking reference of the reservation that must go into the purge)
first_reservation_before_mark=
(what the owner saw: the second sender's record has an account number that differs from every record the robot already has)
two_records_seen=
(the date the account-number scenario was run)
scenario_date=
(the id of the robot's certification report)
scenario_report_id=
(as the report words it)
fi8_verdict=
(Pass or not Pass)
fi8_grade=
(whether the office mail about a new partner arrived; relevant when the record was created on arrival)
new_partner_mail_received=
(whether the New partner chip was seen; relevant when the record was created on arrival)
new_partner_chip_seen=
(whether the owner marked the partner as reviewed)
partner_marked_reviewed=
(where the evidence is kept, never its content)
evidence_kept_where=
(for a grade that is not Pass: the kind by D-11 and the next move; otherwise anything worth keeping)
notes=
```
