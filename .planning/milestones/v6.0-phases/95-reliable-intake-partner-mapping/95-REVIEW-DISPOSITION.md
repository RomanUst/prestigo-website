---
phase: 95
source: 95-REVIEW.md
recorded: 2026-12-15
critical: 1
warning: 7
info: 11
open: 11
---

# Phase 95 review disposition

One row per finding of `95-REVIEW.md`. Default is `open`: recorded by execute-phase, not yet triaged by the owner.
The review is advisory and did not block execution.

| Finding | Severity | Where | Disposition | Note |
|---------|----------|-------|-------------|------|
| CR-01 | critical | app/api/gnet/farmin/route.ts:443-447, :569 | fixed (2ee3a1a6) | UPDATE answered success without being applied. Lookup error is now refused; an UPDATE that gets `duplicate` is applied through `applyUpdate` |
| WR-01 | warning | farmin route :451-516; booking-status-service.ts:133; GnetBookingBits.tsx:17-21 | partly fixed (2ee3a1a6) | UPDATE leaves the old trip's price in place. Fixed for a still-pending booking (amounts cleared, snapshot before the job, failed snapshot refuses). Still open: a booking already confirmed keeps its old amount with no on-screen marker while it is re-priced (UI, Phase 99 UPDATE rework) |
| WR-02 | warning | farmin route :217 (:208, :352) | fixed (2ee3a1a6) | QUOTE budget floor of 400 ms removed: under 400 ms left the refusal is immediate. The reads before it still have no timeout of their own |
| WR-03 | warning | farmin route :343-349; gnet-intake.ts:23-49; migration 105:60-73 | fixed in code (5551ec11); migration 108 applied live 2026-12-15 | Replayed NEW answers success for a cancelled or finished booking; RPC part needs migration 108+ |
| WR-04 | warning | farmin route :283, :317, :348, :357, :477, :568 | fixed (5551ec11); GNet behaviour on 5xx still to be confirmed with the robot | Infrastructure failures answered as final 200 refusals; confirm GNet 5xx behaviour first |
| WR-05 | warning | farmin route :32-52, :428-431; request-guards.ts:94-106 | fixed (5551ec11) | Location free text has no length cap; body cap is header-only |
| WR-06 | warning | farmin route :426, :567; migration 105:141-151 | fixed in migration 108 (5551ec11), applied live 2026-12-15 | `gnet_res_no` unique across all partners; change needs migration 108+ |
| WR-07 | warning | gnet-price-deliver.ts:158-235; lead-sync.ts:166-171, :389-390 | fixed (5551ec11); a closed booking keeps its price state as it was | Five-attempt give-up covers only Google and pricing failures |
| IN-01 | info | farmin route :277, :332-334 | open | Unknown action treated as NEW |
| IN-02 | info | farmin route :131-135 | open | Pickup date and time checked by shape only |
| IN-03 | info | farmin route :316 | open | CANCEL failure log prints the whole database error |
| IN-04 | info | migration 105:220-230 | open | `gnet_apply_price` does not lock the row it tests |
| IN-05 | info | migration 104:190-243 | open | Post-deploy backfill re-run exists only as a note; ship as migration 108 |
| IN-06 | info | migration 104:25-34 | open | `gnet_set_updated_at()` keeps default PUBLIC EXECUTE |
| IN-07 | info | gnet-admin-schemas.ts:8; email.ts:869 | open | One-line rule covers CR/LF only |
| IN-08 | info | scripts/gnet-farmin-latency-check.sh:28 | open | `http://localhost*` also matches localhost.example.com |
| IN-09 | info | farmin route :490-498; outbox.ts:96-100 | open | Two UPDATEs in one second share a re-price key |
| IN-10 | info | BookingDetailPanel.tsx:291-295; GnetBookingBits.tsx:130-134 | open | Wrong hint shown during "Calculating..." |
| IN-11 | info | email.ts:866-867 | open | New-partner email skipped silently without MANAGER_EMAIL |
