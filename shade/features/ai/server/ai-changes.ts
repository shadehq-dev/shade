import { and, count, desc, eq, inArray, lt, ne, or, isNull, sql, type SQL } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { AiChangeQuery, RevertAiChangeQuery, type AiChange } from '../../publishing/shared/index.ts'
import type { Paginated } from '../../../kernel/common.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { forbidden, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan, can } from '../../../kernel/permissions.ts'
import { normalizeUuid, pageOf, toIso } from '../../../kernel/service-helpers.ts'
import { columnName, listCollections } from '../../entries/shared/index.ts'
import { getEntry, restoreEntryVersion } from '../../entries/server/index.ts'
import { column, resolveModel, type Model } from '../../entries/server/index.ts'
import { aiTeamMemberIds, teamMemberNames } from '../../team/server/index.ts'
import { registerPendingAiChanges } from '../../publishing/server/index.ts'

/** Routes pass the query already parsed (`pendingOnly` a boolean); tests and MCP may pass the raw string. */
const ParsedAiChangeQuery = AiChangeQuery.extend({ pendingOnly: z.union([z.boolean(), z.stringbool()]).optional() })

/** Who may read a collection's entries: its own read action (`collections.<slug>.read`, pages too). */
const readAction = (slug: string) => `collections.${slug}.read` as never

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
  // The authors are the AI accounts: their ids first, then each collection's versions by them (names asked once per collection).
  const aiIds = await aiTeamMemberIds(ctx.db)
  if (!aiIds.length) return { items: [], total: 0, page: parsed.page, perPage: parsed.perPage }
  const results = await Promise.all(readable(ctx, parsed.collection).map(async (model) => {
    const parts = partsOf(model)
    const conditions: SQL[] = [inArray(parts.author, aiIds)]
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
          note: parts.note,
          createdAt: parts.created,
          latestVersionId: parts.latest,
          publishedVersionId: parts.published,
          previousVersionId: parts.previous
        })
        .from(parts.versions)
        .innerJoin(parts.main, eq(parts.mainId, parts.parent))
        .where(where)
        .orderBy(desc(parts.created))
        .limit(offset + limit),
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
  }))
  const items = results.flatMap(result => result.items).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(offset, offset + limit)
  return { items, total: results.reduce((sum, result) => sum + result.total, 0), page: parsed.page, perPage: parsed.perPage }
}

// The review queue shows the pending AI changes (decision 0012); publishing asks for them through this hook.
registerPendingAiChanges(async ctx => (await listAiChanges(ctx, { pendingOnly: true, perPage: 100 })).items)

/**
 * Undoes an AI change by restoring the version before it, so the revert is itself a new, auditable version.
 * - Permission: updating the entry (`collections.<slug>.update`); an AI user may not revert
 *   (FORBIDDEN): reviewing AI changes is a human decision.
 * - NOT_FOUND for unknown versions; VALIDATION when the change has no previous version (the AI made the entry:
 *   delete it instead).
 */
export async function revertAiChange(ctx: ServiceContext, versionId: string, query: z.input<typeof RevertAiChangeQuery>): Promise<{ versionId: string }> {
  const { collection } = parseInput(RevertAiChangeQuery, query)
  assertCan(ctx.actor, `collections.${collection}.update` as never)
  if (ctx.actor!.role === 'ai') throw forbidden({ key: 'ai.errors.aiCannotRevert' }, 'AI accounts cannot revert AI changes')
  const model = readable(ctx, collection)[0]
  if (!model) throw notFound({ key: 'common.errors.versionNotFound' }, 'Version not found')
  const parts = partsOf(model)
  const id = normalizeUuid(versionId)
  const [version] = id ? await ctx.db.select({ entryId: parts.parent, createdAt: parts.created }).from(parts.versions).where(eq(parts.id, id)) : []
  if (!version) throw notFound({ key: 'common.errors.versionNotFound' }, 'Version not found')
  const [previous] = await ctx.db.select({ id: parts.id }).from(parts.versions)
    .where(and(eq(parts.parent, version.entryId as string), lt(parts.created, version.createdAt as Date)))
    .orderBy(desc(parts.created))
    .limit(1)
  if (!previous) throw validation({ key: 'ai.errors.createdByAi' }, 'This was created by the AI: delete it to undo it', [])
  const entry = await getEntry(ctx, collection, version.entryId as string)
  const restored = await restoreEntryVersion(ctx, collection, entry.id, previous.id as string, { baseVersionId: entry.meta.latestVersionId })
  return { versionId: restored.meta.latestVersionId! }
}
