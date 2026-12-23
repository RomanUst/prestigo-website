# Phase 102: GNet sign-off of the Farm In direction

Status: NO SIGN-OFF RECORDED

## Rules of this file

- Filled only from what the owner reports or from read-only reads of production. Nothing is written by hand without that.
- No passenger data, no partner contact, no price, no credential.
- No request has been sent and no sign-off has been given.

## Draft of the request

To: support@grdd.net, from the work mailbox.

Subject: Prestigo - request for the Farm In certification sign-off

> Hello,
>
> Prestigo (rideprestigo.com) has completed the Farm In certification steps and asks for your sign-off of the Farm In direction.
>
> - Integration Robot: certification report [report id], run on [date]. To our reading it has no failure, no warning and no "needs review" item left for us to fix.
> - FI-8 (account number mapping): run with your second test sender on [date], report [report id].
> - LV-1 (real trip with a partner on another platform): GNet reservation [reservation id], completed on [date].
>
> Could you confirm in a reply that the Farm In direction is signed off for Prestigo? If anything is still open on your side, please name the check and what you need from us.
>
> [Only if FI-17 is still shown as a warning:] FI-17 (GPS during the trip) is still shown as a warning because [reason in one sentence]. Does this warning block the sign-off?
>
> Thank you,
> Prestigo

- Send it only after FI-8 and LV-1 are graded (D-16).
- Fill the square brackets, and delete the FI-17 paragraph if it does not apply.
- The e-mail carries no price, no password and no passenger data.

```text
(sent with the date, or not sent)
signoff_request=
```

## Sign-off record

Rule: the e-mail itself stays in the work mailbox and is never copied here (D-17).

```text
(the date GNet wrote the sign-off)
signoff_date=
(name or role as they sign)
signoff_by=
(the sentence that states the sign-off, word for word; if the request asked about FI-17, GNet's answer to it goes on one line under this one, word for word)
signoff_sentence=
(where the full e-mail is kept)
full_email_kept_where=
(yes only when the four lines above are filled and the sentence states the sign-off; no when GNet names open points, listed under the line)
signoff_recorded=
(yes with the date, only after the sign-off is recorded)
cert03_ticked=
```

## After the sign-off (D-18)

The test reservations are removed only after `signoff_recorded=yes` (D-18), and CERT-03 is ticked after the sign-off, not after the purge.

```text
(who releases the evidence hold and how, or that the test reservations are kept, in the owner's words with the date)
hold_release_decision=
(written before any release, from read-only reads: clear when the partner record of the pilot's reservation is not among the senders to release and is not marked as test, and no test-marked reservation sits on a partner that is not a test sender; otherwise what was found - then nothing is released)
pilot_partner_check=
(the test senders)
hold_released_for=
(three counts: removable, kept as evidence, blocked)
purge_listing_before=
(yes: no pilot partner and no real partner in it)
owner_read_list=
(not needed; or the senders whose hold was put back on, by whom and when)
hold_put_back=
(the run id and the count, or not run)
purge_delete=
(three counts: removable, kept as evidence, blocked)
purge_listing_after=
```
