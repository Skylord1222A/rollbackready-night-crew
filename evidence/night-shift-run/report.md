# RollbackReady — Night Crew — Morning Report

> **VERDICT: DO NOT DEPLOY** (`BLOCKED`)

Rollback Reality Check — compare previous release vs proposed release.
Can the old version still run after the new version changes the environment?

- Repo: `rollbackready-night-crew`
- Commit: `f0e9d391cc5fc75fa989a01b5d7c26e980f3f461`
- Run: `night-6h-20261221`
- One line: Know if you can undo tonight's deploy before 3am.

SAFE means checks passed, not a guarantee. Missing evidence is never safe.

## Rollback Confidence Score

**0 / 100**

- Formula: `clamp(100 - 40*BLOCKED - 15*REVIEW - 10*missing-evidence-checks - 10*quarantined-fixes, 0, 100)`
- This run: `clamp(100 - 40*4 - 15*8 - 10*0 - 10*2, 0, 100) = 0`
  - base: +100
  - BLOCKED findings (4 x -40): -160
  - REVIEW findings (8 x -15): -120
  - checks with missing evidence (0 x -10): +0
  - quarantined/rolled-back fixes (2 x -10): -20

## 3 buckets

- **Fixed** (verified draft patches, never auto-merged): 4
- **Blocked** (never auto-fixed; human approval + expand-and-contract): 4
- **Needs Human**: 4

## Fixed

### [REVIEW] Env drift: PAYMENTS_API_URL renamed to PAYMENT_API_URL in .env.example, code still reads PAYMENTS_API_URL
- id: `env:PAYMENTS_API_URL` (check: env)

EVIDENCE
- file+line: src/payments.js:2
- snippet: `return process.env.PAYMENTS_API_URL || 'https://sandbox.payments.test';`
- what changed: .env.example renamed `PAYMENTS_API_URL` → `PAYMENT_API_URL` (previous line 2), but proposed code still reads `PAYMENTS_API_URL` at src/payments.js:2.
- what still depends on it:
  - src/payments.js:2 return process.env.PAYMENTS_API_URL || 'https://sandbox.payments.test';
- why rollback fails at 3am: The deploy environment now provides `PAYMENT_API_URL`; the previous release and this code read `PAYMENTS_API_URL`. After the rename, rolling the code back leaves the old release reading an undefined variable — it boots without config or silently falls back. The stale consumer must be updated before deploy.
- Tirion patch: DRAFT C:\Users\hp\rollbackready-night-crew\runs\night-6h-20261221\patches\patch-env-ea98e8bcbc.patch (status: verified, draft only, no auto-merge) — Draft: update stale consumer(s) from PAYMENTS_API_URL to PAYMENT_API_URL (draft only, no auto-merge)
- tests: passed
- Sonar gate: passed

### [REVIEW] API break: response field removed — GET /api/orders/:id → total
- id: `api:GET /api/orders/:id:field:total` (check: api)

EVIDENCE
- file+line: src/routes.js:4
- snippet: `res.json({ id: req.order.id, status: req.order.status });`
- what changed: Response field `total` of GET /api/orders/:id (previously `total: req.order.total`) was removed in the proposed release.
- what still depends on it:
  - src/checkout.js:2 return `Total: ${order.total}`;
- why rollback fails at 3am: Consumers of GET /api/orders/:id still read `total`. The new release stops returning it, so they break immediately; rolling the service back restores the field, but the API contract change cannot be undone for consumers that already adapted — and without a contract plan the 3am fix is guesswork.
- Tirion patch: DRAFT C:\Users\hp\rollbackready-night-crew\runs\night-6h-20261221\patches\patch-api-ab4ae33d43.patch (status: verified, draft only, no auto-merge) — Draft: restore removed response field total on GET /api/orders/:id (draft only, no auto-merge)
- tests: passed
- Sonar gate: passed

### [REVIEW] Flag drift: legacy_payments removed from flag definitions, code still checks it
- id: `flag:legacy_payments` (check: flag)

EVIDENCE
- file+line: src/checkout.js:4
- snippet: `if (flags.isEnabled('legacy_payments')) {`
- what changed: Flag `legacy_payments` (previous default: true at flags.json:3) was removed from the proposed flag definitions, but proposed code still checks it at src/checkout.js:4.
- what still depends on it:
  - src/checkout.js:4 if (flags.isEnabled('legacy_payments')) {
- why rollback fails at 3am: The flag service no longer knows `legacy_payments`, so the check resolves to the unknown/false default after deploy — and it stays that way after a rollback. The old release silently takes the wrong branch. Replace the stale check with the previous default (true) before deploy.
- Tirion patch: DRAFT C:\Users\hp\rollbackready-night-crew\runs\night-6h-20261221\patches\patch-flag-7cdd4cd959.patch (status: verified, draft only, no auto-merge) — Draft: replace removed flag check legacy_payments with previous default true (draft only, no auto-merge)
- tests: passed
- Sonar gate: passed

### [REVIEW] Env drift: PAYMENTS_API_URL renamed to PAYMENT_API_URL in .env.example, code still reads PAYMENTS_API_URL
- id: `env:PAYMENTS_API_URL` (check: env)

EVIDENCE
- file+line: src/payments.js:2
- snippet: `return process.env.PAYMENTS_API_URL || 'https://sandbox.payments.test';`
- what changed: .env.example renamed `PAYMENTS_API_URL` → `PAYMENT_API_URL` (previous line 2), but proposed code still reads `PAYMENTS_API_URL` at src/payments.js:2.
- what still depends on it:
  - src/payments.js:2 return process.env.PAYMENTS_API_URL || 'https://sandbox.payments.test';
- why rollback fails at 3am: The deploy environment now provides `PAYMENT_API_URL`; the previous release and this code read `PAYMENTS_API_URL`. After the rename, rolling the code back leaves the old release reading an undefined variable — it boots without config or silently falls back. The stale consumer must be updated before deploy.
- Tirion patch: DRAFT C:\Users\hp\rollbackready-night-crew\runs\night-6h-20261221\patches\patch-env-b4a6a49acc.patch (status: verified, draft only, no auto-merge) — Draft: update stale consumer(s) from PAYMENTS_API_URL to PAYMENT_API_URL (draft only, no auto-merge)
- tests: passed
- Sonar gate: passed


## Blocked

### [BLOCKED] Irreversible migration: DROP COLUMN orders.legacy_code
- id: `migration:db/migrations/002_drop_legacy_code.sql:2:drop_column` (check: migration)

EVIDENCE
- file+line: db/migrations/002_drop_legacy_code.sql:2
- snippet: `ALTER TABLE orders DROP COLUMN legacy_code;`
- what changed: Migration db/migrations/002_drop_legacy_code.sql:2 drops column `orders.legacy_code` in the proposed release.
- what still depends on it:
  - src/orders.js:2 return db.query('SELECT id, status, legacy_code FROM orders WHERE id = ?', [id]);
- why rollback fails at 3am: The previous release still reads/writes `legacy_code`. Once the new migration drops the column, rolling the code back cannot restore the column or its data — recovery needs a backup restore, not a 3am rollback.
- Tirion patch: none — BLOCKED findings are never auto-fixed. Human approval + expand-and-contract plan: Human approval required — BLOCKED findings are never auto-fixed. Expand-and-contract: (1) expand: add the new structure alongside the old one; (2) dual-write/backfill and verify; (3) move reads to the new shape; (4) contract (drop/rename) only in a later release after the previous version is out of the rollback window.
- tests: not_run
- Sonar gate: not_run

### [BLOCKED] Env drift: SENTRY_DSN used in code but missing from .env.example
- id: `env:SENTRY_DSN` (check: env)

EVIDENCE
- file+line: src/telemetry.js:2
- snippet: `return process.env.SENTRY_DSN;`
- what changed: Proposed code reads `SENTRY_DSN` at src/telemetry.js:2 but .env.example does not declare it (the previous release did not declare it either).
- what still depends on it:
  - src/telemetry.js:2 return process.env.SENTRY_DSN;
- why rollback fails at 3am: No release declares `SENTRY_DSN` in .env.example, so the environment contract is unknown; at 3am a rollback cannot be verified to boot with the right config — the process starts with undefined config and fails at boot.
- Tirion patch: none — BLOCKED findings are never auto-fixed. Human approval + expand-and-contract plan: Human approval required: add SENTRY_DSN to .env.example with the production contract or remove the read; human review required.
- tests: not_run
- Sonar gate: not_run

### [BLOCKED] API break: route removed — DELETE /api/orders/:id
- id: `api:DELETE /api/orders/:id:route_removed` (check: api)

EVIDENCE
- file+line: src/routes.js:7
- snippet: `router.delete('/api/orders/:id', (req, res) => {`
- what changed: Route `DELETE /api/orders/:id` exists in the previous release (src/routes.js:7) and is absent from the proposed release.
- what still depends on it:
  - src/client.js:2 return fetch(`/api/orders/${id}`, { method: 'DELETE' });
- why rollback fails at 3am: Callers that still use DELETE /api/orders/:id get a 404 once the new release is live. Rolling the service back restores the route, but callers already switched to the new contract — or cached client bundles — stay broken; at 3am there is no safe forward fix without a contract plan. Human decision required.
- Tirion patch: none — BLOCKED findings are never auto-fixed. Human approval + expand-and-contract plan: Human approval required — BLOCKED findings are never auto-fixed. Expand-and-contract: (1) expand: keep DELETE /api/orders/:id live and deprecated while adding the replacement; (2) migrate callers and monitor usage; (3) contract: remove the old route only in a later release after callers moved and the previous version is out of the rollback window.
- tests: not_run
- Sonar gate: not_run

### [BLOCKED] Env drift: SHARED_MISSING_URL used in code but missing from .env.example
- id: `env:SHARED_MISSING_URL` (check: env)

EVIDENCE
- file+line: src/a.js:1
- snippet: `export const a = () => process.env.SHARED_MISSING_URL;`
- what changed: Proposed code reads `SHARED_MISSING_URL` at src/a.js:1, src/b.js:1 but .env.example does not declare it (the previous release did not declare it either).
- what still depends on it:
  - src/a.js:1 export const a = () => process.env.SHARED_MISSING_URL;
  - src/b.js:1 export const b = () => process.env.SHARED_MISSING_URL;
- why rollback fails at 3am: No release declares `SHARED_MISSING_URL` in .env.example, so the environment contract is unknown; at 3am a rollback cannot be verified to boot with the right config — the process starts with undefined config and fails at boot.
- Tirion patch: none — BLOCKED findings are never auto-fixed. Human approval + expand-and-contract plan: Human approval required: add SHARED_MISSING_URL to .env.example with the production contract or remove the read; human review required.
- tests: not_run
- Sonar gate: not_run


## Needs Human

### [REVIEW] Env drift: FEATURE_TIMEOUT_MS used in code but missing from .env.example
- id: `env:FEATURE_TIMEOUT_MS` (check: env)

EVIDENCE
- file+line: src/feature.js:1
- snippet: `export const timeoutMs = () => Number(process.env.FEATURE_TIMEOUT_MS || '5000');`
- what changed: Proposed code reads `FEATURE_TIMEOUT_MS` at src/feature.js:1 but .env.example does not declare it (the previous release did not declare it either).
- what still depends on it:
  - src/feature.js:1 export const timeoutMs = () => Number(process.env.FEATURE_TIMEOUT_MS || '5000');
- why rollback fails at 3am: No release declares `FEATURE_TIMEOUT_MS` in .env.example, so the environment contract is unknown; at 3am a rollback cannot be verified to boot with the right config — the code silently falls back to a default that may differ from production.
- Tirion patch: none — no safe deterministic draft fix; human plan: Human approval required: add FEATURE_TIMEOUT_MS to .env.example with the production contract or remove the read; human review required.
- tests: not_run
- Sonar gate: not_run

### [REVIEW] Env drift: STRIPE_API_KEY used in code but missing from .env.example
- id: `env:STRIPE_API_KEY` (check: env)

EVIDENCE
- file+line: src/billing.js:2
- snippet: `return process.env.STRIPE_API_KEY || '[REDACTED]';`
- what changed: Proposed code reads `STRIPE_API_KEY` at src/billing.js:2 but .env.example does not declare it (the previous release did not declare it either).
- what still depends on it:
  - src/billing.js:2 return process.env.STRIPE_API_KEY || '[REDACTED]';
- why rollback fails at 3am: No release declares `STRIPE_API_KEY` in .env.example, so the environment contract is unknown; at 3am a rollback cannot be verified to boot with the right config — the code silently falls back to a default that may differ from production.
- Tirion patch: none — no safe deterministic draft fix; human plan: Human approval required: add STRIPE_API_KEY to .env.example with the production contract or remove the read; human review required.
- tests: not_run
- Sonar gate: not_run

### [REVIEW] Env drift: OLD_QUEUE_URL renamed to QUEUE_URL in .env.example, code still reads OLD_QUEUE_URL
- id: `env:OLD_QUEUE_URL` (check: env)

EVIDENCE
- file+line: src/queue.js:2
- snippet: `return process.env.OLD_QUEUE_URL || 'redis://fallback:6379';`
- what changed: .env.example renamed `OLD_QUEUE_URL` → `QUEUE_URL` (previous line 2), but proposed code still reads `OLD_QUEUE_URL` at src/queue.js:2.
- what still depends on it:
  - src/queue.js:2 return process.env.OLD_QUEUE_URL || 'redis://fallback:6379';
- why rollback fails at 3am: The deploy environment now provides `QUEUE_URL`; the previous release and this code read `OLD_QUEUE_URL`. After the rename, rolling the code back leaves the old release reading an undefined variable — it boots without config or silently falls back. The stale consumer must be updated before deploy.
- Tirion patch: DRAFT C:\Users\hp\rollbackready-night-crew\runs\night-6h-20261221\patches\patch-env-8dae1eb039.patch (status: quarantined, draft only, no auto-merge) — Draft: update stale consumer(s) from OLD_QUEUE_URL to QUEUE_URL (draft only, no auto-merge)
- tests: failed
- Sonar gate: passed

### [REVIEW] Env drift: PAYMENTS_API_URL renamed to PAYMENT_API_URL in .env.example, code still reads PAYMENTS_API_URL
- id: `env:PAYMENTS_API_URL` (check: env)

EVIDENCE
- file+line: src/payments.js:2
- snippet: `return process.env.PAYMENTS_API_URL || 'https://sandbox.payments.test';`
- what changed: .env.example renamed `PAYMENTS_API_URL` → `PAYMENT_API_URL` (previous line 2), but proposed code still reads `PAYMENTS_API_URL` at src/payments.js:2.
- what still depends on it:
  - src/payments.js:2 return process.env.PAYMENTS_API_URL || 'https://sandbox.payments.test';
- why rollback fails at 3am: The deploy environment now provides `PAYMENT_API_URL`; the previous release and this code read `PAYMENTS_API_URL`. After the rename, rolling the code back leaves the old release reading an undefined variable — it boots without config or silently falls back. The stale consumer must be updated before deploy.
- Tirion patch: DRAFT C:\Users\hp\rollbackready-night-crew\runs\night-6h-20261221\patches\patch-env-800eb2fa4a.patch (status: quarantined, draft only, no auto-merge) — Draft: update stale consumer(s) from PAYMENTS_API_URL to PAYMENT_API_URL (draft only, no auto-merge)
- tests: passed
- Sonar gate: failed


---
## Shift proof

- Start: 2026-12-21T00:28:08.903Z
- End: 2026-12-21T06:28:09.051Z
- Duration: 360m 0s
- Cycles: 24 / 24 planned
- Resumes: 0
- Checks: migration, env, api, flag (4 deterministic checks; duplicates removed: 276)
- Findings: 12 after deduplication
- Redactions: 2 secret-like value(s) redacted before logs, checkpoints and report
- SonarQube gate: stub://sonarqube/quality-gate (seeded fixtures) (seeded: stub gate; self-check: live gate (unmodified, read-only), unmodified gate, read-only)
- Run log: `C:\Users\hp\rollbackready-night-crew\runs\night-6h-20261221/run.log`
- Checkpoint ledger: `C:\Users\hp\rollbackready-night-crew\runs\night-6h-20261221/ledger.json`
