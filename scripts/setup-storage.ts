import { setup } from './bucket.ts';
const { SUPABASE_URL, SLIP_STORAGE_KEY } = process.env;
if (!SUPABASE_URL || !SLIP_STORAGE_KEY) throw Error('Set SUPABASE_URL and SLIP_STORAGE_KEY');
await setup(SUPABASE_URL, SLIP_STORAGE_KEY);
console.log('Private screenshot bucket verified');
