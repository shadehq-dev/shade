import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import type { ServiceContext } from '../../../kernel/context.ts'
import { pluginOfContext } from '../../../kernel/context.ts'
import { unauthorized } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import type { CorePreviewClaims, PreviewTokenClaims, PreviewTokens } from '../../../kernel/ports.ts'
import { CorePreviewPayload, PreviewTokenPayload } from '../shared/index.ts'

/** Preview links are valid for 10 minutes. */
export const PREVIEW_TOKEN_TTL_SECONDS = 10 * 60

/** A core share link lives at most 7 days (C14); a plain core preview as long as a plugin's, 10 minutes. */
export const PREVIEW_SHARE_MAX_SECONDS = 7 * 24 * 60 * 60

/**
 * The keys preview tokens are signed with: derived from the secret for each purpose only (HKDF, as kernel/vault.ts
 * does). Plugins' tokens and core's own (C14) have a key each, so neither is ever read as the other.
 */
const PURPOSES = { plugin: 'shade:preview-tokens', core: 'shade:preview-tokens:core' } as const
type Purpose = keyof typeof PURPOSES
const keyOf = (secret: string, purpose: Purpose) => Buffer.from(hkdfSync('sha256', secret, 'shade', PURPOSES[purpose], 32))
const sign = (secret: string, data: string, purpose: Purpose = 'plugin') => createHmac('sha256', keyOf(secret, purpose)).update(data).digest('base64url')

/** What a payload schema gives: its parsed data, or a failure. */
interface PayloadSchema<T> { safeParse: (value: unknown) => { success: true, data: T } | { success: false } }

/** The payload of a token signed with `purpose`'s key, checked by `schema`, unexpired; null for anything else. */
function verifySigned<T extends { exp: number }>(secret: string, token: string, purpose: Purpose, schema: PayloadSchema<T>, now: Date): T | null {
  try {
    const [body, signature, extra] = token.split('.')
    if (!body || !signature || extra !== undefined) return null
    const expected = Buffer.from(sign(secret, body, purpose))
    const given = Buffer.from(signature)
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
    const parsed = schema.safeParse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')))
    if (!parsed.success || parsed.data.exp <= Math.floor(now.getTime() / 1000)) return null
    return parsed.data
  } catch {
    return null
  }
}

/**
 * Signs a core preview token (C14) valid until `expiresAt`, after `now` and at most `PREVIEW_SHARE_MAX_SECONDS` from
 * it, with core's own key. The same format as a plugin's token.
 */
export function signCorePreviewToken(secret: string, claims: CorePreviewClaims, expiresAt: Date, now: Date = new Date()): { token: string, expiresAt: Date } {
  if (secret.length < 32) throw new Error('The preview secret must be at least 32 characters')
  const exp = Math.floor(expiresAt.getTime() / 1000)
  const at = Math.floor(now.getTime() / 1000)
  if (exp <= at || exp > at + PREVIEW_SHARE_MAX_SECONDS) throw new Error('A preview token lives from now up to 7 days')
  const body = Buffer.from(JSON.stringify(CorePreviewPayload.parse({ ...claims, exp }))).toString('base64url')
  return { token: `${body}.${sign(secret, body, 'core')}`, expiresAt: new Date(exp * 1000) }
}

/** The payload of a valid, unexpired core preview token; null for anything else. Never throws. */
export function verifyCorePreviewToken(secret: string, token: string, now: Date = new Date()): CorePreviewPayload | null {
  return verifySigned(secret, token, 'core', CorePreviewPayload, now)
}

/**
 * Signs a preview token for one version of a plugin's record (decision 0013).
 *
 * Format: `base64url(JSON payload) + '.' + base64url(HMAC-SHA256(key, that first part))`,
 * payload = `{ plugin, subject, versionId, locale?, exp }` with `exp = now + PREVIEW_TOKEN_TTL_SECONDS` (seconds).
 * `secret` is the app secret (APP_SECRET), passed in by the caller — core never reads env; the key is derived from it
 * (HKDF, purpose `shade:preview-tokens`), never the secret as is.
 * Throws if the secret is shorter than 32 characters (misconfiguration).
 *
 * @param now Current time, injectable for tests.
 */
export function signPreviewToken(
  secret: string,
  payload: Omit<PreviewTokenPayload, 'exp'>,
  now: Date = new Date()
): { token: string, expiresAt: Date } {
  if (secret.length < 32) throw new Error('The preview secret must be at least 32 characters')
  const exp = Math.floor(now.getTime() / 1000) + PREVIEW_TOKEN_TTL_SECONDS
  const body = Buffer.from(JSON.stringify(PreviewTokenPayload.parse({ ...payload, exp }))).toString('base64url')
  return { token: `${body}.${sign(secret, body)}`, expiresAt: new Date(exp * 1000) }
}

/**
 * Verifies a preview token and returns its payload, or `null` when: malformed, bad signature (constant-time
 * comparison), payload fails `PreviewTokenPayload`, or `exp` ≤ now. Never throws.
 */
export function verifyPreviewToken(secret: string, token: string, now: Date = new Date()): PreviewTokenPayload | null {
  return verifySigned(secret, token, 'plugin', PreviewTokenPayload, now)
}

/**
 * The preview token port (`ServiceContext.previews`) for the instance's secret: the API makes one at start. It signs
 * with `secret` and also reads tokens signed with one of `previous` (APP_SECRET_PREVIOUS while APP_SECRET is rotated,
 * decision 0003 point 12), so a preview open during the change keeps working for its 10 minutes.
 */
export function createPreviewTokens(secret: string, previous: readonly string[] = []): PreviewTokens {
  const secrets = [secret, ...previous]
  if (secrets.some(each => each.length < 32)) throw new Error('The preview secret must be at least 32 characters')
  return {
    sign: (claims, now) => signPreviewToken(secret, claims, now),
    verify: (token, now) => {
      for (const each of secrets) {
        const claims = verifyPreviewToken(each, token, now)
        if (claims) return claims
      }
      return null
    },
    signCore: (claims, expiresAt, now) => signCorePreviewToken(secret, claims, expiresAt, now),
    verifyCore: (token, now = new Date()) => {
      for (const each of secrets) {
        const claims = verifyCorePreviewToken(each, token, now)
        if (claims) return claims
      }
      return null
    }
  }
}

/** The plugin core made `ctx` for, or an error: preview tokens are always a plugin's own. */
function issuerOf(ctx: ServiceContext): string {
  const plugin = pluginOfContext(ctx)
  if (!plugin) throw new Error('Preview tokens are issued and read by a plugin\'s code, with the context SHADE gave it')
  return plugin
}

const previewsOf = (ctx: ServiceContext): PreviewTokens => {
  if (!ctx.previews) throw new Error('This context has no preview tokens (the API gives every request one)')
  return ctx.previews
}

/**
 * Signs a preview token for the plugin whose code calls it (decision 0013; `@shadestack/plugin-sdk/server`): `subject`
 * names the record in the plugin's terms (a page's id), `versionId` the version to show. Valid 10 minutes. The token
 * names its plugin, which only the context SHADE gave that plugin's code can set, and `readPreviewToken` gives it back
 * to that plugin only. Permission: the caller needs `content.read`; the plugin decides what else the record needs (its
 * read action) before it calls this.
 */
export function createPreviewToken(ctx: ServiceContext, claims: Omit<PreviewTokenClaims, 'plugin'>): { token: string, expiresAt: Date } {
  if (!ctx.actor) throw unauthorized()
  assertCan(ctx.actor, 'content.read')
  const plugin = issuerOf(ctx)
  return previewsOf(ctx).sign({ plugin, subject: claims.subject, versionId: claims.versionId, ...(claims.locale ? { locale: claims.locale } : {}) })
}

/**
 * Marks a reader that may see only what is published (an untrusted plugin's `content` capability): no preview token
 * opens a draft for it, whatever it passes.
 */
export const PUBLISHED_ONLY = Symbol('shade.publishedOnly')

/**
 * The claims of a preview token this plugin issued (decision 0013), or null: expired, forged, or another plugin's
 * (a token one plugin signed never opens another's preview). Never throws for a bad token.
 */
export function readPreviewToken(ctx: ServiceContext, token: string): Omit<PreviewTokenPayload, 'exp'> | null {
  if ((ctx as { [PUBLISHED_ONLY]?: boolean })[PUBLISHED_ONLY]) return null
  const plugin = issuerOf(ctx)
  const claims = previewsOf(ctx).verify(token)
  if (!claims || claims.plugin !== plugin) return null
  return { plugin: claims.plugin, subject: claims.subject, versionId: claims.versionId, ...(claims.locale ? { locale: claims.locale } : {}) }
}
