# RollbackReady — Night Crew

**Know if you can undo tonight's deploy before 3am.**

> Verdict first, everywhere: **SAFE / REVIEW / BLOCKED**
>
> **Rollback Reality Check** — compare the previous release vs the proposed release. Can the old version still run after the new version changes the environment?
>
> SAFE means the deterministic checks passed — it is not a guarantee. Missing evidence is never safe.

Built for **WeMakeDevs Night Shift**.

**License:** MIT — see [LICENSE](LICENSE).

---

## Judge in 30 seconds

Four clicks, nothing to install:

1. **Demo (3 minutes):** https://youtu.be/oO_dGSBuxtI
2. **Morning report** from the genuine 6h night shift: [`evidence/night-shift-run/report.md`](evidence/night-shift-run/report.md)
3. **Sonar gate** (SonarCloud — rechecked GREEN on 2026-12-22 via the read-only API): https://sonarcloud.io/project/overview?id=Skylord1222A_rollbackready-night-crew
4. **6h run record** (machine-readable shift proof — duration, cycles, resumes): [`evidence/night-shift-run/report.json`](evidence/night-shift-run/report.json) — the raw run log path is recorded in the report's shift-proof footer (gitignored `runs/` directory)

---

## How Tirion and Omega were used

- **Tirion was the main build tool** for this repo — the [demo](https://youtu.be/oO_dGSBuxtI) shows it building the project and fixing the Sonar gate findings during development.
- **At runtime, "Tirion" is a deterministic in-process module**, `src/core/tirion.js`: it drafts patch files from the finding evidence. **No `tirion` CLI is called at runtime** — an unattended 6h night shift cannot depend on an interactive agent being available at 3am. The only child processes the runtime spawns are `git` and `node --test`.
- **BLOCKED findings are never auto-fixed.** Tirion drafts fixes only for SAFE/REVIEW findings, and they stay drafts — never auto-merged, never pushed, never deployed. BLOCKED findings carry a human-approval requirement and an expand-and-contract plan instead.
- **Omega packages** provide the deterministic backbone: run/record **ids** (`@future-agi/omega-core`), **evidence scoring** (`@future-agi/omega-sdk` — completeness of the evidence block behind each finding), and **memory** (`@future-agi/omega-memory` — in-process finding/run memory with idempotent writes). No AI model decides a verdict.
- **SonarQube gates this repo** (SonarCloud, read-only quality-gate query); it also gates every drafted fix in the verifier — a patch is accepted only when tests pass **and** the unmodified Sonar gate passes.

---

## Proof — true numbers only

| # | Proof | Result | Seeded or real |
|---|-------|--------|----------------|
| 1 | Genuine 6h night shift | **360 minutes, 24/24 cycles, 0 resumes** in that run | real run (each cycle re-scans the seeded cases + a self-check of this repo) |
| 2 | Pull-plug demo | kill mid-run → restart resumes the exact step, **Resumes: 1**, zero duplicate findings | seeded (case 11; asserted end-to-end by the test suite) |
| 3 | Tests | **16/16 pass, exit code 0** (`npm test`) | seeded suite + 2 meta-tests |
| 4 | Seeded cases | 12 required cases (13 fixtures incl. the 10b Sonar variant) | seeded |
| 5 | Sonar gate | **GREEN** — rechecked 2026-12-22 via the SonarCloud API; coverage on new code **87.4%** (gate threshold 80%) | real |
| 6 | Real repos checked | **6 repos**, earliest vs latest default-branch commit; **2 of 6 had a rollback-risk finding** (2 BLOCKED, 0 REVIEW, 4 SAFE) | real |
| 7 | Developer feedback | 5 replies: **1 yes / 4 conditional-no** | real — feedback is not adoption |

---

## Real-repo proof — every verdict published, including SAFE

All checks ran read-only against real repositories (local clones in temp directories outside this repo; nothing edited, no PRs, no pushes). No findings were planted.

| Repo | Mine/other | Commits compared (earliest → latest, default branch) | Verdict | Score | Evidence |
|------|-----------|------------------------------------------------------|---------|-------|----------|
| [settleflow-stellar](https://github.com/Skylord1222A/settleflow-stellar) | mine | `97fa0341` → `c8069c5f` (main, 9 commits) | **BLOCKED** | 60/100 | [`report`](evidence/real-repo-check/report.md) |
| [fixflow-ai](https://github.com/Skylord1222A/fixflow-ai) | mine | `b6857205` → `c019ceff` (main) | SAFE | 100/100 | [`report`](evidence/real-repos/fixflow-ai/report.md) |
| [boqguard](https://github.com/Skylord1222A/boqguard) | mine | `3483028d` → `d5ccb470` (main) | SAFE | 100/100 | [`report`](evidence/real-repos/boqguard/report.md) |
| [sahat/hackathon-starter](https://github.com/sahat/hackathon-starter) | other | `7a80dfe1` → `45829bbb` (master, 3,187 commits) | **BLOCKED** | 0/100 | [`report`](evidence/real-repos/hackathon-starter/report.md) |
| [nikhilpktcr/express-ts-api-starter](https://github.com/nikhilpktcr/express-ts-api-starter) | other | `1ace620d` → `72ff9c87` (main) | SAFE | 100/100 | [`report`](evidence/real-repos/express-ts-api-starter/report.md) |
| [ViniciusSavianDeArruda/API-node.js](https://github.com/ViniciusSavianDeArruda/API-node.js) | other | `ee08ac92` → `9a4b8a94` (main) | SAFE | 100/100 | [`report`](evidence/real-repos/api-nodejs/report.md) |

Top findings, by repo (file + line in the checked repo):

- **settleflow-stellar (BLOCKED):** `NODE_ENV` read at `server/config.js:52` but never declared in `.env.example` — a genuine env-drift catch, not a planted change.
- **hackathon-starter (BLOCKED):** 7 env-drift findings — `NODE_ENV` at `app.js:425`, `RATE_LIMIT_GLOBAL` at `app.js:42`, `RATE_LIMIT_STRICT` at `app.js:43`, `RATE_LIMIT_LOGIN` at `app.js:44` (all BLOCKED), plus `OPENSHIFT_NODEJS_IP`/`OPENSHIFT_NODEJS_PORT`/`PORT` (REVIEW) — genuine catches on 12 years of real history.
- **fixflow-ai, boqguard, express-ts-api-starter, api-nodejs (SAFE):** 0 findings; all 4 checks ran with complete evidence. Published as-is.

How to read these verdicts honestly:

- **Sonar was `not_run` for the other people's repos** — they have no Sonar project configured for these runs. `not_run` is **missing evidence, never passed**: no fix could be accepted as verified for them, and the SAFE verdicts rest solely on the four deterministic checks.
- **The `NODE_ENV` BLOCKED findings are a conservative env-drift rule, not proof that boot would fail**: the variable is read in code but not declared in `.env.example`, so a rollback could hit an undeclared environment variable at boot. It is flagged BLOCKED to force a human look, not a claim of certain failure.
- **Four checks only — this is not a comprehensive rollback analysis.** The four deterministic checks (migration, env, API, flag) are intentionally narrow; anything unmodeled (backfills, webhook changes, dynamic construction, infra config) is out of scope. SAFE means those four checks passed — it is not a guarantee.

Each evidence report records the repo link, both full SHAs, verdict, score, top findings with file+line, and credit. Market line, measured only: **Checked 6 real repos read-only, earliest vs latest commit: 2 of 6 had a rollback-risk finding.**

---

## Who it is for

- **Customer:** platform / SRE and SaaS teams deploying daily.
- **Buyer:** Head of Engineering / Platform Lead.

### How it would make money (hypothesis, unvalidated)
No users and no revenue yet. Pricing to test, anchored on what the 5 developers below asked for (PR-time, read-only, under-2-minute setup, no production access):
- Free: open-source CLI, seeded + local checks, morning report. This is what exists today.
- Team — $29/repo/month: GitHub App / CI check on every PR, verdict + file-and-line evidence in the PR, BLOCKED never auto-fixed.
- Platform — $99/repo/month: multi-repo night crew, Slack morning report, audit log of verdicts and human approvals.
One prevented 3am rollback failure pays for a year: value = (incidents avoided per year) x (engineers paged x hours x loaded cost + downtime minutes x cost per minute). We claim no incident numbers yet — a pilot measures false-positive rate and verdict accuracy first.

### Distribution (next step, not built)
1. GitHub Marketplace GitHub Action (free CLI) — where the feedback devs said they would try it.
2. PR-time check as the paid wedge; overnight night crew as the platform tier.
3. Pilot: 3-5 teams, read-only on public/staging repos, 2 weeks, success = verdicts they agree with and zero BLOCKED false alarms on expand-and-contract migrations.
Nothing above is built or sold today; it is the stated next step, not a claim.

---

## What developers told us

We asked 5 developers who deploy to production whether they would leave RollbackReady running overnight, and what would stop them trusting it. Honest result: **1 yes, 4 conditional or no**.

- **Solo indie / full-stack dev — yes**, if setup is under 2 minutes (GitHub Action or webhook) and it needs no live production database password. Wants the exact migration file and line behind any verdict.
- **Senior backend engineer (startup) — conditional:** read-only trial in a PR/Slack channel first; biggest risk is false positives (a dropped column is often fine after expand-and-contract). No production env/flag access.
- **DevOps / platform engineer (fintech) — conditional:** staging or mirror repo with read-only tokens only; a SAFE verdict must never read as a guarantee.
- **Tech lead (agency) — conditional:** wants it at PR time, before merge; trust needs deterministic checks first, AI only summarising.
- **Backend dev (high-traffic SaaS) — no:** CI already blocks destructive migrations. Would try a deterministic CLI/GitHub Action at PR open with zero external storage.

What we took from this: deterministic checks with file-and-line evidence, read-only by design, no production access, SAFE is not a guarantee, and a PR-time mode is the clear next step after the overnight night crew. This is feedback from prospective users, not adoption or revenue.

---

## What it does — exactly 4 deterministic checks

No scope creep: no Kubernetes, no cloud, no Postgres simulation, no OpenAPI, no webhook scope.

| # | Check | What it detects | Typical verdict |
|---|-------|-----------------|-----------------|
| 1 | **Irreversible migration** | `DROP` / `RENAME` column or table, `NOT NULL` without a default | `BLOCKED` (destructive), `REVIEW` (tightening) |
| 2 | **Env drift** | env var used in code but missing or renamed in `.env.example` | `REVIEW` / `BLOCKED` when the old code path would break |
| 3 | **API break** | removed route or removed response field | `BLOCKED` (removed route), `REVIEW` (removed field) |
| 4 | **Flag drift** | flag removed from config, code still checks it | `REVIEW` |

Every finding carries an **evidence block**:

- file + line (and snippet)
- what changed
- what still depends on it
- why rollback fails at 3am
- Tirion patch (only if safe; draft only, never auto-merged)
- tests + Sonar status

---

## Agent loop

```
Omega Scanner (4 deterministic checks)
   └─> Risk: dedupe + SAFE / REVIEW / BLOCKED (never upgrades; missing evidence never SAFE)
         └─> Tirion: draft fixes for SAFE/REVIEW findings only
               └─> Verifier: re-run tests + unmodified SonarQube gate in a sandbox copy
                     ├─ passed  → draft patch kept as "verified" (draft only, no auto-merge)
                     └─ failed  → patch quarantined + sandbox rolled back
                           └─> Morning report (verdict first)
```

- **BLOCKED findings are never auto-fixed.** They carry a human-approval requirement and an expand-and-contract plan (expand the schema/API first, migrate, contract later).
- **Tirion** writes patches under `runs/<timestamp>-<repo>/patches/` — drafts only. RollbackReady never merges, never pushes, never deploys to production.
- **No `tirion` CLI is invoked at runtime.** "Tirion" here is the in-process patch-drafting module `src/core/tirion.js`; the only child processes the runtime spawns are `git` (snapshot/HEAD lookups, by absolute path) and `node --test` (verifier).
- **Verifier** copies the proposed snapshot to a temp sandbox, applies the draft patch there, runs `node --test` (when test files exist) and queries the SonarQube quality gate read-only. A fix is accepted only when tests pass **and** the Sonar gate passes. If tests are missing or Sonar is unconfigured, the status is `not_run` and the fix is **not** accepted — missing evidence is never treated as passed.
- Failed fixes are quarantined under `runs/<timestamp>-<repo>/quarantine/` and the sandbox is restored to the pristine proposed snapshot.

### Omega packages

Only the allowed packages are used — **never** the `@omega` scope:

- `@future-agi/omega-core` — run/record ids
- `@future-agi/omega-sdk` — deterministic `evaluate` scoring of evidence completeness
- `@future-agi/omega-memory` (`/stores`) — in-memory finding/run memory, idempotent writes keyed by `repo:commit:check:finding`

> Node requirement: **Node 22.18+** for Omega. Verified locally on Node v26.13.1.
> Note: importing the Omega SDK/core barrels is heavy (~45–65 s cold start per CLI process); this is a known cost of the current Omega packages and is documented as an honest limit.

---

## Trust model

- **Draft fixes only, no auto-merge, no production deploy.**
- **Secret redaction** happens before anything is written to logs, checkpoints, quarantine files or the morning report (`run.log`, `ledger.json`, `report.md`, `report.json`).
- **Idempotency key:** `<repo>:<commit>:<check>:<stage>` for every step.
- **Checkpoint ledger:** `runs/<timestamp>-<repo>/ledger.json` records each step start/completion and result.
- **Kill / restart:** a killed run resumed against the same `--run-dir` skips completed steps, records the exact resume point, and produces zero duplicate findings.
- **Timestamped runs:** every run lives in `runs/<timestamp>-<repo>/` with `run.log`, `ledger.json`, `patches/`, `quarantine/`, `report.md`, `report.json`.

---

## Morning report

`report.md` (and `report.json`) contains, verdict first:

1. **Verdict banner:** `SAFE TO DEPLOY` / `DEPLOY WITH CAUTION` / `DO NOT DEPLOY`
2. **Rollback Confidence Score** with a transparent formula:

   ```
   clamp(100 - 40*BLOCKED - 15*REVIEW - 10*missing-evidence-checks - 10*quarantined-fixes, 0, 100)
   ```

   The report prints the substitution for the actual run (e.g. `clamp(100 - 40*1 - 15*0 - 10*0 - 10*0, 0, 100) = 60`).
3. **3 buckets:** Fixed (verified draft patches) / Blocked (never auto-fixed) / Needs Human
4. **Missing evidence** section (if any) — never safe
5. **Shift proof footer:** duration, resumes (+ resume points), checks run, duplicates removed, redactions, SonarQube gate link/status

---

## Setup

Requirements: Node **22.18+** (check with `node -v`).

```powershell
cd rollbackready-night-crew
npm install
Copy-Item .env.example .env   # fill in only if you want the real SonarQube gate queried
```

`.env.example` documents every variable (placeholders only, no hardcoded secrets):

| Variable | Purpose |
|----------|---------|
| `SONAR_HOST_URL` | SonarQube host, queried read-only |
| `SONAR_TOKEN` | read-only token |
| `SONAR_PROJECT_KEY` | project key |
| `ROLLBACKREADY_RUNS_DIR` | where timestamped runs/ logs are written (default `runs`) |
| `ROLLBACKREADY_KILL_AT` | test-only kill hook: `<repo>:<commit>:<check>:<stage>` |

If the Sonar variables are blank, the gate is recorded as `not_run` (`unconfigured`) — never as passed.

### CLI

```powershell
node src/cli.js seeded --list
node src/cli.js seeded --case case-01-drop-column
node src/cli.js seeded --case case-11-kill-resume --run-dir runs/demo-run
node src/cli.js check --repo my-saas --commit abc123 --previous <dir|git-ref> --proposed <dir|git-ref>
node src/cli.js night --hours 6 --interval-minutes 15 --run-id night-6h
node src/cli.js night --minutes 3 --interval-minutes 1 --run-id night-dryrun
```

Options: `--runs-dir <dir>`, `--run-dir <dir>`, `--json`, `--quiet`. `night` also takes `--hours` or `--minutes`, `--interval-minutes` (default 15) and `--run-id` (reuse the same id to resume a killed run).
Exit code `0` = run completed, `1` = error.

### Unattended Night Shift (`night`)

One long-lived CLI process imports Omega once (avoiding the 45–65 s cold start per cycle) and repeats the full Scanner → Risk → Tirion → Verifier loop for the whole shift:

- every cycle re-scans the **12 seeded cases** plus a **check of this repo against itself** (repo snapshot vs itself, excluding `src/seeded/` in-memory fixtures and test files);
- every line appended to `runs/<run-id>/run.log` is ISO-timestamped; `runs/<run-id>/ledger.json` is checkpointed after each finding/case/cycle;
- findings and patches are deduplicated by `repo:commit:finding` / deterministic patch id, so repeat cycles create **zero duplicate findings/patches** and log the duplicate counts;
- `BLOCKED` findings are never auto-fixed; patches are drafts only; secrets are redacted before logs, ledger, quarantine and report;
- each cycle step is checkpointed (`night:<run-id>:cycle-<n>:<case-id>`), so killing the process mid-run and restarting with the same `--run-id` skips completed cycles/steps, logs the exact resume point, and continues with no duplicates;
- at shift end a morning report is written to `runs/<run-id>/report.md` (+ `report.json`) with the verdict banner, Rollback Confidence Score, Fixed/Blocked/Needs Human buckets, and a shift-proof footer (start, end, duration, cycles, resumes).

Kill hook for demos/tests: `ROLLBACKREADY_KILL_AT=night:<run-id>:cycle-<n>:<case-id>` terminates the process at that step (abrupt kill, no cleanup). Restart with the same `--run-id` and without the kill hook to resume.

> Do not start the real 6h run from an agent sandbox; the user runs `node src/cli.js night --hours 6 --interval-minutes 15` from PowerShell.

### 3-minute pull-plug demo

```powershell
# 1. A destructive migration: BLOCKED, never auto-fixed, human plan shown
node src/cli.js seeded --case case-01-drop-column

# 2. A renamed env var: REVIEW + Tirion draft fix verified by tests
node src/cli.js seeded --case case-04-env-renamed

# 3. Kill mid-run, then resume the exact step with zero duplicates
$env:ROLLBACKREADY_KILL_AT = 'seeded-11:seed11commit:env:verify'
node src/cli.js seeded --case case-11-kill-resume --run-dir runs/demo-resume
$env:ROLLBACKREADY_KILL_AT = ''
node src/cli.js seeded --case case-11-kill-resume --run-dir runs/demo-resume
```

> Note: each CLI invocation pays the Omega cold-import cost (~45–65 s), so keep the live demo to two or three invocations. Use a fresh `--run-dir` for each demo attempt; reusing a completed run dir skips straight to done. The seeded test for case 11 shows the kill/resume sequence end to end.

---

## Tests — 12 seeded cases

```powershell
npm test        # node --test test/
```

| Case | Seeded fixture | Asserted outcome |
|------|----------------|------------------|
| 1 | `case-01-drop-column` | DROP COLUMN → `BLOCKED`, never auto-fixed |
| 2 | `case-02-add-column-null` | ADD COLUMN nullable → `SAFE` |
| 3 | `case-03-missing-env` | Missing env → `REVIEW`/`BLOCKED` + full evidence block |
| 4 | `case-04-env-renamed` | Renamed env stale consumer → `REVIEW` + verified Tirion draft fix |
| 5 | `case-05-route-removed` | Removed route → `BLOCKED` |
| 6 | `case-06-field-removed` | Removed response field → `REVIEW` + verified Tirion draft restore |
| 7 | `case-07-flag-removed` | Flag removed, code still checks it → `REVIEW` + verified Tirion draft fix |
| 8 | `case-08-secret-redaction` | Secret-like value redacted in findings, logs, checkpoints and report |
| 9 | `case-09-duplicate-finding` | Duplicate finding deduplicated |
| 10 | `case-10-bad-fix-tests` | Bad Tirion fix rejected by tests, quarantined and rolled back |
| 10b | `case-10b-bad-fix-sonar` | Bad Tirion fix rejected by unmodified Sonar gate, quarantined and rolled back |
| 11 | `case-11-kill-resume` | Kill/restart resumes exact step with zero duplicates (spawns the CLI twice) |
| 12 | `case-12-clean` | Clean repo → `SAFE` |

Plus two meta-tests: the seeded suite covers all 12 required cases, and only allowed `@future-agi/omega-*` packages are imported (never `@omega` scope).

**Last local run:** 16 tests, 16 pass, 0 fail, exit code `0` (dominated by Omega imports in case 11's two CLI spawns and the night-shift test).

> On Windows, the tests spawn `node --test` inside sandbox copies; if your shell sandbox blocks child processes (`spawn EPERM`), run the suite outside the sandbox.

---

## Tools used

Built with Tirion (main build tool) and Omega agents, gated by SonarQube Cloud. Other AI tools used for planning, review and demo preparation: Muse. Runtime checks are deterministic; no AI controls deploys.

---

## Honest limits

- **Deterministic pattern checks, not full parsers.** The four checks use line-oriented regex/heuristic analysis of snapshot files (SQL migration files, `.env.example`, route/response definitions, flag config). They are intentionally narrow and will miss indirect or dynamically constructed cases.
- **SAFE is not a guarantee.** It means the four checks ran on complete evidence and found no SAFE/REVIEW/BLOCKED risk. Anything unmodeled is out of scope.
- **Missing evidence is never safe.** Missing test files, unconfigured SonarQube, or incomplete evidence blocks downgrade or block; they never count as passing.
- **SonarQube gate:** read-only query of `/api/qualitygates/project_status`. No Sonar configuration is shipped or modified; with blank env vars the status is `not_run`. The seeded tests use a deterministic stub gate, not a live SonarQube Cloud project.
- **No live GitHub App, CI check, webhook or hosted service.** Distribution is a later step.
- **Snapshot ingestion:** `check` loads a directory or a git ref via `git ls-tree`/`git show`; the seeded cases use in-memory fixture snapshots, not real repositories.
- **Omega memory is in-process** (`InMemoryMemoryStore`); it is not persisted across processes beyond the ledger files on disk.
- **Cold start:** Omega core/SDK imports take ~45–65 s per CLI process on this machine; the check logic itself takes milliseconds.
- **The 6h unattended Night Shift run is complete:** 360 minutes, 24/24 cycles, 0 resumes — morning report at [`evidence/night-shift-run/report.md`](evidence/night-shift-run/report.md). The real-repo results live in the [real-repo proof table](#real-repo-proof--every-verdict-published-including-safe) above.

---

## Project layout

```
rollbackready-night-crew/
├─ package.json            # scripts: test, demo, check; Omega deps only
├─ .env.example            # placeholders only
├─ src/
│  ├─ cli.js               # seeded + check commands
│  ├─ checks/              # migration.js, env.js, api.js, flag.js, index.js
│  ├─ core/                # snapshot, hash, redact, ledger, risk, findings, tirion, verifier, sonarGate, report, loop
│  ├─ omega/adapter.js     # thin adapter over the three Omega packages
│  └─ seeded/cases.js      # 13 seeded fixtures (12 required + 10b Sonar variant)
├─ test/seeded-cases.test.mjs
└─ runs/                   # runtime output (run dirs gitignored, runs/.gitkeep kept)
```
