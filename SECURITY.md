# Security

Phase 1 implements password hashing (bcrypt cost 12), normalized email, bounded Zod inputs, a 32 KB JSON body limit, strict same-origin checks, Helmet headers, no-store API responses, HttpOnly SameSite session cookies, token digests at rest, session expiry, generic login errors, auth rate limiting, and security audit events.

Before production: enforce HTTPS; set production `APP_ORIGIN`; move rate limiting to a shared store/edge; add CSRF defense compatible with deployment topology; define account lockout/abuse monitoring; rotate/revoke sessions; implement audited role provisioning; add email verification and password reset delivery plus one-time token consumption; review privacy retention and audit-log access; configure database least privilege, TLS, backups, and alerting. No Google or email provider is currently integrated.

## npm audit findings

On 2026-12-17, `npm audit` reported four high-severity records: direct `prisma` 6.19.3, transitive `@prisma/config`, `deepmerge-ts`, and `effect`. The four records represent two underlying advisories:

- `deepmerge-ts` versions below 8.0.0 can exhaust the stack when merging recursive object graphs (GHSA-ggr8-5vv4-36mx, CWE-674). A crafted recursive input can cause a process failure if it reaches the affected merge operation.
- `effect` versions through 3.22.0 have a regular-expression denial of service in `Schema.TemplateLiteral` (GHSA-7589-6fvf-x4pw, CWE-1333). A crafted template-literal input can cause excessive regex work where that schema is evaluated.

The audit path is through Prisma's config/CLI dependency chain; the application server imports `@prisma/client`, not Prisma config or the CLI. The findings are most directly relevant when parsing Prisma configuration or executing Prisma tooling with attacker-controlled config/input. The audit does not establish that ordinary authenticated database requests invoke either vulnerable code path, but the tools are installed in the project and the findings remain unresolved. `npm audit` currently offers Prisma 7.10.1 as the fix, which is a major-version migration. No force upgrade, override, or unreviewed dependency change was made. Before production, review Prisma 7 compatibility with the schema, adapter/runtime, generation, and migration workflows; prefer a vendor-supported patched chain and rerun migration plus integration checks. Do not disable TLS certificate verification for package installation.
