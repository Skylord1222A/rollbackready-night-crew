export function escapeRe(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function lineOfIndex(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

export function collapse(text, max = 160) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

export function isTestPath(relPath) {
  return /(^|\/)(test|tests|__tests__)\//.test(relPath) || /\.(test|spec)\.[cm]?[jt]s$/.test(relPath);
}

export function isCodePath(relPath) {
  return /\.(?:[cm]?js|jsx|ts|tsx)$/.test(relPath);
}

export function findReferences(files, term, { excludePath = null, excludeMigrations = true, max = 8 } = {}) {
  if (!term) return [];
  const lead = /^\w/.test(term) ? '\\b' : '';
  const trail = /\w$/.test(term) ? '\\b' : '';
  const re = new RegExp(`${lead}${escapeRe(term)}${trail}`, 'i');
  const refs = [];
  for (const [file, content] of files) {
    if (file === excludePath) continue;
    if (excludeMigrations && /(^|\/)migrations\/.+\.sql$/i.test(file)) continue;
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (re.test(lines[i])) refs.push(`${file}:${i + 1} ${collapse(lines[i], 120)}`);
      if (refs.length >= max) return refs;
    }
  }
  return refs;
}
