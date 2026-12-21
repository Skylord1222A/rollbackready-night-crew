import { execFileSync } from 'node:child_process';

const GIT_BIN = process.platform === 'win32'
  ? 'C:\\Program Files\\Git\\cmd\\git.exe'
  : '/usr/bin/git';

function safeGitEnv() {
  if (process.platform === 'win32') {
    return {
      SystemRoot: 'C:\\Windows',
      COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
    };
  }
  return {};
}

export function runGit(args, cwd) {
  return execFileSync(GIT_BIN, args, {
    cwd,
    encoding: 'utf8',
    env: safeGitEnv(),
  });
}
