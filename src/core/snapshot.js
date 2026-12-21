import fs from 'node:fs';
import path from 'node:path';
import { snapshotDigest } from './hash.js';
import { runGit } from './git.js';

const SKIP_DIRS = new Set(['node_modules', '.git', 'runs', 'dist', 'coverage', '.cache']);
const MAX_FILE_BYTES = 512 * 1024;

export function collectFiles(dir, { skipDirs = SKIP_DIRS } = {}) {
  const found = [];
  const walk = (abs, rel) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        walk(path.join(abs, entry.name), rel ? `${rel}/${entry.name}` : entry.name);
      } else if (entry.isFile()) {
        found.push(rel ? `${rel}/${entry.name}` : entry.name);
      }
    }
  };
  walk(dir, '');
  return found;
}

export function loadSnapshotFromDir(dir) {
  const files = new Map();
  for (const relPath of collectFiles(dir)) {
    const absFile = path.join(dir, ...relPath.split('/'));
    const stat = fs.statSync(absFile);
    if (stat.size > MAX_FILE_BYTES) continue;
    files.set(relPath, fs.readFileSync(absFile, 'utf8'));
  }
  return { files, digest: snapshotDigest(files), source: dir };
}

export function loadSnapshotFromGitRef(ref, cwd = process.cwd()) {
  const list = runGit(['ls-tree', '-r', '--name-only', ref], cwd);
  const files = new Map();
  for (const rel of list.split(/\r?\n/).filter(Boolean)) {
    if (rel.split('/').some((seg) => SKIP_DIRS.has(seg))) continue;
    const content = runGit(['show', `${ref}:${rel}`], cwd);
    files.set(rel, content);
  }
  return { files, digest: snapshotDigest(files), source: `${ref}@git` };
}

export function loadSnapshot(source, { cwd = process.cwd() } = {}) {
  if (!source) throw new Error('snapshot source is required');
  if (fs.existsSync(source) && fs.statSync(source).isDirectory()) {
    return loadSnapshotFromDir(source);
  }
  return loadSnapshotFromGitRef(source, cwd);
}

export function writeSnapshot(files, dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [rel, content] of files) {
    const abs = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
}

export function listFiles(files, predicate) {
  return [...files.keys()]
    .filter((file) => Boolean(predicate(file)))
    .sort((a, b) => a.localeCompare(b));
}

export function lineAt(text, lineNumber) {
  const lines = text.split('\n');
  return lines[lineNumber - 1] ?? '';
}
