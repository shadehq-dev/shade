import type { PreviewTokenPayload } from '../shared/public'

/** Preview links are valid for 10 minutes. */
export const PREVIEW_TOKEN_TTL_SECONDS = 10 * 60

/**
 * Signs a preview token for one page version.
 *
 * Format: `base64url(JSON payload) + '.' + base64url(HMAC-SHA256(secret, that first part))`,
 * payload = `{ pageId, versionId, exp }` with `exp = now + PREVIEW_TOKEN_TTL_SECONDS` (seconds).
 * `secret` is the app secret (APP_SECRET), passed in by the caller — core never reads env.
 * Throw if the secret is shorter than 32 characters (misconfiguration).
 *
 * @param now Current time, injectable for tests.
 */
export function signPreviewToken(
  _secret: string,
  _payload: Omit<PreviewTokenPayload, 'exp'>,
  _now: Date = new Date()
): { token: string, expiresAt: Date } {
  // TODO(04-site-publish)
  throw new Error('Not implemented')
}

/**
 * Verifies a preview token and returns its payload, or `null` when:
 * malformed, bad signature (compare with `timingSafeEqual` on equal-length buffers), payload fails
 * `PreviewTokenPayload`, or `exp` ≤ now. Never throws.
 */
export function verifyPreviewToken(_secret: string, _token: string, _now: Date = new Date()): PreviewTokenPayload | null {
  // TODO(04-site-publish)
  throw new Error('Not implemented')
}
