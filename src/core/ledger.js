import fs from 'node:fs';
import path from 'node:path';
import { nowIso, timestampSlug } from './hash.js';

export function makeIdempotencyKey({ repo, commit, check, stage }) {
  return `${repo}:${commit}:${check}:${stage}`;
}

export function createRunDir({ runsDir = 'runs', repo = 'repo', runDir = null } = {}) {
  const dir = runDir ? path.resolve(runDir) : path.resolve(runsDir, `${timestampSlug()}-${repo}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dir, 'patches'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'quarantine'), { recursive: true });
  return dir;
}

export class RunLogger {
  constructor(runDir, redactor, { echo = true, stream = process.stdout } = {}) {
    this.runDir = runDir;
    this.logFile = path.join(runDir, 'run.log');
    this.redactor = redactor;
    this.echo = echo;
    this.stream = stream;
  }

  log(level, message, meta) {
    const safeMessage = this.redactor.text(String(message));
    let line = `${nowIso()} [${level}] ${safeMessage}`;
    if (meta !== undefined) {
      const safeMeta = this.redactor.text(JSON.stringify(meta));
      line += ` ${safeMeta}`;
    }
    fs.appendFileSync(this.logFile, `${line}\n`, 'utf8');
    if (this.echo && this.stream) this.stream.write(`${line}\n`);
    return line;
  }

  info(message, meta) {
    return this.log('INFO', message, meta);
  }

  warn(message, meta) {
    return this.log('WARN', message, meta);
  }

  error(message, meta) {
    return this.log('ERROR', message, meta);
  }
}

export class CheckpointLedger {
  constructor(runDir, { repo, commit, redactor = null, init = null }) {
    this.file = path.join(runDir, 'ledger.json');
    this.repo = repo;
    this.commit = commit;
    this.redactor = redactor;
    this.state = {
      version: 1,
      repo,
      commit,
      createdAt: nowIso(),
      startedAt: nowIso(),
      resumes: 0,
      resumePoints: [],
      steps: [],
      events: [],
      ...(init ?? {}),
    };
    this.load();
  }

  load() {
    if (!fs.existsSync(this.file)) return;
    const loaded = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    this.state = {
      ...this.state,
      ...loaded,
      resumes: (loaded.resumes ?? 0) + 1,
      resumePoints: loaded.resumePoints ?? [],
      steps: loaded.steps ?? [],
      events: loaded.events ?? [],
    };
    this.save();
  }

  key(check, stage) {
    return makeIdempotencyKey({ repo: this.repo, commit: this.commit, check, stage });
  }

  getStep(check, stage) {
    const key = this.key(check, stage);
    return this.state.steps.find((s) => s.key === key && s.status === 'completed') ?? null;
  }

  isCompleted(check, stage) {
    return Boolean(this.getStep(check, stage));
  }

  recordStart(check, stage) {
    const key = this.key(check, stage);
    if (this.isCompleted(check, stage)) return;
    this.state.events.push({ key, status: 'started', at: nowIso() });
    this.save();
  }

  recordComplete(check, stage, result) {
    const key = this.key(check, stage);
    const existing = this.state.steps.find((s) => s.key === key);
    if (existing && existing.status === 'completed') return existing;
    const safeResult = this.redactor ? this.redactor.deep(result) : result;
    const step = { key, check, stage, status: 'completed', at: nowIso(), result: safeResult };
    if (existing) Object.assign(existing, step);
    else this.state.steps.push(step);
    this.state.events.push({ key, status: 'completed', at: nowIso() });
    this.save();
    return step;
  }

  markResumePoint(check, stage) {
    const key = this.key(check, stage);
    if (!this.state.resumePoints.includes(key)) {
      this.state.resumePoints.push(key);
      this.save();
    }
  }

  save() {
    const counter = { count: 0 };
    const safe = this.redactor ? this.redactor.deep(this.state) : this.state;
    if (this.redactor) this.redactor.count += counter.count;
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(safe, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, this.file);
  }
}
