# Feature Research

**Domain:** Store-published driver app (iOS + Android) for a chauffeur service, built on the existing driver PWA cabinet
**Milestone:** v7.0 Mobile App (only the new app is covered)
**Researched:** 2026-12-25
**Confidence:** MEDIUM-HIGH (store rules taken from Apple's and Google's own pages; competitor behaviour is thinner; some platform details are from prior knowledge and marked)

**How to read the confidence marks**

- **[O]** = read on an official Apple / Google / Firebase page on 2026-12-25. The pages were read through a fetch tool that summarises them with a small model, so re-open the page before quoting it in a store form. The GSD confidence seam rates every `webfetch` result LOW regardless of the source; [O] records the source type instead.
- **[T]** = third party (developer forum, vendor listing, user review).
- **[A]** = prior knowledge, not re-checked in this session. Verify during phase planning.

---

## Critical Findings (read first)

### 1. Apple may refuse a public App Store listing for an own-drivers app. Ask for Unlisted distribution.

App Review rejects apps meant for one organisation that are submitted for public distribution, under guideline 3.2 (developer reports [T]; the current guideline text does not spell this rule out [O]). Apple's **Unlisted App Distribution** puts the app on the App Store but reachable only by direct link, with no search or category listing. Apple's own audience examples include employee resources, partners and business affiliates [O]. It fits own drivers and subcontractor drivers on personal phones.

- Submit the first build for review with "intended for unlisted distribution" in Review Notes, and file the unlisted request form at the same time. A request is declined if the app has not been submitted or is in a beta state [O].
- Do not choose "Private" (Custom App through Apple Business). It needs the organisation ID of each company that installs it [O], which does not fit subcontractors.
- The app must block unauthorised use itself, because anyone with the link can install it [O]. The sign-in already does.
- Budget time: developers report repeated 3.2 rejections while an unlisted request waits [T].
- **Owner decision needed:** "drivers install from the App Store" then means "from a link we send them".

Google Play has no such problem for a login-gated app; a normal production listing is fine [A].

### 2. The demo account needs work in the product, not only a password.

Both stores need a working sign-in for reviewers. Apple asks for demo account info and a live back end [O]. Google asks for reusable credentials, valid at any time and from any place, that bypass one-time codes [O]. The app signs in only with a 6-digit email code that dies after 10 minutes (`lib/driver-cabinet/auth.ts`). So release 1 needs:

1. A server-side review account with a fixed code, limited to one driver row marked **Test driver** (Phase 100 flag).
2. Demo rides that regenerate themselves: always one pending offer, one upcoming ride and one ride that can be stepped to "completed", because the reviewer consumes them.
3. Demo bookings with no card hold, no client email and no GNet push. The test flag changes nothing GNet sees (`lib/gnet-test-flag.ts`), so demo bookings must not be partner bookings.
4. A way for the reviewer to reach the location feature. Position sharing runs only on partner trips, so a demo ride must show the same screen and permission prompt while the server discards the fix. Without this, the reviewer sees a location permission with no visible use.

### 3. Release 2 may not need Google's background location approval at all.

Google's separate declaration applies to background location. Android lets a `location` foreground service **started while the app is visible** run on with only the normal while-in-use permission; `ACCESS_BACKGROUND_LOCATION` is needed only to start it from the background [O]. iOS likewise keeps updates coming with When In Use authorisation plus the Location background mode, when the session is started in the foreground [O]. So the design "start on **On my way**, stop on **Completed** / no-show" needs no "Always" permission on either platform.

Still required for release 2 on Android: the foreground service declaration in Play Console, with a description and a demo video per service type [O]. Google says a foreground service whose access is equivalent to background access falls under the background rules [O], so keep the service tied to the driver's tap and the trip. **Confirm this in release-2 planning.** It can remove the largest store risk in the draft plan.

---

## Feature Landscape

Complexity: LOW / MEDIUM / HIGH. Release: **R1** = first submission (early March 2027), **R2** = update.

### Table Stakes (Users Expect These)

#### A. Parity with the cabinet (all need the driver API first)

| Feature | Rel | Complexity | Notes and dependency on the cabinet |
|---|---|---|---|
| Authenticated, versioned JSON driver API | R1 | HIGH | Blocks everything. Offer, ride and profile lists are server-rendered pages today. Steps and position are tied to `trip_token`; the app should use session auth and the same rules (`advance_booking_status`, phone visibility, test flag). |
| Email-code sign-in | R1 | LOW | Reuse `request-code` / `verify`, returning a bearer token instead of a cookie. The code screen must survive switching to the mail app and accept paste. |
| Stay signed in | R1 | LOW-MED | **Gap:** sessions expire 30 days after creation and are never renewed. A driver can be signed out before a 04:00 pickup. Use rolling expiry (renew on use); keep instant revocation via `cabinet_enabled`. Store the token in Keychain / Keystore. |
| Offers: accept / decline | R1 | LOW | An offer already taken or withdrawn needs a plain "no longer available" state. |
| Upcoming and past rides, ride details, You tab | R1 | LOW-MED | Own fee only; never client price or order source. |
| Trip screen: one button per strict step, stop marks, no-show request with server lock times, partner-change acknowledgement | R1 | MEDIUM-HIGH | The web trip screen is about 1,500 lines of state; the step rules must stay on the server. |
| Passenger list, call / SMS, phones only from one hour before pickup | R1 | LOW | The server keeps withholding the number; do not ship it early and hide it on the phone. |
| Navigation hand-off (Google Maps, Waze) | R1 | LOW | Reuse `lib/driver-nav-url.ts`. Only the destination goes into the URL. Add Apple Maps on iOS [A]. |
| Name sign full screen | R1 | LOW | Screen stays on, brightness up, landscape, **works without signal** (cache the names when the ride loads). |
| Help chat and "Call the office" | R1 | MEDIUM | Chat is the Chatwoot widget, so a web view for this one screen. If it allows attachments, camera / photo purpose strings are needed; otherwise turn attachments off. |
| Foreground position to GNet on partner trips | R1 | MEDIUM | Parity with `useDriverPosition`. **It pauses while the driver is in Waze or the screen is locked**, as on the web. Show the existing "paused" state. |

#### B. Push, the main reason to have an app

| Feature | Rel | Complexity | Notes |
|---|---|---|---|
| Native push for new offers, changes, cancellations, vehicle release | R1 | MEDIUM | Callers today: offer notify, partner change / cancel (`lib/gnet-partner-notify.ts`), fleet release, vehicle change. **Gap:** I found no driver push on an admin edit or cancel of a direct booking. Email stays as the second channel. |
| Ride reminders by push (for example evening before, 2 h before) | R1 | MEDIUM | New for push: driver reminders are email only (`reminder-24h`, `reminder-2h` via QStash). Schedule on the server; Android exact alarms are restricted (`USE_EXACT_ALARM` is for alarm and calendar apps [O]). |
| Permission flow: explain first, then ask; visible warning when alerts are off | R1 | LOW | Android 13+ installs with notifications off [O]. Apple: the app must still work without push, and push should not carry sensitive personal data [O]. Keep the current lock-screen rule (no passenger name, fee, reference or token). |
| Sound and channels | R1 | LOW-MED | A distinct offer sound. Android channels: Offers, Reminders, Changes and cancellations (high), Trip in progress (low). A channel's sound is fixed once created [A]. |
| Tap opens the right screen (deep link), also when the app was closed | R1 | MEDIUM | Test cold start on both platforms. |
| App re-reads state from the server on every open | R1 | LOW | Push is not a queue: APNs keeps only one stored notification per app for an offline phone [O]. Set an expiry that matches the offer. |
| Delivery tracking: sent, rejected by APNs / FCM, **opened or acknowledged by the driver**; office warning if an offer or a changed ride is not acknowledged in N minutes | R1 | MEDIUM-HIGH | A push service accepting a message does not prove the phone showed it [O, Expo docs]. Acknowledgement plus office follow-up is the real safety net. A device-side "delivered" receipt is possible (iOS notification service extension on alerts with `mutable-content` [O]; Android data message [A]) but is extra work and never complete. |
| Push token lifecycle | R1 | LOW | Register on sign-in, delete on sign-out and on driver disable, prune dead tokens. **Stop web push for a driver with the app**, or he gets every alert twice. |

**What happens when the app is closed**

| State | iOS | Android |
|---|---|---|
| In background or closed by the system | Alert shows [A] | Notification shows [A] |
| Swiped away | Alert still shows [A]; silent background pushes stop until reopened [O] | Varies by maker; some (Xiaomi, Samsung, Huawei, OnePlus and others) kill background apps aggressively [T] |
| Force-stopped in system settings | n/a | Nothing arrives until the app is opened again [O] |
| Focus / silent switch | Time Sensitive passes Focus but not the silent switch [O] | Do Not Disturb and channel settings apply [A] |
| Phone offline or off | One stored notification only [O] | Delivered later within the message lifetime [A] |

Use iOS **Time Sensitive** only for things happening now or within the hour (imminent pickup, change to today's ride); Apple says so and the user can switch it off [O]. It is a normal Xcode capability, not a special approval [O]. On Android send user-visible alerts as high priority; FCM may downgrade high-priority messages that show nothing [O].

#### C. Weak or no signal, battery

| Feature | Rel | Complexity | Notes |
|---|---|---|---|
| Upcoming rides and the active trip readable offline, with "updated at" time | R1 | MEDIUM | Airport halls and car parks. Encrypted or app-private storage; wipe on sign-out and after the trip. A phone number not yet released by the one-hour rule will not be there offline; "Call the office" covers it. |
| A step tap is never lost silently | R1 | LOW-MED | No queue yet: show "not sent", a Retry button, and keep the last confirmed status. |
| Steps queued offline, sent once, in order, with the tap time | R2 | HIGH | Uber's pattern: persist the queue, apply locally, roll back with a clear message when the server refuses [T]. Needs an idempotency key and `occurred_at` on the step endpoint, offline copies of the lock rules, and GNet / payment capture that tolerate delay. **Put both fields into the API in R1** so it does not have to change under installed apps. |
| Position with the screen locked, during an active trip only | R2 | HIGH | See finding 3. Android shows a permanent notification; iOS shows the location indicator. |
| Battery care | R1/R2 | LOW-MED | GPS only between On my way and completion; keep the current 30 s send pace; stop at the end of the trip. Do not ask for battery optimisation exemption directly: Play policy forbids it unless the core function is harmed [O]. |

#### D. Store-app basics

| Feature | Rel | Complexity | Notes |
|---|---|---|---|
| Minimum supported version / forced update | R1 | LOW | The web deploys instantly; installed apps do not. v8.0 Events will change the API. |
| Crash reporting | R1 | LOW | Already in the draft Phase 103. Scrub names, phones, addresses, coordinates. |
| Privacy policy link inside the app | R1 | LOW | Required by Apple [O]. **The current policy (`content/pages/en/privacy.json`) does not describe driver data, location or push tokens.** |
| Account deletion request in the You tab | R1 | LOW | See "Store requirements". |
| Review account and self-resetting demo rides | R1 | MEDIUM | Finding 2. |
| App version and "send test alert" | R1 | LOW | Lets the office diagnose "I got nothing" without guessing. |

### Differentiators (Competitive Advantage)

The "competitor" here is the web cabinet plus email. These make drivers prefer the app.

| Feature | Value | Rel | Complexity | Notes |
|---|---|---|---|---|
| Email links open the app (universal / app links) | Fixes the accepted limit that "Open in cabinet" opens a browser | R1 | LOW-MED | Needs `/.well-known/apple-app-site-association` and `assetlinks.json`. The next-intl middleware matcher must not swallow them (the first has no extension). |
| Notification health check | Shows: permission off, channel muted, maker's battery killer | R1 | MEDIUM | Short per-maker instructions for Samsung and Xiaomi. |
| Accept / decline from the notification | One tap on the lock screen | R2 | MEDIUM | Require unlock for Accept; handle "offer gone". |
| Live Activity (iOS) / ongoing trip notification (Android) | Return from Waze to the next step in one tap | R2 | MEDIUM | [A]. Android gets the notification with the foreground service. |
| Biometric app lock (optional) | Protects passenger data on a shared or lost phone | later | LOW | A lock over the stored session, never a replacement for sign-in. Adds `NSFaceIDUsageDescription` [A]. |
| Local backup reminder scheduled on the phone | Fires without signal | R2 | LOW-MED | Inexact timing is enough. |
| Push when the office replies in help chat | Driver does not have to keep the chat open | later | MEDIUM | Chatwoot webhook to driver push; the web cabinet lacks it too. |

### Anti-Features (Commonly Requested, Often Problematic)

| Anti-Feature | Why Requested | Why Problematic | Alternative |
|---|---|---|---|
| Web view wrapper of the cabinet | Fastest | Apple 4.2 rejects a repackaged website [O] | Native screens; web view only for help chat |
| Critical alerts | "Must ring even on silent" | Needs an Apple entitlement; Apple describes it for health and safety [O] | Time Sensitive, custom sound, office calls on no acknowledgement |
| Full-screen "incoming call" offer | Ride-hailing habit | Android 14+ enables it by default only for calling and alarm apps [O] | High-importance channel. Offers here are pre-booked, not 15-second races |
| "Always" / background location permission | "See where drivers are" | Play declaration and video, blocked updates if refused [O]; battery; staff monitoring duties under GDPR and Czech labour law [A, check with counsel] | Trip-bound foreground service |
| Always-on fleet map for the office | Visibility | Same as above | Position only during an active trip |
| Self-registration or social sign-in | "Easier onboarding" | Self-registration triggers mandatory account deletion [O]; social login triggers Apple 4.8 [O] | Office invites; email code |
| Automatic steps by geofence | Fewer taps | A wrong step moves money and tells the partner something false | Manual steps; at most a gentle reminder later |
| Earnings, payouts, ratings, client price | Common in ride apps | Owner: drivers see no client price or source | Own fee per ride only |
| Built-in turn-by-turn navigation | "Stay in one app" | Large cost, worse than Waze | Hand-off |
| Analytics / advertising SDKs | Habit | Longer privacy labels, possible tracking prompt | Crash reporting and server logs only |
| Eight-language app | The site has it | No driver need stated; cabinet is English | English; decide on Czech later |
| Tablet, CarPlay, Android Auto, watch | "Nice to have" | Extra screenshots, review and testing | Phone only |
| Shifts, standby, event jobs | Coming in v8.0 | Delays March | Keep the API and job model open for a second job type |

---

## Store Requirements (checked 2026-12-25)

### Account deletion

| Store | Rule | Applies to us? |
|---|---|---|
| Apple [O] | An app that supports account creation must offer deletion inside the app. Deactivation alone is not enough. A manual process is acceptable if the user is told how long it takes. Outside highly regulated fields, do not force a phone call, email or support chat. State what is kept for legal reasons. | By the letter no: the app has no sign-up, the office creates accounts. In practice reviewers have asked a login-only business app for it [T]. **Build it.** |
| Google [O] | In-app path **and** a web link, when the user can create an account in the app. | By the letter no. Add the web section anyway; the Data safety form asks about deletion requests. |

Recommendation: "Delete my account" in the You tab, confirm, record the request, sign out everywhere, tell the driver what is kept (trip and invoice records) and for how long. Add a driver section to the existing data-deletion page, which speaks only to customers today. LOW complexity.

### Permission purpose strings

iOS rejects or crashes without a clear purpose string for each protected resource used [O]. Apple also requires consent before collecting location and an explanation in the app [O].

| Item | R1 | R2 |
|---|---|---|
| `NSLocationWhenInUseUsageDescription` | Yes: "Prestigo Driver sends your car's position to the booking partner during a partner trip." | Update the text to say it continues with the screen locked until the trip ends |
| iOS `UIBackgroundModes: location` | No. Do not declare what is not used | Yes (guideline 2.5.4: background modes only for their purpose [O]) |
| `NSLocationAlways...` | No | No (finding 3) |
| `NSFaceIDUsageDescription`, camera, photos | Only if biometrics or chat attachments ship [A] | Same |
| Android `ACCESS_FINE_LOCATION` + `COARSE`, `POST_NOTIFICATIONS` | Yes | Yes |
| Android `FOREGROUND_SERVICE` + `FOREGROUND_SERVICE_LOCATION` | No | Yes, with Play declaration and video [O] |
| `ACCESS_BACKGROUND_LOCATION` | No. Check that no library adds it | No |

### Background location declaration (only if `ACCESS_BACKGROUND_LOCATION` is ever added) [O]

One core feature only; in-app prominent disclosure before the system prompt containing the word "location" and "even when the app is closed or not in use"; a video of 30 seconds or less; updates can be blocked until approved.

For any sensitive permission, show an in-app disclosure right before the system prompt, with accept and decline [O]. Do this for location in R1.

### App privacy labels (Apple) and Data safety form (Google)

Both must match what the app and its libraries actually send [O]. Draft answers:

| Data | Collected | Linked to driver | Purpose | Note |
|---|---|---|---|---|
| Name, email, phone | Yes | Yes | App functionality, account management | |
| Precise location | **Yes, from R1** | Yes | App functionality | Goes to GNet, a third party. Google exempts from "sharing" a transfer the user expects or has consented to after a prominent disclosure [O]; declaring it as shared is the cautious choice |
| Chat messages | Yes | Yes | App functionality (support) | |
| Push token / installation ID | Yes | Yes | App functionality | Device or other IDs |
| Crash logs, diagnostics | Yes | Depends on setup | App functionality | Declare the SDK's collection |
| Step taps and times | Yes | Yes | App functionality | |
| Tracking / advertising | **No** | | | No tracking prompt |

Passenger data shown to the driver comes from the server, not from the phone. A privacy policy URL is required by both [O]. Apps built with third-party SDKs also need Apple privacy manifest reasons for listed APIs [O].

### Review credentials, listing, account

| Item | Apple | Google |
|---|---|---|
| Demo sign-in | Demo account and live back end, or a demo mode with prior approval [O 2.1] | "Sign-in details" declaration: reusable, always valid, bypasses one-time codes, in English [O] |
| Screenshots | 1 to 10 per size; iPhone medium Dynamic Island size (1179x2556 or 1206x2622) is the mandatory one; 13" iPad only if iPad is supported [O]. Must show the app in use, not the login screen [O 2.3.3] | At least 2 (phone 2 to 8), icon 512x512, feature graphic 1024x500 [O] |
| Screenshot content (project rule) | Demo data only: no real passenger, no prices | Same |
| Forms | Privacy labels, age rating questionnaire [O], privacy policy URL, support URL, export compliance [A] | Privacy policy, Ads (none), Sign-in details, Target audience (adults), Content rating, Data safety [O] |
| EU trader status | Must be declared and verified; the company's phone and email show on the product page [O] | Company details shown on the listing [A] |
| Build level | Xcode 26 / iOS 26 SDK or later since 2026-04-28 [O] | Target API 36 or higher for new apps since 2026-08-31 [O] |
| Testing gate | TestFlight | The 12-tester / 14-day closed test is stated for **personal** accounts created after 2023-11-13 [O]; ours are organisation accounts. Confirm in Play Console |

### Quoted store rules

Source: developer.apple.com/app-store/review/guidelines ("Last Updated: October 16, 2026").

DATA_k7Qm2xVd_START
5.1.1(v): "If your app supports account creation, you must also offer account deletion within the app."
4.2: "Your app should include features, content, and UI that elevate it beyond a repackaged website."
4.5.4: "Push Notifications must not be required for the app to function, and should not be used to send sensitive personal or confidential information."
DATA_k7Qm2xVd_END

Source: support.google.com/googleplay/android-developer/answer/15748846.

DATA_R3nf8LpZ_START
"Your sign-in details must be accessible at all times, reusable, and valid regardless of user location."
DATA_R3nf8LpZ_END

Source: developer.android.com/develop/background-work/services/fgs/service-types.

DATA_w9Tc4HbE_START
"you cannot create a location foreground service while your app is in the background, unless you've been granted the ACCESS_BACKGROUND_LOCATION runtime permission."
DATA_w9Tc4HbE_END

---

## Feature Dependencies

```
Driver API (versioned, token auth, rolling session)
    ├──requires──> existing rules: advance_booking_status, phone window, test flag, driver_sessions
    ├──> Sign-in ──> Offers / Rides ──> Trip screen ──> Navigation, Name sign, Foreground position
    ├──> Device registration ──> Native push ──> Acknowledgement ──> Office warning
    │                                 └──> Push reminders (QStash, next to the reminder emails)
    └──> Review account + demo rides ──> Store submission

Offline read cache (R1) ──> Offline step queue (R2)
Idempotency key + occurred_at in step endpoint (R1) ──> Offline step queue (R2)
Foreground position (R1) ──> Locked-screen position (R2)
Privacy policy + deletion page driver sections (site, R1) ──> Store forms
Universal links (.well-known on the site) ──enhances──> Offer email, push
Native push ──conflicts──> Web push for the same driver (duplicates)
Unlisted distribution request ──requires──> first App Review submission
```

### Dependency Notes

- **Site work is part of the app milestone:** API, privacy and deletion pages, `.well-known` files, review account, reminders. The web cabinet must keep working throughout; it is the fallback.
- **Drivers without `cabinet_enabled`** still use the token trip link. The app is for cabinet drivers; own and subcontractor drivers who should install it need to be invited.
- **Review and beta depend on finished demo data**, so build the review account with the API, not in the release phase.
- **v8.0** will add job types. Make list items typed and let old app versions skip unknown types.

---

## MVP Definition

### Launch With (Release 1)

- [ ] Driver API with rolling sessions, device registration, idempotency and `occurred_at` fields
- [ ] Sign-in, offers, rides, trip screen, stops, no-show, passengers, navigation, name sign, help, You tab
- [ ] Native push: offers, changes, cancellations (including direct bookings), reminders; sound; permission flow; web push de-duplication
- [ ] Sent / acknowledged tracking with office warning
- [ ] Offline reading of rides and name sign; failed step visible with Retry
- [ ] Foreground position for partner trips, with disclosure and purpose string
- [ ] Forced-update check, crash reporting, test alert
- [ ] Privacy policy and deletion updates, account deletion request
- [ ] Review account with self-resetting demo rides; Unlisted request; store forms and screenshots

### Add After Validation (Release 2)

- [ ] Position with the screen locked, trip-bound, without background location permission
- [ ] Offline step queue
- [ ] Accept from notification, Live Activity, local backup reminder

### Future Consideration

- [ ] Biometric lock, chat reply push, Czech UI
- [ ] Shifts, standby, event jobs (v8.0)

**If March gets tight:** cut in this order: notification health screen, universal links, office warning automation (keep recording acknowledgements and show them in the admin). Do not cut the review account, the reminders' and offers' push, or offline name sign.

## Feature Prioritization Matrix

| Feature | User Value | Implementation Cost | Priority |
|---|---|---|---|
| Driver API | HIGH | HIGH | P1 |
| Cabinet parity screens | HIGH | HIGH | P1 |
| Native push for offers and changes | HIGH | MEDIUM | P1 |
| Push reminders | HIGH | MEDIUM | P1 |
| Acknowledgement and office warning | HIGH | MEDIUM | P1 |
| Rolling session | HIGH | LOW | P1 |
| Offline read, name sign | HIGH | MEDIUM | P1 |
| Review account and demo rides | Gate for release | MEDIUM | P1 |
| Deletion request, privacy text | Gate for release | LOW | P1 |
| Universal links | MEDIUM | LOW | P2 |
| Notification health check | MEDIUM | MEDIUM | P2 |
| Locked-screen position | HIGH | HIGH | P1 for R2 |
| Offline step queue | MEDIUM | HIGH | P1 for R2 |
| Notification actions, Live Activity | MEDIUM | MEDIUM | P2 |
| Biometric lock | LOW | LOW | P3 |

## Competitor Feature Analysis

| Feature | Blacklane for Chauffeurs | DriverAnywhere (Limo Anywhere) | Our Approach |
|---|---|---|---|
| Offers | Offers tab; push opens the offer; price and flight shown [T] | Accept / reject assignments [T] | Same flow; own fee only |
| Trip status | Status updates, maps [T] | Status updates, trip times [T] | Strict single-button steps (already built) |
| Pickup sign | Digital pickup sign [T] | Greeting signs [T] | Name sign, offline |
| Location | Precise location linked to user; may run while closed [T] | May run while closed; duty status [T] | Trip-bound only |
| Messaging / calendar | Help centre [T] | Dispatch messaging, calendar sync [T] | Existing help chat; calendar export deferred |
| User complaints | Late or silent alerts, offers gone on arrival [T] | Unreliable notifications; users ask for louder tones and pre-trip reminders [T] | Make alert reliability the measured goal of R1 |

## Open Questions

- Unlisted distribution: owner accepts a link-only listing? Is approval granted to us? (Apple decides.)
- Who gets the office warning, through which channel, after how many minutes? Which reminder times?
- Do subcontractor drivers install the app (decides how many get cabinet access)?
- Is Release 2 position for partner trips only (as today), or for all trips? All trips would be new collection with its own disclosure and staff-monitoring question.
- Android phones drivers actually carry (decides the maker-specific tests).
- Not researched: review turnaround times, app name availability, how Apple treats the location prompt on a demo trip.

## Sources

All checked 2026-12-25.

**Apple [O]**
- https://developer.apple.com/app-store/review/guidelines/
- https://developer.apple.com/support/offering-account-deletion-in-your-app/
- https://developer.apple.com/support/unlisted-app-distribution/
- https://developer.apple.com/custom-apps/
- https://developer.apple.com/app-store/app-privacy-details/
- https://developer.apple.com/help/app-store-connect/reference/screenshot-specifications
- https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements
- https://developer.apple.com/news/upcoming-requirements/
- https://developer.apple.com/design/human-interface-guidelines/managing-notifications
- https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns
- https://developer.apple.com/documentation/usernotifications/pushing-background-updates-to-your-app
- https://developer.apple.com/documentation/usernotifications/unnotificationserviceextension
- https://developer.apple.com/documentation/corelocation/handling-location-updates-in-the-background
- https://developer.apple.com/documentation/uikit/requesting-access-to-protected-resources

**Google / Android / Firebase [O]**
- https://support.google.com/googleplay/android-developer/answer/13327111 (account deletion)
- https://support.google.com/googleplay/android-developer/answer/15748846 (review credentials)
- https://support.google.com/googleplay/android-developer/answer/9799150 (background location)
- https://support.google.com/googleplay/android-developer/answer/11150561 (prominent disclosure)
- https://support.google.com/googleplay/android-developer/answer/13392821 (foreground service, full-screen intent)
- https://support.google.com/googleplay/android-developer/answer/10787469 (Data safety)
- https://support.google.com/googleplay/android-developer/answer/9859455 (App content)
- https://support.google.com/googleplay/android-developer/answer/14151465 (testing requirement)
- https://support.google.com/googleplay/android-developer/answer/13161072 (exact alarms)
- https://support.google.com/googleplay/android-developer/answer/9866151 (listing assets)
- https://developer.android.com/develop/sensors-and-location/location/background
- https://developer.android.com/develop/background-work/services/fgs/service-types
- https://developer.android.com/develop/ui/views/notifications/notification-permission
- https://developer.android.com/training/monitoring-device-state/doze-standby
- https://developer.android.com/google/play/requirements/target-sdk
- https://firebase.google.com/docs/cloud-messaging/android/message-priority
- https://firebase.google.com/docs/cloud-messaging/flutter/receive

**Third party [T]**
- https://developer.apple.com/forums/thread/801768 and /thread/823664 (3.2 rejections; the second seen only as a search result)
- https://apps.apple.com/app/id6477878216 (Blacklane for Chauffeurs)
- https://partner-help.blacklane.com/en/articles/8790726-how-do-i-use-the-offers-screen
- https://apps.apple.com/us/app/id1457011954 (DriverAnywhere)
- https://www.uber.com/blog/driver-app-optimistic-mode
- https://docs.expo.dev/push-notifications/sending-notifications/
- https://dontkillmyapp.com/

**Code read:** `lib/driver-cabinet/`, `app/api/driver/`, `app/(internal)/driver/`, `lib/gnet-test-flag.ts`, cron routes, `vercel.json`, `content/pages/en/privacy.json` and `data-deletion.json`.

---
*Feature research for: chauffeur driver app (iOS + Android), v7.0*
*Researched: 2026-12-25*
