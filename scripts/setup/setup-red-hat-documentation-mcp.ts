import { printUsage } from '../lib/usage.ts';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const name = 'red-hat-documentation';
function main() {
  if (process.argv.length > 2)
    return printUsage('node scripts/setup/setup-red-hat-documentation-mcp.ts');
  const dir = process.env.CODEX_HOME || join(homedir(), '.codex');
  process.env.PATH = join(homedir(), '.local/bin') + ':' + process.env.PATH;

  if (spawnSync('codex', ['mcp', 'get', name], { stdio: 'ignore' }).status !== 0) {
    // Validate the configuration, then register without starting the CLI's OAuth flow.
    execFileSync('codex', ['mcp', 'list'], { stdio: 'pipe' });
    mkdirSync(dir, { recursive: true });
    appendFileSync(
      join(dir, 'config.toml'),
      `\n[mcp_servers.${name}]\nurl = "https://docs-mcp.api.redhat.com/mcp"\n`,
      { mode: 0o600 },
    );
    execFileSync('codex', ['mcp', 'get', name], { stdio: 'pipe' });
  }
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
