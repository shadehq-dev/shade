import { assertCan, defineModule, oauthAccounts, oauthFetch, validation, type ModuleRequest, type ServiceContext } from '@shadestack/module-sdk/server'

/** The account a request names (`?account=`), `default` when it names none. */
function accountOf(request: ModuleRequest): string {
  const account = request.query.account
  return typeof account === 'string' && account ? account : 'default'
}

/** Calls a provider's API for an account and passes its JSON on, as a calendar module reading its calendars would. */
async function read(ctx: ServiceContext, provider: 'mock' | 'google', url: string, request: ModuleRequest) {
  assertCan(ctx.actor, 'packages.manage')
  const answer = await oauthFetch(ctx, provider, url, { account: accountOf(request) })
  if (!answer.ok) throw validation(`The provider answered ${answer.status}`)
  return answer.json() as Promise<unknown>
}

/**
 * A fixture of core's tests (decision 0002 point 9.9, batch C2): a module connecting accounts at OAuth2 providers, as
 * the calendar, Exact and Moneybird modules will, written against the public module SDK only. `mock` is the mock
 * authorization server of the API's tests (`apps/api/test/testing/oauth-server.ts`, behind the modules' network
 * stand-ins); `google` is for the one manual check against Google, read-only (the calendar list). `GET /accounts`
 * lists its accounts, `GET /me` reads the mock's profile and `GET /google/calendars` Google's calendar list, each for
 * `?account=`. The API's tests load it; no instance ever has it.
 */
export default defineModule({
  name: 'oauth-probe',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: a plugin connecting accounts with OAuth2.',
  capabilities: {
    http: {},
    network: { hosts: ['auth.oauth-probe.test', 'api.oauth-probe.test', 'oauth2.googleapis.com', 'www.googleapis.com'] }
  },
  settings: {
    fields: [
      { kind: 'text', name: 'mockClientId', label: 'Mock client id' },
      { kind: 'text', name: 'mockClientSecret', label: 'Mock client secret' },
      { kind: 'text', name: 'googleClientId', label: 'Google client id' },
      { kind: 'text', name: 'googleClientSecret', label: 'Google client secret' }
    ],
    secrets: ['mockClientSecret', 'googleClientSecret']
  },
  oauth: {
    mock: {
      authorizeUrl: 'https://auth.oauth-probe.test/authorize',
      tokenUrl: 'https://auth.oauth-probe.test/token',
      revokeUrl: 'https://auth.oauth-probe.test/revoke',
      scopes: ['profile.read'],
      clientId: 'mockClientId',
      clientSecret: 'mockClientSecret'
    },
    google: {
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      revokeUrl: 'https://oauth2.googleapis.com/revoke',
      scopes: ['https://www.googleapis.com/auth/calendar.readonly'],
      clientId: 'googleClientId',
      clientSecret: 'googleClientSecret',
      // A refresh token, every time: Google gives one only with offline access, and only on consent.
      authorizeParams: { access_type: 'offline', prompt: 'consent' }
    }
  },
  server: {
    routes: [
      {
        method: 'GET',
        path: '/accounts',
        auth: 'session',
        handler: async (ctx) => {
          assertCan(ctx.actor, 'packages.manage')
          return oauthAccounts(ctx)
        }
      },
      { method: 'GET', path: '/me', auth: 'session', handler: (ctx, request) => read(ctx, 'mock', 'https://api.oauth-probe.test/me', request) },
      {
        method: 'GET',
        path: '/google/calendars',
        auth: 'session',
        handler: (ctx, request) => read(ctx, 'google', 'https://www.googleapis.com/calendar/v3/accounts/me/calendarList?maxResults=10', request)
      }
    ]
  }
})
