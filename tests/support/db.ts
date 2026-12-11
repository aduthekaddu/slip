import postgres from 'postgres';
import type { Sql } from 'postgres';
import { runner } from './env.ts';

export async function withDatabase<T>(use: (sql: Sql) => Promise<T>): Promise<T> {
  const sql = postgres(runner.databaseUrl, { max: 1, onnotice: () => {} });
  try {
    return await use(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}
