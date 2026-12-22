# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Office Snacks Tracker: employees log tea-break snacks, admins manage the roster/menu and run reports. There are **two parallel implementations**; only one is actually live:

- **Active**: `frontend/` (React 18 + Vite) talks **directly** to Supabase (Postgres + Auth + Row Level Security + two Edge Functions) via `@supabase/supabase-js`. No app server sits in between for normal reads/writes.
- **Legacy/unused**: `backend/` is a Spring Boot (Java 17) REST API (`docs/API.md` describes its endpoints) that the current frontend does **not** call — see `SUPABASE_CONNECTION_PLAN.md`. Don't wire new frontend work to it; don't assume its presence means the API in `docs/API.md` is current.

The real backend logic therefore lives in Postgres: RLS policies, `SECURITY DEFINER` functions/triggers in `database/*.sql`, and the Edge Functions in `supabase/functions/`.

## Commands

All day-to-day work happens in `frontend/`:

```
cd frontend
npm run dev             # Vite dev server
npm run build            # production build; also stamps dist/sw.js with a build id + precache list (see vite.config.js)
npm run preview
```

Each test file has its own npm script and runs with Node's built-in test runner (not vitest, not jest):

```
npm run test:pwa            # tests/pwa.test.mjs
npm run test:invoice        # tests/invoice.test.mjs
npm run test:shared-snack   # tests/sharedSnackReport.test.mjs
npm run test:holidays       # tests/holidays.test.mjs
npm run test:reminders      # tests/reminders.test.mjs
npm run test:push           # tests/push.test.mjs
npm run test:notifications  # tests/notificationPermission.test.mjs
npm run test:viewparam      # tests/viewParam.test.mjs
```

To run a single test or subset, use `node --test` directly, e.g. `node --test tests/invoice.test.mjs` or `node --test --test-name-pattern="shared" tests/sharedSnackReport.test.mjs`. `test:pwa` requires a prior `npm run build` (it asserts against `dist/`).

`frontend/tests/app-roles.test.jsx` and `invoice-ui.test.jsx` are **not** wired into any npm script — their header comments explain a one-off vitest + jsdom + Testing Library setup in a separate scratch folder. Don't expect `npm test` to run them; follow the comment if you need to.

**Database changes are hand-applied, not pushed.** `docs/USER_MANAGEMENT_SETUP.md` is explicit: never run `supabase db reset` or `supabase db push` against this project (`db push` expects a `supabase/migrations` history this repo doesn't use; `reset` destroys data). The Supabase CLI is invoked via `npx supabase ...`, not a global install. Every schema change is a hand-written, idempotent file in `database/migrations/` applied manually through the Supabase SQL Editor, paired with a `*.rollback.sql`. Before asking for that approval, validate the migration locally first:

```
node database/tests/<name>-rls-simulation.mjs   # PGlite (real Postgres engine) + mocked auth schema/roles; no network, no Supabase
```

These scripts apply the real migration SQL files against an in-memory Postgres and exercise RLS/trigger behavior as each role (admin, employee, anon, service_role) — see any existing `database/tests/*-simulation.mjs` for the pattern (bootstrap fake `auth` schema/roles, load migration files with `readFileSync`, assert with `as(db, who, sql)`). `database/supabase_setup.sql` is the from-scratch bootstrap (tables, RLS, sample data) for a brand-new project; `database/migrations/*.sql` are the incremental history applied on top of it in order.

## Architecture

**Frontend data layer (`frontend/src/supabaseData.js`)** is a single `api(path, opts)` function that fakes a REST client — the rest of the app calls `api('/records?...')`, `api('/employees/5', {method:'PUT', ...})` etc., but internally every branch does a direct `supabase.from(table)...` query or `supabase.rpc(...)` call. There is no HTTP server backing these paths. `recordDto()`/`entityDto()`/etc. convert snake_case DB rows to the camelCase shapes the UI expects. When adding a new data path, extend this function rather than introducing a second data-access style.

**`frontend/src/App.jsx`** is the entire UI: one file, dense, many components (`HistoryPage`, `ManageItems`, `TakeSnacks`, `UserManagement`, `Dashboard`, etc.) rather than one-file-per-component. Find the relevant component by name before editing rather than assuming a conventional file layout.

**Authorization is enforced in Postgres, not in the frontend.** Two roles only: `admin` and `user` (migrated from an older `employee` role name — some code/comments still say "employee"). Every RLS policy and trigger is built from two `SECURITY DEFINER` helper functions defined in `database/migrations/2026-11-23-two-role-user-management.sql`:
- `current_office_role()` — resolves the caller's role from `auth.uid()` (returns NULL if the account is inactive or has a pending forced password change — RLS then denies everything, which is intentional, not a bug).
- `current_office_employee_id()` — resolves the caller's own `employee_id`, used everywhere a policy needs "only my own rows."

**Identity for any "who did this" column must come from `auth.uid()` inside a trigger/function, never from client input**, even though several tables have table-wide `GRANT UPDATE` to `authenticated` (client values for server-controlled columns are simply overwritten by `BEFORE INSERT`/`BEFORE UPDATE` triggers — see `snack_record_user_guard()` and `snack_record_user_update_guard()` on `snack_records` for the established pattern: lock down what a non-admin can set, but let the trigger stamp the rest). This is the pattern to copy for any new audit/ownership field.

**Admin vs. employee split everywhere**: a `user_profiles` row maps `auth.users.id` → role + (for `user`) an `employee_id`; an admin's `employee_id` is always NULL (enforced by a CHECK constraint), so admin display identity comes from `auth.users.email`/Admin label, never from the `employees` table.

**Edge Functions (`supabase/functions/`)**, run with the service-role key server-side, not the publishable key:
- `admin-users`: privileged account management (create/reset-password/set-active/update-email). Verifies the caller's session + admin role itself from the JWT (`verify_jwt = false` in `supabase/config.toml` is intentional — the function does its own check).
- `send-reminders`: scheduled snack-break reminder push notifications, authenticated via an `x-cron-secret` header, not a user session.

**PWA build step**: `frontend/vite.config.js` has a custom plugin that stamps `dist/sw.js` with a content hash and precache file list after every build — don't hand-edit `dist/sw.js`, and re-run the build (not just save a file) to regenerate it.

**Timestamps mean different things** on `snack_records`: `taken_at` is "when the snack was taken" (semantically fixed, locked server-side on insert and on non-admin edits); `created_at`/`updated_at` (added later) track row lifecycle and must never be conflated with `taken_at`.
