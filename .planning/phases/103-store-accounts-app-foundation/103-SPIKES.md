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

The time from "Старт" to the first fix is reported separately and is not counted as a gap.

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

## How the result lines are filled (plan 103-11)

- `spike_android_installed`, `spike_ios_installed`: `yes` or `no`.
- `s1_*`, `s2a_*`, `s2b_*`, `s3_*`: `pass`, `fail` or `not-run`, followed by what was seen, in the owner's words. `s3_ios` may also read `moved-to-107.1`.
- No push token, name or place is written into this file.
