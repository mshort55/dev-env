#!/usr/local/bin/node
import { spawnSync } from 'node:child_process';
import { closeSync, constants, existsSync, openSync, realpathSync, statSync } from 'node:fs';
import { userInfo } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';

type LauncherPaths = {
  repositories: string;
  workspace: string;
  devEnv: string;
};

type WritableProjects = {
  roots: string[];
  protectedPaths: string[];
  primary: string;
  grants: string[];
};

const home = '/home/agent';
const installed = '/usr/local/lib/dev-env/agent-run.ts';
const systemPath = '/usr/local/go/bin:/usr/local/bin:/usr/bin:/bin';

function within(path: string, root: string) {
  return path === root || path.startsWith(root + sep);
}

export function project(input: string, explicit: boolean, roots: string[], docs: string) {
  const path = realpathSync(input);
  const root = roots.find((item) => within(path, item));
  if (!root || path === root || !statSync(path).isDirectory())
    throw new Error(`Select a project directory below ${roots.join(' or ')}`);
  if (within(path, docs)) return docs;
  for (let dir = path; dir !== root; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir;
  }
  if (explicit) return path;
  throw new Error('No project checkout here. Use --project DIR to select the writable directory.');
}

export function openGrant(dir: string, roots: string[], protectedPaths: string[]) {
  const fd = openSync(dir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    if (
      realpathSync(`/proc/self/fd/${fd}`) !== dir ||
      !roots.some((root) => within(dir, root) && dir !== root) ||
      protectedPaths.some((path) => within(dir, path) || within(path, dir))
    )
      throw new Error(`Refusing writable access to ${dir}`);
    return fd;
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

export function codexWorkspaceArgs(primary: string, grants: string[]) {
  const additionalRoots = grants.filter((dir) => dir !== primary);
  return [
    '-c',
    'sandbox_mode="workspace-write"',
    '-c',
    `sandbox_workspace_write.writable_roots=${JSON.stringify(additionalRoots)}`,
  ];
}

function launcherPaths(): LauncherPaths {
  const repositories = resolve('/', process.env.REPOS_DIR_NAME || 'Repos');
  const workspace = resolve('/', process.env.WORKSPACE_DIR_NAME || 'UbuntuSync');
  const devEnv = process.env.DEV_ENV_DIR || join(repositories, 'dev-env');
  return { repositories, workspace, devEnv };
}

function parseProjectOptions(argv: string[]) {
  const args = [...argv];
  let selected: string | undefined;
  const extras: string[] = [];
  while (args[0] === '--project' || args[0] === '--also') {
    const option = args.shift();
    const value = args.shift();
    if (!value || value.startsWith('--')) return `${option} requires a directory`;
    if (option === '--project') selected = value;
    else extras.push(value);
  }
  if (args[0] === '--') args.shift();
  return { selected, extras, codexArgs: args };
}

function restartAsAgent(
  { repositories, workspace, devEnv }: LauncherPaths,
  term: string,
  args: string[],
) {
  // Drop the developer's identity and environment before opening project files.
  if (!process.execve) throw new Error('agent-run requires Node.js with process.execve');
  process.execve(
    '/usr/bin/sudo',
    [
      'sudo',
      '-H',
      '-u',
      'agent',
      '--',
      '/usr/bin/env',
      '-i',
      `HOME=${home}`,
      `PATH=${systemPath}`,
      `TERM=${term}`,
      `REPOS_DIR_NAME=${basename(repositories)}`,
      `WORKSPACE_DIR_NAME=${basename(workspace)}`,
      `DEV_ENV_DIR=${devEnv}`,
      '/usr/local/bin/node',
      installed,
      ...args,
    ],
    { PATH: systemPath, TERM: term },
  );
}

async function selectWritableProjects(
  paths: LauncherPaths,
  selected: string | undefined,
  extras: string[],
): Promise<WritableProjects> {
  const docs = join(paths.workspace, 'docs');
  const roots = [realpathSync(paths.repositories), realpathSync(paths.workspace)];
  const protectedPaths = [realpathSync(paths.devEnv), join(paths.workspace, 'npm-clis')];
  if (existsSync(protectedPaths[1])) protectedPaths[1] = realpathSync(protectedPaths[1]);

  if (!selected && roots.includes(realpathSync('.'))) {
    if (!process.stdin.isTTY) throw new Error('Select a writable project with --project DIR');
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      selected = (await rl.question('Writable project directory: ')).trim();
      if (!selected) throw new Error('No project selected');
    } finally {
      rl.close();
    }
  }

  const primary = project(selected || '.', Boolean(selected), roots, docs);
  const grants = [
    ...new Set([primary, ...extras.map((dir) => project(dir, true, roots, docs)), docs]),
  ];
  return { roots, protectedPaths, primary, grants };
}

function sandboxArgs(roots: string[], term: string) {
  const sandbox = [
    ['--unshare-all', '--share-net', '--new-session', '--die-with-parent', '--cap-drop', 'ALL'],
    ['--clearenv'],
    ['--setenv', 'HOME', home],
    ['--setenv', 'USER', 'agent'],
    ['--setenv', 'LOGNAME', 'agent'],
    ['--setenv', 'SHELL', '/bin/bash'],
    ['--setenv', 'TERM', term],
    ['--setenv', 'LANG', 'C.UTF-8'],
    ['--setenv', 'PATH', `${home}/.local/bin:${systemPath}`],
    ['--setenv', 'CODEX_HOME', join(home, '.codex')],
    ['--ro-bind', '/usr', '/usr'],
    ['--ro-bind', '/etc', '/etc'],
    ['--symlink', 'usr/bin', '/bin'],
    ['--symlink', 'usr/sbin', '/sbin'],
    ['--symlink', 'usr/lib', '/lib'],
    ['--proc', '/proc'],
    ['--dev', '/dev'],
    ['--tmpfs', '/tmp'],
    ['--dir', '/run'],
    ['--dir', '/var'],
    ['--symlink', '/tmp', '/var/tmp'],
    ['--bind', home, home],
  ].flat();
  for (const root of roots) sandbox.push('--ro-bind', root, root);
  return sandbox;
}

function launchSandbox(
  { roots, protectedPaths, primary, grants }: WritableProjects,
  term: string,
  args: string[],
) {
  const sandbox = sandboxArgs(roots, term);
  // Bind the very same directory we validated, even if a concurrent rename occurs.
  const descriptors: number[] = [];
  try {
    for (const dir of grants) {
      descriptors.push(openGrant(dir, roots, protectedPaths));
      sandbox.push('--bind-fd', String(2 + descriptors.length), dir);
    }
    const codexArgs = codexWorkspaceArgs(primary, grants);
    // Install and execute agent-owned programs only after entering the restricted mounts.
    const start = [
      'set -e',
      'if [ ! -x "$HOME/.local/bin/codex" ]; then',
      '  flock "$HOME/.codex-install.lock" sh -ec \'test -x "$HOME/.local/bin/codex" || /usr/local/bin/node /usr/local/lib/dev-env/setup-codex.ts\'',
      'fi',
      'exec "$HOME/.local/bin/codex" "$@"',
    ].join('\n');
    sandbox.push(
      '--chdir',
      primary,
      '--',
      '/bin/sh',
      '-c',
      start,
      'agent-run',
      ...codexArgs,
      ...args,
    );
    const child = spawnSync('/usr/bin/bwrap', sandbox, {
      stdio: ['inherit', 'inherit', 'inherit', ...descriptors],
      cwd: '/',
    });
    if (child.error) throw child.error;
    return child.status ?? 1;
  } finally {
    for (const fd of descriptors) closeSync(fd);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--help') {
    console.log('Usage: agent-run [--project DIR] [--also DIR ...] [--] [CODEX_ARGS ...]');
    return 0;
  }
  const options = parseProjectOptions(args);
  if (typeof options === 'string') {
    console.error(options);
    return 2;
  }

  const paths = launcherPaths();
  const term = process.env.TERM || 'xterm-256color';
  if (userInfo().username !== 'agent') restartAsAgent(paths, term, args);
  const projects = await selectWritableProjects(paths, options.selected, options.extras);
  return launchSandbox(projects, term, options.codexArgs);
}

if (import.meta.main) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
