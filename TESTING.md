# Testing

## Latest Phase 1 verification

Verified on 2026-12-17 (client time, Asia/Tashkent):

- Dependency installation completed using npm's configured registry with Node's system CA store. Strict TLS certificate verification remained enabled. The package ranges were unchanged; `package-lock.json` is checked in.
- Prisma Client generation and `npx prisma validate` passed. PostgreSQL 19 migration `20261217000000_phase1_foundation` was applied to the isolated local `dr` database; `npm run db:status` reported the schema up to date.
- `RUN_DB_INTEGRATION=1 npm test` passed all 8 tests across 2 files, including a PostgreSQL integration test that created a real user and profile, verified a hashed password and HttpOnly session cookie, logged in, revoked the session on logout, saved onboarding preferences, logged in again, and read those preferences from the dashboard. No temporary test users remained after cleanup.
- `npm run typecheck` passed. `npm run build` passed after the palette redesign.
- Local Vite and API servers responded (HTTP 200 and API health `{"status":"ok"}`). Browser registration reached onboarding, onboarding completed, navigation reached the explicitly unimplemented Phase 1 placeholders, logout returned to sign-in, and an unauthenticated dashboard navigation redirected to sign-in. A temporary browser account was removed after review.
- Login, registration, onboarding, and dashboard were visually inspected with the DR blue palette. Dark and light themes were inspected; the chosen theme survived a reload. The embedded browser provides an approximately 700 px viewport: the <=760 px responsive navigation/card layout was reviewed, but a 390 px handset viewport and full-width desktop viewport could not be set in this environment. During one dashboard reload, the authenticated shell displayed its API error state; a direct same-session `/api/dashboard` request returned the expected profile JSON and a subsequent dashboard load recovered. Treat browser dashboard loading as intermittent pending a repeatable root cause.
- `npm audit` reports 4 high-severity records in the Prisma CLI dependency chain. No force upgrade or major migration was applied. See `SECURITY.md`.
- Searches show no visible EDUVIA branding or prior green brand color values. The remaining string `eduvia` occurs in the technical session-cookie name and browser language-storage key; these identifiers were retained to avoid changing working session/local-storage compatibility.

## Commands

- `npm run db:generate`
- `npx prisma validate`
- `npm run typecheck`
- `$env:RUN_DB_INTEGRATION='1'; npm test` (PowerShell; requires local PostgreSQL and loopback access)
- `npm run build`
- `npm run db:status`

Do not point integration checks at production data. Record environment-dependent checks separately from passing tests.
