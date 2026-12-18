# API Coverage — GNet Platform API (provider side, status updates)

> Full coverage by default. Opt-outs are explicit, reasoned decisions.
> Scope of this phase: outbound status delivery to GNet (docs.grdd.dev platform-api). Sources: 97-RESEARCH.md Pattern 5, REQUIREMENTS.md robot table.

| capability | decision | reason |
|---|---|---|
| providerUpdateStatusByTransactionId | INTEGRATE | |
| providerUpdateStatusByResNo | INTEGRATE | |
| token sign-in (getToken2, Core login legacy token) | INTEGRATE | |
| status CONFIRMED | INTEGRATE | |
| status ASSIGNED | INTEGRATE | |
| status EN_ROUTE | INTEGRATE | |
| status ON_LOCATION | INTEGRATE | |
| status PASSENGER_ON_BOARD | INTEGRATE | |
| status COMPLETE | INTEGRATE | |
| status CLOSE | INTEGRATE | |
| status CANCEL | INTEGRATE | |
| status REJECT | INTEGRATE | |
| status NO_SHOW | INTEGRATE | |
| statusUpdateObj totalAmount | INTEGRATE | |
| statusUpdateObj fees[] with currency | INTEGRATE | |
| statusUpdateObj chauffeur | INTEGRATE | |
| statusUpdateObj vehicle | INTEGRATE | |
| statusUpdateObj providerNote | INTEGRATE | |
| statusUpdateObj LocalTimestamp / UTCtimestamp | INTEGRATE | |
| extra charge lines (waiting, parking) and corrected CLOSE | OPT-OUT | explicitly out of scope — Phase 98 (STAT-06, CONTEXT D-14); this phase sends one all-inclusive line |
| vehicle from a fleet record | OPT-OUT | explicitly out of scope — Phase 98 (STAT-05, CONTEXT D-08) |
| driver position updates (GPS) | OPT-OUT | explicitly out of scope — Phase 101 (STAT-08) |
| Farm In receive (NEW, UPDATE, QUOTE) | OPT-OUT | not needed here — delivered in Phases 95/96, partner UPDATE/CANCEL handling is Phase 99 (this phase only stamps a partner CANCEL closed) |
| Farm Out (sending our reservations to GNet) | OPT-OUT | explicitly out of scope — v2 requirement GOUT-01 |
| QUOTE answered with an office-agreed price | OPT-OUT | explicitly out of scope — v2 requirement GQUOTE-01 |
