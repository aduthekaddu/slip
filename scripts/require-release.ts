import { reportDestination } from '../src/lib/server/report-url.ts';

if (process.env.NODE_ENV === 'production') {
  const env = process.env;
  for (const name of [
    'SLIP_ORIGIN', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SLIP_STORAGE_KEY',
    'DATABASE_URL', 'SLIP_SECRET', 'SLIP_APP_REGION', 'SLIP_SUPABASE_REGION',
  ]) {
    if (!env[name]?.trim()) throw Error('Missing ' + name);
  }
  if (env.SLIP_APP_REGION !== env.SLIP_SUPABASE_REGION) throw Error('Regions must match');
  if (env.SLIP_SECRET!.length < 32) throw Error('Invalid SLIP_SECRET');
  if (!reportDestination()) throw Error('Set SLIP_REPORT_MODE=queue or a loopback SLIP_REPORT_URL');
  if (!URL.canParse(env.SLIP_ORIGIN!) || new URL(env.SLIP_ORIGIN!).origin !== env.SLIP_ORIGIN ||
      !env.SLIP_ORIGIN.startsWith('https://')) throw Error('Expected an HTTPS origin');
  if (!URL.canParse(env.SUPABASE_URL!) || !URL.canParse(env.DATABASE_URL!)) throw Error('Invalid service URL');
}
