import { createHash, randomBytes } from 'node:crypto'

/** API token helpers (the password hashing is `kernel/passwords.ts`). */

/**
 * Generates a random secret token: `<prefix>_<32 random bytes, base64url>`.
 * Prefix `shd` for API tokens (lets secret scanners recognise them). Sessions are Better Auth's (auth.ts).
 */
export function generateToken(prefix: 'shd'): string {
  return `${prefix}_${randomBytes(32).toString('base64url')}`
}

/**
 * SHA-256 hex digest of a raw token. API token hashes are stored this way,
 * so a database leak does not leak usable credentials. Fast hash is fine: tokens are high-entropy.
 */
export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex')
}
