import { describe, expect, it } from 'vitest'
import { defineModule, type ShadeModule } from '../../../../../kernel/modules/define.ts'
import { validateModule } from '../../../../../exports/installed-all.ts'
import type { ModuleOAuthProvider } from '../../../../../modules/packages/packages/shared/oauth.ts'
import { oauthRedirectUri } from '../../../../../modules/packages/packages/server/oauth.ts'

/*
 * The manifest part `oauth` (decision 0002 point 9.9, batch C2): what the loader refuses before a module can connect
 * an account, and the one redirect address. The flow itself is tested end to end in the API's tests
 * (`apps/api/test/http/controllers/module-oauth.test.ts`).
 */

const provider: ModuleOAuthProvider = {
  authorizeUrl: 'https://accounts.example.test/authorize',
  tokenUrl: 'https://oauth.example.test/token',
  revokeUrl: 'https://oauth.example.test/revoke',
  scopes: ['calendar.read'],
  clientId: 'clientId',
  clientSecret: 'clientSecret'
}

function plugin(oauth: Record<string, Partial<ModuleOAuthProvider>>, network: string[] = ['oauth.example.test']): ShadeModule {
  return defineModule({
    name: 'calendar-probe',
    version: '1.0.0',
    description: 'Connects calendars',
    capabilities: { network: { hosts: network } },
    settings: { fields: [{ kind: 'text', name: 'clientId', label: 'Client id' }, { kind: 'text', name: 'clientSecret', label: 'Client secret' }], secrets: ['clientSecret'] },
    oauth: oauth as Record<string, ModuleOAuthProvider>
  })
}

const problems = (candidate: ShadeModule, trust: 'trusted' | 'untrusted' = 'trusted') => {
  try {
    validateModule(candidate, trust)
    return []
  } catch (error) {
    return (error as Error).message.split('\n').slice(1)
  }
}

describe('the manifest part oauth', () => {
  it('takes a provider whose server-side endpoints are on hosts the network capability names', () => {
    expect(problems(plugin({ google: provider }))).toEqual([])
    expect(problems(plugin({ google: { ...provider, revokeUrl: undefined } }))).toEqual([])
  })

  it('refuses endpoints SHADE would call off its declared hosts, plain http, credentials and a bad name', () => {
    expect(problems(plugin({ google: provider }, ['other.example.test']))).toEqual([
      '- oauth provider "google": tokenUrl: oauth.example.test is not a host the network capability names',
      '- oauth provider "google": revokeUrl: oauth.example.test is not a host the network capability names'
    ])
    expect(problems(plugin({ Google: { ...provider, authorizeUrl: 'http://accounts.example.test/', tokenUrl: 'https://user:pw@oauth.example.test/token', revokeUrl: 'https://oauth.example.test:8443/revoke' } }))).toEqual([
      '- oauth provider "Google": a name is lower-case letters, digits and dashes, starting with a letter, at most 32',
      '- oauth provider "Google": authorizeUrl must be https',
      '- oauth provider "Google": tokenUrl may not hold credentials or a fragment',
      '- oauth provider "Google": revokeUrl: oauth.example.test:8443 is not a host the network capability names'
    ])
  })

  it('wants the client id as a setting, the secret as a secret setting, and leaves SHADE\'s parameters to SHADE', () => {
    expect(problems(plugin({ google: { ...provider, clientId: 'missing', clientSecret: 'clientId', scopes: ['has space'], authorizeParams: { redirect_uri: 'https://evil.example/', access_type: 'offline' } } }))).toEqual([
      '- oauth provider "google": scopes must be a list of scope names',
      '- oauth provider "google": clientId "missing" is not a setting',
      '- oauth provider "google": clientSecret "clientId" is not a secret setting',
      '- oauth provider "google": the authorization parameter "redirect_uri" is SHADE\'s to set'
    ])
  })

  it('is for trusted plugins only', () => {
    expect(problems(plugin({ google: provider }), 'untrusted')).toContain('- an untrusted plugin may not have oauth: it needs no capability an untrusted plugin may have')
  })

  it('has one redirect address: the admin\'s, else the API\'s, with the callback path', () => {
    expect(oauthRedirectUri({ adminUrl: 'https://admin.example.test', apiUrl: 'https://api.example.test' })).toBe('https://admin.example.test/api/packages/oauth/callback')
    expect(oauthRedirectUri({ apiUrl: 'https://api.example.test/' })).toBe('https://api.example.test/api/packages/oauth/callback')
    expect(() => oauthRedirectUri({})).toThrow(/SHADE_API_URL/)
  })
})
