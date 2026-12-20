import { createId } from '@future-agi/omega-core';
import { InMemoryMemoryStore } from '@future-agi/omega-memory/stores';
import { evaluate } from '@future-agi/omega-sdk';
import { VERDICTS } from '../core/findings.js';

// Omega packages allowed by the Night Shift rules — never the @omega scope.
export const OMEGA_PACKAGES = ['@future-agi/omega-core', '@future-agi/omega-sdk', '@future-agi/omega-memory'];

function evidenceCompleteness(args) {
  const f = args.output;
  const ok =
    Boolean(f.file) &&
    Number.isInteger(f.line) &&
    f.line > 0 &&
    Boolean(f.whatChanged) &&
    Boolean(f.whyRollbackFailsAt3am) &&
    Array.isArray(f.stillDependsOn);
  return ok ? 1 : 0;
}
evidenceCompleteness.key = 'evidenceCompleteness';

function blockedNeedsHumanPlan(args) {
  const f = args.output;
  if (!VERDICTS.includes(f.verdict)) return 0;
  if (f.verdict === 'BLOCKED' && !f.humanPlan) return 0;
  return 1;
}
blockedNeedsHumanPlan.key = 'verdictPolicy';

function safeString(redactor, value) {
  return redactor ? redactor.text(String(value ?? '')) : String(value ?? '');
}

function safeJson(redactor, value) {
  return redactor ? redactor.deep(value) : value;
}

// Thin adapter over the three Omega packages. Memory stores finding summaries across
// runs (deduplicated by repo:commit:check:finding id); omega-sdk `evaluate` scores
// evidence completeness deterministically; omega-core supplies record/run ids.
export async function createOmegaAdapter({ logger = null, redactor = null } = {}) {
  const store = new InMemoryMemoryStore();
  const runMemoryId = createId('rr-run');

  async function existingRecords() {
    return store.list();
  }

  async function putOnce(metadataKey, record) {
    const records = await existingRecords();
    const found = records.find((r) => r.metadata && r.metadata.rollbackreadyKey === metadataKey);
    if (found) return found;
    return store.put({
      scope: 'global',
      kind: 'episodic',
      content: safeString(redactor, record.content),
      tags: record.tags,
      importance: record.importance ?? 0.5,
      metadata: safeJson(redactor, { ...record.metadata, rollbackreadyKey: metadataKey }),
    });
  }

  return {
    describe() {
      return { packages: [...OMEGA_PACKAGES], memoryStore: 'InMemoryMemoryStore', runMemoryId };
    },

    // Scanner stage: remember candidate findings (secrets redacted before storage).
    async rememberCandidates({ repo, commit, check, candidates }) {
      let stored = 0;
      for (const f of candidates) {
        const key = `${repo}:${commit}:${check}:${f.id}`;
        await putOnce(key, {
          content: `${f.check} ${f.verdict} ${f.title} @ ${f.file}:${f.line}`,
          tags: ['rollbackready', 'candidate', repo, commit, check],
          importance: f.verdict === 'BLOCKED' ? 0.9 : 0.6,
          metadata: { repo, commit, check, findingId: f.id, verdict: f.verdict, file: f.file, line: f.line },
        });
        stored += 1;
      }
      if (logger) logger.info(`omega-memory: ${stored} candidate finding(s) remembered`, { repo, commit, check });
      return stored;
    },

    // Risk stage: recall findings already remembered for this repo:commit:check.
    async recallFindings({ repo, commit, check }) {
      const records = await existingRecords();
      const hits = records.filter(
        (r) =>
          r.metadata &&
          r.metadata.repo === repo &&
          r.metadata.commit === commit &&
          r.metadata.check === check &&
          r.metadata.findingId,
      );
      return { count: hits.length, findingIds: hits.map((r) => r.metadata.findingId) };
    },

    // Risk stage: deterministic evidence evaluation through omega-sdk evaluate.
    async evaluateEvidence(findings) {
      if (findings.length === 0) {
        return { name: 'risk-evidence', total: 0, succeeded: 0, failed: 0, scores: {}, skipped: 'no findings to evaluate' };
      }
      const result = await evaluate({
        name: 'risk-evidence',
        target: (input) => input,
        data: findings.map((f) => ({ id: f.id, input: f, metadata: { check: f.check } })),
        evaluators: [evidenceCompleteness, blockedNeedsHumanPlan],
      });
      const summary = result.summary;
      return {
        name: result.name,
        total: summary.total,
        succeeded: summary.succeeded,
        failed: summary.failed,
        scores: summary.scores,
      };
    },

    // Report stage: remember the finished run once (idempotent by runId).
    async rememberRun({ repo, commit, runId, verdict, score, findingIds }) {
      const rec = await putOnce(`run:${runId}`, {
        content: `RollbackReady run ${runId} — ${verdict}, Rollback Confidence Score ${score}/100, ${findingIds.length} finding(s)`,
        tags: ['rollbackready', 'morning-report', repo],
        importance: 0.7,
        metadata: { repo, commit, runId, verdict, score, findingIds },
      });
      return rec.id;
    },
  };
}
