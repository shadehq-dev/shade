import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto'

/**
 * Encrypts secrets stored in the database (plugin API keys, webhook signing secrets; decision 0007), with
 * AES-256-GCM under a key derived from the instance's APP_SECRET. Changing APP_SECRET makes stored secrets
 * unreadable: they have to be entered again.
 */
export interface Vault {
  seal: (plain: string) => string
  /** Throws when the value was not sealed with this vault's key. */
  open: (sealed: string) => string
  /**
   * A keyed, one-way hash (HMAC-SHA256, hex): the same input gives the same hash, which cannot be reversed
   * without APP_SECRET. For values that are compared but never shown, like visitors' IP addresses.
   */
  hash: (value: string) => string
}

const VERSION = 'v1'

export function createVault(secret: string, purpose = 'shade:secrets'): Vault {
  if (secret.length < 32) throw new Error('The vault secret must be at least 32 characters')
  const key = Buffer.from(hkdfSync('sha256', secret, 'shade', purpose, 32))
  const hashKey = Buffer.from(hkdfSync('sha256', secret, 'shade', `${purpose}:hash`, 32))
  return {
    hash: value => createHmac('sha256', hashKey).update(value).digest('hex'),
    seal(plain) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      return [VERSION, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.')
    },
    open(sealed) {
      const [version, iv, tag, data] = sealed.split('.')
      if (version !== VERSION || !iv || !tag || data === undefined) throw new Error('Not a sealed value')
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'))
      decipher.setAuthTag(Buffer.from(tag, 'base64url'))
      return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
    }
  }
}

/**
 * A stored secret in the clear, or null when there is none, no vault, or it was sealed with another APP_SECRET (it
 * has to be entered again). Every reader of stored secrets uses this, so a changed APP_SECRET degrades the same
 * way everywhere instead of throwing.
 */
export function openSealed(vault: Vault | undefined, sealed: string | null | undefined): string | null {
  if (!sealed || !vault) return null
  try {
    return vault.open(sealed)
  } catch {
    return null
  }
}
