import { createHash } from 'node:crypto';

export function sha256(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex');
}

export function shortHash(text, length = 12) {
  return sha256(text).slice(0, length);
}

export function snapshotDigest(files) {
  const entries = [...files.entries()].sort(([a], [b]) => a.localeCompare(b));
  return sha256(entries.map(([p, c]) => `${p}\u0000${c}`).join('\u0000'));
}

export function nowIso() {
  return new Date().toISOString();
}

export function timestampSlug(date = new Date()) {
  return date.toISOString().replace(/[-:.]/g, '');
}
