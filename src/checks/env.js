import { makeFinding } from '../core/findings.js';
import { collapse, isCodePath, isSpace, isTestPath, isWordChar, skipSpaces } from '../core/text.js';

function isEnvNameStart(ch) {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_';
}

function isEnvNameChar(ch) {
  return isEnvNameStart(ch) || (ch >= '0' && ch <= '9');
}

function parseEnvLine(line) {
  let i = 0;
  if (line.startsWith('export') && isSpace(line[6])) {
    i = skipSpaces(line, 6);
  }
  const nameStart = i;
  if (!isEnvNameStart(line[i])) return null;
  i += 1;
  while (i < line.length && isEnvNameChar(line[i])) i += 1;
  const name = line.slice(nameStart, i);
  i = skipSpaces(line, i);
  if (line[i] !== '=') return null;
  return { name, value: line.slice(i + 1).trimStart() };
}

export function parseEnvExample(content) {
  const map = new Map();
  const lines = String(content ?? '').split('\n');
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const parsed = parseEnvLine(line);
    if (parsed) map.set(parsed.name, { value: parsed.value, line: index + 1 });
  });
  return map;
}

function levenshtein(a, b) {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  const dp = Array.from({ length: s.length + 1 }, (_, i) => [i, ...Array(t.length).fill(0)]);
  for (let j = 0; j <= t.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= s.length; i += 1) {
    for (let j = 1; j <= t.length; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[s.length][t.length];
}

export function pairRenames(prevOnly, nextOnly) {
  const pairs = new Map();
  const usedNext = new Set();
  for (const oldName of prevOnly) {
    let best = null;
    for (const newName of nextOnly) {
      if (usedNext.has(newName)) continue;
      const d = levenshtein(oldName, newName);
      const suffixOld = oldName.split('_').slice(-2).join('_');
      const suffixNew = newName.split('_').slice(-2).join('_');
      const sameSuffix = suffixOld === suffixNew;
      const maxLen = Math.max(oldName.length, newName.length);
      if (d <= 3 || (sameSuffix && d <= Math.max(4, Math.floor(maxLen * 0.4)))) {
        if (!best || d < best.d) best = { newName, d };
      }
    }
    if (best) {
      pairs.set(oldName, best.newName);
      usedNext.add(best.newName);
    }
  }
  return pairs;
}

function isUpperEnvStart(ch) {
  return ch >= 'A' && ch <= 'Z';
}

function isUpperEnvChar(ch) {
  return isUpperEnvStart(ch) || (ch >= '0' && ch <= '9') || ch === '_';
}

function upperEnvNameAt(line, start) {
  if (!isUpperEnvStart(line[start])) return null;
  let end = start + 1;
  while (end < line.length && isUpperEnvChar(line[end])) end += 1;
  if (end < line.length && isWordChar(line[end])) return null;
  return { name: line.slice(start, end), end };
}

function hasFallbackAfter(line, end) {
  const rest = line.slice(end).trimStart();
  return rest.startsWith('||') || rest.startsWith('??');
}

function scanEnvLine(line) {
  const hits = [];
  for (const prefix of ['process.env.', 'import.meta.env.']) {
    let from = 0;
    while (from < line.length) {
      const idx = line.indexOf(prefix, from);
      if (idx === -1) break;
      const before = line[idx - 1];
      if (before === undefined || !isWordChar(before)) {
        const parsed = upperEnvNameAt(line, idx + prefix.length);
        if (parsed) hits.push({ envVar: parsed.name, end: parsed.end });
      }
      from = idx + prefix.length;
    }
  }
  const bracketPrefix = 'process.env[';
  let from = 0;
  while (from < line.length) {
    const idx = line.indexOf(bracketPrefix, from);
    if (idx === -1) break;
    const before = line[idx - 1];
    if (before === undefined || !isWordChar(before)) {
      let i = skipSpaces(line, idx + bracketPrefix.length);
      const quote = line[i];
      if (quote === "'" || quote === '"') {
        const parsed = upperEnvNameAt(line, i + 1);
        if (parsed && line[parsed.end] === quote) {
          i = skipSpaces(line, parsed.end + 1);
          if (line[i] === ']') hits.push({ envVar: parsed.name, end: i + 1 });
        }
      }
    }
    from = idx + bracketPrefix.length;
  }
  return hits.map((hit) => ({ envVar: hit.envVar, lineText: line, hasFallback: hasFallbackAfter(line, hit.end) }));
}

export function scanEnvUsages(files) {
  const usages = [];
  for (const [file, content] of files) {
    if (!isCodePath(file) || isTestPath(file)) continue;
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      for (const hit of scanEnvLine(lines[i])) {
        usages.push({ ...hit, file, line: i + 1 });
      }
    }
  }
  return usages;
}

export function runEnvCheck({ previous, proposed }) {
  const candidates = [];
  const insufficientEvidence = [];
  const notes = [];
  const usages = scanEnvUsages(proposed.files);
  const byVar = new Map();
  for (const usage of usages) {
    if (!byVar.has(usage.envVar)) byVar.set(usage.envVar, []);
    byVar.get(usage.envVar).push(usage);
  }
  notes.push(`env: ${byVar.size} variable(s) read in proposed code, ${proposed.files.has('.env.example') ? '.env.example present' : '.env.example missing'}`);

  if (!proposed.files.has('.env.example') && (byVar.size > 0 || previous.files.has('.env.example'))) {
    insufficientEvidence.push({ check: 'env', reason: '.env.example is missing from the proposed release' });
    const sites = usages.slice(0, 8).map((s) => `${s.file}:${s.line} ${collapse(s.lineText, 120)}`);
    candidates.push(
      makeFinding({
        id: 'env:.env.example:missing',
        check: 'env',
        verdict: 'REVIEW',
        title: 'Env drift: .env.example missing from proposed release',
        file: '.env.example',
        line: 1,
        snippet: '.env.example is absent in the proposed release',
        whatChanged: `.env.example is missing from the proposed release while proposed code reads ${byVar.size} environment variable(s).`,
        stillDependsOn: sites.length > 0 ? sites : ['previous release shipped .env.example; proposed release does not'],
        whyRollbackFailsAt3am:
          'Without .env.example there is no evidence of the environment contract the previous release relies on; a 3am rollback cannot be verified to boot with the right variables. Missing evidence is never safe.',
        humanPlan: 'Restore .env.example from the previous release or document every variable the code reads; human review required.',
        meta: { kind: 'env_example_missing' },
      }),
    );
    return { check: 'env', candidates, insufficientEvidence, notes };
  }

  const prevEnv = parseEnvExample(previous.files.get('.env.example'));
  const nextEnv = parseEnvExample(proposed.files.get('.env.example'));
  const prevOnly = [...prevEnv.keys()].filter((n) => !nextEnv.has(n));
  const nextOnly = [...nextEnv.keys()].filter((n) => !prevEnv.has(n));
  const renames = pairRenames(prevOnly, nextOnly);

  for (const envVar of [...byVar.keys()].sort((a, b) => a.localeCompare(b))) {
    if (nextEnv.has(envVar)) continue;
    const sites = byVar.get(envVar);
    const hasFallback = sites.every((s) => s.hasFallback);
    const stillDependsOn = sites.map((s) => `${s.file}:${s.line} ${collapse(s.lineText, 120)}`);
    const siteRefs = sites.map((s) => ({ file: s.file, line: s.line }));

    let finding;
    if (prevEnv.has(envVar) && renames.has(envVar)) {
      const newEnvVar = renames.get(envVar);
      finding = {
        verdict: 'REVIEW',
        title: `Env drift: ${envVar} renamed to ${newEnvVar} in .env.example, code still reads ${envVar}`,
        whatChanged: `.env.example renamed \`${envVar}\` → \`${newEnvVar}\` (previous line ${prevEnv.get(envVar).line}), but proposed code still reads \`${envVar}\` at ${sites.map((s) => `${s.file}:${s.line}`).join(', ')}.`,
        whyRollbackFailsAt3am: `The deploy environment now provides \`${newEnvVar}\`; the previous release and this code read \`${envVar}\`. After the rename, rolling the code back leaves the old release reading an undefined variable — it boots without config or silently falls back. The stale consumer must be updated before deploy.`,
        humanPlan: null,
        meta: { kind: 'env_renamed', envVar, newEnvVar, sites: siteRefs, hasFallback },
      };
    } else if (prevEnv.has(envVar)) {
      finding = {
        verdict: hasFallback ? 'REVIEW' : 'BLOCKED',
        title: `Env drift: ${envVar} removed from .env.example, code still reads it`,
        whatChanged: `.env.example no longer declares \`${envVar}\` (present in the previous release at line ${prevEnv.get(envVar).line}), but proposed code still reads it at ${sites.map((s) => `${s.file}:${s.line}`).join(', ')}.`,
        whyRollbackFailsAt3am: `The environment no longer declares \`${envVar}\`. The old release reads \`${envVar}\`${hasFallback ? ' and silently falls back to a default that may differ from production' : ' and starts with undefined config'}; rolling back does not restore the variable.`,
        humanPlan: `Human approval required: restore ${envVar} to .env.example or update the consumer to a declared variable; no safe auto-fix exists.`,
        meta: { kind: 'env_removed', envVar, sites: siteRefs, hasFallback },
      };
    } else {
      finding = {
        verdict: hasFallback ? 'REVIEW' : 'BLOCKED',
        title: `Env drift: ${envVar} used in code but missing from .env.example`,
        whatChanged: `Proposed code reads \`${envVar}\` at ${sites.map((s) => `${s.file}:${s.line}`).join(', ')} but .env.example does not declare it (the previous release did not declare it either).`,
        whyRollbackFailsAt3am: `No release declares \`${envVar}\` in .env.example, so the environment contract is unknown; at 3am a rollback cannot be verified to boot with the right config${hasFallback ? ' — the code silently falls back to a default that may differ from production' : ' — the process starts with undefined config and fails at boot'}.`,
        humanPlan: `Human approval required: add ${envVar} to .env.example with the production contract or remove the read; human review required.`,
        meta: { kind: 'env_missing', envVar, sites: siteRefs, hasFallback },
      };
    }

    // One candidate per usage site with the same stable id: Risk deduplicates them.
    for (const site of sites) {
      candidates.push(
        makeFinding({
          id: `env:${envVar}`,
          check: 'env',
          verdict: finding.verdict,
          title: finding.title,
          file: site.file,
          line: site.line,
          snippet: collapse(site.lineText),
          whatChanged: finding.whatChanged,
          stillDependsOn,
          whyRollbackFailsAt3am: finding.whyRollbackFailsAt3am,
          humanPlan: finding.humanPlan,
          meta: finding.meta,
        }),
      );
    }
  }

  return { check: 'env', candidates, insufficientEvidence, notes };
}
