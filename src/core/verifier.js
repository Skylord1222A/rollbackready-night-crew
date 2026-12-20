import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { nowIso } from './hash.js';
import { createSonarGate } from './sonarGate.js';

const SKIP_DIRS = new Set(['node_modules', '.git']);

export function detectTestFiles(dir) {
  const found = [];
  const walk = (abs, rel) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(path.join(abs, entry.name), rel ? `${rel}/${entry.name}` : entry.name);
      } else if (entry.isFile()) {
        const relPath = rel ? `${rel}/${entry.name}` : entry.name;
        if (/(^|\/)(test|tests|__tests__)\//.test(relPath) || /\.(test|spec)\.[cm]?[jt]s$/.test(relPath)) {
          found.push(relPath);
        }
      }
    }
  };
  walk(dir, '');
  return found.sort((a, b) => a.localeCompare(b));
}

function tail(text, max = 2000) {
  const value = String(text || '');
  return value.length <= max ? value : value.slice(value.length - max);
}

export function runTestsIn(dir, { timeoutMs = 90000 } = {}) {
  const files = detectTestFiles(dir);
  if (files.length === 0) {
    return { status: 'not_run', reason: 'no test files in proposed snapshot', at: nowIso() };
  }
  // Strip the outer test runner's NODE_TEST_CONTEXT so `node --test` behaves as a
  // runner here instead of inheriting a child-context environment.
  const env = { ...process.env, NODE_ENV: 'test' };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ['--test'], {
    cwd: dir,
    encoding: 'utf8',
    timeout: timeoutMs,
    env,
  });
  const passed = result.status === 0 && !result.error;
  return {
    status: passed ? 'passed' : 'failed',
    exitCode: result.status,
    signal: result.signal ?? null,
    reason: passed ? `node --test passed (${files.length} test file(s))` : `node --test failed (exit ${result.status ?? 'null'})`,
    outputTail: tail(`${result.stdout || ''}${result.stderr || ''}`),
    at: nowIso(),
  };
}

export class Verifier {
  constructor({ sonarGate, runTests = runTestsIn } = {}) {
    this.sonarGate = sonarGate ?? createSonarGate();
    this.runTests = runTests;
  }

  get sonarLink() {
    return this.sonarGate.link ?? null;
  }

  // Re-runs the proposed snapshot's tests and the unmodified SonarQube gate.
  // A draft fix is accepted only when both pass; missing evidence never passes.
  async verify(dir) {
    const tests = this.runTests(dir);
    const sonar = await this.sonarGate.check();
    const accepted = tests.status === 'passed' && sonar.status === 'passed';
    return { tests, sonar, accepted, at: nowIso() };
  }
}
