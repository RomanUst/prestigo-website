---
phase: 99-partner-updates-cancellations
scope: ui (office admin + driver screens)
reviewed: 2026-12-21T23:57:53Z
depth: standard
diff_base: 303c2d5f
files_reviewed: 20
files_reviewed_list:
  - components/admin/gnet/GnetPartnerChangeMarker.tsx
  - components/admin/gnet/GnetPartnerChangesBlock.tsx
  - components/admin/BookingsTable.tsx
  - components/admin/dispatch/BoardCard.tsx
  - components/admin/BookingDetailPanel.tsx
  - components/admin/BookingChangeHistory.tsx
  - app/(internal)/driver/trip/[token]/TripScreen.tsx
  - app/(internal)/driver/trip/[token]/TripScreenForToken.tsx
  - lib/gnet-booking-info.ts
  - lib/gnet-partner-driver.ts
  - lib/gnet-partner-change.ts
  - app/api/admin/bookings/[id]/gnet-change-reviewed/route.ts
  - app/api/admin/bookings/[id]/audit-log/route.ts
  - app/api/driver/trip/[token]/progress/route.ts
  - tests/gnet-partner-marker.test.tsx
  - tests/gnet-partner-changes-block.test.tsx
  - tests/booking-change-history.test.tsx
  - tests/driver-partner-change.test.tsx
  - tests/admin-gnet-partner-review.test.ts
  - tests/gnet-booking-info.test.ts
findings:
  critical: 0
  warning: 6
  info: 7
  total: 13
status: issues_found
---

# Phase 99: Code Review Report (UI scope)

**Reviewed:** 2026-12-21T23:57:53Z
**Depth:** standard
**Files Reviewed:** 20 (14 source, 6 test)
**Status:** issues_found

## Summary

Reviewed the office and driver surfaces of Phase 99: the list and board chips, the "Partner changes" field with
"Reviewed", the partner rows of the change history, the driver's "Changed by partner" block with "Seen", the loaders
that feed them and the three routes they call. Migrations 116 and 117 and `lib/gnet-price-deliver.ts` were read only to
check the client/server contract.

No security defect was found. The admin route checks the session admin flag before any read, takes the operator id from
the session only and reads no body field. The driver action takes no id from the body and resolves the assignment from
the token. Partner text reaches the screen only as React text (no `dangerouslySetInnerHTML`, no partner value in a URL
or attribute). The driver block carries labels only: no value, phone, price or note text. No hard-coded price was added
under `app/` or `components/`. No new `role="status"` element was added, so the 2 failing tests of
`tests/BookingsTable.test.tsx` are unchanged by this phase (re-run: 2 failed, 408 passed across the 8 files).

The defects are in marker lifetime and in what a press confirms:

- "Driver has not seen the change" has no way to clear once the driver is replaced or the trip is over (UWR-01).
- "Reviewed" and "Seen" both confirm events that were never on the presser's screen (UWR-02, UWR-03). Both were
  declared as known gaps in 99-10 and 99-08. I consider both real defects, and UWR-02 is cheapest to fix now, before
  migration 116 is applied.
- A failed events read removes every partner mark with nothing on screen (UWR-04). This matters more than usual
  because that query has never run against a real database.
- The reference figure reads "being calculated" for good when the reference run gave up (UWR-05).
- The new chips are 3 to 4 times wider than the 120px status column (UWR-06, reasoned from the CSS, not rendered).

`99-UI-SPEC.md` does not exist in the phase directory; the review used 99-CONTEXT.md and the 99-06/07/08/10 summaries.

## Narrative Findings (AI reviewer)

## Warnings

### UWR-01: "Driver has not seen the change" never clears after a driver change or once the trip is over

**File:** `lib/gnet-partner-change.ts:444-447` and `:485-488`; read by `lib/gnet-booking-info.ts:138-141`, filter at `:348-349`

**Issue:** `driverNotSeenAt` is set while an applied, noticed event has no `driver_seen_at` and its assignment row is
"live" (`status !== 'declined' && !released_at`). That test does not say the assignment is still the trip's current one.
`app/api/admin/bookings/[id]/assign/route.ts:139-141` inserts a new `driver_assignments` row on a reassignment and
leaves the earlier driver's row accepted and unreleased (the comment on `pickTripAssignment` in `lib/fleet.ts:198-200`
says the same). Nothing sets `released_at` on completion, cancel or no-show either. In all of these cases the driver can
no longer press "Seen": `TripScreenForToken.tsx:199-216` shows the ended or completed view, and
`ackPartnerChange` (`lib/gnet-partner-driver.ts:76-78`) and `hasTripIdentity` answer `invalid_token`. The office
"Reviewed" press does not touch this mark by design. So nobody can clear it.

**Failure scenarios:**
1. Partner moves the pickup time, driver A is notified and does not press "Seen". The office replaces A with driver B.
   B's sheet shows no block (the loader reads B's assignment id). The list chip, the board flag and the line "Driver
   has not seen the change yet" stay for the whole life of the booking, although B sees the current details.
2. Driver never presses "Seen" and completes the trip. The completed booking keeps the amber chip for good.
3. Same, then the partner cancels: the cancelled booking shows "Driver has not seen the change" next to "Cancelled by
   partner" for good.

The event row also stays inside `PARTNER_EVENT_FILTER` for good, so it is re-read on every list page.

**Fix:** decide the mark on the current state, not only on the old assignment row.
```ts
// lib/gnet-booking-info.ts: add driver_id to PARTNER_EVENT_COLUMNS, and pass the booking's own state
summarizePartnerChanges(events, r.reference_amount_eur ?? null, {
  bookingStatus: own?.status ?? '',
  bookingDriverId: own?.driver_id ?? null,
})

// lib/gnet-partner-change.ts
const open = !TERMINAL.has(ctx.bookingStatus)
driverNotSeenAt: open
  ? newestAt(newestFirst, r =>
      applied(r) && r.driver_notice && !r.driver_seen_at && !r.assignment_removed &&
      hasLiveAssignment(r) && r.driver_id === ctx.bookingDriverId)
  : null,
```
`loadPartnerChangeSummary` needs the same two values (one more column read from `bookings`). Add tests for the three
scenarios above; today only "declined" and "released" are covered (`tests/gnet-partner-change.test.ts:503-504`). The
same-driver case (a new assignment row for the same driver) also needs a decision: compare the event's assignment id
with the current assignment id if that case must clear too.

### UWR-02: "Reviewed" clears partner requests the operator never saw, including a refused cancel

**File:** `app/api/admin/bookings/[id]/gnet-change-reviewed/route.ts:48-51`; `components/admin/gnet/GnetPartnerChangesBlock.tsx:101-119`; RPC at `supabase/migrations/116_gnet_partner_changes.sql:372-376`

**Issue:** Declared in 99-10-SUMMARY ("Issues Encountered"). I report it because I think it is a real defect, not a
cosmetic gap. The press sends no event ids and no cut-off time, and the RPC stamps every unreviewed event of the
booking. The bookings list does not poll, so the panel can be minutes or hours old. The answer then carries the fresh
summary, which no longer contains the event, so it never appears on any screen.

**Failure scenario:** 13:00 the operator opens a partner booking that shows "Changed by partner" and leaves the panel
open. 13:40 the partner sends CANCEL inside the last hour; it is refused (D-05: red marker until the office decides).
13:45 the operator presses "Reviewed" on the stale panel. The refused cancel is stamped reviewed with the change. The
red chip, the board flag and the block line are never shown. Only the operator email and a history row remain, and the
`partner_reviewed` history row says "2" without saying what was reviewed.

**Fix:** confirm only what was on screen. The block already holds the ids (`changes.unreviewed[].id`).
```ts
// block
body: JSON.stringify({ eventIds: current.unreviewed.map(e => e.id) })
// route: z.object({ eventIds: z.array(z.string().uuid()).min(1).max(100) }).strict()
supabase.rpc('gnet_partner_mark_reviewed', { p_booking_id, p_operator_id, p_event_ids })
```
```sql
-- 116, not applied yet: add p_event_ids uuid[]
WHERE e.booking_id = p_booking_id AND e.reviewed_at IS NULL AND e.id = ANY (p_event_ids)
```
The ids stay scoped by `booking_id`, so a forged id of another booking does nothing. Migration 116 is not applied
anywhere, so this is the moment to change the RPC signature; afterwards it needs a new migration.

### UWR-03: "Seen" confirms a partner change the driver was never shown

**File:** `lib/gnet-partner-driver.ts:80-87`; `app/(internal)/driver/trip/[token]/TripScreen.tsx:566-584`

**Issue:** Declared in 99-08-SUMMARY ("Issues Encountered"). I think it is a real defect because the stored
acknowledgement is the whole point of D-13. The press sends the action alone and the update stamps every unseen event of
the assignment at the moment of the request, not the ones behind the block on screen. The window is not only the 30 s
refresh: the interval does not refresh while the tab is hidden (`TripScreen.tsx:288-290`), so a phone that comes back
from the background shows the old block until the refresh started at `:295` lands.

**Failure scenario:** The block says "Changed: Stops". The driver's phone goes to the background. The partner moves the
pickup time. The driver returns and taps "Seen" on the old block before the refresh lands. Both events are stamped. The
next render has no block, so "Changed: Pickup time" is never shown, and the office mark "Driver has not seen the change"
clears for a change the driver did not confirm. `tests/driver-trip-progress.test.ts` pins this filter list exactly
(`assignment_id`, `outcome`, `driver_notice`), so the test would fail on the fix and must change with it.

**Fix:** send the block's time and stamp nothing newer.
```ts
// lib/driver-trip-step.ts
z.object({ action: z.literal('ack_partner_change'), at: z.string().datetime({ offset: true }) }).strict()
// lib/gnet-partner-driver.ts
.eq('kind', 'update').lte('created_at', at)
// TripScreen.tsx
postProgress({ action: 'ack_partner_change', at: partnerChange.at })
```
`at` is only an upper bound on rows of the token's own assignment, so it adds no way to reach another trip.

### UWR-04: A failed events read removes every partner mark with nothing on screen

**File:** `components/admin/BookingDetailPanel.tsx:385`; `components/admin/gnet/GnetPartnerChangesBlock.tsx:96`; `components/admin/gnet/GnetPartnerChangeMarker.tsx:62-64`; source of the null at `lib/gnet-booking-info.ts:138-141` and `:361-364`

**Issue:** When the events read fails, `partner_changes` is `null`. The chips render nothing, the board adds no flag and
the booking view hides the whole "Partner changes" field. The office cannot tell "no partner request" from "could not
read". The neighbouring block handles the same case on screen: `GnetPushBlock.tsx:218-219` prints "GNet exchange status
unavailable." for `push === null`.

**Failure scenario:** The `.or(...)` filter and the `assignment:driver_assignments(...)` embed have only run against
test doubles (declared in 99-06). If PostgREST rejects either on the real database, or the read times out, every refused
cancel and every partner change disappears from the list, the board and the booking view, and the only trace is a
server log line. The office reads the absence of a red chip as "nothing happened".

**Fix:** show the unknown state in the booking view, where the field has room for a sentence.
```tsx
{booking.booking_source === 'gnet' && booking.gnet && booking.gnet.partner_changes === null && (
  <DetailField label="Partner changes" value={<span style={mutedLabel}>Partner changes unavailable.</span>} />
)}
```
Use `=== null` only: `undefined` means a fixture or an older row without the field. Add one test for it.

### UWR-05: The reference figure reads "being calculated" for good, and one "Reviewed" press dismisses it

**File:** `components/admin/gnet/GnetPartnerChangesBlock.tsx:143-147`; contract at `supabase/migrations/117_gnet_partner_update.sql:431` and `lib/gnet-price-deliver.ts:216`

**Issue:** Migration 117 sets `reference_amount_eur` to NULL when a new reference run is queued. A reference run that
gives up after 5 attempts ends its outbox row and writes nothing (`giveUp` skips `markFailed` for a reference run). There
is no stored "failed" state, so the block cannot tell "still running" from "gave up" and prints
"Newly computed reference: being calculated" until someone presses "Reviewed".

Second part of the same contract: "Reviewed" is one press for every mark. An operator who wants to clear "Changed by
partner" while the figure is still missing also clears the price check, and the figure is then shown nowhere, even when
the run finishes a second later. D-18 asks for the price marker "with the newly computed reference figure".

**Failure scenario:** The partner changes the drop-off to an address Google cannot route. The reference run fails five
times. The booking view says "being calculated" for days. The operator waits for a figure that will not come.

**Fix (smallest):** say only what is known, and stop promising a result once the change is old.
```tsx
const REFERENCE_WAIT_MS = 10 * 60 * 1000
const waiting = Date.now() - Date.parse(priceEventAt) < REFERENCE_WAIT_MS
reference === null ? (waiting ? 'being calculated' : 'not available, check the price by hand') : formatReferenceAmount(reference)
```
`priceEventAt` is the time the list chip already uses (`GnetPartnerChangeMarker.tsx:35-36`). A stored state
(`reference_calc_state`) is the complete fix and belongs in migration 116/117 while they are not applied. For the second
part, either keep the price line after "Reviewed" while `reference_amount_eur` is set, or accept it and say so in the
owner actions list.

### UWR-06: The new chips are far wider than the 120px status column and the board card

**File:** `components/admin/gnet/GnetPartnerChangeMarker.tsx:26` and `:73-75`; `components/admin/BookingsTable.tsx:461-473` and `:895`; `components/admin/dispatch/BoardCard.tsx:299` and `:346-350`

**Issue:** Declared as "human judgment" in 99-06-SUMMARY (D2, D3). Not rendered in a browser here either; the following
is reasoned from the CSS. `BadgeShell` is `white-space: nowrap`, uppercase, 0.08em tracking at 11 to 12px. The chip
texts are 30 to 49 characters: "PARTNER ASKED TO CANCEL — REFUSED · 22 DEC, 14:30" is about 450 to 500px, "PARTNER
ASKED FOR A CHANGE — REFUSED" and "CANCELLED BY PARTNER · 22 DEC, 14:30" about 370px, "DRIVER HAS NOT SEEN THE
CHANGE" about 320px. The table uses automatic layout (`BookingsTable.tsx:996`, no `table-layout: fixed`), where a
cell's minimum content width beats the `width: 120` hint. The ellipsis of `BadgeShell` needs a definite width on an
ancestor; inside an auto-layout cell the percentage `max-width: 100%` is ignored for the minimum width, so the column
grows to the chip. The table wrapper is `overflow: hidden`, so what does not fit is cut on the right, and Status is the
second-to-last column. The Amount column comment at `:442` ("160, not 100: 'Price not calculated' does not fit") shows
this table already reacts to chip width. On the board the flag row is a wrapping flex row whose items cannot shrink
below their content, in columns with `min-width: 140px`.

**Failure scenario:** A page of bookings contains one refused partner cancel. The Status column grows to about 450px,
the other columns are squeezed or the right edge of the table (status and the open arrow) is cut. On the board the red
chip sticks out of its card.

**Fix:** keep the sentence in `title` and in the booking view, and make the list and board chips fit.
```tsx
// option A: let these chips wrap
<BadgeShell family={FAMILY[kind]} label={...} wrap />   // BadgeShell: whiteSpace: wrap ? 'normal' : 'nowrap'
// option B: short list labels, full label + time in title
const SHORT = { partner_cancel_refused: 'Cancel refused', partner_update_refused: 'Change refused',
  partner_changed: 'Changed', driver_not_seen: 'Driver not seen', price_check: 'Check price',
  cancelled_by_partner: 'Partner cancelled' }
```
D-05 and D-17 ask for the time in the list: with option B put it on a second muted line under the chip, not inside the
nowrap chip. Whichever is chosen, look at one refused cancel at 1280px and on the board before the deploy.

## Info

### UIN-01: History times are browser-local, the block and the chips above them are Prague time

**File:** `components/admin/BookingChangeHistory.tsx:74-84`
**Issue:** `formatTimestamp` has no `timeZone`, so it prints the browser's zone. The "Partner changes" block
(`formatPushTime`) and the chips print Europe/Prague, and the block now tells the operator "Values: see Change history
below". An operator whose laptop is not on Prague time sees the same partner event at two different times in one panel.
The formatter is older than this phase; the pairing is new.
**Fix:** add `timeZone: 'Europe/Prague'` to `formatTimestamp` (and update the expected strings of the history tests).

### UIN-02: The board shows 3 flags and "GNet" takes the first one

**File:** `components/admin/dispatch/BoardCard.tsx:271-301`, `:348`
**Issue:** The order is no-show, GNet, push failed, GNet refused cancel, then the four partner flags. With "No-show
requested" and "GNet push failed" on the card, the red "Partner asked to cancel — refused" falls into the neutral grey
"+N" chip, readable only in its `title`. A card with all four partner flags shows only the two refusals.
`tests/gnet-partner-marker.test.tsx` checks `flagsOf` order only and never renders `FlagRow`.
**Fix:** put the danger-family flags before the informational "GNet" chip, or colour "+N" red when a hidden flag is red.

### UIN-03: "Seen" on a dead link says "Could not save. Try again."

**File:** `app/(internal)/driver/trip/[token]/TripScreen.tsx:571-578`
**Issue:** A 400 `invalid_token` (trip cancelled, completed or reassigned since the last render) goes to the generic
error. The step and no-show handlers call `handleSharedFailure`, which refreshes at once so the ended view appears.
Here the driver can retry in vain until the 30 s refresh.
**Fix:** `else if (status === 400 && body?.error === 'invalid_token') { router.refresh() } else { setSeenState('error') }`.

### UIN-04: The "Reviewed" patch spreads a `gnet` object captured before the request

**File:** `components/admin/gnet/GnetPartnerChangesBlock.tsx:97`, `:118`
**Issue:** `{ ...gnet, partner_changes }` uses the `gnet` of the render in which the button was clicked. A board poll
(`syncRows`) or a `GnetPushBlock` action that lands while the request is in flight is overwritten with the older `push`
summary until the next poll. `GnetPushBlock.tsx:140` has the mirror image and can write back an old `partner_changes`.
**Fix:** let the patch sink merge `gnet` (for example `onPatched(id, { gnet: { partner_changes } })` with a one-level
merge of `gnet` in `handlePatched`, the list and the board), or read the latest booking through a ref before patching.

### UIN-05: Four of six chips keep their time in `title` only

**File:** `components/admin/gnet/GnetPartnerChangeMarker.tsx:71-74`
**Issue:** `title` is not reachable on touch screens (the mobile cards) or by keyboard. The times are in the booking
view, so this is a convenience gap, not lost information.
**Fix:** none needed if UWR-06 option B moves the time to a visible second line.

### UIN-06: Small consistency items

**File:** `lib/gnet-partner-driver.ts:80-86` vs `:35-42`; `components/admin/gnet/GnetPartnerChangeMarker.tsx:41-52` vs `components/admin/gnet/pushTime.ts`
**Issue:** (a) The acknowledgement update has no `.eq('kind', 'update')` while the loader has it. Harmless today because
the CHECK `gnet_partner_events_cancel_not_applied` makes "applied" imply "update", but the two filters should read the
same. (b) `markedTime` re-implements `formatPushTime` with the same options; two formatters for one format can drift.
**Fix:** add the `kind` filter; import `formatPushTime` in the marker.

### UIN-07: Tests that would pass with the behaviour broken

**File:** `tests/gnet-booking-info.test.ts`, `tests/gnet-partner-change.test.ts`, `tests/gnet-partner-marker.test.tsx`, `tests/gnet-partner-changes-block.test.tsx`
**Issue:**
- No test covers a reassigned driver or a finished trip for `driverNotSeenAt`, which is why UWR-01 is green.
- The events query is checked as text only (`eventsOrMock` called with the same constant, the select string contains
  the embed). A filter or embed that PostgREST rejects passes every test. Already declared; it makes UWR-04 matter.
- `loadPartnerChangeSummary` and one `attachGnetInfo` case compare the result with `summarizePartnerChanges(own, 96)`,
  the function under use. They prove the wiring, not the content (the next lines of the `attachGnetInfo` case do assert
  values).
- The `BookingDetailPanel` case passes `onPatched={vi.fn()}`, so the panel never re-renders with the patched row. That
  the field, the list chip and the board flag really go away after "Reviewed" is proven nowhere end to end; it rests on
  the existing `patched` event path.
- No test for the block or the chips when `partner_changes` is `null` beyond "renders nothing".
**Fix:** add the UWR-01 cases; add one test that renders `BookingsTable` inside `BookingPanelProvider`, opens the
booking, presses "Reviewed" and expects the chip gone; run the events query once against a database with 116 applied
(owner step, already listed for 99-11).

## Declared gaps read and not re-reported as findings

- Deploy order: `GNET_INFO_SELECT` and the audit-log read name columns that only migration 116 adds (99-06, 99-07).
- The `partner_reviewed` history row shows the operator uuid and a "Not notified" badge; the header is upper-cased to
  "PARTNER (GNET)"; `note:other` reads "Other note (no context)" (99-07, 99-10).
- The 2 failing tests of `tests/BookingsTable.test.tsx` predate the phase (re-run here: still 2, same message).

## What could not be verified

- Nothing was rendered in a browser. UWR-06 and every statement about widths, wrapping and colours come from reading
  the styles.
- Migrations 116 and 117 are not applied. The `.or()` filter, the `driver_assignments` embed, the "Reviewed" RPC and
  the "Seen" update have run against test doubles only. I checked the embed for ambiguity by reading the foreign keys
  (one relationship, `assignment_id`), not by running it.
- Contrast of the "Seen" button (`--admin-text` on `--status-amber-bg`) in the driver theme was not checked.
- That admin and driver screens are English-only was checked against neighbouring strings in the same files, not
  against a written rule.

---

_Reviewed: 2026-12-21T23:57:53Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
