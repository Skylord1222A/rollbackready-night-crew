import path from 'node:path';
import { bannerFor } from './findings.js';

export function repoRelativePath(baseDir, target) {
  if (!target) return target;
  return path.relative(path.resolve(baseDir), path.resolve(target)).split(path.sep).join('/');
}

export function relativizeFindingPaths(finding, baseDir) {
  const rel = (p) => (p ? repoRelativePath(baseDir, p) : p);
  const mapPatch = (patch) => (patch ? { ...patch, patchFile: rel(patch.patchFile) } : patch);
  return {
    ...finding,
    file: rel(finding.file),
    tirionPatches: (finding.tirionPatches ?? []).map(mapPatch),
    tirionPatch: finding.tirionPatch ? mapPatch(finding.tirionPatch) : finding.tirionPatch,
  };
}

export function relativizeQuarantined(quarantined, baseDir) {
  return (quarantined ?? []).map((item) => ({
    ...item,
    quarantineFile: item.quarantineFile ? repoRelativePath(baseDir, item.quarantineFile) : item.quarantineFile,
  }));
}

export function buildReportSummary({
  baseDir,
  repo,
  commit,
  runId,
  verdict,
  scoreInfo,
  buckets,
  findings,
  insufficientEvidence = [],
  duplicatesRemoved = 0,
  quarantined = [],
  durationMs,
  resumes = 0,
  resumePoints = [],
  redactions = 0,
  checksRun = [],
  sonarLink = null,
  sonarMode = 'unconfigured',
  runDir,
  reportFile,
  logFile,
  ledgerFile,
  extra = {},
}) {
  const rel = (p) => (p ? repoRelativePath(baseDir, p) : p);
  const relativeFindings = findings.map((finding) => relativizeFindingPaths(finding, baseDir));
  return {
    ...extra,
    repo,
    commit,
    runId,
    verdict,
    banner: bannerFor(verdict),
    score: scoreInfo.score,
    scoreInfo,
    buckets: {
      fixed: buckets.fixed.map((f) => f.id),
      blocked: buckets.blocked.map((f) => f.id),
      needsHuman: buckets.needsHuman.map((f) => f.id),
    },
    findings: relativeFindings.map((f) => ({
      id: f.id,
      check: f.check,
      verdict: f.verdict,
      title: f.title,
      file: f.file,
      line: f.line,
      testsStatus: f.testsStatus,
      sonarStatus: f.sonarStatus,
      rolledBack: Boolean(f.rolledBack),
      tirionPatches: (f.tirionPatches ?? []).map((p) => ({
        id: p.id,
        status: p.status,
        draft: p.draft,
        patchFile: p.patchFile,
        file: p.file,
      })),
    })),
    insufficientEvidence,
    duplicatesRemoved,
    quarantined: relativizeQuarantined(quarantined, baseDir),
    durationMs,
    resumes,
    resumePoints,
    redactions,
    checksRun,
    sonarLink,
    sonarMode,
    runDir: rel(runDir),
    reportFile: rel(reportFile),
    logFile: rel(logFile),
    ledgerFile: rel(ledgerFile),
  };
}

export function computeConfidenceScore({ findings, insufficientEvidence = [], quarantinedCount = 0 }) {
  const blocked = findings.filter((f) => f.verdict === 'BLOCKED').length;
  const review = findings.filter((f) => f.verdict === 'REVIEW').length;
  const missing = insufficientEvidence.length;
  const terms = [
    { label: 'base', delta: 100 },
    { label: `BLOCKED findings (${blocked} x -40)`, delta: -40 * blocked },
    { label: `REVIEW findings (${review} x -15)`, delta: -15 * review },
    { label: `checks with missing evidence (${missing} x -10)`, delta: -10 * missing },
    { label: `quarantined/rolled-back fixes (${quarantinedCount} x -10)`, delta: -10 * quarantinedCount },
  ];
  const raw = terms.reduce((sum, t) => sum + t.delta, 0);
  const score = Math.max(0, Math.min(100, raw));
  return { score, raw, terms, counts: { blocked, review, missing, quarantined: quarantinedCount } };
}

export function scoreFormulaText(scoreInfo) {
  const { counts } = scoreInfo;
  const formula =
    'clamp(100 - 40*BLOCKED - 15*REVIEW - 10*missing-evidence-checks - 10*quarantined-fixes, 0, 100)';
  const substitution = `clamp(100 - 40*${counts.blocked} - 15*${counts.review} - 10*${counts.missing} - 10*${counts.quarantined}, 0, 100) = ${scoreInfo.score}`;
  return { formula, substitution };
}

export function bucketFindings(findings) {
  const fixed = [];
  const blocked = [];
  const needsHuman = [];
  const seen = new Set();
  for (const finding of findings) {
    if (seen.has(finding.id)) continue;
    seen.add(finding.id);
    const patches = finding.tirionPatches ?? (finding.tirionPatch ? [finding.tirionPatch] : []);
    const allVerified = patches.length > 0 && patches.every((p) => p.status === 'verified');
    if (finding.verdict === 'BLOCKED') blocked.push(finding);
    else if (allVerified) fixed.push(finding);
    else needsHuman.push(finding);
  }
  return { fixed, blocked, needsHuman };
}

export function renderEvidence(finding) {
  const patches = finding.tirionPatches ?? (finding.tirionPatch ? [finding.tirionPatch] : []);
  let patchLine;
  if (finding.verdict === 'BLOCKED') {
    patchLine = `none — BLOCKED findings are never auto-fixed. Human approval + expand-and-contract plan: ${finding.humanPlan ?? 'human decision required'}`;
  } else if (patches.length === 0) {
    patchLine = `none — no safe deterministic draft fix${finding.humanPlan ? `; human plan: ${finding.humanPlan}` : ''}`;
  } else {
    patchLine = patches
      .map(
        (p) =>
          `DRAFT ${p.patchFile ?? p.id} (status: ${p.status}${p.draft ? ', draft only, no auto-merge' : ''}) — ${p.summary}`,
      )
      .join('; ');
  }
  const deps =
    finding.stillDependsOn.length > 0
      ? finding.stillDependsOn.map((d) => `  - ${d}`).join('\n')
      : '  - (none recorded)';
  return [
    'EVIDENCE',
    `- file+line: ${finding.file}:${finding.line}`,
    `- snippet: \`${finding.snippet}\``,
    `- what changed: ${finding.whatChanged}`,
    `- what still depends on it:\n${deps}`,
    `- why rollback fails at 3am: ${finding.whyRollbackFailsAt3am}`,
    `- Tirion patch: ${patchLine}`,
    `- tests: ${finding.testsStatus}`,
    `- Sonar gate: ${finding.sonarStatus}`,
  ].join('\n');
}

function formatDuration(ms) {
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)} s`;
  const m = Math.floor(s / 60);
  return `${m}m ${Math.round(s - m * 60)}s`;
}

function renderFinding(finding) {
  return [`### [${finding.verdict}] ${finding.title}`, `- id: \`${finding.id}\` (check: ${finding.check})`, '', renderEvidence(finding), ''].join(
    '\n',
  );
}

export function renderReport({
  repo,
  commit,
  runId,
  verdict,
  findings,
  insufficientEvidence = [],
  duplicatesRemoved = 0,
  scoreInfo,
  buckets,
  durationMs,
  resumes = 0,
  resumePoints = [],
  redactions = 0,
  checksRun = [],
  sonarLink = null,
  sonarMode = 'unconfigured',
  runDir = '',
  startedAt = null,
  endedAt = null,
  cycles = null,
  cyclesPlanned = null,
}) {
  const banner = bannerFor(verdict);
  const { formula, substitution } = scoreFormulaText(scoreInfo);
  const lines = [];
  lines.push('# RollbackReady — Night Crew — Morning Report');
  lines.push('');
  lines.push(`> **VERDICT: ${banner}** (\`${verdict}\`)`);
  lines.push('');
  lines.push('Rollback Reality Check — compare previous release vs proposed release.');
  lines.push('Can the old version still run after the new version changes the environment?');
  lines.push('');
  lines.push(`- Repo: \`${repo}\``);
  lines.push(`- Commit: \`${commit}\``);
  lines.push(`- Run: \`${runId}\``);
  lines.push('- One line: Know if you can undo tonight\'s deploy before 3am.');
  lines.push('');
  lines.push('SAFE means checks passed, not a guarantee. Missing evidence is never safe.');
  lines.push('');
  lines.push('## Rollback Confidence Score');
  lines.push('');
  lines.push(`**${scoreInfo.score} / 100**`);
  lines.push('');
  lines.push(`- Formula: \`${formula}\``);
  lines.push(`- This run: \`${substitution}\``);
  for (const term of scoreInfo.terms) {
    lines.push(`  - ${term.label}: ${term.delta >= 0 ? '+' : ''}${term.delta}`);
  }
  lines.push('');
  lines.push('## 3 buckets');
  lines.push('');
  lines.push(`- **Fixed** (verified draft patches, never auto-merged): ${buckets.fixed.length}`);
  lines.push(`- **Blocked** (never auto-fixed; human approval + expand-and-contract): ${buckets.blocked.length}`);
  lines.push(`- **Needs Human**: ${buckets.needsHuman.length}`);
  lines.push('');
  if (insufficientEvidence.length > 0) {
    lines.push('### Missing evidence (never safe)');
    lines.push('');
    for (const item of insufficientEvidence) {
      lines.push(`- [${item.check}] ${item.reason}`);
    }
    lines.push('');
  }
  lines.push('## Fixed');
  lines.push('');
  if (buckets.fixed.length === 0) lines.push('_None._');
  else for (const f of buckets.fixed) lines.push(renderFinding(f));
  lines.push('');
  lines.push('## Blocked');
  lines.push('');
  if (buckets.blocked.length === 0) lines.push('_None._');
  else for (const f of buckets.blocked) lines.push(renderFinding(f));
  lines.push('');
  lines.push('## Needs Human');
  lines.push('');
  if (buckets.needsHuman.length === 0) lines.push('_None._');
  else for (const f of buckets.needsHuman) lines.push(renderFinding(f));
  lines.push('');
  lines.push('---');
  lines.push('## Shift proof');
  lines.push('');
  if (startedAt) lines.push(`- Start: ${startedAt}`);
  if (endedAt) lines.push(`- End: ${endedAt}`);
  lines.push(`- Duration: ${formatDuration(durationMs)}`);
  if (cycles !== null) {
    lines.push(`- Cycles: ${cycles}${cyclesPlanned !== null ? ` / ${cyclesPlanned} planned` : ''}`);
  }
  lines.push(
    `- Resumes: ${resumes}${resumePoints.length > 0 ? ` (resume point(s): ${resumePoints.map((p) => `\`${p}\``).join(', ')})` : ''}`,
  );
  lines.push(`- Checks: ${checksRun.join(', ')} (${checksRun.length} deterministic checks; duplicates removed: ${duplicatesRemoved})`);
  lines.push(`- Findings: ${new Set(findings.map((f) => f.id)).size} after deduplication`);
  lines.push(`- Redactions: ${redactions} secret-like value(s) redacted before logs, checkpoints and report`);
  lines.push(`- SonarQube gate: ${sonarLink ?? 'not configured — unverified'} (${sonarMode}, unmodified gate, read-only)`);
  lines.push(`- Run log: \`${runDir}/run.log\``);
  lines.push(`- Checkpoint ledger: \`${runDir}/ledger.json\``);
  lines.push('');
  return lines.join('\n');
}
