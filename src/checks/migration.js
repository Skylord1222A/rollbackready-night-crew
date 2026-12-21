import { makeFinding } from '../core/findings.js';
import { collapse, findReferences, lineOfIndex } from '../core/text.js';

const MIGRATION_RE = /(^|\/)migrations\/.+\.sql$/i;

export function migrationFiles(files) {
  return [...files.keys()].filter((p) => MIGRATION_RE.test(p)).sort((a, b) => a.localeCompare(b));
}

function stripComments(sql) {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    if (sql[i] === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }
    if (sql[i] === '/' && sql[i + 1] === '*') {
      out += '  ';
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) {
        out += sql[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < sql.length) {
        out += '  ';
        i += 2;
      }
      continue;
    }
    out += sql[i];
    i += 1;
  }
  return out;
}

function splitStatements(text) {
  const stmts = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === ';') {
      const sql = text.slice(start, i);
      if (sql.trim()) stmts.push({ sql, start });
      start = i + 1;
    }
  }
  const tail = text.slice(start);
  if (tail.trim()) stmts.push({ sql: tail, start });
  return stmts;
}

function cleanIdent(raw) {
  return String(raw ?? '').replace(/[`"[\]]/g, '').trim();
}

function shortName(raw) {
  const ident = cleanIdent(raw);
  const parts = ident.split('.');
  return parts[parts.length - 1];
}

const DDL_KEYWORDS = /^(constraint|index|default|primary|foreign|unique|check|key)$/i;

const PATTERNS = [
  { kind: 'rename_column', re: /\bALTER\s+TABLE\s+([`"\w.]+)\s+RENAME\s+COLUMN\s+([`"\w.]+)\s+TO\s+([`"\w.]+)/i },
  { kind: 'rename_table', re: /\bALTER\s+TABLE\s+([`"\w.]+)\s+RENAME\s+TO\s+([`"\w.]+)/i },
  { kind: 'rename_table', re: /\bRENAME\s+TABLE\s+([`"\w.]+)\s+TO\s+([`"\w.]+)/i },
  { kind: 'drop_table', re: /\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([`"\w.]+)/i },
  {
    kind: 'drop_column',
    re: /\bALTER\s+TABLE\s+([`"\w.]+)\s+DROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?([`"\w.]+)/i,
    accept: (m) => !DDL_KEYWORDS.test(cleanIdent(m[2])),
  },
  {
    kind: 'not_null_without_default',
    re: /\bALTER\s+TABLE\s+([`"\w.]+)\s+ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([`"\w.]+)/i,
    accept: (_m, sql) => /\bNOT\s+NULL\b/i.test(sql) && !/\bDEFAULT\b/i.test(sql),
  },
  {
    kind: 'not_null_without_default',
    re: /\bALTER\s+TABLE\s+([`"\w.]+)\s+ALTER\s+(?:COLUMN\s+)?([`"\w.]+)\s+SET\s+NOT\s+NULL\b/i,
  },
];

const HUMAN_PLAN_BASE =
  'Human approval required — BLOCKED findings are never auto-fixed. Expand-and-contract: (1) expand: add the new structure alongside the old one; (2) dual-write/backfill and verify; (3) move reads to the new shape; (4) contract (drop/rename) only in a later release after the previous version is out of the rollback window.';

function describe(kind, file, line, table, col, next) {
  switch (kind) {
    case 'drop_table':
      return {
        title: `Irreversible migration: DROP TABLE ${table}`,
        whatChanged: `Migration ${file}:${line} drops table \`${table}\` in the proposed release.`,
        whyRollbackFailsAt3am: `The previous release still reads/writes \`${table}\`. Once the new migration drops the table, rolling the code back cannot bring the table or its rows back — recovery needs a backup restore, not a 3am rollback.`,
      };
    case 'drop_column':
      return {
        title: `Irreversible migration: DROP COLUMN ${table}.${col}`,
        whatChanged: `Migration ${file}:${line} drops column \`${table}.${col}\` in the proposed release.`,
        whyRollbackFailsAt3am: `The previous release still reads/writes \`${col}\`. Once the new migration drops the column, rolling the code back cannot restore the column or its data — recovery needs a backup restore, not a 3am rollback.`,
      };
    case 'rename_column':
      return {
        title: `Irreversible migration: RENAME COLUMN ${table}.${col} → ${next}`,
        whatChanged: `Migration ${file}:${line} renames column \`${table}.${col}\` to \`${next}\` in the proposed release.`,
        whyRollbackFailsAt3am: `The previous release still queries \`${col}\`. After the rename it fails; rolling the code back does not rename the column back, and a second forward migration is needed at 3am.`,
      };
    case 'rename_table':
      return {
        title: `Irreversible migration: RENAME TABLE ${table} → ${next}`,
        whatChanged: `Migration ${file}:${line} renames table \`${table}\` to \`${next}\` in the proposed release.`,
        whyRollbackFailsAt3am: `The previous release still queries \`${table}\`. After the rename it fails; rolling the code back does not rename the table back, and a second forward migration is needed at 3am.`,
      };
    default:
      return {
        title: `Irreversible migration: NOT NULL without DEFAULT on ${table}.${col}`,
        whatChanged: `Migration ${file}:${line} adds or sets NOT NULL on \`${table}.${col}\` without a DEFAULT.`,
        whyRollbackFailsAt3am: `The previous release inserts rows without \`${col}\`. Once the NOT NULL constraint is live, rolling the code back makes old inserts fail; relaxing the constraint needs another migration at 3am.`,
      };
  }
}

export function runMigrationCheck({ previous, proposed }) {
  const prevFiles = migrationFiles(previous.files);
  const nextFiles = migrationFiles(proposed.files);
  const candidates = [];
  const insufficientEvidence = [];
  const notes = [];

  if (prevFiles.length > 0 && nextFiles.length === 0) {
    insufficientEvidence.push({
      check: 'migration',
      reason: `previous release has ${prevFiles.length} migration file(s) but the proposed release has none`,
    });
    return { check: 'migration', candidates, insufficientEvidence, notes };
  }
  notes.push(`migration: scanned ${nextFiles.length} migration file(s)`);

  for (const file of nextFiles) {
    const nextContent = proposed.files.get(file);
    const prevContent = previous.files.get(file);
    if (prevContent === nextContent) continue; // unchanged migration already applied earlier
    const lines = nextContent.split('\n');
    for (const stmt of splitStatements(nextContent)) {
      const sql = stripComments(stmt.sql);
      for (const pattern of PATTERNS) {
        const m = pattern.re.exec(sql);
        if (!m) continue;
        if (pattern.accept && !pattern.accept(m, sql)) continue;
        const absIndex = stmt.start + m.index;
        const line = lineOfIndex(nextContent, absIndex);
        const table = cleanIdent(m[1]);
        const col = pattern.kind === 'drop_table' || pattern.kind === 'rename_table' ? '' : cleanIdent(m[2]);
        const next = pattern.kind === 'rename_column' ? cleanIdent(m[3]) : pattern.kind === 'rename_table' ? cleanIdent(m[2]) : '';
        const dependTerm = pattern.kind === 'drop_table' || pattern.kind === 'rename_table' ? shortName(table) : shortName(col);
        const refs = findReferences(previous.files, dependTerm, { excludePath: file });
        const stillDependsOn = refs.length > 0
          ? refs
          : [`no direct reference found in the previous snapshot — external queries or data may still depend on \`${dependTerm}\``];
        const text = describe(pattern.kind, file, line, table, col, next);
        candidates.push(
          makeFinding({
            id: `migration:${file}:${line}:${pattern.kind}`,
            check: 'migration',
            verdict: 'BLOCKED',
            title: text.title,
            file,
            line,
            snippet: collapse(lines[line - 1] ?? stmt.sql),
            whatChanged: text.whatChanged,
            stillDependsOn,
            whyRollbackFailsAt3am: text.whyRollbackFailsAt3am,
            humanPlan: HUMAN_PLAN_BASE,
            meta: { kind: pattern.kind, table, column: col, newName: next },
          }),
        );
        break; // one finding per statement
      }
    }
  }

  return { check: 'migration', candidates, insufficientEvidence, notes };
}
