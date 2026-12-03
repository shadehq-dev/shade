import { and, eq, lt, notInArray, sql } from 'drizzle-orm'
import { registerRetention } from '../../retention/server/index.ts'
import { listCollections } from '../shared/index.ts'
import { entryAiVersions } from './ai-versions.sql.ts'
import { column, resolveModel } from './model.ts'
import { keptVersionsQuery } from './waiting.ts'
import { own } from './data.ts'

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
      // What a core part or a plugin waits to publish (`waiting.ts`), in the same statement.
      const waiting = keptVersionsQuery(db, collection.slug)
      const notWaiting = waiting ? notInArray(sql`lower(${id}::text)`, waiting) : undefined
      deleted += (await db.delete(versions).where(and(lt(column(versions, 'version_created_at'), before), sql`${id} not in (${kept})`, notWaiting)).returning({ id })).length
      // The AI's mark of each version gone, this purge's or one deleted with its entry.
      await db.delete(entryAiVersions).where(and(eq(entryAiVersions.collection, collection.slug), sql`${entryAiVersions.versionId} not in (select ${id} from ${versions})`))
    }
    return deleted
  })
})
