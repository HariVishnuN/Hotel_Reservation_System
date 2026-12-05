import { spawn } from 'node:child_process';

const isWindows = process.platform === 'win32';
const npmCmd = isWindows ? 'npm.cmd' : 'npm';

const apiProc = spawn(npmCmd, ['run', 'dev:api'], {
  stdio: 'inherit',
  shell: isWindows
});

const webProc = spawn(npmCmd, ['run', 'dev:web'], {
  stdio: 'inherit',
  shell: isWindows
});

function shutdown() {
  apiProc.kill();
  webProc.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
