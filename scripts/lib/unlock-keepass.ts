import { openSync, writeSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { ReadStream } from 'node:tty';
import { Writable } from 'node:stream';
import { loadKeePass } from './keepass.ts';

export async function unlock(path: string) {
  let tty: ReadStream | undefined;
  let promptFd = 2;
  try {
    const fd = openSync('/dev/tty', 'r+');
    tty = new ReadStream(fd);
    promptFd = fd;
  } catch {
    // A detached process can still receive password lines on stdin.
  }
  const reader = createInterface({
    input: tty ?? process.stdin,
    terminal: Boolean(tty),
    output: new Writable({
      write(_chunk, _encoding, done) {
        done();
      },
    }),
  });
  let cancelled = false;
  reader.on('SIGINT', () => {
    cancelled = true;
    reader.close();
  });
  const lines = reader[Symbol.asyncIterator]();
  try {
    for (let attempt = 1; attempt <= 3; attempt++) {
      writeSync(promptFd, 'Enter KeePass master password: ');
      const line = await lines.next();
      writeSync(promptFd, '\n');
      if (cancelled || line.done) {
        console.error('⚠️  Bootstrap cancelled');
        return;
      }
      try {
        return await loadKeePass(path, line.value);
      } catch (error) {
        console.error(
          attempt < 3
            ? `⚠️  Error: Incorrect password. ${3 - attempt} attempt(s) remaining.`
            : `⚠️  Error: Failed to open database after 3 attempts: ${error}`,
        );
      }
    }
  } finally {
    reader.close();
    tty?.destroy();
  }
}
