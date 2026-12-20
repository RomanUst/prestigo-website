---
phase: 98-chauffeur-vehicle-closing-charges
reviewed: 2026-12-20T00:00:00Z
depth: standard
files_reviewed: 63
files_reviewed_list:
  - app/(internal)/admin/(dashboard)/fleet/page.tsx
  - app/(internal)/admin/(dashboard)/settings/page.tsx
  - app/(internal)/driver/trip/[token]/StopMarks.tsx
  - app/(internal)/driver/trip/[token]/TripDetails.tsx
  - app/(internal)/driver/trip/[token]/TripScreen.tsx
  - app/(internal)/driver/trip/[token]/TripScreenForToken.tsx
  - app/api/admin/bookings/[id]/assign/route.ts
  - app/api/admin/bookings/[id]/assignment/route.ts
  - app/api/admin/bookings/[id]/gnet-close-correct/route.ts
  - app/api/admin/bookings/[id]/gnet-close/route.ts
  - app/api/admin/bookings/[id]/vehicle/route.ts
  - app/api/admin/bookings/dispatch/route.ts
  - app/api/admin/bookings/route.ts
  - app/api/admin/drivers/[id]/route.ts
  - app/api/admin/drivers/route.ts
  - app/api/admin/fleet/[id]/route.ts
  - app/api/admin/fleet/[id]/trips/route.ts
  - app/api/admin/fleet/route.ts
  - app/api/admin/settings/route.ts
  - app/api/cron/reminder-24h/route.ts
  - app/api/cron/reminder-2h/route.ts
  - app/api/driver/trip/[token]/progress/route.ts
  - components/admin/AdminSidebar.tsx
  - components/admin/AssignDriverDialog.tsx
  - components/admin/BookingChangeHistory.tsx
  - components/admin/BookingDetailPanel.tsx
  - components/admin/BookingsTable.tsx
  - components/admin/DriverAssignmentSection.tsx
  - components/admin/DriverForm.tsx
  - components/admin/DriversTable.tsx
  - components/admin/PickupFreeWaitSettings.tsx
  - components/admin/TripRouteSection.tsx
  - components/admin/bookingTypes.ts
  - components/admin/dispatch/BoardCard.tsx
  - components/admin/fleet/FleetSwitchOffDialog.tsx
  - components/admin/fleet/FleetTable.tsx
  - components/admin/fleet/FleetVehicleForm.tsx
  - components/admin/fleet/fleet-ui.ts
  - components/admin/gnet/GnetCloseTripDialog.tsx
  - components/admin/gnet/GnetPushBlock.tsx
  - components/admin/gnet/pushTime.ts
  - lib/booking-stops.ts
  - lib/driver-cabinet/profile.ts
  - lib/driver-cabinet/rides.ts
  - lib/driver-trip-step.ts
  - lib/email.ts
  - lib/fleet-admin-schemas.ts
  - lib/fleet-release-notify.ts
  - lib/fleet-vehicle.ts
  - lib/fleet.ts
  - lib/gnet-booking-info.ts
  - lib/gnet-client.ts
  - lib/gnet-close-data.ts
  - lib/gnet-close-lines.ts
  - lib/gnet-push-state.ts
  - lib/gnet-push.ts
  - lib/google-calendar.ts
  - lib/payments/cancel.ts
  - lib/stop-marks.ts
  - next.config.ts
  - supabase/migrations/113_fleet_vehicle_assignment.sql
  - supabase/migrations/114_gnet_close_lines_correction.sql
  - supabase/migrations/115_stop_marks.sql
findings:
  critical: 1
  warning: 4
  info: 5
  total: 10
status: issues_found
---

# Phase 98: Code Review Report

**Reviewed:** 2026-12-20
**Depth:** standard
**Files Reviewed:** 63
**Status:** issues_found

## Summary

The three live migrations (113, 114, 115) hold up. I traced the SQL of `fleet_deactivate_vehicle`, `gnet_close_lines_total`, `gnet_close_trip_lines`, `gnet_close_correct`, the re-created `gnet_push_claim` and `gnet_push_manual_resend`, `driver_mark_stop` and the re-created `erasure_anonymise_person`. I found no defect that needs migration 116 on its own. The 114 claim and the 115 erasure body match their 112 and 109 originals except for the intended additions (checked with a line diff for 115). The money path is sound. The browser sends only a base fare and minutes, the server rebuilds every line from the stored rate and free minutes, SQL recomputes the total, and the JS and SQL rounding agree.

The one blocker is a behaviour regression in the two reminder crons. The wider "confirmed and assigned" rule (D-23) now reaches GNet partner bookings, whose passenger address is a partner or `noreply@gnet.local` address and who the status service deliberately never emails (WR-03). The four warnings are all in the D-05 release flow and the "current assignment" definition. The admin UI, the vehicle route and the SQL each define "the current assignment" differently.

Not covered: I did not run `tsc`, lint or tests (another process owns the suite). I read the render parts of `FleetVehicleForm`, `FleetTable`, `fleet-ui` and `TripDetails` only partly, and did not read test files. One risk I could not settle from source alone: `drivers` now has both a direct foreign key to `fleet_vehicles` (`default_vehicle_id`) and a junction path through `driver_assignments`. `lib/driver-cabinet/profile.ts` embeds `fleet_vehicles(...)` from `drivers`. If PostgREST on this project reports the relationship as ambiguous (PGRST201), the cabinet "You" tab would lose its vehicle. Please confirm against the live API; I could not.

## Critical Issues

### CR-01: Reminder crons now email GNet partner passengers (D-23 widened the status filter without a partner guard)

**File:** `app/api/cron/reminder-24h/route.ts:44-71, 110-118` and `app/api/cron/reminder-2h/route.ts:81-84, 126-142`
**Issue:** Both crons now select `status IN ('confirmed','assigned')`. Before Phase 98 only `confirmed` passed. A partner booking leaves `confirmed` as soon as the office assigns it, so it almost never reached a reminder. After the change every assigned partner booking does. Neither cron filters on `booking_source`. The 24h query selects `booking_source` but never uses it, and the 2h route never checks it either. `sendClientReminderEmail` sends to `booking.client_email`. For a partner booking that is the partner-supplied lead email, or the placeholder `noreply@gnet.local` (`lib/gnet-reservation-content.ts:33`). `lib/booking-status-service.ts:271-275` states the rule this breaks: partner passengers are the partner's clients and no confirmed, cancelled or post-trip email goes to them (WR-03). The 2h reminder is scheduled for every booking that reaches `confirmed` (`booking-status-service.ts:326-331`, no partner check), so the 2h route is hit for partner trips too.
Failure scenario: a GNet booking for tomorrow is assigned. At T-24h the cron emails "Your transfer tomorrow - Prestigo", with the cancellation box and a Manage booking link (`buildPolicyBlockHtml`), to the partner's passenger or to `noreply@gnet.local`. The partner's customer receives a Prestigo-branded mail that the partner never agreed to. A placeholder address bounces and hurts the sender reputation of `bookings@rideprestigo.com`. The same happens at T-2h. The driver reminder is unaffected and may still go out.
**Fix:** Skip the client mail for partner bookings in both routes. The driver mail keeps going.
```ts
import { isPartnerBooking } from '@/lib/booking-status'
// ...
const skipClient = isPartnerBooking(booking)
await Promise.all([
  skipClient
    ? undefined
    : logEmail({ bookingId: booking.id, emailType: 'reminder_24h', recipient: booking.client_email })
        .then(ok => ok ? clientReminder() : undefined),
  driver?.email ? /* unchanged driver branch */ : undefined,
])
```
Apply the same guard before `clientReminder()` in `reminder-2h/route.ts`. Add a test with a `booking_source: 'gnet'` row in `assigned` status that asserts no client mail.

## Warnings

### WR-01: A vehicle switch-off leaves the office UI showing the released driver and the switched-off car as "current", and pre-selects "Keep the current vehicle"

**File:** `app/api/admin/bookings/[id]/assignment/route.ts:22-28`, `components/admin/DriverAssignmentSection.tsx:262-276`, `components/admin/AssignDriverDialog.tsx:198, 206, 211-216`
**Issue:** The assignment GET returns the newest `driver_assignments` row with no filter on `status <> 'declined'` or `released_at IS NULL`. `fleet_deactivate_vehicle` marks the released row `declined` with `released_at`, keeps its `vehicle_id`, and clears `bookings.driver_id`. So after a switch-off the booking panel shows the released driver with a "declined" badge, a Copy Trip Link button for a dead link, and the switched-off car as the vehicle row. In the Change driver dialog:
- `selectableDrivers` excludes `current.driverId`, so the released driver cannot be chosen again.
- `canKeep` is true (the row has a vehicle object), and `autoChoice()` returns `'keep'`. The dead vehicle is the pre-selected radio.
- For a partner trip, submitting without changing it sends the inactive id and the server answers `vehicle_inactive`.
- The "Change vehicle" button hits `PATCH /vehicle`. `loadCurrentAssignment` returns null because `bookings.driver_id` is null, so the answer is 422 `no_assignment`, shown as the generic error line.
This is the exact flow D-05 describes ("goes back to the office for a fresh assignment").
**Fix:** Return the live assignment from the GET and offer "keep" only for an active vehicle.
```ts
// assignment/route.ts
.eq('booking_id', bookingId)
.neq('status', 'declined')
.is('released_at', null)
.order('created_at', { ascending: false })
.limit(1)
.maybeSingle()
```
```tsx
// AssignDriverDialog.tsx
const canKeep = isChangeDriver && current?.vehicleId != null && current.vehicle != null && current.vehicle.active
```
With the filter, a released booking falls into the "Not assigned / Assign driver" branch. Check that a driver-declined row (status `declined`, not released) is meant to show; if the office should still see it, filter only on `released_at IS NULL`.

### WR-02: "Change vehicle" fails for an assigned pending or unpaid booking because the vehicle route and the assign route disagree on what "assigned" means

**File:** `app/api/admin/bookings/[id]/vehicle/route.ts:65-77`, `lib/fleet-vehicle.ts:44-48`, `app/api/admin/bookings/[id]/assign/route.ts:154-252`
**Issue:** The assign route inserts the assignment row (with its vehicle) for any non-terminal booking. It writes `bookings.driver_id` only when the status moves to `assigned` or the booking is already `assigned` or in progress. For `pending` and `unpaid`, `VALID_TRANSITIONS` has no `assigned`, so `driver_id` stays null (the route's own comment at line 249-252 says so). `loadCurrentAssignment`, used by the vehicle route, the push engine and the list enrichment, returns null whenever `bookings.driver_id` is null. Failure scenario: the office assigns a driver and vehicle to a pending booking. The section shows the driver and the car. "Change vehicle" returns 422 `no_assignment`, and the UI shows "Could not save". `attachTripVehicles` also yields `trip_vehicle: null`. `lacksVehicle` needs `driver_id`, so no "No vehicle" mark appears either. The SQL (`fleet_vehicle_trip_set`) counts such a trip and handles it in the `status_unchanged` branch, so the three layers disagree.
**Fix:** Make the vehicle route read the newest live assignment directly (as the SQL does) instead of going through `bookings.driver_id`.
```ts
// in loadCurrentAssignment (or a variant for the vehicle route): when booking.driver_id is null,
// fall back to the newest assignment that is neither declined nor released.
```
Alternatively, write `bookings.driver_id` in the assign route for `pending` and `unpaid` as well, if that does not collide with D-05 ("keeps its status").

### WR-03: A released assignment's offer link can still be answered, which flips the released row back to `accepted`

**File:** `lib/driver-offer.ts:80-110` (not in the Phase 98 file list, reached from `supabase/migrations/113_fleet_vehicle_assignment.sql:252`)
**Issue:** `fleet_deactivate_vehicle` sets `status = 'declined', released_at = now()` and never touches `token_used_at` or `token_expires_at`. `respondByToken` checks only `token_used_at`, the expiry and an atomic update on `token_used_at IS NULL`. It does not check `status` or `released_at`. A driver who has not yet answered the original offer email can click Accept or Decline after the release. The released row becomes `accepted` (still `released_at` set) and the accepted-trip email with the order details goes out (`sendDriverAcceptedTripEmail`). `lib/google-calendar.ts:354` then uses `getAcceptedDriver`, which takes the first row with `status = 'accepted'` and ignores `released_at`, so the office calendar names a driver who was taken off the trip. The cabinet session path is safe (`row.status !== 'pending'` returns not available).
**Fix:** Refuse in the token path.
```ts
.select('id, booking_id, driver_id, status, token_used_at, token_expires_at, released_at')
// ...
if (assignment.released_at || assignment.status === 'declined' || assignment.token_used_at || expired) {
  return { ok: false, error: 'invalid_token' }
}
```
Also add `released_at` to the `getAcceptedDriver` input and skip released rows. If you prefer the database to close it, migration 116 can set `token_used_at = now()` in `fleet_deactivate_vehicle`; the code fix does not need a migration.

### WR-04: The office calendar event can show driver A with the car of driver B after a driver change

**File:** `lib/google-calendar.ts:354-373`
**Issue:** Phase 98 adds the car label from `pickCurrentAssignment` (the newest live row whose driver is the booking's driver), but the driver name still comes from `getAcceptedDriver(assignments)`, the first row with `status = 'accepted'`. When the office changes the driver (old row A accepted, new row B pending or accepted), the name is taken from A while "Car:" is B's vehicle. The two reminder crons were moved to the current assignment in the same phase; the calendar was not.
**Fix:** Take the driver name from the same current assignment.
```ts
const current = pickCurrentAssignment(assignments, row.driver_id)
const accepted = current?.status === 'accepted' ? current : undefined
const driverName = (accepted?.drivers as { name?: string } | undefined)?.name
// keep the "(awaiting acceptance)" text only for the current row when it is pending
```

## Info

### IN-01: The driver trip sheet reads the vehicle from the token's own assignment row, not the current one

**File:** `app/(internal)/driver/trip/[token]/TripScreenForToken.tsx:105-110, 295`
**Issue:** The vehicle comes from the assignment found by `trip_token`. A vehicle change is an in-place update of the current assignment only (`vehicle/route.ts:121`). When the same driver was assigned twice to one booking (a re-assign creates a second row), the older trip link still passes `hasTripIdentity` but shows the old row's vehicle, or "Not chosen yet. Ask the office." while the current row has one.
**Fix:** Resolve the vehicle with `loadCurrentAssignment(supabase, booking.id)` and fall back to the token's row only when that returns null.

### IN-02: A stop mark is stamped after the position wait, not at the tap

**File:** `app/(internal)/driver/trip/[token]/StopMarks.tsx:214-234`, `supabase/migrations/115_stop_marks.sql:175`
**Issue:** `tap()` awaits `currentPosition()` (up to 12 s, longer behind a first-time permission prompt) before the request is sent, and the server stamps `now()` on arrival of the request. The stored "at the stop" time is therefore later than the tap by up to the position wait, and the "left" time likewise. With 15-minute blocks and no free minutes at a stop (D-17), a slow prompt can move a charge across a block boundary. The effect is bounded and in the partner's favour or against it only at the edges.
**Fix:** Send the mark first and attach the position in a second call, or send a client-side tap instant and let the server clamp it to a few seconds before `now()`. If the current behaviour is accepted, say so in the D-15 note.

### IN-03: The GNet block reloads the full close context, GPS positions included, only to list versions

**File:** `components/admin/gnet/GnetPushBlock.tsx:173-190`
**Issue:** The version list is fetched from `GET /gnet-close`, which returns `CloseContext` with every stop mark's latitude, longitude and accuracy (`lib/gnet-close-data.ts:43, 262-270`). The block needs only `versions`. Every re-render signature change pulls the driver's coordinates into the browser again. The route is admin-guarded and `no-store`, so this is data minimisation, not an exposure.
**Fix:** Add a `?view=versions` variant to the GET, or a small `gnet-close-versions` route, that returns versions without marks.

### IN-04: A correction sent while the waiting rate is unset silently drops the waiting lines of the version in force

**File:** `components/admin/gnet/GnetCloseTripDialog.tsx:224-231, 289`
**Issue:** When `rateEur === null` the minutes inputs are disabled and `entries` stays empty. `startValues(ctx, 'correct')` still loads the old minutes into state, but they are not sent. Failure scenario: the rate of the class is cleared after a close that charged waiting. Opening Correct close and confirming sends a base-only version, and the corrected CLOSE removes the charged waiting lines at GNet. The summary shows the lower total, so it is visible, but nothing says the lines were dropped.
**Fix:** In `correct` mode with no rate, show a blocking line ("The waiting rate is not set, corrections that keep waiting lines are not possible") and disable Send, or keep sending the stored lines at the stored rate.

### IN-05: A vehicle switched off between the assign check and the write can still end up on a trip

**File:** `app/api/admin/bookings/[id]/assign/route.ts:95-122, 139-143`, `app/api/admin/bookings/[id]/vehicle/route.ts:95-128`
**Issue:** Both routes read `fleet_vehicles.active` and then write `vehicle_id` in a second statement. `fleet_deactivate_vehicle` locks the vehicle row `FOR UPDATE`, which blocks the foreign-key check of an insert that started earlier, but an insert that runs just after the switch-off commits passes the FK and carries an inactive vehicle that nobody releases. The window is a few milliseconds and needs two office users, so impact is low.
**Fix:** If it matters, add a check in a small RPC or trigger (migration 116) that refuses `driver_assignments.vehicle_id` pointing to an inactive vehicle on insert and on update of `vehicle_id`.

---

_Reviewed: 2026-12-20_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
