export const VERDICTS = ['SAFE', 'REVIEW', 'BLOCKED'];
export const CHECKS = ['migration', 'env', 'api', 'flag'];

export function makeFinding(input) {
  const stillDependsOn = Array.isArray(input.stillDependsOn) ? input.stillDependsOn : [];
  const complete = Boolean(
    input.file &&
      Number.isInteger(input.line) &&
      input.line > 0 &&
      input.whatChanged &&
      input.whyRollbackFailsAt3am &&
      Array.isArray(input.stillDependsOn),
  );
  return {
    id: input.id,
    check: input.check,
    verdict: input.verdict,
    title: input.title,
    file: input.file,
    line: input.line,
    snippet: input.snippet ?? '',
    whatChanged: input.whatChanged,
    stillDependsOn,
    whyRollbackFailsAt3am: input.whyRollbackFailsAt3am,
    humanPlan: input.humanPlan ?? null,
    meta: input.meta ?? {},
    tirionPatch: null,
    testsStatus: 'not_run',
    sonarStatus: 'not_run',
    evidenceComplete: complete,
  };
}

export function dedupeFindings(findings) {
  const seen = new Map();
  let duplicatesRemoved = 0;
  for (const finding of findings) {
    if (seen.has(finding.id)) {
      duplicatesRemoved += 1;
      continue;
    }
    seen.set(finding.id, finding);
  }
  return { findings: [...seen.values()], duplicatesRemoved };
}

export function overallVerdict(findings, insufficientEvidence = []) {
  if (findings.some((f) => f.verdict === 'BLOCKED')) return 'BLOCKED';
  if (findings.some((f) => f.verdict === 'REVIEW')) return 'REVIEW';
  if (insufficientEvidence.length > 0) return 'REVIEW';
  return 'SAFE';
}

export function bannerFor(verdict) {
  if (verdict === 'SAFE') return 'SAFE TO DEPLOY';
  if (verdict === 'REVIEW') return 'DEPLOY WITH CAUTION';
  return 'DO NOT DEPLOY';
}
