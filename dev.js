import { spawn } from 'node:child_process';

const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const processes = [
  spawn(process.execPath, ['server.js'], { stdio: 'inherit' }),
  spawn(npmCommand, ['run', 'dev:client'], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  }),
];

function stopAll() {
  for (const child of processes) {
    child.kill();
  }
}

process.on('SIGINT', () => {
  stopAll();
  process.exit(0);
});

process.on('SIGTERM', () => {
  stopAll();
  process.exit(0);
});

for (const child of processes) {
  child.on('exit', code => {
    if (code && code !== 0) {
      stopAll();
      process.exit(code);
    }
  });
}
