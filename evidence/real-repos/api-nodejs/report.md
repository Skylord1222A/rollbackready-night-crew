# Real-repo check — api-nodejs (ViniciusSavianDeArruda/API-node.js)

Provenance (absolute local paths redacted; all paths repo-relative):

- **Repo checked:** [ViniciusSavianDeArruda/API-node.js](https://github.com/ViniciusSavianDeArruda/API-node.js) — someone else's public repo; read-only local clone in a temp directory outside this repo; nothing edited, no PRs, no pushes, no planted changes.
- **Why it qualifies (selection criteria, verified on the clone):** small public Node.js repo (26 tracked files, MIT LICENSE, `.env.example` present, Express HTTP routes in `routes/auth.route.js` and `routes/user.route.js`), pushed to GitHub on 2026-08-27 — within the last 12 months.
- **Default branch:** `main`
- **Previous release (earliest commit on main):** `ee08ac92e713e3e631991351dd32488495af099f`
- **Proposed release (latest commit on main):** `9a4b8a942b2d186fafde165c41e9dc146d268bcc` (2026-08-27, "Update README.md")
- **Commit selection:** earliest vs latest default-branch commit.
- **Command** (run with the working directory inside the read-only API-node.js clone, because git refs resolve against the working directory; run artifacts redirected into this repo's gitignored `runs/`):

  ```
  node <rollbackready-night-crew>/src/cli.js check --repo api-nodejs \
    --commit 9a4b8a942b2d186fafde165c41e9dc146d268bcc \
    --previous ee08ac92e713e3e631991351dd32488495af099f --proposed 9a4b8a942b2d186fafde165c41e9dc146d268bcc \
    --run-dir runs/real-repos/api-nodejs
  ```

- **Verdict:** `SAFE` — **SAFE TO DEPLOY** (Rollback Confidence Score 100/100)
- **Findings:** 0 (no BLOCKED, no REVIEW). All 4 deterministic checks ran (migration, env, api, flag); 0 checks with missing evidence.
- **Top findings:** none — honest SAFE result published as-is.
- **Run artifacts:** `runs/real-repos/api-nodejs/` (gitignored: `run.log`, `ledger.json`, `report.md`, `report.json`)
- **Date:** 2026-12-22
- **Credit:** [ViniciusSavianDeArruda/API-node.js](https://github.com/ViniciusSavianDeArruda/API-node.js) — used read-only for rollback-risk evaluation. This file and the check output are the only artifacts produced; the upstream repo was never modified.
