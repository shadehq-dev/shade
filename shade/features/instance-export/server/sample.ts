import { eq, getTableName } from 'drizzle-orm'

import { recordAudit } from '../../../kernel/events/index.ts'
import { inTransaction, withDb, type ServiceContext } from '../../../kernel/context.ts'
import { entityExports } from '../../../kernel/entities/index.ts'
import { isShadeError } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { listCollections, tableName, type CollectionConfig } from '../../../modules/content/entries/shared/index.ts'
import { deleteEntry, deleteEntityRecord, getSingleton, publishEntry, saveEntry } from '../../../modules/content/entries/server/index.ts'
import type { FieldDescriptor } from '../../../modules/content/fields/index.ts'
import { deleteMedia } from '../../../modules/media/media/server/index.ts'
import { db } from './data.ts'
import { sampleItems } from './sample-items.sql.ts'

/*
 * The sample content's state and its removal (batch RS6f): a flavour's signed sample file imports every row it holds
 * through the instance import's path, and each row is listed in `sample_items`. "Remove sample content" deletes
 * exactly those rows — through each module's own service, so an entry or a media item goes to the trash where its
 * module has one, and an entity row through its record service — and leaves everything the owner made meanwhile.
 * The audit trail of an edited sample page stays: removal only adds the deletion's own audit entry, it never touches
 * another's. Permission: `packages.manage` (the sample content arrived with the flavour).
 */

/** The sample content in place: how many rows, per flavour. */
export interface SampleContentState {
  total: number
  flavours: { flavour: string, items: number }[]
}

/** What a removal did: the rows deleted (or already gone), per flavour. */
export interface SampleRemoval {
  removed: number
  /** Rows whose row was already gone (the owner deleted it): the mark is taken, nothing was deleted. */
  alreadyGone: number
  flavours: string[]
}

/** The sample content in place, for the dashboard's "Remove sample content". */
export async function sampleContentState(ctx: ServiceContext): Promise<SampleContentState> {
  assertCan(ctx.actor, 'packages.manage')
  const rows = await db(ctx).select({ flavour: sampleItems.flavour }).from(sampleItems)
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(row.flavour, (counts.get(row.flavour) ?? 0) + 1)
  return { total: rows.length, flavours: [...counts.entries()].map(([flavour, items]) => ({ flavour, items })) }
}

/** A field's empty value: what clearing a singleton's sample content leaves in it. */
const emptyOf = (field: FieldDescriptor): unknown => {
  switch (field.kind) {
    case 'repeater': return []
    case 'relation': return field.many ? [] : null
    case 'group': return Object.fromEntries((field.fields ?? []).map(nested => [nested.name, emptyOf(nested as FieldDescriptor)]))
    case 'toggle': return false
    case 'text': case 'textarea': case 'slug': case 'email': case 'emails': case 'url': case 'richtext': return field.kind === 'emails' ? [] : ''
    default: return null
  }
}

/**
 * Clears a singleton's sample content through its own service: singletons cannot be trashed or purged (the entries
 * service refuses both for them), so the sample data is saved away empty and published, leaving the singleton bare.
 */
async function clearSingleton(ctx: ServiceContext, collection: CollectionConfig): Promise<void> {
  const data = Object.fromEntries(collection.fields.map(field => [field.name, emptyOf(field)]))
  const current = await getSingleton(ctx, collection.slug)
  const saved = await saveEntry(ctx, collection.slug, '1', { data, baseVersionId: current?.meta.latestVersionId ?? null })
  await publishEntry(ctx, collection.slug, '1', { versionId: saved.meta.latestVersionId ?? undefined })
}

/** One sample row's way out, through the module that owns the row: its collection's entries, the media library, or the entity's record service. */
async function removeRow(ctx: ServiceContext, row: { module: string, table: string, rowId: string }): Promise<void> {
  const collection = listCollections().find(candidate => tableName(candidate.slug) === row.table)
  // An entry goes to the trash (what deleting one does); a singleton cannot be trashed, so its sample content is cleared.
  if (collection) return collection.singleton ? clearSingleton(ctx, collection) : deleteEntry(ctx, collection.slug, row.rowId)
  if (row.module === 'media' && row.table === 'media') return deleteMedia(ctx, row.rowId)
  const exportEntry = entityExports().find(candidate => candidate.entity.module === row.module && getTableName(candidate.table) === row.table)
  if (exportEntry) return deleteEntityRecord(ctx, exportEntry.entity.module, exportEntry.entity.name, row.rowId)
  throw new Error(`A sample row names ${row.module}/${row.table}, which no module owns here`)
}

/**
 * Removes the sample content: every row `sample_items` lists, in one transaction — the entries last-imported first
 * (a later sample entry may refer to an earlier one, and a trashed entry no longer uses its media), then the entity
 * rows, the media last. A row whose row is gone already (the owner deleted it) only loses its mark. Audited as
 * `packages.remove-sample` with what was deleted; the deletion of each row is itself audited by its module's service,
 * and no other audit entry is touched. Returns what was removed.
 */
export async function removeSampleContent(ctx: ServiceContext): Promise<SampleRemoval> {
  assertCan(ctx.actor, 'packages.manage')
  return inTransaction(ctx, async (txCtx) => {
    const tx = db(txCtx)
    // The media last: a sample entry still using its image frees it when it goes to the trash first.
    const rows = await tx.select().from(sampleItems)
    const order = (row: { module: string, table: string }) => row.table === 'media' ? 2 : listCollections().some(candidate => tableName(candidate.slug) === row.table) ? 0 : 1
    let waiting = [...rows].sort((a, b) => order(a) - order(b))
    let removed = 0
    let alreadyGone = 0
    // A row another sample row still uses (an entry a later one refers to, an image an entry links) is refused with
    // CONFLICT: it goes in a later pass, once the one using it is gone; a pass with no progress gives up.
    for (let progress = true; progress && waiting.length;) {
      progress = false
      const still: typeof waiting = []
      let blocked: unknown = null
      for (const row of waiting) {
        try {
          await removeRow(txCtx, row)
          removed++
          progress = true
        } catch (error) {
          if (isShadeError(error) && error.code === 'NOT_FOUND') {
            alreadyGone++
            progress = true
          } else if (isShadeError(error) && error.code === 'CONFLICT') {
            blocked ??= error
            still.push(row)
            continue
          } else throw error
        }
        await tx.delete(sampleItems).where(eq(sampleItems.id, row.id))
      }
      if (still.length && !progress) throw blocked
      waiting = still
    }
    await recordAudit(withDb(ctx, tx), ctx, {
      action: 'packages.remove-sample',
      targetType: 'instance',
      summary: `Removed the sample content: ${removed} rows deleted${alreadyGone ? `, ${alreadyGone} already gone` : ''}`,
      meta: { removed, alreadyGone, flavours: [...new Set(rows.map(row => row.flavour))] }
    })
    return { removed, alreadyGone, flavours: [...new Set(rows.map(row => row.flavour))] }
  })
}
