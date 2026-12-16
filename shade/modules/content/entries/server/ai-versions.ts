import { and, count, desc, eq, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm'
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { columnName } from '../shared/index.ts'
import { entryAiVersions } from './ai-versions.sql.ts'
import { db } from './data.ts'
import { notInTrash } from './entry-rows.ts'
import { column, type Model } from './model.ts'

/** True where `versionId` (a column of the collection's versions table) is a version an AI account wrote. */
export function writtenByAi(collection: string, versionId: AnyPgColumn): SQL {
  return sql`${versionId} in (select ${entryAiVersions.versionId} from ${entryAiVersions} where ${entryAiVersions.collection} = ${collection})`
}

/** One version an AI account wrote, as the AI module lists it: with its entry's title, latest and published versions. */
export interface AiVersionRow {
  versionId: string
  entryId: string
  title: string | null
  authorId: string | null
  note: string | null
  createdAt: Date
  latestVersionId: string | null
  publishedVersionId: string | null
  previousVersionId: string | null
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
 * The versions of one versioned collection an AI account wrote, newest first, at most `limit`, with how many there are
 * (the AI module's review screen and Inbox, decision editorial:0001 point 10). Leaves out an entry in the trash, which
 * has nothing to publish or revert until it is restored (decision 0008 point 14). `pendingOnly`: still the entry's
 * latest version and not published. Permission: the collection's read action.
 */
export async function aiVersionsIn(ctx: ServiceContext, model: Model, filter: { entryId?: string, pendingOnly?: boolean, limit: number }): Promise<{ rows: AiVersionRow[], total: number }> {
  assertCan(ctx.actor, `collections.${model.slug}.read` as never)
  const parts = partsOf(model)
  const conditions: SQL[] = [writtenByAi(model.slug, parts.id), notInTrash(model.slug, parts.mainId)]
  if (filter.entryId) conditions.push(eq(parts.parent, filter.entryId))
  if (filter.pendingOnly) conditions.push(eq(parts.latest, parts.id), or(isNull(parts.published), ne(parts.published, parts.id))!)
  const where = and(...conditions)
  const [rows, [total]] = await Promise.all([
    db(ctx)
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
      .limit(filter.limit),
    db(ctx).select({ value: count() }).from(parts.versions).innerJoin(parts.main, eq(parts.mainId, parts.parent)).where(where)
  ])
  return { rows: rows as AiVersionRow[], total: total?.value ?? 0 }
}

/**
 * A version an AI account wrote and the version saved before it on the same entry (null: the AI made the entry), or
 * null when no AI account wrote `versionId`. Permission: the collection's read action.
 */
export async function aiVersionWithPrevious(ctx: ServiceContext, model: Model, versionId: string): Promise<{ id: string, entryId: string, previousId: string | null } | null> {
  assertCan(ctx.actor, `collections.${model.slug}.read` as never)
  const parts = partsOf(model)
  const [version] = await db(ctx).select({ id: parts.id, entryId: parts.parent, createdAt: parts.created }).from(parts.versions).where(and(eq(parts.id, versionId), writtenByAi(model.slug, parts.id)))
  if (!version) return null
  const [previous] = await db(ctx).select({ id: parts.id }).from(parts.versions)
    .where(and(eq(parts.parent, version.entryId as string), lt(parts.created, version.createdAt as Date)))
    .orderBy(desc(parts.created))
    .limit(1)
  return { id: version.id as string, entryId: version.entryId as string, previousId: (previous?.id as string | undefined) ?? null }
}
