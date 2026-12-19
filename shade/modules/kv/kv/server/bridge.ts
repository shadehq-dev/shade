import { registerKvBridge } from '../../../packages/packages/server/index.ts'
import { readDashKvValue, writeDashKvValue } from './admin-values.ts'
import { kvRowsOf, moduleKv } from './kv.ts'

/*
 * kv's bridge to the module manager (RS9g's inversion of the `packages -> kv` pair): the always-on packages module
 * answers sandbox packages' `kv.*` calls, reads a removed module's keys and keeps the admin pages' values, and imports
 * no switched module — kv registers what it gives here at load, through the packages module's front door.
 */
registerKvBridge('kv', {
  rowsOf: (ctx, plugin) => kvRowsOf(ctx, plugin),
  moduleKv: ctx => moduleKv(ctx),
  readDashValue: (ctx, plugin, key) => readDashKvValue(ctx, plugin, key),
  writeDashValue: (ctx, plugin, key, value, baseUpdatedAt) => writeDashKvValue(ctx, plugin, key, value, baseUpdatedAt)
})
