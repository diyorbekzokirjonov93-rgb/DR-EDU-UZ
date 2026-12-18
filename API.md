# API (Phase 1)

All responses are JSON. API errors use `{ "error": "..." }` and are not cached.

| Method | Route | Auth | Purpose |
|---|---|---|---|
| GET | `/api/health` | No | Liveness only |
| GET | `/api/auth/me` | No | Current account or null |
| POST | `/api/auth/register` | No | Create learner and profile, then session |
| POST | `/api/auth/login` | No | Verify password, then session |
| POST | `/api/auth/logout` | No | Revoke session and clear cookie |
| GET | `/api/dashboard` | Yes | Persisted target and zero activity baseline |
| POST | `/api/onboarding` | Yes | Persist interests, level, goal, and daily study target |
| PATCH | `/api/profile/preferences` | Yes | Change interface language, theme, study target |

State changes reject requests with a non-matching `Origin` header. Session cookies are `HttpOnly`, `SameSite=Strict`, path `/`, and `Secure` in production. Registration requires 12+ password characters. A global authenticated API gate is in place; add explicit role middleware before any admin endpoint.
