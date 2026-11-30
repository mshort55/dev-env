import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export function workspaceCredentialsDirectory() {
  return join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'google-workspace');
}

export function workspaceRuntime() {
  const repo = resolve(process.env.DEV_ENV_DIR || join(import.meta.dirname, '../..'));
  const version = process.env.WORKSPACE_MCP_VERSION;
  if (!version)
    throw new Error('Set WORKSPACE_MCP_VERSION before configuring or launching Workspace MCP');
  const python = readFileSync(join(repo, '.python-version'), 'utf8').trim();
  return {
    repo,
    version,
    pythonArgs: ['--python', python, '--constraints', join(repo, 'requirements/workspace-mcp.txt')],
  };
}
