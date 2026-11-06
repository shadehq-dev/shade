/*
 * Run by plugin-modules.test.ts in its own Node process (module hooks don't run inside vitest):
 *   node --import tsx check-test-entries.ts <packages folder> [--no-hooks]
 * Imports <folder>/helper/plugin.mjs, a stand-in for a server package that imports the SDK's testing entry by a
 * name put together at run time, and prints what it loaded or the error.
 */
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { registerPluginModules } from '../../../src/plugins/plugin-modules'

const [folder, flag] = process.argv.slice(2)
if (flag !== '--no-hooks') registerPluginModules([folder!])
try {
  console.log(JSON.stringify((await import(pathToFileURL(join(folder!, 'helper', 'plugin.mjs')).href)).default))
} catch (error) {
  console.log(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
}
