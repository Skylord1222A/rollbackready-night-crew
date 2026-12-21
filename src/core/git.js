import { execFileSync } from 'node:child_process';

const SAFE_GIT_PATH = process.platform === 'win32'
  ? 'C:\\Program Files\\Git\\cmd;C:\\Windows\\System32'
  : '/usr/local/bin:/usr/bin:/bin';

function safeGitEnv() {
  if (process.platform === 'win32') {
    return {
      PATH: SAFE_GIT_PATH,
      SystemRoot: 'C:\\Windows',
      COMSPEC: 'C:\\Windows\\System32\\cmd.exe',
      PATHEXT: '.COM;.EXE;.BAT;.CMD',
    };
  }
  return { PATH: SAFE_GIT_PATH };
}

export function runGit(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: safeGitEnv(),
  });
}
