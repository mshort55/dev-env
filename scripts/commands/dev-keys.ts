#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, writeFileSync, mkdirSync, openSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

type KeySession = {
  directory: string;
  cancellation: string;
  socket: string;
  env: NodeJS.ProcessEnv;
};

const usage =
  'Usage: dev-keys open <duration> | open-indefinitely | close\nUse whole minutes or hours, e.g. 15m or 2h.';
const maximumSeconds = 2147483647;
function run(env: NodeJS.ProcessEnv, command: string, args: string[], quiet = false) {
  const result = spawnSync(command, args, { env, stdio: quiet ? 'ignore' : 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.signal ?? result.status})`);
}

// Keep the controller alive to revoke both keys if a terminal prompt is interrupted.
async function prompt(
  env: NodeJS.ProcessEnv,
  cancellation: string,
  command: string,
  args: string[],
) {
  if (existsSync(cancellation)) throw new Error('Opening cancelled');
  const child = spawn(command, args, { env, stdio: 'inherit' });
  const signals = ['SIGINT', 'SIGHUP', 'SIGTERM'] as const;
  let cancelled = false;
  let forceKill: NodeJS.Timeout | undefined;
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    child.kill('SIGTERM');
    forceKill = setTimeout(() => child.kill('SIGKILL'), 1000);
  };
  const timer = setInterval(() => {
    if (existsSync(cancellation)) cancel();
  }, 50);
  for (const signal of signals) process.on(signal, cancel);
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => {
        if (code === 0 && !cancelled) resolve();
        else reject(new Error(`${command} failed (${signal ?? code})`));
      });
    });
  } finally {
    clearInterval(timer);
    clearTimeout(forceKill);
    for (const signal of signals) process.off(signal, cancel);
  }
}

function agentAvailable(env: NodeJS.ProcessEnv) {
  const result = spawnSync('ssh-add', ['-l'], { env, stdio: 'ignore' });
  if (result.error) throw result.error;
  if (result.status === 2) return false;
  if (result.status !== 0 && result.status !== 1) throw new Error('Cannot inspect SSH agent');
  return true;
}

function revokeKeys(env: NodeJS.ProcessEnv) {
  // Attempt both revocations even if one agent is unavailable.
  try {
    if (agentAvailable(env)) run(env, 'ssh-add', ['-D']);
  } finally {
    run(env, 'gpgconf', ['--kill', 'gpg-agent']);
  }
}

function parse(args: string[]) {
  const [action, duration] = args;
  switch (action) {
    case '--help':
    case 'close':
    case 'open-indefinitely':
      if (args.length === 1) return { action, seconds: 0, duration };
      break;
    case 'open': {
      const match = duration?.match(/^([1-9][0-9]*)([mh])$/);
      if (args.length !== 2 || !match) break;
      const seconds = Number(match[1]) * (match[2] === 'h' ? 3600 : 60);
      if (seconds <= maximumSeconds) return { action, seconds, duration };
    }
  }
  return undefined;
}

function acquire(directory: string, name: string, wait = true) {
  const fd = openSync(join(directory, name), 'a', 0o600);
  const result = spawnSync('flock', [...(wait ? [] : ['-n']), '-x', '3'], {
    stdio: ['ignore', 'ignore', 'inherit', fd],
  });
  if (result.status === 0) return fd;
  closeSync(fd);
  throw new Error(wait ? 'Cannot lock dev-keys session' : 'Another open is already running');
}

function prepareKeySession(): KeySession {
  const directory = join(homedir(), '.ssh/dev-keys');
  const cancellation = join(directory, 'cancel');
  const socket = join(directory, 'agent.sock');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SSH_AUTH_SOCK: socket,
    SSH_ASKPASS_REQUIRE: 'never',
  };

  mkdirSync(directory, { recursive: true, mode: 0o700 });
  return { directory, cancellation, socket, env };
}

async function withSessionLock(
  session: KeySession,
  action: 'open' | 'close',
  work: () => void | Promise<void>,
) {
  const admission = acquire(session.directory, 'admission');
  let holdingAdmission = true;
  try {
    if (action === 'close') writeFileSync(session.cancellation, '', { mode: 0o600 });
    const lock = acquire(session.directory, 'lock', action === 'close');
    try {
      if (action === 'open') {
        rmSync(session.cancellation, { force: true });
        // A closer can now cancel this opener while it holds the session lock.
        holdingAdmission = false;
        closeSync(admission);
      }
      await work();
    } finally {
      closeSync(lock);
    }
  } finally {
    if (holdingAdmission) closeSync(admission);
  }
}

async function unlockSshKey({ env, cancellation, socket }: KeySession, seconds: number) {
  if (!agentAvailable(env)) {
    rmSync(socket, { force: true });
    run(env, 'ssh-agent', ['-a', socket], true);
  }
  await prompt(env, cancellation, 'ssh-add', [
    ...(seconds ? ['-t', String(seconds)] : []),
    join(homedir(), '.ssh/id_ed25519'),
  ]);
}

async function unlockGpgKey(
  { env, cancellation }: KeySession,
  signingKey: string,
  seconds: number,
) {
  // GnuPG uses numeric TTLs. The manual-close mode gets a ceiling of about 68 years.
  const ttl = String(seconds || maximumSeconds);
  run(
    env,
    'gpg-agent',
    ['--daemon', '--no-allow-external-cache', '--default-cache-ttl', ttl, '--max-cache-ttl', ttl],
    true,
  );
  await prompt(env, cancellation, 'gpg', [
    '--yes',
    '--pinentry-mode',
    'loopback',
    '--local-user',
    signingKey,
    '--output',
    '/dev/null',
    '--detach-sign',
    '/dev/null',
  ]);
}

async function unlockKeys(session: KeySession, seconds: number) {
  const { env } = session;
  const tty = spawnSync('tty', [], { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
  if (tty.status !== 0) throw new Error('Open dev-keys from an interactive terminal');
  env.GPG_TTY = tty.stdout.trim();
  const key = spawnSync('git', ['config', '--get', 'user.signingkey'], { encoding: 'utf8' });
  if (key.status !== 0 || !key.stdout.trim()) throw new Error('Set Git user.signingkey first');
  revokeKeys(env);
  try {
    await unlockSshKey(session, seconds);
    await unlockGpgKey(session, key.stdout.trim(), seconds);
    run(env, 'ssh-add', ['-l'], true);
  } catch (error) {
    revokeKeys(env);
    throw error;
  }
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (!options) {
    console.error(usage);
    return 2;
  }
  const { action, seconds, duration } = options;
  if (action === '--help') {
    console.log(usage);
    return 0;
  }
  const session = prepareKeySession();
  if (action === 'close') {
    await withSessionLock(session, 'close', () => {
      revokeKeys(session.env);
      console.log('Closed the dedicated SSH agent identities and GPG cache.');
    });
  } else {
    await withSessionLock(session, 'open', async () => {
      await unlockKeys(session, seconds);
      console.log(
        seconds ? `Keys open for up to ${duration}.` : 'Keys open until closed or the agents exit.',
      );
    });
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
