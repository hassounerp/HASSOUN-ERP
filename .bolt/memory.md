# Project memory

## Product intent & audience

- ERP system for a contracting company (شركة مقاولات), built on Supabase with a Node server.
- Domains covered: user accounts/sessions, central records store with sync, double-entry accounting (fiscal periods, journal entries), company settings, worker accounts, site photos, and an opening chart of accounts tailored to contracting.
- User communicates in Arabic; assistant responses are in Arabic.

## Brand personality & voice

- Not yet established; follow `.bolt/prompt` instructions when present.

## Visual design & UX direction

- No design direction established yet.

## Decisions, constraints & rationale

- Local test suites (`npm test`, `test:server`, syntax checks) all pass; a reported CI failure (`node-tests`, `windows-build`) could not be reproduced locally — GitHub logs were unavailable, so it must be diagnosed in the repo.
- Applied all 14 idempotent SQL project migrations to the connected (previously empty) Supabase database, in order; schema now matches what the project's migration runner would produce.
- Row-level security enabled on every table with no public policies: the app reaches the DB only through its own authenticated server, so leaked public web keys cannot expose password hashes or company data. Supabase project is connected but `DATABASE_URL` is not available in the sandbox.
- A database-tool usage budget applies per session; an optional hardening step (pinning internal function search paths, WARN-level) was deferred to a future session.
- Suggested next step per readiness plan: inspect GitHub CI logs to fix `node-tests` and `windows-build` failures.
- User credentials for the database exist; they are referenced only via secure storage/`.env`, never stored in memory or code.

## Open questions & assumptions

- Root cause of CI failures on GitHub is unknown (logs not accessible from sandbox).
- Is the deferred function search-path pinning needed before production, or can it wait for a later hardening pass?
- Assumed the migration-applied Supabase schema is the canonical one for CI to replicate.