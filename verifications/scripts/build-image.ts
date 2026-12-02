import { printUsage } from '../../scripts/lib/usage.ts';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { constants } from 'node:os';
import { basename, join, resolve } from 'node:path';

const dockerfile = '.devcontainer/dev/Dockerfile';
type Engine = 'docker' | 'podman';

function buildArgs(repo: string) {
  const example = new Map(
    readFileSync(join(repo, '.env.example'), 'utf8')
      .split('\n')
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
  return Array.from(
    readFileSync(join(repo, dockerfile), 'utf8').matchAll(/^ARG (\w+)\s*$/gm),
    ([, name]) => {
      const value = example.get(name);
      if (value === undefined || value.includes('$'))
        throw new Error(`expected literal ${name} in .env.example`);
      return `${name}=${value}`;
    },
  );
}

async function command(engine: Engine, args: string[], stdout: string, stderr = stdout) {
  const out = openSync(stdout, 'w');
  const err = stderr === stdout ? out : openSync(stderr, 'w');
  try {
    const child = spawn(engine, args, { stdio: ['ignore', out, err] });
    let forwardedSignal: NodeJS.Signals | undefined;
    const forward = (signal: NodeJS.Signals) => {
      forwardedSignal = signal;
      child.kill(signal);
    };
    process.on('SIGTERM', forward);
    process.on('SIGINT', forward);
    try {
      await once(child, 'close');
      const signal = forwardedSignal ?? child.signalCode;
      const status = signal ? 128 + constants.signals[signal] : Number(child.exitCode !== 0);
      const engineStatus =
        child.exitCode ?? (child.signalCode ? 128 + constants.signals[child.signalCode] : 1);
      if (status) {
        const reason = signal ?? `exit ${engineStatus}`;
        console.error(`build-image: ${engine} ${args[0]} failed (${reason}); see ${stderr}`);
      }
      return { status, engineStatus };
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
        throw new Error(`${engine} is required`);
      throw error;
    } finally {
      process.off('SIGTERM', forward);
      process.off('SIGINT', forward);
    }
  } finally {
    closeSync(out);
    if (err !== out) closeSync(err);
  }
}

export async function buildImage(
  engine: Engine,
  runId: string,
  evidenceDir: string,
): Promise<number> {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}$/.test(runId))
    throw new Error('invalid image verification run ID');
  const out = join(evidenceDir, 'container-image');
  const tag = `dev-env:verify-${runId.slice(0, 64)}-${randomUUID()}`;
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const file = (name: string) => join(out, name);
  const repo = resolve(import.meta.dirname, '../..');
  const args = buildArgs(repo);
  writeFileSync(file('build-args.txt'), args.join('\n') + '\n');
  writeFileSync(
    file('build.env'),
    `engine=${engine}\ntag=${tag}\nenv_file=.env.example\ndockerfile=${dockerfile}\ncontainer_started=no\n`,
  );
  const version = await command(engine, ['version'], file('engine-version.txt'));
  if (version.status) return version.status;
  let status = 0;
  try {
    const build = await command(
      engine,
      [
        'build',
        '--file',
        join(repo, dockerfile),
        '--tag',
        tag,
        ...args.flatMap((arg) => ['--build-arg', arg]),
        repo,
      ],
      file('build.log'),
    );
    writeFileSync(file('build.exit'), `${build.engineStatus}\n`);
    status = build.status;
    if (status === 0) {
      const inspection = await command(
        engine,
        ['image', 'inspect', '--format', '{{.Id}}', tag],
        file('image-id.txt'),
      );
      status = inspection.status;
    }
  } finally {
    const removal = await command(engine, ['rmi', tag], file('rmi.out'), file('rmi.err'));
    // An interruption during cleanup also interrupts verification.
    if (!status || removal.status > 1) status = removal.status;
  }
  if (status) return status;
  writeFileSync(
    file('side-effects.txt'),
    `engine=${engine}\ntag=${tag}\nimage_removed=yes\ncontainer_started=no\nenv_file=.env.example\nlatest_tag_used=no\nbuild_exit=0\n`,
  );
  console.log(`built feature=container-image evidence=${out}`);
  return 0;
}

async function main() {
  const [engine, runDirectory, ...extra] = process.argv.slice(2);
  if ((engine !== 'docker' && engine !== 'podman') || extra.length) {
    return printUsage('node verifications/scripts/build-image.ts docker|podman [RUN_EVIDENCE_DIR]');
  } else {
    const evidence = runDirectory
      ? resolve(runDirectory)
      : resolve(import.meta.dirname, '../evidence', randomUUID());
    const runId = basename(evidence);
    console.log(`image engine=${engine} evidence=${evidence}`);
    return buildImage(engine, runId, evidence);
  }
}

if (import.meta.main) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
