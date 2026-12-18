# Architecture

## Current phase (1)

- React 19, TypeScript, Vite, React Router, custom CSS and Lucide icons.
- Express 5 REST API, Zod validation, Helmet, rate limiting, bcrypt password hashing.
- PostgreSQL with Prisma models and a deployable initial migration.
- Opaque server-side database sessions, stored by digest and delivered in HttpOnly cookies.
- Translation catalog separates interface language from learning language (future catalog data).

## Boundaries

The browser never receives password hashes or session identifiers from API JSON. Authentication and profile records are accessed only through the API. Educational activity, XP, and metrics must be derived from persisted verified events in later phases; the current dashboard deliberately returns zero for all activity metrics.

## Planned expansion

Add course/content, assessments, submissions, study events/XP ledger, subscriptions and signed payment events, game rooms and server-side scoring, moderation, and role-gated administration as separate domain areas. Use additive migrations and transactions for cross-domain writes. Code execution, AI providers, payment APIs, and real-time sessions must live behind isolated provider interfaces and must not run untrusted code or trust client-side scores.
