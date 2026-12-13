import { argon2id, hash, verify } from 'argon2';
import { tokenDigest } from './crypto.ts';

export function validPassword(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= 256;
}

export function cookieFor(token: string) {
  return '__Host-slip-' + tokenDigest(token).toString('hex').slice(0, 24);
}

let active = 0;
async function bounded<T>(work: () => Promise<T>) {
  if (active >= 3) return null;
  active++;
  try {
    return await work();
  } finally {
    active--;
  }
}
export const makeHash = (password: string) =>
  bounded(() => hash(password, { type: argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 }));
export const matches = (encoded: string, password: string) => bounded(() => verify(encoded, password));
