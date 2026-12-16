import { and, eq, lt, notInArray, sql } from 'drizzle-orm'
import { registerRetention } from '../../../../features/retention/server/index.ts'
import { listCollections } from '../shared/index.ts'
import { entryAiVersions } from './ai-versions.sql.ts'
import { column, resolveModel } from './model.ts'
import { keptVersionsQuery } from './waiting.ts'
import { own, db as contentDb } from './data.ts'
import { idColumn } from './entry-rows.ts'
import type { Row } from './mapping.ts'
import { loadData } from './mapping.ts'
import { collectPersonalRows } from './personal.ts'
import { registerPersonalData } from '../../../../features/privacy/server/index.ts'
import type { Vault } from '../../../../kernel/vault.ts'
import {
  eraseLocatedPersonalData,
  locatePersonalData,
  personalDataHash,
  registerPersonalDataPart,
  type PersonalDataRow
} from '../../../../kernel/personal-data/index.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'

/** The erasure of one entry's personal values, as `collections.ts` writes it. */
export type EntryErasure = (tx: DbOrTx, ctx: ServiceContext, slug: string, id: string, state: 'latest' | 'published', hashes: Set<string>, vault: Vault) => Promise<boolean>

// Handed in by `collections.ts`, which imports this file for the registrations below: importing collections back
// would be an import cycle.
let eraseEntry: EntryErasure | undefined

/** Sets the entry erasure the personal-data erase below calls. */
export function registerEntryErasure(erase: EntryErasure): void {
  eraseEntry = erase
}

/*
 * How long old versions are kept (decision 0017). Registered by entries itself (cleanup step 5), so retention
 * never reads collections' tables.
 */

// Old versions of pages and entries (decision 19): a busy page keeps every autosave otherwise. Never the latest or the
// published version of an entry, nor one something waits to publish (`waiting.ts`), whatever their age; a version's own tables (repeaters, languages) go with it.
registerRetention({
  key: 'versions',
  label: 'retention.kinds.versions',
  help: 'retention.kinds.versionsHelp',
  defaultDays: 730,
  minDays: 30,
  purge: own(async (db, before) => {
    let deleted = 0
    for (const collection of listCollections()) {
      const model = resolveModel(collection.slug)
      if (!model.versions) continue
      const versions = model.versions.table
      const main = model.main.table
      const id = column(versions, 'id')
      const latest = column(main, 'latest_version_id')
      const published = column(main, 'published_version_id')
      const kept = sql`select ${latest} from ${main} where ${latest} is not null union select ${published} from ${main} where ${published} is not null`
      // What a core part or a module waits to publish (`waiting.ts`), in the same statement.
      const waiting = keptVersionsQuery(db, collection.slug)
      const notWaiting = waiting ? notInArray(sql`lower(${id}::text)`, waiting) : undefined
      deleted += (await db.delete(versions).where(and(lt(column(versions, 'version_created_at'), before), sql`${id} not in (${kept})`, notWaiting)).returning({ id })).length
      // The AI's mark of each version gone, this purge's or one deleted with its entry.
      await db.delete(entryAiVersions).where(and(eq(entryAiVersions.collection, collection.slug), sql`${entryAiVersions.versionId} not in (select ${id} from ${versions})`))
    }
    return deleted
  })
})

/*
 * What entries keep about a person, in the fields marked `personal` (RS5g): found and erased through the
 * personal-data index — the keyed-hash rows the writes keep — so privacy's look-up and erasure read one lookup on
 * the index instead of a scan of every collection. Registered here (cleanup step 5), so privacy reads no
 * collections' tables.
 */

/** The collections' slugs, for telling an indexed row of a collection from one of a record entity's. */
const collectionSlugs = () => new Set(listCollections().map(config => config.slug))

/** The entry data of an indexed row's copy: the working copy, or the published version's. */
async function dataOfRow(tx: DbOrTx, row: PersonalDataRow): Promise<{ slug: string, data: Record<string, unknown> } | null> {
  const model = resolveModel(row.entity)
  const key = row.id
  if (row.state === 'latest') {
    const rows = await tx.select().from(model.main.table).where(eq(idColumn(model), key as never)) as Row[]
    if (!rows[0]) return null
    const [data] = await loadData(tx, model.main, model.fields, rows)
    return data ? { slug: row.entity, data } : null
  }
  if (!model.versions) return null
  const main = await tx.select().from(model.main.table).where(eq(idColumn(model), key as never)) as Row[]
  const versionId = main[0]?.publishedVersionId as string | null
  if (!main[0] || !versionId) return null
  const versionRows = await tx.select().from(model.versions.table)
    .where(and(eq(column(model.versions.table, 'id'), versionId), eq(column(model.versions.table, 'parent_id'), key as never))) as Row[]
  if (!versionRows[0]) return null
  const [snapshot] = await loadData(tx, model.versions, model.fields, versionRows)
  return snapshot ? { slug: row.entity, data: snapshot } : null
}

// Entries answer the personal-data index for every collection: the located rows as the values they hold, and the
// erase that scrubs those values in the located copies (the write rewrites the index in the same transaction).
registerPersonalDataPart('entries', {
  find: async (ctx, vault, rows) => {
    const slugs = collectionSlugs()
    const mine = rows.filter(row => slugs.has(row.entity))
    if (!mine.length) return []
    const hashes = new Set(mine.map(row => row.hash))
    const tx = contentDb(ctx)
    const records: { collection: string, id: string, state: string, fieldPath: string, kind: string, value: string }[] = []
    for (const row of mine) {
      const found = await dataOfRow(tx, row)
      if (!found) continue
      const model = resolveModel(found.slug)
      for (const input of collectPersonalRows(model.fields, found.data)) {
        if (hashes.has(personalDataHash(vault, input.kind, input.value))) {
          records.push({ collection: found.slug, id: row.id, state: row.state, fieldPath: input.fieldPath, kind: input.kind, value: input.value })
        }
      }
    }
    return records
  },
  erase: async (ctx, vault, rows) => {
    const slugs = collectionSlugs()
    const mine = rows.filter(row => slugs.has(row.entity))
    if (!mine.length) return 0
    let erased = 0
    // One entry's copies are scrubbed together: every state it holds the value in.
    const byEntry = new Map<string, PersonalDataRow[]>()
    for (const row of mine) {
      const group = byEntry.get(`${row.entity}/${row.id}`) ?? []
      group.push(row)
      byEntry.set(`${row.entity}/${row.id}`, group)
    }
    for (const group of byEntry.values()) {
      const hashes = new Set(group.map(row => row.hash))
      // The collections' tables are read and written through entries' own handle, on the caller's transaction.
      const tx = contentDb(ctx)
      for (const row of group) {
        if (eraseEntry && await eraseEntry(tx, ctx as ServiceContext, row.entity, row.id, row.state, hashes, vault)) erased++
      }
    }
    return erased
  }
})

// Privacy's source for the declared fields: the look-up and the erase read the personal-data index (one lookup on
// the hashed address), not a scan; take-my-data reads the same through `findPersonalData`'s collect.
registerPersonalData({
  key: 'entries',
  label: 'privacy.kinds.entries',
  find: async (ctx, email) => {
    if (!ctx.vault) return []
    return await locatePersonalData(ctx, ctx.vault, 'address', email)
  },
  erase: async (ctx, email) => {
    if (!ctx.vault) return 0
    const erased = await eraseLocatedPersonalData(ctx, ctx.vault, 'address', email)
    return Object.values(erased).reduce((sum, count) => sum + count, 0)
  }
})
