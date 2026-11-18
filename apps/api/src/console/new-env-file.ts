/**
 * Writes a new env file for a self-hosted SHADE (SHADE_ENV_FILE; shade-docs:
 * content/1.getting-started/3.self-hosting.md): the variables to fill in, with a freshly generated APP_SECRET,
 * readable by its owner only.
 *
 * Usage (on the server, in the production container: `node console/new-env-file.mjs …`):
 *   pnpm env:new /etc/shade/shade.env --url https://admin.example.com
 *
 * Refuses to overwrite a file (a new APP_SECRET would sign everyone out and make stored secrets unreadable).
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { envFileText } from '../env-file.ts'

const USAGE = 'usage: new-env-file <path> [--url https://admin.example.com]'

/** Writes the file; refuses an existing one. Returns what to tell the user. */
export function writeEnvFile(path: string, apiUrl: string): string {
  const file = resolve(path)
  if (existsSync(file)) throw new Error(`${file} exists already: SHADE never overwrites an env file (a new APP_SECRET would make stored secrets unreadable)`)
  mkdirSync(dirname(file), { recursive: true })
  // Readable by its owner only (on Linux and macOS; on Windows its folder's access rules apply).
  writeFileSync(file, envFileText(apiUrl), { mode: 0o600, flag: 'wx' })
  return file
}

export function main(argv: string[]): number {
  let path: string | undefined
  let url: string
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { url: { type: 'string' } } })
    path = positionals[0]
    url = (values.url ?? 'https://admin.example.com').replace(/\/+$/, '')
    if (!path) throw new Error(USAGE)
  } catch (error) {
    console.error((error as Error).message)
    return 1
  }
  try {
    const file = writeEnvFile(path, url)
    console.info(`Wrote ${file} (readable by you only), with a new APP_SECRET.`)
    console.info('Fill in DATABASE_URL and REDIS_URL (and check SHADE_API_URL), then start SHADE with SHADE_ENV_FILE pointing at it.')
    return 0
  } catch (error) {
    console.error((error as Error).message)
    return 1
  }
}

// Run only when executed directly (the source or the bundled console/new-env-file.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2))
}
