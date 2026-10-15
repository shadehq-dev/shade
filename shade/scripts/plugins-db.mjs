// Runs drizzle-kit for every plugin with tables (`plugins/<name>/drizzle.config.ts`), after core:
//   node scripts/plugins-db.mjs generate | migrate
// Each plugin keeps its own migrations folder and history table, so plugin and core migrations never mix.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const command = process.argv[2]
if (command !== 'generate' && command !== 'migrate') throw new Error('usage: plugins-db.mjs generate|migrate')

// drizzle-kit's own bin script, run with this Node: no shell (and no `.cmd` shim on Windows), arguments as given.
const kit = dirname(createRequire(import.meta.url).resolve('drizzle-kit'))
const { bin } = JSON.parse(readFileSync(join(kit, 'package.json'), 'utf8'))
const drizzleKit = join(kit, typeof bin === 'string' ? bin : bin['drizzle-kit'])

for (const name of readdirSync('plugins')) {
  const config = `plugins/${name}/drizzle.config.ts`
  if (!existsSync(config)) continue
  console.info(`[plugins] ${name}: drizzle-kit ${command}`)
  execFileSync(process.execPath, [drizzleKit, command, '--config', config], { stdio: 'inherit' })
}
