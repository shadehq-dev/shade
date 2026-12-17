import { randomBytes } from 'node:crypto'
import { recordAudit, recordAuditAlone } from '../../../../kernel/events/index.ts'
import { setTimeout as sleep } from 'node:timers/promises'
import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm'
import { PgTransaction } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import { inTransaction, moduleOfContext, type ServiceContext, withDb } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { conflict, forbidden, notFound, parseInput, serviceUnavailable, unauthorized } from '../../../../kernel/errors.ts'
import { guardedFetch, OUTBOUND_TIMEOUT_MS, type OutboundVerdict } from '../../../../kernel/outbound.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { installedModules, isUntrustedModule } from '../../../../kernel/modules/loader.ts'
import type { ShadeModule } from '../../../../kernel/modules/define.ts'
import {
  authorizationUrl,
  isLocalPath,
  needsRefresh,
  OAUTH_NAME,
  OAUTH_STATE_TTL_MS,
  OAuthTokenError,
  oauthState,
  pkcePair,
  readTokenAnswer,
  type OAuthTokens
} from '../../../../kernel/protection/oauth.ts'
import { countOldSealed, openSealed, resealRows, type SealedCount, type SealedRow, type Vault } from '../../../../kernel/vault.ts'
import type { OAuthAccount, ModuleOAuthProvider } from '../shared/oauth.ts'
import { networkSeams, moduleFetch } from './network.ts'
import { moduleOauthGrants as grants, moduleOauthStates as states } from './oauth.sql.ts'
import { readModuleSettings } from './modules.ts'
import { db } from './data.ts'

/*
 * The OAuth2 client (decision 0002 point 9.9, batch C2; experimental, decision 0012 point 6): trusted modules connect
 * accounts at the providers their manifest part `oauth` names, with the authorization code flow and PKCE (`S256`).
 *
 * - An admin starts a connection (`startOAuth`, `packages.manage`): a `state` and a PKCE verifier are made and kept
 *   (the state as a keyed hash, the verifier sealed), bound to the admin's session, for 10 minutes, and the browser is
 *   sent to the provider with the challenge and the instance's one redirect address,
 *   `<SHADE_ADMIN_URL or SHADE_API_URL>/api/packages/oauth/callback`, made from the configuration, never the request.
 * - The provider sends the browser back (`finishOAuth`): the state is taken once, and only in the session that started
 *   it; the code is exchanged with the verifier and the same redirect address. Every refusal is one 403 that says
 *   nothing of why; why is audited (`protection.oauth-refused`) once per module a minute.
 * - The tokens are sealed with the vault, refreshed before they end (`oauthAccessToken`: one container at a time under
 *   a lease, the refresh token claimed in the row, the provider called with no transaction open), sealed again by `rotate-secrets` and revoked at the provider when the module is uninstalled or an
 *   admin disconnects the account. A refresh token the provider refuses marks the account `broken` (audited once);
 *   a provider that does not answer is audited once a minute and the call is UNAVAILABLE.
 * - SHADE calls the token and revocation endpoints itself, to exactly their origin, over https, with no redirect, on a
 *   host the module's `network` capability names (checked at load); the module calls the provider's API through
 *   `oauthFetch`, which is `moduleFetch` with the access token.
 * Tokens are never returned to a browser, a module's settings, a backup or an export, and never logged.
 */

/** The callback's path: the instance's one redirect address is its admin address (or API address) with it. */
export const OAUTH_CALLBACK_PATH = '/api/packages/oauth/callback'

/** Refusals and failing providers are audited at most once per key in this window. */
const AUDIT_WINDOW_MS = 60_000

/** Why a callback was refused: audited, never answered. */
export type OAuthRefusalReason
  = | 'no-state' | 'unknown-state' | 'expired-state' | 'other-session' | 'provider-error' | 'no-code'
    | 'token-invalid_grant' | 'token-refused' | 'token-malformed' | 'token-unavailable'

/** The redirect address the provider must have registered, exactly. */
export function oauthRedirectUri(ctx: Pick<ServiceContext, 'adminUrl' | 'apiUrl'>): string {
  const base = ctx.adminUrl ?? ctx.apiUrl
  if (!base) throw conflict({ key: 'packages.errors.oauthNoAddress' }, 'Connecting an account needs SHADE_API_URL (or SHADE_ADMIN_URL)')
  return new URL(OAUTH_CALLBACK_PATH, base).toString()
}

function trustedModule(name: string): ShadeModule {
  const plugin = installedModules().find(candidate => candidate.name === name)
  if (!plugin || isUntrustedModule(name)) throw notFound({ key: 'packages.errors.moduleNotFound' }, 'Module not found')
  return plugin
}

function providerOf(plugin: ShadeModule, provider: string): ModuleOAuthProvider {
  const found = Object.hasOwn(plugin.oauth ?? {}, provider) ? plugin.oauth![provider] : undefined
  if (!found) throw notFound({ key: 'packages.errors.oauthNoProvider' }, `The ${plugin.name} module connects to no provider "${provider}"`)
  return found
}

function vaultOf(ctx: ServiceContext): Vault {
  if (!ctx.vault) throw new Error('OAuth2 connections need the vault')
  return ctx.vault
}

/** Audits `entry` once per `key` a minute (counted on the counters port); without the port, every time. */
async function auditOnceAMinute(ctx: ServiceContext, key: string, entry: Parameters<typeof recordAudit>[2]): Promise<void> {
  try {
    if (ctx.counters) {
      const marker = await ctx.counters.hit(`${key}:${Math.floor(Date.now() / AUDIT_WINDOW_MS)}`, { limit: 1, windowMs: AUDIT_WINDOW_MS })
      if (!marker.allowed) return
    }
    await recordAuditAlone(ctx, ctx, entry)
  } catch (error) {
    // The refusal or failure stands; the error log says why it isn't audited.
    ctx.log.error('an OAuth2 refusal or failure could not be audited', { error })
  }
}

/** The client's credentials, read at every call so an admin's change counts at once. */
async function clientOf(ctx: { db: DbOrTx, vault?: Vault | undefined }, plugin: string, provider: ModuleOAuthProvider) {
  const settings = await readModuleSettings(ctx, plugin)
  const clientId = settings[provider.clientId]
  if (typeof clientId !== 'string' || !clientId.trim()) {
    throw conflict({ key: 'packages.errors.oauthNoClient', params: { plugin } }, `Set the ${plugin} module's client id first`)
  }
  const secret = provider.clientSecret === undefined ? null : settings[provider.clientSecret]
  if (provider.clientSecret !== undefined && (typeof secret !== 'string' || !secret)) {
    throw conflict({ key: 'packages.errors.oauthNoClient', params: { plugin } }, `Set the ${plugin} module's client secret first`)
  }
  return { clientId: clientId.trim(), clientSecret: typeof secret === 'string' ? secret : null }
}

type Client = Awaited<ReturnType<typeof clientOf>>

/**
 * A form POST to one of the provider's endpoints from SHADE itself: to exactly that origin, over https, no redirect,
 * through the kernel's outbound gate (public addresses only, pinned; the modules' network stand-ins in tests).
 */
async function postForm(plugin: string, endpoint: string, client: Client, params: Record<string, string>): Promise<{ status: number, body: unknown }> {
  const origin = new URL(endpoint).origin
  const check = (url: URL, hop: number): OutboundVerdict => (hop === 0 && url.protocol === 'https:' && url.origin === origin ? { allow: true } : { allow: false, reason: 'host' })
  const form = new URLSearchParams({ ...params, client_id: client.clientId })
  if (client.clientSecret !== null) form.set('client_secret', client.clientSecret)
  let response: Response
  try {
    response = await guardedFetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'accept': 'application/json' },
      body: form.toString()
    }, { check }, { ...networkSeams(), owner: `package:${plugin}:oauth`, redirect: 'manual' })
  } catch {
    // A refusal, a timeout, no answer: nothing of it is the provider's word on the grant.
    throw new OAuthTokenError('unavailable')
  }
  const text = await response.text()
  let body: unknown
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = null
  }
  return { status: response.status, body }
}

/** Calls the token endpoint. */
async function tokenCall(plugin: string, provider: ModuleOAuthProvider, client: Client, params: Record<string, string>): Promise<OAuthTokens> {
  const now = Date.now()
  const answer = await postForm(plugin, provider.tokenUrl, client, params)
  return readTokenAnswer(answer.status, answer.body, now)
}

const StartOAuthInput = z.object({
  plugin: z.string().min(1),
  provider: z.string().regex(OAUTH_NAME),
  account: z.string().regex(OAUTH_NAME).default('default'),
  returnTo: z.string().max(500).refine(isLocalPath, 'Must be a path on the admin').optional()
})

/**
 * Starts connecting an account of `provider` for a trusted module: the address to send the admin's browser to.
 * Permission: `packages.manage`, a team member's session (`sessionId`), never a token. The connection must be
 * finished in the same session within 10 minutes. Started connections that ran out are deleted here.
 */
export async function startOAuth(ctx: ServiceContext, sessionId: string | null, input: z.input<typeof StartOAuthInput>): Promise<{ url: string }> {
  assertCan(ctx.actor, 'packages.manage')
  const teamMemberId = teamMemberIdOf(ctx)
  if (!teamMemberId || !sessionId) throw unauthorized({ key: 'api.errors.sessionOnly' }, 'This route takes a signed-in session, never a token')
  const { plugin: name, provider: providerName, account, returnTo } = parseInput(StartOAuthInput, input)
  const vault = vaultOf(ctx)
  const plugin = trustedModule(name)
  const provider = providerOf(plugin, providerName)
  const client = await clientOf(ctx, name, provider)
  const redirectUri = oauthRedirectUri(ctx)
  const state = oauthState()
  const pkce = pkcePair()
  await db(ctx).delete(states).where(lt(states.expiresAt, new Date()))
  await db(ctx).insert(states).values({
    stateHash: vault.hash(state),
    module: name,
    provider: providerName,
    account,
    verifierSealed: vault.seal(pkce.verifier),
    sessionHash: vault.hash(sessionId),
    teamMemberId,
    returnTo: returnTo ?? `/modules`,
    expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MS)
  })
  return {
    url: authorizationUrl({
      authorizeUrl: provider.authorizeUrl,
      clientId: client.clientId,
      redirectUri,
      scopes: provider.scopes,
      state,
      challenge: pkce.challenge,
      params: provider.authorizeParams
    })
  }
}

/** What the provider sent the browser back with (the callback's query). */
export interface OAuthCallback {
  state?: string | undefined
  code?: string | undefined
  error?: string | undefined
}

/**
 * Finishes a connection when the provider sends the browser back: takes the `state` once (a keyed hash, so a guess
 * is never compared in the clear), checks it is the session's and in time, exchanges the code with the PKCE verifier
 * and the exact redirect address, and keeps the tokens sealed. Gives where in the admin to go. Every refusal is
 * FORBIDDEN without saying why, audited as `protection.oauth-refused` once per module a minute. Audit
 * `packages.oauth.connect`.
 */
export async function finishOAuth(ctx: ServiceContext, sessionId: string | null, callback: OAuthCallback): Promise<{ plugin: string, provider: string, account: string, returnTo: string }> {
  const vault = vaultOf(ctx)
  const refuse = async (reason: OAuthRefusalReason, plugin: string | null, meta: Record<string, unknown> = {}): Promise<never> => {
    await auditOnceAMinute(ctx, `oauth-refused:${plugin ?? '-'}`, {
      action: 'protection.oauth-refused',
      targetType: 'package',
      targetId: plugin ?? '',
      summary: `Refused an OAuth2 callback${plugin ? ` for ${plugin}` : ''}: ${reason}`,
      meta: { reason, ...meta }
    })
    throw forbidden({ key: 'packages.errors.oauthRefused' }, 'The account could not be connected')
  }
  if (!callback.state || callback.state.length > 512) return refuse('no-state', null)
  const [pending] = await db(ctx).delete(states).where(eq(states.stateHash, vault.hash(callback.state))).returning()
  if (!pending) return refuse('unknown-state', null)
  if (pending.expiresAt.getTime() <= Date.now()) return refuse('expired-state', pending.module)
  // Bound to the session that started it: a link made in another browser (CSRF on the callback) finishes nothing.
  if (!sessionId || !vault.hashMatches(sessionId, pending.sessionHash) || teamMemberIdOf(ctx) !== pending.teamMemberId) {
    return refuse('other-session', pending.module)
  }
  if (callback.error !== undefined) return refuse('provider-error', pending.module, { error: /^[\w.-]{1,64}$/.test(callback.error) ? callback.error : 'other' })
  if (!callback.code || callback.code.length > 4096) return refuse('no-code', pending.module)
  assertCan(ctx.actor, 'packages.manage')
  const plugin = trustedModule(pending.module)
  const provider = providerOf(plugin, pending.provider)
  const client = await clientOf(ctx, plugin.name, provider)
  let tokens: OAuthTokens
  try {
    tokens = await tokenCall(plugin.name, provider, client, {
      grant_type: 'authorization_code',
      code: callback.code,
      redirect_uri: oauthRedirectUri(ctx),
      code_verifier: vault.open(pending.verifierSealed)
    })
  } catch (error) {
    if (!(error instanceof OAuthTokenError)) throw error
    return refuse(`token-${error.reason}`, plugin.name, { provider: pending.provider, code: error.code })
  }
  const sealed = {
    accessTokenSealed: vault.seal(tokens.accessToken),
    refreshTokenSealed: tokens.refreshToken === null ? null : vault.seal(tokens.refreshToken),
    expiresAt: tokens.expiresAt,
    scope: tokens.scope,
    status: 'connected' as const,
    lastError: null,
    connectedBy: pending.teamMemberId,
    updatedAt: new Date()
  }
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await tx.insert(grants).values({ module: plugin.name, provider: pending.provider, account: pending.account, ...sealed })
      .onConflictDoUpdate({ target: [grants.module, grants.provider, grants.account], set: sealed })
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'packages.oauth.connect',
      targetType: 'package',
      targetId: plugin.name,
      summary: `Connected the ${plugin.name} module's ${pending.provider} account "${pending.account}"`,
      meta: { provider: pending.provider, account: pending.account, scope: tokens.scope }
    })
  })
  return { plugin: plugin.name, provider: pending.provider, account: pending.account, returnTo: pending.returnTo }
}

function accountOf(row: typeof grants.$inferSelect): OAuthAccount {
  return {
    plugin: row.module,
    provider: row.provider,
    account: row.account,
    status: row.status,
    scope: row.scope,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastError: row.lastError,
    connectedAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  }
}

/** A module's connected accounts, without tokens, for admins. Permission: `packages.manage`. */
export async function listOAuthAccounts(ctx: ServiceContext, plugin: string): Promise<OAuthAccount[]> {
  assertCan(ctx.actor, 'packages.manage')
  trustedModule(plugin)
  return (await db(ctx).select().from(grants).where(eq(grants.module, plugin)).orderBy(grants.provider, grants.account)).map(accountOf)
}

/** The module's own connected accounts (the SDK's `oauthAccounts`), without tokens. */
export async function oauthAccounts(ctx: ServiceContext): Promise<OAuthAccount[]> {
  const plugin = callingModule(ctx)
  return (await db(ctx).select().from(grants).where(eq(grants.module, plugin)).orderBy(grants.provider, grants.account)).map(accountOf)
}

function callingModule(ctx: ServiceContext): string {
  const plugin = moduleOfContext(ctx)
  if (!plugin) throw forbidden({ key: 'packages.errors.oauthNeedsContext' }, 'OAuth2 calls are made for a module: give it the context SHADE gave the module')
  return plugin
}

const notConnected = (provider: string, account: string) =>
  notFound({ key: 'packages.errors.oauthNotConnected', params: { provider, account } }, `No ${provider} account "${account}" is connected`)
const broken = (provider: string, account: string) =>
  conflict({ key: 'packages.errors.oauthBroken', params: { provider, account } }, `The ${provider} account "${account}" must be connected again`)

/** What a refresh came to. */
type Refreshed = { token: string } | { broke: string } | { failed: OAuthTokenError }

/**
 * The lease one container holds while it refreshes an account (decision 0007 point 3, as schedules hold theirs):
 * renewed every third of it, so it outlives the token call's own limit many times over.
 */
const REFRESH_LEASE_TTL_MS = 30_000
/**
 * How long a claim on the refresh token keeps every other container off it: past the token call's limit
 * (`OUTBOUND_TIMEOUT_MS`), so a holder that lost its lease mid-call still writes before anyone may try again.
 */
const REFRESH_CLAIM_MS = OUTBOUND_TIMEOUT_MS * 2
/** A request that finds another container refreshing waits this long at most for the fresh token, looking every… */
const REFRESH_WAIT_MS = OUTBOUND_TIMEOUT_MS + 2_000
const REFRESH_LOOK_MS = 100

/** The lease's name for one account. */
const refreshLeaseName = (grantId: string) => `oauth-refresh:${grantId}`

const unavailable = (provider: string) =>
  serviceUnavailable({ key: 'packages.errors.oauthUnavailable', params: { provider } }, `${provider} did not answer; try again later`)

/**
 * The module's access token for an account (the SDK's `oauthAccessToken`), refreshed first when it ends within a
 * minute. NOT_FOUND when the account is not connected; CONFLICT when it is broken, or breaks now because the provider
 * refused the refresh token (audited `packages.oauth.refresh-failed`, once); UNAVAILABLE when the provider does not
 * answer (audited once a minute) or another container's refresh did not end in time. The token is the module's to use
 * at once, never to store.
 *
 * No database transaction is open while the provider is called (up to `OUTBOUND_TIMEOUT_MS`), and a refresh token is
 * sent at most once, even to a provider that rotates them:
 * - one container refreshes an account at a time, under the kernel's lease `oauth-refresh:<grant>` (Redis);
 * - the holder claims the refresh token in a statement of its own (`refreshing_until`, only while nobody's claim stands
 *   and the tokens are still the ones it read), calls the provider with no transaction open, then writes the new tokens
 *   in one statement that holds only while its claim is still the row's;
 * - a request that finds the lease or a claim taken waits for the holder (at most `REFRESH_WAIT_MS`), then reads the
 *   fresh token;
 * - the claim outlasts a lost lease (Redis restarted or away mid-call): a new lease holder finds it and waits too.
 * Refused within a transaction, which would span the provider's call.
 */
export async function oauthAccessToken(ctx: ServiceContext, provider: string, account = 'default'): Promise<string> {
  const plugin = callingModule(ctx)
  const vault = vaultOf(ctx)
  const where = and(eq(grants.module, plugin), eq(grants.provider, provider), eq(grants.account, account))
  const waitUntil = Date.now() + REFRESH_WAIT_MS
  for (;;) {
    const [row] = await db(ctx).select().from(grants).where(where)
    if (!row) throw notConnected(provider, account)
    if (row.status === 'broken') throw broken(provider, account)
    if (!needsRefresh(row.expiresAt, Date.now())) {
      const token = openSealed(vault, row.accessTokenSealed)
      if (token !== null) return token
    }
    const outcome = refreshClaimed(row) ? 'busy' : await refreshOnce(ctx, plugin, provider, account, row)
    if (outcome !== 'busy') {
      if ('token' in outcome) return outcome.token
      if ('broke' in outcome) throw broken(provider, account)
      await auditOnceAMinute(ctx, `oauth-refresh:${plugin}:${provider}:${account}`, {
        action: 'packages.oauth.refresh-failed',
        targetType: 'package',
        targetId: plugin,
        summary: `Could not refresh the ${provider} account "${account}" of the ${plugin} module: ${outcome.failed.reason}`,
        meta: { provider, account, reason: outcome.failed.reason }
      })
      throw unavailable(provider)
    }
    // Another container is refreshing it: wait for its write.
    if (Date.now() >= waitUntil) throw unavailable(provider)
    await sleep(REFRESH_LOOK_MS)
  }
}

/** Whether a container's claim on the account's refresh token still stands. */
const refreshClaimed = (row: typeof grants.$inferSelect) => row.refreshingUntil !== null && row.refreshingUntil.getTime() > Date.now()

/**
 * One refresh of the account read as `seen`, under its lease: `busy` when another container holds the lease, or the
 * row changed or was claimed since it was read (the caller reads it again).
 */
async function refreshOnce(ctx: ServiceContext, plugin: string, provider: string, account: string, seen: typeof grants.$inferSelect): Promise<Refreshed | 'busy'> {
  if (db(ctx) instanceof PgTransaction) throw new Error('oauthAccessToken refreshes outside a transaction: the provider is called with none open')
  if (!ctx.leases) throw new Error('oauthAccessToken needs the leases port on the context')
  const vault = vaultOf(ctx)
  const config = providerOf(trustedModule(plugin), provider)
  const stop = new AbortController()
  const lease = await ctx.leases.hold(refreshLeaseName(seen.id), REFRESH_LEASE_TTL_MS, `oauth-${randomBytes(6).toString('hex')}`, stop.signal)
  if (!lease) return 'busy'
  try {
    // The claim: only while nobody's claim stands and the tokens are still the ones read.
    const claim = new Date(Date.now() + REFRESH_CLAIM_MS)
    const [claimed] = await db(ctx).update(grants).set({ refreshingUntil: claim })
      .where(and(
        eq(grants.id, seen.id),
        eq(grants.status, 'connected'),
        eq(grants.accessTokenSealed, seen.accessTokenSealed),
        seen.refreshTokenSealed === null ? isNull(grants.refreshTokenSealed) : eq(grants.refreshTokenSealed, seen.refreshTokenSealed),
        or(isNull(grants.refreshingUntil), lt(grants.refreshingUntil, new Date()))
      ))
      .returning({ id: grants.id })
    if (!claimed) return 'busy'
    const ours = and(eq(grants.id, seen.id), eq(grants.refreshingUntil, claim))
    const refreshToken = openSealed(vault, seen.refreshTokenSealed)
    let tokens: OAuthTokens
    try {
      if (refreshToken === null) throw new OAuthTokenError('invalid_grant', seen.refreshTokenSealed ? 'unreadable' : 'no_refresh_token')
      tokens = await tokenCall(plugin, config, await clientOf(ctx, plugin, config), { grant_type: 'refresh_token', refresh_token: refreshToken })
    } catch (error) {
      if (!(error instanceof OAuthTokenError) || (error.reason !== 'invalid_grant' && error.reason !== 'refused')) {
        // Not sent, or not answered: the refresh token is as it was, free for the next try.
        await db(ctx).update(grants).set({ refreshingUntil: null }).where(ours)
        if (error instanceof OAuthTokenError) return { failed: error }
        throw error
      }
      const code = error.code ?? error.reason
      await inTransaction(ctx, async (inTx) => {
        const tx = db(inTx)
        const [marked] = await tx.update(grants).set({ status: 'broken', lastError: code, refreshingUntil: null, updatedAt: new Date() }).where(ours).returning({ id: grants.id })
        if (!marked) return
        await recordAudit(withDb(ctx, tx), ctx, {
          action: 'packages.oauth.refresh-failed',
          targetType: 'package',
          targetId: plugin,
          summary: `The ${provider} account "${account}" of the ${plugin} module must be connected again: the provider refused its refresh token`,
          meta: { provider, account, reason: error.reason, code }
        })
      })
      return { broke: code }
    }
    // Written only while the claim is still the row's. When it is not (an admin disconnected or connected the account
    // again meanwhile), the new access token still serves this call and the row keeps what the admin did.
    await db(ctx).update(grants).set({
      accessTokenSealed: vault.seal(tokens.accessToken),
      // A provider that gives no new refresh token keeps the one it has.
      ...(tokens.refreshToken === null ? {} : { refreshTokenSealed: vault.seal(tokens.refreshToken) }),
      expiresAt: tokens.expiresAt,
      ...(tokens.scope === null ? {} : { scope: tokens.scope }),
      refreshingUntil: null,
      updatedAt: new Date()
    }).where(ours)
    return { token: tokens.accessToken }
  } finally {
    stop.abort()
  }
}

/**
 * `moduleFetch` with the account's access token (`Authorization: Bearer`), refreshed first when it ends within a
 * minute (the SDK's `oauthFetch`). Only to what the module's `network` capability allows; the header never follows a
 * redirect to another origin.
 */
export async function oauthFetch(ctx: ServiceContext, provider: string, url: string | URL, init: RequestInit & { account?: string } = {}): Promise<Response> {
  const { account, ...request } = init
  const token = await oauthAccessToken(ctx, provider, account)
  const headers = new Headers(request.headers)
  headers.set('authorization', `Bearer ${token}`)
  return moduleFetch(ctx, url, { ...request, headers })
}

/** A token to revoke, taken out of the store. */
interface TakenGrant {
  provider: string
  account: string
  token: string | null
  hint: 'refresh_token' | 'access_token'
}

/** Takes the module's grants out of the store (opened, so they can be revoked after the transaction). */
async function takeGrants(db: DbOrTx, vault: Vault | undefined, plugin: string, only?: { provider: string, account: string }): Promise<TakenGrant[]> {
  const where = only ? and(eq(grants.module, plugin), eq(grants.provider, only.provider), eq(grants.account, only.account)) : eq(grants.module, plugin)
  const rows = await db.delete(grants).where(where).returning()
  return rows.map((row) => {
    const refresh = openSealed(vault, row.refreshTokenSealed)
    return refresh !== null
      ? { provider: row.provider, account: row.account, token: refresh, hint: 'refresh_token' as const }
      : { provider: row.provider, account: row.account, token: openSealed(vault, row.accessTokenSealed), hint: 'access_token' as const }
  })
}

/** Each taken grant's provider's client credentials, read while the module's settings are still there (null: not set). */
async function credentialsFor(reader: { db: DbOrTx, vault?: Vault | undefined }, plugin: ShadeModule, taken: readonly TakenGrant[]): Promise<Map<string, Client | null>> {
  const credentials = new Map<string, Client | null>()
  for (const name of new Set(taken.map(grant => grant.provider))) {
    const provider = plugin.oauth?.[name]
    credentials.set(name, provider ? await clientOf(reader, plugin.name, provider).catch(() => null) : null)
  }
  return credentials
}

/**
 * Disconnects an account: gone from SHADE, then revoked at the provider. Permission: `packages.manage`. Audit
 * `packages.oauth.disconnect`.
 */
export async function disconnectOAuth(ctx: ServiceContext, name: string, provider: string, account: string): Promise<void> {
  assertCan(ctx.actor, 'packages.manage')
  const plugin = trustedModule(name)
  const taken = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const found = await takeGrants(tx, ctx.vault, name, { provider, account })
    if (!found.length) throw notConnected(provider, account)
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'packages.oauth.disconnect',
      targetType: 'package',
      targetId: name,
      summary: `Disconnected the ${name} module's ${provider} account "${account}"`,
      meta: { provider, account }
    })
    return { found, credentials: await credentialsFor({ db: tx, vault: ctx.vault }, plugin, found) }
  })
  await revokeWith(ctx, plugin, taken.found, taken.credentials)
}

/**
 * For an uninstall: inside its transaction, takes the module's accounts out of the store (they are never backed up)
 * and gives what revokes them at the providers once the transaction committed, while the module's settings (its
 * client secret) are still readable. Untrusted modules have none.
 */
export async function takeOAuthGrantsForUninstall(tx: DbOrTx, ctx: ServiceContext, plugin: ShadeModule): Promise<{ count: number, revoke: () => Promise<number> }> {
  if (!plugin.oauth) return { count: 0, revoke: async () => 0 }
  const taken = await takeGrants(tx, ctx.vault, plugin.name)
  if (!taken.length) return { count: 0, revoke: async () => 0 }
  // The module's row is gone after the transaction: its client credentials are read now.
  const credentials = await credentialsFor({ db: tx, vault: ctx.vault }, plugin, taken)
  return {
    count: taken.length,
    revoke: () => revokeWith(ctx, plugin, taken, credentials)
  }
}

/**
 * Revokes taken tokens at their providers (RFC 7009), best effort, with credentials read earlier: a provider without a
 * revocation endpoint, a token no key opens, a client not set, or a provider that refuses or does not answer is
 * audited `packages.oauth.revoke-failed`; the account is gone from SHADE either way. Gives how many were revoked.
 */
async function revokeWith(ctx: ServiceContext, plugin: ShadeModule, taken: readonly TakenGrant[], credentials: ReadonlyMap<string, Client | null>): Promise<number> {
  let revoked = 0
  for (const grant of taken) {
    const provider = plugin.oauth?.[grant.provider]
    const client = credentials.get(grant.provider) ?? null
    let why: string | null = null
    if (!provider?.revokeUrl) why = 'no revocation endpoint'
    else if (grant.token === null) why = 'unreadable token'
    else if (client === null) why = 'client not set'
    else {
      try {
        const answer = await postForm(plugin.name, provider.revokeUrl, client, { token: grant.token, token_type_hint: grant.hint })
        if (answer.status !== 200) why = `answered ${answer.status}`
      } catch (error) {
        why = error instanceof OAuthTokenError ? error.reason : 'failed'
      }
    }
    if (why === null) {
      revoked++
      continue
    }
    await recordAuditAlone(ctx, ctx, {
      action: 'packages.oauth.revoke-failed',
      targetType: 'package',
      targetId: plugin.name,
      summary: `Could not revoke the ${plugin.name} module's ${grant.provider} account "${grant.account}" at the provider: ${why}`,
      meta: { provider: grant.provider, account: grant.account, why }
    })
  }
  return revoked
}

/** The connected accounts' tokens as sealed rows (by id), for `rotate-secrets`. */
function sealedOf(row: { id: string, access: string, refresh: string | null }): SealedRow {
  return { key: row.id, sealed: row.refresh === null ? { access: row.access } : { access: row.access, refresh: row.refresh } }
}

const sealedColumns = { id: grants.id, access: grants.accessTokenSealed, refresh: grants.refreshTokenSealed }

/** How many connected accounts' tokens are not sealed with the vault's current key. */
export async function countOldOAuthTokens(db: DbOrTx, vault: Vault): Promise<number> {
  return countOldSealed(vault, (await db.select(sealedColumns).from(grants)).map(sealedOf))
}

/** Seals the connected accounts' tokens again with the current key (`rotate-secrets`), `batchSize` rows at a time. */
export function resealOAuthTokens(db: DbOrTx, vault: Vault, batchSize: number): Promise<SealedCount> {
  return resealRows(vault, batchSize,
    async (after, limit) => (await db.select(sealedColumns).from(grants)
      .where(after === null ? undefined : gt(grants.id, after)).orderBy(grants.id).limit(limit)).map(sealedOf),
    async (key, before, after) => (await db.update(grants)
      .set({ accessTokenSealed: after.access!, ...(after.refresh === undefined ? {} : { refreshTokenSealed: after.refresh }) })
      .where(and(eq(grants.id, key), eq(grants.accessTokenSealed, before.access!),
        before.refresh === undefined ? sql`${grants.refreshTokenSealed} is null` : eq(grants.refreshTokenSealed, before.refresh)))
      .returning({ id: grants.id })).length > 0)
}
