import fs from 'node:fs';
import path from 'node:path';
import { loadSnapshotFromDir } from './snapshot.js';
import { snapshotDigest, nowIso, timestampSlug } from './hash.js';
import { CHECK_NAMES, runCheck } from '../checks/index.js';
import { assess } from './risk.js';
import { overallVerdict } from './findings.js';
import { Redactor } from './redact.js';
import { CheckpointLedger, RunLogger, createRunDir } from './ledger.js';
import { Tirion } from './tirion.js';
import { Verifier } from './verifier.js';
import { createSonarGate, createStubSonarGate } from './sonarGate.js';
import {
  computeConfidenceScore,
  bucketFindings,
  renderReport,
  repoRelativePath,
  relativizeFindingPaths,
  buildReportSummary,
} from './report.js';
import { createStageRunner } from './stage.js';
import { verifyDraftPatches } from './patchVerify.js';
import { runGit } from './git.js';
import { createOmegaAdapter } from '../omega/adapter.js';
import { SEEDED_CASES } from '../seeded/cases.js';
import { snapshotFromObject } from './loop.js';

// Self-check fixture directory: these files are in-memory seeded test fixtures, not
// deployable source. Excluding them keeps the repo-against-itself check meaningful.
const SELF_CHECK_EXCLUDED_PREFIXES = ['src/seeded/'];

function currentGitHead(projectRoot) {
  try {
    return runGit(['rev-parse', 'HEAD'], projectRoot).trim();
  } catch {
    return 'unknown';
  }
}

function loadSelfSnapshot(projectRoot) {
  const snap = loadSnapshotFromDir(projectRoot);
  const files = new Map([...snap.files.entries()].filter(([rel]) => !SELF_CHECK_EXCLUDED_PREFIXES.some((p) => rel.startsWith(p))));
  return { files, digest: snapshotDigest(files), source: projectRoot };
}

function sleepDefault(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Unattended Night Shift: one process runs the full Omega Scanner -> Risk -> Tirion ->
// Verifier loop over all 12 seeded cases plus a check of this repo against itself,
// every cycle for the whole shift. Findings/patches are idempotent across cycles and
// across kill/restart via runs/<run-id>/ledger.json; a morning report is written at the end.
export async function runNightWatch(options = {}) {
  const projectRoot = path.resolve(options.projectRoot ?? process.cwd());
  const runsDir = options.runsDir ?? process.env.ROLLBACKREADY_RUNS_DIR ?? 'runs';
  const echo = options.echo ?? true;
  const stream = options.stream ?? process.stdout;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? sleepDefault;
  const killAt = options.killAt ?? process.env.ROLLBACKREADY_KILL_AT ?? null;

  const hours = Number(options.hours ?? 0);
  const minutes = Number(options.minutes ?? 0);
  const durationMinutes = hours > 0 ? hours * 60 : minutes;
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    throw new Error('night requires a positive --hours <n> or --minutes <n> duration');
  }
  const intervalMinutes = Number(options.intervalMinutes ?? 15);
  if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 0) {
    throw new Error('night requires a positive --interval-minutes <n>');
  }
  const durationMs = Math.round(durationMinutes * 60000);
  const intervalMs = Math.round(intervalMinutes * 60000);
  const plannedCycles = Math.max(1, Math.floor(durationMs / intervalMs));

  const runId = options.runId ?? `night-${timestampSlug()}`;
  if (!/^[A-Za-z0-9._-]+$/.test(runId)) {
    throw new Error(`invalid --run-id (use letters, digits, dot, dash, underscore): ${runId}`);
  }
  const runDir = createRunDir({ runsDir, repo: 'night-shift', runDir: path.resolve(runsDir, runId) });
  const redactor = new Redactor();
  const logger = new RunLogger(runDir, redactor, { echo, stream });

  const ledger = new CheckpointLedger(runDir, {
    repo: 'night',
    commit: runId,
    redactor,
    init: {
      kind: 'night',
      runId,
      projectRoot,
      schedule: { durationMs, intervalMs, plannedCycles, hours: options.hours ?? null, minutes: options.minutes ?? null, intervalMinutes },
      completedCycles: [],
      findings: {},
      patches: {},
      quarantined: [],
      insufficientEvidence: [],
      redactions: 0,
      counts: { newFindings: 0, duplicateFindings: 0, newPatches: 0, duplicatePatches: 0, duplicateCandidates: 0 },
    },
  });
  if (ledger.state.kind && ledger.state.kind !== 'night') {
    throw new Error(`run ${runId} already exists with kind=${ledger.state.kind}; use a different --run-id`);
  }
  ledger.state.completedCycles ??= [];
  ledger.state.findings ??= {};
  ledger.state.patches ??= {};
  ledger.state.quarantined ??= [];
  ledger.state.insufficientEvidence ??= [];
  ledger.state.counts ??= { newFindings: 0, duplicateFindings: 0, newPatches: 0, duplicatePatches: 0, duplicateCandidates: 0 };
  ledger.state.counts.duplicateCandidates ??= 0;
  ledger.state.redactions ??= 0;
  redactor.count = ledger.state.redactions;
  const syncRedactions = () => {
    ledger.state.redactions = redactor.count;
  };
  const schedule = ledger.state.schedule;
  const effectiveDurationMs = schedule.durationMs;
  const effectiveIntervalMs = schedule.intervalMs;
  const effectivePlannedCycles = schedule.plannedCycles;
  const startedMs = Date.parse(ledger.state.startedAt);
  const startedAtMs = Number.isFinite(startedMs) ? startedMs : now();
  const endAtMs = startedAtMs + effectiveDurationMs;
  const resumeCount = ledger.state.resumes;

  const omega = await createOmegaAdapter({ logger, redactor });
  const tirion = new Tirion({ runDir, redactor, logger });
  const selfCheckVerifier = new Verifier({
    sonarGate: createSonarGate(),
    runTests: () => ({
      status: 'not_run',
      reason: 'self-check: repo test suite is not re-run inside the live repo snapshot; human review required',
      at: nowIso(),
    }),
  });

  logger.info('night shift start', {
    runId,
    runDir,
    durationMs: effectiveDurationMs,
    intervalMs: effectiveIntervalMs,
    plannedCycles: effectivePlannedCycles,
    resumes: resumeCount,
    seededCases: SEEDED_CASES.length,
    selfCheck: true,
    omega: omega.describe(),
  });
  if (resumeCount > 0) {
    logger.info(`resume: run ${runId} resumed (resumes=${resumeCount})`, {
      completedCycles: ledger.state.completedCycles,
      resumePoints: ledger.state.resumePoints,
      uniqueFindings: Object.keys(ledger.state.findings).length,
      patches: Object.keys(ledger.state.patches).length,
    });
  }

  const seededRuns = SEEDED_CASES.map((c) => ({
    id: c.id,
    repo: c.repo,
    commit: c.commit,
    previous: snapshotFromObject(c.previous),
    proposed: snapshotFromObject(c.proposed),
    verify: c.verify ?? null,
    isSelfCheck: false,
  }));

  const runStage = createStageRunner({
    ledger,
    logger,
    resumeCount,
    killAt,
    killHandler: options.killHandler ?? null,
    onStageComplete: syncRedactions,
    logResumePoint: true,
  });

  async function processCase(caseDef, cycleIndex, cycleNo) {
    const proposed = caseDef.proposed;
    const caseFindings = [];
    const caseInsufficient = [];
    let newFindings = 0;
    let duplicateFindings = 0;
    let newPatches = 0;
    let duplicatePatches = 0;

    for (const check of CHECK_NAMES) {
      const scan = runCheck(check, { previous: caseDef.previous, proposed });
      await omega.rememberCandidates({ repo: caseDef.repo, commit: caseDef.commit, check, candidates: scan.candidates });
      const assessed = assess(scan.candidates);
      const memoryRecall = await omega.recallFindings({ repo: caseDef.repo, commit: caseDef.commit, check });
      const evaluation = await omega.evaluateEvidence(assessed.findings);
      ledger.state.counts.duplicateCandidates += assessed.duplicatesRemoved ?? 0;

      for (const item of scan.insufficientEvidence ?? []) {
        const key = `${check}:${item.reason}`;
        if (!ledger.state.insufficientEvidence.some((e) => `${e.check}:${e.reason}` === key)) {
          ledger.state.insufficientEvidence.push({ check, reason: item.reason });
        }
      }
      for (const item of scan.insufficientEvidence ?? []) caseInsufficient.push(item);

      for (const finding of assessed.findings) {
        caseFindings.push(finding);
        const findingKey = `${caseDef.repo}:${caseDef.commit}:${finding.id}`;
        const existing = ledger.state.findings[findingKey];
        if (existing) {
          duplicateFindings += 1;
          ledger.state.counts.duplicateFindings += 1;
          const existingPatchCount = Object.values(ledger.state.patches).filter((p) => p.findingKey === findingKey).length;
          duplicatePatches += existingPatchCount;
          ledger.state.counts.duplicatePatches += existingPatchCount;
          logger.info(
            `cycle ${cycleNo} case ${caseDef.id} duplicate finding ${finding.id} (${finding.verdict}) — already in ledger, zero duplicate finding/patch`,
          );
          continue;
        }

        let safeFinding;
        if (finding.verdict === 'BLOCKED') {
          safeFinding = { ...finding, tirionPatch: null, tirionPatches: [], testsStatus: 'not_run', sonarStatus: 'not_run' };
          logger.info(`cycle ${cycleNo} case ${caseDef.id} BLOCKED finding ${finding.id} — never auto-fixed, human approval required`);
        } else {
          const patch = tirion.draft(finding, proposed.files, `${caseDef.repo}:${caseDef.commit}`);
          const patches = patch ? [patch] : [];
          if (patches.length === 0) {
            safeFinding = { ...finding, tirionPatch: null, tirionPatches: [], testsStatus: 'not_run', sonarStatus: 'not_run' };
          } else {
            const existingPatchEntry = ledger.state.patches[patches[0].id];
            if (existingPatchEntry) {
              duplicatePatches += patches.length;
              ledger.state.counts.duplicatePatches += patches.length;
              const restored = patches.map((p) => ({
                ...p,
                applied: existingPatchEntry.applied,
                status: existingPatchEntry.status,
                patchFile: existingPatchEntry.patchFile,
              }));
              safeFinding = {
                ...finding,
                tirionPatch: restored[0],
                tirionPatches: restored,
                testsStatus: existingPatchEntry.testsStatus ?? 'not_run',
                sonarStatus: existingPatchEntry.sonarStatus ?? 'not_run',
                rolledBack: existingPatchEntry.status === 'quarantined',
              };
            } else {
              const verifier = caseDef.isSelfCheck
                ? selfCheckVerifier
                : new Verifier({ sonarGate: createStubSonarGate(caseDef.verify?.sonar ?? { status: 'passed' }) });
              const { updatedFinding, updatedPatches, verification, applyOk } = await verifyDraftPatches({
                finding,
                patches,
                proposedFiles: proposed.files,
                verifier,
                runDir,
                redactor,
                logger,
                namespace: `night-${runId}-${cycleIndex}`,
                onQuarantine: ({ patch, quarantineFile }) => {
                  if (!ledger.state.quarantined.some((q) => q.patchId === patch.id)) {
                    ledger.state.quarantined.push({
                      patchId: patch.id,
                      findingId: finding.id,
                      findingKey,
                      file: patch.file,
                      quarantineFile,
                      rolledBack: true,
                    });
                  }
                },
              });
              safeFinding = updatedFinding;
              for (const p of updatedPatches) {
                ledger.state.patches[p.id] = {
                  id: p.id,
                  findingId: finding.id,
                  findingKey,
                  check: p.check,
                  file: p.file,
                  summary: p.summary,
                  draft: true,
                  status: p.status,
                  applied: applyOk,
                  patchFile: p.patchFile,
                  testsStatus: verification.tests.status,
                  sonarStatus: verification.sonar.status,
                };
                newPatches += 1;
                ledger.state.counts.newPatches += 1;
              }
            }
          }
        }
        const safeStored = redactor.deep(safeFinding);
        ledger.state.findings[findingKey] = safeStored;
        syncRedactions();
        ledger.save();
        newFindings += 1;
        ledger.state.counts.newFindings += 1;
        logger.info(`cycle ${cycleNo} case ${caseDef.id} finding ${finding.id} ${safeStored.verdict} — new, checkpointed`, {
          repo: caseDef.repo,
          commit: caseDef.commit,
        });
      }

      const evidenceScore = evaluation?.scores?.evidenceCompleteness?.mean;
      logger.info(
        `cycle ${cycleNo} case ${caseDef.id} risk ${check}: ${assessed.findings.length} finding(s), ${assessed.duplicatesRemoved ?? 0} duplicate(s) removed, omega recall ${memoryRecall.count}` +
          (evidenceScore !== undefined ? `, evidence completeness ${evidenceScore}` : ''),
      );
    }

    const caseVerdict = overallVerdict(caseFindings, caseInsufficient);
    const result = {
      caseId: caseDef.id,
      repo: caseDef.repo,
      commit: caseDef.commit,
      verdict: caseVerdict,
      findings: caseFindings.length,
      newFindings,
      duplicateFindings,
      newPatches,
      duplicatePatches,
    };
    logger.info(
      `cycle ${cycleNo} case ${caseDef.id}: ${caseVerdict} findings ${caseFindings.length} (new ${newFindings}, duplicate ${duplicateFindings}) patches (new ${newPatches}, duplicate ${duplicatePatches})`,
    );
    syncRedactions();
    ledger.save();
    return result;
  }

  function selfCheckCase() {
    const snap = loadSelfSnapshot(projectRoot);
    const commit = `repo-${snap.digest.slice(0, 12)}`;
    return {
      id: 'self-check',
      repo: path.basename(projectRoot),
      commit,
      previous: snap,
      proposed: snap,
      verify: null,
      isSelfCheck: true,
    };
  }

  for (let cycleIndex = 0; cycleIndex < effectivePlannedCycles; cycleIndex += 1) {
    const cycleNo = cycleIndex + 1;
    if (ledger.state.completedCycles.includes(cycleIndex)) {
      if (resumeCount > 0) logger.info(`skip cycle ${cycleNo}/${effectivePlannedCycles} (checkpointed complete)`);
      continue;
    }
    const scheduledAt = startedAtMs + cycleIndex * effectiveIntervalMs;
    const nowMs = now();
    if (nowMs < scheduledAt) {
      const waitMs = scheduledAt - nowMs;
      logger.info(`waiting ${waitMs}ms until cycle ${cycleNo}/${effectivePlannedCycles} scheduled start ${new Date(scheduledAt).toISOString()}`);
      await sleep(waitMs);
      logger.info(`cycle ${cycleNo}/${effectivePlannedCycles} start (scheduled)`);
    } else {
      const lateMs = nowMs - scheduledAt;
      logger.info(
        `cycle ${cycleNo}/${effectivePlannedCycles} start${lateMs > 1000 ? ` (late by ${lateMs}ms — resuming/continuing)` : ''}`,
      );
    }

    const selfSnap = selfCheckCase();
    logger.info(`cycle ${cycleNo} self-check snapshot`, {
      repo: selfSnap.repo,
      commit: selfSnap.commit,
      files: selfSnap.proposed.files.size,
      excluded: SELF_CHECK_EXCLUDED_PREFIXES,
    });
    const cases = [...seededRuns, selfSnap];
    const cycleTotals = { newFindings: 0, duplicateFindings: 0, newPatches: 0, duplicatePatches: 0 };
    for (const caseDef of cases) {
      const res = await runStage(`cycle-${cycleIndex}`, caseDef.id, () => processCase(caseDef, cycleIndex, cycleNo));
      cycleTotals.newFindings += res.newFindings ?? 0;
      cycleTotals.duplicateFindings += res.duplicateFindings ?? 0;
      cycleTotals.newPatches += res.newPatches ?? 0;
      cycleTotals.duplicatePatches += res.duplicatePatches ?? 0;
    }
    if (!ledger.state.completedCycles.includes(cycleIndex)) ledger.state.completedCycles.push(cycleIndex);
    syncRedactions();
    ledger.save();
    logger.info(
      `cycle ${cycleNo}/${effectivePlannedCycles} complete: cases ${cases.length}, findings new ${cycleTotals.newFindings} duplicate ${cycleTotals.duplicateFindings}, patches new ${cycleTotals.newPatches} duplicate ${cycleTotals.duplicatePatches}, unique findings ${Object.keys(ledger.state.findings).length}, unique patches ${Object.keys(ledger.state.patches).length}`,
      { ledger: ledger.file },
    );
    logger.info(`ledger checkpointed after cycle ${cycleNo}/${effectivePlannedCycles}`);
  }

  const nowAfterCycles = now();
  if (nowAfterCycles < endAtMs) {
    const waitMs = endAtMs - nowAfterCycles;
    logger.info(`waiting ${waitMs}ms until shift end ${new Date(endAtMs).toISOString()}`);
    await sleep(waitMs);
  }
  logger.info('shift end reached — writing morning report');

  const reportResult = await runStage('report', 'morning-report', async () => {
    const uniqueFindings = Object.values(ledger.state.findings);
    const insufficientEvidence = ledger.state.insufficientEvidence;
    const quarantined = ledger.state.quarantined;
    const verdict = overallVerdict(uniqueFindings, insufficientEvidence);
    const scoreInfo = computeConfidenceScore({
      findings: uniqueFindings,
      insufficientEvidence,
      quarantinedCount: quarantined.length,
    });
    const buckets = bucketFindings(uniqueFindings);
    const endedAt = nowIso();
    const endedMs = Date.parse(endedAt);
    const durationMs = Math.max(0, (Number.isFinite(endedMs) ? endedMs : now()) - startedAtMs);
    const reportCommit = currentGitHead(projectRoot);
    const sonarMode = 'seeded: stub gate; self-check: live gate (unmodified, read-only)';
    const sonarLink = 'stub://sonarqube/quality-gate (seeded fixtures)';
    const redactions = redactor.count;
    const reportFindings = uniqueFindings.map((finding) => relativizeFindingPaths(finding, projectRoot));
    const reportBuckets = bucketFindings(reportFindings);
    const reportMarkdown = redactor.text(
      renderReport({
        repo: path.basename(projectRoot),
        commit: reportCommit,
        runId,
        verdict,
        findings: reportFindings,
        insufficientEvidence,
        duplicatesRemoved: ledger.state.counts.duplicateFindings,
        scoreInfo,
        buckets: reportBuckets,
        durationMs,
        resumes: ledger.state.resumes,
        resumePoints: ledger.state.resumePoints,
        redactions,
        checksRun: CHECK_NAMES,
        sonarLink,
        sonarMode,
        runDir: repoRelativePath(projectRoot, runDir),
        startedAt: ledger.state.startedAt,
        endedAt,
        cycles: ledger.state.completedCycles.length,
        cyclesPlanned: effectivePlannedCycles,
      }),
    );
    const reportFile = path.join(runDir, 'report.md');
    fs.writeFileSync(reportFile, reportMarkdown, 'utf8');
    const patchList = Object.values(ledger.state.patches);
    const summary = redactor.deep(
      buildReportSummary({
        baseDir: projectRoot,
        repo: path.basename(projectRoot),
        commit: reportCommit,
        runId,
        verdict,
        scoreInfo,
        buckets: reportBuckets,
        findings: uniqueFindings,
        insufficientEvidence,
        duplicatesRemoved: ledger.state.counts.duplicateFindings,
        quarantined,
        durationMs,
        resumes: ledger.state.resumes,
        resumePoints: ledger.state.resumePoints,
        redactions,
        checksRun: CHECK_NAMES,
        sonarLink,
        sonarMode,
        runDir,
        reportFile,
        logFile: logger.logFile,
        ledgerFile: ledger.file,
        extra: {
          kind: 'night',
          duplicateFindings: ledger.state.counts.duplicateFindings,
          duplicatePatches: ledger.state.counts.duplicatePatches,
          duplicateCandidates: ledger.state.counts.duplicateCandidates,
          patches: {
            total: patchList.length,
            verified: patchList.filter((p) => p.status === 'verified').length,
            quarantined: patchList.filter((p) => p.status === 'quarantined').length,
            draftOnly: true,
          },
          schedule: ledger.state.schedule,
          cyclesCompleted: ledger.state.completedCycles.length,
          cyclesPlanned: effectivePlannedCycles,
          startedAt: ledger.state.startedAt,
          endedAt,
        },
      }),
    );
    const summaryFile = path.join(runDir, 'report.json');
    fs.writeFileSync(summaryFile, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    await omega.rememberRun({
      repo: path.basename(projectRoot),
      commit: reportCommit,
      runId,
      verdict,
      score: scoreInfo.score,
      findingIds: uniqueFindings.map((f) => f.id),
    });
    return { ...summary, summaryFile: repoRelativePath(projectRoot, summaryFile) };
  });

  const reportMarkdown = fs.readFileSync(path.join(runDir, 'report.md'), 'utf8');
  logger.info(`verdict: ${reportResult.banner} (${reportResult.verdict}) — Rollback Confidence Score ${reportResult.score}/100`, {
    report: reportResult.reportFile,
  });
  logger.info(
    `night shift complete: cycles ${reportResult.cyclesCompleted}/${effectivePlannedCycles}, resumes ${ledger.state.resumes}, unique findings ${Object.keys(ledger.state.findings).length}, duplicate findings ${ledger.state.counts.duplicateFindings}, unique patches ${Object.keys(ledger.state.patches).length}, duplicate patches ${ledger.state.counts.duplicatePatches}`,
  );

  const uniqueFindings = Object.values(ledger.state.findings);
  return {
    ...reportResult,
    scoreInfo: reportResult.scoreInfo,
    buckets: bucketFindings(uniqueFindings),
    findings: uniqueFindings,
    insufficientEvidence: ledger.state.insufficientEvidence,
    reportMarkdown,
    omega: omega.describe(),
  };
}
