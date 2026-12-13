import { createClient } from '@supabase/supabase-js';
export const bucket = 'slip-screenshots';
export function storage(url: string, key: string) {
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }).storage;
}
export async function setup(url: string, key: string) {
  const api = storage(url, key);
  const { data } = await api.getBucket(bucket);
  if (!data) {
    const { error } = await api.createBucket(bucket, {
      public: false,
      fileSizeLimit: 5242880,
      allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
    });
    if (error) throw Error('Could not create bucket');
  }
  const { data: config } = await api.getBucket(bucket);
  if (
    !config ||
    config.public !== false ||
    Number(config.file_size_limit) !== 5242880 ||
    config.allowed_mime_types?.sort().join(',') !== 'image/jpeg,image/png,image/webp'
  )
    throw Error('Expected a private screenshot bucket with type and size limits');
  return api.from(bucket);
}
