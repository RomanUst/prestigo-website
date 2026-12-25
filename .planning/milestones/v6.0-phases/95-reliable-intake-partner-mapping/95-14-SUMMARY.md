---
phase: 95-reliable-intake-partner-mapping
plan: 14
subsystem: dependencies
tags: [gnet, timezone, dependency, security]
requires: []
provides:
  - "@photostructure/tz-lookup 11.8.0 exact-pinned runtime dependency"
  - "airport-timezone 1.1.1 in node_modules only (generator input for plan 95-03)"
affects: [95-03]
tech-stack:
  added: ["@photostructure/tz-lookup@11.8.0"]
  patterns: ["orchestrator-run npm install gate; --no-save generator input"]
key-files:
  created: []
  modified: [package.json, package-lock.json]
key-decisions:
  - "tz-lookup exact-pinned (no caret); airport-timezone installed --no-save so it never enters the manifest or lockfile"
requirements-completed: [RECV-03]
status: complete
commits: 1
plan_head_before: f8a4c5f20b4df0e762d54088c26bac0cf996288c
plan_head_after: ab1aac720555a0a209e1261dd1536b5d82300dad
actuals:
  tokens: 500
  tasks: 2
  commits: 1
---

# Phase 95 Plan 14: tz-lookup install gate Summary

Exact-pinned `@photostructure/tz-lookup` 11.8.0 committed in package.json and package-lock.json, with `airport-timezone` 1.1.1 left in node_modules only as the generator input for plan 95-03.

## Tasks

| Task | Name | Commit |
| ---- | ---- | ------ |
| 1 | Orchestrator install (checkpoint:human-action) | done by orchestrator, no commit |
| 2 | Verify pinned install, commit manifest and lockfile | ab1aac72 |

## Verification

- package.json `dependencies["@photostructure/tz-lookup"] === "11.8.0"`: pass
- tz-lookup resolves (51.47, -0.4543) to Europe/London: pass
- node_modules/airport-timezone present; absent from package.json and package-lock.json: pass
- Commit contains only package.json and package-lock.json.

## Deviations from Plan

None - plan executed exactly as written.

## Known Stubs

None.

## Threat Flags

None.

## Notes for 95-03

Do not run `npm install` or `npm ci` before 95-03 finishes, or `airport-timezone` is pruned from node_modules.

## Self-Check: PASSED

- ab1aac72 exists on docs/95-context; package.json and package-lock.json committed.
