import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

function main() {
  if (process.argv.length > 2) {
    const usage = 'Usage: setup-codex.ts';
    if (process.argv.length === 3 && process.argv[2] === '--help') {
      console.log(usage);
      return 0;
    }
    console.error(usage);
    return 2;
  }
  const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex');
  const installDir = join(homedir(), '.local/bin');
  const env = {
    ...process.env,
    CODEX_HOME: codexHome,
    CODEX_INSTALL_DIR: installDir,
    CODEX_NON_INTERACTIVE: '1',
  };
  mkdirSync(codexHome, { recursive: true });
  const installer = execFileSync('curl', ['-fsSL', 'https://chatgpt.com/codex/install.sh']);
  execFileSync('sh', ['-s', '--', '--release', 'latest'], {
    input: installer,
    env,
    stdio: ['pipe', 'inherit', 'inherit'],
  });

  const codex = join(installDir, 'codex');
  // On a fresh installation the daemon selects its package on first start.
  if (existsSync(join(codexHome, 'packages/app-server-daemon/current'))) {
    execFileSync(codex, ['app-server', 'daemon', 'update', '--from-cli', '--yes'], {
      env,
      stdio: 'inherit',
    });
  }
  execFileSync(codex, ['--version'], { env, stdio: 'inherit' });
  return 0;
}

if (import.meta.main) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
