import { AsyncLocalStorage } from 'node:async_hooks'
import { recordAudit } from '../../../kernel/events/index.ts'
import { passkey } from '@better-auth/passkey'
import { betterAuth, type Auth, type BetterAuthOptions, type BetterAuthPlugin } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { symmetricDecrypt, symmetricEncrypt, type SecretConfig } from 'better-auth/crypto'
import { twoFactor } from 'better-auth/plugins'
import { genericOAuth, keycloak, microsoftEntraId, type GenericOAuthConfig } from 'better-auth/plugins/generic-oauth'
import { eq, sql } from 'drizzle-orm'
import * as z from 'zod'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { can } from '../../../kernel/permissions.ts'
import { createVault } from '../../../kernel/vault.ts'
import { hashPassword, verifyPassword } from '../../../kernel/passwords.ts'
import { endPasskeyAddition } from './passkey-addition.ts'
import { teamCredentials, teamPasskeys, teamSessions, teamTwoFactors, teamLogins, teamVerifications } from './team.sql.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import { INTERNAL_NETWORKS } from '../../../kernel/internal-networks.ts'
import { AuthRefusal, SESSION_TTL_SECONDS, SESSION_UPDATE_AGE_SECONDS, teamAuthSecrets, TRUST_BROWSER_SECONDS, TWO_FACTOR_PENDING_SECONDS, type TeamAuthKeys, type TeamAuthOptions, type TeamOidcOptions, type TeamOidcProvider } from './auth-common.ts'
import { oidcAddressProblem, oidcEmail } from './oidc.ts'
import { acceptInvitationBySignIn } from './auth-store.ts'
import { db } from './data.ts'

/**
 * A passkey assertion checked to confirm who is already signed in (`confirmIdentity`, the module approval flow of
 * decision 0011 point 6), not to sign in: Better Auth's own verification runs (challenge, origin, signature, counter),
 * then the passkey must be this team member's, and no session is made. Set only around that call.
 */
interface PasskeyConfirmation {
  memberId: string
  confirmed: boolean
}
const passkeyConfirmation = new AsyncLocalStorage<PasskeyConfirmation>()

/** Runs `verify` (Better Auth's passkey verification) as a confirmation for `memberId`: true when it confirmed them. */
async function confirmWithPasskey(memberId: string, verify: () => Promise<unknown>): Promise<boolean> {
  const check: PasskeyConfirmation = { memberId, confirmed: false }
  try {
    await passkeyConfirmation.run(check, verify)
  } catch (error) {
    if (!(error instanceof APIError)) throw error
  }
  return check.confirmed
}

/**
 * Better Auth for editors (decision 0009): sessions, password sign-in and password changes, two-factor (TOTP with
 * backup codes) and passkeys, on its own tables (`auth_*`, its copy of each member in `team_logins`). Better Auth answers "who is this"; SHADE
 * keeps roles, permissions, the audit log, the last-admin guard and API tokens.
 *
 * - Sign-up is off: admins create team members (team service).
 * - Passwords keep SHADE's scrypt format (crypto.ts), so existing hashes still verify.
 * - Inactive team members and AI team members never get a session: refused with the same error as a wrong password.
 * - Every sign-in (password, two-factor code, passkey) sets `last_login_at` and is audited once as `team.login`,
 *   with the IP hashed (`meta.ipHash`) and `via: admin` (editors only sign in through the admin).
 *   A password sign-in is recorded after the two-factor module had its say (the `shade-sign-in` module below): when
 *   a code is still needed there is no sign-in yet, and the code step records it. Sessions re-issued for someone
 *   already signed in (a password change, confirming two-factor) are not sign-ins.
 * - The code step after the password must come within 10 minutes; "Trust this browser" lasts 30 days. Wrong codes
 *   are limited by the API's sign-in rate limit (`auth.two-factor`).
 * - No telemetry: nothing leaves the client's server.
 * - Only the passkey endpoints are reachable over HTTP (PUBLIC_AUTH_PATHS); everything else goes through the API's
 *   own routes, which call the functions below (through auth-loader.ts) and add SHADE's rules.
 * - Made through `createTeamAuth` (auth-loader.ts), which imports this file on first use: Better Auth takes a second to
 *   load, and most of what imports core never signs anyone in.
 * - Only reviewed parts of Better Auth (decision 0009): its core, two-factor and passkeys. `scripts/better-auth.test.ts`
 *   lists the modules loaded here and fails when one is added without updating it and 0009.
 */
/**
 * The options the team's Better Auth is typed by: its modules, by Better Auth's own types. Named, so this file's own
 * declarations name them instead of spelling out what they reach (the passkey module's WebAuthn types, from a package
 * core doesn't depend on). Nothing outside this file sees it: auth-loader.ts hands out an opaque handle.
 */
type TeamAuthConfig = Omit<BetterAuthOptions, 'plugins'> & {
  plugins: [ReturnType<typeof twoFactor>, ReturnType<typeof passkey>, ReturnType<typeof genericOAuth>, BetterAuthPlugin]
}

/** Every refusal of a sign-in: the same as a wrong password, with a code Better Auth's provider callback can redirect with. */
const signInRefused = () => new APIError('UNAUTHORIZED', { message: 'Invalid email or password', key: 'team.errors.invalidLogin', code: 'SHADE_SIGN_IN_REFUSED' })

/**
 * One identity provider for Better Auth's `generic-oauth` module (decision 0009 point 10): its preset, with the ID token
 * always verified against the provider's published keys (a provider whose keys can't be read is not offered), PKCE,
 * state and nonce (Better Auth's defaults), nobody created, and signing out of SHADE leaving the provider alone. Only
 * `openid email profile` is asked for: no refresh token. `emailVerified` is SHADE's rule (oidc.ts), which Better Auth's
 * linking by address relies on.
 */
function oidcProviderConfig(provider: TeamOidcProvider, oidc: TeamOidcOptions): GenericOAuthConfig {
  const shared = {
    providerId: provider.id,
    clientId: provider.clientId,
    clientSecret: provider.clientSecret,
    scopes: ['openid', 'email', 'profile'],
    requireIdTokenVerification: true,
    disableSignUp: true,
    disableProviderLogout: true,
    overrideUserInfo: false,
    mapProfileToUser: (profile: Record<string, unknown>) => ({ emailVerified: oidcAddressProblem(provider, profile, oidc.domains) === null })
  }
  switch (provider.id) {
    case 'microsoft': {
      const preset = microsoftEntraId({ clientId: provider.clientId, clientSecret: provider.clientSecret, tenantId: provider.tenantId! })
      const readToken = preset.getUserInfo!
      // The ID token's claims only: no call to Microsoft Graph's userinfo with the access token.
      return { ...preset, ...shared, userInfoUrl: undefined, getUserInfo: tokens => readToken({ ...tokens, accessToken: undefined }) }
    }
    case 'google':
      return {
        ...shared,
        discoveryUrl: 'https://accounts.google.com/.well-known/openid-configuration',
        // Only narrows Google's account chooser; the token's `hd` is what SHADE checks.
        authorizationUrlParams: { hd: oidc.domains.length === 1 ? oidc.domains[0]! : '*' }
      }
    case 'keycloak':
      return { ...keycloak({ clientId: provider.clientId, clientSecret: provider.clientSecret, issuer: provider.issuer! }), ...shared }
  }
}

/** An account row without a provider's tokens (decision 0017: the link is all SHADE keeps); a password row is left as it is. */
function withoutProviderTokens<T extends { accessToken?: string | null, refreshToken?: string | null, idToken?: string | null }>(account: T): T {
  return { ...account, ...('accessToken' in account ? { accessToken: null } : {}), ...('refreshToken' in account ? { refreshToken: null } : {}), ...('idToken' in account ? { idToken: null } : {}) }
}

export function teamBetterAuth(options: TeamAuthOptions): Auth<TeamAuthConfig> {
  const handle = db(options)
  const url = new URL(options.baseURL)

  // In the transaction `tx` of SHADE's change; after a change Better Auth committed itself (a passkey), in one of its own.
  const audit = async (tx: DbOrTx, memberId: string, action: string, summary: string, meta?: Record<string, unknown>) => {
    const [teamMember] = await tx.select({ id: teamMembers.id, role: teamMembers.role, name: teamMembers.name }).from(teamMembers).where(eq(teamMembers.id, memberId))
    if (teamMember) await recordAudit({ db: tx }, { actor: teamMember, via: 'admin' }, { action, targetType: 'team-member', targetId: memberId, summary, meta })
  }
  const auditAfter = (memberId: string, action: string, summary: string) => handle.transaction(tx => audit(tx, memberId, action, summary))
  // The sign-in's IP is stored hashed, like a form submission's: the same address gives the same hash (to spot a
  // pattern), but the address itself is not kept (the same vault as the runtime's).
  const vault = createVault(options.secret, 'shade:plugin-settings')
  const signedIn = async (memberId: string, ip: string | null | undefined, method: string) => {
    // A sign-in is not a change to the member: `updatedAt` stays, so a form open on them still saves (concurrency pass CP1).
    await handle.transaction(async (tx) => {
      await tx.update(teamMembers).set({ lastLoginAt: new Date(), updatedAt: sql`${teamMembers.updatedAt}` }).where(eq(teamMembers.id, memberId))
      await audit(tx, memberId, 'team.login', 'Signed in', { ipHash: ip ? vault.hash(ip) : null, method })
    })
  }

  const oidc = options.oidc ?? null
  /**
   * Who may sign in through a provider (decision 0009 point 10), on every link and every later sign-in: the provider's
   * address passes SHADE's rule, and it is the address of an active team member who isn't an AI account. Better Auth
   * matched the member by that address (or by the provider's account it linked before); nobody is created. Any other
   * way in (a password) passes untouched.
   */
  const validateOidc = async ({ user: { id }, source }: { user: { id?: unknown }, source: { method: string, oauth?: { providerId: string, profile?: Record<string, unknown> } } }) => {
    if (source.method !== 'oauth') return
    const refused = { error: 'access_denied' }
    const provider = oidc?.providers.find(candidate => candidate.id === source.oauth?.providerId)
    const claims = source.oauth?.profile ?? {}
    if (!provider || oidcAddressProblem(provider, claims, oidc!.domains) || typeof id !== 'string') return refused
    const [member] = await handle.select({ email: teamMembers.email, active: teamMembers.active, role: teamMembers.role }).from(teamMembers).where(eq(teamMembers.id, id))
    if (!member?.active || !can({ role: member.role }, 'team.sign-in') || member.email.toLowerCase() !== oidcEmail(claims)) return refused
  }

  // APP_SECRET signs the session cookie; it and APP_SECRET_PREVIOUS open two-factor secrets (decision 0007 point 12).
  const { secrets, legacy } = teamAuthSecrets({ current: options.secret, previous: options.previousSecrets ?? [] })
  return betterAuth<TeamAuthConfig>({
    appName: 'SHADE',
    baseURL: options.baseURL,
    basePath: '/api/auth',
    secrets,
    secret: legacy,
    telemetry: { enabled: false },
    // An identity provider's answer that is refused before SHADE's own error address is known (a token that fails its
    // check, a forged state) goes back to the sign-in page, like every other refusal (decision 0009 point 10).
    onAPIError: { errorURL: `${options.baseURL.replace(/\/+$/, '')}/login` },
    database: drizzleAdapter(handle, {
      provider: 'pg',
      schema: { teamLogins, teamSessions, teamCredentials, teamVerifications, teamTwoFactors, teamPasskeys }
    }),
    // Its own copy of each member who can sign in (`team_logins`, kept in step by auth-store.ts); who they are and may
    // be (role, active) stays in `team_members`, read by the hooks below and by the team service.
    user: { modelName: 'teamLogins', validateUserInfo: validateOidc },
    session: { modelName: 'teamSessions', fields: { userId: 'memberId' }, expiresIn: SESSION_TTL_SECONDS, updateAge: SESSION_UPDATE_AGE_SECONDS },
    account: {
      modelName: 'teamCredentials',
      fields: { userId: 'memberId', accountId: 'providerAccountId' },
      // A provider's account is linked to the team member with its address (decision 0009 point 10): only when SHADE's
      // rule says the provider proved it (`emailVerified`; no provider trusted by name). SHADE's own copy of the member
      // is not marked verified (an admin typed the address), so that is not asked for.
      accountLinking: { enabled: true, trustedProviders: [], requireLocalEmailVerified: false, allowDifferentEmails: false, updateUserInfoOnLink: false },
      // The provider's tokens are not kept (decision 0017): the link is all SHADE needs.
      updateAccountOnSignIn: false
    },
    verification: { modelName: 'teamVerifications' },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
      maxPasswordLength: 256,
      password: {
        hash: hashPassword,
        verify: ({ hash, password }) => verifyPassword(password, hash)
      }
    },
    plugins: [
      twoFactor({
        issuer: 'SHADE',
        twoFactorCookieMaxAge: TWO_FACTOR_PENDING_SECONDS,
        trustDeviceMaxAge: TRUST_BROWSER_SECONDS,
        schema: { twoFactor: { modelName: 'teamTwoFactors', fields: { userId: 'memberId' } } }
      }),
      passkey({
        rpID: url.hostname,
        rpName: 'SHADE',
        origin: url.origin,
        schema: { passkey: { modelName: 'teamPasskeys', fields: { userId: 'memberId' } } },
        authentication: {
          // A confirmation (`confirmWithPasskey`), not a sign-in: the passkey must be the signed-in team member's; its
          // counter moves on as a sign-in's would, and stopping here makes no session.
          afterVerification: async ({ verification, clientData }) => {
            const check = passkeyConfirmation.getStore()
            if (!check) return
            const [row] = await handle.select({ id: teamPasskeys.id, memberId: teamPasskeys.memberId }).from(teamPasskeys).where(eq(teamPasskeys.credentialID, clientData.id))
            if (row?.memberId === check.memberId) {
              await handle.update(teamPasskeys).set({ counter: verification.authenticationInfo.newCounter }).where(eq(teamPasskeys.id, row.id))
              check.confirmed = true
            }
            throw new APIError('FORBIDDEN', { message: 'Confirmed without signing in', key: 'team.errors.confirmationOnly', code: 'SHADE_CONFIRMATION_ONLY' })
          }
        }
      }),
      genericOAuth({ config: (oidc?.providers ?? []).map(provider => oidcProviderConfig(provider, oidc!)) }),
      // After two-factor (modules' hooks run in order): a password sign-in that still needs a code has no session
      // left here, so only real sign-ins are recorded, a trusted browser's included.
      {
        id: 'shade-sign-in',
        hooks: {
          after: [{
            matcher: (context: { path?: string }) => !!context.path?.startsWith('/sign-in/'),
            handler: createAuthMiddleware(async (ctx) => {
              const created = ctx.context.newSession
              if (created) await signedIn(created.user.id, created.session.ipAddress, 'password')
            })
          }]
        }
      }
    ],
    advanced: {
      cookiePrefix: 'shade',
      useSecureCookies: url.protocol === 'https:',
      // The visitor's IP is read from the right of X-Forwarded-For, past our own proxies (not the spoofable left).
      ipAddress: { trustedProxies: [...INTERNAL_NETWORKS] },
      database: { generateId: 'uuid' }
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session, context) => {
            const [teamMember] = await handle.select({ active: teamMembers.active, role: teamMembers.role }).from(teamMembers).where(eq(teamMembers.id, session.userId))
            if (!teamMember?.active || !can({ role: teamMember.role }, 'team.sign-in')) throw signInRefused()
            // SHADE_OIDC_REQUIRED (decision 0009 point 10): team members other than admins sign in through a provider
            // only. A session re-issued for someone signed in already (a password change) is not a sign-in.
            if (oidc?.required && !can({ role: teamMember.role }, 'team.sign-in.without-provider') && !context?.path?.startsWith('/callback/') && !context?.context.session) {
              throw new APIError('UNAUTHORIZED', { message: 'Sign in through the identity provider', key: 'team.errors.signInThroughProvider', code: 'SHADE_PROVIDER_REQUIRED' })
            }
          },
          after: async (session, context) => {
            // A password change re-issues the session, and so does confirming two-factor while signed in: neither is a
            // new sign-in. (The code step of signing in has no session yet, so it does count.)
            if (context?.path === '/change-password') return
            if (context?.path?.startsWith('/two-factor/') && context.context.session) return
            // Password sign-ins are recorded by the `shade-sign-in` module, once two-factor has decided.
            if (context?.path?.startsWith('/sign-in/')) return
            // A first sign-in through a provider accepts the invitation: the provider proved the address.
            if (context?.path?.startsWith('/callback/')) await acceptInvitationBySignIn(handle, session.userId)
            await signedIn(session.userId, session.ipAddress, signInMethod(context?.path))
          }
        }
      },
      account: {
        create: { before: async account => ({ data: withoutProviderTokens(account) }) },
        update: { before: async account => ({ data: withoutProviderTokens(account) }) }
      }
    },
    hooks: {
      // Signing in with an ID token the browser sends is never allowed (decision 0009 point 10): `/sign-in/social` is not
      // reachable over HTTP, and refused here as well.
      before: createAuthMiddleware(async (ctx) => {
        const body: unknown = ctx.body
        if (ctx.path === '/sign-in/social' && typeof body === 'object' && body !== null && 'idToken' in body) {
          throw new APIError('FORBIDDEN', { message: 'Signing in with an ID token is not allowed', key: 'team.errors.idTokenRefused', code: 'SHADE_ID_TOKEN_REFUSED' })
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        const memberId = ctx.context.session?.user.id ?? ctx.context.newSession?.user.id
        if (ctx.path === '/passkey/verify-registration' && memberId && !(ctx.context.returned instanceof Error)) {
          // The password's leave is for one passkey (review F2).
          if (ctx.context.session) await endPasskeyAddition(handle, ctx.context.session.session.id)
          await auditAfter(memberId, 'team.security', 'Added a passkey')
        }
        if (ctx.path === '/passkey/update-passkey' && memberId && !(ctx.context.returned instanceof Error)) {
          await auditAfter(memberId, 'team.security', 'Renamed a passkey')
        }
        if (ctx.path === '/passkey/delete-passkey' && memberId && !(ctx.context.returned instanceof Error)) {
          await auditAfter(memberId, 'team.security', 'Removed a passkey')
        }
      })
    }
  })
}

/** How a session was opened, for the audit entry. */
function signInMethod(path: string | undefined): string {
  if (path?.startsWith('/callback/')) return 'oidc'
  if (path?.startsWith('/passkey/')) return 'passkey'
  if (path?.startsWith('/two-factor/')) return 'two-factor'
  return 'password'
}

/** The team's Better Auth instance: only this file and auth-loader.ts (which keeps it out of sight) know its type. */
export type TeamBetterAuth = ReturnType<typeof teamBetterAuth>

/** The code in a Better Auth refusal's body (`INVALID_PASSWORD`), read as data. */
const RefusalBody = z.looseObject({ code: z.string().optional() })

/**
 * Runs one Better Auth call, its refusals (a wrong password or code, a stale session) as SHADE's `AuthRefusal`, with
 * Better Auth's code; anything else is a failure and goes on as it is.
 */
async function refusing<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (error) {
    if (!(error instanceof APIError) || error.statusCode >= 500) throw error
    throw new AuthRefusal(RefusalBody.safeParse(error.body).data?.code ?? '', error.message, { cause: error })
  }
}

/** A session as the team part reads it: its id and its team member's. */
export interface TeamSession {
  id: string
  memberId: string
}

/**
 * The session `headers`' cookie names, or null. With `refresh` it may be extended (at most once a day); the answer
 * headers then carry the renewed cookie.
 */
export async function readTeamSession(auth: TeamBetterAuth, headers: Headers, refresh: boolean): Promise<{ session: TeamSession | null, headers: Headers }> {
  const result = await auth.api.getSession({ headers, returnHeaders: true, ...(refresh ? {} : { query: { disableRefresh: true } }) })
  const found = result.response
  return { session: found ? { id: found.session.id, memberId: found.user.id } : null, headers: result.headers }
}

/** Signs in with a password: the member, or that a code is needed next (with its short-lived cookie). */
export async function signInTeamMember(auth: TeamBetterAuth, input: { email: string, password: string }, headers: Headers): Promise<{ memberId: string | null, headers: Headers }> {
  const result = await refusing(() => auth.api.signInEmail({ body: { email: input.email, password: input.password, rememberMe: true }, headers, returnHeaders: true }))
  const response: { twoFactorRedirect?: boolean, user?: { id: string } } = result.response
  return { memberId: response.twoFactorRedirect ? null : response.user?.id ?? null, headers: result.headers }
}

/**
 * Checks a two-factor code (or a backup code) for the cookie `headers` carry. `signIn`: the code step of signing in,
 * which makes the session (`trustDevice`: remember this browser); otherwise only the check (confirming one's identity,
 * turning two-factor on), with no new session for a backup code.
 */
export async function checkTeamCode(auth: TeamBetterAuth, input: { code: string, backup: boolean, trustDevice?: boolean }, headers: Headers, signIn: boolean): Promise<{ memberId: string | null, headers: Headers }> {
  const body = { code: input.code, ...(input.trustDevice !== undefined ? { trustDevice: input.trustDevice } : {}) }
  const result = input.backup
    ? await refusing(() => auth.api.verifyBackupCode({ body: { ...body, ...(signIn ? {} : { disableSession: true }) }, headers, returnHeaders: true }))
    : await refusing(() => auth.api.verifyTOTP({ body, headers, returnHeaders: true }))
  const response: { user?: { id: string } } = result.response
  return { memberId: response.user?.id ?? null, headers: result.headers }
}

/** Checks the signed-in member's password (an `AuthRefusal` with `INVALID_PASSWORD` when it is wrong). */
export async function checkTeamPassword(auth: TeamBetterAuth, password: string, headers: Headers): Promise<void> {
  await refusing(() => auth.api.verifyPassword({ body: { password }, headers }))
}

/** Starts two-factor with the password: the `otpauth://` link and the backup codes. */
export async function startTeamTwoFactor(auth: TeamBetterAuth, password: string, headers: Headers): Promise<{ totpURI: string, backupCodes: string[] }> {
  const setup = await refusing(() => auth.api.enableTwoFactor({ body: { password }, headers }))
  if (setup.method !== 'totp') throw new Error('Expected an authenticator app setup')
  return { totpURI: setup.totpURI, backupCodes: setup.backupCodes }
}

/** Turns two-factor off with the password. */
export async function stopTeamTwoFactor(auth: TeamBetterAuth, password: string, headers: Headers): Promise<void> {
  await refusing(() => auth.api.disableTwoFactor({ body: { password }, headers }))
}

/** Ends the session of `headers`' cookie: the answer headers clear the cookie. */
export async function signOutTeamSession(auth: TeamBetterAuth, headers: Headers): Promise<Headers> {
  return (await refusing(() => auth.api.signOut({ headers, returnHeaders: true }))).headers
}

/** Changes the signed-in member's own password, ending their other sessions: the answer headers carry the new cookie. */
export async function changeOwnTeamPassword(auth: TeamBetterAuth, input: { currentPassword: string, newPassword: string }, headers: Headers): Promise<Headers> {
  return (await refusing(() => auth.api.changePassword({ body: { ...input, revokeOtherSessions: true }, headers, returnHeaders: true }))).headers
}

/** The options for a passkey assertion (WebAuthn `navigator.credentials.get`), with the challenge cookie. */
export async function teamPasskeyOptions(auth: TeamBetterAuth, headers: Headers): Promise<{ value: unknown, headers: Headers }> {
  const result = await refusing(() => auth.api.generatePasskeyAuthenticationOptions({ headers, returnHeaders: true }))
  return { value: result.response, headers: result.headers }
}

/** WebAuthn's JSON of an assertion, as Better Auth's passkey module takes it. */
type PasskeyAssertion = NonNullable<Parameters<TeamBetterAuth['api']['verifyPasskeyAuthentication']>[0]>['body']['response']

/**
 * Whether a passkey assertion confirms `memberId`, who is signed in already (`confirmWithPasskey`): no session is made.
 * Better Auth checks the assertion's shape (`verifyAuthenticationResponse`); anything else is no assertion.
 */
export async function confirmTeamPasskey(auth: TeamBetterAuth, memberId: string, assertion: Record<string, unknown>, headers: Headers): Promise<boolean> {
  // Kept as it came: its type is WebAuthn's JSON from a package core doesn't depend on, and parsing it here again would
  // duplicate Better Auth's own check.
  const response = assertion as unknown as PasskeyAssertion
  return confirmWithPasskey(memberId, () => auth.api.verifyPasskeyAuthentication({ body: { response }, headers }))
}

/** Answers one of the passkey endpoints the browser calls (`PUBLIC_AUTH_PATHS`) with Better Auth. */
export function handleTeamAuth(auth: TeamBetterAuth, request: Request): Promise<Response> {
  return auth.handler(request)
}

/** Better Auth's secret configuration for `keys`, as the team's Better Auth builds it from its `secrets`. */
export function secretConfig(keys: TeamAuthKeys): SecretConfig {
  const { secrets, legacy } = teamAuthSecrets(keys)
  return { keys: new Map(secrets.map(secret => [secret.version, secret.value])), currentVersion: secrets[0]!.version, legacySecret: legacy }
}

/**
 * A two-factor value (secret or backup codes) encrypted again with APP_SECRET (decision 0007 point 12): as it is when
 * it already is; one with a version opened by its secret, a bare one (from before versions) by any of them.
 */
export async function reencryptTwoFactorValue(value: string, keys: TeamAuthKeys): Promise<string> {
  const config = secretConfig(keys)
  if (value.startsWith(`$ba$${config.currentVersion}$`)) return value
  let plain: string | undefined
  if (value.startsWith('$ba$')) {
    plain = await symmetricDecrypt({ key: config, data: value })
  } else {
    for (const secret of [keys.current, ...keys.previous]) {
      try {
        plain = await symmetricDecrypt({ key: secret, data: value })
        break
      } catch {
        // Not this secret: the next one.
      }
    }
    if (plain === undefined) throw new Error('No APP_SECRET opens this two-factor value')
  }
  return symmetricEncrypt({ key: config, data: plain })
}

/**
 * Starts a sign-in through one of the team's identity providers (decision 0009 point 10): the provider's address to
 * send the browser to, and the cookie that ties its answer to this browser (state, PKCE and nonce are Better Auth's).
 * The provider sends the browser back to `/api/auth/callback/<provider>`, which goes on to `callbackURL`, or to
 * `errorCallbackURL` with `?error=` when the sign-in is refused. An `AuthRefusal` for a provider that isn't set up.
 */
export async function startTeamOidcSignIn(auth: TeamBetterAuth, input: { provider: string, callbackURL: string, errorCallbackURL: string }, headers: Headers): Promise<{ url: string, headers: Headers }> {
  const result = await refusing(() => auth.api.signInSocial({
    body: { provider: input.provider, callbackURL: input.callbackURL, errorCallbackURL: input.errorCallbackURL, disableRedirect: true },
    headers,
    returnHeaders: true
  }))
  const response: { url?: string } = result.response
  if (!response.url) throw new AuthRefusal('PROVIDER_NOT_FOUND', 'No such identity provider')
  return { url: response.url, headers: result.headers }
}
