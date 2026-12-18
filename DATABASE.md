# Database

PostgreSQL is the source of truth. Prisma models cover accounts, sessions, profiles, certificates, lessons and progress, tests and games, laboratory submissions, study plans, resource bookmarks, community posts/comments/likes/reports, help articles and support requests, pricing plans, subscriptions, and recorded payments.

All schema changes are additive migrations. The current migrations are:

- `20261217000000_phase1_foundation`
- `20261217010000_certificate_center`
- `20261218000000_learning_modules`
- `20261219000000_study_planner`
- `20261219010000_resource_library`
- `20261219020000_community`
- `20261219030000_help_center`
- `20261219040000_billing_catalog`

Apply checked-in migrations with `npm run db:deploy`; verify them with `npm run db:status`. Generate Prisma types with `npm run db:generate`. The local `dr` role cannot create Prisma's shadow database, so `prisma migrate dev --create-only` is not available with these credentials. Any future migration must be additive, reviewed, and applied with `db:deploy`. Never run `prisma migrate reset` or overwrite the application database.

`npm run db:seed` idempotently seeds platform-provided lesson, question-bank, resource, help-article, and Free-plan catalog content. It does not create learner accounts or activity. User-specific progress, plans, bookmarks, posts, requests, subscriptions, and results are written only for the authenticated owner.

## Local PostgreSQL verification (Windows)

PostgreSQL 19 binaries are installed at `C:\Program Files\PostgreSQL\19\bin`. The existing cluster on `127.0.0.1:5432` was left untouched. Local verification uses an isolated cluster at `.dr-postgres-data` on `127.0.0.1:55432`, with a dedicated non-superuser `dr` role and `dr` database. This cluster is git-ignored. Credentials are held in ignored `server/.env`; do not print or commit that file.

The isolated database has all eight migrations applied and `npm run db:status` reports the schema is up to date. `npm run db:seed` provides sample platform content for local use.

Start or inspect the isolated PostgreSQL service from the repository root:

```powershell
& 'C:\Program Files\PostgreSQL\19\bin\pg_isready.exe' -h 127.0.0.1 -p 55432 -d dr -U dr
& 'C:\Program Files\PostgreSQL\19\bin\pg_ctl.exe' -D '.dr-postgres-data' status
& 'C:\Program Files\PostgreSQL\19\bin\pg_ctl.exe' -D '.dr-postgres-data' stop -m fast
& 'C:\Program Files\PostgreSQL\19\bin\pg_ctl.exe' -D '.dr-postgres-data' start -o '-h 127.0.0.1 -p 55432' -l '.dr-postgres-data/server.log'
```

Run the app with `npm run dev`. Vite uses `http://localhost:5174/` in this workspace, and the API uses port 4000. For full API/database verification run `$env:RUN_DB_INTEGRATION='1'; npm test` in PowerShell. Integration tests create and remove uniquely named test accounts and their owned records; catalog seed data remains in place.

The Free plan is seeded as a zero-cost catalog entry. Paid checkout, payment callbacks, and paid cancellation are unavailable until a verified payment provider is configured. The app does not create successful payment records without a provider callback.
