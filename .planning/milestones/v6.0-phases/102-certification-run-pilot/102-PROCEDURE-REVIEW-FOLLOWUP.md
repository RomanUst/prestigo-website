# Phase 102 — follow-up to the independent review of the run procedure

Date: 2026-12-23. Document reviewed and edited: `docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md`.
Documents only: no product code was edited, nothing was run against GNet, a database or the live site, nothing was
pushed. The procedure's "describes commit" line stays `be13efac` (the newest commit touching `app components lib
scripts supabase`).

## The review's verdict (copied)

**Usable after fixes.** The facts are mostly right (about 45 claims checked, 4 wrong, 5 imprecise), and the pilot trip
is well protected from the test flag and the purge. But the owner cannot follow four timed or high-cost places as
written: finding the robot's partner records, the driver "Accept" step, step 0, and the "en route" part of the Full
lifecycle case.

Counts: **BLOCKING 4, IMPORTANT 13, MINOR 15.**

This pass handled the 4 BLOCKING and the 13 IMPORTANT findings. All 17 are fixed. None was wrong as a whole; where a
detail of a finding did not match the code, it is said below.

## Blocking

| Id | Outcome | Commit | Notes |
|----|---------|--------|-------|
| B-1 | fixed | `211524f0` | S4 item 1 starts with the assistant's read-only read; the owner confirms the robot's records (Q-03) before he opens a row. The tab shows name, account number and date added, no reservation count and no sender (`components/admin/gnet/GnetPartnersPanel.tsx`, `COLUMNS`). The item now has four steps. |
| B-2 | fixed | `ee6354ed` | Both paths in S6.2, S6.3 and S11: `ACCEPT TRIP` then `Accept`, or `Open in cabinet`, sign-in code, `Accept`. The review missed the cabinet's second button, `Yes, accept ride` (`ConfirmStepDialog.tsx`), added. The Drivers column `Cabinet` tells the owner beforehand which path a driver is on; he signs in before the case. Acceptance is needed only for the driver's notices: the booking is `Assigned` at once and the trip screen works without it (`app/api/admin/bookings/[id]/assign/route.ts`, `lib/trip-token.ts`). |
| B-3 | fixed | `adc648a3` | One list of ten steps in "Поездка"; the robot table puts only "en route" into the "en route" step and the rest into "on location"; order of sacrifice: second driver change, vehicle change, position picture, never a status. Terminal read-back and "sharing off" are a separate short block. S11's cross-reference now points to "Поездка", step 3. |
| B-4 | fixed | `d45fc22c` | Step 0 step 2 is five numbered sub-steps and points to S6.1; step 1 points to S5 steps 1 and 4; the position check's sign-in is named as `GNET_UID` and `GNET_PW`, names only (`scripts/gnet-position-check.sh`, header). |

## Important

| Id | Outcome | Commit | Notes |
|----|---------|--------|-------|
| I-1 | fixed | `598c5edc` | S3 has seven steps for the owner in order; the timing check is step 4. Added beyond the review, from plan 102-08: confirm the position setting is not `on` before saying yes to the release. |
| I-2 | fixed | `c8ff8ded` | "Правила" is a short list and agrees with section 8 of `102-OWNER-ACTIONS.md`. A fix release after a run is named as its own plan with its own yes (S8.2). |
| I-3 | fixed | `4259c4e1` | S14 case 10 says there is no way out in the admin once the driver has accepted, that the assistant may not change the database for it, and that the owner decides. A declined assignment stops counting (`gnet_current_assignment`, migration 116; `gnet_partner_restore_real`, migration 121): read from the code, never tried. One-line warning on each step that marks a partner as test. |
| I-4 | fixed | `22078061` | S9 is two linear ways (steps 1-5 account number known, 6-9 not known, 10 the grade); every switch-on is preceded by the read-only read; S14 case 6 too. One detail of the review was wrong: the column `Added` shows the date only, the time is in the hover text (`GnetPartnersPanel.tsx`, `formatDate`, `formatDateTime`). |
| I-5 | fixed | `1048ad6f`, `89859879` | Said once in S6.1. Found while checking: on a phone the booking cards of the list carry status buttons that act at once (`components/admin/BookingsTable.tsx`, mobile cards), so the step warns about them. |
| I-6 | fixed | `315473d3` | Vercel and Supabase menu paths added. The menu names are NOT verified (not in the repo, no documentation tool here); the text says they may have changed. |
| I-7 | fixed | `d65560ee` | Every "period All" names its row; S4 item 1 step 4 uses `All` plus `Only test`. |
| I-8 | fixed | `a06e1ab0` | S6.3 has the "cancel came early" branch; the status before the cancel is `Assigned` or `Confirmed`. |
| I-9 | fixed | `98bd7176` | "Ворота" is explained where it first appears and at the end of S3. |
| I-10 | fixed | `a996ac33` | The owner holds the test driver's phone and mailbox; a separate driver record is advised. |
| I-11 | fixed | `3134f1a6` | The figure is confirmed: 10 sign-ins in 15 minutes (`scripts/gnet-position-check.sh` lines 11-12, `lib/gnet-position.ts` line 28, `101-CONTEXT.md`). At most two runs in a row, never while a real trip's statuses go. |
| I-12 | fixed | `edcf64a5` | The five long paragraphs are one line per symptom. |
| I-13 | fixed | `765b5f34`, `89859879` | A block at the start of S5 and one line in the box of S11. What the code does, which the review did not check: for a GNet booking without money `Cancelled` chosen in the card (or on a phone card) is applied at once with no dialog, and `Completed` too (`components/admin/bookingMoves.ts`, `planMove`); a dialog opens for `Cancelled` only on the board; `No-Show` opens `Confirm no-show`. |

The test `tests/gnet-certification-procedure.test.ts` was not changed: 15 of 15 pass. Every new label is in appendix B.

## Citations corrected elsewhere

- `102-10-PLAN.md`, Task 2 `read_first`: "section S9, steps 5 and 6" is now step 5 (number known) or steps 6 to 9 (not
  known), and step 10 for the grade (commit `22078061`).

No other live plan, owner page or readiness line cites a step number that moved.

## Left for the next pass

The MINOR findings, not handled here:

- M-1 the "Only requests without a booking" box is unticked when the page opens
- M-2 office e-mail subjects of a test booking start with `[TEST]`
- M-3 three more purge block reasons
- M-4 the exact words of the status list and of the restore link
- M-5 the board is not tied to a control
- M-6 sentence fragments before assumption brackets
- M-7 the commit named on line 3
- M-8 the long RB list in S0
- M-9 headings that read as translated
- M-10 two wordings ("sit on two rows", "left not Pass")
- M-11 the "Delivered to GNet" cell sentence in S11
- M-12 what to have at hand before reading the purge list
- M-13 what Upstash is
- M-14 the sentence the driver response page shows (now quoted in S6.2 and S6.3 as part of B-2; check for other places)
- M-15 GNet sees the test driver's name and phone (now said in S4 item 2 as part of I-10; the S7 part is open)
- also the review's table "One thing called by several names"

## Second pass

Date: 2026-12-23. Handles what the first pass left: the MINOR findings, one name per thing, and corrections to the owner
page and the readiness list. Documents only; nothing run against GNet, a database or the live site; nothing pushed. The
procedure test passes (15 of 15) and was not changed; `tsc` stays at 25 errors. No section id and no step number moved,
so no live plan needed a new citation.

### Minor findings

| Id | Outcome | Commit | Notes |
|----|---------|--------|-------|
| M-1 | fixed | `b10768ff` | Four places now say "check the box is not ticked". It starts unticked (`GnetExchangeLogPanel.tsx`, `NO_FILTERS`). |
| M-2 | fixed | `b10768ff` | S14 case 4, S6.2 step 9, S6.3 step 10. Step 7 of S6.2 and S6.3 already said it after the first pass. |
| M-3 | fixed | `b10768ff` | The three schema reasons added to S13. |
| M-4 | fixed | `b10768ff`, `06d1c3a7` | The restore link is quoted with its three dots. The status list is described once in the reading guide; the words with the current status in them are not a fixed label. |
| M-5 | fixed | `b10768ff`, `06d1c3a7` | The board is "`Bookings`", tab "`Board`" (`BookingsWorkspace.tsx`). |
| M-6 | fixed | `b10768ff` | Five fragments completed. |
| M-7 | nothing to change | - | `be13efac` is still the newest commit touching `app components lib scripts supabase`; the later commits are documents. |
| M-8 | fixed | `b10768ff` | The long list is gone. RB-15 and RB-16 were cited only there (the test wants each used), so they now stand in S14 case 1 and S6.1, "Поездка", step 10. |
| M-9 | fixed | `b10768ff` | Heading and two openers reworded. |
| M-10 | fixed | `b10768ff` | Both wordings. |
| M-11 | moved | `b10768ff` | The sentence is now in `102-PILOT-TRIP.md`; the line in `102-READINESS.md` points there. |
| M-12 | fixed | `b10768ff` | S13 says what to have at hand before the list. |
| M-13 | fixed | `b10768ff` | Upstash is explained in S4 item 6. |
| M-14 | already fixed in the first pass | - | S6.2 and S6.3 quote the sentence; no other place says it. |
| M-15 | fixed | `b10768ff` | S7.1 step 2. The S4 part was done in the first pass. |

### One name per thing (`06d1c3a7`)

The names are listed once in "Как читать этот документ".

| Old names | The one name |
|---|---|
| заказ, поездка, заявка, бронь | заказ (the record in our admin); заявка only for what GNet sends; поездка only for the drive itself; бронь gone |
| карточка заказа, окно заказа; карточки в списке | карточка заказа; on the phone list: плитка заказа |
| страница заказов, страница "Bookings" | список заказов |
| партнёрская запись, строка, партнёрская строка | партнёрская запись |
| блок «GNet status delivery», блок доставки, "блок" | блок доставки |
| сведения для GNet, сведения «GNet evidence» | раздел «GNet evidence» |
| Exchange log, журнал | журнал обмена (screen paths keep the English labels) |
| запись обмена, строка журнала | строка обмена |
| экран поездки, экран водителя | экран поездки |
| пометка, метка, отметка | метка |
| transaction id, id поездки, id заявки GNet, номер GNet | «Transaction ID»; ours is "наш номер заказа" |
| список изменений, "Change history" | список изменений. The review suggested the English label, but the screen shows no such heading. |
| удаление тестовых поездок | удаление тестовых заказов (also the title of S13) |
| защита доказательств, удержание | защита доказательств ("то же самое, что удержание" said once) |
| день выпуска, день выкатки | день выпуска ("то же самое, что день выкатки" said once) |
| ворота, "можно начинать" | ворота, defined in the reading guide |
| общий шаг 1, общие действия выше | общий шаг 1 |
| period "All", list "Future" | период |

### Owner page and readiness list

| Item | Commit | What changed |
|------|--------|--------------|
| a. F-36 | `38ca4744` | No admin way out once the test driver accepted; the assistant may not change the database for it; three options, the database change being a new allowed write. |
| b. Q-04 | `c850f462` | The owner holds the phone and the mailbox of each test driver, ideally separate driver records, signed in to the cabinet before the case. |
| c. Section 8 | `a47e83c8` | Quotes the procedure's new list instead of the old one-line rule. |
| d. Deploy day | `45a4b712` | Section 6 step 1: check `GNET_POSITION_SHARING` is not `on` before approving the release. |
| e. F-37 (new) | `fdb01c5e` | In both files, with one warning line in the S5 rule block of the procedure. The server lets a pending GNet booking be cancelled from the list cards or the board and GNet is sent CANCEL. Read from the code, not tried. |
| f. Extra questions | `686c98b6` | Nine (11 to 19), 16 and 17 conditional; F-08 reworded in both files. |
| g. Stale lines | `7bf90ec0` | The readiness list no longer says the owner page is unwritten. |
