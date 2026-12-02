import { runCli } from './helpers/cli.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const runner = resolve(import.meta.dirname, '../scripts/check.ts');

test('source discovery is lazy and shared by selected checks', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dev-env-discover-checks-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, 'calls');
  writeFileSync(
    join(dir, 'git'),
    '#!/bin/sh\necho "$1" >> "$GIT_CALLS"\nprintf "scripts/check.ts\\0"\n',
    { mode: 0o700 },
  );
  const env = { ...process.env, PATH: dir + ':' + process.env.PATH, GIT_CALLS: log };
  const list = runCli([runner, '--list'], { env });
  assert.equal(list.status, 0, list.stderr);
  assert.equal(existsSync(log), false);
  const check = runCli([runner, 'format-check', 'types'], { env });
  assert.equal(check.status, 0, check.stderr);
  assert.equal(readFileSync(log, 'utf8'), 'ls-files\n');
});

test('selected checks report missing prerequisites and still run the next check', () => {
  const result = runCli([runner, 'mcp', 'types'], { env: { ...process.env, PATH: '' } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing required tools: .*codex/);
  assert.match(result.stdout, /^Running types$/m);
  assert.match(result.stderr, /Failed checks:[\s\S]*mcp/);
});

test('types checks all discovered extensions inside a hidden source directory', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'dev-env-types-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const root = resolve(import.meta.dirname, '..');
  cpSync(join(root, 'scripts'), join(cwd, 'scripts'), { recursive: true });
  for (const name of ['tsconfig.json', 'package.json']) cpSync(join(root, name), join(cwd, name));
  symlinkSync(join(root, 'node_modules'), join(cwd, 'node_modules'));
  assert.equal(spawnSync('git', ['init', '-q'], { cwd }).status, 0);
  mkdirSync(join(cwd, '.tools'));
  for (const ext of ['ts', 'mts', 'cts'])
    writeFileSync(join(cwd, '.tools/tool.' + ext), 'const answer: number = "invalid";');
  const result = runCli(['scripts/check.ts', 'types'], { cwd });
  assert.equal(result.status, 1);
  for (const ext of ['ts', 'mts', 'cts'])
    assert.ok(result.stdout.includes('.tools/tool.' + ext + '('), result.stdout);
});
