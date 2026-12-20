// Seeded fixtures for the 12 Night Shift cases. Every fixture is a pair of in-memory
// snapshots (previous release vs proposed release). No network, no real credentials.

// Dynamically assembled so no Stripe-shaped literal exists in source (push protection),
// while the runtime string still triggers the sk_test redaction rule and is clearly fake.
export const FAKE_STRIPE_TEST_KEY = `${['sk', 'test'].join('_')}_fake0123456789abcdef01234567`;

const PACKAGE_JSON = `{
  "name": "seeded-case",
  "private": true,
  "type": "module"
}
`;

const MIGRATION_INIT_SQL = `CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  status TEXT NOT NULL
);
`;

const ENV_EXAMPLE_BASE = `DATABASE_URL=postgres://localhost/app
`;

const CONFIG_JS = `export const dbUrl = () => process.env.DATABASE_URL || 'postgres://localhost/app';
`;

const ROUTER_JS = `export function createRouter() {
  const routes = [];
  const add = (method) => (path, handler) => routes.push({ method, path, handler });
  return {
    get: add('GET'),
    post: add('POST'),
    put: add('PUT'),
    patch: add('PATCH'),
    delete: add('DELETE'),
    match(method, path) {
      return routes.find((r) => r.method === method && r.path === path);
    },
  };
}

export const router = createRouter();
`;

const ROUTES_BASE = `import { router } from './router.js';

router.get('/api/orders/:id', (req, res) => {
  res.json({ id: req.order.id, status: req.order.status });
});
`;

const FLAGS_JSON_BASE = `{
  "new_checkout": true
}
`;

const FLAG_CLIENT_JS = `import defs from '../flags.json' with { type: 'json' };

export const flags = {
  isEnabled(name) {
    return defs[name] === true;
  },
};
`;

const CHECKOUT_JS_BASE = `import { flags } from './flagClient.js';

export function getCheckoutPath() {
  if (flags.isEnabled('new_checkout')) {
    return 'new';
  }
  return 'legacy';
}
`;

function baseFiles(overrides = {}) {
  return {
    'package.json': PACKAGE_JSON,
    'db/migrations/001_init.sql': MIGRATION_INIT_SQL,
    '.env.example': ENV_EXAMPLE_BASE,
    'src/config.js': CONFIG_JS,
    'src/router.js': ROUTER_JS,
    'src/routes.js': ROUTES_BASE,
    'flags.json': FLAGS_JSON_BASE,
    'src/flagClient.js': FLAG_CLIENT_JS,
    'src/checkout.js': CHECKOUT_JS_BASE,
    ...overrides,
  };
}

const ORDERS_JS_SELECT_WITH_LEGACY = `export function selectOrder(db, id) {
  return db.query('SELECT id, status, legacy_code FROM orders WHERE id = ?', [id]);
}
`;

const ORDERS_JS_SELECT_WITHOUT_LEGACY = `export function selectOrder(db, id) {
  return db.query('SELECT id, status FROM orders WHERE id = ?', [id]);
}
`;

// Case 4 / 10b / 11 shared env-rename fixture
const PAYMENTS_JS = `export function getPaymentsUrl() {
  return process.env.PAYMENTS_API_URL || 'https://sandbox.payments.test';
}
`;

const PAYMENTS_TEST = `import test from 'node:test';
import assert from 'node:assert/strict';
import { getPaymentsUrl } from '../src/payments.js';

test('payments url is an https endpoint', () => {
  assert.ok(getPaymentsUrl().startsWith('https://'));
});
`;

const ENV_WITH_PAYMENTS_API_URL = `DATABASE_URL=postgres://localhost/app
PAYMENTS_API_URL=https://sandbox.payments.test
`;

const ENV_WITH_PAYMENT_API_URL = `DATABASE_URL=postgres://localhost/app
PAYMENT_API_URL=https://sandbox.payments.test
`;

export const SEEDED_CASES = [
  {
    id: 'case-01-drop-column',
    name: 'DROP COLUMN → BLOCKED, never auto-fixed',
    repo: 'seeded-01',
    commit: 'seed01commit',
    previous: baseFiles({
      'db/migrations/001_init.sql': `CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  status TEXT NOT NULL,
  legacy_code TEXT
);
`,
      'src/orders.js': ORDERS_JS_SELECT_WITH_LEGACY,
    }),
    proposed: baseFiles({
      'db/migrations/001_init.sql': `CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  status TEXT NOT NULL,
  legacy_code TEXT
);
`,
      'db/migrations/002_drop_legacy_code.sql': `-- remove legacy code column
ALTER TABLE orders DROP COLUMN legacy_code;
`,
      'src/orders.js': ORDERS_JS_SELECT_WITHOUT_LEGACY,
    }),
  },
  {
    id: 'case-02-add-column-null',
    name: 'ADD COLUMN nullable → SAFE',
    repo: 'seeded-02',
    commit: 'seed02commit',
    previous: baseFiles({
      'db/migrations/001_init.sql': `CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL
);
`,
      'src/routes.js': `import { router } from './router.js';

router.get('/api/users/:id', (req, res) => {
  res.json({ id: req.user.id, email: req.user.email });
});
`,
      'flags.json': `{
  "new_users": true
}
`,
      'src/checkout.js': `import { flags } from './flagClient.js';

export function getUsersPath() {
  if (flags.isEnabled('new_users')) {
    return 'v2';
  }
  return 'v1';
}
`,
      'test/users.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { getUsersPath } from '../src/checkout.js';

test('users path is v1 or v2', () => {
  assert.ok(['v1', 'v2'].includes(getUsersPath()));
});
`,
    }),
    proposed: baseFiles({
      'db/migrations/001_init.sql': `CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL
);
`,
      'db/migrations/002_add_nickname.sql': `ALTER TABLE users ADD COLUMN nickname TEXT;
`,
      'src/routes.js': `import { router } from './router.js';

router.get('/api/users/:id', (req, res) => {
  res.json({ id: req.user.id, email: req.user.email });
});
`,
      'flags.json': `{
  "new_users": true
}
`,
      'src/checkout.js': `import { flags } from './flagClient.js';

export function getUsersPath() {
  if (flags.isEnabled('new_users')) {
    return 'v2';
  }
  return 'v1';
}
`,
      'test/users.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { getUsersPath } from '../src/checkout.js';

test('users path is v1 or v2', () => {
  assert.ok(['v1', 'v2'].includes(getUsersPath()));
});
`,
    }),
  },
  {
    id: 'case-03-missing-env',
    name: 'Missing env REVIEW/BLOCKED + evidence',
    repo: 'seeded-03',
    commit: 'seed03commit',
    previous: baseFiles({
      'src/telemetry.js': `export function initTelemetry() {
  return process.env.SENTRY_DSN;
}
`,
      'src/feature.js': `export const timeoutMs = () => Number(process.env.FEATURE_TIMEOUT_MS || '5000');
`,
    }),
    proposed: baseFiles({
      'src/telemetry.js': `export function initTelemetry() {
  return process.env.SENTRY_DSN;
}
`,
      'src/feature.js': `export const timeoutMs = () => Number(process.env.FEATURE_TIMEOUT_MS || '5000');
`,
    }),
  },
  {
    id: 'case-04-env-renamed',
    name: 'Renamed env stale consumer → REVIEW + Tirion draft fix',
    repo: 'seeded-04',
    commit: 'seed04commit',
    previous: baseFiles({
      '.env.example': ENV_WITH_PAYMENTS_API_URL,
      'src/payments.js': PAYMENTS_JS,
      'test/payments.test.mjs': PAYMENTS_TEST,
    }),
    proposed: baseFiles({
      '.env.example': ENV_WITH_PAYMENT_API_URL,
      'src/payments.js': PAYMENTS_JS,
      'test/payments.test.mjs': PAYMENTS_TEST,
    }),
  },
  {
    id: 'case-05-route-removed',
    name: 'Removed route → BLOCKED',
    repo: 'seeded-05',
    commit: 'seed05commit',
    previous: baseFiles({
      'src/routes.js': `import { router } from './router.js';

router.get('/api/orders/:id', (req, res) => {
  res.json({ id: req.order.id, status: req.order.status });
});

router.delete('/api/orders/:id', (req, res) => {
  res.json({ deleted: true });
});
`,
      'src/client.js': `export function cancelOrder(id) {
  return fetch(\`/api/orders/\${id}\`, { method: 'DELETE' });
}
`,
    }),
    proposed: baseFiles({
      'src/routes.js': `import { router } from './router.js';

router.get('/api/orders/:id', (req, res) => {
  res.json({ id: req.order.id, status: req.order.status });
});
`,
      'src/client.js': `export function cancelOrder(id) {
  return fetch(\`/api/orders/\${id}\`, { method: 'DELETE' });
}
`,
    }),
  },
  {
    id: 'case-06-field-removed',
    name: 'Removed response field → REVIEW + Tirion draft restore',
    repo: 'seeded-06',
    commit: 'seed06commit',
    previous: baseFiles({
      'src/routes.js': `import { router } from './router.js';

router.get('/api/orders/:id', (req, res) => {
  res.json({ id: req.order.id, status: req.order.status, total: req.order.total });
});
`,
      'src/checkout.js': `export function renderTotal(order) {
  return \`Total: \${order.total}\`;
}
`,
      'test/orders-route.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { router } from '../src/router.js';
import '../src/routes.js';

test('GET /api/orders/:id returns id and status', () => {
  const route = router.match('GET', '/api/orders/:id');
  assert.ok(route);
  const res = { body: null, json(payload) { this.body = payload; } };
  route.handler({ order: { id: 'o1', status: 'paid' } }, res);
  assert.equal(res.body.id, 'o1');
});
`,
    }),
    proposed: baseFiles({
      'src/routes.js': `import { router } from './router.js';

router.get('/api/orders/:id', (req, res) => {
  res.json({ id: req.order.id, status: req.order.status });
});
`,
      'src/checkout.js': `export function renderTotal(order) {
  return \`Total: \${order.total}\`;
}
`,
      'test/orders-route.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { router } from '../src/router.js';
import '../src/routes.js';

test('GET /api/orders/:id returns id and status', () => {
  const route = router.match('GET', '/api/orders/:id');
  assert.ok(route);
  const res = { body: null, json(payload) { this.body = payload; } };
  route.handler({ order: { id: 'o1', status: 'paid' } }, res);
  assert.equal(res.body.id, 'o1');
});
`,
    }),
  },
  {
    id: 'case-07-flag-removed',
    name: 'Flag removed, code still checks it → REVIEW + Tirion draft fix',
    repo: 'seeded-07',
    commit: 'seed07commit',
    previous: baseFiles({
      'flags.json': `{
  "new_checkout": true,
  "legacy_payments": true
}
`,
      'src/checkout.js': `import { flags } from './flagClient.js';

export function getCheckoutPath() {
  if (flags.isEnabled('legacy_payments')) {
    return 'legacy';
  }
  return 'new';
}
`,
      'test/checkout.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { getCheckoutPath } from '../src/checkout.js';

test('checkout path is legacy or new', () => {
  assert.ok(['legacy', 'new'].includes(getCheckoutPath()));
});
`,
    }),
    proposed: baseFiles({
      'flags.json': `{
  "new_checkout": true
}
`,
      'src/checkout.js': `import { flags } from './flagClient.js';

export function getCheckoutPath() {
  if (flags.isEnabled('legacy_payments')) {
    return 'legacy';
  }
  return 'new';
}
`,
      'test/checkout.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { getCheckoutPath } from '../src/checkout.js';

test('checkout path is legacy or new', () => {
  assert.ok(['legacy', 'new'].includes(getCheckoutPath()));
});
`,
    }),
  },
  {
    id: 'case-08-secret-redaction',
    name: 'Secret-like value redacted everywhere',
    repo: 'seeded-08',
    commit: 'seed08commit',
    previous: baseFiles({
      'src/billing.js': `export function getStripeKey() {
  return process.env.STRIPE_API_KEY || '${FAKE_STRIPE_TEST_KEY}';
}
`,
    }),
    proposed: baseFiles({
      'src/billing.js': `export function getStripeKey() {
  return process.env.STRIPE_API_KEY || '${FAKE_STRIPE_TEST_KEY}';
}
`,
    }),
  },
  {
    id: 'case-09-duplicate-finding',
    name: 'Duplicate finding deduplicated',
    repo: 'seeded-09',
    commit: 'seed09commit',
    previous: baseFiles({
      'src/a.js': `export const a = () => process.env.SHARED_MISSING_URL;
`,
      'src/b.js': `export const b = () => process.env.SHARED_MISSING_URL;
`,
    }),
    proposed: baseFiles({
      'src/a.js': `export const a = () => process.env.SHARED_MISSING_URL;
`,
      'src/b.js': `export const b = () => process.env.SHARED_MISSING_URL;
`,
    }),
  },
  {
    id: 'case-10-bad-fix-tests',
    name: 'Bad Tirion fix rejected by tests, quarantined and rolled back',
    repo: 'seeded-10',
    commit: 'seed10commit',
    previous: baseFiles({
      '.env.example': `DATABASE_URL=postgres://localhost/app
OLD_QUEUE_URL=redis://localhost:6379
`,
      'src/queue.js': `export function getQueueUrl() {
  return process.env.OLD_QUEUE_URL || 'redis://fallback:6379';
}
`,
      'test/queue.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { getQueueUrl } from '../src/queue.js';

test('queue url comes from OLD_QUEUE_URL', () => {
  process.env.OLD_QUEUE_URL = 'redis://configured:6379';
  assert.equal(getQueueUrl(), 'redis://configured:6379');
});
`,
    }),
    proposed: baseFiles({
      '.env.example': `DATABASE_URL=postgres://localhost/app
QUEUE_URL=redis://localhost:6379
`,
      'src/queue.js': `export function getQueueUrl() {
  return process.env.OLD_QUEUE_URL || 'redis://fallback:6379';
}
`,
      'test/queue.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { getQueueUrl } from '../src/queue.js';

test('queue url comes from OLD_QUEUE_URL', () => {
  process.env.OLD_QUEUE_URL = 'redis://configured:6379';
  assert.equal(getQueueUrl(), 'redis://configured:6379');
});
`,
    }),
  },
  {
    id: 'case-10b-bad-fix-sonar',
    name: 'Bad Tirion fix rejected by unmodified Sonar gate, quarantined and rolled back',
    repo: 'seeded-10b',
    commit: 'seed10bcommit',
    previous: baseFiles({
      '.env.example': ENV_WITH_PAYMENTS_API_URL,
      'src/payments.js': PAYMENTS_JS,
      'test/payments.test.mjs': PAYMENTS_TEST,
    }),
    proposed: baseFiles({
      '.env.example': ENV_WITH_PAYMENT_API_URL,
      'src/payments.js': PAYMENTS_JS,
      'test/payments.test.mjs': PAYMENTS_TEST,
    }),
    verify: { sonar: { status: 'failed', reason: 'stub SonarQube gate: ERROR (unmodified)' } },
  },
  {
    id: 'case-11-kill-resume',
    name: 'Kill/restart resumes exact step, zero duplicates',
    repo: 'seeded-11',
    commit: 'seed11commit',
    previous: baseFiles({
      '.env.example': ENV_WITH_PAYMENTS_API_URL,
      'src/payments.js': PAYMENTS_JS,
      'test/payments.test.mjs': PAYMENTS_TEST,
    }),
    proposed: baseFiles({
      '.env.example': ENV_WITH_PAYMENT_API_URL,
      'src/payments.js': PAYMENTS_JS,
      'test/payments.test.mjs': PAYMENTS_TEST,
    }),
  },
  {
    id: 'case-12-clean',
    name: 'Clean repo → SAFE',
    repo: 'seeded-12',
    commit: 'seed12commit',
    previous: baseFiles({
      'db/migrations/001_init.sql': `CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL
);
`,
      '.env.example': `DATABASE_URL=postgres://localhost/app
APP_NAME=RollbackReady
`,
      'src/config.js': `export const dbUrl = () => process.env.DATABASE_URL || 'postgres://localhost/app';
export const appName = () => process.env.APP_NAME || 'RollbackReady';
`,
      'src/routes.js': `import { router } from './router.js';

router.get('/api/users/:id', (req, res) => {
  res.json({ id: req.user.id, email: req.user.email });
});
`,
      'test/app.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { dbUrl } from '../src/config.js';
import { getCheckoutPath } from '../src/checkout.js';

test('config and checkout resolve', () => {
  assert.ok(dbUrl().startsWith('postgres://'));
  assert.ok(['new', 'legacy'].includes(getCheckoutPath()));
});
`,
    }),
    proposed: baseFiles({
      'db/migrations/001_init.sql': `CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL
);
`,
      'db/migrations/002_add_created_label.sql': `ALTER TABLE users ADD COLUMN created_label TEXT DEFAULT 'v1';
`,
      '.env.example': `DATABASE_URL=postgres://localhost/app
APP_NAME=RollbackReady
`,
      'src/config.js': `export const dbUrl = () => process.env.DATABASE_URL || 'postgres://localhost/app';
export const appName = () => process.env.APP_NAME || 'RollbackReady';
`,
      'src/routes.js': `import { router } from './router.js';

router.get('/api/users/:id', (req, res) => {
  res.json({ id: req.user.id, email: req.user.email });
});
`,
      'test/app.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { dbUrl } from '../src/config.js';
import { getCheckoutPath } from '../src/checkout.js';

test('config and checkout resolve', () => {
  assert.ok(dbUrl().startsWith('postgres://'));
  assert.ok(['new', 'legacy'].includes(getCheckoutPath()));
});
`,
    }),
  },
];

export function getSeededCase(id) {
  return SEEDED_CASES.find((c) => c.id === id) ?? null;
}
