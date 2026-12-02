import { printUsage } from '../../scripts/lib/usage.ts';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import pty from 'node-pty';

function parse(args: string[]) {
  let transcript = '';
  let timeout = 30;
  const steps: { expect: string; send?: string }[] = [];
  let i = 0;
  for (; i < args.length && args[i] !== '--'; i += 2) {
    const option = args[i],
      value = args[i + 1];
    if (value === undefined) return `missing value for ${option}`;
    switch (option) {
      case '--transcript':
        transcript = value;
        break;
      case '--timeout':
        timeout = Number(value);
        break;
      case '--expect':
        steps.push({ expect: value });
        break;
      case '--send':
      case '--send-file': {
        const step = steps.at(-1);
        if (!step || step.send !== undefined) return `${option} without --expect`;
        step.send = option === '--send' ? value : readFileSync(value, 'utf8').replace(/\r?\n$/, '');
        break;
      }
      default:
        return `unknown argument: ${option}`;
    }
  }
  if (!transcript) return '--transcript is required';
  if (!Number.isFinite(timeout) || timeout < 0) return 'invalid timeout';
  if (args[i] !== '--' || !args[i + 1]) return 'missing command after --';
  return { transcript, timeout, steps, command: args.slice(i + 1) };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help')
    return printUsage(
      'pty-run.ts --transcript FILE [--timeout SECONDS] [--expect TEXT [--send TEXT | --send-file FILE]]... -- COMMAND [ARG...]',
    );
  const options = parse(args);
  if (typeof options === 'string') {
    console.error(options);
    return 2;
  }
  const { transcript, timeout, steps, command } = options;
  mkdirSync(dirname(transcript), { recursive: true });
  const child = pty.spawn(command[0], command.slice(1), { cwd: process.cwd(), env: process.env });
  const chunks: string[] = [];
  let buffer = '',
    index = 0,
    expired = false;
  child.onData((chunk) => {
    chunks.push(chunk);
    buffer += chunk;
    while (index < steps.length) {
      const { expect, send } = steps[index];
      const position = buffer.indexOf(expect);
      if (position < 0) break;
      buffer = buffer.slice(position + expect.length);
      index++;
      if (send !== undefined) child.write(send + '\n');
    }
  });
  const deadline = setTimeout(() => {
    expired = true;
    child.kill('SIGKILL');
  }, timeout * 1000);
  const status = await new Promise<number>((resolve) =>
    child.onExit(({ exitCode, signal }) => resolve(signal ? 128 + signal : exitCode)),
  );
  clearTimeout(deadline);
  const missed = expired || index !== steps.length;
  if (missed)
    chunks.push(
      `\n[pty_run timeout or missed prompt waiting for: ${steps[index]?.expect ?? ''}]\n`,
    );
  writeFileSync(transcript, chunks.join(''), { mode: 0o600 });
  if (missed) {
    console.error(`PTY timed out or missed a prompt. See ${transcript}`);
    return 1;
  }
  return status;
}

if (import.meta.main) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
