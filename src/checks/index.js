import { runMigrationCheck } from './migration.js';
import { runEnvCheck } from './env.js';
import { runApiCheck } from './api.js';
import { runFlagCheck } from './flag.js';

// The ONLY 4 deterministic checks. No cloud/Kubernetes/Postgres simulation/OpenAPI/webhooks.
export const CHECK_RUNNERS = {
  migration: runMigrationCheck,
  env: runEnvCheck,
  api: runApiCheck,
  flag: runFlagCheck,
};

export const CHECK_NAMES = Object.keys(CHECK_RUNNERS);

export function runCheck(name, context) {
  const runner = CHECK_RUNNERS[name];
  if (!runner) throw new Error(`unknown check: ${name}`);
  return runner(context);
}
