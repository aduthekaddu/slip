import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect } from '@playwright/test';
import { runner } from './env.ts';
export function workerEnvironment() {
  return {
    DATABASE_URL: runner.databaseUrl,
    SUPABASE_URL: process.env.SUPABASE_URL,
    SLIP_STORAGE_KEY: process.env.SLIP_STORAGE_KEY,
  };
}
export async function cleanup() {
  await promisify(execFile)(process.execPath, ['scripts/cleanup-shares.ts'], { env: workerEnvironment() });
}
export async function control(action: string) {
  return (await fetch(process.env.SLIP_RELAY! + action)).text();
}
export async function paused() {
  await expect.poll(() => control('status')).toBe('paused');
}
