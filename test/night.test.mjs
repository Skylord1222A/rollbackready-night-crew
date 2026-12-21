import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runNightWatch } from '../src/core/night.js';
import { bucketFindings } from '../src/core/report.js';
import { FAKE_STRIPE_TEST_KEY } from '../src/seeded/cases.js';

const projectRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rollbackready-night-test-'));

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

test('night shift: runs cycles in one process, kill/restart resumes exact next step with zero duplicates, writes morning report', async () => {
  const runId = `night-test-${Date.now()}`;
  const runDir = path.join(tmpRoot, runId);
  const killKey = `night:${runId}:cycle-1:case-02-add-column-null`;
  const baseOptions = {
    hours: 0,
    minutes: 0.02,
    intervalMinutes: 0.01,
    runId,
    runsDir: tmpRoot,
    projectRoot,
    echo: false,
  };

  let killedAt = null;
  await assert.rejects(
    () =>
      runNightWatch({
        ...baseOptions,
        killAt: killKey,
        killHandler: (key) => {
          killedAt = key;
          throw new Error(`simulated kill at ${key}`);
        },
      }),
    /simulated kill/,
  );
  assert.equal(killedAt, killKey, 'kill hook fired at the requested step');
  assert.equal(fs.existsSync(path.join(runDir, 'report.md')), false, 'no report before resume');

  const ledgerAfterKill = JSON.parse(fs.readFileSync(path.join(runDir, 'ledger.json'), 'utf8'));
  assert.equal(ledgerAfterKill.kind, 'night');
  assert.deepEqual(ledgerAfterKill.completedCycles, [0], 'cycle 0 completed before the kill');
  assert.equal(ledgerAfterKill.steps.some((s) => s.key === killKey && s.status === 'completed'), false, 'killed step not completed');
  assert.ok(ledgerAfterKill.events.some((e) => e.key === killKey && e.status === 'started'), 'started event recorded');
  assert.ok(ledgerAfterKill.steps.some((s) => s.key === `night:${runId}:cycle-1:case-01-drop-column` && s.status === 'completed'));
  const findingsAtKill = Object.keys(ledgerAfterKill.findings).length;
  const patchesAtKill = Object.keys(ledgerAfterKill.patches).length;
  assert.ok(findingsAtKill > 0 && patchesAtKill > 0, 'first cycle produced findings and patches');

  const result = await runNightWatch(baseOptions);
  assert.equal(result.kind, 'night');
  assert.equal(result.verdict, 'BLOCKED');
  assert.equal(result.banner, 'DO NOT DEPLOY');
  assert.equal(result.resumes, 1);
  assert.deepEqual(result.resumePoints, [killKey], 'resumed at the exact next step');
  assert.equal(result.cyclesCompleted, 2);
  assert.equal(result.cyclesPlanned, 2);
  assert.equal(result.findings.length, 12, '12 unique findings across 12 seeded cases + clean repo self-check');
  assert.ok(result.findings.every((f) => f.check !== undefined && !f.id.includes('self-check')), 'self-check on repo is clean');
  assert.equal(result.patches.total, 6, '6 unique draft patches');
  assert.equal(result.patches.verified, 4);
  assert.equal(result.patches.quarantined, 2);
  assert.equal(result.patches.draftOnly, true);
  assert.ok(result.duplicateFindings > 0, 'cycle 1 repeats deduplicated');
  assert.ok(result.duplicatePatches > 0, 'cycle 1 patches deduplicated');
  assert.ok(result.score >= 0 && result.score <= 100);

  // Zero duplicates in the ledger and on disk after resume.
  const ledger = JSON.parse(fs.readFileSync(path.join(runDir, 'ledger.json'), 'utf8'));
  assert.equal(Object.keys(ledger.findings).length, 12, 'no duplicate findings');
  assert.equal(Object.keys(ledger.patches).length, 6, 'no duplicate patches');
  assert.equal(Object.keys(ledger.findings).length, findingsAtKill, 'resume added zero duplicate findings');
  assert.equal(Object.keys(ledger.patches).length, patchesAtKill, 'resume added zero duplicate patches');
  const stepKeys = ledger.steps.map((s) => s.key);
  assert.equal(new Set(stepKeys).size, stepKeys.length, 'zero duplicate steps');
  assert.equal(stepKeys.length, 2 * 14 + 1, '2 cycles x (13 seeded + self-check) + report');
  assert.deepEqual(ledger.resumePoints, [killKey]);
  assert.equal(fs.readdirSync(path.join(runDir, 'patches')).filter((f) => f.endsWith('.patch')).length, 6);
  assert.equal(fs.readdirSync(path.join(runDir, 'quarantine')).filter((f) => f.endsWith('.json')).length, 2);

  const reportMd = fs.readFileSync(path.join(runDir, 'report.md'), 'utf8');
  assert.match(reportMd, /> \*\*VERDICT: DO NOT DEPLOY\*\* \(`BLOCKED`\)/);
  assert.match(reportMd, /Rollback Confidence Score/);
  assert.match(reportMd, /## 3 buckets/);
  assert.match(reportMd, /## Shift proof/);
  assert.match(reportMd, /- Start: \d{4}-\d{2}-\d{2}T/);
  assert.match(reportMd, /- End: \d{4}-\d{2}-\d{2}T/);
  assert.match(reportMd, /- Duration: /);
  assert.match(reportMd, /- Cycles: 2 \/ 2 planned/);
  assert.match(reportMd, new RegExp(`- Resumes: 1 \\(resume point|resume point\\(s\\): \\\`${killKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\\``));
  assert.match(reportMd, /- Redactions: [1-9]\d* /);

  const reportJson = JSON.parse(fs.readFileSync(path.join(runDir, 'report.json'), 'utf8'));
  const bucketIds = [
    ...reportJson.buckets.fixed,
    ...reportJson.buckets.blocked,
    ...reportJson.buckets.needsHuman,
  ];
  assert.equal(new Set(bucketIds).size, bucketIds.length, 'each finding appears in at most one bucket');
  assert.ok(!/C:[\\/]/i.test(reportMd), 'report.md uses repo-relative paths, not absolute Windows paths');
  assert.ok(!/C:[\\/]/i.test(JSON.stringify(reportJson)), 'report.json uses repo-relative paths');
  assert.ok(!reportMd.includes(projectRoot), 'report.md does not contain the absolute project root');
  const syntheticBuckets = bucketFindings([
    { id: 'duplicate', verdict: 'REVIEW', tirionPatches: [{ status: 'verified' }] },
    { id: 'duplicate', verdict: 'BLOCKED' },
  ]);
  assert.deepEqual(
    [...syntheticBuckets.fixed, ...syntheticBuckets.blocked, ...syntheticBuckets.needsHuman].map((f) => f.id),
    ['duplicate'],
    'bucketFindings deduplicates by finding id across buckets',
  );

  const log = fs.readFileSync(path.join(runDir, 'run.log'), 'utf8');
  const logLines = log.trim().split(/\r?\n/);
  assert.ok(logLines.every((line) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z \[(INFO|WARN|ERROR)\] /.test(line)), 'every log line is timestamped');
  assert.match(log, /kill hook: terminating process at/);
  assert.match(log, new RegExp(`resume point: ${killKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.match(log, /duplicate finding env:PAYMENTS_API_URL/);
  assert.match(log, /skip cycle 1\/2 \(checkpointed complete\)/);
  assert.match(log, /cycle 2\/2 complete:/);

  // Secret redaction across every artifact of the night run.
  for (const file of walk(runDir)) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(!content.includes(FAKE_STRIPE_TEST_KEY), `secret leaked in ${path.relative(runDir, file)}`);
  }
});
