# Central ERP Production Readiness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make HASSOUN ERP's existing Windows and mobile/PWA clients safely use one central PostgreSQL database before production deployment.

**Architecture:** Preserve the Express API, Neon PostgreSQL, Electron secure IPC transport, browser same-origin bridge, and existing versioned central-sync module. Audit every data mutation and either route it through the central API or block it clearly in central mode.

**Tech Stack:** Node.js 22+, Express 5, PostgreSQL, Electron, browser PWA, node:test.

**Spec:** `docs/superpowers/specs/2026-12-17-central-erp-production-readiness-design.md`

## Global Constraints
- Free hosting only; no card or paid resources.
- Do not import real company data before migration and restore validation.
- Never commit database URLs, passwords, session secrets, or admin bootstrap credentials.
- Keep server-side authorization authoritative.
- Do not merge to main or publish until checks pass.

## Review Focus
- A screen writes to localStorage while central mode is active — test that it cannot silently report success.
- A client loses connectivity during a write — test that no false success is shown.
- Two devices edit the same record — test If-Match conflict handling.
- A user lacks one permission flag — test the server denies the action.
- Bootstrap is run twice or after an admin exists — test no additional admin is created.

---

### Task 1: Map central-mode data paths and close silent local-write gaps

**Files:**
- Modify: `app/index.html`
- Test: `tests/central-admin-ui.test.js`, `tests/central-sync.test.js`, and new focused test if required.

**Interfaces:**
- Existing `centralRequest(path, method, body, options)` remains the API wrapper.
- Existing `HassounCentralSync.createCentralSync({ collections, request })` remains the sync client.
- Existing `saveDB(data)` remains local-only and must never be called as if successful while `AUTH_MODE === 'server'`.

- [ ] Inventory every create/update/delete and bulk-import mutation in the UI; classify as central API, local-only, or read-only.
- [ ] Add failing tests for each local-only mutation reachable in server mode.
- [ ] Route supported mutations through `centralSyncClient` with refresh of `centralSnapshot`.
- [ ] Disable or clearly reject unsupported local-only mutations in server mode.
- [ ] Run `npm test` and the focused UI/sync tests.

### Task 2: Verify mobile/PWA and Electron transport parity

**Files:**
- Modify only if required: `app/web-bridge.js`, `api-transport.js`, `preload.js`, `main.js`
- Test: `tests/api-transport.test.js`, `tests/electron-ipc-security.test.js`, `tests/pwa.test.js`

**Interfaces:**
- Electron API methods stay behind trusted IPC; session tokens never enter renderer.
- Browser/PWA requests stay same-origin with HttpOnly cookies.
- Both clients call the same `/api/v1` contract.

- [ ] Add failing parity tests for login, logout, authenticated requests, origin validation, and stale sessions.
- [ ] Fix only demonstrated mismatches.
- [ ] Run focused transport/PWA/IPC tests.

### Task 3: Verify admin bootstrap and role authorization

**Files:**
- Modify only if required: `server/bootstrap-admin.js`, `server/server.js`, `server/policy.js`
- Test: `tests/server-policy.test.js`, `tests/central-admin-ui.test.js`, bootstrap tests.

- [ ] Add tests for one-time bootstrap, invalid weak credentials, and refusal after first user exists.
- [ ] Verify admin-only user creation and delegated user-manager limits.
- [ ] Verify read/write/delete constraints on server endpoints.
- [ ] Run all server tests.

### Task 4: Backup, restore, and migration safety gate

**Files:**
- Modify only if required: existing backup/migration modules and tests.
- Documentation: `server/README_AR.md`

- [ ] Inventory local backup, encrypted backup, server export, migration preview/import, and restore paths.
- [ ] Add failing tests for backup integrity, restore validation, duplicate import, and partial-batch rollback.
- [ ] Implement only missing safe paths; document manual recovery if automatic restore is not available.
- [ ] Run backup, migration, and database tests on a disposable test database/branch, never production data.

### Task 5: Deployment configuration and release gate

**Files:**
- Modify only if required: `render.yaml`, deployment documentation, CI workflow.
- Tests: CI, migration tests, API health smoke test.

- [ ] Verify build/start commands, Node version, region, health path, and required environment variables against repository code.
- [ ] Keep `plan: free`; never add paid resources or payment credentials.
- [ ] Verify repository access and validate Blueprint configuration.
- [ ] Deploy only if the provider permits no-card free hosting and all previous gates pass.
- [ ] Verify health, auth, central CRUD, permissions, and sync from both clients.
- [ ] Report remaining free-tier sleep/quota/backup limits clearly.

## Completion contract
No production-ready claim until every acceptance criterion in the design document has evidence. If a no-card free deployment is unavailable, stop before payment and provide the verified alternative or exact blocker.
