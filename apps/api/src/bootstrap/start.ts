import { runMigrations } from '@shadecms/shade/db'
import { registerContentModel } from './content'
import type { Runtime } from './runtime'

/**
 * Start-up, before the first request is served: core migrations (admin role, MIGRATE_ON_START), then the plugins
 * (their own migrations, permissions, blocks, routes), then the content model, which may use plugin blocks.
 * Plugin jobs start last, on the admin role.
 */
export async function start(runtime: Runtime): Promise<void> {
  const { config } = runtime
  if (config.MIGRATE_ON_START && config.serveAdmin) {
    console.info(`[shade] applying migrations from ${config.MIGRATIONS_DIR}`)
    await runMigrations(runtime.db, config.MIGRATIONS_DIR)
  }
  await runtime.plugins()
  registerContentModel()
  await runtime.startJobs()
}
