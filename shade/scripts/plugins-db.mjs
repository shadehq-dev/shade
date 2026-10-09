// Runs drizzle-kit for every plugin with tables (`plugins/<name>/drizzle.config.ts`), after core:
//   node scripts/plugins-db.mjs generate | migrate
// Each plugin keeps its own migrations folder and history table, so plugin and core migrations never mix.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'

const command = process.argv[2]
if (command !== 'generate' && command !== 'migrate') throw new Error('usage: plugins-db.mjs generate|migrate')
for (const name of readdirSync('plugins')) {
  const config = `plugins/${name}/drizzle.config.ts`
  if (!existsSync(config)) continue
  console.info(`[plugins] ${name}: drizzle-kit ${command}`)
  execFileSync('pnpm', ['exec', 'drizzle-kit', command, '--config', config], { stdio: 'inherit', shell: true })
}
