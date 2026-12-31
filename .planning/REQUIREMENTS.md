# Requirements: Prestigo — Milestone v7.0 Mobile App (App Store + Google Play)

**Defined:** 2026-12-26
**Core Value:** Every page must convert a visitor into a confirmed booking or qualified lead without friction

**Milestone goal:** Drivers install Prestigo from the App Store and Google Play and run every trip in it, with alerts and position that keep working when the phone is locked.

**Owner decisions behind these requirements** (conversation of 2026-12-21, confirmed 2026-12-25 and 2026-12-26):
- The app is for **drivers**. A client booking app is a separate, later decision.
- **Two releases.** Release 1 is submitted about 1 March 2027; release 2 follows as an update.
- Release 1 **does** send position while the app is open on the trip screen (as the web cabinet does today). Position with the phone locked is release 2.
- On iPhone the app is installed **from a link** (unlisted App Store distribution). Google Play: an ordinary listing behind the sign-in.
- For waiting and no-show, the **time a step reaches the server** counts. The time of the driver's tap is stored beside it as evidence for disputes.
- Drivers' phones are **about half iPhone, half Android**: both platforms are tested equally.
- The web cabinet stays as the fallback and must keep working unchanged.

## v1 Requirements

### Foundation and store accounts (FND)

- [ ] **FND-01**: The owner's Apple and Google accounts are checked and ready to publish: agreements accepted, organisation verified, membership valid past the release, seller name and app name settled.
- [ ] **FND-02**: A signed test build of the app installs on a real iPhone (TestFlight) and a real Android phone (Play internal testing) from a cloud build.
- [ ] **FND-03**: Adding the app to the repository does not change the website: the production build, the tests and the linter of the site ignore the app folder, and a site deploy is not triggered by app-only changes.
- [ ] **FND-04**: A crash in the app on a driver's phone is reported to the team with the app version and the device model, without passenger data.
- [ ] **FND-05**: Signing keys, certificates and store credentials are listed in one inventory with where each is kept and when it expires.
- [ ] **FND-06**: A data inventory states every piece of driver and passenger data the app handles, for the stores' privacy forms.

### Driver API (API)

- [ ] **API-01**: The app signs a driver in with the email code and keeps him signed in on that phone, through an API that accepts only the app's token and never a browser cookie.
- [ ] **API-02**: A signed-in app session stays valid while the driver keeps using the app and ends when the office disables the driver or the driver signs out.
- [ ] **API-03**: The app reads the driver's offers, upcoming and past rides and the full trip view through the API, under the same rules as the web cabinet (no client price, no order source, phones only from one hour before pickup).
- [ ] **API-04**: The app performs every trip action through the API: accept or decline an offer, each trip step, stop marks, the no-show request, the partner-change acknowledgement, the cash confirmation and the trip note.
- [ ] **API-05**: An action repeated after a lost answer has no second effect and gets the same answer as the first time.
- [ ] **API-06**: Every trip step carries the moment of the driver's tap; the server's arrival time stays the one used for waiting and no-show, and the office can see both.
- [ ] **API-07**: The API tells the app the minimum supported app version.
- [ ] **API-08**: A store reviewer signs in with a fixed demo login on a test driver and always finds one open offer, one upcoming ride and one ride ready to start; those demo rides send no client email, place no card hold and send nothing to GNet.
- [ ] **API-09**: The web cabinet behaves exactly as before the API was added.
- [ ] **API-10**: The app sends the car's position during a partner trip through the API, under the same rules as the web trip screen (only in the allowed trip stages, nothing stored that the web does not store).

### App core (APP)

- [ ] **APP-01**: A driver signs in to the app with his email and the code from the email.
- [ ] **APP-02**: A driver sees his open offers and accepts or declines one in the app.
- [ ] **APP-03**: A driver sees his upcoming and past rides in the app.
- [ ] **APP-04**: A driver runs a trip in the app one step at a time (on my way, arrived, passenger on board, completed), with stop marks, the no-show request, the cash confirmation, the trip note and the acknowledgement of a partner's change where they apply.
- [ ] **APP-05**: A driver sees the passengers of a trip, and their phone numbers from one hour before pickup, and can call or message from the app.
- [ ] **APP-06**: A driver opens navigation to the pickup or the destination in Google Maps or Waze from the app.
- [ ] **APP-07**: A driver shows the full-screen name sign from the app, also without a connection.
- [ ] **APP-08**: A driver reaches the office through the help chat from the app.
- [ ] **APP-09**: A driver can read his rides when there is no connection; a step that could not be sent is shown with a retry and is never silently lost.
- [ ] **APP-10**: A driver with an app version that is too old sees a screen that sends him to the update.
- [ ] **APP-11**: A driver finds the privacy text for drivers in the app and can ask from the app to have his account deleted.
- [ ] **APP-12**: While the trip screen is open during a partner trip, the app sends the car's position, with a clear explanation to the driver before the phone asks for permission.
- [ ] **APP-13**: A driver sees his own profile in the app (name, phone, email, car and plate) as in the web cabinet, and can sign out.

### Alerts (PUSH)

- [ ] **PUSH-01**: A driver gets a phone alert for a new offer, a changed trip and a cancelled trip, also when the app is closed.
- [ ] **PUSH-02**: A driver gets a phone alert as a reminder before a trip.
- [ ] **PUSH-03**: Tapping an alert opens the trip or offer it is about.
- [ ] **PUSH-04**: The office sees for each alert whether it was sent, accepted by Apple or Google, and seen or opened by the driver.
- [ ] **PUSH-05**: The office is warned when an offer or a change has not been seen by the driver in time.
- [ ] **PUSH-06**: A driver with both the web cabinet and the app gets one alert per event, not two.
- [ ] **PUSH-07**: A disabled or signed-out driver gets no alert, and an alert on a locked screen shows no passenger name or phone number.

### Beta, review and release 1 (REL)

- [ ] **REL-01**: Prestigo's own drivers use test builds on real trips for one to two weeks before submission, on both iPhone and Android.
- [ ] **REL-02**: The store pages are complete: description, screenshots with demo data and no prices, privacy labels and the data safety form, review notes with the demo login.
- [ ] **REL-03**: The first release contains no background-location permission or mode.
- [ ] **REL-04**: The app is approved and available on Google Play, and on the App Store by a direct link.
- [ ] **REL-05**: Drivers have a short written guide for installing the app and allowing alerts and location, including the battery settings of common Android makes.
- [ ] **REL-06**: A written go or no-go date exists after which the May 2027 event runs on the web cabinet instead of the app.

### Release 2: position with the phone locked and work without signal (BG)

- [ ] **BG-01**: During an active partner trip the app keeps sending the car's position with the phone locked or another app in front, from "On my way" until the trip ends.
- [ ] **BG-02**: The office sees "no position from the driver" when positions stop arriving during an active trip.
- [ ] **BG-03**: A driver without a connection taps the trip steps in order; they are sent once, in order, when the connection returns.
- [ ] **BG-04**: A step that the server refuses after the connection returns is shown to the driver with what to do, and the later steps wait.
- [ ] **BG-05**: Release 2 passes the stores' review with the required declarations and is delivered to drivers as an update.

## Future Requirements

Deferred, not in this roadmap.

### App extras

- **FUT-01**: Links in driver emails open the app directly.
- **FUT-02**: A notification health check in the app (permission off, channel muted, battery saver).
- **FUT-03**: Accept an offer straight from the alert.
- **FUT-04**: A live activity or ongoing notification for the running trip.
- **FUT-05**: Position for all trips, not only partner trips (needs a decision on monitoring staff).

### Events (v8.0)

- **EVT-01**: Shifts, standby and event jobs in the app (draft scope: `milestones/v8.0-DRAFT-CONTEXT.md`).

## Out of Scope

| Feature | Reason |
|---------|--------|
| Client booking app | Owner decision: drivers first; a client app is a separate, later milestone |
| Wrapping the web cabinet in an app shell | Apple rejects web wrappers (guideline 4.2) and the cabinet is server-rendered |
| "Always" background location | Not needed for a trip-scoped service; triggers separate store review |
| Critical alerts, full-screen offer takeover | Needs special entitlements; out of proportion for this app |
| Driver self-registration or social sign-in | Drivers are added by the office |
| Automatic steps by geofence | Wrong steps would reach partners and charges |
| Built-in turn-by-turn navigation | Drivers use Google Maps or Waze |
| Map on the trip screen in release 1 | Owner decision 2026-12-28: no map; the driver opens Google Maps or Waze from the trip screen. A map can come as an update |
| Analytics or advertising SDKs | No need; they complicate the privacy forms |
| Tablet, CarPlay, watch versions | Not asked for |
| Prices or the order source in the app | Standing rule: drivers never see them |
| Removing the web cabinet | It stays as the fallback, also for the May event |

## Traceability

Filled in when the roadmap was created (2026-12-26). Each requirement belongs to exactly one phase.

| Requirement | Phase | Status |
|-------------|-------|--------|
| FND-01 | Phase 103 | Pending |
| FND-02 | Phase 103 | Pending |
| FND-03 | Phase 103 | Pending |
| FND-04 | Phase 103 | Pending |
| FND-05 | Phase 103 | Pending |
| FND-06 | Phase 103 | Pending |
| API-01 | Phase 104 | Pending |
| API-02 | Phase 104 | Pending |
| API-03 | Phase 104 | Pending |
| API-04 | Phase 104 | Pending |
| API-05 | Phase 104 | Pending |
| API-06 | Phase 104 | Pending |
| API-07 | Phase 104 | Pending |
| API-08 | Phase 104 | Pending |
| API-09 | Phase 104 | Pending |
| API-10 | Phase 104 | Pending |
| APP-01 | Phase 105 | Pending |
| APP-02 | Phase 105 | Pending |
| APP-03 | Phase 105 | Pending |
| APP-04 | Phase 105 | Pending |
| APP-05 | Phase 105 | Pending |
| APP-06 | Phase 105 | Pending |
| APP-07 | Phase 105 | Pending |
| APP-08 | Phase 105 | Pending |
| APP-09 | Phase 105 | Pending |
| APP-10 | Phase 105 | Pending |
| APP-11 | Phase 105 | Pending |
| APP-12 | Phase 105 | Pending |
| APP-13 | Phase 105 | Pending |
| PUSH-01 | Phase 106 | Pending |
| PUSH-02 | Phase 106 | Pending |
| PUSH-03 | Phase 106 | Pending |
| PUSH-04 | Phase 106 | Pending |
| PUSH-05 | Phase 106 | Pending |
| PUSH-06 | Phase 106 | Pending |
| PUSH-07 | Phase 106 | Pending |
| REL-01 | Phase 107 | Pending |
| REL-02 | Phase 107 | Pending |
| REL-03 | Phase 107 | Pending |
| REL-04 | Phase 107 | Pending |
| REL-05 | Phase 107 | Pending |
| REL-06 | Phase 107 | Pending |
| BG-01 | Phase 107.1 | Pending |
| BG-02 | Phase 107.1 | Pending |
| BG-03 | Phase 107.1 | Pending |
| BG-04 | Phase 107.1 | Pending |
| BG-05 | Phase 107.1 | Pending |

**Coverage:**
- v1 requirements: 47 total
- Mapped to phases: 47
- Unmapped: 0

---
*Requirements defined: 2026-12-26*
*Last updated: 2026-12-26 after roadmap creation (traceability filled)*
