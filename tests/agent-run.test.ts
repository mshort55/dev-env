import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { codexWorkspaceArgs, openGrant, project } from '../scripts/container/agent-run.ts';

test('restricted sessions grant only selected projects and the real docs directory', {
  skip: process.platform !== 'linux',
}, (t) => {
  const base = mkdtempSync(join(tmpdir(), 'agent-run-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const repos = join(base, 'Repos');
  const workspace = join(base, 'UbuntuSync');
  const docs = join(workspace, 'docs');
  const checkout = join(repos, 'widget');
  const nested = join(checkout, 'src');
  const trusted = join(repos, 'admin/dev-env');
  const cli = join(workspace, 'npm-clis');
  for (const dir of [
    join(checkout, '.git'),
    nested,
    join(trusted, '.git'),
    cli,
    docs,
    join(workspace, '.git'),
  ]) {
    mkdirSync(dir, { recursive: true });
  }
  symlinkSync(repos, join(workspace, 'Repos'));
  const roots = [repos, workspace];
  const denied = [trusted, cli];
  const resolveProject = (path: string) => project(path, true, roots, docs);

  assert.equal(resolveProject(nested), checkout);
  assert.equal(resolveProject(join(workspace, 'Repos/widget')), checkout);
  assert.equal(resolveProject(docs), docs);
  for (const path of [checkout, docs]) closeSync(openGrant(path, roots, denied));
  for (const path of [repos, workspace, base]) assert.throws(() => resolveProject(path));
  for (const path of [
    trusted,
    join(trusted, '.git'),
    join(repos, 'admin'),
    join(workspace, 'Repos/admin/dev-env'),
    cli,
  ]) {
    assert.throws(() => openGrant(resolveProject(path), roots, denied), /Refusing writable access/);
  }
  symlinkSync(trusted, join(checkout, 'link'));
  assert.throws(() => openGrant(resolveProject(join(checkout, 'link')), roots, denied));
  const swapped = join(repos, 'swapped');
  symlinkSync(trusted, swapped);
  assert.throws(() => openGrant(swapped, roots, denied));
});

test('Codex resolves a writable project, shared docs and an additional checkout on first launch', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'agent-run-codex-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const [home, project, docs, extra] = ['home', 'project', 'docs', 'second checkout'].map((name) =>
    join(base, name),
  );
  for (const dir of [home, project, docs, extra]) mkdirSync(dir);
  const result = spawnSync(
    'codex',
    [...codexWorkspaceArgs(project, [project, docs, extra]), 'debug', 'prompt-input'],
    {
      cwd: project,
      env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: home },
      encoding: 'utf8',
    },
  );
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT')
    return t.skip('Codex CLI is not installed');
  assert.equal(result.status, 0, result.stderr);
  assert.ok(
    result.stdout.includes('sandbox_mode` is `workspace-write`'),
    'Codex did not select workspace-write',
  );
  const writable = result.stdout.match(/The writable roots are [^\n\\]+/)?.[0];
  for (const dir of [project, docs, extra])
    assert.ok(writable?.includes(dir), `Missing writable root ${dir}`);
});

test('a missing launcher option value reports usage before switching users', () => {
  const run = spawnSync(process.execPath, ['scripts/container/agent-run.ts', '--also'], {
    encoding: 'utf8',
  });
  assert.equal(run.status, 2);
  assert.equal(run.stdout, '');
  assert.match(run.stderr, /--also requires a directory/);
});
