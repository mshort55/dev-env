import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { checkScriptStructure } from '../scripts/lib/script-structure.ts';

const guard = `if (import.meta.main) {
  try { main(); }
  catch (error) { console.error(error); process.exitCode = 1; }
}`;
const entry = 'function main() {}\n';
const executable = entry + guard;

function mainWithNestedSteps(steps: number) {
  return `function main() {
  if (process.env.RUN) {
    [1].forEach(() => {
      ${'step();\n'.repeat(steps)}
    });
  }
}
${guard}`;
}

test('script structure accepts each role and gives a repair at the offending line', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dev-env-script-structure-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'tsconfig.json'), '{}');
  const fixtures: [string, string, string?][] = [
    ['scripts/check.ts', executable],
    ['scripts/discover.ts', 'export function discover() {}\n' + executable],
    ['scripts/setup/simple.ts', '#!/usr/bin/env node\n' + executable],
    ['scripts/setup/at-limit.ts', mainWithNestedSteps(38)],
    [
      'scripts/setup/over-limit.ts',
      mainWithNestedSteps(39),
      '1  main contains 41 statements (limit 40). Extract a named workflow step into a local function.',
    ],
    [
      'scripts/setup/long-helper.ts',
      `function step() { ${'work();'.repeat(41)} }\nfunction main() { step(); }\n${guard}`,
    ],
    [
      'scripts/commands/status.ts',
      executable
        .replace('try { main()', 'try { process.exitCode = main()')
        .replace('function main() {}', 'function main() { return 0; }'),
    ],
    [
      'scripts/container/async.ts',
      'async ' + executable.replace('try { main()', 'try { await main()'),
    ],
    [
      'verifications/verify.ts',
      'async function main() {return 0;}\n' +
        guard.replace('try { main()', 'try { process.exitCode = await main()'),
    ],
    ['verifications/scripts/build.ts', 'export function build() {}\n' + executable],
    [
      'scripts/lib/data.ts',
      'import type {Stats} from "node:fs";\ntype N = number;\nconst values = { sample: [true, null, -5] } as const;\nexport function get() {return values;}',
    ],
    ['verifications/lib/fixture.ts', 'export function fixture() {}'],
    ['tests/fixture.test.ts', 'test("example", () => {});'],
    ['scripts/loose.ts', executable, '1  Move the executable'],
    ['.tools/loose.mts', executable, '1  Move the executable'],
    ['scripts/setup/unguarded.ts', entry, '1  End the executable'],
    [
      'scripts/setup/nested.ts',
      'function main() {if (import.meta.main) main();}',
      '1  End the executable',
    ],
    ['scripts/setup/misplaced.ts', executable + '\nwork();', '2  Move the direct-run guard'],
    ['scripts/setup/no-main.ts', guard, '1  Define function main()'],
    [
      'scripts/setup/late-helper.ts',
      entry + 'function helper() {}\n' + guard,
      '2  Define function main()',
    ],
    ['scripts/setup/early.ts', 'start();\n' + executable, '1  Move module-scope work into main()'],
    [
      'scripts/commands/init.ts',
      'const options = {path: [makeDirectory()]};\n' + executable,
      '1  Keep only fixed literal constants',
    ],
    [
      'scripts/lib/env.ts',
      'const home = process.env.HOME;',
      '1  Keep only fixed literal constants',
    ],
    ['scripts/lib/mutable.ts', 'let value = 0;', '1  Keep only fixed literal constants'],
    ['scripts/lib/run.ts', 'initialize();', '1  Move module-scope work into an exported function'],
    [
      'scripts/lib/order.ts',
      'export function helper() {}\nimport "example";',
      '2  Order declarations',
    ],
    ['scripts/lib/guard.ts', executable, '2  Move module-scope work into an exported function'],
    ['scripts/setup/empty.ts', entry + 'if (import.meta.main) {}', '2  Call main() in try'],
    [
      'scripts/setup/no-catch.ts',
      entry + 'if (import.meta.main) { main(); }',
      '2  Call main() in try',
    ],
    ['scripts/setup/async-missing-await.ts', 'async ' + executable, '2  Call main() in try'],
    [
      'scripts/setup/wrong-main.ts',
      executable.replace('try { main()', 'try { helper()'),
      '2  Call main() in try',
    ],
    [
      'scripts/setup/swallow.ts',
      executable.replace('process.exitCode = 1;', ''),
      '2  Call main() in try',
    ],
  ];
  for (const [path, content] of fixtures) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  const problems = checkScriptStructure(
    root,
    fixtures.map(([path]) => path),
  );
  for (const [path, , repair] of fixtures) {
    const found = problems.filter((problem) => problem.startsWith(path + ':'));
    if (repair)
      assert.ok(
        found.some((message) => message.startsWith(path + ':' + repair)),
        found.join('\n') || path,
      );
    else assert.deepEqual(found, [], path);
  }
});

test('the normal lint command reports misplaced scripts and oversized main functions', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dev-env-lint-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = resolve(import.meta.dirname, '..');
  cpSync(join(repo, 'scripts'), join(root, 'scripts'), { recursive: true });
  for (const path of ['tsconfig.json', 'package.json', '.gitignore'])
    cpSync(join(repo, path), join(root, path));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'));
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
  writeFileSync(join(root, 'scripts/misplaced.ts'), executable);
  writeFileSync(join(root, 'scripts/setup/over-limit.ts'), mainWithNestedSteps(39));
  const result = spawnSync(process.execPath, ['scripts/check.ts', 'lint'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes('scripts/misplaced.ts:1  Move the executable'), result.stderr);
  assert.match(result.stderr, /scripts\/setup\/over-limit\.ts:1  main contains 41 statements/);
});
