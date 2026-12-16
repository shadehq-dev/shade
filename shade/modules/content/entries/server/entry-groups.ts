import { and, eq, getTableName, inArray } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import type * as z from 'zod'
import type { Action } from '../../../../kernel/actions.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { forbidden, INVALID_INPUT, notFound, parseInput, unauthorized, validation } from '../../../../kernel/errors.ts'
import { assertCan, canOnEntry, type EntryLimit } from '../../../../kernel/permissions.ts'
import { entryLimitOf } from '../shared/permissions.ts'
import { installedModules } from '../../../../kernel/modules/loader.ts'
import { registerModuleOwnedData } from '../../../../kernel/modules/owned-data.ts'
import { existingGroupIds, groupIdsOf } from '../../../team/team/server/index.ts'
import { EntryGroupsInput, type Entry } from '../shared/entries.ts'
import { accountIdOf } from './announce.ts'
import { can, idColumn, keyOf, lockRow, notTrashed, type Key, type Verb } from './entry-rows.ts'
import { entryGroups } from './entry-groups.sql.ts'
import { loadData, type Row } from './mapping.ts'
import { column, resolveModel, type Model } from './model.ts'
import { titleOf } from './title.ts'
import { withDb, inTransaction } from '../../../../kernel/context.ts'
import { db, own } from './data.ts'

/*
 * Entry groups and entry limits (decision 0010 point 19). An entry belongs to the team groups its creator was in when it
 * was made, copied in the create's transaction; admins change them later. A custom role may limit what its members
 * edit, delete and publish per collection to the entries of their groups and their own (`group`) or to their own
 * (`own`, `createdBy`): the entry services check it on every write after their own permission check, and viewing is
 * unaffected. Singletons have neither: nobody owns their one entry.
 */

/** The groups of each entry of `slug` among `ids`, by entry id (none: an empty list). */
async function groupsOfEntries(db: DbOrTx, slug: string, ids: readonly string[]): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>(ids.map(id => [id, []]))
  if (!ids.length) return found
  const rows = await db.select().from(entryGroups).where(and(eq(entryGroups.collection, slug), inArray(entryGroups.entryId, [...ids])))
  for (const row of rows) found.get(row.entryId)?.push(row.groupId)
  for (const groups of found.values()) groups.sort()
  return found
}

/**
 * Gives a new entry its creator's groups, in the create's transaction (decision 0010 point 19). The creator is the team
 * member behind the actor: a person, or the owner of the token that made it (any kind: each acts as its owner). Core's
 * own work, a module acting as itself and a service have no team member, so their entries start in no group.
 */
export async function copyCreatorGroups(tx: DbOrTx, ctx: ServiceContext, model: Model, key: Key): Promise<void> {
  const creator = accountIdOf(ctx)
  if (!creator || model.singleton) return
  const groups = await groupIdsOf(withDb(ctx, tx), creator)
  if (groups.length) await tx.insert(entryGroups).values(groups.map(groupId => ({ collection: model.slug, entryId: String(key), groupId })))
}

/** The error of an entry outside the actor's limit, saying which entries their role reaches. */
function outsideLimit(model: Model, limit: EntryLimit) {
  const items = model.config.labels.plural.toLowerCase()
  return limit === 'own'
    ? forbidden({ key: 'entries.errors.onlyOwn', params: { items } }, `Your role may change only the ${items} you created`)
    : forbidden({ key: 'entries.errors.onlyGroup', params: { items } }, `Your role may change only the ${items} of your groups, and your own`)
}

/**
 * FORBIDDEN when the actor's entry limit on the collection (decision 0010 point 19) leaves this entry out of `verb`
 * (`update`, `delete` or `publish`): an entry created by someone else (`own`), or sharing no group with them (`group`).
 * `createdBy` is the entry's row's, read under the caller's lock. Nothing to check without a limit.
 */
export async function assertWithinLimit(ctx: ServiceContext, db: DbOrTx, model: Model, key: Key, createdBy: string | null, verb: Verb): Promise<void> {
  const limit = model.singleton ? null : entryLimitOf(ctx.actor, model.slug)
  if (!limit || !ctx.actor) return
  const mine = createdBy === ctx.actor.id
  const groups = limit === 'group' && !mine ? (await groupsOfEntries(db, model.slug, [String(key)])).get(String(key)) ?? [] : []
  const memberGroups = groups.length ? await groupIdsOf(withDb(ctx, db), ctx.actor.id) : []
  if (!canOnEntry(ctx.actor, `collections.${model.slug}.${verb}` as Action, { createdBy, groups }, memberGroups)) throw outsideLimit(model, limit)
}

/**
 * The ids among `entries` that the actor's entry limit leaves out (decision 0010 point 19): those they may view but not
 * edit, delete or publish. Empty without a limit.
 */
export async function limitedIds(ctx: Pick<ServiceContext, 'actor'>, db: DbOrTx, model: Model, entries: readonly { id: string, createdBy: string | null }[]): Promise<Set<string>> {
  const actor = ctx.actor
  const limit = model.singleton ? null : entryLimitOf(actor, model.slug)
  if (!limit || !actor || !entries.length) return new Set()
  const others = entries.filter(entry => entry.createdBy !== actor.id)
  const groups = limit === 'group' ? await groupsOfEntries(db, model.slug, others.map(entry => entry.id)) : new Map<string, string[]>()
  const memberGroups = limit === 'group' && others.length ? await groupIdsOf({ db }, actor.id) : []
  return new Set(others.filter(entry => !(groups.get(entry.id) ?? []).some(group => memberGroups.includes(group))).map(entry => entry.id))
}

/** `entries` with `meta.limited` on those the actor may view but not change (decision 0010 point 19). */
export async function markLimited(ctx: Pick<ServiceContext, 'actor'>, db: DbOrTx, model: Model, entries: Entry[]): Promise<Entry[]> {
  const limited = await limitedIds(ctx, db, model, entries.map(entry => ({ id: entry.id, createdBy: entry.meta.createdBy })))
  if (!limited.size) return entries
  return entries.map(entry => limited.has(entry.id) ? { ...entry, meta: { ...entry.meta, limited: true } } : entry)
}

/**
 * FORBIDDEN as `assertWithinLimit`, for one entry another part acts on, after its own
 * permission check. NOT_FOUND for an entry that does not exist; UNAUTHORIZED without an actor (a module calls it for a
 * team member, through the SDK).
 */
export async function assertMayChangeEntry(ctx: ServiceContext, slug: string, id: string, verb: Verb): Promise<void> {
  if (!ctx.actor) throw unauthorized()
  const model = resolveModel(slug)
  if (model.singleton || !entryLimitOf(ctx.actor, slug)) return
  const key = keyOf(model, id)
  const [row] = await db(ctx).select({ createdBy: column(model.main.table, 'created_by') }).from(model.main.table).where(eq(idColumn(model), key)) as { createdBy: string | null }[]
  if (!row) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
  await assertWithinLimit(ctx, db(ctx), model, key, row.createdBy, verb)
}

/** The ids of the groups an entry belongs to. Permission: `team.manage` and the collection's read. NOT_FOUND. */
export async function getEntryGroups(ctx: ServiceContext, slug: string, id: string): Promise<string[]> {
  assertCan(ctx.actor, 'team.manage')
  const model = resolveModel(slug)
  can(ctx, model, 'read')
  const key = keyOf(model, id)
  if (model.singleton) return []
  const [row] = await db(ctx).select({ id: idColumn(model) }).from(model.main.table).where(and(eq(idColumn(model), key), notTrashed(model)))
  if (!row) throw notFoundIn(model)
  return (await groupsOfEntries(db(ctx), slug, [String(key)])).get(String(key)) ?? []
}

const notFoundIn = (model: Model) => notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)

/**
 * Sets the groups an entry belongs to (decision 0010 point 19): admins only (`team.manage`). NOT_FOUND for an entry that
 * does not exist or is in the trash; VALIDATION for a group that does not exist, and for a singleton. Audit
 * `collections.<slug>.groups` with the groups added and removed.
 */
export async function setEntryGroups(ctx: ServiceContext, slug: string, id: string, input: z.input<typeof EntryGroupsInput>): Promise<string[]> {
  assertCan(ctx.actor, 'team.manage')
  const model = resolveModel(slug)
  can(ctx, model, 'read')
  const { groups: chosen } = parseInput(EntryGroupsInput, input)
  const key = keyOf(model, id)
  if (model.singleton) throw validation({ key: 'entries.errors.singletonGroups', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} is a single entry: it belongs to no group`)
  return inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const row: Row | undefined = await lockRow(tx, model, key)
    if (!row) throw notFoundIn(model)
    const wanted = [...new Set(chosen.map(group => group.toLowerCase()))].sort()
    const existing = await existingGroupIds(withDb(ctx, tx), wanted)
    const missing = wanted.filter(group => !existing.includes(group))
    if (missing.length) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'groups', message: `Not a group: ${missing.join(', ')}` }])
    const before = (await groupsOfEntries(tx, slug, [String(key)])).get(String(key)) ?? []
    const added = wanted.filter(group => !before.includes(group))
    const removed = before.filter(group => !wanted.includes(group))
    if (!added.length && !removed.length) return before
    if (removed.length) await tx.delete(entryGroups).where(and(eq(entryGroups.collection, slug), eq(entryGroups.entryId, String(key)), inArray(entryGroups.groupId, removed)))
    if (added.length) await tx.insert(entryGroups).values(added.map(groupId => ({ collection: slug, entryId: String(key), groupId })))
    const [data] = await loadData(tx, model.main, model.fields, [row])
    await recordAudit(withDb(ctx, tx), ctx, {
      action: `collections.${slug}.groups`,
      targetType: slug,
      targetId: String(key),
      summary: `Changed the groups of ${model.config.labels.singular.toLowerCase()} "${titleOf(model, data!)}"`,
      meta: { added, removed }
    })
    return wanted
  })
}

/** Forgets the groups of an entry deleted forever, in its transaction. */
export async function forgetEntryGroups(tx: DbOrTx, slug: string, key: Key): Promise<void> {
  await tx.delete(entryGroups).where(and(eq(entryGroups.collection, slug), eq(entryGroups.entryId, String(key))))
}

/** The slugs of a module's collections. */
const collectionsOf = (plugin: string) => installedModules().find(candidate => candidate.name === plugin)?.collections?.map(collection => collection.slug) ?? []

// A module's entries' groups are backed up and forgotten with its collections when it is uninstalled.
registerModuleOwnedData({
  key: 'entry-groups',
  backup: own(async (db, plugin): Promise<Record<string, unknown[]>> => {
    const slugs = collectionsOf(plugin)
    return slugs.length ? { [getTableName(entryGroups)]: await db.select().from(entryGroups).where(inArray(entryGroups.collection, slugs)) } : {}
  }),
  forget: own(async (tx, plugin): Promise<Record<string, number>> => {
    const slugs = collectionsOf(plugin)
    if (!slugs.length) return {}
    const gone = await tx.delete(entryGroups).where(inArray(entryGroups.collection, slugs)).returning({ id: entryGroups.entryId })
    return gone.length ? { entryGroups: gone.length } : {}
  })
})
