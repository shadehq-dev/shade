import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto'
import { brotliDecompressSync } from 'node:zlib'
import { canonicalJson } from '../canonical-json.ts'

/*
 * What a package's signature and hash are made of (decision 0011, points 5 and 6): the canonical JSON of the file, an
 * Ed25519 signature over it without its `signature`, and SHA-256 of all of it. In the kernel so `trustOf`
 * (`trust.ts`) can work trust out from the package alone; the module manager's `signatures.ts` builds on it (its
 * errors, key parsing, key pairs and signing). Node's own crypto: no dependency. Server only.
 */

/** A trusted key as the configuration gives it: a name and the raw 32-byte Ed25519 public key in base64. */
export interface TrustedModuleKey {
  name: string
  publicKey: string
}

/** What is signed: the file without its `signature`. */
export function signedBytes(file: object & { readonly signature?: unknown }): Buffer {
  const { signature: _signature, ...rest } = file
  return Buffer.from(canonicalJson(rest), 'utf8')
}

/** A raw Ed25519 public key (base64) as Node's key object. Throws when it is not one. */
export const publicKeyOf = (raw: string): KeyObject => createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(raw, 'base64').toString('base64url') }, format: 'jwk' })

/** Whether `value` (base64) is the key's Ed25519 signature of the file as it is now. */
export function signatureMatches(file: Readonly<Record<string, unknown>>, key: TrustedModuleKey, value: unknown): boolean {
  const bytes = typeof value === 'string' ? Buffer.from(value, 'base64') : Buffer.alloc(0)
  if (bytes.length !== 64) return false
  try {
    return verify(null, signedBytes(file), publicKeyOf(key.publicKey), bytes)
  } catch {
    return false
  }
}

/**
 * The name of the trusted key that signed the file as it is now, or null: no signature, a key the instance doesn't
 * trust, or a signature that doesn't match (the file changed after signing). Never throws.
 */
export function verifiedSigner(file: Readonly<Record<string, unknown>>, trusted: readonly TrustedModuleKey[]): string | null {
  const signature = file.signature as { key?: unknown, value?: unknown } | null | undefined
  if (!signature || typeof signature !== 'object' || typeof signature.key !== 'string') return null
  const known = trusted.find(candidate => candidate.name === signature.key)
  return known && signatureMatches(file, known, signature.value) ? known.name : null
}

/** SHA-256 (hex) of the canonical JSON of the whole package, signature included: what an approval is for. */
export const packageHash = (file: Readonly<Record<string, unknown>>): string => createHash('sha256').update(canonicalJson(file), 'utf8').digest('hex')

/** The first 8 hex characters of SHA-256 of a raw public key's bytes: how the admin names a key beside its name. */
export const keyFingerprint = (publicKey: string): string => createHash('sha256').update(Buffer.from(publicKey, 'base64')).digest('hex').slice(0, 8)

/**
 * The full SHA-256 (64 hex) of a raw public key's bytes: how a revocation list names a key (decision 0019 point 6.4,
 * batch RS6b), so a revoked id (`main-2` and so on) is bound to its key's bytes, not to a name another key may take.
 */
export const keyFingerprintFull = (publicKey: string): string => createHash('sha256').update(Buffer.from(publicKey, 'base64')).digest('hex')

/**
 * The content of a packed package envelope: Brotli-decompresses `data` and parses the JSON. Returns null when the
 * envelope is not packed or does not decompress. Used by `trustOf` to read fields (`kind`, `name`) that live inside
 * the compressed blob; the signature and hash are computed over the envelope itself, never the content.
 */
export function unpackedContent(file: Readonly<Record<string, unknown>>): Record<string, unknown> | null {
  if (file.encoding !== 'brotli+base64' || typeof file.data !== 'string') return null
  try {
    return JSON.parse(brotliDecompressSync(Buffer.from(file.data, 'base64')).toString('utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}
