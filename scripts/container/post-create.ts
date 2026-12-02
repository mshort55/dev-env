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

function main() {
  if (process.argv.length > 2) return printUsage('node scripts/container/post-create.ts');
  const repo = process.env.DEV_ENV_DIR;
  if (!repo) throw new Error('DEV_ENV_DIR is required');
  const home = homedir();
  const workspaceName = process.env.WORKSPACE_DIR_NAME;
  const workspace = join('/', workspaceName || 'UbuntuSync');
  process.chdir(repo);

  function copySettings(source: string, target: string) {
    const destination = join(home, target);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(join(workspace, source), destination);
  }

  const { uid, gid } = userInfo();
  run('sudo', 'chown', `${uid}:${gid}`, 'node_modules');
  run('npm', 'ci', '--include=dev');
  copySettings('.claude/settings.json', '.claude/settings.json');
  copySettings('.claude/ccstatusline/settings.json', '.config/ccstatusline/settings.json');

  run('sudo', 'rm', '-f', '/etc/apt/sources.list.d/yarn.list');
  const aptSources = '/etc/apt/sources.list.d/ubuntu.sources';
  if (existsSync(aptSources)) {
    run('sudo', 'sed', '-i', 's|http://ports.ubuntu.com|https://ports.ubuntu.com|g', aptSources);
  }
  run('sudo', 'apt-get', 'update', '-qq');

  const cliPrefix = join(workspace, 'npm-clis');
  const paths = [join(home, '.local/bin'), join(home, 'go/bin')];
  run(
    'install',
    '-D',
    '-m',
    '755',
    join(repo, 'scripts/commands/dev-keys.ts'),
    join(home, '.local/bin/dev-keys.ts'),
  );
  run('ln', '-sfn', 'dev-keys.ts', join(home, '.local/bin/dev-keys'));
  if (workspaceName) paths.unshift(join(cliPrefix, 'node_modules/.bin'));
  process.env.PATH = [...paths, process.env.PATH].join(':');
  if (workspaceName && existsSync(join(cliPrefix, 'package.json'))) {
    run('npm', 'ci', '--omit=dev', '--ignore-scripts', '--prefix', cliPrefix);
  } else {
    console.log(
      workspaceName
        ? `No ${cliPrefix}/package.json; skipping npm CLIs`
        : 'WORKSPACE_DIR_NAME is unset; skipping npm CLIs',
    );
  }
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

  run(
    'curl',
    '-fsSL',
    'https://raw.githubusercontent.com/rcaloras/bash-preexec/master/bash-preexec.sh',
    '-o',
    join(home, '.bash-preexec.sh'),
  );
  run(process.execPath, join(repo, 'scripts/setup/setup-jira-mcp.ts'), 'claude');

  if (
    process.env.KEEPASS_DB_PATH &&
    statSync(process.env.KEEPASS_DB_PATH, { throwIfNoEntry: false })?.isFile()
  ) {
    run(process.execPath, join(repo, 'scripts/setup/bootstrap-secrets.ts'));
  }
  run(process.execPath, join(repo, 'scripts/setup/setup-codex.ts'));
  run(process.execPath, join(repo, 'scripts/setup/setup-jira-mcp.ts'));
  run(process.execPath, join(repo, 'scripts/setup/setup-google-workspace-mcp.ts'));
  run(process.execPath, join(repo, 'scripts/setup/setup-red-hat-documentation-mcp.ts'));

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
