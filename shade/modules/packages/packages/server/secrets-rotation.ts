import { and, eq, gt, ne, sql } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import * as z from 'zod'
import { asModule, type ServiceContext, withDb, inTransaction } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import type { AnyModule, ShadeModule } from '../../../../kernel/modules/define.ts'
import { isUntrustedModule } from '../../../../kernel/modules/loader.ts'
import { countOldSealed, resealRows, secretKeyId, type SealedCount, type Vault } from '../../../../kernel/vault.ts'
import { countOldProviderSecrets, readCoreSettings, resealProviderSecrets, sampleProviderSecrets, writeCoreSettings } from '../../../../kernel/providers/index.ts'
import { countOldTwoFactorSecrets, resealTwoFactorSecrets, type TeamAuthKeys } from '../../../../modules/team/team/server/index.ts'
// The webhooks and channels parts register their bridges with this module at load (RS9g), so they are not imported here.
import { secretsBridge, webhooksBridge } from './capability-bridges.ts'
import type { SecretsRotationStatus } from '../shared/secrets-rotation.ts'
import { countOldOAuthTokens, resealOAuthTokens } from './oauth.ts'
import { modules as modulesTable } from './modules.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import { forgetDataMigration, queueDataMigrations } from '../../../../kernel/upgrades/data-migration-runner.ts'
import { dataMigrationId } from '../../../../kernel/upgrades/data-migrations.ts'

/*
 * Rotating APP_SECRET (decision 0007 point 12). The operator sets a new APP_SECRET with the old one in
 * APP_SECRET_PREVIOUS, restarts, and runs `rotate-secrets` (apps/api/src/console/rotate-secrets.ts), which calls
 * `rotateSecrets`: everything core keeps sealed or encrypted with APP_SECRET is sealed again with the current key, in
 * batches, and each trusted module's `onSecretsRotated` does the same for its own tables. Then APP_SECRET_PREVIOUS can
 * go. `secretsRotationStatus` is what the admin shows meanwhile.
 *
 * Core's sealed values: modules' secret settings (`plugins.secrets`, untrusted modules' too), providers' secrets
 * (`provider_settings.secrets`, with the key of erased people's objections to list mail: email's `objections.ts`), webhook signing secrets (`webhook_endpoints.secret_sealed`), and the team's two-factor
 * secrets and backup codes (`team_two_factors`, Better Auth's encryption), and the tokens of trusted modules' connected
 * OAuth2 accounts (`module_oauth_grants`, decision 0002 point 9.9).
 */

/**
 * The key id the last run that left nothing finished with, in core's own state (`provider_settings`, row
 * `secrets-rotation`): the status says whether `rotate-secrets` has finished with the current APP_SECRET, modules'
 * own values included, which it cannot count.
 */
const FINISHED_ROW = 'secrets-rotation'
const Finished = z.object({ keyId: z.string().nullable(), at: z.string().nullable() })
const NOT_FINISHED = { keyId: null, at: null }

/** How many rows at a time are sealed again, by default. */
export const RESEAL_BATCH_SIZE = 100

/** What a part with no registered bridge (not loaded) contributes: nothing. */
const NO_SEALED: SealedCount = { resealed: 0, unreadable: 0, skipped: 0 }

/**
 * Up to `limit` rows of each of core's stores sealed with the vault (modules' secret settings, providers' secrets,
 * webhook signing secrets), their sealed values, each read by the store's owner: for the doctor's check that they open.
 * Selects only. The team's two-factor secrets (Better Auth's encryption) and modules' own tables are not sampled.
 */
export async function sampleSealedValues(ctx: DataContext, limit: number): Promise<string[]> {
  const [moduleRows, providers, webhooks] = await Promise.all([
    db(ctx).select({ sealed: modulesTable.secrets }).from(modulesTable).where(ne(modulesTable.secrets, {})).limit(limit),
    sampleProviderSecrets(db(ctx), limit),
    webhooksBridge()?.sampleSecrets(ctx, limit) ?? Promise.resolve([])
  ])
  return [...moduleRows.flatMap(row => Object.values(row.sealed)), ...providers, ...webhooks]
}

/** Modules' secret settings not sealed with the vault's current key. */
async function countOldModuleSecrets(db: DbOrTx, vault: Vault): Promise<number> {
  return countOldSealed(vault, await db.select({ key: modulesTable.name, sealed: modulesTable.secrets }).from(modulesTable))
}

/** Seals modules' secret settings again, `batchSize` modules at a time. */
function resealModuleSecrets(db: DbOrTx, vault: Vault, batchSize: number): Promise<SealedCount> {
  return resealRows(vault, batchSize,
    (after, limit) => db.select({ key: modulesTable.name, sealed: modulesTable.secrets }).from(modulesTable)
      .where(after === null ? undefined : gt(modulesTable.name, after)).orderBy(modulesTable.name).limit(limit),
    async (key, before, after) => (await db.update(modulesTable).set({ secrets: after })
      .where(and(eq(modulesTable.name, key), sql`${modulesTable.secrets} = ${JSON.stringify(before)}::jsonb`))
      .returning({ name: modulesTable.name })).length > 0)
}

/** What one run of `rotate-secrets` did. */
export interface RotateSecretsResult {
  /** The current key's id (`secretKeyId`), as the values now carry it. */
  keyId: string
  /** Per store of core's: sealed again, left unreadable, left because it changed meanwhile. */
  stores: { moduleSettings: SealedCount, providers: SealedCount, webhooks: SealedCount, channels: SealedCount, twoFactor: SealedCount, oauthTokens: SealedCount }
  /** Each trusted module with `onSecretsRotated`: how many values it sealed again, or why it failed. */
  plugins: { plugin: string, resealed: number | null, error: string | null }[]
  /** Nothing is left: no value no key opens, none changed meanwhile, no module that failed. Recorded as finished. */
  complete: boolean
}

export interface RotateSecretsOptions {
  /** APP_SECRET and APP_SECRET_PREVIOUS: `ctx.vault` must be made from them. */
  keys: TeamAuthKeys
  /** The trusted modules loaded on the instance. */
  plugins: readonly AnyModule[]
  batchSize?: number
}

/**
 * Seals everything again with the current APP_SECRET (decision 0007 point 12): core's stores in batches, then every
 * trusted module's own values through `onSecretsRotated` (run as the module; one that throws is reported, the others
 * still run). Idempotent: a second run seals nothing again. Values no key opens stay and are counted (they have to be
 * entered again). Needs `settings.update` (the console acts as the system). Audited as `secrets.rotate`, with the counts.
 */
export async function rotateSecrets(ctx: ServiceContext, options: RotateSecretsOptions): Promise<RotateSecretsResult> {
  assertCan(ctx.actor, 'settings.update')
  const vault = vaultFor(ctx, options.keys)
  const batch = options.batchSize ?? RESEAL_BATCH_SIZE
  const webhooks = webhooksBridge()
  const channels = secretsBridge('channels')
  const stores = {
    moduleSettings: await resealModuleSecrets(db(ctx), vault, batch),
    providers: await resealProviderSecrets(db(ctx), vault, batch),
    webhooks: webhooks ? await webhooks.resealSecrets(ctx, vault, batch) : NO_SEALED,
    channels: channels ? await channels.resealSecrets(ctx, vault, batch) : NO_SEALED,
    twoFactor: await resealTwoFactorSecrets(ctx, options.keys, batch),
    oauthTokens: await resealOAuthTokens(db(ctx), vault, batch)
  }
  const plugins: RotateSecretsResult['plugins'] = []
  for (const plugin of options.plugins as readonly ShadeModule[]) {
    if (!plugin.onSecretsRotated || isUntrustedModule(plugin.name)) continue
    try {
      plugins.push({ plugin: plugin.name, resealed: await plugin.onSecretsRotated(asModule(ctx, plugin.name)), error: null })
    } catch (error) {
      ctx.log.error(`the ${plugin.name} module's onSecretsRotated failed`, { error })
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
  // The personal-data index (RS5g): its hashes are keyed with the instance secret, so a rotation rebuilds it as a
  // data migration: its row goes and the queueing below runs `core:personal-data-index` again from the beginning
  // (its first batch clears the index and refills it with the new key's hashes).
  await inTransaction(ctx, async (inTx) => {
    await forgetDataMigration(db(inTx), dataMigrationId(null, 'personal-data-index'))
  })
  await queueDataMigrations(ctx)
  return { keyId: vault.keyId, stores, plugins, complete }
}

/**
 * Whether APP_SECRET is being rotated (APP_SECRET_PREVIOUS set), how many of core's stored values are not yet sealed
 * with the current key (modules' own tables are not counted), and whether `rotate-secrets` has finished with it, which
 * covers the modules. Needs `errors.read` (admins), as the backups' status does.
 */
export async function secretsRotationStatus(ctx: ServiceContext, keys: TeamAuthKeys): Promise<SecretsRotationStatus> {
  assertCan(ctx.actor, 'errors.read')
  const vault = vaultFor(ctx, keys)
  const webhooks = webhooksBridge()
  const channels = secretsBridge('channels')
  const counts = await Promise.all([
    countOldModuleSecrets(db(ctx), vault),
    countOldProviderSecrets(db(ctx), vault),
    webhooks ? webhooks.countOldSecrets(ctx, vault) : Promise.resolve(0),
    channels ? channels.countOldSecrets(ctx, vault) : Promise.resolve(0),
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
