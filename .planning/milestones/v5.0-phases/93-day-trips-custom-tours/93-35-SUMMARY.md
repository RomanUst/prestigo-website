---
phase: 93-day-trips-custom-tours
plan: 35
subsystem: release
tags: [custom-tour, live-proof, espocrm, quotes, erasure]
requires:
  - phase: 93-day-trips-custom-tours
    provides: PR 1 live (93-28), 093 live (93-29), PR 2 code (93-30..34)
provides:
  - PR 2 live (custom-tour requests + quote from request in production)
key-files:
  created: [tests/phase93-custom-tour-e2e.test.ts]
  modified: []
requirements-completed: [TRIP-06, TRIP-07]
status: complete
completed: 2026-11-30
---

# 93-35 Summary — PR 2 live

## Task 1
E2E source-gate test `tests/phase93-custom-tour-e2e.test.ts` (2/2 pass, re-run 2026-11-30).

## Task 2 — live proof

- EspoCRM sync: Lead source `Custom tour` added before merge (dry-run showed 1 update).
- PR 2 = PR #128 (feat/93-custom-tours), merged and deployed; follow-ups #130, #131, #133, #137, #138 also live.
- Owner request from /ru/services/dresden-day-trip on 2026-11-23 12:18 UTC → inquiry `e1b6b1b3-278f-47b6-ac04-e6b03db5a9aa` (kind custom_tour).
- integration_outbox:
  - `lead.inquiry:e1b6b1b3…` → **sent** (attempt 1, 12:18:12 UTC).
  - `alert.custom_tour:e1b6b1b3…` → **skipped, `no_conversation`**: `CHATWOOT_OPS_CONVERSATION_ID` is not configured, so no Chatwoot ops note is posted. Known backlog item; accepted, does not block the phase.
- Owner confirmed (2026-11-30): EspoCRM Lead with source Custom tour, Russian acknowledgement email and operator alert email received.
- Quote from request: **Q-20261123-QJH4SE**, source_inquiry_id = the inquiry, sent to the owner's email with a Tour line, status `viewed`.
- Erasure: owner erased the test person through /admin/erasure on 2026-11-30 (owner-confirmed). The orchestrator's DB re-check was not possible: the Supabase MCP connector was disabled at that moment.

PR 2 live.
