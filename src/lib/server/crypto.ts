// Tokens, digests, and derived keys. Uses only node:crypto so tests can import it.
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';

const slugKeyInfo = 'slip/slug-candidates/v1';
// 32 letters and digits without the look-alikes l, o, 0, and 1: 5 bits per character.
const slugAlphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
const slugCandidateLength = 8;

// HKDF-SHA256 over SLIP_SECRET, one key per purpose.
export function deriveKey(secret: string, info: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.alloc(0), info, 32));
}

export function slugKey(secret: string): Buffer {
  return deriveKey(secret, slugKeyInfo);
}

// A link token carries 192 random bits as 32 base64url characters.
export function newLinkToken(): string {
  return randomBytes(24).toString('base64url');
}

export function tokenDigest(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

// The slug to try for a blank Short URL field. The same owner, request, and attempt
// always give the same candidate, so a retried request asks for the same slug.
export function slugCandidate(key: Buffer, ownerId: string, requestId: string, attempt: number): string {
  const mac = createHmac('sha256', key).update(`${ownerId}:${requestId}:${attempt}`).digest();
  let bits = 0n;
  for (const byte of mac.subarray(0, 5)) bits = (bits << 8n) | BigInt(byte);
  let slug = '';
  for (let index = slugCandidateLength - 1; index >= 0; index -= 1) {
    slug += slugAlphabet[Number((bits >> BigInt(index * 5)) & 31n)];
  }
  return slug;
}

// Bind the sealed token to its owner and link. A fresh nonce precedes the GCM tag and ciphertext.
export function sealToken(key: Buffer, context: string, token: string): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
}

export function openToken(key: Buffer, context: string, sealed: Buffer): string {
  const cipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([cipher.update(sealed.subarray(28)), cipher.final()]).toString('utf8');
}

// Separate from deterministic slug generation. This survives removal of the account association.
export function claimKey(secret: string, owner: string, request: string): Buffer {
  return createHmac('sha256', deriveKey(secret, 'slip/slug-claims/v1')).update(owner + ':' + request).digest();
}

export function receiptKey(secret: string): Buffer {
  return deriveKey(secret, 'slip/publish-receipts/v1');
}

export function verifiedToken(key: Buffer, owner: string, id: string, sealed: Buffer, digest: Buffer) {
  const token = openToken(key, owner + ':' + id, sealed);
  if (!tokenDigest(token).equals(digest)) throw Error('Inconsistent link');
  return token;
}
