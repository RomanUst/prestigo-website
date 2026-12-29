# Phase 103 — account register

apple_account=organisation  # 2026-12-29, Membership details shown by the owner: enrolled as Organization, entity ChelAutoTrans s.r.o, he is the Account Holder
apple_membership_until=renewal-pending  # the page still shows the old renewal date 2025-10-04 (membership had lapsed); a yearly renewal was ordered 2026-12-29 and is processing. Re-read the date once Apple applies it; auto-renew is off
duns=have  # confirmed 2026-12-29: shown in the Play Console organisation details (digits not recorded)
play_account=organisation  # 2026-12-29, console shown by the owner: account type corporate, organisation ChelAutoTrans s.r.o., D-U-N-S on file with Google
play_warnings=(1) ACCOUNT MAY BE CLOSED FOR INACTIVITY: act by 2027-02-19 (Play Console policy centre, read 2026-12-29): verify the e-mail and phone on the account details page AND publish an app or an update on Google Play; (2) trader status must be confirmed by 2027-02-01; (3) developer name change to rideprestigo.com under review (Transfersline.com shown until approved); (4) the one existing app "Transfersline.com" (a third-party client app, last update 2024-12-26, 2 active devices) carries 2 policy violations
app_name=Prestigo Chauffeur  # the owner, 2026-12-29: not "Prestigo Driver"
app_id=com.rideprestigo.chauffeur  # the owner, 2026-12-29, his own value; permanent after the first upload
iphone_model_ios=unknown
android_model_version=unknown
expo_org=unknown
sentry_region=unknown
sentry_org=unknown
sentry_project=unknown
sentry_dsn=unknown
apple_ready=unknown
play_ready=unknown
play_production_open=unknown

## Legend

- apple_account: none | individual | organisation
- duns: have | requested | none
- play_account: none | personal | organisation
- expo_org, sentry_org, sentry_project: short names, or `later`
- sentry_region: must read `eu`
- sentry_dsn: public by design (it ships inside every copy of the app), so it may be written here
- apple_ready is written by plan 103-08; play_ready and play_production_open are copied by plan 103-12 from the record of plan 103-09

Rule: states only. No e-mail, no phone number, no D-U-N-S digits, no secret.
