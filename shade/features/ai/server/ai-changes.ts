import { and, asc, count, desc, eq, lt, ne, or, isNull, sql, type SQL } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { AiChangeQuery, RevertAiChangeQuery, type AiChange } from '../../publishing/shared/index.ts'
import type { Paginated } from '../../../kernel/common.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { conflict, forbidden, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan, can } from '../../../kernel/permissions.ts'
import { normalizeUuid, pageOf, toIso } from '../../../kernel/service-helpers.ts'
import { columnName, listCollections } from '../../entries/shared/index.ts'
import { getEntry, restoreEntryVersion } from '../../entries/server/index.ts'
import { column, notInTrash, resolveModel, writtenByAi, type Model } from '../../entries/server/index.ts'
import { teamMemberNames } from '../../team/server/index.ts'
import { registerPendingAiChanges } from '../../publishing/server/index.ts'

/** Routes pass the query already parsed (`pendingOnly` a boolean); tests and MCP may pass the raw string. */
const ParsedAiChangeQuery = AiChangeQuery.extend({ pendingOnly: z.union([z.boolean(), z.stringbool()]).optional() })

/** Who may read a collection's entries: its own read action (`collections.<slug>.read`, pages too). */
const readAction = (slug: string) => `collections.${slug}.read` as never

/** The versioned collections this actor may read (decision 0012 point 14: every one, not only pages). */
function readable(ctx: ServiceContext, only?: string): Model[] {
  return listCollections()
    .map(collection => resolveModel(collection.slug))
    .filter(model => model.versions && (!only || model.slug === only) && can(ctx.actor, readAction(model.slug)))
}

/** The parts of a query on one collection's versions. */
function partsOf(model: Model) {
  const versions = model.versions!.table as PgTable
  const main = model.main.table as PgTable
  const id = column(versions, 'id')
  const parent = column(versions, 'parent_id')
  const created = column(versions, 'version_created_at')
  return {
    versions,
    main,
    id,
    parent,
    created,
    author: column(versions, 'version_author_id'),
    note: column(versions, 'version_note'),
    mainId: column(main, 'id'),
    title: model.titleField ? column(main, columnName(model.titleField)) : null,
    latest: column(main, 'latest_version_id'),
    published: column(main, 'published_version_id'),
    // The version saved right before this one on the same entry, if any.
    previous: sql<string | null>`(select p.id from ${versions} p where p.parent_id = ${parent} and p.version_created_at < ${created} order by p.version_created_at desc limit 1)`
  }
}

/** One collection's AI changes matching `conditions`, oldest or newest first, at most `limit` (none: all of them). */
async function aiChangesIn(ctx: ServiceContext, model: Model, conditions: SQL[], order: 'oldest' | 'newest', limit?: number): Promise<{ items: AiChange[], total: number }> {
  const parts = partsOf(model)
  // An entry in the trash has nothing to review until it is restored (decision 0005 point 14).
  const where = and(writtenByAi(model.slug, parts.id), notInTrash(model.slug, parts.mainId), ...conditions)
  const query = ctx.db
    .select({
      versionId: parts.id,
      entryId: parts.parent,
      title: parts.title ?? sql<string>`''`,
      authorId: parts.author,
      note: parts.note,
      createdAt: parts.created,
      latestVersionId: parts.latest,
      publishedVersionId: parts.published,
      previousVersionId: parts.previous
    })
    .from(parts.versions)
    .innerJoin(parts.main, eq(parts.mainId, parts.parent))
    .where(where)
    .orderBy(order === 'oldest' ? asc(parts.created) : desc(parts.created))
  const [rows, [total]] = await Promise.all([
    limit === undefined ? query : query.limit(limit),
    ctx.db.select({ value: count() }).from(parts.versions).innerJoin(parts.main, eq(parts.mainId, parts.parent)).where(where)
  ])
  const names = await teamMemberNames(ctx.db, rows.map(row => row.authorId as string | null))
  return {
    total: total?.value ?? 0,
    items: rows.map((row): AiChange => ({
      versionId: row.versionId as string,
      collection: model.slug,
      entryId: row.entryId as string,
      title: (row.title as string | null) ?? '',
      authorId: row.authorId as string | null,
      authorName: names.get(row.authorId as string) ?? '',
      note: row.note as string | null,
      createdAt: toIso(row.createdAt as Date),
      isLatest: row.latestVersionId === row.versionId,
      isPublished: row.publishedVersionId === row.versionId,
      previousVersionId: row.previousVersionId
    }))
  }
}

/** Nobody reviewed it yet: still the entry's latest version, and not published (a person publishing it counts as a review). */
function pending(model: Model): SQL[] {
  const parts = partsOf(model)
  return [eq(parts.latest, parts.id), or(isNull(parts.published), ne(parts.published, parts.id))!]
}

/**
 * Entries changed through MCP, newest first: versions an AI account wrote (recorded when they were saved, whatever
 * role the author has now), in every versioned collection the reader may read (pages, posts, a plugin's; decision
 * 0012 point 14).
 * - Permission: `content.read`; each collection also needs its own read action.
 * - Filters: `collection`, `entryId`, `pendingOnly` (nobody reviewed it yet: still the entry's latest version, and
 *   not published — a person publishing it counts as a review).
 * - `previousVersionId`: the version just before, for the diff and revert (null: the AI made the entry).
 * Each collection is queried for the first `page × perPage` rows; merged by date, that holds the requested page.
 */
export async function listAiChanges(ctx: ServiceContext, query: z.input<typeof ParsedAiChangeQuery>): Promise<Paginated<AiChange>> {
  assertCan(ctx.actor, 'content.read')
  const parsed = parseInput(ParsedAiChangeQuery, query)
  const { limit, offset } = pageOf(parsed)
  const results = await Promise.all(readable(ctx, parsed.collection).map(async (model) => {
    const parts = partsOf(model)
    const conditions: SQL[] = []
    if (parsed.entryId) conditions.push(eq(parts.parent, normalizeUuid(parsed.entryId) ?? parsed.entryId))
    if (parsed.pendingOnly) conditions.push(...pending(model))
    return aiChangesIn(ctx, model, conditions, 'newest', offset + limit)
  }))
  const items = results.flatMap(result => result.items).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(offset, offset + limit)
  return { items, total: results.reduce((sum, result) => sum + result.total, 0), page: parsed.page, perPage: parsed.perPage }
}

/**
 * Every unreviewed AI change the reader may read, oldest first, for the review queue and its badge (decision 0012
 * point 14): none left out, however many wait. At most one per entry (only its latest version waits).
 * - Permission: `content.read`; each collection also needs its own read action.
 */
export async function pendingAiChanges(ctx: ServiceContext): Promise<AiChange[]> {
  assertCan(ctx.actor, 'content.read')
  const results = await Promise.all(readable(ctx).map(model => aiChangesIn(ctx, model, pending(model), 'oldest')))
  return results.flatMap(result => result.items).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

// The review queue shows the pending AI changes (decision 0012); publishing asks for them through this hook.
registerPendingAiChanges(pendingAiChanges)

/**
 * Undoes an AI change by restoring the version before it, so the revert is itself a new, auditable version.
 * - Permission: updating the entry (`collections.<slug>.update`); an AI user may not revert
 *   (FORBIDDEN): reviewing AI changes is a human decision.
 * - NOT_FOUND for unknown versions and for versions no AI account wrote; VALIDATION when the change has no previous
 *   version (the AI made the entry: delete it instead).
 * - CONFLICT when the change is no longer the entry's latest version: reverting it would undo the later versions too,
 *   people's edits among them. The entry's history restores an earlier version on purpose.
 */
export async function revertAiChange(ctx: ServiceContext, versionId: string, query: z.input<typeof RevertAiChangeQuery>): Promise<{ versionId: string }> {
  const { collection } = parseInput(RevertAiChangeQuery, query)
  assertCan(ctx.actor, `collections.${collection}.update` as never)
  if (ctx.actor!.role === 'ai') throw forbidden({ key: 'ai.errors.aiCannotRevert' }, 'AI team members cannot revert AI changes')
  const model = readable(ctx, collection)[0]
  if (!model) throw notFound({ key: 'common.errors.versionNotFound' }, 'Version not found')
  const parts = partsOf(model)
  const id = normalizeUuid(versionId)
  const [version] = id ? await ctx.db.select({ id: parts.id, entryId: parts.parent, createdAt: parts.created }).from(parts.versions).where(and(eq(parts.id, id), writtenByAi(model.slug, parts.id))) : []
  if (!version) throw notFound({ key: 'common.errors.versionNotFound' }, 'Version not found')
  const [previous] = await ctx.db.select({ id: parts.id }).from(parts.versions)
    .where(and(eq(parts.parent, version.entryId as string), lt(parts.created, version.createdAt as Date)))
    .orderBy(desc(parts.created))
    .limit(1)
  if (!previous) throw validation({ key: 'ai.errors.createdByAi' }, 'This was created by the AI: delete it to undo it', [])
  const entry = await getEntry(ctx, collection, version.entryId as string)
  if (entry.meta.latestVersionId !== version.id) throw conflict({ key: 'ai.errors.notLatest' }, 'This change was edited after the AI made it: restore an earlier version from its history instead')
  // Based on the change itself: a save that lands in between makes this a CONFLICT too.
  const restored = await restoreEntryVersion(ctx, collection, entry.id, previous.id as string, { baseVersionId: version.id as string })
  return { versionId: restored.meta.latestVersionId! }
}
