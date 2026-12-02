import { printUsage } from '../lib/usage.ts';
// Each terminal imports the same session. Only the lock holder can replace it.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';

const keys = [
  'DBUS_SESSION_BUS_ADDRESS',
  'DBUS_SESSION_BUS_PID',
  'GNOME_KEYRING_CONTROL',
  'SSH_AUTH_SOCK',
];

function load(session: string, env: NodeJS.ProcessEnv) {
  if (existsSync(session)) Object.assign(env, JSON.parse(readFileSync(session, 'utf8')));
}

function dbus(env: NodeJS.ProcessEnv, ...args: string[]) {
  return spawnSync('dbus-send', ['--session', '--print-reply', '--reply-timeout=1000', ...args], {
    env,
    encoding: 'utf8',
    timeout: 2000,
  });
}

function busReady(env: NodeJS.ProcessEnv) {
  return (
    env.DBUS_SESSION_BUS_ADDRESS &&
    dbus(env, '--dest=org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus.GetId')
      .status === 0
  );
}

function unlocked(env: NodeJS.ProcessEnv) {
  const result = dbus(
    env,
    '--dest=org.freedesktop.secrets',
    '/org/freedesktop/secrets/collection/login',
    'org.freedesktop.DBus.Properties.Get',
    'string:org.freedesktop.Secret.Collection',
    'string:Locked',
  );
  return result.status === 0 && result.stdout.includes('boolean false');
}

function importOutput(env: NodeJS.ProcessEnv, output: string) {
  for (const line of output.split('\n')) {
    const index = line.indexOf('=');
    const name = line.slice(0, index);
    if (keys.includes(name)) env[name] = line.slice(index + 1);
  }
}

function ensureUnlockedKeyring(env: NodeJS.ProcessEnv) {
  const existingBus = busReady(env);
  if (!existingBus) {
    const start = spawnSync('dbus-launch', [], { env, encoding: 'utf8', timeout: 3000 });
    if (start.status !== 0) throw new Error('Could not start D-Bus');
    importOutput(env, start.stdout);
  }
  if (!existingBus || !unlocked(env)) {
    // Unlock before --start. Replace a locked daemon on this session only.
    const args = existingBus ? ['--replace', '--unlock'] : ['--unlock'];
    const unlock = spawnSync('gnome-keyring-daemon', args, {
      env,
      input: '\n',
      encoding: 'utf8',
      timeout: 3000,
    });
    if (unlock.status !== 0) throw new Error('Could not unlock the login keyring');
    importOutput(env, unlock.stdout);
    const start = spawnSync('gnome-keyring-daemon', ['--start', '--components=secrets,ssh'], {
      env,
      encoding: 'utf8',
      timeout: 3000,
    });
    if (start.status !== 0) throw new Error('Could not start the login keyring');
    importOutput(env, start.stdout);
  }
  if (!busReady(env) || !unlocked(env))
    throw new Error('Keyring session is unavailable after startup');
}

function saveSession(session: string, env: NodeJS.ProcessEnv) {
  const saved = Object.fromEntries(keys.filter((key) => env[key]).map((key) => [key, env[key]]));
  writeFileSync(session + '.tmp', JSON.stringify(saved), { mode: 0o600 });
  renameSync(session + '.tmp', session);
}

function initializeSharedSession(runtime: string, session: string, env: NodeJS.ProcessEnv) {
  // --close prevents daemons launched by the child from retaining the lock.
  const result = spawnSync(
    'flock',
    [
      '--wait',
      '3',
      '--close',
      join(runtime, 'keyring-session.lock'),
      process.execPath,
      import.meta.filename,
      '--ensure',
    ],
    { stdio: ['ignore', 'ignore', 'inherit'] },
  );
  if (result.status !== 0) throw new Error('Could not initialize the shared keyring session');
  load(session, env);
  if (!busReady(env) || !unlocked(env)) throw new Error('Shared keyring session is unavailable');
}

function printShellExports(env: NodeJS.ProcessEnv) {
  for (const key of ['XDG_RUNTIME_DIR', ...keys]) {
    if (env[key]) console.log(`export ${key}='${env[key].replaceAll("'", "'\\''")}'`);
  }
}

function prepareRuntimeDirectory() {
  const runtime = process.env.XDG_RUNTIME_DIR || `/tmp/runtime-${userInfo().uid}`;
  process.env.XDG_RUNTIME_DIR = runtime;
  mkdirSync(runtime, { recursive: true, mode: 0o700 });
  chmodSync(runtime, 0o700);
  return runtime;
}

function main() {
  if (process.argv.length > 3 || (process.argv.length === 3 && process.argv[2] !== '--ensure'))
    return printUsage('keyring.ts [--ensure]');
  const runtime = prepareRuntimeDirectory();
  const session = join(runtime, 'keyring-session.json');
  const env: NodeJS.ProcessEnv = { ...process.env };

  load(session, env);
  if (process.argv[2] === '--ensure') {
    ensureUnlockedKeyring(env);
    saveSession(session, env);
  } else {
    if (!existsSync(session) || !busReady(env) || !unlocked(env)) {
      initializeSharedSession(runtime, session, env);
    }
    printShellExports(env);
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
