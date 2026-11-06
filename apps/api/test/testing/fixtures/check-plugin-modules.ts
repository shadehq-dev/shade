/*
 * Run by plugin-modules.test.ts in its own Node process (module hooks don't run inside vitest):
 *   node --import tsx check-plugin-modules.ts <packages folder> [--no-hooks]
 * Imports <folder>/notes/plugin.mjs, a stand-in for a server package, and prints whether its imports of the
 * shared modules are the API's own objects.
 */
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { assertCan } from '@shadestack/plugin-sdk/server'
import { defineCollection } from '@shadestack/plugin-sdk/shared'
import { sql } from 'drizzle-orm'
import { pgTable } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { registerPluginModules } from '../../../src/plugins/plugin-modules'

const [folder, flag] = process.argv.slice(2)
if (flag !== '--no-hooks') registerPluginModules([folder!])
try {
  const plugin = (await import(pathToFileURL(join(folder!, 'notes', 'plugin.mjs')).href)).default
  console.log(JSON.stringify({
    sdkServer: plugin.assertCan === assertCan,
    sdkShared: plugin.defineCollection === defineCollection,
    zod: plugin.object === z.object,
    drizzle: plugin.sql === sql,
    pgCore: plugin.pgTable === pgTable
  }))
} catch (error) {
  console.log(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
}
