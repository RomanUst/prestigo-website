---
phase: 93-day-trips-custom-tours
verified: 2026-11-30
status: passed
score: 5/5
accepted_limitations:
  - "Chatwoot ops note for custom-tour requests is skipped (no_conversation) until CHATWOOT_OPS_CONVERSATION_ID is set — backlog item; lead still lands in Supabase and EspoCRM and the operator gets an alert email"
---

# Phase 93 Verification — Day Trips & Custom Tours

| # | Success criterion | Evidence | Result |
|---|---|---|---|
| 1 | Day-trip catalogue in all locales, incomplete locales not published | PR #123 (6 tours, 8 locales incl. zh-Hant), redirect for incomplete locales (93-11); four more tours added later | ✓ |
| 2 | Tour page: gallery, duration, itinerary, includes/excludes, pickup, FAQ, terms, JSON-LD, live prices only | 93-11/93-12, TouristTrip JSON-LD, prices from admin (no typed prices, pre-commit + tests) | ✓ |
| 3 | Operator adds/edits/publishes tours, per-car E/S/V price, no redeploy | Admin tours API + UI (93-07..10), DB-backed pages | ✓ |
| 4 | Client books a tour with date, time, vehicle, passengers, same payment modes | Card checkout tour branch (93-16), any-time start (PR #125), live bookings | ✓ |
| 5 | Custom-tour request → lead in Supabase / EspoCRM / Chatwoot; operator answers with a quote | 93-35 live proof: inquiry e1b6b1b3…, lead.inquiry sent, EspoCRM Lead confirmed, quote Q-20261123-QJH4SE viewed; Chatwoot note skipped (accepted limitation) | ✓ (with limitation) |

Requirements TRIP-01..TRIP-07 complete. Test data erased by the owner.
