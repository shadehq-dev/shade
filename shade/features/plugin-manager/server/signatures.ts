import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto'
import { validation } from '../../../kernel/errors'
import type { PluginSignatureStatus } from '../shared/untrusted'

/*
 * Signed sandbox packages and server packages (decision 0007, points 5 and 7): an Ed25519 signature over the file
 * without its `signature`, as canonical JSON. An instance trusts the public keys in its own configuration
 * (`SHADE_TRUSTED_PLUGIN_KEYS`), by name. Node's own crypto: no dependency, no registry, no external service.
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
export function signedBytes(file: Record<string, unknown>): Buffer {
  const { signature: _signature, ...rest } = file
  return Buffer.from(canonicalJson(rest), 'utf8')
}

const publicKeyOf = (raw: string): KeyObject => createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(raw, 'base64').toString('base64url') }, format: 'jwk' })

/** Parses `name=key,name=key` (the configuration's format); throws on a key that is not a 32-byte Ed25519 key. */
export function parseTrustedKeys(text: string): TrustedPluginKey[] {
  return text.split(/[,\n]/).map(part => part.trim()).filter(Boolean).map((part) => {
    const at = part.indexOf('=')
    const name = part.slice(0, at).trim()
    const publicKey = part.slice(at + 1).trim()
    if (at < 1 || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) throw new Error(`SHADE_TRUSTED_PLUGIN_KEYS: "${part.slice(0, 20)}…" is not name=key`)
    if (Buffer.from(publicKey, 'base64').length !== 32) throw new Error(`SHADE_TRUSTED_PLUGIN_KEYS: the key of "${name}" is not an Ed25519 public key`)
    publicKeyOf(publicKey)
    return { name, publicKey }
  })
}

/**
 * Who signed a sandbox package or a server package, as far as this instance can tell.
 * - `trusted`: signed with a trusted key, and the signature matches.
 * - `unknown`: signed with a key this instance does not trust (treated as unsigned).
 * - `unsigned`: no signature.
 * VALIDATION when a trusted key's signature does not match: the file changed after it was signed.
 */
export function signatureOf(file: Record<string, unknown>, trusted: readonly TrustedPluginKey[]): PluginSignatureStatus {
  const signature = file.signature as { key?: unknown, value?: unknown } | undefined
  if (!signature) return { status: 'unsigned', key: null }
  const key = typeof signature.key === 'string' ? signature.key : ''
  const known = trusted.find(candidate => candidate.name === key)
  if (!known) return { status: 'unknown', key: key || null }
  const value = typeof signature.value === 'string' ? Buffer.from(signature.value, 'base64') : Buffer.alloc(0)
  if (value.length !== 64 || !verify(null, signedBytes(file), publicKeyOf(known.publicKey), value)) {
    throw validation('The signature does not match: the file was changed after it was signed', [{ path: 'signature', message: `Not signed by ${known.name} as it is now` }])
  }
  return { status: 'trusted', key: known.name }
}

/** A new key pair: the private key (PKCS #8 PEM, keep it secret) and the public key for the configuration. */
export function generatePluginKeys(): { privateKeyPem: string, publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const jwk = publicKey.export({ format: 'jwk' }) as { x: string }
  return { privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }) as string, publicKey: Buffer.from(jwk.x, 'base64url').toString('base64') }
}

/** Signs a sandbox package or a server package with a private key (PEM) under the key's name; an earlier one is replaced. */
export function signPluginFile<T extends Record<string, unknown>>(file: T, privateKeyPem: string, keyName: string): T & { signature: { key: string, value: string } } {
  const { signature: _old, ...rest } = file
  const value = sign(null, signedBytes(rest), createPrivateKey(privateKeyPem)).toString('base64')
  return { ...rest, signature: { key: keyName, value } } as T & { signature: { key: string, value: string } }
}
