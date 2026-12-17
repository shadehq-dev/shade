import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'
import { validation } from '../../../../kernel/errors.ts'
import { canonicalJson } from '../../../../kernel/canonical-json.ts'
import { publicKeyOf, signatureMatches, signedBytes, type TrustedModuleKey } from '../../../../kernel/modules/signing.ts'
import type { ModuleSignatureStatus } from '../shared/untrusted.ts'

/*
 * Signed sandbox packages and server packages (decision 0011, points 5 and 7): an Ed25519 signature over the file
 * without its `signature`, as canonical JSON. An instance trusts the public keys in its own configuration
 * (`SHADE_TRUSTED_MODULE_KEYS`), by name. Node's own crypto: no dependency, no registry, no external service. The canonical
 * JSON (`kernel/canonical-json.ts`) and the check of a signature (`kernel/modules/signing.ts`) are the kernel's, which `trustOf` uses too.
 */

export { canonicalJson, signedBytes, type TrustedModuleKey }

/** Parses `name=key,name=key` (the configuration's format); throws on a key that is not a 32-byte Ed25519 key. */
export function parseTrustedKeys(text: string): TrustedModuleKey[] {
  return text.split(/[,\n]/).map(part => part.trim()).filter(Boolean).map((part) => {
    const at = part.indexOf('=')
    const name = part.slice(0, at).trim()
    const publicKey = part.slice(at + 1).trim()
    if (at < 1 || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) throw new Error(`SHADE_TRUSTED_MODULE_KEYS: "${part.slice(0, 20)}…" is not name=key`)
    if (Buffer.from(publicKey, 'base64').length !== 32) throw new Error(`SHADE_TRUSTED_MODULE_KEYS: the key of "${name}" is not an Ed25519 public key`)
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
export function signatureOf(file: Record<string, unknown>, trusted: readonly TrustedModuleKey[]): ModuleSignatureStatus {
  const signature = file.signature as { key?: unknown, value?: unknown } | undefined
  if (!signature) return { status: 'unsigned', key: null }
  const key = typeof signature.key === 'string' ? signature.key : ''
  const known = trusted.find(candidate => candidate.name === key)
  if (!known) return { status: 'unknown', key: key || null }
  if (!signatureMatches(file, known, signature.value)) {
    throw validation({ key: 'packages.errors.signatureMismatch' }, 'The signature does not match: the file was changed after it was signed', [{ path: 'signature', message: `Not signed by ${known.name} as it is now` }])
  }
  return { status: 'trusted', key: known.name }
}

/** A new key pair: the private key (PKCS #8 PEM, keep it secret) and the public key for the configuration. */
export function generateModuleKeys(): { privateKeyPem: string, publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const jwk = publicKey.export({ format: 'jwk' }) as { x: string }
  return { privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }) as string, publicKey: Buffer.from(jwk.x, 'base64url').toString('base64') }
}

/** Signs a sandbox package or a server package with a private key (PEM) under the key's name; an earlier one is replaced. */
export function signModuleFile<T extends object & { signature?: unknown }>(file: T, privateKeyPem: string, keyName: string): T & { signature: { key: string, value: string } } {
  const { signature: _old, ...rest } = file
  const value = sign(null, signedBytes(file), createPrivateKey(privateKeyPem)).toString('base64')
  return { ...rest, signature: { key: keyName, value } } as T & { signature: { key: string, value: string } }
}
