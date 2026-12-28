# Phase 103: Store Accounts & App Foundation — Context

**Gathered:** 2026-12-28
**Status:** Ready for planning
**Source:** Owner decisions taken during `/gsd-new-milestone` (2026-12-25 … 2026-12-28). No separate discuss-phase was run: the owner said to start development.

<domain>
## Phase Boundary

The company's Apple and Google accounts are ready to publish; a signed build of a new driver app, made in the cloud from this repository, installs on a real iPhone (TestFlight) and a real Android phone (Play internal testing); the website's build, tests and linter are untouched by the app folder; crashes are reported without passenger data; one inventory of keys and one inventory of data exist.

Not in this phase: any real driver feature (sign-in, rides, trip screen), the `/api/driver/v1/*` API (Phase 104), push to drivers as a product feature (Phase 106), store submission for review (Phase 107).
</domain>

<decisions>
## Implementation Decisions

### Locked by the owner
- **D-01:** The app is for **drivers** (not clients). Two releases; first submission about 1 March 2027.
- **D-02:** Drivers' phones are about half iPhone, half Android: both platforms get the same care, a real phone of each is used in this phase.
- **D-03:** iPhone distribution will be **unlisted** (install from a link); Google Play an ordinary listing. In this phase only TestFlight and Play internal testing are used.
- **D-04:** Release 1 sends position only while the trip screen is open. **No background-location permission or mode in the Prestigo driver app itself** (its app config, its bundle id / package name, any build of it, test builds included, anything uploaded to TestFlight or Play). Clarified 2026-12-28 after phase research: the locked-screen position spike runs as a **separate throwaway app** with its own bundle id and package name, in its own folder or branch outside `apps/driver/`, installed directly on the test phones, never uploaded to TestFlight or Play and deleted after the spike. If that cannot be done on iPhone without the store, the iPhone half of the spike moves to Phase 107.1.
- **D-05:** No map on the trip screen in release 1 (no maps SDK to add in the foundation).
- **D-06:** The web cabinet stays unchanged and is the fallback. The site's production build must not change behaviour.
- **D-07:** Seller is chelautotrans s.r.o. The app name and the readiness of both store accounts are the owner's own actions; the plans give him a plain Russian checklist and wait for his confirmation.
- **D-08:** Passwords, store credentials and signing secrets are never typed by the assistant. Anything that needs the owner's secret runs as a script in his Terminal that prompts for it, or is done by him in the console.
- **D-09:** Deploys/merges to `main`, DB migrations and other outward-facing actions need the owner's go-ahead each time.

### From research (recommended, not yet contradicted)
- **D-10:** Expo / React Native app in `apps/driver/`; shared contract in `shared/driver-api/`; no npm workspaces; the app imports only from `shared/`, never from `lib/`.
- **D-11:** Isolation edits land in the same commit that adds the app folder: `tsconfig.json`, `vitest.config.ts`, `eslint.config.mjs`, `.vercelignore` (never `shared/`), plus a Vercel ignored-build step.
- **D-12:** iOS and Android builds are made in the cloud (EAS); this Mac (Intel, macOS 15) cannot build current iOS locally.
- **D-13:** Expo SDK **58** (`expo@58.1.5`): phase research found SDK 59 still in beta with no cloud build image. One upgrade is planned after release 1.
- **D-14:** The isolation commit also keeps Tailwind from scanning the app folder (`@source not` in `app/globals.css`), found by phase research.
- **D-15:** The owner's account checklist (Apple organisation membership, D-U-N-S, Play organisation account) is the first plan of the phase: a D-U-N-S number can take up to 30 days. Whether these already exist is not yet known; the plan asks him.
- **D-16:** Package installs are run by the orchestrator, not inside executor subagents, after one combined human check of the package list.

### Claude's Discretion
- Crash reporting tool, exact folder layout inside `apps/driver/`, how the staging target is built, the form of the two inventories, how the throwaway spikes are organised.
</decisions>

<canonical_refs>
## Canonical References

- `.planning/ROADMAP.md` — Phase 103 section (goal, success criteria, research and planning notes) and the v7.0 guardrails
- `.planning/REQUIREMENTS.md` — FND-01 … FND-06
- `.planning/research/SUMMARY.md`, `STACK.md`, `ARCHITECTURE.md`, `PITFALLS.md` — milestone research
- `.planning/milestones/v7.0-DRAFT-CONTEXT.md` — the owner's draft scope
- `CLAUDE.md` — project commands and hard rules (no secrets in commits, middleware matcher rule)
</canonical_refs>

<specifics>
## Specific Ideas

- The owner is not a programmer and reads Russian: every step he must do himself is written as a short Russian checklist with what to click and what answer to send back.
- Throwaway spikes on real phones wanted by the research: a test push, the help chat in a web view, a short locked-screen position test (informs release 2; its code must not stay in the release 1 app).
</specifics>

<deferred>
## Deferred Ideas

- Links from emails that open the app (`.well-known` files, middleware matcher exclusion) — FUT-01.
- Notification health check — FUT-02.
</deferred>

---
*Phase: 103-store-accounts-app-foundation*
