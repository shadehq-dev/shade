import {
  adminFrameOrigins,
  capabilityActive,
  createDeployTrigger,
  createPreviewTokens,
  createWorkerChecks,
  createEditorAuth,
  follow,
  frontendOrigins,
  createLocalStorage,
  createVisitorAuth,
  sendVisitorMail,
  createS3Storage,
  createVault,
  refreshPluginSwitch,
  loadCustomRoles,
  limitPasswordHashing,
  pluginPackagesForStart,
  listUntrustedPluginRows,
  stopUntrustedPlugin,
  untrustedPluginOf,
  untrustedPluginsVersion,
  untrustedSwitchState,
  RETENTION_JOB,
  alertsJob,
  EMAIL_RETRY_JOB,
  noopHooks,
  recordError,
  type ErrorReport,
  type ServiceContext,
  MEDIA_ORPHANS_JOB,
  schedulesJob,
  readSiteSettings,
  settleFormDeliveries,
  type CoordinationClock,
  type DeployTrigger,
  type Follower,
  type RereadCause,
  type EditorAuth,
  type HookRunner,
  type PreviewTokens,
  type WorkerChecks,
  type LoadedPluginPackage,
  type StorageDriver,
  SYSTEM_ACTOR_ID,
  type Vault,
  type VisitorAuth
} from '@shadestack/core/services'
import { createDb, type Database } from '@shadestack/core/db'
import { installedPlugins, isPluginOn, loadDevPlugins, loadPlugins, setUntrustedPlugins, startSchedules, trustOf, withDevPlugins, withRequirementsMet, type LoadedPlugins, type PluginTrust, type ShadePlugin } from '@shadestack/core/plugins'
import type { PluginPackageLeftOut } from '@shadestack/core/schema'
import type { Config } from '../config'
import { SandboxHost, slowReloadWarning } from '../sandbox/host'
import { importPluginPackages, pluginDeprecationWarnings, unpackPluginPackages } from '../plugin-packages'
import { registerPluginModules } from '../plugin-modules'
import { baseContext } from '../http/context'
import { createRedisPorts, type RedisPorts } from '../redis/driver'
import { hookFailures, jobFailures, sandboxCrashes, type ReportError } from './capture'

/** What asked for a reload of the untrusted plugins, and how long its own steps before it took (in milliseconds). */
export interface ReloadCause {
  action: string
  steps?: Record<string, number>
}

/**
 * Process-wide services, created once in server.ts and shared by every request.
 * Expensive or not-yet-implemented pieces are created lazily so the server can start (and serve
 * health checks) before every stub is implemented.
 */
export interface Runtime {
  config: Config
  db: Database
  readonly storage: StorageDriver
  /** Better Auth for editors (sessions, passwords), created on first use. */
  readonly auth: EditorAuth
  /** Better Auth for visitors (decision 0006): a separate instance, served on the public role. Created on first use. */
  readonly visitorAuth: VisitorAuth
  readonly deploy: DeployTrigger
  /** Encrypts stored secrets (plugin settings), keyed from APP_SECRET. */
  readonly vault: Vault
  /**
   * Loads every plugin of the catalog on first call (see loadPlugins) and reads which are on; start-up calls it
   * before serving. Afterwards a switch made by another process (the public role, a second replica) is followed
   * through messages (`follow`).
   */
  plugins(): Promise<LoadedPlugins>
  /** The server packages this process loaded at start: name → version (decision 0007). */
  loadedPackages(): Readonly<Record<string, string>>
  /** The same packages with their manifests and files: their admin screens and site parts (roadmap 15.3). */
  installedPackages(): readonly LoadedPluginPackage[]
  /** The server packages this process left out at start: name → the version and why (decisions 0007, 0011). */
  leftOutPackages(): Readonly<Record<string, PluginPackageLeftOut>>
  /**
   * The trusted plugins this process runs, by name → their trust as `trustOf` worked it out at start (decision 0007):
   * signed server packages and development folders. The Plugins page's badges.
   */
  pluginTrust(): Readonly<Record<string, PluginTrust>>
  /**
   * Re-reads the untrusted plugins and which plugins are on, and brings the sandbox in line (decision 0007). Runs at
   * start, right after an admin installs, removes or switches one, when another container announces such a change
   * (the `plugins` and `sandbox` messages) and every 60 seconds (`follow`). `cause` names what asked for it (and the
   * time its own steps took) in the warning logged when it is slow.
   */
  reloadUntrustedPlugins(cause?: ReloadCause): Promise<void>
  /**
   * Follows the changes other containers make to what this one keeps in memory (decision 0003 point 3; plugin
   * platform design §4.7), instead of polling: the `plugins` and `sandbox` messages reload the switch and the sandbox,
   * `roles` the custom roles, `site` (and `plugins`) the Site URL, the frontends' origins and the admin's frames. Each
   * is also re-read every 60 seconds, in case a message was lost, and at once after Redis comes back; the untrusted
   * plugins' switch and versions are compared every 5 seconds (`UNTRUSTED_SWITCH_REREAD_MS`, decision 0007), so a
   * sandbox stop or switch never waits a minute for a lost message. Start-up calls it
   * once the plugins are loaded; `close()` stops it. Settles once subscribed.
   */
  follow(): Promise<void>
  /** Starts core's jobs and the plugins' schedules (admin role only). Stopped by `close()`. */
  startJobs(): Promise<void>
  /**
   * The site's origin, from the Site URL setting: the one place for the site's address (decision 0017). Visitor
   * routes allow it (CORS), visitor sign-in trusts it, the admin frames its /preview. Kept in memory and read again
   * when a container announces a change (the `site` message) and every 60 seconds (`follow`).
   */
  siteOrigin(): Promise<string>
  /** The other frontends' origins (decision 0017), which visitor routes allow too (CORS); kept like `siteOrigin`. */
  frontendOrigins(): Promise<string[]>
  /**
   * The origins plugins' admin screens frame (decision 0013: the website plugin's Preview address), for the admin's
   * Content-Security-Policy; kept like `siteOrigin`, and read again when a plugin is switched (`plugins`).
   */
  adminFrames(): Promise<string[]>
  /**
   * The instance's Redis (decision 0003): the five ports for work in flight (leases, queue, messages, counters, cache)
   * on every request's context, its health and its connections. Made on first use; start-up checks that it answers.
   * Messages replace polling (`follow`); the worker takes leases and rate limits move to counters in their own pull
   * requests (plugin platform design §7.1).
   */
  readonly redis: RedisPorts
  /** Signs and reads preview tokens with APP_SECRET (decision 0013): every request's context has it. */
  readonly previews: PreviewTokens
  /** The accessibility check's worker thread (decision 0013), when the server knows its worker script. */
  readonly checks?: WorkerChecks
  /** Hook runner that waits for the plugins to load. */
  hooks: HookRunner
  /**
   * Records an error in the error log (decision 0019); the capture point logs it to the console itself. Never throws.
   * `hooks: false` while the plugins load: the `onErrorReported` hook waits for them, so it would wait for itself.
   */
  reportError(report: ErrorReport, options?: { hooks?: boolean }): Promise<void>
  /** Flushes pending work and closes connections (graceful shutdown). */
  close(): Promise<void>
}

export interface RuntimeOptions {
  /**
   * The accessibility check's worker script (`dist/accessibility-worker.mjs`, or `src/accessibility-worker.ts` under
   * tsx), from server.ts. Without it (tests) checks run in the calling thread.
   */
  accessibilityWorker?: URL
  /** The ports for work in flight, instead of a Redis at REDIS_URL (tests: the memory ports). */
  redis?: RedisPorts
  /** The clock of the 60-second safety re-reads (`follow`; tests: `manualClock`). */
  clock?: CoordinationClock
}

export function createRuntime(config: Config, options: RuntimeOptions = {}): Runtime {
  const { db, close: closeDb } = createDbWithClose(config)
  // A password hash takes about 128 MiB: only so many at once in this process (crypto.ts).
  limitPasswordHashing(config.PASSWORD_HASH_CONCURRENCY)
  let storage: StorageDriver | undefined
  let auth: EditorAuth | undefined
  let visitorAuth: VisitorAuth | undefined
  let deploy: DeployTrigger | undefined
  let redis: RedisPorts | undefined
  let plugins: Promise<LoadedPlugins> | undefined
  let stopJobs: (() => void) | undefined
  let followers: Follower[] | undefined
  let loadedPackages: Record<string, string> = {}
  let installedPackages: LoadedPluginPackage[] = []
  let leftOutPackages: Record<string, PluginPackageLeftOut> = {}
  let pluginTrust: Record<string, PluginTrust> = {}

  async function loadInstalledAndDevPlugins(): Promise<{ list: ShadePlugin[], dirs: Record<string, string> }> {
    const { packages, skipped, trust } = await pluginPackagesForStart(db, config.trustedPluginKeys)
    for (const { name, detail } of skipped) {
      console.warn(`[plugins] not loading the ${name} package: ${detail}`)
      await runtime.reportError({ source: `plugin:${name}`, plugin: name, error: loadFailure(`The ${name} package was not loaded: ${detail}`) }, { hooks: false })
    }
    registerPluginModules([config.PLUGIN_PACKAGES_DIR])
    const unpacked = unpackPluginPackages(packages, config.PLUGIN_PACKAGES_DIR)
    const { loaded: installed, refused } = await importPluginPackages(unpacked)
    for (const { name, detail } of refused) {
      console.warn(`[plugins] not loading the ${name} package: ${detail}`)
      await runtime.reportError({ source: `plugin:${name}`, plugin: name, error: loadFailure(`The ${name} package was not loaded: ${detail}`) }, { hooks: false })
    }
    const dev = await loadDevPlugins(config.devPlugins)
    for (const { plugin, dir } of dev) console.info(`[plugins] development: ${plugin.name} ${plugin.version} from ${dir}`)
    const withDev = withDevPlugins(installed.map(({ plugin }) => plugin), dev)
    // A plugin whose required plugins are missing, of another version, left out themselves or in a cycle is left out
    // too (decision 0009), so the rest still start; the loader would refuse the whole set.
    const met = withRequirementsMet(withDev.plugins)
    const unmet: ({ name: string } & PluginPackageLeftOut)[] = []
    for (const { plugin, problem } of met.leftOut) {
      console.warn(`[plugins] not loading ${plugin.name}: ${problem}`)
      await runtime.reportError({ source: `plugin:${plugin.name}`, plugin: plugin.name, error: loadFailure(`The ${plugin.name} plugin was not loaded: ${problem}`) }, { hooks: false })
      unmet.push({ name: plugin.name, version: plugin.version, reason: 'requires', detail: problem })
    }
    const running = installed.filter(({ plugin }) => !unmet.some(entry => entry.name === plugin.name))
    // The Plugins screen says why (listPluginPackages).
    leftOutPackages = Object.fromEntries([...skipped, ...refused, ...unmet].map(({ name, ...why }) => [name, why]))
    installedPackages = running.map(({ plugin, pkg }) => ({ plugin, pkg }))
    for (const { plugin } of running) console.info(`[plugins] installed package: ${plugin.name} ${plugin.version}`)
    loadedPackages = Object.fromEntries(running.map(({ plugin }) => [plugin.name, plugin.version]))
    // Deprecated names of the SDK they use (decision 0009): they still work; the log names the plugin to move.
    const devLoaded = dev.filter(({ plugin }) => met.plugins.includes(plugin))
    // Their trust, as worked out at this start (decision 0007): a folder replaces a package of the same name. Approvals
    // wait for the approval flow (plugin platform design §7.1, pull request 11).
    pluginTrust = {
      ...Object.fromEntries(running.flatMap(({ plugin, pkg }) => trust[pkg.name] ? [[plugin.name, trust[pkg.name]!]] : [])),
      ...Object.fromEntries(devLoaded.flatMap(({ plugin, dir }) => {
        const folder = trustOf({ format: 2, file: {}, trustedKeys: config.trustedPluginKeys, approvals: [], approvalsOn: false, devFolder: dir })
        return folder ? [[plugin.name, folder]] : []
      }))
    }
    for (const warning of pluginDeprecationWarnings([...running, ...devLoaded])) console.warn(`[plugins] ${warning}`)
    return { list: met.plugins, dirs: { ...Object.fromEntries(running.map(({ plugin, dir }) => [plugin.name, dir])), ...withDev.dirs } }
  }
  const vault = createVault(config.APP_SECRET, 'shade:plugin-settings')
  let sandbox: SandboxHost | undefined
  let untrustedVersion: string | undefined
  let untrustedRows: Awaited<ReturnType<typeof listUntrustedPluginRows>> = []
  // The addresses, read once and kept until a container announces a change or the 60-second safety re-read (`follow`).
  const site = keptRead(async () => new URL((await readSiteSettings(runtime.db)).siteUrl).origin)
  const frontends = keptRead(() => frontendOrigins(runtime.db))
  const frames = keptRead(() => adminFrameOrigins(systemContext('admin frames')))
  /** The system's context for core's own work outside a request (rebuild targets, the admin's framed origins). */
  const systemContext = (name: string): ServiceContext => ({ ...baseContext(runtime, 'cli'), actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name } })
  const previews = createPreviewTokens(config.APP_SECRET)
  const checks = options.accessibilityWorker ? createWorkerChecks({ workerUrl: options.accessibilityWorker }) : undefined
  // What fails is recorded in the error log (decision 0019; capture.ts).
  const report: ReportError = error => runtime.reportError(error)
  const onHookError = hookFailures(report)

  const runtime: Runtime = {
    config,
    db,
    siteOrigin: site.get,
    frontendOrigins: frontends.get,
    adminFrames: frames.get,
    previews,
    ...(checks ? { checks } : {}),
    get redis() {
      // Its connection errors are logged once per outage; the client reconnects on its own.
      redis ??= options.redis ?? createRedisPorts(config.REDIS_URL, { onError: redisErrors() })
      return redis
    },
    get auth() {
      auth ??= createEditorAuth({ db, secret: config.APP_SECRET, baseURL: config.PUBLIC_URL })
      return auth
    },
    get visitorAuth() {
      visitorAuth ??= createVisitorAuth({
        db,
        secret: config.APP_SECRET,
        baseURL: config.visitorUrl,
        siteOrigin: () => runtime.siteOrigin(),
        sendMail: mail => sendVisitorMail(baseContext(runtime, 'api'), mail)
      })
      return visitorAuth
    },
    get storage() {
      storage ??= config.STORAGE_DRIVER === 's3'
        ? createS3Storage({
            bucket: config.STORAGE_S3_BUCKET,
            region: config.STORAGE_S3_REGION,
            endpoint: config.STORAGE_S3_ENDPOINT || undefined,
            accessKeyId: config.STORAGE_S3_ACCESS_KEY_ID,
            secretAccessKey: config.STORAGE_S3_SECRET_ACCESS_KEY,
            forcePathStyle: config.STORAGE_S3_FORCE_PATH_STYLE,
            prefix: config.STORAGE_S3_PREFIX || undefined,
            publicBaseUrl: config.storageBaseUrl
          })
        : createLocalStorage({ root: config.STORAGE_LOCAL_ROOT, publicBaseUrl: config.storageBaseUrl })
      return storage
    },
    vault,
    get deploy() {
      deploy ??= deployTriggerOrLog(() => createDeployTrigger({ db, debounceMs: config.DEPLOY_DEBOUNCE_MS, maxWaitMs: config.DEPLOY_MAX_WAIT_MS, context: () => systemContext('rebuild') }))
      return deploy
    },
    plugins() {
      // The server packages (decision 0007); in development, plugin folders from SHADE_DEV_PLUGINS join them or
      // replace one of the same name.
      plugins ??= loadInstalledAndDevPlugins().then(({ list, dirs }) => {
        return loadPlugins(list, {
          db,
          // Only the admin role migrates, like core.
          migrate: config.MIGRATE_ON_START && config.serveAdmin,
          pluginDirs: dirs,
          onHookError
        })
      }).catch(async (error: unknown) => {
        // Start-up stops here; the log keeps why.
        await runtime.reportError({ source: 'api', scope: 'loading the plugins', error }, { hooks: false })
        throw error
      }).then(async (loaded) => {
        // Custom roles (decision 0006), once the plugins registered their actions.
        await loadCustomRoles(db)
        await runtime.reloadUntrustedPlugins({ action: 'starting the untrusted plugins' })
        return loaded
      })
      return plugins
    },
    async reloadUntrustedPlugins(cause) {
      // Over its CPU or memory cap, a plugin is stopped and switched off for every process (decision 0007).
      sandbox ??= new SandboxHost(baseContext(runtime, 'api'), {
        limits: { memoryMb: config.SANDBOX_MEMORY_MB, cpuPercent: config.SANDBOX_CPU_PERCENT },
        onLimit: async (name, reason) => {
          await stopUntrustedPlugin(baseContext(runtime, 'cli'), name, reason)
          await runtime.reloadUntrustedPlugins({ action: `stopping ${name} over its limits` })
        },
        onCrash: sandboxCrashes(report)
      })
      const steps: Record<string, number> = { ...cause?.steps }
      let at = Date.now()
      const step = (name: string) => {
        steps[name] = Date.now() - at
        at = Date.now()
      }
      const version = await untrustedPluginsVersion(runtime.db)
      if (version !== untrustedVersion) {
        const rows = await listUntrustedPluginRows(runtime.db)
        // One plugin that no longer passes the checks (a trusted plugin took its name) is left out, not all of them.
        const accepted: ShadePlugin[] = []
        for (const row of rows) {
          const plugin = untrustedPluginOf(row, sandbox)
          try {
            setUntrustedPlugins([...accepted, plugin], onHookError)
            accepted.push(plugin)
          } catch (error) {
            if (reportOnce(`untrusted:${row.name}`, `[plugins] the untrusted ${row.name} plugin cannot be loaded`, error)) {
              await runtime.reportError({ source: `plugin:${row.name}`, plugin: row.name, error }, { hooks: false })
            }
          }
        }
        setUntrustedPlugins(accepted, onHookError)
        untrustedRows = rows.filter(row => accepted.some(plugin => plugin.name === row.name))
        untrustedVersion = version
      }
      step('reading the untrusted plugins')
      await refreshPluginSwitch(runtime.db)
      step('reading the switches')
      try {
        const timing = await sandbox.sync(untrustedRows.filter(row => isPluginOn(row.name)).map(row => ({ name: row.name, code: row.code })))
        steps['waiting for earlier syncs'] = timing.queuedMs
        steps['stopping processes'] = timing.stopMs
        for (const [name, ms] of Object.entries(timing.startMs)) steps[`starting ${name}`] = ms
      } catch (error) {
        step('the sync that failed (queue and starts)')
        if (reportOnce('sandbox', '[sandbox] untrusted plugins could not start', error)) await runtime.reportError({ source: 'sandbox', error }, { hooks: false })
      }
      const warning = slowReloadWarning(cause?.action ?? 'the regular re-read of the plugins', steps)
      if (warning) console.warn(warning)
    },
    async follow() {
      if (followers) return
      const { messages } = runtime.redis.ports
      const timing = options.clock ? { clock: options.clock } : {}
      // What the sandbox runs on now: the 5-second re-read compares against it.
      let untrustedSeen = await untrustedSwitchState(runtime.db).catch(() => undefined)
      followers = [
        // The switch and the sandbox (decisions 0007, 0008): what a container runs follows what the admin chose.
        follow({
          messages,
          channels: ['plugins', 'sandbox'],
          ...timing,
          reread: cause => runtime.reloadUntrustedPlugins({ action: rereadAction(cause, 'the plugins') }),
          onError: error => reportOnce('plugin-switch', '[plugins] could not re-read which plugins are on', error)
        }),
        // Custom roles (decision 0006).
        follow({
          messages,
          channels: ['roles'],
          ...timing,
          reread: () => loadCustomRoles(runtime.db),
          onError: error => reportOnce('roles', '[roles] could not re-read the custom roles', error)
        }),
        // Untrusted plugins must not wait a minute for a lost message (decision 0007): every 5 seconds one small query
        // compares their switch and versions with what this container saw, and the sandbox reloads only when they
        // changed.
        follow({
          messages,
          channels: [],
          ...timing,
          safetyMs: UNTRUSTED_SWITCH_REREAD_MS,
          reread: async () => {
            const state = await untrustedSwitchState(runtime.db)
            if (state === untrustedSeen) return
            untrustedSeen = state
            await runtime.reloadUntrustedPlugins({ action: 'the 5-second re-read of the untrusted plugins\' switch' })
          },
          onError: error => reportOnce('untrusted-switch', '[plugins] could not re-read the untrusted plugins\' switch', error)
        }),
        // The Site URL, the frontends and the admin's frames (decisions 0013, 0017): forgotten, so the next use reads
        // them again. A plugin switched on or off frames its addresses or stops.
        follow({
          messages,
          channels: ['site', 'plugins'],
          ...timing,
          reread: async () => {
            for (const read of [site, frontends, frames]) read.forget()
          }
        })
      ]
      await Promise.all(followers.map(follower => follower.ready))
    },
    loadedPackages() {
      return loadedPackages
    },
    installedPackages() {
      return installedPackages
    },
    leftOutPackages() {
      return leftOutPackages
    },
    pluginTrust() {
      return pluginTrust
    },
    async startJobs() {
      if (stopJobs || !config.serveAdmin) return
      const { schedules } = await runtime.plugins()
      // Core jobs (retention, decision 0018; email retries, known issue 3.8; left-behind media files; scheduled publishing,
      // decision 0012; security alerts, decision 0019) run next to the plugins' schedules, with the same single-runner lock.
      // Core's jobs act as the system admin; a plugin's schedule as the plugin's own actor, with only what its `uses`
      // lists (`startSchedules`, decision 0008).
      // A plugin's schedules are its schedule capability: while an optional one is off, they skip their ticks (0008).
      const gated = schedules.map((schedule) => {
        const plugin = schedule.plugin
        if (!plugin || installedPlugins().find(other => other.name === plugin)?.capabilities?.schedule?.need !== 'optional') return schedule
        return { ...schedule, run: async (ctx: ServiceContext) => {
          if (await capabilityActive(ctx.db, plugin, 'schedule')) await schedule.run(ctx)
        } }
      })
      const all = [RETENTION_JOB, EMAIL_RETRY_JOB, MEDIA_ORPHANS_JOB, schedulesJob(runtime.db), alertsJob(runtime.db), ...gated]
      stopJobs = startSchedules(all, name => ({
        ...baseContext(runtime, 'cli'),
        actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name }
      }), jobFailures(report, schedules))
    },
    async reportError(error, options = {}) {
      try {
        const ctx = baseContext(runtime, 'api')
        await recordError(options.hooks === false ? Object.create(ctx, { hooks: { value: noopHooks } }) as ServiceContext : ctx, error)
      } catch (failure) {
        console.error('[errors] could not record an error', failure)
      }
    },
    hooks: {
      // Hooks run after the change committed: a failure (including plugins that cannot load) is logged and never
      // turns a successful save into an error for the user.
      run: async (ctx, name, payload) => {
        try {
          await (await runtime.plugins()).hooks.run(ctx, name, payload)
        } catch (error) {
          reportOnce(`hooks:${name}`, `[plugins] ${name} hooks did not run`, error)
        }
      }
    },
    async close() {
      stopJobs?.()
      await Promise.all((followers ?? []).map(follower => follower.stop()))
      await sandbox?.close()
      if (deploy) await deploy.flush()
      // Form submissions still being sent to plugins (decision 0010): each handler has at most its timeout.
      await settleFormDeliveries()
      await redis?.close()
      await closeDb()
    }
  }
  return runtime
}

function createDbWithClose(config: Config): { db: Database, close: () => Promise<void> } {
  const db = createDb(config.DATABASE_URL, { max: config.DATABASE_POOL_MAX })
  // drizzle's postgres-js client exposes the underlying pool as `$client`.
  return { db, close: () => db.$client.end({ timeout: 5 }) }
}

/**
 * How often each container compares the untrusted plugins' switch and versions with Postgres (decision 0007): a sandbox
 * stop or switch reaches every container within this even when its message is lost. The rest waits for
 * `SAFETY_REREAD_MS` (60 seconds).
 */
export const UNTRUSTED_SWITCH_REREAD_MS = 5000

/** A read kept in memory until it is forgotten; one that fails is not kept, so the next use tries again. */
function keptRead<T>(read: () => Promise<T>): { get: () => Promise<T>, forget: () => void } {
  let kept: Promise<T> | undefined
  return {
    get() {
      if (kept) return kept
      const reading = read()
      kept = reading
      reading.catch(() => {
        if (kept === reading) kept = undefined
      })
      return reading
    },
    forget() {
      kept = undefined
    }
  }
}

/** What made a follower re-read, for the warning logged when the reload is slow. */
function rereadAction(cause: RereadCause, what: string): string {
  switch (cause.by) {
    case 'message': return `re-reading ${what} for a ${cause.channel} message (${cause.message.kind})`
    case 'reconnect': return `re-reading ${what} after Redis came back`
    case 'subscribed': return `re-reading ${what} once subscribed to their messages`
    case 'safety': return `the 60-second safety re-read of ${what}`
  }
}

const reported = new Set<string>()

/** Logs a recurring failure once per process instead of on every request. True the first time. */
function reportOnce(key: string, message: string, error: unknown): boolean {
  if (reported.has(key)) return false
  reported.add(key)
  console.error(message, error)
  return true
}

/**
 * Logs Redis's connection errors, the same one at most once a minute, not at every reconnection attempt. The
 * address's password never reaches the log (ioredis's errors carry the host and port only).
 */
function redisErrors(): (error: Error) => void {
  let last = ''
  let at = 0
  return (error) => {
    // The same error again within a minute is the same outage.
    if (error.message === last && Date.now() - at < 60_000) return
    last = error.message
    at = Date.now()
    console.error(`[redis] ${error.message}`)
  }
}

/** A plugin the loader left out, as an error for the log (`plugin:<name>`). */
function loadFailure(message: string): Error {
  return Object.assign(new Error(message), { name: 'PluginLoadError' })
}

/**
 * The deploy trigger, or — when it cannot be created (a misconfiguration) — one that only logs what would have been
 * rebuilt, so publishing keeps working.
 */
function deployTriggerOrLog(create: () => DeployTrigger): DeployTrigger {
  try {
    return create()
  } catch (error) {
    reportOnce('deploy', '[deploy] automatic deploys are unavailable; publishing continues without rebuilding the site', error)
    return {
      request: reason => console.info(`[deploy] rebuild requested (not sent): ${reason}`),
      flush: async () => {}
    }
  }
}
