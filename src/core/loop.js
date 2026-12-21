import fs from 'node:fs';
import path from 'node:path';
import { loadSnapshot } from './snapshot.js';
import { snapshotDigest, nowIso } from './hash.js';
import { CHECK_NAMES, runCheck } from '../checks/index.js';
import { assess } from './risk.js';
import { overallVerdict } from './findings.js';
import { Redactor } from './redact.js';
import { CheckpointLedger, RunLogger, createRunDir } from './ledger.js';
import { Tirion } from './tirion.js';
import { Verifier } from './verifier.js';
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
import { createOmegaAdapter } from '../omega/adapter.js';

export function snapshotFromObject(obj) {
  const files = new Map(Object.entries(obj));
  return { files, digest: snapshotDigest(files), source: 'inline' };
}

function resolveSnapshot(source) {
  if (source && source.files instanceof Map) {
    return { files: source.files, digest: source.digest ?? snapshotDigest(source.files), source: source.source ?? 'inline' };
  }
  return loadSnapshot(source);
}

// Agent loop: Omega Scanner (4 deterministic checks) -> Risk (SAFE/REVIEW/BLOCKED) ->
// Tirion (draft fixes only, never for BLOCKED) -> Verifier (tests + unmodified SonarQube gate,
// failed fixes quarantined/rolled back) -> morning report.
// Idempotency key per step: <repo>:<commit>:<check>:<stage>; kill/restart resumes exact step.
export async function runNightShift(options = {}) {
  const repo = options.repo ?? 'repo';
  const previous = resolveSnapshot(options.previous);
  const proposed = resolveSnapshot(options.proposed);
  const commit = options.commit ?? proposed.digest.slice(0, 12);
  const runsDir = options.runsDir ?? process.env.ROLLBACKREADY_RUNS_DIR ?? 'runs';
  const echo = options.echo ?? true;
  const stream = options.stream ?? process.stdout;
  const redactor = new Redactor();
  const runDir = createRunDir({ runsDir, repo, runDir: options.runDir ?? null });
  const runId = path.basename(runDir);
  const logger = new RunLogger(runDir, redactor, { echo, stream });
  const ledger = new CheckpointLedger(runDir, { repo, commit, redactor });
  const omega = await createOmegaAdapter({ logger, redactor });
  const tirion = new Tirion({ runDir, redactor, logger });
  const verifier = options.verifier ?? new Verifier();
  const killAt = options.killAt ?? process.env.ROLLBACKREADY_KILL_AT ?? null;
  const startedAt = Date.now();

  logger.info('rollbackready night shift start', {
    repo,
    commit,
    runId,
    resumes: ledger.state.resumes,
    omega: omega.describe(),
  });

  const runStage = createStageRunner({
    ledger,
    logger,
    resumeCount: ledger.state.resumes,
    killAt,
  });

  const perCheck = new Map();

  for (const check of CHECK_NAMES) {
    const scan = await runStage(check, 'scan', async () => {
      const res = runCheck(check, { previous, proposed });
      await omega.rememberCandidates({ repo, commit, check, candidates: res.candidates });
      return {
        candidates: res.candidates,
        insufficientEvidence: res.insufficientEvidence ?? [],
        notes: res.notes ?? [],
      };
    });
    for (const note of scan.notes ?? []) logger.info(note);

    const risk = await runStage(check, 'risk', async () => {
      const res = assess(scan.candidates ?? []);
      const memoryRecall = await omega.recallFindings({ repo, commit, check });
      const evaluation = await omega.evaluateEvidence(res.findings);
      return {
        findings: res.findings,
        duplicatesRemoved: res.duplicatesRemoved,
        insufficientEvidence: scan.insufficientEvidence ?? [],
        memoryRecall,
        evaluation,
      };
    });
    const evidenceScore = risk.evaluation?.scores?.evidenceCompleteness?.mean;
    logger.info(
      `risk ${check}: ${(risk.findings ?? []).length} finding(s), ${risk.duplicatesRemoved ?? 0} duplicate(s) removed` +
        (evidenceScore !== undefined ? `, evidence completeness ${evidenceScore}` : ''),
    );

    const fix = await runStage(check, 'fix', async () => {
      const findings = (risk.findings ?? []).map((finding) => {
        if (finding.verdict === 'BLOCKED') {
          return { ...finding, tirionPatch: null, tirionPatches: [] };
        }
        const patch = tirion.draft(finding, proposed.files);
        const patches = patch ? [patch] : [];
        return { ...finding, tirionPatch: patch, tirionPatches: patches };
      });
      return { findings };
    });

    const verify = await runStage(check, 'verify', async () => {
      const findings = [];
      const quarantined = [];
      for (const finding of fix.findings ?? []) {
        const patches = finding.tirionPatches ?? [];
        if (patches.length === 0) {
          findings.push({ ...finding, testsStatus: 'not_run', sonarStatus: 'not_run' });
          continue;
        }
        const { updatedFinding } = await verifyDraftPatches({
          finding,
          patches,
          proposedFiles: proposed.files,
          verifier,
          runDir,
          redactor,
          logger,
          namespace: `${runId}-${check}`,
          onQuarantine: ({ patch, quarantineFile }) => {
            quarantined.push({
              patchId: patch.id,
              findingId: finding.id,
              file: patch.file,
              quarantineFile,
              rolledBack: true,
            });
          },
        });
        findings.push(updatedFinding);
      }
      return { findings, quarantined };
    });

    perCheck.set(check, {
      findings: verify.findings ?? [],
      insufficientEvidence: risk.insufficientEvidence ?? [],
      duplicatesRemoved: risk.duplicatesRemoved ?? 0,
      quarantined: verify.quarantined ?? [],
      evaluation: risk.evaluation ?? null,
      memoryRecall: risk.memoryRecall ?? null,
    });
  }

  const allFindingsRaw = CHECK_NAMES.flatMap((c) => perCheck.get(c).findings);
  const insufficientEvidence = CHECK_NAMES.flatMap((c) => perCheck.get(c).insufficientEvidence);
  const duplicatesRemoved = CHECK_NAMES.reduce((n, c) => n + perCheck.get(c).duplicatesRemoved, 0);
  const quarantined = CHECK_NAMES.flatMap((c) => perCheck.get(c).quarantined);
  const verdict = overallVerdict(allFindingsRaw, insufficientEvidence);
  const safeFindings = redactor.deep(allFindingsRaw);
  const safeInsufficient = redactor.deep(insufficientEvidence);

  const baseDir = process.cwd();
  const reportResult = await runStage('all', 'report', async () => {
    const scoreInfo = computeConfidenceScore({
      findings: safeFindings,
      insufficientEvidence: safeInsufficient,
      quarantinedCount: quarantined.length,
    });
    const buckets = bucketFindings(safeFindings);
    const createdMs = Date.parse(ledger.state.createdAt);
    const durationMs = Date.now() - (Number.isFinite(createdMs) ? createdMs : startedAt);
    const redactions = redactor.count;
    const reportFindings = safeFindings.map((finding) => relativizeFindingPaths(finding, baseDir));
    const reportMarkdown = redactor.text(
      renderReport({
        repo,
        commit,
        runId,
        verdict,
        findings: reportFindings,
        insufficientEvidence: safeInsufficient,
        duplicatesRemoved,
        scoreInfo,
        buckets,
        durationMs,
        resumes: ledger.state.resumes,
        resumePoints: ledger.state.resumePoints,
        redactions,
        checksRun: CHECK_NAMES,
        sonarLink: verifier.sonarLink,
        sonarMode: verifier.sonarGate.mode,
        runDir: repoRelativePath(baseDir, runDir),
        startedAt: ledger.state.startedAt,
        endedAt: nowIso(),
        cycles: 1,
        cyclesPlanned: 1,
      }),
    );
    const reportFile = path.join(runDir, 'report.md');
    fs.writeFileSync(reportFile, reportMarkdown, 'utf8');
    const summary = buildReportSummary({
      baseDir,
      repo,
      commit,
      runId,
      verdict,
      scoreInfo,
      buckets,
      findings: safeFindings,
      insufficientEvidence: safeInsufficient,
      duplicatesRemoved,
      quarantined,
      durationMs,
      resumes: ledger.state.resumes,
      resumePoints: ledger.state.resumePoints,
      redactions,
      checksRun: CHECK_NAMES,
      sonarLink: verifier.sonarLink,
      sonarMode: verifier.sonarGate.mode,
      runDir,
      reportFile,
      logFile: logger.logFile,
      ledgerFile: ledger.file,
    });
    const summaryFile = path.join(runDir, 'report.json');
    fs.writeFileSync(summaryFile, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    await omega.rememberRun({
      repo,
      commit,
      runId,
      verdict,
      score: scoreInfo.score,
      findingIds: safeFindings.map((f) => f.id),
    });
    return { ...summary, summaryFile: repoRelativePath(baseDir, summaryFile) };
  });

  const reportMarkdown = fs.readFileSync(path.join(runDir, 'report.md'), 'utf8');
  logger.info(`verdict: ${reportResult.banner} (${reportResult.verdict}) — Rollback Confidence Score ${reportResult.score}/100`, {
    report: reportResult.reportFile,
  });

  const scoreInfo = computeConfidenceScore({
    findings: safeFindings,
    insufficientEvidence: safeInsufficient,
    quarantinedCount: quarantined.length,
  });

  return {
    ...reportResult,
    scoreInfo,
    buckets: bucketFindings(safeFindings),
    findings: safeFindings,
    insufficientEvidence: safeInsufficient,
    reportMarkdown,
    evaluation: Object.fromEntries(CHECK_NAMES.map((c) => [c, perCheck.get(c).evaluation])),
    omega: omega.describe(),
  };
}
