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

/**
 * How many passwords are hashed at once in this process. Each hash takes about 128 MiB (128·N·r bytes); a burst of
 * sign-ins without a limit makes the allocation fail ("Deriving bits failed") instead of waiting its turn. The API
 * sets it from PASSWORD_HASH_CONCURRENCY at start (`limitPasswordHashing`); the rest wait in line, first come first.
 */
export const DEFAULT_PASSWORD_HASH_CONCURRENCY = 2
let hashLimit = DEFAULT_PASSWORD_HASH_CONCURRENCY
let hashing = 0
const waiting: (() => void)[] = []

/** Sets how many passwords may be hashed at once (at least 1). Those waiting start when a place frees up. */
export function limitPasswordHashing(concurrency: number): void {
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('The password hashing limit must be a whole number of at least 1')
  hashLimit = concurrency
  while (hashing < hashLimit && waiting.length) {
    hashing++
    waiting.shift()!()
  }
}

async function inTurn<T>(task: () => Promise<T>): Promise<T> {
  if (hashing < hashLimit) hashing++
  else await new Promise<void>(resolve => waiting.push(resolve))
  try {
    return await task()
  } finally {
    // A place that frees up goes straight to the next in line (so a newcomer cannot take it in between), unless the
    // limit was lowered meanwhile.
    const next = hashing <= hashLimit ? waiting.shift() : undefined
    if (next) next()
    else hashing--
  }
}

function scrypt(password: string, salt: Buffer, keyLength: number, options: ScryptOptions): Promise<Buffer> {
  return inTurn(() => new Promise((resolve, reject) => {
    scryptCallback(password, salt, keyLength, options, (error, key) => (error ? reject(error) : resolve(key)))
  }))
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
 * Returns false for a wrong password and for malformed hashes, including parameters scrypt refuses. Anything else
 * that goes wrong (the memory for the hash could not be allocated, say) is thrown, not reported as a wrong password:
 * a sign-in then fails as a server error (recorded in the error log, decision 0054) instead of telling an editor
 * their correct password is wrong.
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
  let actual: Buffer
  try {
    actual = await scrypt(password, salt, expected.length, { N, r, p, maxmem: maxmem(N, r) })
  } catch (error) {
    if ((error as { code?: string }).code === 'ERR_CRYPTO_INVALID_SCRYPT_PARAMS') return false
    throw error
  }
  return timingSafeEqual(actual, expected)
}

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
