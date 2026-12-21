import { createHash, randomBytes } from 'node:crypto';

/** URL-safe random secret with `bytes` of entropy. */
export function randomSecret(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/**
 * SHA-256 for high-entropy secrets (session ids, API tokens).
 * Passwords never use this; they use Argon2id (auth/password.ts).
 */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Short, unambiguous ids for display, e.g. "TG-7KQ2MX9P". */
export function shortId(prefix: string, length = 8): string {
  const bytes = randomBytes(length);
  let out = '';
  for (const b of bytes) out += ID_ALPHABET[b % ID_ALPHABET.length];
  return `${prefix}-${out}`;
}
