# API Coverage — GNet Platform API (provider side: chauffeur, vehicle, closing charges)

> Full coverage by default. Opt-outs are explicit, reasoned decisions.
> Scope of this phase: the chauffeur, vehicle and fee parts of the provider status update (docs.grdd.dev platform-api `ProviderStatusUpdate`, `Chauffeur`, `Vehicle`, `Fee`) and a repeated CLOSE. Sources: 98-RESEARCH.md R1-R4, 98-CONTEXT.md D-13, D-14, D-20, D-21.

| capability | decision | reason |
|---|---|---|
| statusUpdateObj chauffeur.chauffeurId | INTEGRATE | |
| statusUpdateObj chauffeur.firstName / lastName | INTEGRATE | |
| statusUpdateObj chauffeur.phoneNumber | INTEGRATE | |
| statusUpdateObj chauffeur.email | OPT-OUT | explicitly out of scope — D-13 sends the driver's name and own phone only |
| statusUpdateObj chauffeur.picURL | OPT-OUT | not needed — no driver photos are stored |
| statusUpdateObj vehicle.vehicleId | INTEGRATE | |
| statusUpdateObj vehicle.vehicleType | INTEGRATE | |
| statusUpdateObj vehicle.make / model | INTEGRATE | |
| statusUpdateObj vehicle.year | INTEGRATE | |
| statusUpdateObj vehicle.plateNo / vColor (callback-side keys, FI-14 Pass) | INTEGRATE | |
| statusUpdateObj vehicle.vin / mileage / passengerCount | OPT-OUT | not needed — not part of the fleet record (make, model, colour, plate, year, class) and not graded by FI-14 |
| statusUpdateObj fees[] base line (CHARGE / base) | INTEGRATE | |
| statusUpdateObj fees[] waiting lines (EXTRA_SERVICE / waiting, pending GNet confirmation) | INTEGRATE | |
| statusUpdateObj fees[] parking, tolls, night surcharge, other | OPT-OUT | explicitly out of scope — D-14 / Deferred Ideas ("only waiting for now") |
| statusUpdateObj totalAmount equal to the sum of fees | INTEGRATE | |
| repeated CLOSE with corrected amounts | INTEGRATE | |
| update after a vehicle change (repeat of the furthest delivered code) | INTEGRATE | |
| driver position updates (GPS) | OPT-OUT | explicitly out of scope — Phase 101 (STAT-08) |
| partner UPDATE / CANCEL handling (Farm In) | OPT-OUT | explicitly out of scope — Phase 99 |
