import { makeFinding } from '../core/findings.js';
import { collapse, isCodePath, isTestPath } from '../core/text.js';

export function parseEnvExample(content) {
  const map = new Map();
  const lines = String(content ?? '').split('\n');
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (m) map.set(m[1], { value: m[2], line: index + 1 });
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

export function scanEnvUsages(files) {
  const usages = [];
  const patterns = [
    /\bprocess\.env\.([A-Z][A-Z0-9_]*)\b/g,
    /\bprocess\.env\[\s*['"]([A-Z][A-Z0-9_]*)['"]\s*\]/g,
    /\bimport\.meta\.env\.([A-Z][A-Z0-9_]*)\b/g,
  ];
  for (const [file, content] of files) {
    if (!isCodePath(file) || isTestPath(file)) continue;
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      for (const re of patterns) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(line)) !== null) {
          const rest = line.slice(m.index + m[0].length);
          const hasFallback = /^\s*(\|\||\?\?)/.test(rest);
          usages.push({ envVar: m[1], file, line: i + 1, lineText: line, hasFallback });
        }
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

  for (const envVar of [...byVar.keys()].sort()) {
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
