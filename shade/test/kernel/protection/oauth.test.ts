import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { authorizationUrl, isLocalPath, needsRefresh, OAuthTokenError, oauthState, pkceChallenge, pkcePair, readTokenAnswer } from '../../../kernel/protection/oauth.ts'

/*
 * The OAuth2 client's protocol parts (decision 0002 point 9.9, batch C2): PKCE, the authorization address, reading
 * the token endpoint's answers, when to refresh and where the callback may lead.
 */

const NOW = Date.UTC(2026, 10, 17, 12)

describe('PKCE and state (RFC 7636)', () => {
  it('makes a fresh 43-character verifier with its S256 challenge, and fresh states', () => {
    const pair = pkcePair()
    expect(pair.verifier).toMatch(/^[\w-]{43}$/)
    expect(pair.challenge).toBe(createHash('sha256').update(pair.verifier).digest('base64url'))
    expect(pkcePair().verifier).not.toBe(pair.verifier)
    expect(oauthState()).toMatch(/^[\w-]{43}$/)
    expect(oauthState()).not.toBe(oauthState())
    // RFC 7636 appendix B's example.
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })
})

describe('the authorization address', () => {
  const request = { authorizeUrl: 'https://accounts.example/o/auth?hd=example.org', clientId: 'client', redirectUri: 'https://admin.example/api/packages/oauth/callback', scopes: ['a', 'b'], state: 'the-state', challenge: 'the-challenge' }

  it('carries the code flow, the exact redirect address, the scopes, the state and the S256 challenge', () => {
    const url = new URL(authorizationUrl({ ...request, params: { access_type: 'offline' } }))
    expect(Object.fromEntries(url.searchParams)).toEqual({
      hd: 'example.org',
      access_type: 'offline',
      response_type: 'code',
      client_id: 'client',
      redirect_uri: 'https://admin.example/api/packages/oauth/callback',
      scope: 'a b',
      state: 'the-state',
      code_challenge: 'the-challenge',
      code_challenge_method: 'S256'
    })
  })

  it('never lets a provider\'s parameters replace SHADE\'s own', () => {
    expect(() => authorizationUrl({ ...request, params: { redirect_uri: 'https://evil.example/' } })).toThrow(/redirect_uri/)
    expect(() => authorizationUrl({ ...request, params: { code_challenge_method: 'plain' } })).toThrow(/code_challenge_method/)
  })
})

describe('the token endpoint\'s answers (RFC 6749 section 5)', () => {
  it('reads a bearer token with its end, refresh token and scope', () => {
    expect(readTokenAnswer(200, { access_token: 'at', refresh_token: 'rt', token_type: 'Bearer', expires_in: 3600, scope: 'a b' }, NOW)).toEqual({
      accessToken: 'at', refreshToken: 'rt', expiresAt: new Date(NOW + 3_600_000), scope: 'a b'
    })
    expect(readTokenAnswer(200, { access_token: 'at', token_type: 'bearer', expires_in: '60' }, NOW)).toEqual({ accessToken: 'at', refreshToken: null, expiresAt: new Date(NOW + 60_000), scope: null })
    expect(readTokenAnswer(200, { access_token: 'at', token_type: 'Bearer' }, NOW).expiresAt).toBeNull()
  })

  it('tells a refused grant from a provider that is down or answers nonsense, without a token in the error', () => {
    const reason = (status: number, body: unknown) => {
      try {
        readTokenAnswer(status, body, NOW)
        return null
      } catch (error) {
        expect(error).toBeInstanceOf(OAuthTokenError)
        return [(error as OAuthTokenError).reason, (error as OAuthTokenError).code]
      }
    }
    expect(reason(400, { error: 'invalid_grant' })).toEqual(['invalid_grant', 'invalid_grant'])
    expect(reason(401, { error: 'invalid_client' })).toEqual(['refused', 'invalid_client'])
    expect(reason(200, { error: 'access_denied' })).toEqual(['refused', 'access_denied'])
    expect(reason(400, { error: 'secret <script>' })).toEqual(['refused', null])
    expect(reason(503, null)).toEqual(['unavailable', null])
    expect(reason(302, null)).toEqual(['malformed', null])
    expect(reason(200, null)).toEqual(['malformed', null])
    expect(reason(200, { access_token: 'at', token_type: 'mac' })).toEqual(['malformed', null])
    expect(reason(200, { access_token: '', token_type: 'Bearer' })).toEqual(['malformed', null])
    expect(reason(200, { access_token: 'at', token_type: 'Bearer', expires_in: -1 })).toEqual(['malformed', null])
    expect(String(new OAuthTokenError('refused', 'invalid_client'))).not.toContain('at')
  })

  it('refreshes a token that ends within the margin, and never one without an end', () => {
    expect(needsRefresh(new Date(NOW + 61_000), NOW)).toBe(false)
    expect(needsRefresh(new Date(NOW + 60_000), NOW)).toBe(true)
    expect(needsRefresh(new Date(NOW - 1), NOW)).toBe(true)
    expect(needsRefresh(null, NOW)).toBe(false)
  })
})

describe('where the callback may lead', () => {
  it('takes only paths on the admin\'s own origin', () => {
    for (const path of ['/modules', '/modules/calendars?tab=accounts', '/']) expect(isLocalPath(path), path).toBe(true)
    for (const path of ['https://evil.example/', '//evil.example/', '/\\evil.example', 'plugins', '/\tevil', ' /modules', 'javascript:alert(1)']) expect(isLocalPath(path), path).toBe(false)
  })
})
