# Phase 103 — Google Play inactive-account deadline (binding for plan 103-09)

play_inactivity_deadline=2027-02-19
play_trader_status_deadline=2027-02-01
internal_target_date=2027-01-31

Read in the owner's Play Console on 2026-12-29 (policy centre, "Unused account") and checked against Play Console Help on 2026-12-30:
- "Closure of inactive developer accounts": support.google.com/googleplay/android-developer/answer/11605267
- "Enforcement Process", dormant accounts: support.google.com/googleplay/android-developer/answer/9899234

## What Google asks (both are required)
1. Verify the contact e-mail address and phone number on the Account details page (owner only: codes).
2. Create and publish an app, or publish an update: the help page ends the steps with uploading a new bundle and names Internal app sharing, Internal testing and Closed testing as allowed ways to upload. A production release is not stated as required.

## Reading used by this phase
- The help page does not say whether the release must pass review. One of its inactivity criteria is "never submitted an app for review", and internal testing mostly skips review. So an internal-testing upload alone is treated as NOT proven enough.
- Plan 103-09 therefore does both: the internal-testing release it already plans, and one release of the same build to a **closed testing** track, which is sent for review. Then the owner checks that the warning on the Play Console home page and in the policy centre is gone. If it is still there one week after the closed-testing release is approved, escalate to a production release of release 1 for Android before 2027-02-19 (review may take 7 days or longer).
- Target: closed-testing release sent for review by 2027-01-31. This is a hard date of the phase, ahead of everything that does not serve it.
- Trader status (EU) must be declared by 2027-02-01, and nothing can be published without it: it comes before the upload.

## If the deadline is missed
The account is closed, the registration fee is not refunded, Play Console data is lost; it is not a policy termination and a new account may be created (new fee, new organisation verification). No extension or appeal is documented.

## Not confirmed
- That a testing-track release clears the warning (no official sentence, no confirming report found).
- The organisation account is not under the "12 testers for 14 days" rule (that is for personal accounts created after 2023-11-13), so production is open to it without a closed test; unverified on this account until `play_production_open` is read in plan 103-09.
- The existing app "Transfersline.com" has 2 policy violations; their content was not opened.

## Progress
- 2026-12-30: condition 1 met. The owner showed the account page with both contact e-mails and both phone numbers verified, then changed the public developer e-mail and confirmed it again (his statement). Not re-checked by the assistant.
- 2026-12-30: trader status on the account page reads "company that is not a trader". Flagged to the owner as probably wrong for a company releasing an app for its business; his decision, open.
