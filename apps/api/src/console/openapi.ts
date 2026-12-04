import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { loadConfig } from '../config.ts'
import { apiDocument } from '../http/openapi.ts'

/**
 * The OpenAPI document of the versioned API, core's routes only (no modules), as the docs site publishes it:
 *   pnpm openapi:export [file]        writes the file, or prints the document without one
 * An instance serves its own at `/api/v1/openapi.json`, with the routes of the modules it has switched on.
 */
export function openApiJson(): string {
  // Only so the config loads: the document names no address, database or secret.
  const config = loadConfig({
    DATABASE_URL: 'postgres://export:export@127.0.0.1:1/export',
    APP_SECRET: 'x'.repeat(32),
    REDIS_URL: 'redis://:export@127.0.0.1:1'
  })
  return `${JSON.stringify(apiDocument(config), null, 2)}\n`
}

export function main(argv: readonly string[]): void {
  const [file] = argv
  const json = openApiJson()
  if (file) {
    writeFileSync(file, json)
    console.info(`OpenAPI document written to ${file}.`)
  } else {
    process.stdout.write(json)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2))
