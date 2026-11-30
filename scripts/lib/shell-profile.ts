import { execFileSync } from 'node:child_process';
import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { writeCredential } from './credential-file.ts';

export function ensureProfileLine(path: string, line: string, remove?: RegExp) {
  const directory = join(homedir(), '.config/dev-env');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const lock = openSync(join(directory, 'profile.lock'), 'a', 0o600);
  try {
    execFileSync('flock', ['-x', '3'], { stdio: ['ignore', 'ignore', 'inherit', lock] });
    const exists = lstatSync(path, { throwIfNoEntry: false }) !== undefined;
    const original = exists ? readFileSync(path, 'utf8') : '';
    let updated = remove ? original.replace(remove, '') : original;
    if (!updated.split('\n').includes(line)) {
      if (updated && !updated.endsWith('\n')) updated += '\n';
      updated += line + '\n';
    }
    if (updated !== original) {
      // Update the dotfile a profile symlink points to, preserving its mode.
      writeCredential(
        exists ? realpathSync(path) : path,
        updated,
        exists ? statSync(path).mode & 0o777 : 0o600,
      );
    }
  } finally {
    closeSync(lock);
  }
}
