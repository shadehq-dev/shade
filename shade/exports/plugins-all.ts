/*
 * `@shadestack/core/plugins`: the plugin loader, switch and catalog (kernel/plugins), with every feature's manifest part
 * loaded first (manifest-parts.ts), and the parts of features the API reads per plugin.
 */
import './manifest-parts.ts'
import { getTableName, is } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import { registerCoreTables } from '../kernel/plugins/loader.ts'
import * as tables from './tables-all.ts'

// A plugin's tables never reach into core's (`validatePlugin`).
registerCoreTables(Object.values(tables).filter(table => is(table, PgTable)).map(table => getTableName(table as PgTable)))

export * from '../kernel/plugins/index.ts'
// Which core features are on (decision 0004 point 20.5): the API's route guards and followers read it.
export * from '../kernel/features.ts'
export * from '../kernel/maintenance.ts'
export * from '../kernel/tar.ts'
export { activeMcpTools, type PluginMcpTool } from '../features/ai/server/mcp/manifest.ts'
