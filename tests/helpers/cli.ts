import { spawnSync, type SpawnSyncOptions } from 'node:child_process';

export function runCli(
  args: string[],
  options: Pick<SpawnSyncOptions, 'cwd' | 'env' | 'timeout'> = {},
) {
  const result = spawnSync(process.execPath, args, { ...options, encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
}
