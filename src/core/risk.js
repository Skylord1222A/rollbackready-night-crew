import { dedupeFindings, overallVerdict, bannerFor } from './findings.js';

// Risk stage: deduplicates scanner output and enforces the rule that a finding
// with incomplete evidence can never be SAFE. It never upgrades a finding.
export function assess(rawFindings) {
  const { findings, duplicatesRemoved } = dedupeFindings(rawFindings);
  const assessed = findings.map((finding) => {
    let verdict = finding.verdict;
    if (!finding.evidenceComplete && verdict === 'SAFE') verdict = 'REVIEW';
    return { ...finding, verdict };
  });
  return { findings: assessed, duplicatesRemoved };
}

export { overallVerdict, bannerFor };
