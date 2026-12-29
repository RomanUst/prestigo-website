# Phase 103 — account register

apple_account=membership-ordered  # 2026-12-29: the owner showed the Apple order page (Apple Developer Program, yearly membership, status "arriving"). Entity type (organisation or individual) NOT yet confirmed; activation pending
apple_membership_until=about 2027-12-29 (ordered 2026-12-29; exact date from Membership details once active)
duns=unknown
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
