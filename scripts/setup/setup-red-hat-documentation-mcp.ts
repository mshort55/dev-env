import { printUsage } from '../lib/usage.ts';
import { ensureCodexRegistration } from '../lib/codex-registration.ts';
import { homedir } from 'node:os';
import { join } from 'node:path';

function main() {
  if (process.argv.length > 2)
    return printUsage('node scripts/setup/setup-red-hat-documentation-mcp.ts');
  process.env.PATH = join(homedir(), '.local/bin') + ':' + process.env.PATH;

  // Register the URL without starting the CLI's OAuth flow.
  ensureCodexRegistration('red-hat-documentation', 'url = "https://docs-mcp.api.redhat.com/mcp"');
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
