# Phase 103 — account register

apple_account=organisation  # 2026-12-29, Membership details shown by the owner: enrolled as Organization, entity ChelAutoTrans s.r.o, he is the Account Holder
apple_membership_until=renewal-pending  # the page still shows the old renewal date 2025-10-04 (membership had lapsed); a yearly renewal was ordered 2026-12-29 and is processing. Re-read the date once Apple applies it; auto-renew is off
duns=have  # inferred: Apple enrols an organisation only with a D-U-N-S number; the owner has not stated it himself
play_account=unknown
play_warnings=unknown
app_name=unknown
app_id=unknown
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
