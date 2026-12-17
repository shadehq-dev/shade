/**
 * Seals everything SHADE keeps sealed with APP_SECRET again with the current one (decision 0007 point 12): the step
 * after a new APP_SECRET, so the old one can leave APP_SECRET_PREVIOUS.
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/rotate-secrets.mjs`), with
 * the API's own environment, the new APP_SECRET and the old one in APP_SECRET_PREVIOUS:
 *   node console/rotate-secrets.mjs [--batch-size <n>]
 *
 * It seals again, in batches, modules' secret settings, providers' secrets, webhook signing secrets and the team's
 * two-factor secrets, then runs each trusted module's `onSecretsRotated` for what it keeps in its own tables. It acts as
 * the system (`system: rotate-secrets` in the audit log), can run while the instance serves, and can run again: what is
 * sealed with the current key is left alone.
 *
 * Exit code: 0 everything is sealed with APP_SECRET (APP_SECRET_PREVIOUS can go; the run is recorded as finished with
 * it, which the admin's status shows); 2 something is left (a value no key
 * opens, or a module that failed: keep APP_SECRET_PREVIOUS and see the lines above); 1 refused or failed.
 */
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createDb } from '@shadestack/core/db'
import { loadModules, type AnyModule } from '@shadestack/core/installed'
import { createVault, log, registerServicePortsFor, rotateSecrets, RESEAL_BATCH_SIZE, systemContext, trace, type RotateSecretsResult, type ServiceContext } from '@shadestack/core/services'
import { loadConfig, type Config } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'
import { loadInstalledAndDevModules } from '../bootstrap/module-loading.ts'

const USAGE = 'usage: rotate-secrets [--batch-size <n>]'

export interface RotateSecretsDeps {
  /** Seals everything again with the current key, `batchSize` rows at a time. */
  rotate: (batchSize: number) => Promise<RotateSecretsResult>
  out: (line: string) => void
}

const STORES: Record<keyof RotateSecretsResult['stores'], string> = {
  moduleSettings: 'Modules\' secret settings',
  providers: 'Providers\' secrets (email, accounts…)',
  webhooks: 'Webhook signing secrets',
  channels: 'Channels\' addresses and tokens',
  twoFactor: 'Team members\' two-factor secrets',
  oauthTokens: 'Modules\' OAuth2 tokens'
}

/** Runs the command; returns the exit code. */
export async function runRotateSecrets(argv: string[], deps: RotateSecretsDeps): Promise<number> {
  let batchSize = RESEAL_BATCH_SIZE
  try {
    const parsed = parseArgs({ args: argv, options: { 'batch-size': { type: 'string' } }, allowPositionals: false, strict: true })
    if (parsed.values['batch-size'] !== undefined) {
      batchSize = Number(parsed.values['batch-size'])
      if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 10_000) throw new Error('batch size')
    }
  } catch {
    deps.out(USAGE)
    return 1
  }
  const result = await deps.rotate(batchSize)
  deps.out(`Current key: ${result.keyId}.`)
  let left = 0
  for (const [store, label] of Object.entries(STORES) as [keyof RotateSecretsResult['stores'], string][]) {
    const count = result.stores[store]
    left += count.unreadable + count.skipped
    deps.out(`${label}: ${count.resealed} sealed again${count.unreadable ? `, ${count.unreadable} no key opens (to be entered again)` : ''}${count.skipped ? `, ${count.skipped} changed meanwhile (run again)` : ''}.`)
  }
  for (const entry of result.plugins) {
    if (entry.error === null) {
      deps.out(`The ${entry.plugin} plugin: ${entry.resealed} sealed again.`)
    } else {
      left++
      deps.out(`The ${entry.plugin} plugin failed: ${entry.error}`)
    }
  }
  if (left || !result.complete) {
    deps.out('Not everything is sealed with APP_SECRET yet: keep APP_SECRET_PREVIOUS, fix what is said above, and run this again.')
    return 2
  }
  deps.out('Everything is sealed with APP_SECRET. Remove APP_SECRET_PREVIOUS from every container\'s environment and restart them; keep the old secret with the backups made before today.')
  return 0
}

/** The trusted modules this instance would start, loaded without migrating, for their `onSecretsRotated`. */
async function trustedModules(config: Config, db: ReturnType<typeof createDb>): Promise<readonly AnyModule[]> {
  const { list, dirs } = await loadInstalledAndDevModules(config, db, async (report) => {
    log.warn(`left out: ${report.source}`)
  })
  return (await loadModules(list, { db, migrate: false, moduleDirs: dirs })).plugins
}

async function main(argv: string[]): Promise<number> {
  loadEnvFiles()
  const config = loadConfig()
  if (!config.APP_SECRET_PREVIOUS.length) {
    console.log('APP_SECRET_PREVIOUS is not set: values sealed with an earlier APP_SECRET cannot be opened. Nothing else changes; sealing what is there again anyway.')
  }
  const db = createDb(config.DATABASE_URL, { max: 1 })
  const vault = createVault(config.APP_SECRET, 'shade:plugin-settings', config.APP_SECRET_PREVIOUS)
  // RS10f: the service ports are registered with the kernel, not fields of the context; unavailable ones refuse on use.
  const unavailablePort = <T>(message: string): T => new Proxy({} as object, {
    get: () => () => {
      throw new Error(message)
    }
  }) as T
  const base: ServiceContext = registerServicePortsFor({
    db,
    actor: null,
    via: 'cli',
    log,
    trace,
    vault
  }, {
    files: unavailablePort('Storage is not available in rotate-secrets'),
    rebuild: unavailablePort('Rebuild is not available in rotate-secrets')
  })
  const ctx = systemContext(base, 'rotate-secrets')
  try {
    const plugins = await trustedModules(config, db)
    return await runRotateSecrets(argv, {
      rotate: batchSize => rotateSecrets(ctx, { keys: { current: config.APP_SECRET, previous: config.APP_SECRET_PREVIOUS }, plugins, batchSize }),
      out: line => console.log(line)
    })
  } finally {
    await db.$client.end()
  }
}

// Run only when executed directly (the source or the bundled console/rotate-secrets.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}
