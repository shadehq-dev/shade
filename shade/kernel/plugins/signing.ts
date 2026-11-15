import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto'

/*
 * What a package's signature and hash are made of (decision 0007, points 5 and 6): the canonical JSON of the file, an
 * Ed25519 signature over it without its `signature`, and SHA-256 of all of it. In the kernel so `trustOf`
 * (`trust.ts`) can work trust out from the package alone; the plugin manager's `signatures.ts` builds on it (its
 * errors, key parsing, key pairs and signing). Node's own crypto: no dependency. Server only.
 */

/** A trusted key as the configuration gives it: a name and the raw 32-byte Ed25519 public key in base64. */
export interface TrustedPluginKey {
  name: string
  publicKey: string
}

/** JSON with object keys sorted at every level: the same bytes for the same value, whatever order it was written in. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, member]) => member !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([key, member]) => `${JSON.stringify(key)}:${canonicalJson(member)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** What is signed: the file without its `signature`. */
export function signedBytes(file: object & { readonly signature?: unknown }): Buffer {
  const { signature: _signature, ...rest } = file
  return Buffer.from(canonicalJson(rest), 'utf8')
}

/** A raw Ed25519 public key (base64) as Node's key object. Throws when it is not one. */
export const publicKeyOf = (raw: string): KeyObject => createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(raw, 'base64').toString('base64url') }, format: 'jwk' })

/** Whether `value` (base64) is the key's Ed25519 signature of the file as it is now. */
export function signatureMatches(file: Readonly<Record<string, unknown>>, key: TrustedPluginKey, value: unknown): boolean {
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
export function verifiedSigner(file: Readonly<Record<string, unknown>>, trusted: readonly TrustedPluginKey[]): string | null {
  const signature = file.signature as { key?: unknown, value?: unknown } | null | undefined
  if (!signature || typeof signature !== 'object' || typeof signature.key !== 'string') return null
  const known = trusted.find(candidate => candidate.name === signature.key)
  return known && signatureMatches(file, known, signature.value) ? known.name : null
}

/** SHA-256 (hex) of the canonical JSON of the whole package, signature included: what an approval is for. */
export const packageHash = (file: Readonly<Record<string, unknown>>): string => createHash('sha256').update(canonicalJson(file), 'utf8').digest('hex')

/** The first 8 hex characters of SHA-256 of a raw public key's bytes: how the admin names a key beside its name. */
export const keyFingerprint = (publicKey: string): string => createHash('sha256').update(Buffer.from(publicKey, 'base64')).digest('hex').slice(0, 8)
