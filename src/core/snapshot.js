import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { snapshotDigest } from './hash.js';

const SKIP_DIRS = new Set(['node_modules', '.git', 'runs', 'dist', 'coverage', '.cache']);
const MAX_FILE_BYTES = 512 * 1024;

export function loadSnapshotFromDir(dir) {
  const files = new Map();
  const walk = (abs, rel) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(path.join(abs, entry.name), rel ? `${rel}/${entry.name}` : entry.name);
      } else if (entry.isFile()) {
        const absFile = path.join(abs, entry.name);
        const stat = fs.statSync(absFile);
        if (stat.size > MAX_FILE_BYTES) continue;
        const relPath = rel ? `${rel}/${entry.name}` : entry.name;
        files.set(relPath, fs.readFileSync(absFile, 'utf8'));
      }
    }
  };
  walk(dir, '');
  return { files, digest: snapshotDigest(files), source: dir };
}

export function loadSnapshotFromGitRef(ref, cwd = process.cwd()) {
  const list = execFileSync('git', ['ls-tree', '-r', '--name-only', ref], { cwd, encoding: 'utf8' });
  const files = new Map();
  for (const rel of list.split(/\r?\n/).filter(Boolean)) {
    if (rel.split('/').some((seg) => SKIP_DIRS.has(seg))) continue;
    const content = execFileSync('git', ['show', `${ref}:${rel}`], { cwd, encoding: 'utf8' });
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
  return [...files.keys()].filter(predicate).sort((a, b) => a.localeCompare(b));
}

export function lineAt(text, lineNumber) {
  const lines = text.split('\n');
  return lines[lineNumber - 1] ?? '';
}
