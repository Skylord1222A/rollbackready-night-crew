# Real-repo check — hackathon-starter

Provenance (absolute local paths redacted; all paths repo-relative):

- **Repo checked:** [sahat/hackathon-starter](https://github.com/sahat/hackathon-starter) — someone else's public repo; read-only local clone in a temp directory outside this repo; nothing edited, no PRs, no pushes, no planted changes.
- **Why it qualifies (selection criteria, verified on the clone):** small public Node.js repo (166 tracked files, MIT LICENSE, `.env.example` present, Express HTTP routes in `app.js`/controllers), pushed to GitHub on 2026-12-17 — within the last 12 months.
- **Default branch:** `master`
- **Previous release (earliest commit on master):** `7a80dfe1684664cefd2923bdbb329dcb9a48dc4f`
- **Proposed release (latest commit on master):** `45829bbb98dfd3468163cecfcac7712d79a447a5` (2026-12-17, "chore: fix mongodb package.json override")
- **Commit selection:** earliest vs latest default-branch commit (3,187 commits between).
- **Command** (run with the working directory inside the read-only hackathon-starter clone, because git refs resolve against the working directory; run artifacts redirected into this repo's gitignored `runs/`):

  ```
  node <rollbackready-night-crew>/src/cli.js check --repo hackathon-starter \
    --commit 45829bbb98dfd3468163cecfcac7712d79a447a5 \
    --previous 7a80dfe1684664cefd2923bdbb329dcb9a48dc4f --proposed 45829bbb98dfd3468163cecfcac7712d79a447a5 \
    --run-dir runs/real-repos/hackathon-starter
  ```

- **Verdict:** `BLOCKED` — **DO NOT DEPLOY** (Rollback Confidence Score 0/100: `clamp(100 - 40*4 - 15*3 - 10*0 - 10*0, 0, 100) = 0`)
- **Findings: 7 (4 BLOCKED, 3 REVIEW)** — all genuine env-drift catches on the real repo, not planted. All 4 deterministic checks ran (migration, env, api, flag); 0 checks with missing evidence; 1 duplicate removed.

Top findings (file + line):

| Verdict | Finding | File:line |
|---------|---------|-----------|
| BLOCKED | `NODE_ENV` read in code, missing from `.env.example` | `app.js:425` |
| BLOCKED | `RATE_LIMIT_GLOBAL` missing from `.env.example` | `app.js:42` |
| BLOCKED | `RATE_LIMIT_STRICT` missing from `.env.example` | `app.js:43` |
| BLOCKED | `RATE_LIMIT_LOGIN` missing from `.env.example` | `app.js:44` |
| REVIEW | `OPENSHIFT_NODEJS_IP` missing from `.env.example` | `app.js:130` |
| REVIEW | `OPENSHIFT_NODEJS_PORT` missing from `.env.example` | `app.js:131` |
| REVIEW | `PORT` missing from `.env.example` | `app.js:131` |

- **Run artifacts:** `runs/real-repos/hackathon-starter/` (gitignored: `run.log`, `ledger.json`, `report.md`, `report.json`)
- **Date:** 2026-12-22
- **Credit:** [sahat/hackathon-starter](https://github.com/sahat/hackathon-starter) by [Sahat Yalkabov](https://github.com/sahat) — used read-only for rollback-risk evaluation. This file and the check output are the only artifacts produced; the upstream repo was never modified.
