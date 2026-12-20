import { makeFinding } from '../core/findings.js';
import { collapse, isCodePath, isTestPath, lineOfIndex } from '../core/text.js';

const FLAG_DEF_RE = /(^|\/)(?:config\/)?(?:flags|featureFlags)\.(json|[cm]?[jt]s)$/i;

const FLAG_CHECK_RES = [
  /\b(?:flags|featureFlags|feature_flags)\.(?:isEnabled|get|check|enabled)\(\s*['"]([A-Za-z0-9_.-]+)['"]\s*\)/g,
  /\bisFlagEnabled\(\s*['"]([A-Za-z0-9_.-]+)['"]\s*\)/g,
];

export function flagDefinitionFiles(files) {
  return [...files.keys()].filter((p) => FLAG_DEF_RE.test(p)).sort((a, b) => a.localeCompare(b));
}

export function parseFlagDefinitions(files) {
  const defs = new Map();
  for (const file of flagDefinitionFiles(files)) {
    const content = files.get(file);
    if (file.toLowerCase().endsWith('.json')) {
      let parsed;
      try {
        parsed = JSON.parse(content);
      } catch {
        continue;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const lines = content.split('\n');
      for (const [name, value] of Object.entries(parsed)) {
        const lineIndex = lines.findIndex((l) => l.includes(`"${name}"`));
        defs.set(name, { value, file, line: lineIndex >= 0 ? lineIndex + 1 : 1 });
      }
    } else {
      const block = /\{([\s\S]*?)\}/.exec(content);
      if (!block) continue;
      const entryRe = /([A-Za-z_$][\w$]*)\s*:\s*(true|false)/g;
      let em;
      while ((em = entryRe.exec(block[1])) !== null) {
        const absIndex = block.index + 1 + em.index;
        defs.set(em[1], { value: em[2] === 'true', file, line: lineOfIndex(content, absIndex) });
      }
    }
  }
  return defs;
}

export function scanFlagChecks(files) {
  const checks = [];
  for (const [file, content] of files) {
    if (!isCodePath(file) || isTestPath(file)) continue;
    if (flagDefinitionFiles(new Map([[file, content]])).length > 0) continue;
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      for (const re of FLAG_CHECK_RES) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(lines[i])) !== null) {
          checks.push({ flag: m[1], file, line: i + 1, lineText: lines[i] });
        }
      }
    }
  }
  return checks;
}

export function runFlagCheck({ previous, proposed }) {
  const candidates = [];
  const insufficientEvidence = [];
  const notes = [];
  const prevDefs = parseFlagDefinitions(previous.files);
  const nextDefs = parseFlagDefinitions(proposed.files);
  const prevDefFiles = flagDefinitionFiles(previous.files);
  const nextDefFiles = flagDefinitionFiles(proposed.files);
  const checks = scanFlagChecks(proposed.files);
  notes.push(`flag: ${prevDefs.size} flag(s) defined previously, ${nextDefs.size} now, ${checks.length} flag check(s) in proposed code`);

  if (prevDefFiles.length > 0 && nextDefFiles.length === 0) {
    insufficientEvidence.push({ check: 'flag', reason: 'flag definitions file missing from the proposed release' });
    candidates.push(
      makeFinding({
        id: 'flag:definitions:missing',
        check: 'flag',
        verdict: 'REVIEW',
        title: 'Flag drift: flag definitions missing from proposed release',
        file: prevDefFiles[0],
        line: 1,
        snippet: 'flag definitions file absent in the proposed release',
        whatChanged: `The previous release defined ${prevDefs.size} flag(s) in ${prevDefFiles.join(', ')}; the proposed release has no flag definitions file.`,
        stillDependsOn: checks.slice(0, 8).map((c) => `${c.file}:${c.line} ${collapse(c.lineText, 120)}`),
        whyRollbackFailsAt3am:
          'Without flag definitions there is no evidence of which flags the previous release depends on; a 3am rollback cannot be verified against flag state. Missing evidence is never safe.',
        humanPlan: 'Restore the flag definitions file or confirm the flags moved elsewhere; human review required.',
        meta: { kind: 'flag_definitions_missing' },
      }),
    );
    return { check: 'flag', candidates, insufficientEvidence, notes };
  }

  const byFlag = new Map();
  for (const check of checks) {
    if (!byFlag.has(check.flag)) byFlag.set(check.flag, []);
    byFlag.get(check.flag).push(check);
  }

  for (const flag of [...byFlag.keys()].sort()) {
    if (!prevDefs.has(flag) || nextDefs.has(flag)) continue;
    const prevDef = prevDefs.get(flag);
    const sites = byFlag.get(flag);
    const stillDependsOn = sites.map((s) => `${s.file}:${s.line} ${collapse(s.lineText, 120)}`);
    const siteRefs = sites.map((s) => ({ file: s.file, line: s.line }));
    for (const site of sites) {
      candidates.push(
        makeFinding({
          id: `flag:${flag}`,
          check: 'flag',
          verdict: 'REVIEW',
          title: `Flag drift: ${flag} removed from flag definitions, code still checks it`,
          file: site.file,
          line: site.line,
          snippet: collapse(site.lineText),
          whatChanged: `Flag \`${flag}\` (previous default: ${prevDef.value} at ${prevDef.file}:${prevDef.line}) was removed from the proposed flag definitions, but proposed code still checks it at ${sites.map((s) => `${s.file}:${s.line}`).join(', ')}.`,
          stillDependsOn,
          whyRollbackFailsAt3am: `The flag service no longer knows \`${flag}\`, so the check resolves to the unknown/false default after deploy — and it stays that way after a rollback. The old release silently takes the wrong branch. Replace the stale check with the previous default (${prevDef.value}) before deploy.`,
          humanPlan: `Replace the stale check with the previous default (${prevDef.value}) or keep the flag defined until the code stops checking it; human approval required if no safe draft fix exists.`,
          meta: { kind: 'flag_removed_still_checked', flag, previousDefault: prevDef.value, sites: siteRefs },
        }),
      );
    }
  }

  return { check: 'flag', candidates, insufficientEvidence, notes };
}
