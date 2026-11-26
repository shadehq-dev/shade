import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'

/*
 * A stand-in OpenID Connect provider for the team's sign-in tests (decision 0009 point 10): discovery, a signing key
 * published as a JWKS, and a token endpoint that answers a code with an RS256 ID token. It runs on this machine over
 * http, as a Keycloak realm (`/realms/team`). For tests only.
 */

export interface TestOidcProvider {
  /** The realm's issuer, as `SHADE_OIDC_KEYCLOAK_ISSUER` takes it. */
  issuer: string
  clientId: string
  clientSecret: string
  /**
   * A code the provider would give the browser after it signed someone in with these claims (on top of `iss`, `aud`,
   * `iat` and `exp`), for the sign-in whose authorisation address is `authorizeUrl` (its nonce goes in the token).
   */
  codeFor: (authorizeUrl: string, claims: Record<string, unknown>, options?: { nonce?: string, key?: KeyObject }) => string
  close: () => Promise<void>
}

const base64url = (value: string | Buffer) => Buffer.from(value).toString('base64url')

/** Starts the stand-in provider on a free port of this machine. */
export async function startTestOidcProvider(): Promise<TestOidcProvider> {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const clientId = 'shade-admin'
  const clientSecret = 'test-client-secret'
  const codes = new Map<string, string>()
  let issuer = ''

  const idToken = (claims: Record<string, unknown>, nonce: string | undefined, key: KeyObject) => {
    const now = Math.floor(Date.now() / 1000)
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'test' }))
    const payload = base64url(JSON.stringify({ iss: issuer, aud: clientId, iat: now, exp: now + 300, ...(nonce ? { nonce } : {}), ...claims }))
    return `${header}.${payload}.${base64url(sign('sha256', Buffer.from(`${header}.${payload}`), key))}`
  }

  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', issuer)
    const json = (status: number, body: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(body))
    }
    if (url.pathname === '/realms/team/.well-known/openid-configuration') {
      return json(200, {
        issuer,
        authorization_endpoint: `${issuer}/protocol/openid-connect/auth`,
        token_endpoint: `${issuer}/protocol/openid-connect/token`,
        userinfo_endpoint: `${issuer}/protocol/openid-connect/userinfo`,
        jwks_uri: `${issuer}/protocol/openid-connect/certs`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256']
      })
    }
    if (url.pathname === '/realms/team/protocol/openid-connect/certs') {
      return json(200, { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test', alg: 'RS256', use: 'sig' }] })
    }
    if (url.pathname === '/realms/team/protocol/openid-connect/token' && request.method === 'POST') {
      let body = ''
      request.on('data', (chunk: Buffer) => body += chunk.toString())
      request.on('end', () => {
        const token = codes.get(new URLSearchParams(body).get('code') ?? '')
        if (!token) return json(400, { error: 'invalid_grant' })
        return json(200, { access_token: randomBytes(16).toString('hex'), token_type: 'Bearer', expires_in: 300, id_token: token, scope: 'openid email profile' })
      })
      return
    }
    json(404, { error: 'not_found' })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}/realms/team`

  return {
    issuer,
    clientId,
    clientSecret,
    codeFor(authorizeUrl, claims, options = {}) {
      const nonce = options.nonce ?? new URL(authorizeUrl).searchParams.get('nonce') ?? undefined
      const code = randomBytes(12).toString('hex')
      codes.set(code, idToken(claims, nonce, options.key ?? privateKey))
      return code
    },
    close: () => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
}
