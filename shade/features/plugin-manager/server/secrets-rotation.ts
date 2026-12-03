import { and, eq, gt, ne, sql } from 'drizzle-orm'
import * as z from 'zod'
import { asPlugin, type ServiceContext, withDb, inTransaction } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import type { AnyPlugin, ShadePlugin } from '../../../kernel/plugins/define.ts'
import { isUntrustedPlugin } from '../../../kernel/plugins/loader.ts'
import { countOldSealed, resealRows, secretKeyId, type SealedCount, type Vault } from '../../../kernel/vault.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { countOldProviderSecrets, readCoreSettings, resealProviderSecrets, sampleProviderSecrets, writeCoreSettings } from '../../../kernel/providers/index.ts'
import { countOldTwoFactorSecrets, resealTwoFactorSecrets, type TeamAuthKeys } from '../../team/server/index.ts'
import { countOldWebhookSecrets, resealWebhookSecrets, sampleWebhookSecrets } from '../../webhooks/server/index.ts'
import { countOldChannelSecrets, resealChannelSecrets } from '../../channels/server/index.ts'
import type { SecretsRotationStatus } from '../shared/secrets-rotation.ts'
import { countOldOAuthTokens, resealOAuthTokens } from './oauth.ts'
import { plugins as pluginsTable } from './plugins.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'

/*
 * Rotating APP_SECRET (decision 0007 point 12). The operator sets a new APP_SECRET with the old one in
 * APP_SECRET_PREVIOUS, restarts, and runs `rotate-secrets` (apps/api/src/console/rotate-secrets.ts), which calls
 * `rotateSecrets`: everything core keeps sealed or encrypted with APP_SECRET is sealed again with the current key, in
 * batches, and each trusted plugin's `onSecretsRotated` does the same for its own tables. Then APP_SECRET_PREVIOUS can
 * go. `secretsRotationStatus` is what the admin shows meanwhile.
 *
 * Core's sealed values: plugins' secret settings (`plugins.secrets`, untrusted plugins' too), providers' secrets
 * (`provider_settings.secrets`, with the key of erased people's objections to list mail: email's `objections.ts`), webhook signing secrets (`webhook_endpoints.secret_sealed`), and the team's two-factor
 * secrets and backup codes (`team_two_factors`, Better Auth's encryption), and the tokens of trusted plugins' connected
 * OAuth2 accounts (`plugin_oauth_grants`, decision 0002 point 9.9).
 */

/**
 * The key id the last run that left nothing finished with, in core's own state (`provider_settings`, row
 * `secrets-rotation`): the status says whether `rotate-secrets` has finished with the current APP_SECRET, plugins'
 * own values included, which it cannot count.
 */
const FINISHED_ROW = 'secrets-rotation'
const Finished = z.object({ keyId: z.string().nullable(), at: z.string().nullable() })
const NOT_FINISHED = { keyId: null, at: null }

/** How many rows at a time are sealed again, by default. */
export const RESEAL_BATCH_SIZE = 100

/**
 * Up to `limit` rows of each of core's stores sealed with the vault (plugins' secret settings, providers' secrets,
 * webhook signing secrets), their sealed values, each read by the store's owner: for the doctor's check that they open.
 * Selects only. The team's two-factor secrets (Better Auth's encryption) and plugins' own tables are not sampled.
 */
export async function sampleSealedValues(ctx: DataContext, limit: number): Promise<string[]> {
  const [pluginRows, providers, webhooks] = await Promise.all([
    db(ctx).select({ sealed: pluginsTable.secrets }).from(pluginsTable).where(ne(pluginsTable.secrets, {})).limit(limit),
    sampleProviderSecrets(db(ctx), limit),
    sampleWebhookSecrets(ctx, limit)
  ])
  return [...pluginRows.flatMap(row => Object.values(row.sealed)), ...providers, ...webhooks]
}

/** Plugins' secret settings not sealed with the vault's current key. */
async function countOldPluginSecrets(db: DbOrTx, vault: Vault): Promise<number> {
  return countOldSealed(vault, await db.select({ key: pluginsTable.name, sealed: pluginsTable.secrets }).from(pluginsTable))
}

/** Seals plugins' secret settings again, `batchSize` plugins at a time. */
function resealPluginSecrets(db: DbOrTx, vault: Vault, batchSize: number): Promise<SealedCount> {
  return resealRows(vault, batchSize,
    (after, limit) => db.select({ key: pluginsTable.name, sealed: pluginsTable.secrets }).from(pluginsTable)
      .where(after === null ? undefined : gt(pluginsTable.name, after)).orderBy(pluginsTable.name).limit(limit),
    async (key, before, after) => (await db.update(pluginsTable).set({ secrets: after })
      .where(and(eq(pluginsTable.name, key), sql`${pluginsTable.secrets} = ${JSON.stringify(before)}::jsonb`))
      .returning({ name: pluginsTable.name })).length > 0)
}

/** What one run of `rotate-secrets` did. */
export interface RotateSecretsResult {
  /** The current key's id (`secretKeyId`), as the values now carry it. */
  keyId: string
  /** Per store of core's: sealed again, left unreadable, left because it changed meanwhile. */
  stores: { pluginSettings: SealedCount, providers: SealedCount, webhooks: SealedCount, channels: SealedCount, twoFactor: SealedCount, oauthTokens: SealedCount }
  /** Each trusted plugin with `onSecretsRotated`: how many values it sealed again, or why it failed. */
  plugins: { plugin: string, resealed: number | null, error: string | null }[]
  /** Nothing is left: no value no key opens, none changed meanwhile, no plugin that failed. Recorded as finished. */
  complete: boolean
}

export interface RotateSecretsOptions {
  /** APP_SECRET and APP_SECRET_PREVIOUS: `ctx.vault` must be made from them. */
  keys: TeamAuthKeys
  /** The trusted plugins loaded on the instance. */
  plugins: readonly AnyPlugin[]
  batchSize?: number
}

/**
 * Seals everything again with the current APP_SECRET (decision 0007 point 12): core's stores in batches, then every
 * trusted plugin's own values through `onSecretsRotated` (run as the plugin; one that throws is reported, the others
 * still run). Idempotent: a second run seals nothing again. Values no key opens stay and are counted (they have to be
 * entered again). Needs `settings.update` (the console acts as the system). Audited as `secrets.rotate`, with the counts.
 */
export async function rotateSecrets(ctx: ServiceContext, options: RotateSecretsOptions): Promise<RotateSecretsResult> {
  assertCan(ctx.actor, 'settings.update')
  const vault = vaultFor(ctx, options.keys)
  const batch = options.batchSize ?? RESEAL_BATCH_SIZE
  const stores = {
    pluginSettings: await resealPluginSecrets(db(ctx), vault, batch),
    providers: await resealProviderSecrets(db(ctx), vault, batch),
    webhooks: await resealWebhookSecrets(ctx, vault, batch),
    channels: await resealChannelSecrets(ctx, vault, batch),
    twoFactor: await resealTwoFactorSecrets(ctx, options.keys, batch),
    oauthTokens: await resealOAuthTokens(db(ctx), vault, batch)
  }
  const plugins: RotateSecretsResult['plugins'] = []
  for (const plugin of options.plugins as readonly ShadePlugin[]) {
    if (!plugin.onSecretsRotated || isUntrustedPlugin(plugin.name)) continue
    try {
      plugins.push({ plugin: plugin.name, resealed: await plugin.onSecretsRotated(asPlugin(ctx, plugin.name)), error: null })
    } catch (error) {
      ctx.log.error(`the ${plugin.name} plugin's onSecretsRotated failed`, { error })
      plugins.push({ plugin: plugin.name, resealed: null, error: error instanceof Error ? error.message : String(error) })
    }
  }
  const resealed = Object.values(stores).reduce((sum, count) => sum + count.resealed, 0) + plugins.reduce((sum, entry) => sum + (entry.resealed ?? 0), 0)
  const complete = Object.values(stores).every(count => !count.unreadable && !count.skipped) && plugins.every(entry => entry.error === null)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // Only a run that left nothing counts as finished with this key; one that did not keeps the last finished one.
    if (complete) await writeCoreSettings(tx, ctx, FINISHED_ROW, { keyId: vault.keyId, at: new Date().toISOString() })
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'secrets.rotate',
      targetType: 'instance',
      summary: `Sealed ${resealed} stored secret${resealed === 1 ? '' : 's'} again with the current APP_SECRET`,
      meta: { keyId: vault.keyId, stores, plugins, complete }
    })
  })
  return { keyId: vault.keyId, stores, plugins, complete }
}

/**
 * Whether APP_SECRET is being rotated (APP_SECRET_PREVIOUS set), how many of core's stored values are not yet sealed
 * with the current key (plugins' own tables are not counted), and whether `rotate-secrets` has finished with it, which
 * covers the plugins. Needs `errors.read` (admins), as the backups' status does.
 */
export async function secretsRotationStatus(ctx: ServiceContext, keys: TeamAuthKeys): Promise<SecretsRotationStatus> {
  assertCan(ctx.actor, 'errors.read')
  const vault = vaultFor(ctx, keys)
  const counts = await Promise.all([
    countOldPluginSecrets(db(ctx), vault),
    countOldProviderSecrets(db(ctx), vault),
    countOldWebhookSecrets(ctx, vault),
    countOldChannelSecrets(ctx, vault),
    countOldTwoFactorSecrets(ctx, keys),
    countOldOAuthTokens(db(ctx), vault)
  ])
  const finished = await readCoreSettings(db(ctx), FINISHED_ROW, Finished, NOT_FINISHED)
  return { previousKeys: keys.previous.length, oldValues: counts.reduce((sum, count) => sum + count, 0), finished: finished.keyId === vault.keyId }
}

/** The context's vault, which must seal with `keys.current`. */
function vaultFor(ctx: ServiceContext, keys: TeamAuthKeys): Vault {
  if (!ctx.vault) throw new Error('Rotating APP_SECRET needs the vault')
  if (ctx.vault.keyId !== secretKeyId(keys.current)) throw new Error('The vault does not seal with APP_SECRET')
  return ctx.vault
}
