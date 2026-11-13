import { sql, type SQL } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { entryAiVersions } from './ai-versions.sql.ts'

/** True where `versionId` (a column of the collection's versions table) is a version an AI account wrote. */
export function writtenByAi(collection: string, versionId: AnyPgColumn): SQL {
  return sql`${versionId} in (select ${entryAiVersions.versionId} from ${entryAiVersions} where ${entryAiVersions.collection} = ${collection})`
}
