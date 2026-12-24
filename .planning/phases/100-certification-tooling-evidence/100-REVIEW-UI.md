---
phase: 100-certification-tooling-evidence
scope: ui
reviewed: 2026-12-22T17:06:22Z
depth: standard
diff_base: 79da931d
files_reviewed: 60
files_reviewed_list:
  - components/admin/gnet/GnetTestBadge.tsx
  - components/admin/gnet/GnetEvidenceSection.tsx
  - components/admin/gnet/GnetExchangeList.tsx
  - components/admin/gnet/GnetExchangeLogPanel.tsx
  - components/admin/gnet/GnetPartnerForm.tsx
  - components/admin/gnet/GnetPartnersPanel.tsx
  - components/admin/gnet/GnetTabs.tsx
  - components/admin/gnet/GnetBookingBits.tsx
  - components/admin/gnet/pushTime.ts
  - components/admin/BookingsTable.tsx
  - components/admin/BookingsWorkspace.tsx
  - components/admin/BookingDetailPanel.tsx
  - components/admin/BookingPanelProvider.tsx
  - components/admin/BookingSidePanel.tsx
  - components/admin/AssignDriverDialog.tsx
  - components/admin/DriverPickerDialog.tsx
  - components/admin/DriverAssignmentSection.tsx
  - components/admin/DriverForm.tsx
  - components/admin/DriversTable.tsx
  - components/admin/bookingTypes.ts
  - components/admin/dispatch/BoardCard.tsx
  - components/admin/dispatch/DispatchCalendar.tsx
  - app/(internal)/admin/(dashboard)/gnet/exchange-log/page.tsx
  - app/(internal)/admin/(dashboard)/gnet/layout.tsx
  - app/(internal)/driver/response/page.tsx
  - app/(internal)/driver/trip/[token]/TripCompleted.tsx
  - app/(internal)/driver/trip/[token]/TripDetails.tsx
  - app/(internal)/driver/trip/[token]/TripScreen.tsx
  - app/(internal)/driver/trip/[token]/TripScreenForToken.tsx
  - components/driver/ClosedRideView.tsx
  - components/driver/OfferCard.tsx
  - components/driver/RideList.tsx
  - app/api/admin/bookings/[id]/gnet-evidence/route.ts
  - app/api/admin/gnet/exchange-log/route.ts
  - app/api/admin/gnet/exchange-log/[id]/route.ts
  - app/api/admin/gnet/partners/[id]/test/route.ts
  - app/api/admin/drivers/route.ts
  - app/api/admin/bookings/route.ts
  - app/api/admin/bookings/[id]/assign/route.ts
  - lib/gnet-exchange-read.ts
  - lib/gnet-exchange-log.ts
  - lib/gnet-test-flag.ts
  - tests/gnet-evidence-section.test.tsx
  - tests/gnet-exchange-list.test.tsx
  - tests/admin-gnet-exchange-log-panel.test.tsx
  - tests/bookings-test-filter.test.tsx
  - tests/assign-driver-dialog.test.tsx
  - tests/DriverAssignmentSection.test.tsx
  - tests/admin-gnet-partners-page.test.tsx
  - tests/driver-trip-test-mark.test.tsx
  - tests/driver-test-mark.test.tsx
  - tests/booking-detail-panel.test.tsx
  - tests/booking-panel-test-mark.test.tsx
  - tests/dispatch-board.test.tsx
  - tests/dispatch-calendar.test.tsx
  - tests/admin-driver-cabinet-ui.test.tsx
  - tests/gnet-test-badge.test.tsx
  - tests/admin-bookings-kpi-decoupling.test.tsx
  - tests/driver-response-page.test.tsx
  - tests/BookingsTable.test.tsx
findings:
  critical: 0
  warning: 8
  info: 7
  total: 15
status: issues_found
---

# Phase 100: Code Review Report - UI (office admin screens and driver screens)

**Reviewed:** 2026-12-22T17:06:22Z
**Depth:** standard
**Files Reviewed:** 60 (32 UI source files in full or by diff, 7 routes and 3 lib modules for the contract only, 18 test files)
**Status:** issues_found

## Summary

Scope: the screens of Phase 100 in the worktree `Prestigo-wt-phase97` (branch `docs/97-context`, diff base `79da931d`): the TEST marks, the list filter, the two switches, the assignment rule, the GNet evidence section, the exchange list, the Exchange log tab and the driver's TEST mark. Server logic was read only as far as the screens depend on it.

No critical finding. The untrusted-text rule holds everywhere I looked: stored bodies, messages, transaction ids, partner names and references reach the page only as React text; there is no `dangerouslySetInnerHTML`, no markdown, and the only two links of the phase are a static `/admin/drivers` and `/admin/bookings?search=` built from our own booking reference through `encodeURIComponent`. The body states (`json`, `none`, `too_large`, `erased`) and the erased flag of a row come from the server. The phase adds no `role="status"`, no `aria-live` and no duplicated element id (checked in the added lines and by the two T17 tests); `tests/BookingsTable.test.tsx` still fails on exactly its two old cancel-dialog cases. No hex colour, no price, no euro sign in the added lines. Before migration 118 the screens degrade as the plans say: a driver row without `is_test` counts as not test, so every driver is offered for a real booking; an untouched Test driver switch sends no `is_test` key; the list filter retries without `p_test`.

The eight warnings are about truthfulness in degraded and stale states, not about the main path:

- the evidence section states "nothing" where it should say "not read" (UWR-01), and mixes live fields with a stale answer without saying so (UWR-02);
- a list answer with one bad element throws during render, and the admin has no error boundary (UWR-03);
- two sentences assert something the screen cannot know (UWR-04, UWR-06, UWR-07);
- the static admin-only scan is weaker than the contract describes (UWR-05), and two tests of the log panel are close to the default timeout when the suite runs in parallel (UWR-08).

Four of them (UWR-01, UWR-02, UWR-04, UWR-06) are limits the summaries declare. They are reported again on purpose: in each case the screen prints a sentence that is false, and in three of them the data to print the true one is already in the browser.

## Warnings

### UWR-01: Evidence items 3, 4 and 5 say "nothing was sent" when the content was not read, or sits in the old Notes field

**File:** `components/admin/gnet/GnetEvidenceSection.tsx:178-193` (passengers), `:195-205` (vehicle), `:210-231` (notes), `:52-53` (the error sentence)
**Declared:** yes, 100-29 "Known limits". Reported because the screen can tell the two cases apart and does not.
**Issue:** `attachReservationContent` (`lib/reservation-content.ts:467-481`) puts a `reservation` object on every GNet row it could read (`loadOfficeReservationContent` seeds `emptyOfficeContent()` for every id) and leaves the key out only when the read failed. The section treats a missing `reservation` as an empty one: `evidenceNotes` returns `[]` and item 5 prints `The partner sent no notes.`; item 3 prints `No passenger list stored.`; with `booking.gnet` missing after a failed info read, item 4 prints `The requested type was not recorded for this reservation.` The load-error block of items 6 to 8 adds `The fields above come from the booking and are complete.`

Second cause, same sentence: for a reservation from before Phase 96 the partner's text is in `bookings.special_requests`. The working view shows it (`BookingDetailPanel.tsx:561`, field `Notes`), and the evidence section of the same panel says `The partner sent no notes.` Two statements about one booking that contradict each other, on the screen made to be shown to GNet's reviewer for FI-7. The `gnettest` reservations that exist today are the likely candidates.

**Failure scenario:** the list request reads the booking rows but the reservation-content read fails once (the catch at `lib/reservation-content.ts:478` logs and returns the rows without `reservation`). The office opens the evidence of a robot booking and takes a screenshot for FI-5 and FI-7: "No passenger list stored. 2 passengers." and "The partner sent no notes." Both are false; nothing on screen says the read failed.

**Fix:** decide per item from what was loaded, and add the two missing sentences to the owner's copy list.

```tsx
// reservation is present on every GNet row that was read; absent means the read failed
const contentUnread = booking.reservation == null
// item 3 and item 5
if (contentUnread) return <p style={mutedText}>Could not read this part. Reload the bookings list.</p>
// item 5, legacy reservation: no note rows, text only in the old field
if (notes.length === 0 && booking.special_requests) {
  return (
    <>
      <span style={strongLabel}>Notes (stored before per-field notes)</span>
      <span style={preWrap}>{booking.special_requests}</span>
    </>
  )
}
// item 4
if (booking.gnet == null) return <p style={mutedText}>Could not read the partner's vehicle request.</p>
```

Drop `and are complete` from `LOAD_ERROR`, or keep it only when `booking.reservation` and `booking.gnet` are present.

### UWR-02: Items 6 to 8 stay as they were at opening while items 1 to 5 follow the poll; nothing shows it

**File:** `components/admin/gnet/GnetEvidenceSection.tsx:381-405` (state and `load`), `components/admin/BookingPanelProvider.tsx:123-134` (`syncRows`)
**Declared:** partly, 100-29 "Known limits" (`Reload evidence asks for items 6 to 8 again; items 1 to 5 follow the booking list`).
**Issue:** the section has no effect on the booking. `syncRows` replaces the selected booking after every list or board poll while the panel is open, so items 1 to 5 re-render with fresh data. Items 6 to 8 are one answer taken when the section was opened and they keep it, with no time of loading on screen.

**Failure scenario:** the office has the section open while the robot runs. The partner's UPDATE arrives: item 1 switches to the new pickup time within one poll, item 6 still lists no change, and the helper `The partner has changed this reservation since the first request` is missing. Or the partner's CANCEL arrives: the header and the status turn to Cancelled, the partner-change block above shows the cancel, and item 7 still reads `The partner has not asked to cancel this reservation.` The screen now contradicts itself, and a screenshot taken at that moment is wrong evidence.

**Fix:** ask again when the booking on screen changes in a way a partner request causes, the way `PaymentPanel` follows `refreshSignal`.

```tsx
const stamp = [
  booking.status, booking.pickup_date, booking.pickup_time, booking.origin_address,
  booking.destination_address, booking.vehicle_class, booking.passengers,
].join('|')
const firstStamp = useRef(stamp)
useEffect(() => {
  if (firstStamp.current === stamp) return
  firstStamp.current = stamp
  if (open) void load()
}, [stamp, open])
```

If a refetch is not wanted, print the loading time beside `Reload evidence` (one new string for the owner's list), so a stale answer is at least dated.

### UWR-03: One bad element in a list answer throws during render, and the admin has no error boundary

**File:** `components/admin/gnet/GnetEvidenceSection.tsx:358-368` (`toEvidence`), `components/admin/gnet/GnetExchangeList.tsx:110-114` (`isBodyView`), `:349` and `:364-366` (sort and map), `components/admin/gnet/GnetExchangeLogPanel.tsx:76-82` (`readPage`)
**Issue:** 100-29 lists "A wrong answer must not break the booking view" as fixed. The guard stops at `Array.isArray`. The elements are trusted:

- `exchanges: [null]` or a row without `direction`: `GnetExchangeList` reads `row.id` and `GnetExchangeEntry` reads `LINE_LABELS[row.direction][side]`, a TypeError in render.
- `partnerEvents: [{ kind: 'update', outcome: 'applied' }]` without `fields`: `event.fields.map` at `GnetEvidenceSection.tsx:293` throws.
- a body answer `{ state: 'json' }` without `value` passes `isBodyView`; `JSON.stringify(undefined)` is `undefined` and `text.includes(marker)` at `GnetExchangeList.tsx:163` throws. `{ state: 'too_large' }` without `bytes` prints `undefined bytes`.
- the log tab: `readPage` accepts any array; a row with `kind: null` throws in `exchangeKindLabel` (`kind.replace`).

There is no `error.tsx` under `app/(internal)/admin` and no error boundary in `components/admin` (searched), so a throw inside the section does not stay in the section: Next.js replaces the whole admin page with its error screen. The summary's own test (`tests/gnet-evidence-section.test.tsx:494`) covers only parts that are not lists.

**Failure scenario:** a later change of `lib/gnet-exchange-read.ts` (or a partner event row written by a future migration with `fields` null and the `?? []` removed) returns one malformed element. Opening `GNet evidence` on any GNet booking then blanks the bookings page for the office, in the middle of dispatch work, instead of showing `Could not read the partner requests.` Today the server builds these objects itself, so the trigger is a server defect, not partner input. Traced through the code, not executed.

**Fix:** one type guard per element; a list with a bad element reads as `null` ("could not be read"), which every item already handles.

```ts
const isExchangeRow = (r: unknown): r is ExchangeRow =>
  !!r && typeof r === 'object' &&
  typeof (r as ExchangeRow).id === 'string' && typeof (r as ExchangeRow).at === 'string' &&
  typeof (r as ExchangeRow).kind === 'string' && ((r as ExchangeRow).direction === 'in' || (r as ExchangeRow).direction === 'out')
const isPartnerEvent = (e: unknown): e is EvidencePartnerEvent =>
  !!e && typeof e === 'object' && typeof (e as EvidencePartnerEvent).id === 'string' &&
  typeof (e as EvidencePartnerEvent).at === 'string' && Array.isArray((e as EvidencePartnerEvent).fields)
const list = <T,>(part: unknown, ok: (x: unknown) => x is T): T[] | null =>
  Array.isArray(part) && part.every(ok) ? part : null
```

Use the same guard in `readPage`, and make `isBodyView` require `'value' in v` for `json` and a numeric `bytes` for `too_large`. Add one test per list with a bad element. A small error boundary around `GnetEvidenceSection` in `BookingDetailPanel` would also keep any future render fault inside the section.

### UWR-04: The Test sender switch prints "Nothing was changed" when it cannot know that

**File:** `components/admin/gnet/GnetPartnerForm.tsx:32` (the sentence), `:515-540` (`confirm`)
**Declared:** yes, 100-16 "Known limits". Reported because the action marks every reservation of a partner in one call and cannot be undone from the admin.
**Issue:** every outcome that is not a 2xx answer ends in `Could not change the test sender setting. Nothing was changed. Try again.`: a thrown `fetch` (connection lost after the request left), a gateway timeout while the database call still commits, and the route's own `unexpected answer` 500 (`app/api/admin/gnet/partners/[id]/test/route.ts:128-129`), which is returned after the function has run. In those three cases the write may have happened. The test at `tests/admin-gnet-partners-page.test.tsx:939-940` pins the sentence for a network failure.

**Failure scenario:** the office confirms `Mark as test sender` for the `gnettest` partner on a weak connection. The database marks 27 reservations; the answer is lost. The step says nothing was changed, the office presses `Keep as it is`. The form shows the switch off and the Partners table shows no chip, while the bookings list now shows TEST on every reservation of that partner, the statistics drop them and only a test driver can be assigned. Nobody connects the two until the page is reloaded.

**Fix:** on a thrown request or a 5xx, read the state before saying anything. The preview route is read-only and returns `isTest`.

```ts
async function settled(): Promise<boolean | null> {
  try {
    const res = await fetch(`${PARTNERS_API}/${partnerId}/test`)
    if (!res.ok) return null
    const json = (await res.json()) as { isTest?: unknown }
    return typeof json.isTest === 'boolean' ? json.isTest : null
  } catch {
    return null
  }
}
// in confirm(): after a throw or a status >= 500
const now = await settled()
if (now === turnOn) return onDone(0)   // the write happened: show the true state, announce without a count
setSwitchError(now === null ? SWITCH_UNKNOWN : SWITCH_ERROR)
```

`SWITCH_UNKNOWN` is one new sentence for the owner's list, for example `Could not confirm the change. Close this window and check the partner before trying again.` Keep `Nothing was changed` for the answers that prove it (404, 422, a preview that shows the old state).

### UWR-05: The static admin-only scan (T14) follows direct imports only, skips the loaders in `lib/`, and does not pin the three names the contract lists

**File:** `tests/driver-trip-test-mark.test.tsx:278-339`
**Issue:** the test can fail, and its matcher sees every import form (`from`, side-effect, dynamic, `require`). Three gaps remain against UI-SPEC "Admin only" and T14:

1. Direct imports only (the test says so at line 325). A driver file that imports an admin component which imports `GnetEvidenceSection` passes.
2. The roots are `app/(internal)/driver`, `app/api/driver`, `components/driver` and `lib/driver-cabinet`. The loaders the driver pages actually call sit outside them: `lib/reservation-content.ts` (four driver imports), `lib/driver-trip-step.ts`, `lib/trip-token.ts`, `lib/no-show.ts`, `lib/stop-marks.ts`, `lib/gnet-partner-driver.ts`. An import of `lib/gnet-exchange-read` added to any of them reaches the driver's page and the scan stays green.
3. The contract also names the strings `gnet_exchange_log`, `gnet-evidence` and `exchange-log`. They are not checked, so a driver loader that reads the table directly, or a driver component that fetches the admin route, passes.

**Failure scenario:** a later plan adds "last exchange" to the driver's partner-change block by importing `loadBookingEvidence` into `lib/gnet-partner-driver.ts`. The trip sheet then carries exchange rows (transaction ids, GNet messages) to a driver's phone; every test of this phase passes.

**Fix:** walk the import graph from the driver roots instead of matching one level. Resolve `@/` and relative specifiers to files, breadth first, and assert the closure holds none of `GnetEvidenceSection`, `GnetExchangeList`, `GnetExchangeLogPanel`, `lib/gnet-exchange-read`. Keep `lib/gnet-exchange-writer` out of that list for the closure check: the driver's step path reaches it legitimately (`lib/driver-trip-step.ts` and `lib/no-show.ts` import `lib/booking-status-service.ts`, which imports `lib/gnet-push.ts`), write only. Add one assertion that no file of the closure outside `lib/gnet-exchange-*.ts` and `lib/gnet-push.ts` contains `gnet_exchange_log`, `gnet-evidence` or `exchange-log`.

### UWR-06: Search plus "Only requests without a booking" answers "No exchange with this transaction ID" for a transaction that exists

**File:** `components/admin/gnet/GnetExchangeLogPanel.tsx:177`
**Declared:** yes, 100-24 "Known limits" (first item). The second declared item, two `Refresh log` buttons while the error box shows, is harmless and accepted.
**Issue:** `empty` is chosen as `filters.tx ? EMPTY.search : filters.unlinked ? EMPTY.unlinked : EMPTY.all`. With both filters on and a transaction that became a booking, the table shows the heading `No exchange with this transaction ID` and `The match is exact. Check the ID or clear the search.` The exchange exists; the checkbox hides it. The other state of the same combination (a transaction without a booking) works.

**Failure scenario:** the office ticked the checkbox earlier to look at refused requests, then pastes the transaction id GNet's reviewer asks about. The tab says no exchange has this id. The office answers GNet that the request never reached us, or starts looking for a lost request, while the row is one click away.

**Fix:** give the combination its own state; the heading must not deny the exchange.

```ts
const empty = filters.tx && filters.unlinked ? EMPTY.searchUnlinked
  : filters.tx ? EMPTY.search : filters.unlinked ? EMPTY.unlinked : EMPTY.all
// EMPTY.searchUnlinked (new copy, owner's list):
// heading 'No request without a booking has this transaction ID'
// body    'The match is exact. Untick "Only requests without a booking" to see an exchange that became a booking.'
```

Alternative without new copy: a search clears the checkbox (`load({ tx: value, unlinked: false })`), since an exact id needs no second filter.

### UWR-07: A failed read of the driver list makes the assignment dialog of a TEST booking say "No driver is marked Test driver."

**File:** `components/admin/AssignDriverDialog.tsx:220`, `:321`, `:411-421`; `components/admin/DriverAssignmentSection.tsx:137-165`
**Issue:** `loadDrivers` swallows a failed read and leaves `drivers` empty with `driversLoading` false. For a test booking the dialog then computes `noTestDriver` and `noneMarked` as true: the select is disabled with `No test driver`, and the line `No driver is marked Test driver.` with the link `Open Drivers` is shown. The section already knows the list was never read (`testDriverById` stays `null`) and uses that to keep the mismatch chip quiet, but does not pass it on. The case `loading: a test booking says nothing about missing test drivers yet` is tested; the failed read is not.

**Failure scenario:** deploy day, the office assigns the owner's test driver to a robot booking. `/api/admin/drivers` answers 500 once. The dialog states that no driver is marked, the office follows the link, finds the driver marked, and has no hint that a reload of the booking view is all that is needed.

**Fix:** pass the fact down and do not make the claim without the list.

```tsx
// DriverAssignmentSection
<AssignDriverDialog ... driversUnavailable={!driversLoading && testDriverById === null} />
// AssignDriverDialog
const noTestDriver = bookingIsTest && !loading && !driversUnavailable && selectableDrivers.length === 0
// and, for every booking, under the select when driversUnavailable:
// 'Could not load the drivers. Close this window and open the booking again.'  (new copy, owner's list)
```

### UWR-08: Two cases of the log panel test take seconds and timed out once under parallel load

**File:** `tests/admin-gnet-exchange-log-panel.test.tsx:389` and `:544`
**Issue:** both cases render 50 to 100 table rows several times and query by role. Run alone they take 1.3 s and 2.0 s; in a run of 16 phase test files in parallel, while the orchestrator's full suite was also running on the machine, `sends the cursor with the filters, appends without a duplicate and ends with End of the log.` hit the default 5000 ms timeout (5404 ms). Two reruns of the file alone passed 31 of 31. The assertion itself is right; the margin is not.

**Failure scenario:** the full suite on a loaded machine or in CI fails on this case now and then, and the failure reads as a paging defect.

**Fix:** give the two cases their own timeout (`it('...', async () => { ... }, 15_000)`), or build the full page from 50 rows of a lighter fixture and query rows by `data-testid` prefix instead of by role.

## Info

### UIN-01: The `Refused` chip of evidence items 6 and 7 is amber; the contract's colour table says danger

**File:** `components/admin/gnet/GnetEvidenceSection.tsx:303`, `:336`
**Issue:** UI-SPEC "Color" gives `Refused` (a refused partner UPDATE or CANCEL) the `danger` family, "same family as the Phase 99 refusal marks", and keeps amber for the exchange result `Refused`. 100-29 records "Refused amber" under "Decisions Made", not under deviations, so the contract and the screen disagree without a note for the owner.
**Fix:** use `danger` in both places, or add the change to the owner's list as a deviation from decision 14/31 of the contract.

### UIN-02: "The exact answer is in the exchange below." is shown whenever any exchange row exists

**File:** `components/admin/gnet/GnetEvidenceSection.tsx:350`
**Issue:** the pointer follows the contract (shown when item 8 has rows). For a reservation cancelled before the log started and pushed a status after it, item 8 has rows and none of them is the cancel, so the sentence points at an answer that is not there.
**Fix:** `data.exchanges?.some((r) => r.direction === 'in' && r.kind === 'cancel')`.

### UIN-03: `Reload evidence` replaces items 6 to 8 with three "Loading..." lines

**File:** `components/admin/gnet/GnetEvidenceSection.tsx:392-405`, `:479-484`
**Issue:** `load` sets the state to `loading` first, so the three items unmount: every opened JSON box closes and the body shrinks under the reader, who is usually scrolled to item 8. Not checked in a browser.
**Fix:** keep the previous answer on screen while the new one loads (a separate `reloading` flag that only disables the button), and swap when it arrives.

### UIN-04: The list of trips with a real driver is cut at 200 without a word

**File:** `components/admin/gnet/GnetPartnerForm.tsx:543-546`, `:587-624`
**Declared:** yes, 100-16 "Known limits". Accepted for the 27 reservations of today; recorded for the second test sender.
**Issue:** the heading counts `withRealDriverCount`, the table shows at most 200 rows, and `Change each of them to a test driver` then asks for something the list cannot support. `hasFinishedTrip` also looks only at the listed rows.
**Fix:** when `withRealDriverCount > withRealDriver.length`, one muted line under the table: `The first 200 are listed.` (new copy).

### UIN-05: After `test_driver_required` or `test_driver_not_allowed` the dialog keeps the list that caused the refusal

**File:** `components/admin/AssignDriverDialog.tsx:300-306`, `components/admin/DriverAssignmentSection.tsx:114-185`
**Issue:** the driver list is read once per mount of the section. When a driver's flag changed after that, the refusal sentence asks the office to choose a test driver from a list that is still the old one; only the trigger's sentence (`test_driver_rule`) says to reload.
**Fix:** on these two codes call a `onStale` prop that makes the section read `/api/admin/drivers` again, or end both sentences with the same reload hint.

### UIN-06: The `too_large` state is recognised by the shape of the stored JSON (for the server reviewer)

**File:** `lib/gnet-exchange-log.ts:350-358` (`bodyView`), used by `app/api/admin/gnet/exchange-log/[id]/route.ts:31`
**Issue:** the browser does not guess the state, as the contract asks; the server does, from an in-band sentinel: any stored body that is exactly `{ "truncated": true, "bytes": <number> }`. An authenticated sender whose request body has that shape is stored as an invalid request and shown as `Too large to store (N bytes). Not recorded.`, which hides what was sent. No risk beyond a wrong line in the evidence; a marker the redaction filter can never let through from outside, or a column, would close it. Outside the UI scope; noted because the state rule is on the UI checklist.

### UIN-07: The JSON box is focusable and labelled but has no role

**File:** `components/admin/gnet/GnetExchangeList.tsx:159`
**Declared:** 100-23 notes that a screen reader may not announce the label.
**Issue:** `pre` with `tabIndex={0}` and `aria-label` is a generic element; a name on a generic element is not announced by every screen reader, so a keyboard user lands on an unnamed stop.
**Fix:** add `role="group"` (no new live region, no new id), which makes the label valid.

## Checked and found in order

- **Untrusted text (focus 1):** bodies only through the `pre` as a text child; a body stored as a string is shown as that string and copied as that string; `Copy JSON` writes the same `text` variable the `pre` renders, and exists only beside a shown JSON; `none`, `too_large`, `erased` show their sentence with no copy button; the erased flag of a list row is computed on the server. Bodies are capped at 64 000 bytes on the server and the box at 320px.
- **Evidence section (focus 2):** closed on mount, no body in the DOM, no request; every opening asks again; one request at a time (`inFlight`); the panel is keyed by booking id (`BookingPanelProvider.tsx:157`), so no answer of one booking can land under another; failure keeps items 1 to 5 and offers `Try again`; a part that is not a list reads as "could not be read"; notes are a read-only list, `GnetNotesBlock` is not mounted twice; a "Show to driver" switch pressed above reaches item 5 through `onNoteVisibilityChange`. The matching of partner values to events compares the two timestamp strings; migrations 116 and 117 write both rows with `now()` in one transaction into two `timestamptz` columns, so the strings should be equal. Not run against a database.
- **Exchange log tab (focus 3):** nothing is sent while typing; the trimmed value is sent once; a superseded first-page answer and a superseded older page are dropped (`latest`), the same address is never sent twice (`pending`), older rows are appended without duplicates, `Show 50 older` is disabled while it runs and survives a failed page; the server reads 51 rows to decide `nextCursor`, so the end line is right; a refresh or a filter change closes the opened rows, paging keeps them.
- **TEST marks (focus 4):** chip in the Ref cell after `GNet` and before `New partner`, in the mobile card, never in the Status column; own row on the board card and in the drag overlay, `flagsOf` untouched; word and dashed border in the calendar with the status colours unchanged; header chip is a sibling of the `h2`; `Test sender` follows the partner's flag. A booking that is not test, or has no field, renders the same markup as before on the board, the calendar, the header and every driver screen. In the list the Ref cell now wraps for every row (the contract's fix for 99-REVIEW-UI UWR-06). Both KPI requests carry `test=hide`.
- **Assignment (focus 5):** the rule is one function (`assignmentRuleError`) used by the dialog and the route; the board's picker passes the full booking, so the flag arrives; the three 422 codes map to their sentences; the mismatch chip needs a read driver list and stays quiet otherwise.
- **Switches (focus 6):** the partner switch never flips by itself and `Save changes` carries no test field; the confirm is disabled until the counts are in; a second press sends nothing; Esc, scrim and the corner X do nothing while the request runs; focus goes to the safe button and back to the switch. The driver switch is sent only when changed; a refusal restores the stored state and keeps the form open.
- **Driver screens (focus 7):** only the mark is added. The selects gain `is_test` and nothing else; phone timing, notes, fees and steps are untouched; no driver file names `Test sender`.
- **Declared limits accepted as they are:** `Only test` and `Hide test` show unfiltered rows until migration 118 (apply and deploy on one day); the Test driver switch answers 500 before 118; Esc on the confirm step closes the whole partner window; a cancelled trip link shows no TEST; a test block that runs past midnight loses "continues" from its accessible name; items 6 and 7 read "Could not read the partner requests." until migration 116.

## Not verified

- **Nothing was rendered in a browser.** Everything on the contract's deploy-day list stays open: wrapping of the Ref cell at 1280px (wrapped chips keep their 8px left margin, so they will sit 8px right of the reference), the 140px board column, the dashed border in both themes, the sticky header at 375px, the confirm step at 375px, the scroll position when the evidence opens or reloads, a body near the size cap, the clipboard on the production origin in Safari, the keyboard path and focus rings.
- **Time parsing in Safari.** Stored times carry six fractional digits and an offset. If a browser cannot parse that form, `formatExchangeTime` gives the raw ISO text back, offset included, which the contract forbids on screen. Deploy-day check 15 covers it.
- **Live database.** Migrations 116 to 119 are files only. The keyset paging, the preview function, the instant shared by a partner event and its history rows, and the driver trip check were read, not run.
- **Server logic** of the routes, the writers, the purge and the SQL: another reviewer.
- **Type check:** not run (`tsconfig.json` is incremental and would write a build file; this review writes only this file). ESLint `--quiet` on the 15 largest changed UI files: clean.
- **Tests:** not the full suite. 16 phase test files in one run: 596 of 597 passed, the one failure is UWR-08; `tests/admin-gnet-exchange-log-panel.test.tsx` alone, twice: 31 of 31. `tests/BookingsTable.test.tsx`: 119 passed, 2 failed, the two known cancel-dialog cases. Of the 18 test files listed, the case lists were read in full and the bodies of the cases that pin T5, T7, T14, T17, T19, the shape guard and the switch errors.
- **UWR-03** was traced through the code, not reproduced: reproducing it needs a test file inside the tree.

---

_Reviewed: 2026-12-22T17:06:22Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
