import { and, count, desc, eq, lt, ne, or, isNull, sql, type SQL } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { AiChangeQuery, RevertAiChangeQuery, type AiChange } from '../../pages/shared/pages'
import type { Paginated } from '../../../platform/common'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { forbidden, notFound, parseInput, validation } from '../../../platform/errors'
import { assertCan, can } from '../../../platform/permissions'
import { normalizeUuid, pageOf, toIso } from '../../../platform/service-helpers'
import { columnName, listCollections } from '../../entries/shared'
import { getEntry, restoreEntryVersion } from '../../entries/server/collections'
import { column, resolveModel, type Model } from '../../entries/server/model'
import { getPage, restorePageVersion } from '../../pages/server/pages'

/** Routes pass the query already parsed (`pendingOnly` a boolean); tests and MCP may pass the raw string. */
const ParsedAiChangeQuery = AiChangeQuery.extend({ pendingOnly: z.union([z.boolean(), z.stringbool()]).optional() })

const users = tables.users

/** Who may read a collection's entries: pages with `pages.read`, the rest with their own read action. */
const readAction = (slug: string) => (slug === 'pages' ? 'pages.read' : `collections.${slug}.read`) as never

/** The versioned collections this actor may read (decision 23: every one, not only pages). */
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

/**
 * Entries changed through MCP, newest first: versions whose author is an `ai` user, in every versioned collection the
 * reader may read (pages, posts, a plugin's; decision 23).
 * - Permission: `pages.read`; each collection also needs its own read action.
 * - Filters: `collection`, `entryId`, `pendingOnly` (nobody reviewed it yet: still the entry's latest version, and
 *   not published — a person publishing it counts as a review).
 * - `previousVersionId`: the version just before, for the diff and revert (null: the AI made the entry).
 * Each collection is queried for the first `page × perPage` rows; merged by date, that holds the requested page.
 */
export async function listAiChanges(ctx: ServiceContext, query: z.input<typeof ParsedAiChangeQuery>): Promise<Paginated<AiChange>> {
  assertCan(ctx.actor, 'pages.read')
  const parsed = parseInput(ParsedAiChangeQuery, query)
  const { limit, offset } = pageOf(parsed)
  const results = await Promise.all(readable(ctx, parsed.collection).map(async (model) => {
    const parts = partsOf(model)
    const conditions: SQL[] = [eq(users.role, 'ai')]
    if (parsed.entryId) conditions.push(eq(parts.parent, normalizeUuid(parsed.entryId) ?? parsed.entryId))
    if (parsed.pendingOnly) conditions.push(eq(parts.latest, parts.id), or(isNull(parts.published), ne(parts.published, parts.id))!)
    const where = and(...conditions)
    const [rows, [total]] = await Promise.all([
      ctx.db
        .select({
          versionId: parts.id,
          entryId: parts.parent,
          title: parts.title ?? sql<string>`''`,
          authorId: parts.author,
          authorName: users.name,
          note: parts.note,
          createdAt: parts.created,
          latestVersionId: parts.latest,
          publishedVersionId: parts.published,
          previousVersionId: parts.previous
        })
        .from(parts.versions)
        .innerJoin(users, eq(users.id, parts.author))
        .innerJoin(parts.main, eq(parts.mainId, parts.parent))
        .where(where)
        .orderBy(desc(parts.created))
        .limit(offset + limit),
      ctx.db.select({ value: count() }).from(parts.versions).innerJoin(users, eq(users.id, parts.author)).innerJoin(parts.main, eq(parts.mainId, parts.parent)).where(where)
    ])
    return {
      total: total?.value ?? 0,
      items: rows.map((row): AiChange => ({
        versionId: row.versionId as string,
        collection: model.slug,
        entryId: row.entryId as string,
        title: (row.title as string | null) ?? '',
        authorId: row.authorId as string | null,
        authorName: row.authorName,
        note: row.note as string | null,
        createdAt: toIso(row.createdAt as Date),
        isLatest: row.latestVersionId === row.versionId,
        isPublished: row.publishedVersionId === row.versionId,
        previousVersionId: row.previousVersionId
      }))
    }
  }))
  const items = results.flatMap(result => result.items).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(offset, offset + limit)
  return { items, total: results.reduce((sum, result) => sum + result.total, 0), page: parsed.page, perPage: parsed.perPage }
}

/**
 * Undoes an AI change by restoring the version before it, so the revert is itself a new, auditable version.
 * - Permission: updating the entry (`pages.update`, or the collection's own); an AI user may not revert
 *   (FORBIDDEN): reviewing AI changes is a human decision.
 * - NOT_FOUND for unknown versions; VALIDATION when the change has no previous version (the AI made the entry:
 *   delete it instead).
 */
export async function revertAiChange(ctx: ServiceContext, versionId: string, query: z.input<typeof RevertAiChangeQuery> = {}): Promise<{ versionId: string }> {
  const { collection } = parseInput(RevertAiChangeQuery, query)
  assertCan(ctx.actor, (collection === 'pages' ? 'pages.update' : `collections.${collection}.update`) as never)
  if (ctx.actor!.role === 'ai') throw forbidden('AI users cannot revert AI changes')
  const model = readable(ctx, collection)[0]
  if (!model) throw notFound('Version not found')
  const parts = partsOf(model)
  const id = normalizeUuid(versionId)
  const [version] = id ? await ctx.db.select({ entryId: parts.parent, createdAt: parts.created }).from(parts.versions).where(eq(parts.id, id)) : []
  if (!version) throw notFound('Version not found')
  const [previous] = await ctx.db.select({ id: parts.id }).from(parts.versions)
    .where(and(eq(parts.parent, version.entryId as string), lt(parts.created, version.createdAt as Date)))
    .orderBy(desc(parts.created))
    .limit(1)
  if (!previous) throw validation('This was created by the AI: delete it to undo it', [])
  if (collection === 'pages') {
    const page = await getPage(ctx, version.entryId as string)
    const restored = await restorePageVersion(ctx, version.entryId as string, previous.id as string, { baseVersionId: page.draft?.id ?? null })
    return { versionId: restored.id }
  }
  const entry = await getEntry(ctx, collection, version.entryId as string)
  const restored = await restoreEntryVersion(ctx, collection, entry.id, previous.id as string, { baseVersionId: entry.meta.latestVersionId })
  return { versionId: restored.meta.latestVersionId! }
}
