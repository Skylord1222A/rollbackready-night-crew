import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runNightShift, snapshotFromObject } from '../src/core/loop.js';
import { Verifier } from '../src/core/verifier.js';
import { createStubSonarGate } from '../src/core/sonarGate.js';
import { redactText, REDACTED } from '../src/core/redact.js';
import { getSeededCase, SEEDED_CASES, FAKE_STRIPE_TEST_KEY } from '../src/seeded/cases.js';

const projectRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rollbackready-tests-'));

after(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(abs));
    else if (entry.isFile()) out.push(abs);
  }
  return out;
}

async function runSeeded(caseId, { runDir = null, echo = false } = {}) {
  const seeded = getSeededCase(caseId);
  assert.ok(seeded, `seeded case exists: ${caseId}`);
  const dir = runDir ?? path.join(tmpRoot, `run-${caseId}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`);
  const verifier = new Verifier({
    sonarGate: createStubSonarGate(seeded.verify?.sonar ?? { status: 'passed' }),
  });
  const result = await runNightShift({
    repo: seeded.repo,
    commit: seeded.commit,
    previous: snapshotFromObject(seeded.previous),
    proposed: snapshotFromObject(seeded.proposed),
    verifier,
    runsDir: tmpRoot,
    runDir: dir,
    echo,
  });
  return { result, dir, seeded };
}

test('seeded suite covers the 12 required cases', () => {
  assert.equal(SEEDED_CASES.length, 13, '12 cases + 10b Sonar rejection variant');
  const ids = SEEDED_CASES.map((c) => c.id);
  for (const required of [
    'case-01-drop-column',
    'case-02-add-column-null',
    'case-03-missing-env',
    'case-04-env-renamed',
    'case-05-route-removed',
    'case-06-field-removed',
    'case-07-flag-removed',
    'case-08-secret-redaction',
    'case-09-duplicate-finding',
    'case-10-bad-fix-tests',
    'case-10b-bad-fix-sonar',
    'case-11-kill-resume',
    'case-12-clean',
  ]) {
    assert.ok(ids.includes(required), `missing seeded case ${required}`);
  }
});

test('Omega packages only: @future-agi/omega-* and never @omega scope', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
  const omegaDeps = Object.keys(pkg.dependencies ?? {}).filter((name) => /omega/i.test(name));
  assert.deepEqual(omegaDeps.sort(), [
    '@future-agi/omega-core',
    '@future-agi/omega-memory',
    '@future-agi/omega-sdk',
  ]);
  assert.ok(omegaDeps.every((name) => name.startsWith('@future-agi/omega-')));
  assert.ok(omegaDeps.every((name) => !name.startsWith('@omega/')));
});

test('case 1: DROP COLUMN → BLOCKED, never auto-fixed', async () => {
  const { result, dir } = await runSeeded('case-01-drop-column');
  const finding = result.findings.find(
    (f) => f.id === 'migration:db/migrations/002_drop_legacy_code.sql:2:drop_column',
  );
  assert.ok(finding, 'DROP COLUMN finding exists');
  assert.equal(finding.check, 'migration');
  assert.equal(finding.verdict, 'BLOCKED');
  assert.equal(finding.tirionPatch, null);
  assert.deepEqual(finding.tirionPatches, []);
  assert.equal(finding.file, 'db/migrations/002_drop_legacy_code.sql');
  assert.equal(finding.line, 2);
  assert.ok(finding.stillDependsOn.some((d) => d.startsWith('src/orders.js:2')));
  assert.ok(finding.whatChanged.length > 0);
  assert.ok(finding.whyRollbackFailsAt3am.length > 0);
  assert.match(finding.humanPlan, /expand-and-contract/i);
  assert.equal(finding.evidenceComplete, true);
  assert.equal(result.verdict, 'BLOCKED');
  assert.equal(result.banner, 'DO NOT DEPLOY');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'patches')), [], 'BLOCKED findings write no patch files');
  assert.deepEqual(result.buckets.blocked.map((f) => f.id), [finding.id]);
});

test('case 2: ADD COLUMN nullable → SAFE', async () => {
  const { result } = await runSeeded('case-02-add-column-null');
  assert.equal(result.verdict, 'SAFE');
  assert.equal(result.banner, 'SAFE TO DEPLOY');
  assert.equal(result.findings.length, 0);
  assert.equal(result.insufficientEvidence.length, 0);
  assert.equal(result.score, 100);
  assert.match(result.reportMarkdown, /> \*\*VERDICT: SAFE TO DEPLOY\*\* \(`SAFE`\)/);
});

test('case 3: missing env REVIEW/BLOCKED + full evidence block', async () => {
  const { result } = await runSeeded('case-03-missing-env');
  const sentry = result.findings.find((f) => f.id === 'env:SENTRY_DSN');
  const feature = result.findings.find((f) => f.id === 'env:FEATURE_TIMEOUT_MS');
  assert.ok(sentry, 'SENTRY_DSN finding');
  assert.ok(feature, 'FEATURE_TIMEOUT_MS finding');
  assert.equal(sentry.verdict, 'BLOCKED');
  assert.equal(feature.verdict, 'REVIEW');
  for (const f of [sentry, feature]) {
    assert.ok(f.file && Number.isInteger(f.line) && f.line > 0, 'file+line');
    assert.ok(f.whatChanged.length > 0, 'what changed');
    assert.ok(f.stillDependsOn !== undefined || true);
    assert.ok(f.stillDependsOn.length > 0, 'what still depends on it');
    assert.ok(f.whyRollbackFailsAt3am.length > 0, 'why rollback fails at 3am');
    assert.equal(f.tirionPatch, null, 'no safe deterministic fix for missing env');
    assert.equal(f.testsStatus, 'not_run');
    assert.equal(f.sonarStatus, 'not_run');
    assert.equal(f.evidenceComplete, true);
  }
  assert.equal(result.verdict, 'BLOCKED');
  assert.equal(result.banner, 'DO NOT DEPLOY');
  assert.match(result.reportMarkdown, /file\+line: src\/telemetry\.js:2/);
  assert.match(result.reportMarkdown, /what still depends on it/);
  assert.match(result.reportMarkdown, /why rollback fails at 3am/);
  assert.match(result.reportMarkdown, /tests: not_run/);
  assert.match(result.reportMarkdown, /Sonar gate: not_run/);
});

test('case 4: renamed env stale consumer → REVIEW + verified Tirion draft fix', async () => {
  const { result, seeded } = await runSeeded('case-04-env-renamed');
  const finding = result.findings.find((f) => f.id === 'env:PAYMENTS_API_URL');
  assert.ok(finding, 'renamed env finding');
  assert.equal(finding.verdict, 'REVIEW');
  assert.equal(finding.meta.kind, 'env_renamed');
  assert.equal(finding.meta.newEnvVar, 'PAYMENT_API_URL');
  assert.ok(finding.tirionPatch, 'Tirion draft patch exists');
  assert.equal(finding.tirionPatch.draft, true, 'draft only');
  assert.equal(finding.tirionPatch.status, 'verified');
  assert.equal(finding.testsStatus, 'passed');
  assert.equal(finding.sonarStatus, 'passed');
  assert.ok(finding.tirionPatch.patchFile && fs.existsSync(finding.tirionPatch.patchFile));
  const patchText = fs.readFileSync(finding.tirionPatch.patchFile, 'utf8');
  assert.match(patchText, /\+  return process\.env\.PAYMENT_API_URL/);
  assert.match(patchText, /-  return process\.env\.PAYMENTS_API_URL/);
  // draft only: the proposed snapshot is never edited and nothing is merged
  assert.match(seeded.proposed['src/payments.js'], /process\.env\.PAYMENTS_API_URL/);
  assert.ok(!seeded.proposed['src/payments.js'].includes('process.env.PAYMENT_API_URL'));
  assert.equal(result.verdict, 'REVIEW');
  assert.equal(result.banner, 'DEPLOY WITH CAUTION');
  assert.deepEqual(result.buckets.fixed.map((f) => f.id), ['env:PAYMENTS_API_URL']);
  // morning report shape: verdict first, formula, 3 buckets, shift proof footer
  const md = result.reportMarkdown;
  assert.match(md, /> \*\*VERDICT: DEPLOY WITH CAUTION\*\* \(`REVIEW`\)/);
  assert.match(md, /clamp\(100 - 40\*BLOCKED - 15\*REVIEW - 10\*missing-evidence-checks - 10\*quarantined-fixes, 0, 100\)/);
  assert.match(md, /clamp\(100 - 40\*0 - 15\*1 - 10\*0 - 10\*0, 0, 100\) = 85/);
  assert.match(md, /## 3 buckets/);
  assert.match(md, /\*\*Fixed\*\*.*: 1/);
  assert.match(md, /\*\*Blocked\*\*.*: 0/);
  assert.match(md, /\*\*Needs Human\*\*.*: 0/);
  assert.match(md, /## Shift proof/);
  assert.match(md, /- Duration: /);
  assert.match(md, /- Resumes: 0/);
  assert.match(md, /- Checks: migration, env, api, flag/);
  assert.match(md, /- Redactions: 0 /);
  assert.match(md, /- SonarQube gate: stub:\/\/sonarqube\/quality-gate/);
  // Omega adapter: allowed packages, deterministic evidence evaluation
  assert.deepEqual(result.omega.packages, [
    '@future-agi/omega-core',
    '@future-agi/omega-sdk',
    '@future-agi/omega-memory',
  ]);
  assert.equal(result.evaluation.env.scores.evidenceCompleteness.mean, 1);
  assert.equal(result.evaluation.env.scores.verdictPolicy.mean, 1);
  assert.equal(result.evaluation.api.skipped, 'no findings to evaluate');
});

test('case 5: removed route → BLOCKED, never auto-fixed', async () => {
  const { result, dir } = await runSeeded('case-05-route-removed');
  const finding = result.findings.find((f) => f.id === 'api:DELETE /api/orders/:id:route_removed');
  assert.ok(finding, 'removed route finding');
  assert.equal(finding.verdict, 'BLOCKED');
  assert.equal(finding.tirionPatch, null);
  assert.deepEqual(finding.tirionPatches, []);
  assert.ok(finding.stillDependsOn.some((d) => d.startsWith('src/client.js:2')), 'caller evidence');
  assert.match(finding.humanPlan, /expand-and-contract/i);
  assert.equal(result.verdict, 'BLOCKED');
  assert.equal(result.banner, 'DO NOT DEPLOY');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'patches')), []);
  assert.deepEqual(result.buckets.blocked.map((f) => f.id), [finding.id]);
});

test('case 6: removed response field → REVIEW + verified Tirion draft restore', async () => {
  const { result } = await runSeeded('case-06-field-removed');
  const finding = result.findings.find((f) => f.id === 'api:GET /api/orders/:id:field:total');
  assert.ok(finding, 'removed field finding');
  assert.equal(finding.verdict, 'REVIEW');
  assert.ok(finding.tirionPatch, 'Tirion draft patch exists');
  assert.equal(finding.tirionPatch.draft, true);
  assert.equal(finding.tirionPatch.status, 'verified');
  assert.equal(finding.testsStatus, 'passed');
  assert.equal(finding.sonarStatus, 'passed');
  assert.match(finding.tirionPatch.unifiedDiff, /\+  res\.json\(\{ id: req\.order\.id, status: req\.order\.status, total: req\.order\.total \}\);/);
  assert.ok(finding.stillDependsOn.some((d) => d.startsWith('src/checkout.js:2')));
  assert.equal(result.verdict, 'REVIEW');
  assert.deepEqual(result.buckets.fixed.map((f) => f.id), [finding.id]);
});

test('case 7: flag removed, code still checks it → REVIEW + verified Tirion draft fix', async () => {
  const { result } = await runSeeded('case-07-flag-removed');
  const finding = result.findings.find((f) => f.id === 'flag:legacy_payments');
  assert.ok(finding, 'flag drift finding');
  assert.equal(finding.verdict, 'REVIEW');
  assert.equal(finding.meta.kind, 'flag_removed_still_checked');
  assert.equal(finding.meta.previousDefault, true);
  assert.ok(finding.tirionPatch, 'Tirion draft patch exists');
  assert.equal(finding.tirionPatch.draft, true);
  assert.equal(finding.tirionPatch.status, 'verified');
  assert.equal(finding.testsStatus, 'passed');
  assert.equal(finding.sonarStatus, 'passed');
  assert.match(finding.tirionPatch.unifiedDiff, /\+  if \(true\) \{/);
  assert.equal(result.verdict, 'REVIEW');
  assert.deepEqual(result.buckets.fixed.map((f) => f.id), [finding.id]);
});

test('case 8: secret-like value redacted in findings, logs, checkpoints and report', async () => {
  const secret = FAKE_STRIPE_TEST_KEY;
  const { result, dir } = await runSeeded('case-08-secret-redaction');
  const finding = result.findings.find((f) => f.id === 'env:STRIPE_API_KEY');
  assert.ok(finding, 'billing env finding');
  assert.equal(finding.verdict, 'REVIEW');
  assert.ok(!finding.snippet.includes(secret), 'snippet redacted');
  assert.ok(finding.snippet.includes(REDACTED), 'snippet carries redaction marker');
  const files = walk(dir);
  assert.ok(files.some((f) => f.endsWith('run.log')));
  assert.ok(files.some((f) => f.endsWith('ledger.json')));
  assert.ok(files.some((f) => f.endsWith('report.md')));
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(!content.includes(secret), `secret leaked in ${path.relative(dir, file)}`);
  }
  const reportMd = fs.readFileSync(path.join(dir, 'report.md'), 'utf8');
  assert.match(reportMd, /\[REDACTED\]/);
  assert.match(reportMd, /- Redactions: [1-9]\d* /);
  assert.ok(result.redactions >= 1, 'redaction counter incremented');
  // direct redaction rules
  const gh = redactText("const token = 'ghp_abcdefghijklmnopqrstuvwxyz123456';");
  assert.ok(!gh.text.includes('ghp_'), 'GitHub token redacted');
  assert.equal(gh.count, 1);
  const url = redactText('postgres://user:supersecret123@db.example.com/app');
  assert.equal(url.text, `postgres://user:${REDACTED}@db.example.com/app`);
  const assign = redactText("API_KEY = 'abcd1234efgh'");
  assert.equal(assign.text, `API_KEY = '${REDACTED}'`);
});

test('case 9: duplicate finding deduplicated', async () => {
  const { result } = await runSeeded('case-09-duplicate-finding');
  const matches = result.findings.filter((f) => f.id === 'env:SHARED_MISSING_URL');
  assert.equal(matches.length, 1, 'exactly one finding for the duplicate env var');
  assert.equal(matches[0].verdict, 'BLOCKED');
  assert.equal(matches[0].stillDependsOn.length, 2, 'both usage sites kept as evidence');
  assert.ok(result.duplicatesRemoved >= 1);
  assert.equal(result.duplicatesRemoved, 1);
  assert.equal(result.verdict, 'BLOCKED');
  assert.match(result.reportMarkdown, /duplicates removed: 1/);
});

test('case 10: bad Tirion fix rejected by tests, quarantined and rolled back', async () => {
  const { result, dir } = await runSeeded('case-10-bad-fix-tests');
  const finding = result.findings.find((f) => f.id === 'env:OLD_QUEUE_URL');
  assert.ok(finding, 'renamed env finding');
  assert.equal(finding.verdict, 'REVIEW');
  assert.ok(finding.tirionPatch, 'draft patch was attempted');
  assert.equal(finding.tirionPatch.draft, true);
  assert.equal(finding.tirionPatch.status, 'quarantined');
  assert.equal(finding.rolledBack, true);
  assert.equal(finding.testsStatus, 'failed');
  assert.equal(finding.sonarStatus, 'passed');
  assert.equal(result.verdict, 'REVIEW');
  assert.ok(result.buckets.needsHuman.some((f) => f.id === 'env:OLD_QUEUE_URL'), 'moved to Needs Human');
  assert.ok(!result.buckets.fixed.some((f) => f.id === 'env:OLD_QUEUE_URL'), 'not counted as fixed');
  const quarantineFiles = fs.readdirSync(path.join(dir, 'quarantine'));
  assert.equal(quarantineFiles.length, 1);
  const record = JSON.parse(fs.readFileSync(path.join(dir, 'quarantine', quarantineFiles[0]), 'utf8'));
  assert.equal(record.rolledBack, true);
  assert.equal(record.verification.accepted, false);
  assert.equal(record.verification.tests.status, 'failed');
  assert.ok(record.verification.tests.outputTail.length > 0, 'test output kept as evidence');
  // score: 100 - 15*REVIEW - 10*quarantined = 75
  assert.equal(result.score, 75);
  assert.equal(result.quarantined.length, 1);
});

test('case 10b: bad Tirion fix rejected by unmodified Sonar gate, quarantined and rolled back', async () => {
  const { result, dir } = await runSeeded('case-10b-bad-fix-sonar');
  const finding = result.findings.find((f) => f.id === 'env:PAYMENTS_API_URL');
  assert.ok(finding);
  assert.equal(finding.verdict, 'REVIEW');
  assert.equal(finding.tirionPatch.status, 'quarantined');
  assert.equal(finding.rolledBack, true);
  assert.equal(finding.testsStatus, 'passed');
  assert.equal(finding.sonarStatus, 'failed');
  assert.ok(result.buckets.needsHuman.some((f) => f.id === 'env:PAYMENTS_API_URL'));
  assert.ok(!result.buckets.fixed.some((f) => f.id === 'env:PAYMENTS_API_URL'));
  const quarantineFiles = fs.readdirSync(path.join(dir, 'quarantine'));
  assert.equal(quarantineFiles.length, 1);
  const record = JSON.parse(fs.readFileSync(path.join(dir, 'quarantine', quarantineFiles[0]), 'utf8'));
  assert.equal(record.verification.sonar.status, 'failed');
  assert.equal(record.verification.accepted, false);
  assert.equal(result.score, 75);
});

test('case 11: kill/restart resumes exact step with zero duplicates', async () => {
  const runDir = path.join(tmpRoot, 'run-case-11-kill-resume');
  const cli = path.join(projectRoot, 'src', 'cli.js');
  const killKey = 'seeded-11:seed11commit:env:verify';
  const args = [cli, 'seeded', '--case', 'case-11-kill-resume', '--run-dir', runDir, '--quiet'];
  const baseEnv = { ...process.env };
  delete baseEnv.NODE_TEST_CONTEXT;

  const first = spawnSync(process.execPath, args, {
    cwd: projectRoot,
    encoding: 'utf8',
    env: { ...baseEnv, ROLLBACKREADY_KILL_AT: killKey },
    timeout: 180000,
  });
  assert.ok(first.signal || first.status !== 0, `first run should die at kill hook (status=${first.status})`);
  assert.equal(fs.existsSync(path.join(runDir, 'report.md')), false, 'no report before resume');
  const ledgerAfterKill = JSON.parse(fs.readFileSync(path.join(runDir, 'ledger.json'), 'utf8'));
  assert.equal(
    ledgerAfterKill.steps.some((s) => s.key === killKey && s.status === 'completed'),
    false,
    'killed step is not marked completed',
  );
  assert.ok(
    ledgerAfterKill.steps.some((s) => s.key === 'seeded-11:seed11commit:env:fix' && s.status === 'completed'),
    'previous step stayed checkpointed',
  );
  assert.ok(ledgerAfterKill.events.some((e) => e.key === killKey && e.status === 'started'), 'started event recorded');

  const second = spawnSync(process.execPath, args, {
    cwd: projectRoot,
    encoding: 'utf8',
    env: baseEnv,
    timeout: 180000,
  });
  assert.equal(second.status, 0, second.stderr || second.stdout);
  assert.match(second.stdout, /^VERDICT: DEPLOY WITH CAUTION \(REVIEW\)/);
  assert.ok(fs.existsSync(path.join(runDir, 'report.md')));

  const ledger = JSON.parse(fs.readFileSync(path.join(runDir, 'ledger.json'), 'utf8'));
  assert.equal(ledger.resumes, 1);
  assert.deepEqual(ledger.resumePoints, [killKey]);
  const keys = ledger.steps.map((s) => s.key);
  assert.equal(new Set(keys).size, keys.length, 'zero duplicate steps');
  assert.equal(keys.length, 4 * 4 + 1, '4 checks x 4 stages + report');
  assert.ok(keys.includes(killKey));

  const report = JSON.parse(fs.readFileSync(path.join(runDir, 'report.json'), 'utf8'));
  assert.equal(report.verdict, 'REVIEW');
  assert.equal(report.resumes, 1);
  assert.deepEqual(report.resumePoints, [killKey]);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].id, 'env:PAYMENTS_API_URL');
  assert.equal(report.findings[0].tirionPatches.length, 1);
  assert.equal(report.findings[0].tirionPatches[0].status, 'verified');

  const log = fs.readFileSync(path.join(runDir, 'run.log'), 'utf8');
  assert.match(log, /skip seeded-11:seed11commit:migration:scan \(checkpointed\)/);
  assert.match(log, /skip seeded-11:seed11commit:env:fix \(checkpointed\)/);
  assert.match(log, /start seeded-11:seed11commit:env:verify/);
  const reportMd = fs.readFileSync(path.join(runDir, 'report.md'), 'utf8');
  assert.match(reportMd, /- Resumes: 1 \(resume point\(s\): `seeded-11:seed11commit:env:verify`\)/);
});

test('case 12: clean repo → SAFE', async () => {
  const { result } = await runSeeded('case-12-clean');
  assert.equal(result.verdict, 'SAFE');
  assert.equal(result.banner, 'SAFE TO DEPLOY');
  assert.equal(result.findings.length, 0);
  assert.equal(result.insufficientEvidence.length, 0);
  assert.equal(result.score, 100);
  assert.deepEqual(result.buckets, { fixed: [], blocked: [], needsHuman: [] });
  assert.deepEqual(result.checksRun, ['migration', 'env', 'api', 'flag']);
  const md = result.reportMarkdown;
  assert.match(md, /> \*\*VERDICT: SAFE TO DEPLOY\*\* \(`SAFE`\)/);
  assert.match(md, /Rollback Confidence Score/);
  assert.match(md, /SAFE means checks passed, not a guarantee\. Missing evidence is never safe\./);
  assert.match(md, /- Checks: migration, env, api, flag \(4 deterministic checks; duplicates removed: 0\)/);
  assert.match(md, /- SonarQube gate: stub:\/\/sonarqube\/quality-gate/);
});
