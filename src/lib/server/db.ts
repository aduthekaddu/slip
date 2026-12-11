import { DATABASE_URL } from 'astro:env/server';
import postgres from 'postgres';

let client: postgres.Sql | undefined;

// One pool per server process. Notices are dropped so nothing about a query reaches the log.
export function db(): postgres.Sql {
  client ??= postgres(DATABASE_URL, { max: 10, idle_timeout: 30, connect_timeout: 10, onnotice: () => {} });
  return client;
}
