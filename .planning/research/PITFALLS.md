# Pitfalls Research

**Domain:** Adding a store-published driver app (iOS + Android) to an existing web product (Next.js + Supabase + Vercel, web driver cabinet stays as fallback)
**Milestone:** v7.0 Mobile App. Release 1 (submit early March 2027): cabinet parity plus native push, no background location. Release 2: position with screen locked, steps queued offline.
**Researched:** 2026-12-25
**Confidence:** MEDIUM-HIGH. Store rules were read on Apple's and Google's own pages; codebase collisions were read in the repo; device behaviour and library details need testing on real phones.

**Claim markers used below**

| Marker | Meaning |
|--------|---------|
| **[V]** | Read on the vendor's own page, or in this repo, on 2026-12-25 |
| **[I]** | My inference or engineering judgement from verified facts |
| **[U]** | Unverified: training knowledge or a page that could not be read. Check before relying on it |

(The GSD `classify-confidence` seam rates the `webfetch` provider LOW whatever the page; the markers above say what was actually read.)

## Read first: five findings that change the roadmap

1. **Sign-in by email code cannot pass review as it is.** A reviewer cannot read a driver's mailbox, and the first trip step is time-locked by the start gate. A reviewer path must be built into the API (Pitfall 1).
2. **The native app cannot call the existing cabinet routes.** `middleware.ts` requires an `Origin` header on `/api/driver/cabinet` and answers 403 without it (Pitfall 4). [V]
3. **Release 1 as listed loses a live function.** The web trip screen sends the driver's position to GNet with the screen open (switched on 2026-12-25). "Position" is in none of the release 1 parity items, so partner trips run from the app would send nothing (Pitfall 6). [V]
4. **Draft phase 106 mixes release 1 work (push) with release 2 work (position, offline queue), and sits before the only release phase (107).** Split it: alerts before release 1; position and weak signal after it (Pitfall 10). [I]
5. **The public App Store listing is the wrong channel for an invite-only app.** Plan for Apple's unlisted distribution from the start (Pitfall 3). [V]

---

## Critical Pitfalls

### Pitfall 1: The reviewer cannot get in, or gets in and cannot do anything

**What goes wrong:**
Rejection on first submission (Apple 2.1 App Completeness, Google sign-in details requirement). Apple says more than 40% of unresolved review issues relate to 2.1. [V]

**Why it happens:**
- Sign-in is a 6-digit code mailed to the driver, valid 10 minutes, each new request deleting the previous code (`lib/driver-cabinet/auth.ts`). [V]
- Only `cabinet_enabled` drivers get a code; unknown addresses get the same 200 and no mail. [V]
- A reviewer with an empty account sees empty lists. Even with a ride, "On my way" stays locked until 2 h plus travel time before pickup (`lib/start-gate.ts`). [V]
- Both stores require access to the whole app: Apple an active demo account or demo mode; Google reusable credentials that bypass one-time codes, always valid, from any location, in English (quotes Q1, Q2). [V]

**How to avoid:**
- Build one reviewer identity in phase 104: a test driver with a fixed code stored only as a server secret, accepted for that one address only, rate limited as usual, with a kill switch.
- Reuse the v6.0 test flags (`drivers` test driver, `bookings.is_test`) so reviewer trips never touch statistics, the calendar, GNet, payments or real drivers. [V that the flags exist]
- A daily job (or the sign-in itself) re-creates fresh demo offers and a ride whose start gate is already open, resets it after completion, and uses fictional passenger names.
- Demo trip must exercise: offer accept and decline, every step, navigation, name sign, help chat, no-show block, cash confirmation.
- Put the same credentials into App Store Connect review notes and Play Console "App access". Keep them working for as long as the app is listed: updates are reviewed too.

**Warning signs:** the reviewer path is "we will send the code if they ask"; the demo ride has a fixed date; nobody has signed in with the reviewer account on a clean phone this week.

**Phase to address:** 104 (server path and demo data), 107 (notes and dry run).

---

### Pitfall 2: Parity built as web pages in a shell (Apple 4.2)

**What goes wrong:**
The fastest route to parity is a WebView around `/driver`. Apple rejects apps that are not more than a repackaged website (quote Q3); 4.2.2 names web clippings and link collections. [V]

**Why it happens:**
The cabinet already works, its lists are server-rendered, and there is no JSON API, so wrapping looks free.

**How to avoid:**
- Native screens for sign-in, offers, rides, trip screen, profile and name sign, fed by the new API.
- Device functions a browser tab does not give: native push with actions and channels, secure token storage, cached ride list that opens without signal, keep-awake name sign, open-in-navigation chooser.
- A WebView is acceptable for one secondary screen (help chat, privacy page), not for the core flow. [I]
- Say in the review notes what is native and who the users are.

**Warning signs:** a plan task reads "embed the existing page"; airplane mode shows a browser error page; screenshots look like the website.

**Phase to address:** 105.

---

### Pitfall 3: Choosing the distribution channel at submission time

**What goes wrong:**
A public app that only invited drivers can use risks "not enough lasting value / small niche market" (Apple App Review page) and confuses passengers who install it. [V for the warning, I for the risk level] Choosing Apple's Custom (private) distribution first is hard to undo: moving to unlisted then needs a new app record. [V]

**How to avoid:**
- Apple: submit with public distribution set, state in Review Notes that unlisted distribution is intended, and file the unlisted request. Requests are declined if the app was not submitted to App Review or is in a beta state. Unlisted apps suit limited audiences including part-time staff, partners and affiliates, which covers subcontractor drivers. Anyone with the link can install, so the app must rely on its own sign-in. [V]
- Google: an ordinary production listing, described plainly as "for Prestigo chauffeurs". Private distribution through managed Google Play needs managed devices, which drivers' own phones and subcontractors will not have. [I]
- Before submission: DSA trader status verified (apps without it are removed from the EU App Store; address, phone and email are shown publicly), all agreements accepted, seller name is chelautotrans s.r.o., app name free and 30 characters or fewer. [V]

**Warning signs:** "we will decide public or private later"; App Store Connect still shows a banner about agreements or trader status.

**Phase to address:** 103 (decision and account checks), 107 (request and listing).

---

### Pitfall 4: The native client hits web-only security assumptions

**What goes wrong:**
403 "Origin header required" on every call, or, worse, someone removes the CSRF rule to make the app work and weakens the web cabinet.

**Why it happens:**
`CSRF_STRICT_ORIGIN_REQUIRED` includes `/api/driver/cabinet`; auth there is an `SameSite=Lax` cookie read by `getDriverSession()`. A native client sends no browser `Origin`. [V]

**How to avoid:**
- New prefix (for example `/api/driver/app/v1/`) with `Authorization: Bearer` only. It must ignore cookies, so it needs no CSRF Origin rule: native networking stacks can keep cookies on their own [U], and an API that accepts either cookie or token re-opens CSRF.
- Do not loosen the existing prefixes. Do not have the app fake an `Origin` header.
- Token auth maps to the same `driver_sessions` hashes and the same per-request `cabinet_enabled` check. [V that both exist]
- Treat the new routes as security work: tests, `security:` commit, rate limits keyed by session as well as IP (drivers share carrier IPs; `verify` allows 10 per IP and fails closed). [V for the limits, I for the carrier effect]
- Keep the status gate test: the new routes call `lib/driver-trip-step.ts`, `lib/driver-offer.ts`, `lib/no-show.ts`, never write `bookings` themselves.

**Warning signs:** works in a browser test tool with cookies, fails on the phone; a diff touches the CSRF arrays to remove an entry.

**Phase to address:** 104.

---

### Pitfall 5: Web cabinet and app drift apart

**What goes wrong:**
A rule changes in the cabinet and not in the app (start gate, no-show wait, cash states, what a driver may see and when). Or a server deploy breaks app versions that stay on phones for weeks.

**Why it happens:**
- Vercel deploys on every merge; app users update when they update. [I]
- The step request schema is a union of `.strict()` objects: a newer app sending one extra field to an older handler gets 400. [V]
- A new booking status or trip action reaches an old app that has no case for it.
- "Trip steps" hides six different writes: `step`, `note`, `request_no_show`, `ack_partner_change`, `confirm_cash`, `stop_mark`. Stop marks feed GNet charge lines. Forgetting one is a silent loss. [V]

**How to avoid:**
- One rule, one function: move everything the server pages compute (lists, visibility, labels, available action, lock reason) into `lib/driver-cabinet/*` returning a view model; the web page renders it and the API serialises it. The app decides nothing about money, time gates or visibility.
- The server sends the list of allowed actions and ready-made Prague-time labels; the app renders what it is told. Phones abroad or with wrong clocks then cannot disagree with the office.
- Versioned API, additive changes only; unknown status or action must render as "open in the web cabinet / update the app", never crash.
- `minSupportedVersion` in every response plus a "please update" screen, built into release 1. It cannot be added to builds already installed.
- Contract tests run both surfaces against the same fixtures. Write a parity checklist and add to `CLAUDE.md`: any change under `app/(internal)/driver` or `lib/driver-cabinet` states what it does for the app.
- The fallback works only if it stays tested: keep the cabinet in the test suite and in the release UAT.

**Warning signs:** a date or wait calculation appears in app code; an API handler copies a query from a page instead of sharing it; no one can say which app versions are in the field.

**Phase to address:** 104 (shared functions, version gate), 105 (parity checklist), every phase after.

---

### Pitfall 6: Release 1 is a step back from the web cabinet

**What goes wrong:**
Position to GNet stops for partner trips done in the app. A driver who taps an emailed offer or trip link lands in the web, so he works in two places and gets two sets of alerts.

**Why it happens:**
Position sharing lives in `useDriverPosition.ts` on the web trip page and is foreground only. [V] The release 1 parity list does not include it. Emails carry web links. [V]

**How to avoid:**
- Decide explicitly in requirements: either release 1 includes foreground-only position while the trip screen is open (When In Use / foreground permission only, no background declaration on either store), or drivers are told to run GNet trips from the web until release 2. I recommend the first. [I]
- Release 1 therefore still needs a location purpose string and privacy entries if it includes position.
- Universal Links / App Links for `/driver/...` so emails open the app; the web page stays as fallback. See Pitfall 12 for the middleware trap.
- List every cabinet and trip-screen function and tick it: including the name sign tablet link, help chat, navigation chooser, partner-change "Seen", cash confirmation.

**Warning signs:** the parity list was written from memory, not from the route and component files.

**Phase to address:** 105 (scope decided when 105 is planned, before 104's API is frozen).

---

### Pitfall 7: Treating push as delivery

**What goes wrong:**
An offer or a cancellation never reaches the driver and the office believes it did.

**Why it happens (platform rules):**
- APNs is best effort, may reorder, and keeps only one stored notification per app for an unreachable device (quote Q4). Two offers and a cancellation sent to a phone in a tunnel can arrive as one. [V]
- Device tokens change on restore, new device and reinstall; Apple says not to cache them and to register at each launch. APNs answers 410 for dead tokens. [V]
- FCM: an Android registration inactive for 270 days expires and sends fail with `UNREGISTERED`. Firebase is also moving from registration tokens to Firebase Installation IDs: check which the chosen SDK gives before designing the table. [V]
- Android 13+: notifications are off until the user allows them. [V]
- Android channel importance and sound cannot be changed by the app after the channel is created; only a new channel id can. [V]
- High-priority FCM messages that do not produce a visible notification get deprioritised, judged over 7 days. [V]
- Several Android makers (Huawei, Xiaomi, OnePlus, Samsung and others) kill background apps beyond stock behaviour (community site dontkillmyapp.com). [V that the list says so; effect per model U]
- Apps unused for a few months are hibernated: relevant to occasional subcontractors. [V]
- iOS "provisional" authorisation delivers quietly (no sound, no lock screen): wrong for ride offers. Critical alerts need a special entitlement requested from Apple; do not plan on getting it. [V]
- Time Sensitive level breaks through Focus and the user can turn it off [V]; it needs its own capability in the build [U].

**How to avoid:**
- Push is a hint; the server state is the truth. The app re-reads offers and rides on every open, resume and notification tap.
- Delivery tracking means a receipt from the device, not from Apple/Google/a push service: record `sent`, `accepted by provider`, `received on device`, `opened`. On iOS a notification service extension is what lets a receipt be sent without the app being open [I from V docs]; choose the stack with this in mind in 103.
- Escalate: offer not received or not answered within N minutes means office alert and the existing email. Email stays the guaranteed channel, as `push.ts` already says. [V]
- Token table: one row per install, tied to the session, `last_seen_at`, platform, environment (sandbox/production, a common source of `BadDeviceToken` [U]); delete on 410 / `UNREGISTERED`, sign-out, driver disabled.
- Channels: separate ids for offers, trip changes and general; decide sound and importance before the first beta.
- Distinct collapse ids per assignment so a cancellation replaces its own offer and nothing else.
- Keep the existing lock screen rule (no passenger name, fee, reference or token, D-12) [V]; Apple 4.5.4 also forbids sensitive data in push. [V]
- Do not gate the app behind "allow notifications": push must not be required for the app to function (Apple 4.5.4, 5.1.2). Show a persistent warning banner instead. [V]
- Do not use full-screen intent (only calling and alarm apps get it by default on Android 14+) [V] and do not request battery optimisation exemption from code: Play prohibits it unless the core function is broken without it. Give a per-maker settings guide instead. [V for the policy]
- Web push and native push for the same driver will double up: when a device receipt exists for the native app in the last N days, skip web push; never skip email.

**Warning signs:** "sent" count used as "delivered"; tests only on one Pixel or one iPhone on Wi-Fi with the app open; nobody has tested after swiping the app away or overnight.

**Phase to address:** 104 (token and receipt tables), 106-alerts (before release 1).

---

### Pitfall 8: Sessions, tokens and ex-drivers

**What goes wrong:**
Drivers are thrown out every 30 days, or a disabled driver's phone keeps receiving offers.

**Why it happens:**
The session has a fixed 30-day expiry that is not extended on use [V]. `sendDriverPush` selects by `driver_id` only, without checking `cabinet_enabled` or a session [V]. A code sign-in in a mobile app means switching to the mail app and back.

**How to avoid:**
- Sliding or refreshable session for the app (longer idle limit), stored in Keychain / Keystore, not plain storage.
- Code screen survives backgrounding and supports one-time-code autofill.
- Push tokens cascade with the session; disabling a driver deletes both.
- "Sign out this phone" and an admin "sign out all devices" for a lost phone.
- Handle restored-backup and reinstall cases where stored secrets are stale or unreadable [U]: fall back to sign-in, never crash.

**Warning signs:** a 401 leaves a spinner; token rows with no session.

**Phase to address:** 104.

---

### Pitfall 9: Offline queue sends steps twice, out of order, or with the wrong time

**What goes wrong:**
Duplicate or skipped statuses, queued steps applied to a reassigned or cancelled trip, and, most costly here, **wrong money and partner data**.

**Why it happens:**
- All times are stamped by the server at arrival: `driver_mark_stop` uses `now()` and takes no time parameter; no-show availability counts from the `on_location` log row; `completed_at` is set by the status RPC. [V]
- So four taps flushed together give a stop with zero waiting minutes in the GNet CLOSE charge lines, a no-show timer that starts late, and partner statuses bunched at one instant. [I]
- Current answers: same-status replay is 200; any other mismatch is 409 `step_conflict`; a terminal trip is 400 `invalid_token`; step limit is 20 requests per window. A naive queue retries these forever or drops them silently. [V]

**How to avoid:**
- Decide the contract in phase 104 even though the queue ships in release 2, because the strict schema rejects new fields later: every write carries a client-generated `action_id` and `occurred_at`; the server stores both received and occurred time, de-duplicates on `action_id`, and clamps `occurred_at` (not in the future, not before the previous step, bounded age). Client time is evidence, not truth: money rules decide which to use, and a large gap is flagged to the office.
- One FIFO queue per assignment, persisted to disk before the UI shows success; send one at a time, next only after a definite answer.
- Classify answers: applied or already-past means drop and continue; conflict or gone means stop the whole queue for that trip, re-read server state and tell the driver; network, 429, 5xx means retry with backoff.
- Online only: accept/decline offer, cash confirmation, no-show request. [I]
- Show "not sent yet" on every queued step; the office board should be able to see "driver offline".
- Never carry a queue across sign-out or driver change.

**Warning signs:** an optimistic UI with no pending marker; no test for "admin changed the status while the phone was offline"; stop durations of 0 minutes.

**Phase to address:** 104 (idempotency and time contract), 106-weak-signal (release 2).

---

### Pitfall 10: Background location leaks into release 1, or release 2 is blocked

**What goes wrong:**
Release 1 is held for Google's background location declaration or rejected by Apple 2.5.4; or the release 2 update is blocked while the event approaches.

**Why it happens:**
- A library or config plugin adds `ACCESS_BACKGROUND_LOCATION` or the iOS `location` background mode without anyone deciding it. [I]
- Google reviews builds on **all** active tracks, including closed and open testing, so a beta of release 2 already needs the declaration. [V]
- The declaration needs: one single feature, a video (about 30 s) showing it and the disclosure, a prominent in-app disclosure containing the word "location" and a phrase such as "even when the app is closed or not in use", privacy policy in app and listing, working test credentials. Without approval, updates can be blocked. [V]
- A foreground service is not automatically a way round it: see quote Q5. [V]
- Apps targeting Android 14+ must declare each foreground service type in Play Console with description and video. [V]

**How to avoid:**
- Order: push (release 1) then beta and release then position and queue. Keep release 2 native code off the release branch until release 1 is approved.
- A CI or release check on the merged Android manifest and iOS `Info.plist`: release 1 contains no `ACCESS_BACKGROUND_LOCATION` and no `location` background mode.
- For release 2, prototype the narrower design first: tracking starts only from the driver's "On my way" tap, runs as a location foreground service with a visible notification, stops at completion, without requesting `ACCESS_BACKGROUND_LOCATION`. Google says foreground service use started by the user and ended with the task is reviewed separately, unless it amounts to background location. [V] Whether this trip case counts as equivalent is Google's judgement: unverified until submitted. Prepare the background declaration material anyway.
- iOS: ask When In Use and use background location updates with a background activity session; do not ask "Always" unless testing proves it necessary. [I from V docs; the chosen library may require Always for background tasks, see Pitfall 11]
- Apple 5.1.5: notify and obtain consent before collecting location, explain the purpose in the app; purpose strings must be specific (5.1.1). [V]
- Submit release 2 at least six weeks before the event, or decide in advance that the event runs on release 1 plus the web. [I]

**Warning signs:** a permission dialog in release 1 offers "Allow all the time"; Play Console shows a "Sensitive permissions" declaration task after uploading a release 1 build.

**Phase to address:** 103 (manifest check), 107 (release 1 audit), 106-position (release 2).

---

### Pitfall 11: Position stops and nobody notices

**What goes wrong:**
The driver locks the phone, the trail ends, the partner sees a frozen car.

**Why it happens:**
- iOS suspends background apps unless the background mode and session are set up; after termination the app must restart location services itself. [V]
- Android: a foreground service needing while-in-use permission generally cannot be started from the background (`SecurityException`); background location without a foreground service is limited to a few updates per hour. [V]
- Expo's location docs, if that stack is chosen: background location stops when the user terminates the app; iOS "Allow Once" makes a later background request fail silently; its background methods are documented with the background permission flow (iOS "Always"). [V for the page; whether a foreground-started session works without "Always" must be spiked]
- Maker battery killers (Pitfall 7).

**How to avoid:**
- Start tracking only while the app is on screen, from the step tap.
- The server, not the phone, judges health: "active trip, no position for N minutes" shows in admin and notifies the driver.
- Persist trip state so a restarted app resumes; test force-quit, reboot, low power mode, Do Not Disturb, two hours locked, on the drivers' actual phone models on the road.
- Keep the existing server pacing and no-coordinates-in-logs rules of the position route. [V]
- Stop tracking on completion, cancel, reassignment and sign-out, including when the app learns of it by push.

**Warning signs:** tested only at a desk, on a charger, with the debugger attached (which keeps apps alive [U]).

**Phase to address:** 103 (spike), 106-position.

---

### Pitfall 12: The website returns 404 for the files that link it to the app

**What goes wrong:**
Universal Links and App Links never verify; emails keep opening the browser.

**Why it happens:**
The middleware matcher excludes only `svg|png|jpg|jpeg|gif|webp|avif|ico|txt|xml|webmanifest`. `/.well-known/apple-app-site-association` (no extension) and `/.well-known/assetlinks.json` (`.json`) therefore go through next-intl locale routing, the same class of bug that 404'd robots and sitemap (CLAUDE.md rule). [V for the matcher; I for the outcome, confirm on a preview]

**How to avoid:**
- Exclude `.well-known/` in the matcher (leave the `security.txt` behaviour intact), add a test, check production returns 200 JSON with no redirect.
- `assetlinks.json` must carry the **Google-held app signing key** fingerprint, not only the upload key. [V]

**Warning signs:** links open the app in a debug build but not from the store build.

**Phase to address:** 103 (matcher), 105 (links).

---

### Pitfall 13: Signing keys, certificates and accounts lost or lapsed

**What goes wrong:**
No update can be shipped, push stops, or the app disappears from the store.

**Facts:**
- An expired Apple membership removes apps from download and blocks updates; installed copies keep working. Only the Account Holder can renew. [V]
- The APNs `.p8` key can be downloaded once [V]; token keys do not expire [V]; TLS push certificates do [U on the exact period].
- With a valid membership, an expired or revoked distribution certificate does not affect apps already on the App Store but blocks uploads signed with it. [V]
- Play App Signing: Google holds the app signing key; a lost upload key can be reset. A self-managed signing key that is lost cannot. [V]

**How to avoid:**
- Company-owned Account Holder identity with 2FA and a second admin; auto-renew on; expiry date in the office calendar (a lapse before the May event would be the worst timing).
- Use Play App Signing with a Google-generated key; APNs token key, not certificates.
- One written inventory: every key, where it lives, who can rotate it, expiry. Stored outside the repo (`~/.config/prestigo/` pattern) with an offline copy. Add `*.p8 *.p12 *.keystore *.jks google-services.json GoogleService-Info.plist` handling to `.gitignore` and the pre-commit secret scan (the Firebase config files are not strong secrets but the server service-account JSON is).
- If a cloud build service holds the credentials, export a copy. [I]

**Warning signs:** a key exists only on one laptop; the Apple account is someone's personal email.

**Phase to address:** 103.

---

### Pitfall 14: Over-the-air updates used as a way past review

**What goes wrong:**
Rejection or removal, or a pushed bundle that crashes installed builds.

**Rules:**
- Apple: downloaded interpreted code must not change the app's primary purpose or bypass security (licence 3.3.1(B), quote Q6); guideline 2.5.2 bars downloading code that introduces or changes features. [V] Read them together and keep OTA to fixes. [I]
- Google: no self-update outside Play and no downloaded executable code; interpreted code is excepted but must not allow policy violations. [V]
- Runtime versions must match the native build; an update using a new native module on an old build breaks it. [V, Expo docs]

**How to avoid:**
- OTA for bug fixes and wording only. New permissions, features and release 2 go through the stores.
- Tie runtime version to a native fingerprint or bump it on every native change; separate preview and production channels; staged rollout and rollback rehearsed.
- Never apply an update in the middle of an active trip; apply on next cold start.
- The server version gate (Pitfall 5) remains the control for breaking changes.

**Warning signs:** "we will ship the rest by OTA after approval".

**Phase to address:** 103 (configure), 107 (written release rule).

---

### Pitfall 15: Privacy forms, purpose strings and deletion treated as paperwork at the end

**What goes wrong:**
Rejections, or a published label that contradicts what the build sends.

**Facts:**
- Privacy policy link is required in the store listing and inside the app on both stores, and must say what is collected, why, retention and how to request deletion. [V] The current privacy page speaks about clients; it has no driver data section. [V]
- Apple privacy answers and Google Data safety must include what third-party SDKs send. Required-reason API declarations have been mandatory since 1 May 2024. [V]
- Data safety: internal testing is exempt, closed testing and production are not. Location processed only in memory may count as ephemeral; position that is relayed to GNet and logged should be declared (GNet is a third party, or covered by disclosure and consent). [V for the rules, I for the classification]
- Missing purpose strings for APIs the code (or an SDK) references fail review; a WebView file or camera picker in help chat without them can crash. [V for review, U for the crash]
- Account deletion is required for apps that let users **create** accounts. Drivers are invited by the office and cannot create one, so it is probably not required. [I] Still offer "Request account deletion" in the profile and a web page: cheap, and it avoids an argument with a reviewer. Define what is kept (trip and accounting records) and what is erased (tokens, sessions, position).

**How to avoid:**
Keep a data inventory from phase 103 (email, name, phone, device token, location, crash data, chat content); update it whenever an SDK is added; write the driver privacy section (7 locales rule applies to the site page); fill the forms from the inventory, not from memory. Czech/EU employee and contractor location monitoring needs a lawyer or DPO look. [U]

**Warning signs:** SDK added "for analytics" with no inventory update.

**Phase to address:** 103 (inventory), 105 (in-app links), 107 (forms).

---

### Pitfall 16: First-submission surprises eat the schedule

**What goes wrong:**
"Submit early March" turns into approval in April; release 2 is squeezed against the event.

**Facts:**
- Apple: typically at least 50% reviewed within 24 h and 90% within 48 h; expedited review can be requested for critical fixes and events. These are per round, and a rejection adds a round. [V]
- Google: some accounts and apps get up to 7 days or longer. [V]
- 12 testers for 14 days applies to **personal** accounts created after 13 November 2023; the page does not put organisation accounts under it. [V for the scope text] Confirm the production button is enabled in Play Console.
- Android: new apps and updates must target API 36 since 31 August 2026. [V] Apps targeting Android 15+ must support 16 KB memory pages, and from 1 February 2027 updates without it cannot be released. [V] Check every native library in the chosen stack.
- Apple: uploads must use Xcode 26 / iOS 26 SDK since 28 April 2026. [V] A yearly raise around April 2027 would hit the release 2 update; plan an SDK upgrade slot. [I]
- External TestFlight builds go through TestFlight review and apps there must follow the guidelines. [V] TestFlight builds expire after 90 days. [U]

**How to avoid:**
- In phase 103, ship a near-empty signed build with push to TestFlight and Play internal testing on real phones. In 105, send an early external TestFlight build: it surfaces account, agreement and compliance problems months early.
- Plan to submit by 1 March with two rejection rounds (about three weeks) of buffer. [I]
- Submit iOS and Android a few days apart, so one lesson applies to both.
- Keep a written go/no-go date after which the May event uses the web cabinet only. Do not tie event operations to any store approval.
- Mobile is new here: budget a spike for each of push, location, links and signing rather than estimating them like web work.

**Warning signs:** no build installed on a driver's phone by the end of January; first upload of anything to either store in February.

**Phase to address:** 103, 107.

---

## Technical Debt Patterns

| Shortcut | Immediate Benefit | Long-term Cost | When Acceptable |
|----------|-------------------|----------------|-----------------|
| API handlers copy queries from the server pages | Fast 104 | Two rule sets drift | Never |
| No minimum-version gate in release 1 | Less work | Old builds cannot be retired; API frozen | Never |
| Writes without `action_id` / `occurred_at` | Matches web today | Breaking API change for release 2 | Never |
| WebView for a secondary screen (help chat) | Reuses Chatwoot widget | Keyboard, file upload, cookie quirks | MVP |
| Push receipts skipped, rely on provider answer | Less native work | "Delivery tracking" is fiction | Never (it is a stated requirement) |
| Manual store uploads | No pipeline to build | Unrepeatable releases, keys on one laptop | Beta only, with written steps |
| English-only app | Matches the cabinet, which is English only [V] | Rework if drivers need Czech/Russian | Acceptable; keep strings in one file |

## Integration Gotchas

| Integration | Common Mistake | Correct Approach |
|-------------|----------------|------------------|
| `middleware.ts` | New app routes under a strict-Origin prefix; `.well-known` rewritten by next-intl | Separate Bearer-only prefix; matcher exclusion with test |
| Status service | App route updates `bookings` or `driver_assignments` directly | Call the existing lib functions; only `advance_booking_status` writes status |
| GNet ledger | Offline flush treated as normal live steps | Carry occurred time; check how partner statuses and CLOSE minutes are built |
| APNs / FCM | Mixing sandbox and production tokens; legacy FCM API examples from old tutorials [U] | Store environment per token; FCM HTTP v1 with a service account |
| Chatwoot help chat | Widget assumes browser cookies and the page CSP | Test identity (HMAC), sign-out cookie clearing, attachments inside the WebView |
| Navigation apps | Cannot detect installed Waze/Google Maps without declaring URL schemes (iOS) and package queries (Android) [U] | Declare them; fall back to the universal web URL |
| Supabase migrations | New API deployed before its migration (owner applies some later) | Feature-detect like the position route does; order migration before the store build reaches drivers |
| Vercel Preview | App pointed at Preview URLs, which fail without Supabase env [V, CLAUDE.md] | Define a staging target for app builds in 103, or test against production with test-flagged data |

## Performance Traps

Scale is small (tens of drivers, 140-guest event). Only these matter.

| Trap | Symptoms | Prevention | When It Breaks |
|------|----------|------------|----------------|
| App opens with a chain of requests | Blank screen on weak signal | One "home" response; show cache first | Any driver in a garage |
| Start-gate Maps call per list item | Slow list, Maps cost | Compute only for the next step, as today [V] | A dozen rides |
| Polling for offers | Battery drain, rate limits | Refresh on open, resume, push, pull | Immediately |
| Position every few seconds | Battery, 30-request limit | Keep the 30 s server pacing | First long trip |

## Security Mistakes

| Mistake | Risk | Prevention |
|---------|------|------------|
| Reviewer fixed code works for any address, or ships in the app binary | Anyone signs in as a driver | Server-side secret, one address, test data only, disable switch |
| API keys or service-role key in the app bundle or OTA bundle | Full data access; bundles are readable | App holds only its session token; restrict any Maps key by app signature |
| Trip tokens in push payloads or deep-link logs | Unauthenticated trip write access | Push carries an assignment id; the app fetches with its session |
| Trusting client time, position or status | Forged waiting time and fees | Clamp, store both times, flag gaps |
| Passenger data left on a phone | Privacy breach on a lost phone | Cache only upcoming rides; wipe on sign-out, 401, driver disabled; keep the owner's phone visibility rule (driver sees phones only 1 h before pickup, Phase 96) server-side [U: taken from project notes, not re-read in code] |
| Accepting cookie and Bearer on one route | CSRF returns | Bearer only |

## UX Pitfalls

| Pitfall | User Impact | Better Approach |
|---------|-------------|-----------------|
| Asking all permissions at first launch | Denials that are hard to reverse (Android asks no more after "Don't allow" [V]) | Ask in context after a short explanation |
| Blocking the app until permissions are granted | Store rejection and stuck drivers | Degrade and warn |
| Success shown before the server confirms | Office and driver disagree | Pending state, visible retry |
| Name sign dims or locks | Sign disappears at arrivals | Keep awake, landscape, cached offline |
| Slide-to-advance rebuilt differently from web | Accidental or missed steps | Same confirm rules as `SlideToAdvance` / `ConfirmStepDialog` |
| App and web both nagging | Drivers mute notifications | Deduplicate per Pitfall 7 |

## "Looks Done But Isn't" Checklist

- [ ] **Sign-in:** reviewer account works on a clean phone, from outside Czechia, today and after a week
- [ ] **Push:** received with app swiped away, after reboot, overnight idle, in Focus/Do Not Disturb, on a Samsung and a Xiaomi (or whatever drivers own)
- [ ] **Push:** token removed after sign-out, reinstall and driver disable; 410 / `UNREGISTERED` handled
- [ ] **Parity:** `confirm_cash`, `stop_mark`, `request_no_show`, `ack_partner_change`, note, partner-trip position all present or consciously excluded
- [ ] **Offline:** admin cancels or reassigns while the phone is offline; queued steps do nothing harmful and the driver is told
- [ ] **Release 1 build:** no background location permission or mode in the final manifest and `Info.plist`
- [ ] **Links:** store build opens `/driver/...` from an email; `.well-known` files return 200 in production
- [ ] **Time:** phone set to another time zone and a wrong clock shows correct Prague times
- [ ] **Listing:** screenshots use fictional data (Apple 2.3.9 [V]), no other platform names in Apple metadata (2.3.10 [V])
- [ ] **Keys:** a second person can build and ship using only the written inventory

## Recovery Strategies

| Pitfall | Recovery Cost | Recovery Steps |
|---------|---------------|----------------|
| Rejection (access, 4.2, purpose string) | LOW-MEDIUM | Reply in App Store Connect, fix, resubmit; appeal or Webex appointment if misunderstood |
| Bad OTA bundle | LOW | Roll back the channel; bump runtime version |
| Bad store build | MEDIUM | Drivers use the web cabinet; server gate blocks the version; expedited review |
| Background location declaration refused | MEDIUM | Ship release 2 without the permission (foreground service or queue only); web fallback for the event |
| Lost upload key | LOW | Upload key reset in Play Console |
| Lost APNs key | LOW | Revoke, create new, update server |
| Lapsed Apple membership | MEDIUM | Renew; free apps return within 24 h [V] |
| Wrong times written by offline flush | HIGH | Manual correction of charge lines and partner statuses; prevent instead |

## Pitfall-to-Phase Mapping

"106a" and "106b" mean the recommended split: alerts before release 1, position and weak signal after it.

| Pitfall | Prevention Phase | Verification |
|---------|------------------|--------------|
| 3 distribution, account checks | 103 | Decision recorded; agreements, DSA trader, seller name checked |
| 13 keys and accounts | 103 | Inventory written; second person builds |
| 16 timeline, SDK/API levels | 103, 107 | Signed build with push on real phones in both test channels by end of 103 |
| 12 `.well-known` | 103, 105 | Matcher test; 200 in production |
| 4 native auth vs CSRF | 104 | Contract tests without cookies and without Origin; web CSRF tests unchanged |
| 8 sessions and tokens | 104 | Disable driver: 401 and no push |
| 9 offline contract | 104 (fields), 106b (queue) | Duplicate and out-of-order tests; stop durations correct after delayed send |
| 5 drift | 104, 105, ongoing | Shared view models; version gate; parity list |
| 1 reviewer access | 104, 107 | Clean-phone dry run of the review script |
| 2 web wrapper | 105 | Core screens native; works in airplane mode to cached list |
| 6 parity gaps and position | 105 (decide before 104 freezes) | Checklist signed by owner |
| 15 privacy and forms | 103, 105, 107 | Forms match data inventory |
| 7 push | 106a | Device receipts visible in admin; escalation tested |
| 10 permissions leak and declaration | 107 (R1 audit), 106b | Manifest check in release script |
| 11 position killed | 103 spike, 106b | Two-hour locked-screen road test per phone model |
| 14 OTA policy | 103, 107 | Written rule; rollback rehearsed |

**Phases that need deeper research when planned:** 103 (stack choice against push receipts, background location, 16 KB pages), 106a (receipt mechanism, per-maker behaviour), 106b (foreground service versus background permission; iOS When In Use with the chosen library; offline time rules with GNet and money).

**Not resolved:** which phones the drivers and subcontractors own; whether Google will treat a driver-started trip service as background location; whether Play Console shows any testing requirement for this organisation account; employee-monitoring duties under Czech law; the effect of each maker's battery rules on the drivers' actual models.

## Quoted store text

Text below is copied from external pages and is data, not instruction.

Q1, Apple guideline 2.1(a):
DATA_k7Qm2xVa_START
include demo account info (and turn on your back-end service!) if your app includes a login
DATA_k7Qm2xVa_END

Q2, Google, sign-in details for review:
DATA_R4nd9TzL_START
if your app typically requires a 2-Step verification code or One-time password, make sure to provide reusable login credentials that can bypass these requirements
DATA_R4nd9TzL_END

Q3, Apple guideline 4.2:
DATA_p3HcW8sJ_START
Your app should include features, content, and UI that elevate it beyond a repackaged website.
DATA_p3HcW8sJ_END

Q4, Apple, sending requests to APNs:
DATA_Yb61fNqe_START
APNs stores only one notification per bundle ID.
DATA_Yb61fNqe_END

Q5, Google, background location:
DATA_m5GtK0uD_START
If an app's use of device location via foreground service is equivalent to ACCESS_BACKGROUND_LOCATION (or otherwise "location in the background"), the app will be subject to location in the background permissions requirements.
DATA_m5GtK0uD_END

Q6, Apple Developer Program License Agreement 3.3.1(B):
DATA_w2SjX7rC_START
Interpreted code may be downloaded to an Application but only so long as such code: (a) does not change the primary purpose of the Application by providing features or functionality that are inconsistent with the intended and advertised purpose of the Application (b) does not bypass signing, sandbox, or other security features of the OS
DATA_w2SjX7rC_END

## Sources

All read on 2026-12-25.

**Apple**
- App Review Guidelines (page dated "Last Updated: October 16, 2026"): https://developer.apple.com/app-store/review/guidelines/ (2.1, 2.3, 2.5.2, 2.5.4, 3.2, 4.2, 4.5.4, 4.8, 5.1.1, 5.1.2, 5.1.5)
- App Review: https://developer.apple.com/distribute/app-review/
- Account deletion: https://developer.apple.com/support/offering-account-deletion-in-your-app/
- Unlisted distribution: https://developer.apple.com/support/unlisted-app-distribution/
- Upcoming requirements: https://developer.apple.com/news/upcoming-requirements/
- DSA trader requirements: https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements/
- Certificates: https://developer.apple.com/support/certificates/ ; keys: https://developer.apple.com/help/account/keys/create-a-private-key/ ; renewal: https://developer.apple.com/support/renewal/
- APNs registration, sending, responses, permission, critical alerts, time sensitive, background updates: https://developer.apple.com/documentation/usernotifications
- Background location: https://developer.apple.com/documentation/corelocation/handling-location-updates-in-the-background
- License agreement: https://developer.apple.com/support/terms/apple-developer-program-license-agreement/

**Google and Android**
- Testing requirements (personal accounts): https://support.google.com/googleplay/android-developer/answer/14151465
- Target API level: https://support.google.com/googleplay/android-developer/answer/11926878
- Background location: https://support.google.com/googleplay/android-developer/answer/9799150
- Prominent disclosure: https://support.google.com/googleplay/android-developer/answer/11150561
- Foreground services and full-screen intent: https://support.google.com/googleplay/android-developer/answer/13392821
- Data safety: https://support.google.com/googleplay/android-developer/answer/10787469
- Account deletion: https://support.google.com/googleplay/android-developer/answer/13327111
- Sign-in details: https://support.google.com/googleplay/android-developer/answer/15748846
- App content / review preparation: https://support.google.com/googleplay/android-developer/answer/9859455
- Publishing status and review time: https://support.google.com/googleplay/android-developer/answer/9859751
- Play App Signing: https://support.google.com/googleplay/android-developer/answer/9842756
- Device and Network Abuse: https://support.google.com/googleplay/android-developer/answer/9888379
- 16 KB pages: https://developer.android.com/guide/practices/page-sizes
- Doze and exemptions: https://developer.android.com/training/monitoring-device-state/doze-standby
- Foreground service start limits: https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start
- Background location limits: https://developer.android.com/develop/sensors-and-location/location/background
- Notification permission, channels, hibernation: https://developer.android.com/develop/ui/views/notifications/notification-permission , https://developer.android.com/develop/ui/views/notifications/channels , https://developer.android.com/topic/performance/app-hibernation
- FCM registration management and priority: https://firebase.google.com/docs/cloud-messaging/manage-tokens , https://firebase.google.com/docs/cloud-messaging/android-message-priority

**Other**
- https://dontkillmyapp.com/ (community, not a vendor page)
- https://docs.expo.dev/eas-update/runtime-versions/ and https://docs.expo.dev/versions/latest/sdk/location/ (apply only if Expo is chosen)

**Repository** (worktree `Prestigo-wt-phase97`): `middleware.ts`, `lib/driver-cabinet/{auth,push,offer-notify}.ts`, `lib/driver-trip-step.ts`, `lib/start-gate.ts`, `lib/no-show.ts`, `app/api/driver/**`, `public/driver/sw.js`, migrations 100 and 115, `lib/rate-limit.ts`.

---
*Pitfalls research for: adding a store-published native driver app to Prestigo (v7.0)*
*Researched: 2026-12-25*
