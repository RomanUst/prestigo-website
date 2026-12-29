# Phase 103: trials on real phones (S1, S2, S3)

**Written:** 2026-12-29, before any trial was run. Nothing below has been run on a phone yet and no build exists.

**What the result decides.** The result of S3 decides Phase 107.1 (which location permission release 2 needs). If the iPhone half of S3 cannot be done without the store, it moves to Phase 107.1 (D-04), and that is a valid result, not a failure of this phase.

**Rule.** The pass marks below were fixed before the trials. A result is judged against the mark written here and not against a new one. A trial that could not be run is written `not-run` with the reason.

## The trial program

- Folder: `../prestigo-spikes/driver-spike/` (own git repository, no remote, never pushed). Deleted in plan 103-11.
- Name on the phone: "Prestigo Trial", plain red icon. Bundle id and package: `com.rideprestigo.driver.spike`.
- Installed directly on the test phones (internal distribution: APK link on Android, ad hoc build on iPhone). Never uploaded to TestFlight or Google Play (D-04). `eas.json` has one profile (`preview`) and no submit section.
- Nothing of it is in `apps/driver`: no package, no permission, no line.
- Start screen, four buttons: "1. Уведомления", "2. Чат через кабинет", "3. Чат напрямую", "4. Геолокация".
- Tester: the owner. The cabinet sign-in is typed by him on the phone, with the test driver account. No passenger or driver data is in the program.

## S1. Push with the program closed

**Question.** Does a push sent from outside reach the phone when the program is swiped away and the phone is locked?

**Who needs the answer.** Phase 106 (push to drivers).

**Steps.**
1. Phone not on silent, no "Do not disturb". Open the program, "1. Уведомления", allow notifications. The screen shows "Готово".
2. "Поделиться": send the token (text starting with `ExponentPushToken`) to the session. It is used once and written nowhere.
3. Swipe the program away, lock the phone, say "готов".
4. One push with the text "Проверка" is sent from the Mac through Expo's push service. The time sent is noted.
5. The tester says whether it arrived, after how long, and whether there was a sound.

**Pass mark (per phone).** All three:
- the push arrives within 1 minute of the time sent;
- the program was swiped away and the phone was locked at that moment;
- it arrives with sound.

Anything else is `fail` (late, silent, or arrives only after the program is opened).

**Result lines.**

```
firebase_project=
s1_android=
s1_ios=
```

## S2. Office chat inside the program

**Question.** Which way of showing the office chat inside the program works: (a) the web cabinet in a web view, or (b) the chat widget's own address with the driver's identity passed in?

**Who needs the answer.** APP-08 (help chat in the app, Phase 105). Both ways are tried on both phones, and the record says which of the two works.

**Before the trial.** The office is told that a test message will come into the drivers' chat.

**Steps, way (a), "2. Чат через кабинет".**
1. Sign in as the test driver in the web view.
2. Open You, then "Chat with the office".
3. Send the message "ТЕСТ, не отвечать по делу". The office answers with one word.
4. Attach a photo without people or documents.
5. Watch the keyboard: the message field stays visible while typing.

**Steps, way (b), "3. Чат напрямую".**
1. In way (a), back in the cabinet, press "Запомнить чат".
2. Open "3. Чат напрямую" and repeat steps 3 to 5.
3. Ask the office whether it sees the test driver's name on this conversation.

**Pass mark, way (a) (per phone).** All six: sign-in works; the chat opens; the message reaches the office; the office's answer appears in the program; the photo is attached and reaches the office; the keyboard does not cover the message field.

**Pass mark, way (b) (per phone).** The last four of the list above (message, answer, photo, keyboard) through the direct address, and the office sees the test driver's name on the conversation (not a nameless visitor).

One missing point makes the line `fail`, with the point named.

**Result lines.**

```
s2a_android=
s2b_android=
s2a_ios=
s2b_ios=
```

## S3. Position with the phone locked

**Question.** Does the phone keep giving position fixes with the screen locked when the program has only the "While using the app" permission?

**Who needs the answer.** Phase 107.1 (position in release 2). It decides whether release 2 can stay without the "Always" permission (research finding F-1).

**Steps, run 1 (judged).**
1. Outdoors. "4. Геолокация", "Старт". When the phone asks, choose "While using the app". The program never asks for "Always".
2. Lock the phone and drive or walk for 20 minutes. Do not touch the phone while driving.
3. Open the program, "Поделиться итогом", send the text. It holds times and accuracy only, no coordinates.

**Steps, run 2 (recorded, not judged).**
4. "Старт" again, swipe the program away, walk for 5 minutes, open the program and send the summary. Expected: the fixes stop on iPhone. What happens on Android is the finding.

**Pass mark, run 1 (per phone).** All four:
- the permission on the phone is "While using the app" only (never "Always");
- the run is at least 20 minutes long from the first fix to the last, with the phone locked;
- no gap over 60 seconds between two fixes in a row;
- the last fix is not older than 60 seconds when the summary is taken.

The time from "Старт" to the first fix is reported separately and is not counted as a gap. A fix the phone took more than 5 seconds before "Старт" (a cached one) is counted apart and takes no part in the gaps. Both rules are in the program's summary and were fixed before any run.

If the library refuses to start without the "Always" permission, the line is `fail` with the message it showed. That is a finding for Phase 107.1; the program does not ask for "Always" to get around it.

**Result lines.**

```
s3_android=
s3_ios=
```

## Install state

```
spike_android_installed=
spike_ios_installed=
```

## How the program does each trial

Written with the code, 2026-12-29. Everything here was checked on the Mac only (type check, a bundle for both platforms, the resolved native settings, the generated native projects). None of it has run on a phone.

### S1 push

- Order: the Android channel `trial` is created first (highest importance, default sound), then the permission is asked, then the Expo push token is taken with the project id from the app config (`extra.eas.projectId`, written by the build script's `init`).
- The screen starts by itself when it is opened and shows "Готово". "Поделиться" opens the phone's share sheet with the token. The token is not shown, logged or stored.
- A push that arrives while the program is open is shown with sound, and the screen notes the time. This is recorded, not judged.
- Android: `google-services.json` from the owner's Firebase project, named in `app.json` as `android.googleServicesFile`; the channel `trial` is also the default channel for pushes that name none. iPhone: the push entitlement is set to `production`, which is what an ad hoc build uses (taken from the library's settings, not seen on a phone).
- How plan 103-11 sends the push (one message, from the Mac, to Expo's push address `https://exp.host/--/api/v2/push/send`): `to` = the shared token, `title` and `body` = "Проверка", `sound` = "default", `priority` = "high", `channelId` = "trial".

### S2 chat

- Way (a): a web view on `https://rideprestigo.com/driver/login`, cookies and DOM storage kept, https addresses only. The tester signs in by hand. Nothing on the site is changed for the trial (no CSP, CSRF or middleware edit).
- "Запомнить чат" runs one script in the cabinet page. The script sends a POST to `/api/driver/cabinet/help` from inside the page, so the signed-in browser cookie and the page's own origin authorise it, as on the web. The answer is read with the same checks as the site's own reader and kept in the program's memory only. It is never shown, logged, shared or written to disk, and it is gone when the program is closed. The program takes the answer only from a page of rideprestigo.com.
- Way (b): a web view on `<baseUrl>/widget?website_token=<token>&locale=en`, built from that answer. When the widget reports `loaded` (message prefix `chatwoot-widget:`), the program posts `set-user` (identifier, name, identifier_hash), `set-locale` and `set-conversation-custom-attributes` (chat_role, driver_trip_ref) to it, and the conversation attributes again after 5 and 30 seconds.
- The line under the title tells which signal was used: "способ A" = the widget reported that it is loaded; "способ B" = no report came and the identity was sent 3 seconds after the page loaded. Write the letter into the result line.
- Keyboard switch on both chat screens: "Клавиатура: 1" leaves the layout to the system, "Клавиатура: 2" lifts the web view above the keyboard. The switch does not reload the page. Write the working number into the result line: Phase 105 needs it.
- Photo: the web view's own file picker is used. On iPhone the program carries camera and microphone purpose texts, because the picker's "take a photo" choice closes a program that has none.
- Open points that only a phone can answer: whether the cabinet's chat frame keeps its session inside a web view, whether the widget's own page accepts the identity the way the web SDK does, and which keyboard mode works on each phone.

### S3 position

- Settings (proven with `expo config --type introspect` and in generated native projects): iPhone background modes hold `location`; Android has `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_LOCATION` and does not have `ACCESS_BACKGROUND_LOCATION`. The iPhone build has a "when in use" purpose text only, no "Always" text, so the system cannot even show an "Always" question.
- "Старт": asks for the "while using" permission, then starts the updates with high accuracy, 10 seconds (Android), no distance filter, no automatic pause, activity type automotive navigation, the blue indicator on iPhone and a foreground service notice on Android. The task is defined at the top level of the entry file.
- If the phone or the library refuses, the screen shows "Телефон не дал начать" with the library's message, and the message is kept in the summary.
- Journal (the program's own documents folder, replaced at each "Старт"), one line per event, tab separated: `START <time>`, `FIX <time of the fix> <accuracy in metres> <front|back>`, `ERROR <time> <message>`, `REFUSED <time> <message>`, `STOP <time>`. There is no coordinate field, and the code never reads one.
- The screen and "Поделиться итогом" give: phone model and system version, the permission as the phone reports it, start time, time to the first fix, number of fixes (program on screen / in the background), time from the first to the last fix, longest gap, number of gaps over 60 seconds, time of the last fix and how long ago, usual and worst accuracy, errors, and whether the run is on.
- "Старт" during or after a run asks "Начать заново?" first, because it replaces the journal.

### Build script

`scripts/spike-build.sh` in the trial folder, run by the owner: `check` (offline), `android`, `ios`. Two separate runs, so Android does not wait for Apple. It reads and writes no secret; every call of the build tool goes through `npx --yes eas-cli@28.5.0`.

- `check` passes only when `google-services.json` lies in the folder and names the package `com.rideprestigo.driver.spike`, git ignores it, it is in no commit, it is the only file the upload would add to the committed ones, and no key or `.env` file lies in the folder.
- `android`: check, sign-in when needed, `init`, then the upload archive is built into a new temporary folder and looked into: it must hold `google-services.json` and no service account, key or `.env` file (by name and by content). The archive is deleted, then the build starts.
- `ios`: the same, except that `google-services.json` may be missing; then `device:create` and the build.
- Tested on the Mac with a stand-in for the build tool (missing file, wrong package, stray file, key file in the folder, file in history, archive without the file, archive with a key, packed archive, both platforms). The real build tool has not been started; its questions and the real shape of its archive are seen for the first time in plan 103-11.

## How the result lines are filled (plan 103-11)

- `spike_android_installed`, `spike_ios_installed`: `yes` or `no`.
- `s1_*`, `s2a_*`, `s2b_*`, `s3_*`: `pass`, `fail` or `not-run`, followed by what was seen, in the owner's words. `s3_ios` may also read `moved-to-107.1`.
- No push token, name or place is written into this file.
