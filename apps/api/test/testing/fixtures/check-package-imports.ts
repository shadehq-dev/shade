/*
 * Run by package-imports.test.ts in its own Node process (module hooks don't run inside vitest):
 *   node check-package-imports.ts <packages folder> [--no-hooks]
 * Imports <folder>/notes/module.mjs, a stand-in for a server package, and prints whether its imports of the
 * shared modules are the API's own objects.
 */
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { assertCan } from '@shadestack/module-sdk/server'
import { defineCollection } from '@shadestack/module-sdk/shared'
import { sql } from 'drizzle-orm'
import { pgTable } from 'drizzle-orm/pg-core'
import * as z from 'zod'
import { registerPackageImports } from '../../../src/installed/package-imports.ts'

const [folder, flag] = process.argv.slice(2)
if (flag !== '--no-hooks') registerPackageImports([folder!])
try {
  const plugin = (await import(pathToFileURL(join(folder!, 'notes', 'module.mjs')).href)).default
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
