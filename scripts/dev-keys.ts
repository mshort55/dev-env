#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, writeFileSync, mkdirSync, openSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const usage =
  'Usage: dev-keys open <duration> | open-indefinitely | close\nUse whole minutes or hours, e.g. 15m or 2h.';
const maximumSeconds = 2147483647;
const directory = join(homedir(), '.ssh/dev-keys');
const cancellation = join(directory, 'cancel');
const socket = join(directory, 'agent.sock');
const identity = join(homedir(), '.ssh/id_ed25519');
const env: NodeJS.ProcessEnv = {
  ...process.env,
  SSH_AUTH_SOCK: socket,
  SSH_ASKPASS_REQUIRE: 'never',
};

function run(command: string, args: string[], quiet = false) {
  const result = spawnSync(command, args, { env, stdio: quiet ? 'ignore' : 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.signal ?? result.status})`);
}

// Keep the controller alive to revoke both keys if a terminal prompt is interrupted.
async function prompt(command: string, args: string[]) {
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

function agentAvailable() {
  const result = spawnSync('ssh-add', ['-l'], { env, stdio: 'ignore' });
  if (result.error) throw result.error;
  if (result.status === 2) return false;
  if (result.status !== 0 && result.status !== 1) throw new Error('Cannot inspect SSH agent');
  return true;
}

function close() {
  // Attempt both revocations even if one agent is unavailable.
  try {
    if (agentAvailable()) run('ssh-add', ['-D']);
  } finally {
    run('gpgconf', ['--kill', 'gpg-agent']);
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
  throw new Error(usage);
}

function acquire(name: string, wait = true) {
  const fd = openSync(join(directory, name), 'a', 0o600);
  const result = spawnSync('flock', [...(wait ? [] : ['-n']), '-x', '3'], {
    stdio: ['ignore', 'ignore', 'inherit', fd],
  });
  if (result.status === 0) return fd;
  closeSync(fd);
  throw new Error(wait ? 'Cannot lock dev-keys session' : 'Another open is already running');
}

async function main() {
  const { action, seconds, duration } = parse(process.argv.slice(2));
  if (action === '--help') return console.log(usage);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // Serialize admission only. Close can request cancellation while an opener holds the session lock.
  const admission = acquire('admission');
  let lock: number;
  try {
    if (action === 'close') {
      writeFileSync(cancellation, '', { mode: 0o600 });
      lock = acquire('lock');
      try {
        close();
      } finally {
        closeSync(lock);
      }
      return console.log('Closed the dedicated SSH agent identities and GPG cache.');
    }
    lock = acquire('lock', false);
    rmSync(cancellation, { force: true });
  } finally {
    closeSync(admission);
  }
  try {
    const tty = spawnSync('tty', [], { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
    if (tty.status !== 0) throw new Error('Open dev-keys from an interactive terminal');
    env.GPG_TTY = tty.stdout.trim();
    const key = spawnSync('git', ['config', '--get', 'user.signingkey'], { encoding: 'utf8' });
    if (key.status !== 0 || !key.stdout.trim()) throw new Error('Set Git user.signingkey first');
    close();
    try {
      if (!agentAvailable()) {
        rmSync(socket, { force: true });
        run('ssh-agent', ['-a', socket], true);
      }
      await prompt('ssh-add', [...(seconds ? ['-t', String(seconds)] : []), identity]);
      // GnuPG uses numeric TTLs. The manual-close mode gets a ceiling of about 68 years.
      const ttl = String(seconds || maximumSeconds);
      run(
        'gpg-agent',
        [
          '--daemon',
          '--no-allow-external-cache',
          '--default-cache-ttl',
          ttl,
          '--max-cache-ttl',
          ttl,
        ],
        true,
      );
      await prompt('gpg', [
        '--yes',
        '--pinentry-mode',
        'loopback',
        '--local-user',
        key.stdout.trim(),
        '--output',
        '/dev/null',
        '--detach-sign',
        '/dev/null',
      ]);
      run('ssh-add', ['-l'], true);
    } catch (error) {
      close();
      throw error;
    }
    console.log(
      seconds ? `Keys open for up to ${duration}.` : 'Keys open until closed or the agents exit.',
    );
  } finally {
    closeSync(lock);
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
