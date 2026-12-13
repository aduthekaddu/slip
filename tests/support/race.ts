// A controlled pause for two requests that must collide. One connection holds a lock the
// requests need, a second watches Postgres until both are waiting for it, and only then
// does the holder commit. Without the pause the two requests would rarely overlap.
import postgres from 'postgres';
import { runner } from './env.ts';

const waitTimeoutMs = 30_000;

export async function underLock<T>(lock: string, waiters: number, start: () => Promise<T>[]): Promise<T[]> {
  const holder = postgres(runner.databaseUrl, { max: 1, onnotice: () => {} });
  const watcher = postgres(runner.databaseUrl, { max: 1, onnotice: () => {} });
  let pending: Promise<T>[] = [];
  try {
    await holder.begin(async (sql) => {
      await sql.unsafe(lock);
      pending = start();
      const deadline = Date.now() + waitTimeoutMs;
      for (;;) {
        const [row] = await watcher<{ waiting: number }[]>`
          select count(*)::int as waiting
          from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock' and pid <> pg_backend_pid()
        `;
        const waiting = row?.waiting ?? 0;
        if (waiting >= waiters) return;
        if (Date.now() > deadline) {
          throw new Error(`Only ${waiting} of ${waiters} requests waited for the lock within 30 s.`);
        }
        await new Promise((done) => setTimeout(done, 100));
      }
    });
    return await Promise.all(pending);
  } finally {
    await Promise.allSettled(pending);
    await watcher.end({ timeout: 5 });
    await holder.end({ timeout: 5 });
  }
}
