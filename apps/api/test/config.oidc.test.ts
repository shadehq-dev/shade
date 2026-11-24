import { describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../src/config.ts'

const BASE = { DATABASE_URL: 'postgres://shade:shade@localhost:5432/shade', APP_SECRET: 'x'.repeat(32), REDIS_URL: 'redis://:secret@redis:6379' }
const TENANT = '0d9c3c1e-6a3b-4f7e-9c51-2f1c7a4b8e90'
const MICROSOFT = { SHADE_OIDC_MICROSOFT_TENANT_ID: TENANT, SHADE_OIDC_MICROSOFT_CLIENT_ID: 'ms-client', SHADE_OIDC_MICROSOFT_CLIENT_SECRET: 'ms-secret', SHADE_OIDC_DOMAINS: 'Example.org, voorbeeld.nl' }

/** What loadConfig prints before it exits, for an environment it refuses. */
function refusal(env: NodeJS.ProcessEnv): string[] {
  const errors: string[] = []
  const error = vi.spyOn(console, 'error').mockImplementation((message: string) => void errors.push(message))
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('exit')
  })
  try {
    expect(() => loadConfig(env)).toThrow('exit')
    return errors
  } finally {
    error.mockRestore()
    exit.mockRestore()
  }
}

describe('team sign-in through identity providers (decision 0006 point 18)', () => {
  it('is off until a provider is set', () => {
    expect(loadConfig(BASE).oidc).toBeNull()
  })

  it('gives each provider that is set, the domains in lower case and SHADE_OIDC_REQUIRED off by default', () => {
    expect(loadConfig({ ...BASE, ...MICROSOFT }).oidc).toEqual({
      providers: [{ id: 'microsoft', clientId: 'ms-client', clientSecret: 'ms-secret', tenantId: TENANT }],
      domains: ['example.org', 'voorbeeld.nl'],
      required: false
    })
    const all = loadConfig({
      ...BASE,
      ...MICROSOFT,
      SHADE_OIDC_GOOGLE_CLIENT_ID: 'g-client',
      SHADE_OIDC_GOOGLE_CLIENT_SECRET: 'g-secret',
      SHADE_OIDC_KEYCLOAK_ISSUER: 'https://login.example.org/realms/team/',
      SHADE_OIDC_KEYCLOAK_CLIENT_ID: 'kc-client',
      SHADE_OIDC_KEYCLOAK_CLIENT_SECRET: 'kc-secret',
      SHADE_OIDC_REQUIRED: 'true'
    }).oidc
    expect(all?.providers.map(provider => provider.id)).toEqual(['microsoft', 'google', 'keycloak'])
    expect(all?.providers[2]).toEqual({ id: 'keycloak', clientId: 'kc-client', clientSecret: 'kc-secret', issuer: 'https://login.example.org/realms/team' })
    expect(all?.required).toBe(true)
  })

  it('refuses a provider set only in part, a tenant that is not a GUID and an issuer that is not https', () => {
    expect(refusal({ ...BASE, ...MICROSOFT, SHADE_OIDC_MICROSOFT_CLIENT_SECRET: '' })[0]).toContain('SHADE_OIDC_MICROSOFT_CLIENT_SECRET is required with SHADE_OIDC_MICROSOFT_CLIENT_ID')
    expect(refusal({ ...BASE, ...MICROSOFT, SHADE_OIDC_MICROSOFT_TENANT_ID: 'organizations' })[0]).toContain('SHADE_OIDC_MICROSOFT_TENANT_ID is the tenant\'s id, a GUID')
    expect(refusal({ ...BASE, SHADE_OIDC_GOOGLE_CLIENT_SECRET: 'g-secret', SHADE_OIDC_DOMAINS: 'example.org' })[0]).toContain('SHADE_OIDC_GOOGLE_CLIENT_SECRET is set without SHADE_OIDC_GOOGLE_CLIENT_ID')
    const keycloak = { ...BASE, SHADE_OIDC_KEYCLOAK_CLIENT_ID: 'kc', SHADE_OIDC_KEYCLOAK_CLIENT_SECRET: 'kc-secret', SHADE_OIDC_DOMAINS: 'example.org' }
    expect(refusal(keycloak)[0]).toContain('SHADE_OIDC_KEYCLOAK_ISSUER is required with SHADE_OIDC_KEYCLOAK_CLIENT_ID')
    expect(refusal({ ...keycloak, SHADE_OIDC_KEYCLOAK_ISSUER: 'http://login.example.org/realms/team' })[0]).toContain('SHADE_OIDC_KEYCLOAK_ISSUER is an https address')
    expect(refusal({ ...keycloak, SHADE_OIDC_KEYCLOAK_ISSUER: 'https://login.example.org/realms/team?x=1' })[0]).toContain('SHADE_OIDC_KEYCLOAK_ISSUER is an https address')
    // This machine may run a test provider over http.
    expect(loadConfig({ ...keycloak, SHADE_OIDC_KEYCLOAK_ISSUER: 'http://127.0.0.1:8080/realms/team' }).oidc?.providers[0]?.issuer).toBe('http://127.0.0.1:8080/realms/team')
  })

  it('refuses a provider without domains, a domain that is not one, and domains or the switch without a provider', () => {
    expect(refusal({ ...BASE, ...MICROSOFT, SHADE_OIDC_DOMAINS: '' })[0]).toContain('SHADE_OIDC_DOMAINS is required with an identity provider')
    expect(refusal({ ...BASE, ...MICROSOFT, SHADE_OIDC_DOMAINS: 'example.org, *.example.org' })[0]).toContain('SHADE_OIDC_DOMAINS is email domains separated by commas')
    expect(refusal({ ...BASE, SHADE_OIDC_DOMAINS: 'example.org' })[0]).toContain('SHADE_OIDC_DOMAINS is set without an identity provider')
    expect(refusal({ ...BASE, SHADE_OIDC_REQUIRED: 'true' })[0]).toContain('SHADE_OIDC_REQUIRED is set without an identity provider')
  })
})
