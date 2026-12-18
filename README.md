# DR

**Official full brand:** DR.EDU.UZ  
**Tagline:** One platform. Unlimited knowledge.  
**Founder:** Diyor Zokirov

DR.EDU.UZ is an existing full-stack learning platform with account authentication, localized learning modules, PostgreSQL-backed progress, study planning, library, community, support, pricing, and Certificate Center. DR Live Quiz now supports PIN rooms, anonymous player joining, synchronized question/reveal events over server-sent events, and server-calculated persisted scoring. Topic MOCK search uses the stored question bank; learners can author private 10-question mocks when no published topic matches. AI question generation and payment processing are not configured, so neither is represented as active.

## Requirements

- Node.js 20.19+ (tested with Node 24)
- PostgreSQL 14+
- npm

## Local setup

1. Install dependencies with `npm ci` (uses the checked-in `package-lock.json`).
2. Ensure PostgreSQL is running, create a least-privilege database role/database, and copy `.env.example` to `.env` with the real local `DATABASE_URL`. See [DATABASE.md](DATABASE.md) for the Windows PostgreSQL steps verified in this workspace.
3. Run `npm run db:generate`, `npm run db:deploy`, and `npx prisma migrate status`.
4. Run `npm run dev` for Vite at `http://localhost:5174` and the API at `http://localhost:4000`.
5. Run `npm run build`, `npm test`, and `npm run typecheck` before release. Set `RUN_DB_INTEGRATION=1` when running tests to enable the local PostgreSQL and multi-player API integration checks described in [TESTING.md](TESTING.md).

Educational sample content and a free plan are seeded; learner accounts and activity are not. The dashboard displays zero activity for new accounts.

## Security notes

Passwords use bcrypt; opaque random session credentials are stored as SHA-256 digests in PostgreSQL and sent only in HttpOnly, SameSite=Strict cookies. Production requires HTTPS (`secure` cookies), database TLS/network restrictions, email delivery configuration, and operational monitoring. Cross-origin state-changing requests are rejected against `APP_ORIGIN`. Authentication endpoints have per-process rate limiting; production should place a shared rate limiter at the edge for multi-instance deployments.

Email verification, password recovery delivery, Google OAuth, admin tooling, and external integrations require separate implementation/configuration before production use. Never claim an account is verified until a signed, expiring token has been delivered and checked. `SESSION_TTL_HOURS` must be from 1 to 720; production must set an exact `APP_ORIGIN`.
