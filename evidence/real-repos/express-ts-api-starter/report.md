# Real-repo check — express-ts-api-starter

Provenance (absolute local paths redacted; all paths repo-relative):

- **Repo checked:** [nikhilpktcr/express-ts-api-starter](https://github.com/nikhilpktcr/express-ts-api-starter) — someone else's public repo; read-only local clone in a temp directory outside this repo; nothing edited, no PRs, no pushes, no planted changes.
- **Why it qualifies (selection criteria, verified on the clone):** small public Node.js repo (46 tracked files, MIT LICENSE, `.env.example` present, Express HTTP routes in `src/routes/usersRoute.ts`), pushed to GitHub on 2026-02-03 — within the last 12 months.
- **Default branch:** `main`
- **Previous release (earliest commit on main):** `1ace620da73f463072b5c5e2084c08fe87481dea`
- **Proposed release (latest commit on main):** `72ff9c8734469358894082143d61558b83a722c0` (2026-02-03, "fix: cli functional")
- **Commit selection:** earliest vs latest default-branch commit.
- **Command** (run with the working directory inside the read-only express-ts-api-starter clone, because git refs resolve against the working directory; run artifacts redirected into this repo's gitignored `runs/`):

  ```
  node <rollbackready-night-crew>/src/cli.js check --repo express-ts-api-starter \
    --commit 72ff9c8734469358894082143d61558b83a722c0 \
    --previous 1ace620da73f463072b5c5e2084c08fe87481dea --proposed 72ff9c8734469358894082143d61558b83a722c0 \
    --run-dir runs/real-repos/express-ts-api-starter
  ```

- **Verdict:** `SAFE` — **SAFE TO DEPLOY** (Rollback Confidence Score 100/100)
- **Findings:** 0 (no BLOCKED, no REVIEW). All 4 deterministic checks ran (migration, env, api, flag); 0 checks with missing evidence.
- **Top findings:** none — honest SAFE result published as-is.
- **Run artifacts:** `runs/real-repos/express-ts-api-starter/` (gitignored: `run.log`, `ledger.json`, `report.md`, `report.json`)
- **Date:** 2026-12-22
- **Credit:** [nikhilpktcr/express-ts-api-starter](https://github.com/nikhilpktcr/express-ts-api-starter) — used read-only for rollback-risk evaluation. This file and the check output are the only artifacts produced; the upstream repo was never modified.
