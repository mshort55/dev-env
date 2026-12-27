import { printUsage } from '../lib/usage.ts';
import { spawnSync } from 'node:child_process';

async function main() {
  if (process.argv.length > 2) return printUsage('node scripts/container/headless.ts');
  await new Promise<void>((resolve) => {
    // Signal listeners alone do not keep the Node event loop running.
    const idle = setInterval(() => {}, 3_600_000);
    function stop() {
      clearInterval(idle);
      resolve();
    }
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
    console.log('Waiting for container shutdown');
  });

  const daemon = ['-x', '-F', '/run/docker.pid', 'dockerd'];
  const signal = spawnSync('sudo', ['-n', 'pkill', '-TERM', ...daemon]);
  if (signal.status !== 0 && signal.status !== 1) throw new Error('Could not signal dockerd');

  // pidwait observes exit even before PID 1 reaps the zombie. Exit 1 means
  // the daemon has already gone away or removed its PID file.
  const wait = spawnSync('pidwait', daemon, { timeout: 20_000 });
  if (wait.status !== 0 && wait.status !== 1) throw new Error('Failed waiting for dockerd to stop');
  return 0;
}

if (import.meta.main) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
