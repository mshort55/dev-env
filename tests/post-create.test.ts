import { runCli } from './helpers/cli.ts';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';

const source = resolve(import.meta.dirname, '..');

test('post-create reports a failed setup step as exit 1', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dev-env-post-create-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'sudo'), '#!/bin/sh\nexit 17\n', { mode: 0o700 });
  const result = runCli(['scripts/container/post-create.ts'], {
    env: { HOME: dir, PATH: dir, DEV_ENV_DIR: dir },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /sudo chown/);
});

function workstation(t: TestContext, profile = 'dev') {
  const root = mkdtempSync(join(tmpdir(), 'dev-env-workstation-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, 'home');
  const workspace = join(root, 'shared workspace');
  const repo = join(root, 'dev-env');
  const bin = join(root, 'bin');
  for (const dir of [
    home,
    join(workspace, '.claude/ccstatusline'),
    join(workspace, 'npm-clis'),
    bin,
    join(repo, 'scripts/setup'),
  ]) {
    mkdirSync(dir, { recursive: true });
  }
  for (const path of [
    `.devcontainer/${profile}/devcontainer.json`,
    'scripts/container',
    'scripts/lib',
    'scripts/commands/dev-keys.ts',
  ]) {
    cpSync(join(source, path), join(repo, path), { recursive: true });
  }
  const env = {
    HOME: home,
    PATH: [bin, dirname(process.execPath), '/usr/local/bin', '/usr/bin', '/bin'].join(':'),
    DEV_ENV_DIR: repo,
    WORKSPACE_DIR_NAME: workspace.slice(1),
    XDG_RUNTIME_DIR: join(root, 'runtime'),
    npm_config_cache: join(root, 'npm-cache'),
    npm_config_offline: 'true',
    KEEPASS_DB_PATH: join(root, 'fixture.kdbx'),
    DEV_ENV_HEADLESS: profile === 'headless' ? '1' : '',
  };
  writeFileSync(env.KEEPASS_DB_PATH, '');
  if (profile === 'dev') {
    writeFileSync(join(workspace, '.claude/settings.json'), '{"theme":"dark"}');
    writeFileSync(join(workspace, '.claude/ccstatusline/settings.json'), '{"text":"fixture"}');
  }
  const cli = join(workspace, 'npm-clis');
  mkdirSync(join(cli, 'sample'), { recursive: true });
  writeFileSync(
    join(cli, 'sample/package.json'),
    JSON.stringify({ name: 'workspace-cli', version: '1.0.0', bin: 'cli.js' }),
  );
  writeFileSync(join(cli, 'sample/cli.js'), '#!/usr/bin/env node\n', { mode: 0o755 });
  writeFileSync(
    join(cli, 'package.json'),
    JSON.stringify({ dependencies: { 'workspace-cli': 'file:sample' } }),
  );
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ type: 'module' }));
  for (const cwd of [repo, cli]) {
    execFileSync('npm', ['install', '--package-lock-only', '--ignore-scripts'], {
      cwd,
      env,
      stdio: 'pipe',
    });
  }
  for (const tool of ['sudo', 'curl', 'atuin']) {
    writeFileSync(join(bin, tool), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  }
  writeFileSync(join(bin, 'uv'), '#!/bin/sh\necho "$@" >> "$HOME/uv-steps"\n', { mode: 0o755 });
  for (const tool of ['kubectl', 'oc', 'gh']) {
    writeFileSync(join(bin, tool), `#!/bin/sh\necho 'complete -W fixture ${tool}'\n`, {
      mode: 0o755,
    });
  }
  for (const step of [
    'bootstrap-secrets',
    'setup-codex',
    'setup-jira-mcp',
    'setup-google-workspace-mcp',
    'setup-red-hat-documentation-mcp',
  ]) {
    writeFileSync(
      join(repo, 'scripts/setup', step + '.ts'),
      `
import { appendFileSync } from "node:fs";
appendFileSync(process.env.HOME + "/setup-steps", "${step}" + (process.argv[2] ? " " + process.argv[2] : "") + "\\n");
`,
    );
  }
  // An upgraded checkout can still contain a local copy of the retired Nox installer.
  writeFileSync(join(repo, 'scripts/setup-verification.sh'), 'exit 99\n');
  const config = JSON.parse(
    readFileSync(join(repo, '.devcontainer', profile, 'devcontainer.json'), 'utf8'),
  );
  writeFileSync(join(home, '.bashrc'), '# user customization\n');
  const result = spawnSync('bash', ['-ec', config.postCreateCommand], { env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return { home, workspace, bin, env };
}

test('container creation installs workspace settings and CLIs and loads credentials before MCP setup', (t) => {
  const { home, workspace, env } = workstation(t);
  assert.match(
    readFileSync(join(home, 'uv-steps'), 'utf8'),
    /-e \/Repos\/jira-mcp-server_stolostron/,
  );
  assert.equal(readFileSync(join(home, '.claude/settings.json'), 'utf8'), '{"theme":"dark"}');
  assert.equal(
    readFileSync(join(home, '.config/ccstatusline/settings.json'), 'utf8'),
    '{"text":"fixture"}',
  );
  assert.deepEqual(readFileSync(join(home, 'setup-steps'), 'utf8').trim().split('\n'), [
    'setup-jira-mcp claude',
    'bootstrap-secrets',
    'setup-codex',
    'setup-jira-mcp',
    'setup-google-workspace-mcp',
    'setup-red-hat-documentation-mcp',
  ]);
  execFileSync(process.execPath, [join(env.DEV_ENV_DIR, 'scripts/container/post-create.ts')], {
    env,
  });
  assert.equal(
    readFileSync(join(home, '.bashrc'), 'utf8'),
    '# user customization\nsource "$DEV_ENV_DIR/scripts/container/shell-init.bash"\n',
  );
  // Skip keyring startup in this test; a separate Linux test exercises the real services.
  writeFileSync(join(env.DEV_ENV_DIR, 'scripts/container/keyring.ts'), '');
  const shell = execFileSync(
    'bash',
    ['-ec', '. "$HOME/.bashrc"; complete -p gh kubectl oc; command -v workspace-cli'],
    { env, encoding: 'utf8' },
  );
  assert.equal(
    shell.trim().split('\n').at(-1),
    join(workspace, 'npm-clis/node_modules/.bin/workspace-cli'),
  );
});

test('headless creation and shell startup work without settings or unlocking credentials', (t) => {
  const { home, env } = workstation(t, 'headless');
  assert.equal(existsSync(join(home, 'uv-steps')), false);
  assert.equal(readFileSync(join(home, 'setup-steps'), 'utf8'), 'setup-codex\n');
  assert.equal(existsSync(join(home, '.claude/settings.json')), false);
  assert.equal(existsSync(join(home, '.config/ccstatusline/settings.json')), false);
  const shell = execFileSync('bash', ['-ec', '. "$HOME/.bashrc"; command -v dev-keys'], {
    env,
    encoding: 'utf8',
  });
  assert.equal(shell.trim(), join(home, '.local/bin/dev-keys'));
  assert.equal(existsSync(env.XDG_RUNTIME_DIR), false);
});

test('the headless profile keeps Docker-in-Docker pins and leaves the container running', () => {
  const readConfig = (profile: string, name = 'devcontainer.json') =>
    JSON.parse(readFileSync(join(source, '.devcontainer', profile, name), 'utf8'));
  const headless = readConfig('headless');
  const workstation = readConfig('dev');
  assert.equal(headless.shutdownAction, 'none');
  assert.equal(headless.waitFor, 'postCreateCommand');
  assert.equal(headless.workspaceFolder, workstation.workspaceFolder);
  assert.deepEqual(headless.features, workstation.features);
  assert.deepEqual(
    readConfig('headless', 'devcontainer-lock.json'),
    readConfig('dev', 'devcontainer-lock.json'),
  );
});

test('headless Compose preserves user mapping and requires explicit automation ownership', (t) => {
  if (spawnSync('docker-compose', ['version']).status !== 0) return t.skip('No Docker Compose');
  const cwd = mkdtempSync(join(tmpdir(), 'dev-env-compose-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const path of ['.devcontainer', 'docker-compose.env-bridge.yml']) {
    cpSync(join(source, path), join(cwd, path), { recursive: true });
  }
  cpSync(join(source, '.env.example'), join(cwd, '.env'));
  const dir = join(cwd, '.devcontainer/headless');
  const config = JSON.parse(readFileSync(join(dir, 'devcontainer.json'), 'utf8'));
  const files = config.dockerComposeFile.flatMap((path: string) => ['-f', join(dir, path)]);
  for (const owner of [undefined, 'managed']) {
    const output = execFileSync('docker-compose', [...files, 'config', '--format', 'json'], {
      cwd,
      env: { HOME: cwd, PATH: process.env.PATH, DEV_ENV_HOME_OWNER: owner },
      encoding: 'utf8',
    });
    const service = JSON.parse(output).services[config.service];
    assert.equal(service.labels['io.home.fedora-dev'], owner ?? 'unmanaged');
    assert.equal(service.environment.DEV_ENV_HEADLESS, '1');
    assert.equal(service.environment.DEV_ENV_DIR, '/Repos/dev-env');
    assert.equal(service.user, service.environment.USER);
    assert.equal(service.userns_mode, 'keep-id');
    assert.deepEqual(service.command, ['node', '/Repos/dev-env/scripts/container/headless.ts']);
  }
});

test('headless shutdown signals the nested daemon and waits for clean exit', {
  skip: !existsSync('/usr/bin/pidwait'),
  timeout: 10_000,
}, async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'dev-env-shutdown-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  // Restrict both procps commands to the fixture PID. Never run sudo or use the real Docker PID.
  const selector = '-x -F /run/docker.pid dockerd';
  for (const [tool, args, command] of [
    ['sudo', `-n pkill -TERM ${selector}`, '/usr/bin/pkill -TERM'],
    ['pidwait', selector, '/usr/bin/pidwait'],
  ]) {
    writeFileSync(
      join(cwd, tool),
      `#!/bin/sh
[ "$*" = "${args}" ] || exit 2
exec ${command} -x -F docker.pid dockerd
`,
      { mode: 0o700 },
    );
  }
  const daemon = spawn(
    process.execPath,
    [
      '-e',
      `process.title = 'dockerd';
       setInterval(() => {}, 1000);
       process.once('SIGTERM', () => setTimeout(() => {
         require('node:fs').writeFileSync('stopped', '');
         process.exit(0);
       }, 150));
       console.log('ready');`,
    ],
    { cwd },
  );
  t.after(() => {
    daemon.kill('SIGKILL');
  });
  await once(daemon.stdout, 'data');
  writeFileSync(join(cwd, 'docker.pid'), `${daemon.pid}\n`);
  const service = spawn(process.execPath, [join(source, 'scripts/container/headless.ts')], {
    cwd,
    env: { PATH: cwd },
  });
  t.after(() => {
    service.kill('SIGKILL');
  });
  await once(service.stdout, 'data');
  service.kill('SIGTERM');
  assert.deepEqual(await once(service, 'exit'), [0, null]);
  assert.ok(existsSync(join(cwd, 'stopped')));
});

test('two new terminals share one unlocked login collection', {
  skip:
    process.platform !== 'linux' || spawnSync('gnome-keyring-daemon', ['--version']).status !== 0,
}, async (t) => {
  const { env } = workstation(t);
  async function terminal(command = '') {
    const { stdout } = await promisify(execFile)(
      'bash',
      [
        '-ec',
        `
      . "$HOME/.bashrc"
      ${command}
      echo "$DBUS_SESSION_BUS_PID"
      dbus-send --session --print-reply --dest=org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus.GetId
      dbus-send --session --print-reply --dest=org.freedesktop.secrets /org/freedesktop/secrets/collection/login \
        org.freedesktop.DBus.Properties.Get string:org.freedesktop.Secret.Collection string:Locked
    `,
      ],
      { env, timeout: 15000 },
    );
    return stdout;
  }
  const [first, second] = await Promise.all([terminal(), terminal()]);
  const pid = Number(first.split('\n')[0]);
  if (pid > 1) t.after(() => process.kill(pid, 'SIGTERM'));
  const locked = await terminal(
    'dbus-send --session --print-reply --dest=org.freedesktop.secrets /org/freedesktop/secrets org.freedesktop.Secret.Service.Lock array:objpath:/org/freedesktop/secrets/collection/login',
  );
  assert.match(locked, /boolean true/);
  assert.match(await terminal(), /boolean false/);
  assert.match(first, /boolean false/);
  assert.match(second, /boolean false/);
  assert.match(first, /string "[a-f0-9]+"/);
  assert.equal(first.match(/string "[a-f0-9]+"/)?.[0], second.match(/string "[a-f0-9]+"/)?.[0]);
});

test('failed keyring initialization emits no shell exports', (t) => {
  const { env, bin } = workstation(t);
  writeFileSync(join(bin, 'dbus-launch'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const r = runCli([join(env.DEV_ENV_DIR, 'scripts/container/keyring.ts')], { env });
  assert.notEqual(r.status, 0);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /Could not start D-Bus/);
});
