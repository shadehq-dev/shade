import { useShade } from '../app/instance'

/**
 * Starts the API with the server: parses the environment (exits on invalid configuration), runs migrations when
 * MIGRATE_ON_START is set, and on shutdown fires a pending deploy and closes the database pool.
 */
export default defineNitroPlugin((nitroApp) => {
  const shade = useShade()
  shade.ready.catch((error: unknown) => {
    console.error('[shade] start-up failed', error)
    process.exit(1)
  })
  console.info(`[shade] api role: ${shade.config.SHADE_API_ROLE}`)
  // TODO(10-commerce): on the admin role, start module jobs once the modules are loaded:
  //   startModuleJobs((await shade.runtime.modules()).jobs, () => <system ctx via 'cli'>)
  nitroApp.hooks.hook('close', () => shade.runtime.close())
})
