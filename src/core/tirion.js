import fs from 'node:fs';
import path from 'node:path';
import { nowIso, shortHash } from './hash.js';

function escapeRe(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function unifiedDiff(file, edits) {
  const out = [`--- a/${file}`, `+++ b/${file}`];
  for (const edit of [...edits].sort((a, b) => a.line - b.line)) {
    out.push(`@@ -${edit.line},1 +${edit.line},1 @@`);
    out.push(`-${edit.before}`);
    out.push(`+${edit.after}`);
  }
  return `${out.join('\n')}\n`;
}

export function makePatch({ findingId, check, file, summary, edits, namespace = '' }) {
  const ns = namespace ? `${namespace}|` : '';
  const id = `patch-${check}-${shortHash(`${ns}${findingId}:${file}:${edits.map((e) => `${e.line}:${e.after}`).join('|')}`, 10)}`;
  return {
    id,
    findingId,
    check,
    file,
    summary,
    edits,
    unifiedDiff: unifiedDiff(file, edits),
    draft: true,
    status: 'draft',
    applied: false,
    patchFile: null,
  };
}

export function writePatchFile(patch, patchesDir) {
  fs.mkdirSync(patchesDir, { recursive: true });
  const safeName = patch.id.replace(/[^A-Za-z0-9_.-]/g, '_');
  const file = path.join(patchesDir, `${safeName}.patch`);
  fs.writeFileSync(file, patch.unifiedDiff, 'utf8');
  return file;
}

export function applyPatchToDir(patch, dir) {
  const abs = path.join(dir, ...patch.file.split('/'));
  if (!fs.existsSync(abs)) return { applied: false, reason: `file not found in sandbox copy: ${patch.file}` };
  const lines = fs.readFileSync(abs, 'utf8').split('\n');
  const sorted = [...patch.edits].sort((a, b) => b.line - a.line);
  for (const edit of sorted) {
    const idx = edit.line - 1;
    if (lines[idx] !== edit.before) {
      return { applied: false, reason: `line ${edit.line} of ${patch.file} no longer matches the scanned source` };
    }
    lines[idx] = edit.after;
  }
  fs.writeFileSync(abs, lines.join('\n'), 'utf8');
  return { applied: true };
}

export function quarantinePatch({ runDir, patch, verification, redactor }) {
  const dir = path.join(runDir, 'quarantine');
  fs.mkdirSync(dir, { recursive: true });
  const safeName = patch.id.replace(/[^A-Za-z0-9_.-]/g, '_');
  const record = redactor.deep({
    patchId: patch.id,
    findingId: patch.findingId,
    file: patch.file,
    summary: patch.summary,
    reason: 'Verifier rejected draft fix — tests and/or unmodified SonarQube gate did not pass; fix quarantined and rolled back',
    verification,
    rolledBack: true,
    quarantinedAt: nowIso(),
  });
  const file = path.join(dir, `${safeName}.json`);
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  return file;
}

function replaceEnvRef(line, oldName, newName) {
  return line
    .replace(new RegExp(`(process\\.env\\.|import\\.meta\\.env\\.)${escapeRe(oldName)}\\b`, 'g'), `$1${newName}`)
    .replace(
      new RegExp(`((?:process\\.env|import\\.meta\\.env)\\[\\s*['"])${escapeRe(oldName)}(['"]\\s*\\])`, 'g'),
      `$1${newName}$2`,
    );
}

function replaceFlagCheck(line, flag, previousDefault) {
  const literal = previousDefault ? 'true' : 'false';
  return line
    .replace(
      new RegExp(`(?:flags|featureFlags|feature_flags)\\.(?:isEnabled|get|check|enabled)\\(\\s*['"]${escapeRe(flag)}['"]\\s*\\)`, 'g'),
      literal,
    )
    .replace(new RegExp(`isFlagEnabled\\(\\s*['"]${escapeRe(flag)}['"]\\s*\\)`, 'g'), literal);
}

function identifiersResolvable(expr, fileText) {
  const keywords = new Set(['true', 'false', 'null', 'undefined', 'new', 'typeof']);
  const ids = [];
  const re = /([A-Za-z_$][\w$]*)/g;
  let m;
  while ((m = re.exec(expr)) !== null) {
    const before = expr.slice(0, m.index).trimEnd();
    if (before.endsWith('.')) continue;
    if (keywords.has(m[1])) continue;
    ids.push(m[1]);
  }
  return ids.length > 0 && ids.every((id) => new RegExp(`\\b${escapeRe(id)}\\b`).test(fileText));
}

// Tirion: drafts fixes only. It never edits the source snapshot and never merges.
// BLOCKED findings are never auto-fixed (human approval + expand-and-contract plan).
export class Tirion {
  constructor({ runDir, redactor, logger = null, namespace = '' }) {
    this.patchesDir = path.join(runDir, 'patches');
    this.redactor = redactor;
    this.logger = logger;
    this.namespace = namespace;
  }

  draft(finding, proposedFiles, namespace = this.namespace) {
    if (finding.verdict === 'BLOCKED') return null;
    const meta = finding.meta ?? {};
    let patch = null;
    if (meta.kind === 'env_renamed') patch = this.draftEnvRename(finding, proposedFiles, meta, namespace);
    else if (meta.kind === 'flag_removed_still_checked') patch = this.draftFlagRemoval(finding, proposedFiles, meta, namespace);
    else if (meta.kind === 'field_removed') patch = this.draftFieldRestore(finding, proposedFiles, meta, namespace);
    if (!patch) return null;
    patch.summary = this.redactor.text(patch.summary);
    patch.unifiedDiff = this.redactor.text(patch.unifiedDiff);
    patch.patchFile = writePatchFile(patch, this.patchesDir);
    if (this.logger) {
      this.logger.info(`tirion: draft patch ${patch.id} for ${finding.id}`, { file: patch.file, draft: true });
    }
    return patch;
  }

  draftEnvRename(finding, proposedFiles, meta, namespace = this.namespace) {
    const fileText = proposedFiles.get(meta.sites[0]?.file ?? finding.file);
    if (!fileText) return null;
    const edits = [];
    for (const site of meta.sites) {
      const content = proposedFiles.get(site.file);
      if (!content) continue;
      const before = content.split('\n')[site.line - 1];
      if (before === undefined) continue;
      const after = replaceEnvRef(before, meta.envVar, meta.newEnvVar);
      if (after !== before) edits.push({ line: site.line, before, after });
    }
    if (edits.length === 0) return null;
    return makePatch({
      findingId: finding.id,
      check: 'env',
      file: meta.sites[0].file,
      summary: `Draft: update stale consumer(s) from ${meta.envVar} to ${meta.newEnvVar} (draft only, no auto-merge)`,
      edits,
      namespace,
    });
  }

  draftFlagRemoval(finding, proposedFiles, meta, namespace = this.namespace) {
    const edits = [];
    for (const site of meta.sites) {
      const content = proposedFiles.get(site.file);
      if (!content) continue;
      const before = content.split('\n')[site.line - 1];
      if (before === undefined) continue;
      const after = replaceFlagCheck(before, meta.flag, meta.previousDefault);
      if (after !== before) edits.push({ line: site.line, before, after });
    }
    if (edits.length === 0) return null;
    return makePatch({
      findingId: finding.id,
      check: 'flag',
      file: meta.sites[0].file,
      summary: `Draft: replace removed flag check ${meta.flag} with previous default ${meta.previousDefault} (draft only, no auto-merge)`,
      edits,
      namespace,
    });
  }

  draftFieldRestore(finding, proposedFiles, meta, namespace = this.namespace) {
    const content = proposedFiles.get(meta.responseFile);
    if (!content) return null;
    if (!identifiersResolvable(meta.previousExpr, content)) return null;
    const before = content.split('\n')[meta.responseLine - 1];
    if (before === undefined) return null;
    const jsonIdx = before.indexOf('.json({');
    if (jsonIdx === -1) return null;
    const open = before.indexOf('{', jsonIdx);
    const close = before.indexOf('}', open);
    if (open === -1 || close === -1) return null;
    const inner = before.slice(open + 1, close);
    const trimmedEnd = inner.replace(/\s+$/, '');
    const newInner = trimmedEnd.trim().length === 0
      ? ` ${meta.field}: ${meta.previousExpr} `
      : `${trimmedEnd}, ${meta.field}: ${meta.previousExpr} `;
    const after = before.slice(0, open + 1) + newInner + before.slice(close);
    if (after === before) return null;
    return makePatch({
      findingId: finding.id,
      check: 'api',
      file: meta.responseFile,
      summary: `Draft: restore removed response field ${meta.field} on ${meta.method} ${meta.routePath} (draft only, no auto-merge)`,
      edits: [{ line: meta.responseLine, before, after }],
      namespace,
    });
  }
}
