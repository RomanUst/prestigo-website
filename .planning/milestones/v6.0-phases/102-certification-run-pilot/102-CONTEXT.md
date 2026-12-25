# Phase 102: Certification Run & Pilot - Context

**Gathered:** 2026-12-23 (assumptions mode)
**Status:** Ready for planning — assumptions mode, owner not consulted. He said "prepare Phase 102" (2026-12-23). Every decision below is the recommended option and is PROVISIONAL. Only the preparation can be done without him: the live steps need him, GNet and a deployed site.

<domain>
## Phase Boundary

GNet signs off the Farm In direction (requirement CERT-03; robot checks FI-8 and LV-1; ROADMAP Phase 102).

1. A written run procedure covers every robot scenario, the "newly connected partner" scenario and the pilot trip step by step, and the owner can follow it without a developer.
2. After the Integration Robot is re-run, nothing in its report is ours to fix (baseline items FI-3, FI-4, FI-5, FI-6, FI-7, FI-13, FI-16, FI-17, FI-20, FI-23, FI-30 cleared).
3. With GNet's second test sender, FI-8 passes.
4. A real pilot trip with a partner on another platform is graded LV-1 Pass.
5. GNet's sign-off is recorded in the repo; only then are the `gnettest` robot bookings removed with the Phase 100 purge command.

What can be done now, without the owner: criterion 1 (the procedure), every template and draft the live steps need, and a readiness check of what already exists. Criteria 2 to 5 are live steps: they stay open and are written as plans the owner runs with the orchestrator.

State of the world on 2026-12-23 (binding facts for the planner):
- Nothing of Phases 97 to 101 is deployed. Branch `docs/97-context` (worktree `/Users/romanustyugov/Desktop/Prestigo-wt-phase97`) is local only. Migrations 116, 117, 121, 122, 123 are files only (holds: `99-11-LIVE-APPLY.md`, `100-26-LIVE-APPLY.md`, `101-11-LIVE-APPLY.md`).
- Phases 99, 100 and 101 are verified `human_needed`: their deploy-day checks (`99-UAT.md`, `100-UAT.md`, the phone checks of `101-OWNER-ACTIONS.md`) have not been run.
- The e-mail to GNet support with ten questions (`99-OWNER-ACTIONS.md` section 1) is not sent. The request for the second test sender and the pilot was e-mailed on 2026-12-14; no answer is recorded in the repo.
- Production holds two partner records with all GNet reservations (23 and 4), none flagged test; the robot bookings of the `gnettest` sender are kept as evidence by the owner's decision of 2026-12-14.

Not in this phase: any new product behaviour, Farm Out certification, replacing the Core login token, a second run procedure for another integration.

</domain>

<decisions>
## Implementation Decisions

### What the phase produces
- **D-01:** No product code is planned. The phase produces documents, templates and at most small read-only helper checks. If writing the procedure shows that a step cannot be done in the admin or with an existing script, the gap is written down as a finding for the owner; it is built only if it is small, read-only or a pure document aid, and never changes behaviour of Phases 95 to 101.
- **D-02:** The run procedure is ONE owner-facing document in Russian (the owner's language), kept in the repo at `docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md`. Admin and driver screens are English, so every button, label and status is quoted in English exactly as on screen. Plain words, short numbered steps, each step with: what to do, where, what must be seen, what to do if it is not seen. No secret, no price, no passenger data in it.
- **D-03:** The procedure is built from what the code and the earlier owner pages really say, not from memory: every screen name, button text, script name and command is checked against the source at the time of writing, and the document states the commit it describes.
- **D-04:** Records of the live steps live in the phase directory, in English like the other planning files: `102-ROBOT-RUNS.md` (one table per run, one row per robot check, verdict and where the evidence is), `102-FI8-SECOND-SENDER.md`, `102-PILOT-TRIP.md`, `102-SIGNOFF.md`. They are created now as empty templates with the exact fields, so that on the day only values are filled in.

### Order of the live steps
- **D-05:** Binding order: (1) deploy day of Phases 97 to 101 (the three hold files, apply order 116, 117, 121, 122, 123, then the code with position sharing off) and their deploy-day checks; (2) mark the `gnettest` sender as test (Phase 100 switch) before any new robot run; (3) the position check and switching position sharing on (Phase 101 owner page); (4) robot run, graded into `102-ROBOT-RUNS.md`; (5) fixes or questions to GNet for anything not cleared, then a re-run; (6) FI-8 with the second test sender, when GNet has set it up; (7) the pilot trip, when GNet opens it; (8) the sign-off request; (9) only after the recorded sign-off: the purge of the test bookings.
- **D-06:** The robot is run once right after deploy day as the first progress check (the roadmap's open question: run it after each earlier phase or not). Since Phases 97 to 101 deploy together, "after each phase" is one run. Every later run is recorded in the same file; a run is never repeated just to see the same result.
- **D-07:** Parts that need nothing from GNet are done first (procedure, deploy day, first robot run). FI-8 and LV-1 wait for GNet; the phase stays open until they are gradable, as the roadmap says.

### The robot run
- **D-08:** Before the run the sender that the robot uses is flagged as test, so that the new reservations stay out of statistics, the office calendar and real driver notifications (Phase 100). The procedure names the test driver and vehicle set-up that the robot's scenarios need (from `99-OWNER-ACTIONS.md` section 3 and `100-OWNER-ACTIONS.md`).
- **D-09:** For each baseline item (FI-3, FI-4, FI-5, FI-6, FI-7, FI-13, FI-16, FI-17, FI-20, FI-23, FI-30) the procedure says exactly what the owner does in the admin while the robot waits, and which evidence he copies for GNet (the booking view fields and the exchange log of Phase 100), in the form GNet's answer to our questions asks for. Until GNet answers question 4 (JSON, screenshots or both), the procedure prepares both: the exchange log copy as text and a screenshot list.
- **D-10:** FI-17: Phase 101 was built, so FI-17 is expected to clear. If the owner's position check fails (GNet refuses our login for the position service) or he leaves position sharing off, FI-17 stays a warning; that is then an owner decision recorded in `102-ROBOT-RUNS.md`, not a failure of this phase (the roadmap allows the accepted warning only if Phase 101 was cut, so the record says plainly which case it is and asks GNet whether the warning blocks the sign-off).
- **D-11:** A robot item that is not cleared is handled in this order: is it our behaviour (then a fix, as its own small plan or phase, never inside the run), is it evidence in the wrong form (then the evidence is redone), or is it GNet's reading of its own rule (then a question to GNet, recorded with its answer).

### Second test sender (FI-8)
- **D-12:** The procedure checks, before the robot's account-number scenario, that the second sender's reservations land on a second partner record, and shows where the owner sees the two records and their account numbers. The second sender is also flagged as test before its first reservation if the admin allows it at that moment; if a partner record only exists after the first reservation, the procedure says so and tells the owner to flag it right after and to remove that first reservation with the test purge at the end.

### Pilot trip (LV-1)
- **D-13:** The pilot trip is a REAL trip with a real partner: the partner record is NOT flagged as test, a real driver and vehicle are assigned, the price and the closing charges are real, and the trip is never purged. The procedure walks it from the arriving reservation to the closing charge lines and names, at each step, what GNet must be able to see.
- **D-14:** Position sharing during the pilot follows the state of the switch at that time; the procedure tells the owner to brief the driver (keep the trip screen open on the way, allow Location).
- **D-15:** Passenger and partner data of the pilot stay out of the repo. `102-PILOT-TRIP.md` records the date, the GNet reservation id, the partner's platform name, each status with its time and the grade, nothing else.

### Sign-off
- **D-16:** The owner asks GNet for the sign-off himself, by e-mail from the work mailbox to `support@grdd.net`, after FI-8 and LV-1 are graded. The draft of that e-mail is written now, in English, without prices, passwords or passenger data.
- **D-17:** The evidence is `102-SIGNOFF.md` in the repo: the date, who at GNet wrote it (name or role as they sign), the sentence that states the sign-off quoted word for word, and where the full e-mail is kept (the work mailbox). The e-mail itself is not copied into the repo.
- **D-18:** Only after `102-SIGNOFF.md` holds the sign-off: `scripts/gnet-test-purge.sh` first without `--delete` (the list), the owner reads the list, then with `--delete`. The pilot partner and every real partner are never in that list; the procedure makes the owner check that before the delete. CERT-03 is ticked after the sign-off, not after the purge.

### Who does what
- **D-19:** The orchestrator never sends a request to GNet, never sends an e-mail, never sets a switch in Vercel, never runs the purge with `--delete` and never applies a migration without the owner's yes on the day. It may read production read-only, apply the migrations on his yes, and fill the record files from what he reports.
- **D-20:** Every live plan is `autonomous: false` and stays open (no SUMMARY) until its step really happened, like the held apply plans of Phases 99 to 101.

### Claude's Discretion
- The exact split into plans, the names of sections in the procedure, whether the readiness check is a table in the procedure or a file of its own, and whether a small consistency test (for example: the procedure names every robot check id of `REQUIREMENTS.md`) is worth adding.

</decisions>

<canonical_refs>
## Canonical References

- `.planning/ROADMAP.md` Phase 102 section; `.planning/REQUIREMENTS.md` (CERT-03 and the table "Robot check coverage").
- Owner pages with the steps and choices the procedure builds on: `99-OWNER-ACTIONS.md` (section 1 the e-mail with ten questions, section 3 the robot pass), `100-OWNER-ACTIONS.md` (test flag, purge, evidence, the deferred checks 26 to 32), `101-OWNER-ACTIONS.md` (position check, switch, phone checks).
- Hold files and their deploy order: `99-11-LIVE-APPLY.md`, `100-26-LIVE-APPLY.md`, `101-11-LIVE-APPLY.md`. UAT lists: `99-UAT.md`, `100-UAT.md`. Verifications: `99-`, `100-`, `101-VERIFICATION.md`.
- Tooling the procedure uses: `scripts/gnet-test-purge.sh`, `scripts/gnet-position-check.sh`, the farm-in latency script named in `tests/` (find it), the admin screens of Phase 100 (evidence section, exchange log, TEST badge, partner test switch), the dispatch board and booking view.
- Earlier production how-tos in memory notes are NOT in the repo; the planner uses the repo only.
- The Russian decision list for the owner: `/Users/romanustyugov/Desktop/Prestigo/.gsd/GNET-РЕШЕНИЯ-ВЛАДЕЛЬЦУ.md` (outside the worktree; not edited by plans).

</canonical_refs>

<specifics>
## Research flags (unknowns, not facts)

- What exactly the Integration Robot's scenarios are and in what order it runs them is known only from the baseline report and the earlier phases' notes; the planner collects what the repo says and marks every step whose robot behaviour is an assumption.
- Whether the owner starts the robot himself (a button in GNet's portal) or GNet starts it on request is not recorded in this context: find it in the earlier phase documents; if it is not there, the procedure asks the owner to confirm it and the question goes on the owner list.
- What GNet needs as evidence (JSON, screenshots, both) is question 4 of the unsent e-mail.
- What "newly connected partner" means in GNet's certification text (the roadmap's wording) must be taken from the earlier documents; if they do not define it, it is the first reservation from a sender we have never seen (a new partner record created on arrival), and the procedure says this is our reading.

</specifics>

<deferred>
## Deferred Ideas

- Automating the robot run or the evidence export.
- A second language version of the procedure.

</deferred>

## Provisional choices waiting for the owner

1. The procedure is one Russian document in the repo (D-02).
2. One robot run right after deploy day as the progress check (D-06).
3. The owner asks GNet for the sign-off by e-mail; the repo records a quoted sentence, not the e-mail (D-16, D-17).
4. The pilot partner is never flagged test and the pilot trip is never purged (D-13).
5. A failed position check leaves FI-17 as a warning and the question goes to GNet (D-10).
6. CERT-03 is ticked after the sign-off, not after the purge (D-18).
