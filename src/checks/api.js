import { makeFinding } from '../core/findings.js';
import { collapse, findReferences, isCodePath, isTestPath, lineOfIndex } from '../core/text.js';

const ROUTE_RE = /(?:router|app)\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/gi;

function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let current = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      current += ch;
      if (ch === quote && text[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '{' || ch === '[' || ch === '(') depth += 1;
    if (ch === '}' || ch === ']' || ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

export function parseRoutes(files) {
  const routes = new Map();
  for (const [file, content] of files) {
    if (!isCodePath(file) || isTestPath(file)) continue;
    const matches = [];
    ROUTE_RE.lastIndex = 0;
    let m;
    while ((m = ROUTE_RE.exec(content)) !== null) {
      matches.push({ method: m[1].toUpperCase(), routePath: m[2], index: m.index });
    }
    for (let i = 0; i < matches.length; i += 1) {
      const start = matches[i].index;
      const end = i + 1 < matches.length ? matches[i + 1].index : content.length;
      const block = content.slice(start, end);
      const line = lineOfIndex(content, start);
      const fields = new Map();
      let responseLine = null;
      const jsonRe = /\.json\(\s*\{([\s\S]*?)\}\s*\)/g;
      let jm;
      while ((jm = jsonRe.exec(block)) !== null) {
        const callLine = lineOfIndex(content, start + jm.index);
        if (responseLine === null) responseLine = callLine;
        for (const entry of splitTopLevel(jm[1])) {
          const t = entry.trim();
          if (!t) continue;
          const km = /^([A-Za-z_$][\w$]*)\s*(?::\s*([\s\S]+))?$/.exec(t);
          if (!km) continue;
          fields.set(km[1], { expr: (km[2] ?? km[1]).trim(), line: callLine });
        }
      }
      const key = `${matches[i].method} ${matches[i].routePath}`;
      routes.set(key, {
        key,
        method: matches[i].method,
        path: matches[i].routePath,
        file,
        line,
        responseLine: responseLine ?? line,
        fields,
      });
    }
  }
  return routes;
}

export function runApiCheck({ previous, proposed }) {
  const candidates = [];
  const notes = [];
  const prevRoutes = parseRoutes(previous.files);
  const nextRoutes = parseRoutes(proposed.files);
  notes.push(`api: ${prevRoutes.size} route(s) in previous release, ${nextRoutes.size} in proposed release`);

  for (const [key, prevRoute] of prevRoutes) {
    if (nextRoutes.has(key)) continue;
    const prefix = prevRoute.path.split('/:')[0];
    const refsExact = findReferences(previous.files, prevRoute.path, { excludePath: prevRoute.file });
    const refsPrefix = prefix && prefix !== prevRoute.path ? findReferences(previous.files, prefix, { excludePath: prevRoute.file }) : [];
    const refs = [...new Set([...refsExact, ...refsPrefix])].slice(0, 8);
    const prevLineText = (previous.files.get(prevRoute.file) ?? '').split('\n')[prevRoute.line - 1] ?? '';
    candidates.push(
      makeFinding({
        id: `api:${key}:route_removed`,
        check: 'api',
        verdict: 'BLOCKED',
        title: `API break: route removed — ${key}`,
        file: prevRoute.file,
        line: prevRoute.line,
        snippet: collapse(prevLineText),
        whatChanged: `Route \`${key}\` exists in the previous release (${prevRoute.file}:${prevRoute.line}) and is absent from the proposed release.`,
        stillDependsOn:
          refs.length > 0 ? refs : [`no direct caller found in the previous snapshot — external or cached clients may still call ${key}`],
        whyRollbackFailsAt3am: `Callers that still use ${key} get a 404 once the new release is live. Rolling the service back restores the route, but callers already switched to the new contract — or cached client bundles — stay broken; at 3am there is no safe forward fix without a contract plan. Human decision required.`,
        humanPlan: `Human approval required — BLOCKED findings are never auto-fixed. Expand-and-contract: (1) expand: keep ${key} live and deprecated while adding the replacement; (2) migrate callers and monitor usage; (3) contract: remove the old route only in a later release after callers moved and the previous version is out of the rollback window.`,
        meta: { kind: 'route_removed', method: prevRoute.method, routePath: prevRoute.path },
      }),
    );
  }

  for (const [key, nextRoute] of nextRoutes) {
    const prevRoute = prevRoutes.get(key);
    if (!prevRoute) continue;
    for (const [field, prevField] of prevRoute.fields) {
      if (nextRoute.fields.has(field)) continue;
      const refs = findReferences(previous.files, field, { excludePath: nextRoute.file }).filter(
        (r) => !r.startsWith(`${prevRoute.file}:`),
      );
      const nextLineText = (proposed.files.get(nextRoute.file) ?? '').split('\n')[nextRoute.responseLine - 1] ?? '';
      candidates.push(
        makeFinding({
          id: `api:${key}:field:${field}`,
          check: 'api',
          verdict: 'REVIEW',
          title: `API break: response field removed — ${key} → ${field}`,
          file: nextRoute.file,
          line: nextRoute.responseLine,
          snippet: collapse(nextLineText),
          whatChanged: `Response field \`${field}\` of ${key} (previously \`${field}: ${prevField.expr}\`) was removed in the proposed release.`,
          stillDependsOn:
            refs.length > 0 ? refs : [`no direct reader found in the previous snapshot — external clients may still read \`${field}\` from ${key}`],
          whyRollbackFailsAt3am: `Consumers of ${key} still read \`${field}\`. The new release stops returning it, so they break immediately; rolling the service back restores the field, but the API contract change cannot be undone for consumers that already adapted — and without a contract plan the 3am fix is guesswork.`,
          humanPlan: `Keep returning \`${field}\` (additive compatibility) until consumers migrate, then remove it in a later release; human approval required if no safe draft fix exists.`,
          meta: {
            kind: 'field_removed',
            method: nextRoute.method,
            routePath: nextRoute.path,
            field,
            previousExpr: prevField.expr,
            responseFile: nextRoute.file,
            responseLine: nextRoute.responseLine,
          },
        }),
      );
    }
  }

  return { check: 'api', candidates, insufficientEvidence: [], notes };
}
