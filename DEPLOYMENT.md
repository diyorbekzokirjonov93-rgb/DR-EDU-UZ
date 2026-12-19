# Deployment

## Netlify frontend

`netlify.toml` configures `npm run build`, publishes `dist`, and routes `/api/*` through the streaming `netlify/edge-functions/api-proxy.ts` function to the Render API. The build script generates Prisma Client before compiling. Other routes use the SPA fallback. Keep the frontend and API requests same-origin through this proxy: do not set `VITE_API_URL` to the Render URL in Netlify. This keeps the `HttpOnly`, `Secure`, `SameSite=Strict` session cookie scoped to the frontend site and lets the live quiz SSE stream pass through the Edge Function.

The Netlify site needs no API URL environment variable. In the Netlify site settings, use the GitHub repository root as the base directory. Deploying updated files requires publishing the repository changes to the connected branch.

## Render API

Use a Node web service with build command `npm ci && npm run build` and start command `npm start`. The build script generates Prisma Client before compiling; it does not run migrations. The server listens on Render's `PORT` at `0.0.0.0`. Configure these environment variables in the Render service:

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `APP_ORIGIN` | `https://drcomuz.netlify.app` (exact frontend origin, no trailing slash) |
| `PUBLIC_APP_URL` | `https://drcomuz.netlify.app` |
| `DATABASE_URL` | Existing PostgreSQL connection string, with provider-required TLS settings |
| `SESSION_TTL_HOURS` | `168` (or an integer from 1 to 720) |

Render supplies `PORT`; do not hard-code a port in the dashboard. Preserve the existing database and apply schema changes only with `npm run db:deploy` after reviewing pending migrations and taking the provider's normal backup. Do not use `prisma migrate reset` or `db push` against production.

## Release checks

Before publishing, run `npm ci`, `npm run build`, `npm test`, and `npm run db:status` against the intended database. The build generates Prisma Client; `db:status` is read-only. Confirm the Render health endpoint at `/api/health`, then check login/session persistence, certificate flows, mocks, and live quiz from the deployed Netlify origin.

The backend requires a PostgreSQL database reachable from Render. Keep its connection string private and enable TLS/network restrictions and backups in the database provider. Email verification/recovery delivery, Google OAuth, admin tooling, payment processing, AI generation, shared rate limiting, and operational monitoring still require separate setup or implementation; the interface should not claim these integrations are active.
