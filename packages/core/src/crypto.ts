import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from 'node:crypto'

/**
 * Password and token hashing.
 *
 * Passwords: **scrypt from `node:crypto`** — memory-hard, built into Node, zero dependencies,
 * which suits "a client owns the instance and any developer can take it over".
 * N=2^17, r=8, p=1, 32-byte key, 16-byte random salt, compared with `timingSafeEqual`.
 * Stored self-describing so parameters can change later:
 * `scrypt$N=131072,r=8,p=1$<salt b64>$<hash b64>`.
 */

const SCRYPT = { N: 2 ** 17, r: 8, p: 1 } as const
const KEY_LENGTH = 32
const SALT_LENGTH = 16

/**
 * Upper bounds accepted when parsing a stored hash, so a corrupted or hostile row cannot make
 * verification allocate gigabytes or run for minutes.
 */
const MAX = { N: 2 ** 20, r: 32, p: 16, keyLength: 128 } as const

function scrypt(password: string, salt: Buffer, keyLength: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keyLength, options, (error, key) => (error ? reject(error) : resolve(key)))
  })
}

/** scrypt needs 128·N·r bytes; Node's default `maxmem` (32 MiB) is below that for N=2^17. */
const maxmem = (N: number, r: number) => 128 * N * r * 2

/**
 * Hashes a plaintext password for storage in `users.password_hash`.
 * Generates a fresh random salt per call. Never log the input.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH)
  const { N, r, p } = SCRYPT
  const key = await scrypt(password, salt, KEY_LENGTH, { N, r, p, maxmem: maxmem(N, r) })
  return `scrypt$N=${N},r=${r},p=${p}$${salt.toString('base64')}$${key.toString('base64')}`
}

const HASH_PATTERN = /^scrypt\$N=(\d+),r=(\d+),p=(\d+)\$([A-Za-z0-9+/]+=*)\$([A-Za-z0-9+/]+=*)$/

/**
 * Checks `password` against a hash produced by `hashPassword`.
 * Parses the parameters from the stored string, recomputes, compares in constant time.
 * Returns false (never throws) for malformed hashes.
 */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const match = HASH_PATTERN.exec(hash)
  if (!match) return false
  const [N, r, p] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const salt = Buffer.from(match[4]!, 'base64')
  const expected = Buffer.from(match[5]!, 'base64')
  const powerOfTwo = N > 1 && (N & (N - 1)) === 0
  if (!powerOfTwo || N > MAX.N || r < 1 || r > MAX.r || p < 1 || p > MAX.p) return false
  if (salt.length === 0 || expected.length === 0 || expected.length > MAX.keyLength) return false
  try {
    const actual = await scrypt(password, salt, expected.length, { N, r, p, maxmem: maxmem(N, r) })
    return timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

let dummyHash: Promise<string> | undefined

/**
 * A valid hash of a random password, verified against when a login names an unknown user so the response
 * takes as long as for a real one (no account enumeration by timing). Computed once, on first use.
 */
export function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword(randomBytes(32).toString('hex'))
  return dummyHash
}

/**
 * Generates a random secret token: `<prefix>_<32 random bytes, base64url>`.
 * Prefixes: `vss` for sessions, `vsl` for API tokens (lets secret scanners recognise them).
 */
export function generateToken(prefix: 'vss' | 'vsl'): string {
  return `${prefix}_${randomBytes(32).toString('base64url')}`
}

/**
 * SHA-256 hex digest of a raw token. Session ids and API token hashes are stored this way,
 * so a database leak does not leak usable credentials. Fast hash is fine: tokens are high-entropy.
 */
export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex')
}
