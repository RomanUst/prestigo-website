# Phase 103 — how Phase 104 gets a staging target

decision=branch

## Facts (read-only, 2026-12-29)

- The production Supabase project records 133 migrations. The first is `create_bookings` (2026-03-30), the last `125_invoices`.
- The recorded history creates all three tables the rule asks about: `bookings` (first migration, `create_bookings`), `drivers` and `driver_assignments` (`034_drivers_assignments_email_log`).
- The repository's own `supabase/migrations/` folder starts at `038_quote_leads.sql` (89 files), so the repository alone cannot build a database from zero. The history recorded on the project can: a Supabase branch is built from that recorded history, not from the folder.
- Not checked: that replaying the recorded history on a new branch ends without an error. Two entries share the name `038_quote_leads` and several were applied out of number order; the first task of Phase 104 finds out by creating the branch. If the replay fails, fall back to `second-project` (a second Supabase project restored from a schema-only dump); that way works in both cases.

## What the first task of Phase 104 does

1. Ask the owner for his yes (D-09): a persistent Supabase branch is a paid feature, and the project's plan decides the price. Show him the price from the Supabase tool before anything is created.
2. Create one persistent branch of the production project (schema only: a branch never copies production rows).
3. Check that the branch holds `bookings`, `drivers`, `driver_assignments` and the driver cabinet tables; if the replay failed, switch to the fallback above.
4. Seed it with test data only: test drivers, demo rides. No real client or driver.
5. Create a second Vercel project from the same repository whose environment points at the branch, with its own domain carrying a `staging` label.
6. Give staging no live GNet, Stripe or CRM keys: test keys, or the feature switched off.
7. Point the app's `preview` build profile at the staging address; `production` stays on the live site.

## Cost

A Supabase branch is billed by the hour of its compute on top of the project's plan; a second Vercel project on the current team has no fixed fee. Exact amounts are shown to the owner at the time (step 1), not guessed here.

## Why Phase 103 needs no staging

The app of this phase calls no API: one screen, crash reporting and the shared contract folder.

No project key, connection string or row of data is recorded in this file. Nothing was created or changed in Supabase or Vercel.
