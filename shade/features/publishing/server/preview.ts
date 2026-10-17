import { createHmac, timingSafeEqual } from 'node:crypto'
import { PreviewTokenPayload } from '../../preview/shared'

/** Preview links are valid for 10 minutes. */
export const PREVIEW_TOKEN_TTL_SECONDS = 10 * 60

const sign = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest('base64url')

/**
 * Signs a preview token for one page version.
 *
 * Format: `base64url(JSON payload) + '.' + base64url(HMAC-SHA256(secret, that first part))`,
 * payload = `{ pageId, versionId, locale?, exp }` with `exp = now + PREVIEW_TOKEN_TTL_SECONDS` (seconds).
 * `secret` is the app secret (APP_SECRET), passed in by the caller — core never reads env.
 * Throws if the secret is shorter than 32 characters (misconfiguration).
 *
 * @param now Current time, injectable for tests.
 */
export function signPreviewToken(
  secret: string,
  payload: Omit<PreviewTokenPayload, 'exp'>,
  now: Date = new Date()
): { token: string, expiresAt: Date } {
  if (secret.length < 32) throw new Error('The preview secret must be at least 32 characters')
  const exp = Math.floor(now.getTime() / 1000) + PREVIEW_TOKEN_TTL_SECONDS
  const body = Buffer.from(JSON.stringify({ ...payload, exp })).toString('base64url')
  return { token: `${body}.${sign(secret, body)}`, expiresAt: new Date(exp * 1000) }
}

/**
 * Verifies a preview token and returns its payload, or `null` when: malformed, bad signature (constant-time
 * comparison), payload fails `PreviewTokenPayload`, or `exp` ≤ now. Never throws.
 */
export function verifyPreviewToken(secret: string, token: string, now: Date = new Date()): PreviewTokenPayload | null {
  try {
    const [body, signature, extra] = token.split('.')
    if (!body || !signature || extra !== undefined) return null
    const expected = Buffer.from(sign(secret, body))
    const given = Buffer.from(signature)
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
    const parsed = PreviewTokenPayload.safeParse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')))
    if (!parsed.success || parsed.data.exp <= Math.floor(now.getTime() / 1000)) return null
    return parsed.data
  } catch {
    return null
  }
}
