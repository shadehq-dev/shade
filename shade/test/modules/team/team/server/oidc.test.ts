import { describe, expect, it } from 'vitest'
import { oidcAddressProblem, oidcEmail } from '../../../../../modules/team/team/server/oidc.ts'
import type { TeamOidcProvider } from '../../../../../modules/team/team/server/auth-common.ts'

const TENANT = '0d9c3c1e-6a3b-4f7e-9c51-2f1c7a4b8e90'
const microsoft: TeamOidcProvider = { id: 'microsoft', clientId: 'ms', clientSecret: 's', tenantId: TENANT }
const google: TeamOidcProvider = { id: 'google', clientId: 'g', clientSecret: 's' }
const keycloak: TeamOidcProvider = { id: 'keycloak', clientId: 'kc', clientSecret: 's', issuer: 'https://login.example.org/realms/team' }
const DOMAINS = ['example.org']

describe('the address an identity provider gives (decision 0009 point 10)', () => {
  it('reads only `email`, in lower case: never the UPN or a name', () => {
    expect(oidcEmail({ email: ' Ada@Example.org ' })).toBe('ada@example.org')
    expect(oidcEmail({ preferred_username: 'ada@example.org' })).toBeNull()
    expect(oidcEmail({ email: 'not an address' })).toBeNull()
  })

  it('takes Microsoft\'s address in the client\'s tenant and an allowed domain, with no email_verified claim', () => {
    expect(oidcAddressProblem(microsoft, { email: 'ada@example.org', tid: TENANT.toUpperCase() }, DOMAINS)).toBeNull()
    expect(oidcAddressProblem(microsoft, { email: 'ada@example.org', tid: '11111111-1111-1111-1111-111111111111' }, DOMAINS)).toBe('tenant')
    expect(oidcAddressProblem(microsoft, { email: 'ada@example.org' }, DOMAINS)).toBe('tenant')
    // A guest's home address in another domain.
    expect(oidcAddressProblem(microsoft, { email: 'ada@elsewhere.example', tid: TENANT }, DOMAINS)).toBe('domain')
    expect(oidcAddressProblem(microsoft, { preferred_username: 'ada@example.org', tid: TENANT }, DOMAINS)).toBe('no-email')
  })

  it('takes Google\'s address only when verified, from a Workspace account whose hosted domain is the address\'s', () => {
    expect(oidcAddressProblem(google, { email: 'ada@example.org', email_verified: true, hd: 'example.org' }, DOMAINS)).toBeNull()
    expect(oidcAddressProblem(google, { email: 'ada@example.org', email_verified: 'true', hd: 'Example.org' }, DOMAINS)).toBeNull()
    expect(oidcAddressProblem(google, { email: 'ada@example.org', email_verified: false, hd: 'example.org' }, DOMAINS)).toBe('not-verified')
    // A personal Google account has no hosted domain, even with an address in the domain.
    expect(oidcAddressProblem(google, { email: 'ada@example.org', email_verified: true }, DOMAINS)).toBe('hosted-domain')
    expect(oidcAddressProblem(google, { email: 'ada@example.org', email_verified: true, hd: 'other.example' }, DOMAINS)).toBe('hosted-domain')
  })

  it('takes Keycloak\'s address only when the realm verified it and it is in an allowed domain', () => {
    expect(oidcAddressProblem(keycloak, { email: 'ada@example.org', email_verified: true }, DOMAINS)).toBeNull()
    expect(oidcAddressProblem(keycloak, { email: 'ada@example.org' }, DOMAINS)).toBe('not-verified')
    expect(oidcAddressProblem(keycloak, { email: 'ada@sub.example.org', email_verified: true }, DOMAINS)).toBe('domain')
  })
})
