/**
 * Switches maintenance mode on or off from the command line (decision 0002 point 16.4): the way back when the admin cannot
 * be reached.
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/maintenance.mjs`):
 *   node console/maintenance.mjs on [--message <text>]   closes the instance to everyone but admins
 *   node console/maintenance.mjs off                     opens it again
 *
 * It writes the same row as the admin's switch, as the system (`system: maintenance` in the audit log), and announces it
 * on the `maintenance` channel when REDIS_URL is set; every container also reads it again within 5 seconds. It needs
 * only DATABASE_URL (and REDIS_URL to announce). A container started with `SHADE_MAINTENANCE=true` stays in maintenance
 * whatever this says, until it is started again without it.
 *
 * Exit code: 0 done (or nothing to change), 1 refused or failed.
 */
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createDb } from '@shadestack/core/db'
import { isShadeError, log, noopHooks, switchMaintenanceAsSystem, systemContext, trace, type ServiceContext } from '@shadestack/core/services'
import { readDatabaseUrl, readRedisUrl } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'
import { createRedisPorts } from '../redis/driver.ts'

const USAGE = 'usage: maintenance on [--message <text>] | off'

export interface MaintenanceDeps {
  /** Writes the switch as the system; resolves to whether anything changed. */
  switch: (on: boolean, message: string | null) => Promise<boolean>
  out: (line: string) => void
}

/** Runs the command; returns the exit code. */
export async function runMaintenance(argv: string[], deps: MaintenanceDeps): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({ args: argv, options: { message: { type: 'string' } }, allowPositionals: true, strict: true })
  } catch {
    deps.out(USAGE)
    return 1
  }
  const [command, ...extra] = parsed.positionals
  if (extra.length || (command !== 'on' && command !== 'off') || (command === 'off' && parsed.values.message !== undefined)) {
    deps.out(USAGE)
    return 1
  }
  const on = command === 'on'
  try {
    const changed = await deps.switch(on, parsed.values.message ?? null)
    if (!changed) deps.out(`Maintenance mode was already ${on ? 'on with that message' : 'off'}. Nothing was changed.`)
    else if (on) deps.out('Maintenance mode is on: visitors get 503 and only admins work in the admin. Switch it off with: node console/maintenance.mjs off')
    else deps.out('Maintenance mode is off: the instance serves everyone again.')
    return 0
  } catch (error) {
    if (!isShadeError(error)) throw error
    deps.out(`${error.code}: ${error.message}`)
    for (const issue of error.issues ?? []) deps.out(`  ${issue.message}`)
    return 1
  }
}

async function main(argv: string[]): Promise<number> {
  loadEnvFiles()
  const url = readDatabaseUrl()
  if (!url) {
    console.error('DATABASE_URL is not set (see .env.example)')
    return 1
  }
  const db = createDb(url, { max: 1 })
  const redisUrl = readRedisUrl()
  // Only to announce: without Redis the containers read the change within 5 seconds anyway.
  const redis = redisUrl ? createRedisPorts(redisUrl, { name: 'shade-console' }) : null
  const base: ServiceContext = {
    db,
    actor: null,
    via: 'cli',
    get files(): never {
      throw new Error('Storage is not available in the console')
    },
    get rebuild(): never {
      throw new Error('Rebuild is not available in the console')
    },
    hooks: noopHooks,
    log,
    trace,
    ...(redis ? { messages: redis.ports.messages } : {})
  }
  const ctx = systemContext(base, 'maintenance')
  try {
    return await runMaintenance(argv, {
      switch: (on, message) => switchMaintenanceAsSystem(ctx, on, message),
      out: line => console.log(line)
    })
  } finally {
    await redis?.close()
    await db.$client.end()
  }
}

// Run only when executed directly (the source or the bundled console/maintenance.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}
