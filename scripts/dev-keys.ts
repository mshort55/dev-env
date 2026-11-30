#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const usage =
  'Usage: dev-keys open <duration> | open-indefinitely | close\nUse whole minutes or hours, e.g. 15m or 2h.';
const [action, duration, ...extra] = process.argv.slice(2);
const directory = join(homedir(), '.ssh/dev-keys');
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
  const child = spawn(command, args, { env, stdio: 'inherit' });
  const signals = ['SIGINT', 'SIGHUP', 'SIGTERM'] as const;
  const cancel = () => child.kill('SIGTERM');
  for (const signal of signals) process.on(signal, cancel);
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => {
        if (code === 0) resolve();
        else reject(new Error(`${command} failed (${signal ?? code})`));
      });
    });
  } finally {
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

async function main() {
  if (action === '--help' && !duration) return console.log(usage);
  const match = duration?.match(/^([1-9][0-9]*)([mh])$/);
  const seconds = match ? Number(match[1]) * (match[2] === 'h' ? 3600 : 60) : 0;
  if (
    extra.length ||
    !(action === 'open'
      ? match && seconds <= 2147483647
      : (action === 'close' || action === 'open-indefinitely') && duration === undefined)
  )
    throw new Error(usage);

  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const lock = openSync(join(directory, 'lock'), 'a', 0o600);
  try {
    // flock operates on the shared open file description held by this process.
    const locked = spawnSync('flock', ['-x', '3'], {
      stdio: ['ignore', 'ignore', 'inherit', lock],
    });
    if (locked.status !== 0) throw new Error('Cannot lock the dev-keys session');
    if (action === 'close') {
      close();
      return console.log('Closed the dedicated SSH agent identities and GPG cache.');
    }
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
      const ttl = String(seconds || 2147483647);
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
