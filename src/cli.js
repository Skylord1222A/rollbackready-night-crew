#!/usr/bin/env node
import { runNightShift, snapshotFromObject } from './core/loop.js';
import { runNightWatch } from './core/night.js';
import { Verifier } from './core/verifier.js';
import { createStubSonarGate } from './core/sonarGate.js';
import { getSeededCase, SEEDED_CASES } from './seeded/cases.js';

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const args = { _: [] };
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      if (key === 'json' || key === 'quiet') {
        args[key] = true;
      } else {
        args[key] = rest[i + 1];
        i += 1;
      }
    } else {
      args._.push(token);
    }
  }
  return { command, args };
}

function usage() {
  return [
    'RollbackReady — Night Crew',
    'Know if you can undo tonight\'s deploy before 3am.',
    '',
    'Usage:',
    '  node src/cli.js check --repo <name> --commit <sha> --previous <dir|git-ref> --proposed <dir|git-ref> [--runs-dir <dir>] [--run-dir <dir>] [--json] [--quiet]',
    '  node src/cli.js seeded --case <case-id> [--runs-dir <dir>] [--run-dir <dir>] [--json] [--quiet]',
    '  node src/cli.js seeded --list',
    '  node src/cli.js night --hours 6 --interval-minutes 15 [--run-id <id>] [--runs-dir <dir>] [--json] [--quiet]',
    '  node src/cli.js night --minutes 3 --interval-minutes 1 [--run-id <id>] [--runs-dir <dir>] [--json] [--quiet]',
    '',
    'Verdict first: SAFE / REVIEW / BLOCKED. Exit code 0 = run completed, 1 = error.',
  ].join('\n');
}

function printResult(result, args) {
  if (args.json) {
    const { reportMarkdown, buckets, scoreInfo, findings, ...summary } = result;
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return;
  }
  process.stdout.write(`VERDICT: ${result.banner} (${result.verdict})\n`);
  process.stdout.write(`${result.reportMarkdown}\n`);
}

async function main() {
  const { command, args } = parseArgs(process.argv.slice(2));
  if (!command || command === 'help' || command === '--help') {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }

  if (command === 'seeded') {
    if (args.list) {
      for (const c of SEEDED_CASES) process.stdout.write(`${c.id} — ${c.name}\n`);
      return 0;
    }
    const seeded = getSeededCase(args.case);
    if (!seeded) {
      process.stderr.write(`unknown seeded case: ${args.case ?? '(none)'}\n`);
      process.stderr.write(`${SEEDED_CASES.map((c) => c.id).join('\n')}\n`);
      return 1;
    }
    const verifier = new Verifier({
      sonarGate: createStubSonarGate(seeded.verify?.sonar ?? { status: 'passed' }),
    });
    const result = await runNightShift({
      repo: seeded.repo,
      commit: seeded.commit,
      previous: snapshotFromObject(seeded.previous),
      proposed: snapshotFromObject(seeded.proposed),
      verifier,
      runsDir: args['runs-dir'],
      runDir: args['run-dir'] ?? null,
      echo: !args.quiet,
    });
    printResult(result, args);
    return 0;
  }

  if (command === 'night') {
    const hours = args.hours !== undefined ? Number(args.hours) : 0;
    const minutes = args.minutes !== undefined ? Number(args.minutes) : 0;
    const intervalMinutes = args['interval-minutes'] !== undefined ? Number(args['interval-minutes']) : 15;
    if (!(hours > 0) && !(minutes > 0)) {
      process.stderr.write('night requires --hours <n> or --minutes <n> (e.g. --hours 6 --interval-minutes 15)\n');
      return 1;
    }
    if (!(intervalMinutes > 0)) {
      process.stderr.write('night requires --interval-minutes <n> to be positive\n');
      return 1;
    }
    const result = await runNightWatch({
      hours,
      minutes,
      intervalMinutes,
      runId: args['run-id'] ?? null,
      runsDir: args['runs-dir'] ?? process.env.ROLLBACKREADY_RUNS_DIR ?? 'runs',
      projectRoot: process.cwd(),
      echo: !args.quiet,
    });
    printResult(result, args);
    return 0;
  }

  if (command === 'check') {
    if (!args.previous || !args.proposed) {
      process.stderr.write('check requires --previous and --proposed\n');
      return 1;
    }
    const result = await runNightShift({
      repo: args.repo ?? 'repo',
      commit: args.commit,
      previous: args.previous,
      proposed: args.proposed,
      runsDir: args['runs-dir'],
      runDir: args['run-dir'] ?? null,
      echo: !args.quiet,
    });
    printResult(result, args);
    return 0;
  }

  process.stderr.write(`unknown command: ${command}\n${usage()}\n`);
  return 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    process.stderr.write(`rollbackready error: ${err?.stack ?? err}\n`);
    process.exitCode = 1;
  });
