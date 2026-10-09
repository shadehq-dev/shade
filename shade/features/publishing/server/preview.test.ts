import { describe, expect, it } from 'vitest'
import { PREVIEW_TOKEN_TTL_SECONDS, signPreviewToken, verifyPreviewToken } from './preview'

const SECRET = 'a-preview-secret-that-is-long-enough'
const PAGE = '0b5f6f5e-3c1a-4c7a-9a1e-2d4b8f1c0a11'
const VERSION = '1c6f7f6e-4d2b-4d8b-8b2f-3e5c9f2d1b22'

describe('preview tokens', () => {
  const now = new Date('2026-10-09T12:00:00Z')

  it('round-trips until they expire', () => {
    const { token, expiresAt } = signPreviewToken(SECRET, { pageId: PAGE, versionId: VERSION, locale: 'en' }, now)
    expect(expiresAt.getTime() - now.getTime()).toBe(PREVIEW_TOKEN_TTL_SECONDS * 1000)
    expect(verifyPreviewToken(SECRET, token, now)).toMatchObject({ pageId: PAGE, versionId: VERSION, locale: 'en' })
    expect(verifyPreviewToken(SECRET, token, expiresAt)).toBeNull()
  })

  it('refuses tampered, foreign and malformed tokens without throwing', () => {
    const { token } = signPreviewToken(SECRET, { pageId: PAGE, versionId: VERSION }, now)
    const [body, signature] = token.split('.')
    const forged = Buffer.from(JSON.stringify({ pageId: PAGE, versionId: VERSION, exp: 9999999999 })).toString('base64url')
    expect(verifyPreviewToken(SECRET, `${forged}.${signature}`, now)).toBeNull()
    expect(verifyPreviewToken(`${SECRET}!`, token, now)).toBeNull()
    expect(verifyPreviewToken(SECRET, `${body}`, now)).toBeNull()
    expect(verifyPreviewToken(SECRET, 'not a token', now)).toBeNull()
    expect(() => signPreviewToken('short', { pageId: PAGE, versionId: VERSION })).toThrow()
  })
})
