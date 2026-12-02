import { printUsage } from '../lib/usage.ts';
import { workspaceCredentialsDirectory } from '../lib/workspace-credentials.ts';
import { writeCredential } from '../lib/credential-file.ts';
import { ensureProfileLine } from '../lib/shell-profile.ts';
import { unlock } from '../lib/unlock-keepass.ts';
import { existsSync, mkdirSync, chmodSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import kdbx from 'kdbxweb';

type Refresh = { entries: Map<string, kdbx.KdbxEntry>; skipped: Set<string>; failed: Set<string> };
function field(entry: kdbx.KdbxEntry | undefined, name: string) {
  const value = entry?.fields.get(name);
  return typeof value === 'string' ? value : value?.getText();
}

function password(refresh: Refresh, title: string) {
  const value = field(refresh.entries.get(title), 'Password');
  if (!value) {
    (refresh.entries.has(title) ? refresh.failed : refresh.skipped).add(title);
    console.log(`  ⚠️  Warning: ${title} entry not found or has no password`);
  }
  return value;
}

function shellQuote(value: string) {
  if (/^[a-zA-Z0-9_@%+=:,./-]+$/.test(value)) return value;
  return "'" + value.replaceAll("'", `'"'"'`) + "'";
}

function googleWorkspace(refresh: Refresh) {
  console.log('Setting up Google Workspace MCP credentials...');
  const idTitle = 'google_workspace_mcp_env_GOOGLE_OAUTH_CLIENT_ID';
  const secretTitle = 'google_workspace_mcp_env_GOOGLE_OAUTH_CLIENT_SECRET';
  const id = password(refresh, idTitle);
  const secret = password(refresh, secretTitle);
  if (!id || !secret) {
    if (id || secret) refresh.failed.add(id ? secretTitle : idTitle);
    console.log(
      '  ⚠️  Skipping Google Workspace MCP credentials until both OAuth entries are available',
    );
    return;
  }
  const directory = workspaceCredentialsDirectory();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  writeCredential(
    join(directory, 'oauth.env'),
    `export GOOGLE_OAUTH_CLIENT_ID=${shellQuote(id)}\nexport GOOGLE_OAUTH_CLIENT_SECRET=${shellQuote(secret)}\n`,
  );
  console.log('Google Workspace MCP credentials configured');
}

function ssh(refresh: Refresh) {
  console.log('Setting up SSH keys...');
  const entry = refresh.entries.get('ssh');
  const privateKey = field(entry, 'Password');
  const publicKey = field(entry, 'Notes');
  if (!entry) {
    refresh.skipped.add('ssh');
    console.log('⚠️  Warning: No SSH entry found in database');
  } else if (!privateKey || !publicKey)
    throw new Error('SSH entry requires private and public key fields');
  else {
    writeCredential(
      join(homedir(), '.ssh/id_ed25519'),
      privateKey.endsWith('\n') ? privateKey : privateKey + '\n',
    );
    writeCredential(join(homedir(), '.ssh/id_ed25519.pub'), publicKey, 0o644);
    console.log('SSH keys config complete');
  }
}

function gpg(refresh: Refresh) {
  console.log('Setting up GPG key...');
  const entry = refresh.entries.get('gpg');
  const key = field(entry, 'Password');
  if (!entry || !key) {
    (entry ? refresh.failed : refresh.skipped).add('gpg');
    console.log(
      entry
        ? '⚠️  Warning: GPG entry has no password (private key)'
        : '⚠️  Warning: No GPG entry found in database',
    );
    return;
  }
  const result = spawnSync('gpg', ['--import', '--batch'], { input: key, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error('GPG key import failed');
  }
  console.log('GPG key imported successfully');
  writeCredential(join(homedir(), '.gnupg/gpg-agent.conf'), 'allow-loopback-pinentry\n');
  writeCredential(join(homedir(), '.gnupg/gpg.conf'), 'pinentry-mode loopback\n');
  console.log('GPG configuration complete');
}

function environment(
  refresh: Refresh,
  name: string,
  section: string,
  titles: Record<string, string>,
  unquote = false,
) {
  console.log(`Setting up ${section}...`);
  const exports = [];
  for (const [variable, title] of Object.entries(titles)) {
    let value = password(refresh, title);
    if (!value) continue;
    if (unquote) value = value.trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
    exports.push(`export ${variable}=${shellQuote(value)}\n`);
    console.log(`  - ${variable} configured`);
  }
  if (exports.length) {
    const shell = spawnSync('bash', ['--version'], { stdio: 'ignore' }).error
      ? '.ashrc'
      : '.bashrc';
    const path = join(homedir(), shell);
    const directory = join(homedir(), '.config/dev-env/environment');
    writeCredential(join(directory, name + '.sh'), exports.join(''));
    const hook = `. "$HOME/.config/dev-env/environment/${name}.sh"`;
    // Only consume legacy exports with variable names owned by this section.
    const names = Object.keys(titles).join('|');
    const valuePattern = /(?:[^'"\n]|'[^']*'|"[^"]*")*(?:\n|$)/.source;
    const legacy = new RegExp(`^# ${section}\\n(?:export (?:${names})=${valuePattern})+`, 'gm');
    ensureProfileLine(path, hook, legacy);
  }
  console.log(`${section} config complete`);
}

function credentialFile(refresh: Refresh, title: string) {
  const path = join(homedir(), title);
  const value = password(refresh, title);
  if (value) {
    writeCredential(path, value);
    console.log(`  - ${title} configured`);
  }
}

function git(refresh: Refresh) {
  console.log('Setting up git configuration...');
  const settings = {
    'user.email': 'email',
    'user.name': 'git_user_name',
    'user.signingkey': 'git_signingkey',
  };
  for (const [name, title] of Object.entries(settings)) {
    const value = password(refresh, title);
    if (!value) continue;
    const result = spawnSync('git', ['config', '--global', name, value], { encoding: 'utf8' });
    if (result.status !== 0) refresh.failed.add('git ' + name);
  }
  for (const name of ['commit.gpgsign', 'tag.gpgsign']) {
    const result = spawnSync('git', ['config', '--global', name, 'true'], { encoding: 'utf8' });
    if (result.status !== 0) {
      refresh.failed.add('git ' + name);
    }
  }
}

function configure(database: kdbx.Kdbx) {
  const entries = new Map<string, kdbx.KdbxEntry>();
  for (const group of database.groups) {
    for (const entry of group.allEntries()) {
      const title = field(entry, 'Title');
      if (title && !entries.has(title)) entries.set(title, entry);
    }
  }
  const refresh: Refresh = { entries, skipped: new Set(), failed: new Set() };
  function install(label: string, operation: () => void) {
    try {
      operation();
    } catch {
      refresh.failed.add(label);
      console.error(`Could not install ${label}`);
    }
  }
  install('ssh', () => ssh(refresh));
  install('gpg', () => gpg(refresh));
  for (const path of [
    '.config/gcloud/application_default_credentials.json',
    '.config/gh/hosts.yml',
    '.docker/config.json',
  ]) {
    install(path, () => credentialFile(refresh, path));
  }
  install('gcloud credentials.db', () => {
    const title = '.config/gcloud/credentials.db';
    const entry = refresh.entries.get(title);
    const attachment = entry?.binaries.values().next().value;
    if (attachment) {
      const data = 'value' in attachment ? attachment.value : attachment;
      writeCredential(
        join(homedir(), title),
        data instanceof kdbx.ProtectedValue ? data.getBinary() : new Uint8Array(data),
      );
      console.log(`  - ${title} configured`);
    } else {
      (entry ? refresh.failed : refresh.skipped).add(title);
      console.log(`  ⚠️  Warning: ${title} entry ${entry ? 'has no attachments' : 'not found'}`);
    }
  });
  function installEnvironment(
    name: string,
    section: string,
    titles: Record<string, string>,
    unquote = false,
  ) {
    install(section, () => environment(refresh, name, section, titles, unquote));
  }
  installEnvironment('claude', 'Claude Code environment variables', {
    ANTHROPIC_VERTEX_PROJECT_ID: 'claude_env_ANTHROPIC_VERTEX_PROJECT_ID',
    CLAUDE_CODE_USE_VERTEX: 'claude_env_CLAUDE_CODE_USE_VERTEX',
    CLOUD_ML_REGION: 'claude_env_CLOUD_ML_REGION',
  });
  installEnvironment(
    'kubernetes',
    'Kubernetes context environment variables',
    {
      THREE_NODE: 'kube_env_THREE_NODE',
      KC: 'kube_env_KC',
      OME: 'kube_env_OME',
    },
    true,
  );
  installEnvironment('jira', 'Jira environment variables', {
    JIRA_ACCESS_TOKEN: 'jira_mcp_env_JIRA_ACCESS_TOKEN',
    JIRA_EMAIL: 'email',
    JIRA_SERVER_URL: 'jira_mcp_env_JIRA_SERVER_URL',
  });
  installEnvironment('enmaas', 'EnMaaS environment variable', { ENMAAS_KEY: 'enmaas_key' });
  install('Google Workspace', () => googleWorkspace(refresh));
  install('Git', () => git(refresh));
  return refresh;
}

async function main() {
  if (process.argv.length > 2) return printUsage('node scripts/setup/bootstrap-secrets.ts');
  const path = process.env.KEEPASS_DB_PATH;
  if (!path) throw new Error('KEEPASS_DB_PATH environment variable not set');
  if (!existsSync(path)) throw new Error(`KeePass database not found at ${path}`);
  const database = await unlock(path);
  if (!database) return 1;
  console.log('\nSuccessfully opened KeePass database\n');
  const { skipped, failed } = configure(database);
  console.log(
    `Credential refresh complete. Optional entries absent: ${skipped.size}. Failed: ${failed.size}.`,
  );
  if (failed.size) {
    console.error('Failed to configure: ' + [...failed].join(', '));
    return 1;
  }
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
