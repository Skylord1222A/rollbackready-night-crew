import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeSnapshot } from './snapshot.js';
import { applyPatchToDir, quarantinePatch } from './tirion.js';

export async function verifyDraftPatches({
  finding,
  patches,
  proposedFiles,
  verifier,
  runDir,
  redactor,
  logger = null,
  namespace = 'run',
  onQuarantine = null,
}) {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), `rollbackready-${namespace}-`));
  try {
    writeSnapshot(proposedFiles, sandbox);
    let applyOk = true;
    let applyReason = null;
    for (const patch of patches) {
      const res = applyPatchToDir(patch, sandbox);
      if (!res.applied) {
        applyOk = false;
        applyReason = res.reason;
        break;
      }
    }
    let verification;
    if (!applyOk) {
      verification = {
        tests: { status: 'not_run', reason: `patch did not apply: ${applyReason}` },
        sonar: { status: 'not_run', reason: 'not run — patch did not apply' },
        accepted: false,
      };
    } else {
      verification = await verifier.verify(sandbox);
    }
    const accepted = Boolean(verification.accepted);
    const updatedPatches = patches.map((p) => ({
      ...p,
      applied: applyOk,
      status: accepted ? 'verified' : 'quarantined',
    }));
    let updatedFinding = {
      ...finding,
      tirionPatches: updatedPatches,
      tirionPatch: updatedPatches[0] ?? null,
      testsStatus: verification.tests.status,
      sonarStatus: verification.sonar.status,
      verification: { accepted, tests: verification.tests.status, sonar: verification.sonar.status },
    };
    if (!accepted) {
      writeSnapshot(proposedFiles, sandbox);
      for (const patch of updatedPatches) {
        const quarantineFile = quarantinePatch({ runDir, patch, verification, redactor });
        if (onQuarantine) onQuarantine({ patch, quarantineFile });
      }
      updatedFinding = { ...updatedFinding, rolledBack: true };
      logger?.warn?.(`verifier rejected draft fix for ${finding.id}; quarantined and rolled back`, {
        tests: verification.tests.status,
        sonar: verification.sonar.status,
      });
    } else {
      logger?.info?.(
        `verifier accepted draft fix for ${finding.id} (tests ${verification.tests.status}, Sonar ${verification.sonar.status}) — draft only, no auto-merge`,
      );
    }
    return { updatedFinding, updatedPatches, verification, applyOk };
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
}
