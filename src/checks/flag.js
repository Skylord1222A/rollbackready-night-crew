import { makeFinding } from '../core/findings.js';
import {
  collapse,
  isCodePath,
  isIdentChar,
  isIdentStart,
  isSpace,
  isTestPath,
  isWordChar,
  lineOfIndex,
  skipSpaces,
} from '../core/text.js';

function isFlagDefinitionPath(filePath) {
  const lower = filePath.toLowerCase();
  const slash = lower.lastIndexOf('/');
  const base = slash >= 0 ? lower.slice(slash + 1) : lower;
  const dir = slash >= 0 ? lower.slice(0, slash) : '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return false;
  const stem = base.slice(0, dot);
  const ext = base.slice(dot + 1);
  if (stem !== 'flags' && stem !== 'featureflags') return false;
  if (!['json', 'js', 'cjs', 'mjs', 'ts', 'cts', 'mts'].includes(ext)) return false;
  return dir === '' || dir === 'config' || dir.endsWith('/config');
}

export function flagDefinitionFiles(files) {
  return [...files.keys()]
    .filter((p) => isFlagDefinitionPath(p))
    .sort((a, b) => a.localeCompare(b));
}

function parseBooleanEntries(inner, offset, content) {
  const entries = [];
  let i = 0;
  while (i < inner.length) {
    while (i < inner.length && !isIdentStart(inner[i])) i += 1;
    const start = i;
    if (i >= inner.length) break;
    while (i < inner.length && isIdentChar(inner[i])) i += 1;
    const name = inner.slice(start, i);
    let j = skipSpaces(inner, i);
    if (inner[j] !== ':') {
      i = Math.max(j, start + 1);
      continue;
    }
    j = skipSpaces(inner, j + 1);
    const isTrue = inner.startsWith('true', j) && !isIdentChar(inner[j + 4]);
    const isFalse = inner.startsWith('false', j) && !isIdentChar(inner[j + 5]);
    if (isTrue || isFalse) {
      entries.push({ name, value: isTrue, absIndex: offset + start });
      i = j + (isTrue ? 4 : 5);
    } else {
      i = j;
    }
  }
  return entries;
}

function validFlagArg(arg) {
  if (!arg) return false;
  for (const ch of arg) {
    const ok = (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch === '_' || ch === '.' || ch === '-';
    if (!ok) return false;
  }
  return true;
}

function parseFlagCallArg(line, openParen) {
  let i = skipSpaces(line, openParen + 1);
  const quote = line[i];
  if (quote !== "'" && quote !== '"') return null;
  i += 1;
  const start = i;
  while (i < line.length && line[i] !== quote) {
    if (line[i] === '\\') i += 1;
    i += 1;
  }
  if (i >= line.length) return null;
  const arg = line.slice(start, i);
  if (!validFlagArg(arg)) return null;
  i = skipSpaces(line, i + 1);
  if (line[i] !== ')') return null;
  return { arg, end: i + 1 };
}

function scanFlagLine(line) {
  const found = [];
  const prefixes = ['flags.', 'featureFlags.', 'feature_flags.'];
  const methods = ['isEnabled', 'get', 'check', 'enabled'];
  let i = 0;
  while (i < line.length) {
    const boundaryOk = i === 0 || !isWordChar(line[i - 1]);
    if (boundaryOk) {
      let matched = false;
      for (const prefix of prefixes) {
        if (!line.startsWith(prefix, i)) continue;
        for (const method of methods) {
          const methodStart = i + prefix.length;
          if (!line.startsWith(method, methodStart)) continue;
          const paren = methodStart + method.length;
          if (line[paren] !== '(') continue;
          const parsed = parseFlagCallArg(line, paren);
          if (parsed) {
            found.push({ flag: parsed.arg, lineText: line });
            i = parsed.end;
            matched = true;
            break;
          }
        }
        if (matched) break;
      }
      if (matched) continue;
      if (line.startsWith('isFlagEnabled(', i)) {
        const parsed = parseFlagCallArg(line, i + 'isFlagEnabled'.length);
        if (parsed) {
          found.push({ flag: parsed.arg, lineText: line });
          i = parsed.end;
          continue;
        }
      }
    }
    i += 1;
  }
  return found;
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
      const open = content.indexOf('{');
      const close = open === -1 ? -1 : content.indexOf('}', open + 1);
      if (open === -1 || close === -1) continue;
      const inner = content.slice(open + 1, close);
      for (const entry of parseBooleanEntries(inner, open + 1, content)) {
        defs.set(entry.name, { value: entry.value, file, line: lineOfIndex(content, entry.absIndex) });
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
      for (const hit of scanFlagLine(lines[i])) {
        checks.push({ flag: hit.flag, file, line: i + 1, lineText: hit.lineText });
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

  for (const flag of [...byFlag.keys()].sort((a, b) => a.localeCompare(b))) {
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
