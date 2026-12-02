import { execFileSync } from 'node:child_process';

export function run(program: string, ...args: string[]) {
  execFileSync(program, args, { stdio: 'inherit' });
}
