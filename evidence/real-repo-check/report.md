# Real-repo check — settleflow-stellar

Provenance (absolute local paths redacted; all paths repo-relative):

- **Repo checked:** [settleflow-stellar](https://github.com/Skylord1222A/settleflow-stellar) — read-only local clone; never edited, no planted change, nothing pushed.
- **Previous release:** `97fa0341aaf5769bda6a2a8133df6618dfeaf90d` (`97fa034`, "Scaffold: dashboard, matching engine, Horizon watcher, reports, Soroban contract scaffold, tests")
- **Proposed release:** `c8069c5f091c6f35154a694dc43cf5ac50e3ca71` (`c8069c5`, "Add 100 new hard tests covering every part; fix strict date/seed/report/path bugs; total 141/141")
- **Commit selection:** the 9-commit history contains no removal/rename pair for the four checks (no SQL migrations; no removed routes or response fields; no removed/renamed env vars; no removed flags — `.env.example` and `server/config.js` only ever gained lines across the whole history), so the **earliest vs latest** pair was used, per the fallback rule.
- **Command** (run with the working directory inside the settleflow-stellar clone, because git refs resolve against the working directory; run artifacts were redirected into this repo's gitignored `runs/`):

  ```
  node <rollbackready-night-crew>/src/cli.js check --repo settleflow-stellar \
    --commit c8069c5f091c6f35154a694dc43cf5ac50e3ca71 \
    --previous 97fa034 --proposed c8069c5 \
    --run-dir runs/real-repo-check-settleflow-stellar
  ```

- **Verdict:** `BLOCKED` — **DO NOT DEPLOY** (Rollback Confidence Score 60/100)
- **Finding (1):** `NODE_ENV` is read at `server/config.js:52` but never declared in `.env.example` — an honest env-drift catch on a real repo, not a planted change.
- **Run artifacts:** `runs/real-repo-check-settleflow-stellar/` (gitignored: `run.log`, `ledger.json`, `report.md`, `report.json`)
- **Date:** 2026-12-22

---

Morning report produced by the check (unmodified except the two run-log/ledger paths in the footer, which are shown relative to this repo instead of relative to the check's working directory):

# RollbackReady — Night Crew — Morning Report

> **VERDICT: DO NOT DEPLOY** (`BLOCKED`)

Rollback Reality Check — compare previous release vs proposed release.
Can the old version still run after the new version changes the environment?

- Repo: `settleflow-stellar`
- Commit: `c8069c5f091c6f35154a694dc43cf5ac50e3ca71`
- Run: `real-repo-check-settleflow-stellar`
- One line: Know if you can undo tonight's deploy before 3am.

SAFE means checks passed, not a guarantee. Missing evidence is never safe.

## Rollback Confidence Score

**60 / 100**

- Formula: `clamp(100 - 40*BLOCKED - 15*REVIEW - 10*missing-evidence-checks - 10*quarantined-fixes, 0, 100)`
- This run: `clamp(100 - 40*1 - 15*0 - 10*0 - 10*0, 0, 100) = 60`
  - base: +100
  - BLOCKED findings (1 x -40): -40
  - REVIEW findings (0 x -15): +0
  - checks with missing evidence (0 x -10): +0
  - quarantined/rolled-back fixes (0 x -10): +0

## 3 buckets

- **Fixed** (verified draft patches, never auto-merged): 0
- **Blocked** (never auto-fixed; human approval + expand-and-contract): 1
- **Needs Human**: 0

## Fixed

_None._

## Blocked

### [BLOCKED] Env drift: NODE_ENV used in code but missing from .env.example
- id: `env:NODE_ENV` (check: env)

EVIDENCE
- file+line: server/config.js:52
- snippet: `isTest: process.env.NODE_ENV === 'test',`
- what changed: Proposed code reads `NODE_ENV` at server/config.js:52 but .env.example does not declare it (the previous release did not declare it either).
- what still depends on it:
  - server/config.js:52 isTest: process.env.NODE_ENV === 'test',
- why rollback fails at 3am: No release declares `NODE_ENV` in .env.example, so the environment contract is unknown; at 3am a rollback cannot be verified to boot with the right config — the process starts with undefined config and fails at boot.
- Tirion patch: none — BLOCKED findings are never auto-fixed. Human approval + expand-and-contract plan: Human approval required: add NODE_ENV to .env.example with the production contract or remove the read; human review required.
- tests: not_run
- Sonar gate: not_run


## Needs Human

_None._

---
## Shift proof

- Start: 2026-12-22T00:53:35.236Z
- End: 2026-12-22T00:53:37.623Z
- Duration: 2.4 s
- Cycles: 1 / 1 planned
- Resumes: 0
- Checks: migration, env, api, flag (4 deterministic checks; duplicates removed: 0)
- Findings: 1 after deduplication
- Redactions: 0 secret-like value(s) redacted before logs, checkpoints and report
- SonarQube gate: not configured — unverified (unconfigured, unmodified gate, read-only)
- Run log: `runs/real-repo-check-settleflow-stellar/run.log`
- Checkpoint ledger: `runs/real-repo-check-settleflow-stellar/ledger.json`
