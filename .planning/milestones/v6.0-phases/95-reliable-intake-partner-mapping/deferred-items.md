# Phase 95 deferred items

## From plan 95-13 (found during the phase gate)

- RESOLVED (commit f9e56763, allowlist entry for `lib/gnet-price-deliver.ts`): `tests/infra-vps-isolation-guard.test.ts` > "scan set — real tree > has zero violations on the real tree" fails with
  `lib/gnet-price-deliver.ts: imports lib/lead-sync.ts`. The import comes from plan 95-08 (the gnet.price outbox handler
  and its dispatcher branch in `lib/lead-sync.ts`). Not touched by 95-13. Fix: add the pair to the guard's
  `VPS_ASYNC_ALLOWLIST` with a reason, or move the shared piece out of `lib/lead-sync.ts`.
- Under full-suite load these tests time out but pass alone: `tests/seo-volume-pages.test.ts`, `tests/sitemap.test.ts`,
  `tests/tour-sitemap.test.ts`, `tests/quote-builder.test.tsx`.
  status: acknowledged
