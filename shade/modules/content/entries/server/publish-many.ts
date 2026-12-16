import * as z from 'zod'
import { inTransaction, installedModuleDb, moduleOfContext, type ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { isShadeError, parseInput, unauthorized, validation } from '../../../../kernel/errors.ts'
import type { ValidationIssue } from '../../../../kernel/common.ts'
import { getEntry, precheckPublish, publishEntry, publishEntryPrechecked, unpublishEntry } from './collections.ts'
import { deferredContext } from './deferred.ts'
import { reasonOf } from './failure-reason.ts'
import { resolveModel } from './model.ts'
import type { Prechecked } from './publish-checks.ts'
import { titleOf } from './title.ts'
import { db } from './data.ts'

/*
 * Publishing several entries at once, all or nothing (`@shadestack/module-sdk/server`, experimental; E4 point 1, what a
 * release did, made generic). The editorial module's releases and schedules publish through it.
 */

/** One entry to put live or take down. `key` names it in the issues; `versionId` is the version to publish (the latest without). */
export interface PublishManyItem {
  key: string
  collection: string
  id: string
  action: 'publish' | 'unpublish'
  versionId?: string | null
}

export interface PublishManyOptions {
  /** Noted on each item's own publish (its version history and audit entry). */
  note?: string
  /**
   * Runs inside the transaction around the publish: the caller locks and checks its own rows, calls `publish()`, then
   * writes its own outcome. `tx` is the transaction as the caller: as the module for a module's context (`installedModuleDb`),
   * so it reaches the module's own rows. Without it, only `publish()` runs.
   */
  around?: (tx: DbOrTx, publish: () => Promise<void>) => Promise<void>
}

const PublishManyItems = z.array(z.object({
  key: z.string().min(1).max(200),
  collection: z.string().min(1).max(64),
  id: z.string().min(1).max(200),
  action: z.enum(['publish', 'unpublish']),
  versionId: z.uuid().nullish()
})).max(1000).refine(items => new Set(items.map(item => item.key)).size === items.length, { message: 'Each item needs its own key', params: { key: 'entries.errors.publishManyKeys' } })

interface ItemState { title: string, published: boolean, latestVersionId: string | null, publishedVersionId: string | null }

async function stateOf(ctx: ServiceContext, item: PublishManyItem): Promise<ItemState> {
  const entry = await getEntry(ctx, item.collection, item.id)
  return {
    title: titleOf(resolveModel(item.collection), entry.data),
    published: entry.meta.status === 'published',
    latestVersionId: entry.meta.latestVersionId,
    publishedVersionId: entry.meta.publishedVersionId
  }
}

/** Whether a publish item is live already as it would put it (its version, else the latest). */
const isLive = (item: PublishManyItem, state: ItemState) => state.published && state.publishedVersionId === (item.versionId ?? state.latestVersionId)

/** A refusal (a `ShadeError`) is left out, for the transaction to give again with its reason; anything else (the database) is thrown. */
const refusedAsNull = (error: unknown): null => {
  if (isShadeError(error)) return null
  throw error
}

/**
 * The publish items' prechecks (decision 0012), run before the transaction so slow checks (the website's accessibility
 * check) hold no lock and no connection while they run; by key. An item whose prechecks failed is left out: in the
 * transaction its publish runs them again, and refuses as quickly.
 */
async function precheckItems(ctx: ServiceContext, items: readonly PublishManyItem[]): Promise<Map<string, Prechecked | null>> {
  const prechecked = new Map<string, Prechecked | null>()
  for (const item of items) {
    if (item.action !== 'publish') continue
    const state = await stateOf(ctx, item).catch(refusedAsNull)
    if (!state || isLive(item, state)) continue
    const found = await precheckPublish(ctx, item.collection, item.id, item.versionId ? { versionId: item.versionId } : {}).then(result => ({ result }), refusedAsNull)
    if (found) prechecked.set(item.key, found.result)
  }
  return prechecked
}

/** Runs one item as a savepoint of the caller's transaction. Skips what is already in the wanted state. */
async function runItem(ctx: ServiceContext, item: PublishManyItem, note: string | undefined, prechecked: ReadonlyMap<string, Prechecked | null>): Promise<void> {
  const state = await stateOf(ctx, item)
  if (item.action === 'publish') {
    if (isLive(item, state)) return
    const input = { ...(note ? { note } : {}), ...(item.versionId ? { versionId: item.versionId } : {}) }
    if (prechecked.has(item.key)) await publishEntryPrechecked(ctx, item.collection, item.id, input, prechecked.get(item.key)!)
    else await publishEntry(ctx, item.collection, item.id, input)
    return
  }
  if (!state.published) return
  await unpublishEntry(ctx, item.collection, item.id)
}

/**
 * Publishes and unpublishes entries in one transaction, all or nothing (`@shadestack/module-sdk/server`, experimental).
 * - Permission: each item's own, checked by its publish service as the context's actor (a refusal is that item's
 *   issue); UNAUTHORIZED without an actor.
 * - The publish items' prechecks run first, before the transaction. Then, in one transaction, `around(tx, publish)`
 *   (`tx` as the calling module) (or `publish()` alone): every item as a savepoint, skipping what is already in the wanted state.
 * - VALIDATION (`entries.errors.nothingPublished`) when any item fails: one issue per failing item (`path` = its `key`,
 *   message `<title>: <reason>`), and nothing goes live.
 * - Rebuilds wait for the commit; the items' events are written in the transaction (decision 0014).
 */
export async function publishMany(ctx: ServiceContext, items: PublishManyItem[], options: PublishManyOptions = {}): Promise<void> {
  if (!ctx.actor) throw unauthorized()
  const parsed = parseInput(PublishManyItems, items)
  const prechecked = await precheckItems(ctx, parsed)
  let flush = async () => {}
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const deferred = deferredContext(ctx, tx)
    flush = deferred.flush
    const publish = async () => {
      const failures: ValidationIssue[] = []
      for (const item of parsed) {
        try {
          await runItem(deferred.inner, item, options.note, prechecked)
        } catch (cause) {
          const title = await stateOf(deferred.inner, item).then(state => state.title, () => '')
          failures.push({ path: item.key, message: `${title || item.id}: ${reasonOf(cause)}` })
        }
      }
      if (failures.length) throw validation({ key: 'entries.errors.nothingPublished' }, 'Nothing was published: some pages or entries cannot go live yet', failures)
    }
    const plugin = moduleOfContext(ctx)
    if (options.around) await options.around(plugin ? installedModuleDb(inTx.db, plugin) : tx, publish)
    else await publish()
  })
  await flush()
}
