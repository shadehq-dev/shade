import { createHash, randomBytes } from 'node:crypto'

/*
 * A mock OAuth2 authorization server for the API's tests (decision 0002 point 9.9, batch C2), behind the plugins'
 * network stand-ins (`stubPluginNetwork({ resolve, send })`): the oauth-probe fixture's `mock` provider at
 * `https://auth.oauth-probe.test` (authorize, token, revoke) and its API at `https://api.oauth-probe.test/me`. It holds
 * a client to RFC 6749 and RFC 7636 as a real provider does: the registered redirect address exactly, `S256` only, a
 * code once, within a minute, for the client and redirect it was given to, with the verifier whose challenge it
 * carried; refresh tokens rotated on use, an old one refused. For tests only.
 */

export const MOCK_CLIENT_ID = 'oauth-probe-client'
export const MOCK_CLIENT_SECRET = 'oauth-probe-client-secret'
export const MOCK_ORIGIN = 'https://auth.oauth-probe.test'
export const MOCK_API = 'https://api.oauth-probe.test/me'

interface IssuedCode {
  challenge: string
  redirectUri: string
  clientId: string
  expires: number
}

const token = (kind: string) => `${kind}-${randomBytes(16).toString('base64url')}`

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

export interface MockAuthorizationServer {
  /** The one redirect address registered for the client. */
  readonly redirectUri: string
  /**
   * The person agreeing on the provider's page: checks the authorization request as the provider would and gives the
   * callback's path and query the browser is sent back with (or throws, as the provider shows an error page).
   */
  approve: (authorizeUrl: string) => { callback: string, code: string, state: string }
  /** The network stand-in's `send`. */
  send: (url: URL, request: { method: string, headers: Headers, body: Uint8Array | null }) => Promise<Response>
  /** How long access tokens last, in seconds. */
  expiresIn: number
  /** `invalid_grant`: every refresh refused; `down`: the token endpoint answers 503. */
  refresh: 'ok' | 'invalid_grant' | 'down'
  /** While set, a refresh is counted and then answered only once this settles: a slow provider. */
  slow: Promise<void> | null
  /** What was asked of it: token exchanges, refreshes, revocations (the tokens), API reads (the bearer tokens). */
  readonly calls: { exchanges: number, refreshes: number, revoked: string[], reads: string[] }
  /** The tokens it gave, to look for in the database. */
  readonly issued: string[]
}

/** A new mock provider for the client registered with `redirectUri`. */
export function mockAuthorizationServer(redirectUri: string): MockAuthorizationServer {
  const codes = new Map<string, IssuedCode>()
  const refreshTokens = new Set<string>()
  const accessTokens = new Map<string, number>()
  const issued: string[] = []
  const calls = { exchanges: 0, refreshes: 0, revoked: [] as string[], reads: [] as string[] }

  const issue = () => {
    const access = token('access')
    const refresh = token('refresh')
    accessTokens.set(access, Date.now() + server.expiresIn * 1000)
    refreshTokens.add(refresh)
    issued.push(access, refresh)
    return { access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: server.expiresIn, scope: 'profile.read' }
  }

  const server: MockAuthorizationServer = {
    redirectUri,
    expiresIn: 3600,
    refresh: 'ok',
    slow: null,
    calls,
    issued,
    approve(authorizeUrl) {
      const url = new URL(authorizeUrl)
      const params = url.searchParams
      if (url.origin !== MOCK_ORIGIN || url.pathname !== '/authorize') throw new Error(`not the authorization endpoint: ${url.origin}${url.pathname}`)
      if (params.get('response_type') !== 'code') throw new Error('response_type must be code')
      if (params.get('client_id') !== MOCK_CLIENT_ID) throw new Error('unknown client')
      if (params.get('redirect_uri') !== redirectUri) throw new Error(`redirect_uri is not the registered one: ${params.get('redirect_uri')}`)
      if (params.get('code_challenge_method') !== 'S256' || !params.get('code_challenge')) throw new Error('PKCE S256 required')
      const state = params.get('state')
      if (!state) throw new Error('no state')
      const code = token('code')
      codes.set(code, { challenge: params.get('code_challenge')!, redirectUri, clientId: MOCK_CLIENT_ID, expires: Date.now() + 60_000 })
      const back = new URL(redirectUri)
      back.searchParams.set('code', code)
      back.searchParams.set('state', state)
      return { callback: `${back.pathname}${back.search}`, code, state }
    },
    async send(url, request) {
      if (url.href === MOCK_API) {
        const bearer = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
        calls.reads.push(bearer)
        const expires = accessTokens.get(bearer)
        if (expires === undefined || expires <= Date.now()) return json(401, { error: 'invalid_token' })
        return json(200, { name: 'Probe Person', scope: 'profile.read' })
      }
      if (url.origin !== MOCK_ORIGIN || request.method !== 'POST') return json(404, { error: 'not_found' })
      const form = new URLSearchParams(new TextDecoder().decode(request.body ?? new Uint8Array()))
      if (form.get('client_id') !== MOCK_CLIENT_ID || form.get('client_secret') !== MOCK_CLIENT_SECRET) return json(401, { error: 'invalid_client' })
      if (url.pathname === '/revoke') {
        const given = form.get('token') ?? ''
        calls.revoked.push(given)
        refreshTokens.delete(given)
        accessTokens.delete(given)
        return new Response(null, { status: 200 })
      }
      if (url.pathname !== '/token') return json(404, { error: 'not_found' })
      if (form.get('grant_type') === 'authorization_code') {
        calls.exchanges++
        const code = form.get('code') ?? ''
        const given = codes.get(code)
        // A code is used once: a second use (a stolen code tried again) is refused.
        codes.delete(code)
        if (!given || given.expires <= Date.now()) return json(400, { error: 'invalid_grant' })
        if (form.get('redirect_uri') !== given.redirectUri) return json(400, { error: 'invalid_grant' })
        const verifier = form.get('code_verifier') ?? ''
        if (createHash('sha256').update(verifier).digest('base64url') !== given.challenge) return json(400, { error: 'invalid_grant' })
        return json(200, issue())
      }
      if (form.get('grant_type') === 'refresh_token') {
        calls.refreshes++
        if (server.slow) await server.slow
        if (server.refresh === 'down') return json(503, { error: 'temporarily_unavailable' })
        const given = form.get('refresh_token') ?? ''
        if (server.refresh === 'invalid_grant' || !refreshTokens.delete(given)) return json(400, { error: 'invalid_grant' })
        return json(200, issue())
      }
      return json(400, { error: 'unsupported_grant_type' })
    }
  }
  return server
}
