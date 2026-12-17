/*
 * `@shadestack/core/installed`: the module loader, switch and catalog (kernel/modules), with every feature's manifest part
 * loaded first (manifest-parts.ts), and the parts of features the API reads per module.
 */
import './manifest-parts.ts'
import { getTableName, is } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import { secretColumnsIn, type SecretColumn } from '../kernel/db/columns.ts'
import { registerCoreTables } from '../kernel/modules/loader.ts'
import * as tables from './tables-all.ts'

// A module's tables never reach into core's (`validateModule`).
registerCoreTables(Object.values(tables).filter(table => is(table, PgTable)).map(table => getTableName(table as PgTable)))

/** The columns core's tables mark secret (`markSecret`), for the console's `schema --secrets`. */
export const coreSecretColumns = (): SecretColumn[] => secretColumnsIn(Object.values(tables))

export * from '../kernel/modules/index.ts'
// The data sources' registry lives in the content module since RS9d.
export { moduleContentSources } from '../modules/content/entries/server/index.ts'
// Which core features are on (decision 0003 point 20.5): the API's route guards and followers read it.
export * from '../kernel/module-switch.ts'
export * from '../kernel/maintenance.ts'
export * from '../kernel/tar.ts'
export { activeMcpTools, type ModuleMcpTool } from '../modules/ai/ai/server/index.ts'
