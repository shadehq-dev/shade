import { and, count, desc, eq, lt, sql, type SQL } from 'drizzle-orm'
import * as z from 'zod'
import { AiChangeQuery, type AiChange, type PageVersion } from '../../pages/shared/pages'
import type { Paginated } from '../../../platform/common'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { forbidden, notFound, parseInput, validation } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { normalizeUuid, pageOf, toIso } from '../../../platform/service-helpers'
import { getPage, restorePageVersion } from '../../pages/server/pages'

/** Routes pass the query already parsed (`pendingOnly` a boolean); tests and MCP may pass the raw string. */
const ParsedAiChangeQuery = AiChangeQuery.extend({ pendingOnly: z.union([z.boolean(), z.stringbool()]).optional() })

const versions = tables.pagesVersions
const pages = tables.pages
const users = tables.users

/** The version saved right before `version` on the same page, if any. */
const previousOf = sql<string | null>`(
  select p.id from ${versions} p
  where p.parent_id = ${versions.parentId} and p.version_created_at < ${versions.versionCreatedAt}
  order by p.version_created_at desc limit 1
)`

/**
 * Page versions authored through MCP, newest first: versions whose author is an `ai` user.
 * - Permission: `pages.read`.
 * - Filters: `pageId`, `pendingOnly` (the version is still the page's latest, so nobody reviewed it yet).
 * - `previousVersionId`: the page's version just before this one, for the diff and revert (null: the AI made
 *   the page).
 */
export async function listAiChanges(ctx: ServiceContext, query: z.input<typeof ParsedAiChangeQuery>): Promise<Paginated<AiChange>> {
  assertCan(ctx.actor, 'pages.read')
  const parsed = parseInput(ParsedAiChangeQuery, query)
  const conditions: SQL[] = [eq(users.role, 'ai')]
  if (parsed.pageId) conditions.push(eq(versions.parentId, normalizeUuid(parsed.pageId) ?? parsed.pageId))
  if (parsed.pendingOnly) conditions.push(eq(pages.latestVersionId, versions.id))
  const where = and(...conditions)
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    ctx.db
      .select({
        versionId: versions.id,
        pageId: versions.parentId,
        pageTitle: pages.title,
        authorId: versions.versionAuthorId,
        authorName: users.name,
        note: versions.versionNote,
        createdAt: versions.versionCreatedAt,
        latestVersionId: pages.latestVersionId,
        publishedVersionId: pages.publishedVersionId,
        previousVersionId: previousOf
      })
      .from(versions)
      .innerJoin(users, eq(users.id, versions.versionAuthorId))
      .innerJoin(pages, eq(pages.id, versions.parentId))
      .where(where)
      .orderBy(desc(versions.versionCreatedAt))
      .limit(limit)
      .offset(offset),
    ctx.db.select({ value: count() }).from(versions).innerJoin(users, eq(users.id, versions.versionAuthorId)).innerJoin(pages, eq(pages.id, versions.parentId)).where(where)
  ])
  return {
    items: rows.map(row => ({
      versionId: row.versionId,
      pageId: row.pageId,
      pageTitle: row.pageTitle ?? '',
      authorId: row.authorId,
      authorName: row.authorName,
      note: row.note,
      createdAt: toIso(row.createdAt),
      isLatest: row.latestVersionId === row.versionId,
      isPublished: row.publishedVersionId === row.versionId,
      previousVersionId: row.previousVersionId
    })),
    total: total?.value ?? 0,
    page: parsed.page,
    perPage: parsed.perPage
  }
}

/**
 * Undoes an AI change by restoring the version before it, so the revert is itself a new, auditable version.
 * - Permission: `pages.update`; an AI user may not revert (FORBIDDEN): reviewing AI changes is a human decision.
 * - NOT_FOUND for unknown versions; VALIDATION when the change has no previous version (the AI made the page:
 *   delete the page instead).
 */
export async function revertAiChange(ctx: ServiceContext, versionId: string): Promise<PageVersion> {
  assertCan(ctx.actor, 'pages.update')
  if (ctx.actor.role === 'ai') throw forbidden('AI users cannot revert AI changes')
  const id = normalizeUuid(versionId)
  const [version] = id ? await ctx.db.select({ pageId: versions.parentId, createdAt: versions.versionCreatedAt }).from(versions).where(eq(versions.id, id)) : []
  if (!version) throw notFound('Version not found')
  const [previous] = await ctx.db.select({ id: versions.id }).from(versions)
    .where(and(eq(versions.parentId, version.pageId), lt(versions.versionCreatedAt, version.createdAt)))
    .orderBy(desc(versions.versionCreatedAt))
    .limit(1)
  if (!previous) throw validation('This page was created by the AI: delete the page to undo it', [])
  const page = await getPage(ctx, version.pageId)
  return restorePageVersion(ctx, version.pageId, previous.id, { baseVersionId: page.draft?.id ?? null })
}
