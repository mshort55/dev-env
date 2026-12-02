import { execFileSync } from 'node:child_process';
import { appendFileSync, closeSync, mkdirSync, openSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function ensureCodexRegistration(name: string, settings: string) {
  const directory = process.env.CODEX_HOME || join(homedir(), '.codex');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // Serialize the lookup and append when two setup scripts use the same Codex home.
  const lock = openSync(directory, 'r');
  try {
    execFileSync('flock', ['-x', '3'], { stdio: ['ignore', 'ignore', 'inherit', lock] });
    const options = { stdio: 'pipe', encoding: 'utf8' } as const;
    const servers: { name: string }[] = JSON.parse(
      execFileSync('codex', ['mcp', 'list', '--json'], options),
    );
    if (servers.some((server) => server.name === name)) return false;

    appendFileSync(join(directory, 'config.toml'), `\n[mcp_servers.${name}]\n${settings}\n`, {
      mode: 0o600,
    });
    execFileSync('codex', ['mcp', 'get', name], options);
    return true;
  } finally {
    closeSync(lock);
  }
}
