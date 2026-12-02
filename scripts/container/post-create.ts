import { printUsage } from '../lib/usage.ts';
import { ensureProfileLine } from '../lib/shell-profile.ts';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';

function run(command: string, ...args: string[]) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function installRepoDependencies() {
  const { uid, gid } = userInfo();
  run('sudo', 'chown', `${uid}:${gid}`, 'node_modules');
  run('npm', 'ci', '--include=dev');
}

function copyClaudeSettings(workspace: string, home: string) {
  function copySettings(source: string, target: string) {
    const destination = join(home, target);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(join(workspace, source), destination);
  }

  copySettings('.claude/settings.json', '.claude/settings.json');
  copySettings('.claude/ccstatusline/settings.json', '.config/ccstatusline/settings.json');
}

function refreshAptSources() {
  run('sudo', 'rm', '-f', '/etc/apt/sources.list.d/yarn.list');
  const aptSources = '/etc/apt/sources.list.d/ubuntu.sources';
  if (existsSync(aptSources)) {
    run('sudo', 'sed', '-i', 's|http://ports.ubuntu.com|https://ports.ubuntu.com|g', aptSources);
  }
  run('sudo', 'apt-get', 'update', '-qq');
}

function installDevKeys(repo: string, home: string) {
  run(
    'install',
    '-D',
    '-m',
    '755',
    join(repo, 'scripts/commands/dev-keys.ts'),
    join(home, '.local/bin/dev-keys.ts'),
  );
  run('ln', '-sfn', 'dev-keys.ts', join(home, '.local/bin/dev-keys'));
}

function installWorkspaceClis(home: string, workspaceName: string | undefined) {
  const cliPrefix = workspaceName && join('/', workspaceName, 'npm-clis');
  const paths = [join(home, '.local/bin'), join(home, 'go/bin')];
  if (cliPrefix) paths.unshift(join(cliPrefix, 'node_modules/.bin'));
  process.env.PATH = [...paths, process.env.PATH].join(':');
  if (cliPrefix && existsSync(join(cliPrefix, 'package.json'))) {
    run('npm', 'ci', '--omit=dev', '--ignore-scripts', '--prefix', cliPrefix);
  } else {
    console.log(
      cliPrefix
        ? `No ${cliPrefix}/package.json; skipping npm CLIs`
        : 'WORKSPACE_DIR_NAME is unset; skipping npm CLIs',
    );
  }
}

function installJiraEnvironment(repo: string, home: string) {
  const jiraVenv = join(home, '.local/share/dev-env/jira-venv');
  run('uv', 'venv', '--clear', jiraVenv);
  run(
    'uv',
    'pip',
    'install',
    '--python',
    join(jiraVenv, 'bin/python'),
    '--require-hashes',
    '-r',
    join(repo, 'requirements/jira-mcp.txt'),
  );
  run(
    'uv',
    'pip',
    'install',
    '--python',
    join(jiraVenv, 'bin/python'),
    '--no-deps',
    '--no-build-isolation',
    '-e',
    '/Repos/jira-mcp-server_stolostron',
  );
}

function installBashPreexec(home: string) {
  run(
    'curl',
    '-fsSL',
    'https://raw.githubusercontent.com/rcaloras/bash-preexec/master/bash-preexec.sh',
    '-o',
    join(home, '.bash-preexec.sh'),
  );
}

function runSetupScript(repo: string, script: string, ...args: string[]) {
  run(process.execPath, join(repo, 'scripts/setup', script), ...args);
}

function main() {
  if (process.argv.length > 2) return printUsage('node scripts/container/post-create.ts');
  const repo = process.env.DEV_ENV_DIR;
  if (!repo) throw new Error('DEV_ENV_DIR is required');
  const home = homedir();
  const workspaceName = process.env.WORKSPACE_DIR_NAME;
  process.chdir(repo);

  installRepoDependencies();
  copyClaudeSettings(join('/', workspaceName || 'UbuntuSync'), home);
  refreshAptSources();
  installDevKeys(repo, home);
  installWorkspaceClis(home, workspaceName);
  installJiraEnvironment(repo, home);
  installBashPreexec(home);
  runSetupScript(repo, 'setup-jira-mcp.ts', 'claude');

  const database = process.env.KEEPASS_DB_PATH;
  if (database && statSync(database, { throwIfNoEntry: false })?.isFile()) {
    runSetupScript(repo, 'bootstrap-secrets.ts');
  }
  runSetupScript(repo, 'setup-codex.ts');
  runSetupScript(repo, 'setup-jira-mcp.ts');
  runSetupScript(repo, 'setup-google-workspace-mcp.ts');
  runSetupScript(repo, 'setup-red-hat-documentation-mcp.ts');

  ensureProfileLine(
    join(home, '.bashrc'),
    'source "$DEV_ENV_DIR/scripts/container/shell-init.bash"',
  );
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
