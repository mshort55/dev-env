import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import pty from 'node-pty';

test('close cancels an opener waiting at the GPG prompt and revokes both identities', {
  timeout: 10000,
}, async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dev-keys-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { HOME: home, PATH: home + ':' + process.env.PATH };
  // Model agent state in the fixture. Neither terminal can reach a real key or socket.
  const commands: Record<string, string> = {
    git: 'echo fixture',
    'ssh-add':
      'case "$1" in -l) test -f "$HOME/ssh";; -D) rm -f "$HOME/ssh";; *) touch "$HOME/ssh";; esac',
    gpgconf: 'rm -f "$HOME/gpg-loaded"',
    'gpg-agent': ':',
    gpg: 'touch "$HOME/gpg-loaded"; echo "Waiting for GPG passphrase"; read -r reply',
  };
  for (const [name, body] of Object.entries(commands))
    writeFileSync(join(home, name), '#!/bin/sh\n' + body + '\n', { mode: 0o700 });
  const script = resolve('scripts/commands/dev-keys.ts');
  const opener = pty.spawn(process.execPath, [script, 'open-indefinitely'], { env });
  t.after(() => {
    try {
      opener.kill();
    } catch {}
  });
  const exit = new Promise<number>((done) => opener.onExit((event) => done(event.exitCode)));
  await new Promise<void>((done) => {
    let data = '';
    opener.onData((chunk) => {
      data += chunk;
      if (data.includes('Waiting for GPG passphrase')) done();
    });
  });
  assert.ok(existsSync(join(home, 'ssh')));
  await promisify(execFile)(process.execPath, [script, 'close'], { env, timeout: 4000 });
  assert.notEqual(await exit, 0);
  assert.ok(!existsSync(join(home, 'ssh')));
  assert.ok(!existsSync(join(home, 'gpg-loaded')));
});

test('dev-keys sends help to stdout and invalid invocations to stderr', () => {
  const script = resolve('scripts/commands/dev-keys.ts');
  const help = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: dev-keys/);
  assert.equal(help.stderr, '');
  for (const args of [[], ['unknown'], ['open', '0h'], ['close', 'extra']]) {
    const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Usage: dev-keys/);
  }
});
