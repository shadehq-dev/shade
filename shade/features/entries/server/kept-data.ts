import { and, eq, lt, notInArray, sql, type SQLWrapper } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { registerRetention } from '../../retention/server/index.ts'
import { listCollections } from '../shared/index.ts'
import { entryAiVersions } from './ai-versions.sql.ts'
import { entryImports } from './imports.sql.ts'
import { column, resolveModel } from './model.ts'

/*
 * How long old versions are kept (decision 0018). Registered by entries itself (cleanup step 5), so retention
 * never reads collections' tables.
 */

/**
 * The versions of a collection that something still waits to publish, lowercase: a query of one column, which the purge
 * runs inside its DELETE (one statement, so a version kept while it runs is seen).
 */
export type KeptVersions = (db: DbOrTx, collection: string) => SQLWrapper

let keptVersions: KeptVersions | null = null

/**
 * Publishing registers the versions its releases, schedules and reviews wait to publish (decision 0012): entries
 * cannot import publishing (it uses them), and the purge must leave those versions, however old.
 */
export function registerKeptVersions(kept: KeptVersions): void {
  keptVersions = kept
}

// Old versions of pages and entries (decision 19): a busy page keeps every autosave otherwise. Never the latest or the
// published version of an entry, nor one a release, schedule or review waits to publish, whatever their age; a version's own tables (repeaters, languages) go with it.
registerRetention({
  key: 'versions',
  label: 'retention.kinds.versions',
  help: 'retention.kinds.versionsHelp',
  defaultDays: 730,
  minDays: 30,
  purge: async (db, before) => {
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
      const notWaiting = keptVersions ? notInArray(sql`lower(${id}::text)`, keptVersions(db, collection.slug)) : undefined
      deleted += (await db.delete(versions).where(and(lt(column(versions, 'version_created_at'), before), sql`${id} not in (${kept})`, notWaiting)).returning({ id })).length
      // The AI's mark of each version gone, this purge's or one deleted with its entry.
      await db.delete(entryAiVersions).where(and(eq(entryAiVersions.collection, collection.slug), sql`${entryAiVersions.versionId} not in (select ${id} from ${versions})`))
    }
    return deleted
  }
})

// Imports of entries (decision 0005 point 15; Dimitri, 14 November 2026): a finished import, with the rows it skipped or
// could not save (what was in the file) and who started it, goes 30 days after it ended. One still running stays.
registerRetention({
  key: 'entry-imports',
  label: 'retention.kinds.entryImports',
  help: 'retention.kinds.entryImportsHelp',
  defaultDays: 30,
  minDays: 1,
  purge: async (db, before) => (await db.delete(entryImports).where(lt(entryImports.finishedAt, before)).returning({ id: entryImports.id })).length
})
