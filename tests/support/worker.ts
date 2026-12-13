import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runner } from './env.ts';
export async function cleanup() {
  await promisify(execFile)(process.execPath, ['scripts/cleanup-shares.ts'], {
    env: {
      DATABASE_URL: runner.databaseUrl,
      SUPABASE_URL: process.env.SUPABASE_URL,
      SLIP_STORAGE_KEY: process.env.SLIP_STORAGE_KEY,
    },
  });
}
