import { spawnSync } from 'node:child_process';
import { accessSync, constants, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { discover } from './discover.ts';

function requireTools(...names: string[]) {
  const missing = names.filter(
    (name) =>
      !(process.env.PATH || '').split(delimiter).some((dir) => {
        try {
          accessSync(join(dir, name), constants.X_OK);
          return true;
        } catch {
          return false;
        }
      }),
  );
  if (missing.length) throw new Error('Missing required tools: ' + missing.join(', '));
}

function run(command: string, ...args: string[]) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited ${result.status ?? result.signal}`);
}

function availableChecks(root: string): Record<string, () => void | Promise<void>> {
  const node = process.execPath;
  const biome = join(root, 'node_modules/.bin/biome');
  let cachedFiles: string[] | undefined;
  function typescriptFiles() {
    cachedFiles ??= discover(root).typescript;
    return cachedFiles;
  }
  return {
    lint: async () => {
      const { checkScriptStructure } = await import('./lib/script-structure.ts');
      const files = typescriptFiles();
      const problems = checkScriptStructure(root, files);
      if (problems.length) console.error(problems.join('\n'));
      run(biome, 'lint', ...files);
      if (problems.length)
        throw new Error(`Script organization: ${problems.length} lint diagnostic(s)`);
    },
    'format-check': () => run(biome, 'format', ...typescriptFiles()),
    format: () => run(biome, 'format', '--write', ...typescriptFiles()),
    types: () => {
      const scratch = mkdtempSync(join(tmpdir(), 'dev-env-typecheck-'));
      try {
        const config = join(scratch, 'tsconfig.json');
        writeFileSync(
          config,
          JSON.stringify({
            extends: join(root, 'tsconfig.json'),
            compilerOptions: { typeRoots: [join(root, 'node_modules/@types')] },
            files: typescriptFiles().map((file) => join(root, file)),
            include: [],
          }),
        );
        run(node, 'node_modules/typescript/bin/tsc', '--project', config);
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    },
    tests: () => {
      const tests = typescriptFiles().filter(
        (path) => path.startsWith('tests/') && path.endsWith('.test.ts'),
      );
      if (!tests.length) throw new Error('No test files found');
      run(node, '--test', ...tests);
    },
    jira: () => {
      requireTools('claude', 'codex', 'python3');
      run('python3', '-c', 'import jira_mcp_server');
      run(node, '--test', 'tests/jira-mcp.ts');
    },
    lifecycle: () => {
      requireTools('curl', 'sh');
      run(node, '--test', 'tests/codex-install-lifecycle.ts');
    },
    bootstrap: () => run(node, 'verifications/verify.ts', '--bootstrap-only'),
    image: () => run(node, 'verifications/scripts/build-image.ts', 'docker'),
    integration: () => run(node, 'verifications/verify.ts'),
    mcp: () => {
      requireTools('codex', 'uv', 'uvx');
      run(node, 'verifications/scripts/check-mcp.ts');
    },
  };
}
async function main() {
  const root = resolve(import.meta.dirname, '..');
  process.chdir(root);
  const checks = availableChecks(root);
  let names = process.argv.slice(2);
  if (names.length === 0)
    names = ['lint', 'format-check', 'types', 'tests', 'lifecycle', 'jira', 'integration', 'mcp'];
  if (names.length === 1 && (names[0] === '--list' || names[0] === '--help')) {
    console.log(Object.keys(checks).join('\n'));
  } else if (names.some((name) => !Object.hasOwn(checks, name))) {
    console.error('Select checks from: ' + Object.keys(checks).join(', '));
    return 2;
  } else {
    const failures = [];
    for (const name of names) {
      console.log('Running ' + name);
      try {
        await checks[name]();
      } catch (error) {
        failures.push(name);
        console.error(error instanceof Error ? error.message : error);
      }
    }
    if (failures.length) {
      console.error('Failed checks:\n' + failures.join('\n'));
      return 1;
    }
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
