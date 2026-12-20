# HASSOUN ERP Central Production Readiness — Design

## Intent
Prepare the existing HASSOUN ERP Windows desktop and mobile/PWA clients to use one company PostgreSQL database with server-enforced permissions, while preserving the user's hard constraint of zero recurring hosting cost and no payment card.

## Goals
- One central source of truth for supported business records across Windows and mobile/PWA.
- Secure first-admin bootstrap; only the administrator can create users and grant elevated capabilities.
- Server-side read/write/delete authorization remains authoritative.
- Reliable sync with version-conflict handling and no silent local-only writes in central mode.
- Tested backup/export and restore procedures before real company data is imported.
- Deployment configuration is reproducible and uses free tiers only.

## Non-goals
- Do not import real company data during this readiness work.
- Do not create paid services, attach a payment method, or promise a free tier will be permanently available.
- Do not publish a production URL until integration, security, and restore checks pass.
- Do not expose database credentials or bootstrap passwords in Git, chat, or client-side code.

## Approaches
1. Keep local-first storage and add best-effort background sync: rejected because concurrent desktop/mobile edits and permission boundaries can silently diverge.
2. Central-authoritative mode using the existing Express/PostgreSQL API and sync client: selected because the repository already contains server sessions, permission checks, versioned records, and a sync primitive.
3. Replace the stack with a hosted BaaS: rejected because it would duplicate existing work and introduce migration and pricing uncertainty.

## Architecture
- Express API on the existing Node.js server; PostgreSQL on the existing Neon project.
- Windows Electron uses the main-process API transport and encrypted OS storage for its session token.
- Mobile/PWA uses same-origin HTTPS requests and HttpOnly session cookies.
- The central sync layer owns records in central mode. Every supported write must go through the API; unsupported screens must be clearly unavailable rather than appearing to save.
- The first administrator is bootstrapped once through a secure hosting environment configuration or a protected one-time setup mechanism. Credentials are never committed.
- Backups must be encrypted where exported and restore-tested against a separate test database/branch.

## Constraints and security
- Free hosting only; no card or paid resource. If Render requires a card for service creation, stop and evaluate a no-card alternative rather than entering payment data.
- Free services may sleep, have quotas, and are not a 24/7 SLA. Database quotas can suspend connectivity; communicate limits honestly.
- Use HTTPS, secure cookies, origin validation, rate limiting, server-side permissions, immutable accounting postings, and audit logging.
- Never use real business records until backup/restore and migration validation pass.

## Implementation calls
- Keep existing Express, PostgreSQL, Electron, and PWA architecture.
- Work on a feature branch and use CI to validate before merging.
- Keep Frankfurt for the API to be near the existing Neon Frankfurt database.
- Keep Render free plan only if it can be created without a payment card; otherwise do not deploy there.

## Acceptance criteria
- Automated tests prove all central-mode create/update/delete flows persist through the API and conflicts are surfaced.
- Browser/PWA login and Electron login both work against the same API and central records.
- Every screen that mutates data is either connected to central sync or explicitly disabled in central mode.
- Role and per-user permission tests cover both allowed and denied actions.
- First-admin bootstrap cannot create a second admin or run after users exist.
- Backup/restore is tested, and deployment health check plus API smoke tests pass.
- No paid service or card is required; if this cannot be satisfied, the deployment remains blocked.
