import { createHash } from 'node:crypto'
import { desc, eq, inArray, isNull, lt } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import { advisoryLock, type Database, type DbOrTx } from '../../../kernel/db/index.ts'
import { notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { toIso, toIsoOrNull } from '../../../kernel/service-helpers.ts'
import { SHADE_VERSION } from '../../../kernel/version.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { registerAccountData } from '../../privacy/server/index.ts'
import { registerRetention } from '../../retention/server/index.ts'
import { ConsentReceiptInput, type ConsentConfigurationView, type ConsentReceiptView } from '../shared/consent.ts'
import { consentConfigurations, consentReceipts, type LoggedConsentCategory } from './consent.sql.ts'

/*
 * Proof of consent (decision 0018 point 6, batch B3d):
 * - The configuration log: each distinct set of categories the site's banner asked about (everything their plugins
 *   declared, in both languages, with SHADE's version, whose banner words ship with it), live from when the site
 *   data first gave it until another replaced it. Recorded when the site data is read; kept indefinitely.
 * - Receipts: a choice on a banner that asked about a category needing proof, sent by the visitor's browser with the
 *   random id it keeps with the choice; with the user's account when they were signed in. No IP address or user agent.
 *   Kept 3 years (`consent-receipts`, fixed), in the account's data and erased with it, and found or erased by id.
 */

/** How long a receipt is kept: 3 years after the choice, not changeable (Dimitri, 16 November 2026). */
export const RECEIPT_DAYS = 3 * 365

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical((value as Record<string, unknown>)[key])]))
  return value
}

/** The hash a configuration is known by: its categories in order, and SHADE's version. */
export const configurationHash = (categories: readonly LoggedConsentCategory[]) =>
  createHash('sha256').update(JSON.stringify(canonical({ categories, shade: SHADE_VERSION }))).digest('hex')

/**
 * The id of the configuration these categories make, logged first when it is not the one live now: the one live
 * ends, the new one starts. None for no categories (no banner; the one live ends). Two readers at once log it once.
 */
export async function recordConsentConfiguration(db: Database, categories: readonly LoggedConsentCategory[]): Promise<string | null> {
  const hash = categories.length ? configurationHash(categories) : null
  const [live] = await db.select({ id: consentConfigurations.id, hash: consentConfigurations.hash }).from(consentConfigurations).where(isNull(consentConfigurations.liveTo)).limit(1)
  if (live?.hash === hash) return live?.id ?? null
  if (!live && !hash) return null
  return db.transaction(async (tx) => {
    await advisoryLock(tx, 'consent.configuration')
    const [current] = await tx.select({ id: consentConfigurations.id, hash: consentConfigurations.hash }).from(consentConfigurations).where(isNull(consentConfigurations.liveTo)).limit(1)
    if (current?.hash === hash) return current?.id ?? null
    const now = new Date()
    if (current) await tx.update(consentConfigurations).set({ liveTo: now }).where(eq(consentConfigurations.id, current.id))
    if (!hash) return null
    const [row] = await tx.insert(consentConfigurations).values({ hash, categories: [...categories], shadeVersion: SHADE_VERSION, liveFrom: now }).returning({ id: consentConfigurations.id })
    return row!.id
  })
}

/**
 * The configurations the banner has had, newest first: the latest `limit` (100), as a receipt names its own by id.
 * Permission `settings.update` (admins).
 */
export async function listConsentConfigurations(ctx: ServiceContext, limit = 100): Promise<ConsentConfigurationView[]> {
  assertCan(ctx.actor, 'settings.update')
  const rows = await ctx.db.select().from(consentConfigurations).orderBy(desc(consentConfigurations.liveFrom), desc(consentConfigurations.id)).limit(limit)
  return rows.map(row => ({ id: row.id, categories: row.categories, shadeVersion: row.shadeVersion, liveFrom: toIso(row.liveFrom), liveTo: toIsoOrNull(row.liveTo) }))
}

/**
 * Keeps a visitor's choice as a receipt, when its banner asked about a category needing proof. The choice must answer
 * exactly the configuration's categories at their versions; one that no longer is live is still taken (a page built
 * before a change). VALIDATION otherwise, and when no category needs proof. No permission: a visitor sends it (the
 * route limits how often); `accountId` when they are signed in.
 */
export async function storeConsentReceipt(db: DbOrTx, input: unknown, accountId: string | null): Promise<void> {
  const receipt = parseInput(ConsentReceiptInput, input)
  const [configuration] = await db.select({ id: consentConfigurations.id, categories: consentConfigurations.categories }).from(consentConfigurations).where(eq(consentConfigurations.id, receipt.configuration))
  if (!configuration) throw validation(undefined, [{ path: 'configuration', message: 'Not a banner configuration of this site', key: 'privacy.receipts.errors.configuration' }])
  const asked = new Map(configuration.categories.map(category => [category.key, category]))
  const answered = new Set(receipt.choices.map(choice => choice.key))
  const matches = answered.size === receipt.choices.length && answered.size === asked.size && receipt.choices.every(choice => asked.get(choice.key)?.version === choice.version)
  if (!matches) throw validation(undefined, [{ path: 'choices', message: 'The choice must answer each category of the configuration at its version', key: 'privacy.receipts.errors.choices' }])
  if (!configuration.categories.some(category => category.needsProof === true)) throw validation(undefined, [{ path: 'configuration', message: 'No category of this configuration keeps proof', key: 'privacy.receipts.errors.noProof' }])
  await db.insert(consentReceipts).values({ receiptId: receipt.receiptId, configurationId: configuration.id, choices: receipt.choices, accountId })
}

const viewOf = (row: typeof consentReceipts.$inferSelect): ConsentReceiptView => ({
  receiptId: row.receiptId,
  configurationId: row.configurationId,
  choices: row.choices,
  signedIn: row.accountId !== null,
  createdAt: toIso(row.createdAt)
})

/** The receipts with this id, oldest first (a visitor's choices share one). Permission `settings.update` (admins). */
export async function findConsentReceipts(ctx: ServiceContext, receiptId: string): Promise<ConsentReceiptView[]> {
  assertCan(ctx.actor, 'settings.update')
  const id = parseInput(ConsentReceiptInput.shape.receiptId, receiptId)
  return (await ctx.db.select().from(consentReceipts).where(eq(consentReceipts.receiptId, id)).orderBy(consentReceipts.createdAt)).map(viewOf)
}

/**
 * Deletes the receipts with this id, when the visitor asks (they read the id in the banner's settings). Permission
 * `settings.update` (admins); NOT_FOUND when there are none. Audit `privacy.erase`, without the id.
 */
export async function eraseConsentReceipts(ctx: ServiceContext, receiptId: string): Promise<number> {
  assertCan(ctx.actor, 'settings.update')
  const id = parseInput(ConsentReceiptInput.shape.receiptId, receiptId)
  return ctx.db.transaction(async (tx) => {
    const deleted = (await tx.delete(consentReceipts).where(eq(consentReceipts.receiptId, id)).returning({ id: consentReceipts.id })).length
    if (!deleted) throw notFound({ key: 'privacy.receipts.errors.notFound' }, 'No consent receipts with that id')
    await recordAudit(tx, ctx, { action: 'privacy.erase', targetType: 'consent-receipt', summary: `Deleted ${deleted} consent receipt${deleted === 1 ? '' : 's'} on the visitor's request`, meta: { deleted: { 'consent-receipts': deleted } } })
    return deleted
  })
}

// A signed-in user's receipts are their data: in their download, found and erased by their address, gone with the account.
registerAccountData({
  key: 'consent-receipts',
  label: 'privacy.kinds.consentReceipts',
  find: async (db, accountIds) => (await db.select().from(consentReceipts).where(inArray(consentReceipts.accountId, [...accountIds])).orderBy(consentReceipts.createdAt)).map(viewOf),
  erase: async (db, accountIds) => (await db.delete(consentReceipts).where(inArray(consentReceipts.accountId, [...accountIds])).returning({ id: consentReceipts.id })).length
})

registerRetention({
  key: 'consent-receipts',
  label: 'retention.kinds.consentReceipts',
  help: 'retention.kinds.consentReceiptsHelp',
  defaultDays: RECEIPT_DAYS,
  minDays: RECEIPT_DAYS,
  fixed: true,
  purge: async (db, before) => (await db.delete(consentReceipts).where(lt(consentReceipts.createdAt, before)).returning({ id: consentReceipts.id })).length
})
