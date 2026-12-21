import { nowIso } from './hash.js';

// The Verifier queries the SonarQube quality gate read-only. The gate is never
// modified or reconfigured by RollbackReady ("unmodified SonarQube gate").
function trimTrailingSlashes(value) {
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') end -= 1;
  return value.slice(0, end);
}

export function createSonarGate(env = process.env) {
  const host = trimTrailingSlashes(String(env.SONAR_HOST_URL || ''));
  const token = String(env.SONAR_TOKEN || '');
  const projectKey = String(env.SONAR_PROJECT_KEY || '');

  if (!host || !token || !projectKey) {
    return {
      mode: 'unconfigured',
      link: null,
      async check() {
        return {
          status: 'not_run',
          reason: 'SONAR_HOST_URL / SONAR_TOKEN / SONAR_PROJECT_KEY not configured — gate not queried',
          at: nowIso(),
        };
      },
    };
  }

  return {
    mode: 'http',
    link: `${host}/dashboard?id=${encodeURIComponent(projectKey)}`,
    async check() {
      try {
        const url = `${host}/api/qualitygates/project_status?projectKey=${encodeURIComponent(projectKey)}`;
        const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) {
          return { status: 'not_run', reason: `SonarQube API returned HTTP ${res.status}`, at: nowIso() };
        }
        const body = await res.json();
        const gate = body?.projectStatus?.status;
        if (gate === 'OK') {
          return { status: 'passed', reason: 'SonarQube quality gate OK (unmodified)', at: nowIso() };
        }
        if (gate === 'ERROR') {
          return { status: 'failed', reason: 'SonarQube quality gate ERROR (unmodified)', at: nowIso() };
        }
        return { status: 'not_run', reason: `SonarQube gate returned ${gate ?? 'unknown'}`, at: nowIso() };
      } catch (err) {
        return { status: 'not_run', reason: `SonarQube request failed: ${err.message}`, at: nowIso() };
      }
    },
  };
}

// Deterministic gate used by the seeded tests (no network, no credentials).
export function createStubSonarGate({ status = 'passed', reason, link = 'stub://sonarqube/quality-gate' } = {}) {
  return {
    mode: 'stub',
    link,
    async check() {
      return { status, reason: reason ?? `stub SonarQube gate: ${status}`, at: nowIso() };
    },
  };
}
