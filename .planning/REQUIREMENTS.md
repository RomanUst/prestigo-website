# Requirements: Prestigo — rideprestigo.com

**Defined:** 2026-12-14
**Milestone:** v6.0 GNet Farm In Certification
**Core Value:** Every page — booking, content, or service — must convert a visitor into a confirmed booking or a qualified lead without friction.

**Source of truth for "done":** the GNet Integration Robot certification report (dashboard.grdd.net → Integration robot → Certification) and docs.grdd.dev/gnet-platform/certification. Baseline report `0494892c-43b5-469e-a06a-87c3073e9e72` (2026-12-14): 79 blocking checks passed, 0 failed, 11 need review, 14 not run; warnings FI-16 ×3. Each requirement names the robot checks it closes.

## v1 Requirements

### Receiving reservations (RECV)

- [x] **RECV-01**: A NEW that carries a transaction ID we already hold returns the existing reservation number and creates no second booking (no insert-then-delete), and a CANCEL sent after a lost reply reaches that booking. *(FI-30, FI-2)*
- [x] **RECV-02**: The Farm In endpoint answers GNet within 3 seconds, including the first request after a deploy; the answer does not depend on an external call that can stall it. *(FI-1)*
- [x] **RECV-03**: The pickup time is stored and shown everywhere (admin, driver, emails) as the local wall-clock time of the pickup location, with no conversion; "pickup in the past" is judged in the pickup location's timezone, not Prague's. *(FI-3, FI-26)*
- [x] **RECV-04**: Every passenger of the reservation is stored — first name, last name and each phone number — together with the passenger count and the name sign, and dispatch can see all of them. *(FI-5)*
- [x] **RECV-05**: Pickup, drop-off and every stop keep their address parts in their own fields (line, city, state, postcode, country); airport legs keep the airport code, airline and flight number. *(FI-4)*
- [x] **RECV-06**: Intermediate stops are stored in order, shown to dispatch and to the driver, and counted in the distance and the price. *(FI-4)*
- [x] **RECV-07**: An hourly reservation shows its booked duration to dispatch and to the driver. *(FI-9)*

### Notes (NOTE)

- [x] **NOTE-01**: Each partner note lands in its own field — trip, pickup, drop-off and each stop — instead of one combined text. *(FI-7)*
- [x] **NOTE-02**: The driver note is visible to the driver in the cabinet and on the trip sheet; the affiliate note is visible to the office only. *(FI-7)*

### Vehicle and account mapping (MAP)

- [x] **MAP-01**: The mapping from GNet vehicle types to our classes is managed from the admin without a deploy; a booking shows both the requested type and the class dispatched; a type with no mapping is refused with a clear reason. *(FI-6, FI-27)*
- [x] **MAP-02**: `account.accountNumber` selects a partner account record; two senders land on two different records; a new partner can be added from the admin without code changes. *(FI-8)*

### Status updates (STAT)

- [ ] **STAT-01**: Every dispatch step reaches GNet in order, with documented codes only and never backwards: CONFIRMED, ASSIGNED, EN_ROUTE, ON_LOCATION, PASSENGER_ON_BOARD, COMPLETE, CLOSE. *(FI-9, FI-10, FI-18)*
- [ ] **STAT-02**: Nothing is sent to GNet after CANCEL, REJECT or CLOSE. *(FI-11, FI-24)*
- [ ] **STAT-03**: CONFIRMED carries the agreed price, and the price's currency is unambiguous to the partner. *(FI-12)*
- [ ] **STAT-04**: ASSIGNED carries the chauffeur's name and phone, and GNet can observe ASSIGNED before EN_ROUTE as two separate states. *(FI-13)*
- [ ] **STAT-05**: Vehicle make, model, colour, plate and year come from a vehicle record linked to the assignment, not from a constant or a free-text field. *(FI-14)*
- [ ] **STAT-06**: CLOSE carries charge lines (base fare and any extras such as waiting or parking) that add up to the total, and a corrected CLOSE can be sent again. *(FI-15)*
- [ ] **STAT-07**: Changing the driver or the vehicle at any step sends the new chauffeur and vehicle to GNet. *(FI-16 — warning)*
- [ ] **STAT-08**: The driver's position is sent to GNet from EN_ROUTE until PASSENGER_ON_BOARD, at most once per second and with gaps under two minutes. *(FI-17 — warning)*
- [ ] **STAT-09**: Dispatch can decline a received reservation, and GNet receives REJECT with the reason. *(FI-18)*
- [ ] **STAT-10**: A failed status push is visible on the booking in the admin, is retried automatically, can be re-sent by hand, and a GNet sign-in failure raises an operator alert. *(FI-9)*

### Partner changes and cancellations (CHG)

- [ ] **CHG-01**: A partner UPDATE is applied to every field (time, addresses, stops, passengers, notes, vehicle), is recorded in the booking history, and the assigned driver is told about the change. *(FI-19, FI-20)*
- [ ] **CHG-02**: A partner CANCEL gets an explicit answer — cancelled, or refused with a reason — that matches the booking's state in dispatch; a trip in progress is never cancelled silently. *(FI-22, FI-23)*
- [ ] **CHG-03**: On an accepted cancel the assigned driver is notified and the calendar event is removed. *(FI-23)*

### Certification and operations (CERT)

- [ ] **CERT-01**: Test reservations are flagged as test: they stay out of revenue statistics, the ops calendar and driver notifications, and can be removed with one command. *(CX-1, CX-3)*
- [ ] **CERT-02**: The booking view shows every field GNet asks to see as evidence, plus a log of the exchange with GNet (what arrived, what we answered, what we sent). *(FI-3, FI-4, FI-5, FI-6, FI-7, FI-20, FI-23)*
- [ ] **CERT-03**: A written run procedure covers the robot scenarios, the "newly connected partner" scenario and the pilot trip with a partner on another platform, and ends with GNet's sign-off of the Farm In direction. *(FI-8, LV-1)*

## v2 Requirements

Deferred. Tracked but not in this roadmap.

### GNet beyond Farm In

- **GQUOTE-01**: Answer GNet QUOTE requests with a price agreed by the office instead of the automatic figure
- **GOUT-01**: Farm Out — send our own reservations to GNet partners
- **GTOUR-01**: Map day trips and custom tours to a GNet reservation type (v5.0 audit W4)

## Out of Scope

| Feature | Reason |
|---------|--------|
| Automatic status driving for partner trips with no dispatcher | Statuses must reflect real dispatch; an auto-pilot would certify behaviour production does not have |
| Farm Out certification | The company only receives partner work today |
| Replacing the Core login token with an API Gateway account | Depends on GNet issuing the account; the current login works and STAT-10 alerts when it stops |
| Deleting the existing `gnettest` robot bookings before sign-off | Owner decision 2026-12-14: keep them as evidence until certification passes |

## Robot check coverage

| Check | Grade | Baseline | Requirement |
|-------|-------|----------|-------------|
| FI-1 Endpoint answers | Blocking | Pass (one timeout after deploy) | RECV-02 |
| FI-2 Reservation number stored | Blocking | Pass | RECV-01 |
| FI-3 Pickup time preserved | Blocking | Needs review | RECV-03, CERT-02 |
| FI-4 Addresses preserved | Blocking | Needs review | RECV-05, RECV-06, CERT-02 |
| FI-5 Passengers preserved | Blocking | Needs review | RECV-04, CERT-02 |
| FI-6 Vehicle type mapped | Blocking | Needs review | MAP-01, CERT-02 |
| FI-7 Notes land in the right places | Warning | Needs review | NOTE-01, NOTE-02, CERT-02 |
| FI-8 Account number mapping | Blocking | Not run | MAP-02, CERT-03 |
| FI-9 Full lifecycle arrives | Blocking | Pass | STAT-01, STAT-10, RECV-07 |
| FI-10 Only documented codes, in order | Blocking | Pass | STAT-01 |
| FI-11 No updates after the trip ends | Warning | Pass | STAT-02 |
| FI-12 Price on confirm | Warning | Pass | STAT-03 |
| FI-13 Chauffeur details at assignment | Blocking | Needs review | STAT-04 |
| FI-14 Vehicle detail | Blocking | Pass | STAT-05 |
| FI-15 Closing charges | Blocking | Pass | STAT-06 |
| FI-16 Driver change handled | Warning | Warning | STAT-07 |
| FI-17 GPS during the trip | Warning | Needs review | STAT-08 |
| FI-18 Expected outcome | Blocking | Pass | STAT-01, STAT-09 |
| FI-19 UPDATE answered | Blocking | Pass | CHG-01 |
| FI-20 UPDATE applied | Blocking | Needs review | CHG-01, CERT-02 |
| FI-22 Explicit cancel answer | Blocking | Pass | CHG-02 |
| FI-23 Cancel answer matches dispatch | Blocking | Needs review | CHG-02, CHG-03, CERT-02 |
| FI-24 Silent after cancel | Blocking | Pass | STAT-02 |
| FI-26 Pickup in the past refused | Blocking | Pass | RECV-03 |
| FI-27 Vehicle type not offered refused | Blocking | Pass | MAP-01 |
| FI-30 Lost NEW acknowledgement | Blocking | Needs review | RECV-01 |
| CX-1 Transaction used for one direction | Blocking | Pass | CERT-01 |
| CX-3 Evidence from the certified GNet ID | Warning | Pass | CERT-01 |
| LV-1 Real trip with a partner on another platform | Blocking | Not run | CERT-03 |

**External dependencies:** FI-8 and LV-1 cannot be graded until GNet sets up the second test sender and opens the pilot (requested by email to support@grdd.net on 2026-12-14). Both are graded in Phase 102.

## Traceability

Which phases cover which requirements. Filled in 2026-12-14 during roadmap creation.

| Requirement | Phase | Status |
|-------------|-------|--------|
| RECV-01 | Phase 95 | Complete |
| RECV-02 | Phase 95 | Complete |
| RECV-03 | Phase 95 | Complete |
| RECV-04 | Phase 96 | Complete |
| RECV-05 | Phase 96 | Complete |
| RECV-06 | Phase 96 | Complete |
| RECV-07 | Phase 96 | Complete |
| NOTE-01 | Phase 96 | Complete |
| NOTE-02 | Phase 96 | Complete |
| MAP-01 | Phase 95 | Complete |
| MAP-02 | Phase 95 | Complete |
| STAT-01 | Phase 97 | Gaps Found |
| STAT-02 | Phase 97 | Gaps Found |
| STAT-03 | Phase 97 | Gaps Found |
| STAT-04 | Phase 98 | Pending |
| STAT-05 | Phase 98 | Pending |
| STAT-06 | Phase 98 | Pending |
| STAT-07 | Phase 97 (driver change, D-08) + Phase 98 (vehicle change) | Pending |
| STAT-08 | Phase 101 | Pending |
| STAT-09 | Phase 97 | Gaps Found |
| STAT-10 | Phase 97 | Gaps Found |
| CHG-01 | Phase 99 | Pending |
| CHG-02 | Phase 99 | Pending |
| CHG-03 | Phase 99 | Pending |
| CERT-01 | Phase 100 | Pending |
| CERT-02 | Phase 100 | Pending |
| CERT-03 | Phase 102 | Pending |

FI-8 and LV-1 are graded by GNet only in Phase 102 (CERT-03); MAP-02 builds the partner-account capability earlier, in Phase 95, and proves it with two simulated senders.

**Coverage:**
- v1 requirements: 27 total
- Mapped to phases: 27 (Phase 95: 5, Phase 96: 6, Phase 97: 5, Phase 98: 4, Phase 99: 3, Phase 100: 2, Phase 101: 1, Phase 102: 1)
- STAT-07 is split: the driver change ships in Phase 97 (97 D-08), the vehicle change in Phase 98; it is counted once, under Phase 98
- Unmapped: 0 ✓

---
*Requirements defined: 2026-12-14*
*Last updated: 2026-12-18 — STAT-07 split between Phase 97 (driver change) and Phase 98 (vehicle change), plan 97-07*
