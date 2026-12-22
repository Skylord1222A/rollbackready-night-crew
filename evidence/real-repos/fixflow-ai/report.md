# Real-repo check — fixflow-ai

Provenance (absolute local paths redacted; all paths repo-relative):

- **Repo checked:** [fixflow-ai](https://github.com/Skylord1222A/fixflow-ai) — read-only local clone (own repo); nothing edited, nothing pushed, no planted changes.
- **Default branch:** `main`
- **Previous release (earliest commit on main):** `b68572052879c6cc3d33a4ede021927ec60c8d6a`
- **Proposed release (latest commit on main):** `c019ceff2a17a4ad1bb23adabecb2371b21579a3` (2026-12-19, "Simplify first screen for quick judge testing")
- **Commit selection:** earliest vs latest default-branch commit.
- **Command** (run with the working directory inside the read-only fixflow-ai clone, because git refs resolve against the working directory; run artifacts redirected into this repo's gitignored `runs/`):

  ```
  node <rollbackready-night-crew>/src/cli.js check --repo fixflow-ai \
    --commit c019ceff2a17a4ad1bb23adabecb2371b21579a3 \
    --previous b68572052879c6cc3d33a4ede021927ec60c8d6a --proposed c019ceff2a17a4ad1bb23adabecb2371b21579a3 \
    --run-dir runs/real-repos/fixflow-ai
  ```

- **Verdict:** `SAFE` — **SAFE TO DEPLOY** (Rollback Confidence Score 100/100)
- **Findings:** 0 (no BLOCKED, no REVIEW). All 4 deterministic checks ran (migration, env, api, flag); 0 checks with missing evidence; `.env.example` present; 0 env variables read in proposed code.
- **Top findings:** none — honest SAFE result published as-is.
- **Run artifacts:** `runs/real-repos/fixflow-ai/` (gitignored: `run.log`, `ledger.json`, `report.md`, `report.json`)
- **Date:** 2026-12-22
- **Credit:** [Skylord1222A/fixflow-ai](https://github.com/Skylord1222A/fixflow-ai)

---

Morning report produced by the check (unmodified; run-log/ledger paths shown relative to this repo):

# RollbackReady — Night Crew — Morning Report

> **VERDICT: SAFE TO DEPLOY** (`SAFE`)

- Repo: `fixflow-ai`
- Commit: `c019ceff2a17a4ad1bb23adabecb2371b21579a3`
- Run: `real-repos/fixflow-ai`

## Rollback Confidence Score

**100 / 100** — `clamp(100 - 40*0 - 15*0 - 10*0 - 10*0, 0, 100) = 100`

## 3 buckets

- **Fixed** (verified draft patches, never auto-merged): 0
- **Blocked** (never auto-fixed; human approval + expand-and-contract): 0
- **Needs Human**: 0

---

## Shift proof

- Duration: 0.2 s
- Cycles: 1 / 1 planned
- Resumes: 0
- Checks: migration, env, api, flag (4 deterministic checks; duplicates removed: 0)
- Findings: 0 after deduplication
- SonarQube gate: not configured — unverified (unconfigured, unmodified gate, read-only)
- Run log: `runs/real-repos/fixflow-ai/run.log`
- Checkpoint ledger: `runs/real-repos/fixflow-ai/ledger.json`
