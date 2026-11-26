import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Encrypts secrets stored in the database (plugin API keys, webhook signing secrets; decision 0011), with
 * AES-256-GCM under a key derived from the instance's APP_SECRET.
 *
 * Rotating APP_SECRET (decision 0007 point 12): the vault holds the current key and the previous ones
 * (`APP_SECRET_PREVIOUS`), for reading only. A value is sealed as `v2.<key id>.<iv>.<tag>.<data>`, the key id derived
 * from the secret that sealed it (`secretKeyId`), so the vault opens it with that key. A `v1` value (sealed before key
 * ids, `v1.<iv>.<tag>.<data>`) is tried with each key in turn: GCM refuses a wrong key, and there are only a few.
 * `rotate-secrets` seals everything again with the current key (`reseal`), after which the previous keys can go.
 */
export interface Vault {
  /** The id of the current key, as values sealed now carry it. */
  readonly keyId: string
  seal: (plain: string) => string
  /** Throws when no key of this vault sealed the value. */
  open: (sealed: string) => string
  /**
   * A keyed, one-way hash (HMAC-SHA256, hex): the same input gives the same hash, which cannot be reversed
   * without APP_SECRET. For values that are compared but never shown, like visitors' IP addresses.
   */
  hash: (value: string) => string
  /**
   * Whether `hash` is `value`'s hash with the current key or a previous one, compared in constant time: a secret in a
   * link already sent (a cancel link) keeps working while APP_SECRET is rotated.
   */
  hashMatches: (value: string, hash: string) => boolean
  /** Whether the value is sealed with the current key, read from its prefix without opening it. */
  isCurrent: (sealed: string) => boolean
  /**
   * The value sealed with the current key: as it is when it already is, else opened with its key and sealed again.
   * Throws when no key of this vault opens it.
   */
  reseal: (sealed: string) => string
}

const V1 = 'v1'
const V2 = 'v2'

/**
 * The id of a secret: 8 hex characters, HKDF of the secret for this purpose alone, so it names the key and reveals
 * nothing of it. Sealed values carry it, and the team's Better Auth versions its encrypted values by it.
 */
export function secretKeyId(secret: string): string {
  return Buffer.from(hkdfSync('sha256', secret, 'shade', 'shade:key-id', 4)).toString('hex')
}

interface VaultKey {
  id: string
  key: Buffer
  hashKey: Buffer
}

/** Throws unless the secret is long enough to derive keys from. */
function checked(secret: string): string {
  if (secret.length < 32) throw new Error('The vault secret must be at least 32 characters')
  return secret
}

/**
 * A vault for `purpose`, sealing with `secret` and opening with it or any of `previous` (the earlier APP_SECRETs,
 * newest first). A previous secret that is the current one again is left out.
 */
export function createVault(secret: string, purpose = 'shade:secrets', previous: readonly string[] = []): Vault {
  const keys: VaultKey[] = []
  for (const each of [secret, ...previous].map(checked)) {
    const id = secretKeyId(each)
    if (keys.some(key => key.id === id)) continue
    keys.push({
      id,
      key: Buffer.from(hkdfSync('sha256', each, 'shade', purpose, 32)),
      hashKey: Buffer.from(hkdfSync('sha256', each, 'shade', `${purpose}:hash`, 32))
    })
  }
  const current = keys[0]!
  const hmac = (key: VaultKey, value: string) => createHmac('sha256', key.hashKey).update(value).digest('hex')
  const decrypt = (key: VaultKey, iv: string, tag: string, data: string) => {
    const decipher = createDecipheriv('aes-256-gcm', key.key, Buffer.from(iv, 'base64url'), { authTagLength: 16 })
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
  }
  const isCurrent = (sealed: string) => sealed.startsWith(`${V2}.${current.id}.`)
  const vault: Vault = {
    keyId: current.id,
    hash: value => hmac(current, value),
    hashMatches(value, hash) {
      const given = Buffer.from(hash)
      return keys.some((key) => {
        const expected = Buffer.from(hmac(key, value))
        return expected.length === given.length && timingSafeEqual(expected, given)
      })
    },
    seal(plain) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', current.key, iv)
      const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      return [V2, current.id, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.')
    },
    open(sealed) {
      const parts = sealed.split('.')
      if (parts[0] === V2 && parts.length === 5) {
        const [, id, iv, tag, data] = parts as [string, string, string, string, string]
        const key = keys.find(candidate => candidate.id === id)
        if (!key) throw new Error('Sealed with a key this vault does not have (an APP_SECRET that is neither APP_SECRET nor in APP_SECRET_PREVIOUS)')
        return decrypt(key, iv, tag, data)
      }
      if (parts[0] === V1 && parts.length === 4) {
        const [, iv, tag, data] = parts as [string, string, string, string]
        for (const key of keys) {
          try {
            return decrypt(key, iv, tag, data)
          } catch {
            // Not this key: the next one.
          }
        }
        throw new Error('Sealed with a key this vault does not have (an APP_SECRET that is neither APP_SECRET nor in APP_SECRET_PREVIOUS)')
      }
      throw new Error('Not a sealed value')
    },
    isCurrent,
    reseal: sealed => (isCurrent(sealed) ? sealed : vault.seal(vault.open(sealed)))
  }
  return vault
}

/**
 * A stored secret in the clear, or null when there is none, no vault, or no key of the vault opens it (sealed with an
 * APP_SECRET that is neither the current one nor in APP_SECRET_PREVIOUS: it has to be entered again). Every reader of
 * stored secrets uses this, so a changed APP_SECRET degrades the same way everywhere instead of throwing.
 */
export function openSealed(vault: Vault | undefined, sealed: string | null | undefined): string | null {
  if (!sealed || !vault) return null
  try {
    return vault.open(sealed)
  } catch {
    return null
  }
}

/**
 * What sealing stored values again with the current key did (`rotate-secrets`): sealed again, left because no key opens
 * them (they have to be entered again), or left because they changed meanwhile (saved again, so already current).
 */
export interface SealedCount {
  resealed: number
  unreadable: number
  skipped: number
}

/** A stored row's sealed values by name (a `secrets` column, or one sealed column as `{ secret }`), under its key. */
export interface SealedRow {
  key: string
  sealed: Readonly<Record<string, string>>
}

/** How many of the rows' sealed values are not sealed with the vault's current key. */
export function countOldSealed(vault: Vault, rows: readonly SealedRow[]): number {
  return rows.reduce((sum, row) => sum + Object.values(row.sealed).filter(value => !vault.isCurrent(value)).length, 0)
}

/**
 * Seals a table's stored values again with the current key (`rotate-secrets`, decision 0007 point 12): `page` reads
 * `limit` rows after `after` (by key, in order; null for the first page), and `write` stores a row's new values only
 * if they are still `before`, resolving to whether it did. Idempotent: a row whose values are all current is not
 * written. A value no key opens stays as it was (`unreadable`); a row that changed meanwhile is left (`skipped`):
 * what was saved is sealed with the current key already, and a second run takes the rest.
 */
export async function resealRows(
  vault: Vault,
  batchSize: number,
  page: (after: string | null, limit: number) => Promise<SealedRow[]>,
  write: (key: string, before: Readonly<Record<string, string>>, after: Record<string, string>) => Promise<boolean>
): Promise<SealedCount> {
  const count: SealedCount = { resealed: 0, unreadable: 0, skipped: 0 }
  for (let after: string | null = null; ;) {
    const rows = await page(after, batchSize)
    for (const row of rows) {
      const next: Record<string, string> = { ...row.sealed }
      let resealed = 0
      for (const [name, sealed] of Object.entries(row.sealed)) {
        if (vault.isCurrent(sealed)) continue
        try {
          next[name] = vault.reseal(sealed)
          resealed++
        } catch {
          count.unreadable++
        }
      }
      if (!resealed) continue
      if (await write(row.key, row.sealed, next)) count.resealed += resealed
      else count.skipped += resealed
    }
    if (rows.length < batchSize) return count
    after = rows[rows.length - 1]!.key
  }
}
