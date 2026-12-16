import * as z from 'zod'
import { AiChangeQuery, RevertAiChangeQuery, type AiChange } from '../../../modules/delivery/content-delivery/shared/index.ts'
import type { Paginated } from '../../../kernel/common.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { conflict, forbidden, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan, can } from '../../../kernel/permissions.ts'
import { normalizeUuid, pageOf, toIso } from '../../../kernel/service-helpers.ts'
import { listCollections } from '../../../modules/content/entries/shared/index.ts'
import { getEntry, restoreEntryVersion } from '../../../modules/content/entries/server/index.ts'
import { aiVersionsIn, aiVersionWithPrevious, resolveModel, type Model } from '../../../modules/content/entries/server/index.ts'
import { teamMemberNames } from '../../../modules/team/team/server/index.ts'

/** Routes pass the query already parsed (`pendingOnly` a boolean); tests and MCP may pass the raw string. */
const ParsedAiChangeQuery = AiChangeQuery.extend({ pendingOnly: z.union([z.boolean(), z.stringbool()]).optional() })

/** Who may read a collection's entries: its own read action (`collections.<slug>.read`, pages too). */
const readAction = (slug: string) => `collections.${slug}.read` as never

/** The versioned collections this actor may read (decision editorial:0001 point 10: every one, not only pages). */
function readable(ctx: ServiceContext, only?: string): Model[] {
  return listCollections()
    .map(collection => resolveModel(collection.slug))
    .filter(model => model.versions && (!only || model.slug === only) && can(ctx.actor, readAction(model.slug)))
}

/** One collection's AI changes, newest first, at most `limit`: content's rows (`aiVersionsIn`) with their authors' names. */
async function aiChangesIn(ctx: ServiceContext, model: Model, filter: { entryId?: string, pendingOnly?: boolean }, limit: number): Promise<{ items: AiChange[], total: number }> {
  const { rows, total } = await aiVersionsIn(ctx, model, { ...filter, limit })
  const names = await teamMemberNames(ctx, rows.map(row => row.authorId))
  return {
    total,
    items: rows.map((row): AiChange => ({
      versionId: row.versionId,
      collection: model.slug,
      entryId: row.entryId,
      // A singleton has no entry title to speak of: the collection's own label stands in.
      title: row.title || (model.singleton ? model.config.labels.singular : ''),
      titleFromLabel: !row.title && model.singleton,
      authorId: row.authorId,
      authorName: names.get(row.authorId as string) ?? '',
      note: row.note,
      createdAt: toIso(row.createdAt),
      isLatest: row.latestVersionId === row.versionId,
      isPublished: row.publishedVersionId === row.versionId,
      previousVersionId: row.previousVersionId
    }))
  }
}

/**
 * Entries changed through MCP, newest first: versions an AI account wrote (recorded when they were saved, whatever
 * role the author has now), in every versioned collection the reader may read (pages, posts, a module's; decision
 * editorial:0001 point 10).
 * - Permission: `content.read`; each collection also needs its own read action.
 * - Filters: `collection`, `entryId`, `pendingOnly` (nobody published it yet: still the entry's latest version, and
 *   not published — a person publishing it counts as a review).
 * - `previousVersionId`: the version just before, for the diff and revert (null: the AI made the entry).
 * Each collection is queried for the first `page × perPage` rows; merged by date, that holds the requested page.
 */
export async function listAiChanges(ctx: ServiceContext, query: z.input<typeof ParsedAiChangeQuery>): Promise<Paginated<AiChange>> {
  assertCan(ctx.actor, 'content.read')
  const parsed = parseInput(ParsedAiChangeQuery, query)
  const { limit, offset } = pageOf(parsed)
  const results = await Promise.all(readable(ctx, parsed.collection).map(async (model) => {
    const entryId = parsed.entryId ? normalizeUuid(parsed.entryId) ?? parsed.entryId : undefined
    return aiChangesIn(ctx, model, { ...(entryId ? { entryId } : {}), ...(parsed.pendingOnly ? { pendingOnly: true } : {}) }, offset + limit)
  }))
  const items = results.flatMap(result => result.items).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(offset, offset + limit)
  return { items, total: results.reduce((sum, result) => sum + result.total, 0), page: parsed.page, perPage: parsed.perPage }
}

/** How many AI changes await review (`pendingOnly`), for the Inbox's count. Permission: `content.read`. */
export async function countAiChangesAwaiting(ctx: ServiceContext): Promise<{ count: number }> {
  return { count: (await listAiChanges(ctx, { pendingOnly: true, perPage: 1 })).total }
}

/**
 * The AI changes awaiting review as the Inbox lists them (decision 0012 point 12): the newest 20, each opening the
 * review screen, where its diff, approval and revert are. Permission: `content.read`.
 */
export async function aiChangesInbox(ctx: ServiceContext): Promise<{ items: { id: string, title: string, detail?: string, at: string, to: string }[] }> {
  const { items } = await listAiChanges(ctx, { pendingOnly: true, perPage: 20 })
  return {
    items: items.map(change => ({
      id: change.versionId,
      title: change.title || change.collection,
      ...(change.authorName ? { detail: change.note ? `${change.authorName}: ${change.note}` : change.authorName } : {}),
      at: change.createdAt,
      to: '/ai-changes'
    }))
  }
}

/**
 * Undoes an AI change by restoring the version before it, so the revert is itself a new, auditable version.
 * - Permission: updating the entry (`collections.<slug>.update`); an AI user may not revert
 *   (FORBIDDEN): undoing AI changes is a human decision.
 * - NOT_FOUND for unknown versions and for versions no AI account wrote; VALIDATION when the change has no previous
 *   version (the AI made the entry: delete it instead).
 * - CONFLICT when the change is no longer the entry's latest version: reverting it would undo the later versions too,
 *   people's edits among them. The entry's history restores an earlier version on purpose.
 */
export async function revertAiChange(ctx: ServiceContext, versionId: string, query: z.input<typeof RevertAiChangeQuery>): Promise<{ versionId: string }> {
  const { collection } = parseInput(RevertAiChangeQuery, query)
  assertCan(ctx.actor, `collections.${collection}.update` as never)
  if (!can(ctx.actor, 'ai.changes.revert')) throw forbidden({ key: 'ai.errors.aiCannotRevert' }, 'AI team members cannot revert AI changes')
  const model = readable(ctx, collection)[0]
  if (!model) throw notFound({ key: 'common.errors.versionNotFound' }, 'Version not found')
  const id = normalizeUuid(versionId)
  const version = id ? await aiVersionWithPrevious(ctx, model, id) : null
  if (!version) throw notFound({ key: 'common.errors.versionNotFound' }, 'Version not found')
  if (!version.previousId) throw validation({ key: 'ai.errors.createdByAi' }, 'This was created by the AI: delete it to undo it', [])
  const entry = await getEntry(ctx, collection, version.entryId)
  if (entry.meta.latestVersionId !== version.id) throw conflict({ key: 'ai.errors.notLatest' }, 'This change was edited after the AI made it: restore an earlier version from its history instead')
  // Based on the change itself: a save that lands in between makes this a CONFLICT too.
  const restored = await restoreEntryVersion(ctx, collection, entry.id, version.previousId, { baseVersionId: version.id })
  return { versionId: restored.meta.latestVersionId! }
}
