import {
  adminFrameOrigins,
  createRebuildTrigger,
  releaseRebuildLease,
  createTokenRequestLog,
  createPreviewTokens,
  createTeamAuth,
  frontendOrigins,
  createAccountAuth,
  sendAccountMail,
  createVault,
  loadCustomRoles,
  syncModuleRoles,
  refreshModuleSwitch,
  limitPasswordHashing,
  recordError,
  type ErrorReport,
  type ServiceContext,
  readSiteSettings,
  type CoordinationClock,
  type RebuildTrigger,
  type TokenRequestLog,
  type Follower,
  type TeamAuth,
  type ErrorReporter,
  type PreviewTokens,
  type ProgramHost,
  type ThreadTasks,
  type LoadedModulePackage,
  type FilesDriver,
  registerServicePorts,
  systemContext,
  type Vault,
  type AccountAuth
} from '@shadestack/core/services'
import { createDb, type Database } from '@shadestack/core/db'
import { loadModules, moduleMigrationSources, type LoadedModules, type ModuleTrust } from '@shadestack/core/installed'
import type { UpgradeBackup } from '@shadestack/core/upgrades'
import type { ModulePackageLeftOut } from '@shadestack/core/schema'
import type { Config } from '../config.ts'
import { createHostAdapter } from '../orchestrators/host.ts'
import { baseContext } from '../http/context.ts'
import { createRedisPorts, type RedisPorts } from '../redis/driver.ts'
import { reportOnce, type ReportError } from './capture.ts'
import { upgradeBackupFor } from './backups.ts'
import { createFilesFor } from './files.ts'
import { waitForMigrations } from './migrations.ts'
import { createLifecycle, type Lifecycle } from './lifecycle.ts'
import { followChanges } from './follow.ts'
import { loadInstalledAndDevModules, NO_PLUGINS_AT_START, type ModuleEntry, type ModulesAtStart } from './module-loading.ts'
import { createUntrustedSync, type ReloadCause, type UntrustedReloadStage } from './untrusted.ts'
import { workerId } from './worker.ts'
import { createThreadTasks } from '../threads/task-threads.ts'
import { log } from '@shadestack/core/services'
import { createErrorReporter } from '../error-reporting/sentry.ts'

export type { ModuleEntry } from './module-loading.ts'
export type { ReloadCause } from './untrusted.ts'
export { UNTRUSTED_SWITCH_REREAD_MS } from './follow.ts'

/**
 * Process-wide services, created once in server.ts and shared by every request.
 * Expensive or not-yet-implemented pieces are created lazily so the server can start (and serve
 * health checks) before every stub is implemented.
 */
export interface Runtime {
  config: Config
  /** As the running role (DATABASE_URL), which owns nothing (decision 0007 point 9): every request, job and schedule. */
  db: Database
  /**
   * As the database's owner (DATABASE_OWNER_URL), for the migrations alone: core's at start, the modules' and the
   * backup before them. Opened on first use, where the container role holds the address (admin, all); elsewhere it throws.
   */
  readonly ownerDb: Database
  /**
   * Closes the owner's pool once the start's migrations are done: nothing after them changes the schema, so the
   * container keeps no connection as the owner. A later `ownerDb` opens it again.
   */
  closeOwnerDb(): Promise<void>
  /**
   * As the backup role (DATABASE_BACKUP_URL), which reads every row and writes none: the backups' snapshot. Opened on
   * first use, where the container role holds the address (worker, all); elsewhere it throws.
   */
  readonly backupDb: Database
  readonly files: FilesDriver
  /**
   * Better Auth for editors (sessions, passwords), created on first use: Better Auth itself is imported then, not when
   * the API starts (core's auth-loader.ts).
   */
  readonly auth: Promise<TeamAuth>
  /** Better Auth for accounts (decision 0010): a separate instance, served on the public role. Created on first use. */
  readonly accountAuth: Promise<AccountAuth>
  readonly rebuild: RebuildTrigger
  /** Encrypts stored secrets (module settings), keyed from APP_SECRET; opens with APP_SECRET_PREVIOUS too (decision 0007 point 12). */
  readonly vault: Vault
  /**
   * Loads every module of the catalog on first call (see loadModules) and reads which are on; start-up calls it
   * before serving. Afterwards a switch made by another process (the public role, a second replica) is followed
   * through messages (`follow`).
   */
  plugins(): Promise<LoadedModules>
  /**
   * The backup before migrations (decision 0004 point 6), the kernel's port: start-up asks it before core's migrations,
   * the module loader before the modules'. At most one backup per process.
   */
  readonly upgradeBackup: UpgradeBackup
  /** The server packages this process loaded at start: name → version (decision 0011). */
  loadedPackages(): Readonly<Record<string, string>>
  /** The same packages with their manifests and files: their admin screens and site parts (roadmap 15.3). */
  installedPackages(): readonly LoadedModulePackage[]
  /** The server packages this process left out at start: name → the version and why (decisions 0011, 0009). */
  leftOutPackages(): Readonly<Record<string, ModulePackageLeftOut>>
  /** The revocations this process applied at start (decision 0019 points 6.4 and 6.5, batch RS6b): key fingerprints and package hashes. */
  revocations(): Readonly<{ keys: string[], packages: string[] }>
  /**
   * The trusted modules this process loaded at start, in the loader's order, each with its folder and the file its
   * manifest is the default export of (`module.mjs` of an unpacked package, `module.ts` of a development folder): a
   * process's worker thread loads the same modules (decision 0013 point 12).
   */
  moduleEntries(): readonly ModuleEntry[]
  /**
   * The trusted modules this process runs, by name → their trust as `trustOf` worked it out at start (decision 0011):
   * signed server packages and development folders. The Modules page's badges.
   */
  moduleTrust(): Readonly<Record<string, ModuleTrust>>
  /**
   * Re-reads the untrusted modules and which modules are on, and brings the sandbox in line (decision 0011). Runs at
   * start, right after an admin installs, removes or switches one, when another container announces such a change
   * (the `plugins` and `sandbox` messages) and every 60 seconds (`follow`), one at a time in the order asked for.
   * `cause` names what asked for it (and the time its own steps took) in the warning logged when it is slow.
   */
  reloadUntrustedModules(cause?: ReloadCause): Promise<void>
  /**
   * Calls `listener` at each stage of every reload of the untrusted modules (`UntrustedReloadStage`): the worker keeps
   * their schedules in line with it (decision 0011 point 20). Returns a function that stops it.
   */
  followUntrustedModules(listener: (stage: UntrustedReloadStage) => void): () => void
  /**
   * Follows the changes other containers make to what this one keeps in memory (decision 0007 point 3; module
   * platform design §4.7), instead of polling: the `plugins` and `sandbox` messages reload the switch and the sandbox,
   * `roles` the custom roles, `site` (and `plugins`) the Site URL, the frontends' origins and the admin's frames. Each
   * is also re-read every 60 seconds, in case a message was lost, and at once after Redis comes back; the untrusted
   * modules' switch and versions are compared every 5 seconds (`UNTRUSTED_SWITCH_REREAD_MS`, decision 0011), so a
   * sandbox stop or switch never waits a minute for a lost message. Start-up calls it
   * once the modules are loaded; `close()` stops it. Settles once subscribed.
   */
  follow(): Promise<void>
  /**
   * The site's origin, from the Site URL setting: the one place for the site's address (decision 0016). Visitor
   * routes allow it (CORS), visitor sign-in trusts it, the admin frames its /preview. Kept in memory and read again
   * when a container announces a change (the `site` message) and every 60 seconds (`follow`).
   */
  siteOrigin(): Promise<string>
  /**
   * The site's time zone (the site setting), which a module's cron schedule without a time zone of its own runs in
   * (decision 0013 point 13); kept like `siteOrigin`.
   */
  siteTimeZone(): Promise<string>
  /** The other frontends' origins (decision 0016), which the account API allows too (CORS); kept like `siteOrigin`. */
  frontendOrigins(): Promise<string[]>
  /**
   * The origins modules' admin screens frame (decision 0012: the website module's Preview address), for the admin's
   * Content-Security-Policy; kept like `siteOrigin`, and read again when a module is switched (`plugins`).
   */
  adminFrames(): Promise<string[]>
  /**
   * The instance's Redis (decision 0007): the six ports for work in flight (leases, queue, messages, counters, cache, breakers)
   * on every request's context, its health and its connections. Made on first use; start-up checks that it answers.
   * Messages replace polling (`follow`); the worker's scheduler takes leases and writes its heartbeat in the cache
   * (bootstrap/worker.ts); every rate limit counts on the counters (`hitRateLimit`, http/middleware/protection.ts).
   */
  readonly redis: RedisPorts
  /** What `/health` says besides its dependencies: starting, migrations, stopping (bootstrap/lifecycle.ts; decision 0004 point 13). */
  readonly lifecycle: Lifecycle
  /** Signs preview tokens with APP_SECRET and reads them with it or APP_SECRET_PREVIOUS (decisions 0012, 0007 point 12): every request's context has it. */
  readonly previews: PreviewTokens
  /** Trusted modules' thread tasks (decision 0013 point 21), when the server knows its thread entry. */
  readonly threadTasks?: ThreadTasks
  /** Copies stored errors to the operator's error endpoint (decision 0018 point 11.5): on every context. */
  readonly errorReporter: ErrorReporter
  /** The host of the client's programs (decision 0006 point 2): the adapter `host` on SHADE_PROGRAMS_URL, or none. */
  readonly programHost?: ProgramHost
  /**
   * Records an error in the error log (decision 0018); the capture point logs it to the console itself. Never throws,
   * and never waits for the modules: a forwarder hears the error's event immediately (decision 0014).
   */
  reportError(report: ErrorReport): Promise<void>
  /**
   * API tokens' calls waiting to be written (decision 0010 point 14): recorded by `recordTokenRequests` as each call is
   * answered, written in batches every few seconds, and at shutdown (`close`). Made on first use.
   */
  readonly tokenRequests: TokenRequestLog
  /** Flushes pending work and closes connections (graceful shutdown). */
  close(): Promise<void>
}

export interface RuntimeOptions {
  /**
   * The thread tasks' entry (`dist/task-thread.mjs`, or `src/threads/task-thread.ts` in development), from server.ts. Without
   * it (tests) a thread task runs in the calling thread (decision 0013 point 21).
   */
  taskThread?: URL
  /** The ports for work in flight, instead of a Redis at REDIS_URL (tests: the memory ports). */
  redis?: RedisPorts
  /** The clock of the 60-second safety re-reads (`follow`; tests: `manualClock`). */
  clock?: CoordinationClock
}

export function createRuntime(config: Config, options: RuntimeOptions = {}): Runtime {
  const { db, close: closeDb } = createDbWithClose(config)
  // The other roles' pools, opened on first use: few connections, for the migrations and the backups' snapshot.
  const others = new Map<'DATABASE_OWNER_URL' | 'DATABASE_BACKUP_URL', Database>()
  const otherDb = (name: 'DATABASE_OWNER_URL' | 'DATABASE_BACKUP_URL'): Database => {
    let opened = others.get(name)
    if (!opened) {
      if (!config[name]) throw new Error(`${name} is not set for the ${config.SHADE_API_ROLE} role`)
      opened = createDb(config[name], { max: 2 })
      others.set(name, opened)
    }
    return opened
  }
  // A password hash takes about 128 MiB: only so many at once in this process (crypto.ts).
  limitPasswordHashing(config.PASSWORD_HASH_CONCURRENCY)
  let files: FilesDriver | undefined
  let auth: Promise<TeamAuth> | undefined
  let accountAuth: Promise<AccountAuth> | undefined
  let rebuild: RebuildTrigger | undefined
  let tokenRequests: TokenRequestLog | undefined
  let redis: RedisPorts | undefined
  let plugins: Promise<LoadedModules> | undefined
  let upgradeBackup: UpgradeBackup | undefined
  let followers: Follower[] | undefined
  let atStart: ModulesAtStart = NO_PLUGINS_AT_START

  const vault = createVault(config.APP_SECRET, 'shade:plugin-settings', config.APP_SECRET_PREVIOUS)
  // The addresses, read once and kept until a container announces a change or the 60-second safety re-read (`follow`).
  const site = keptRead(async () => new URL((await readSiteSettings(runtime)).siteUrl).origin)
  const timeZone = keptRead(async () => (await readSiteSettings(runtime)).timeZone)
  const frontends = keptRead(() => frontendOrigins(runtime))
  const frames = keptRead(() => adminFrameOrigins(system('admin frames')))
  const forgetAddresses = () => {
    for (const read of [site, timeZone, frontends, frames]) read.forget()
  }
  /** The system's context for core's own work outside a request (rebuild targets, the admin's framed origins). */
  const system = (name: string): ServiceContext => systemContext(baseContext(runtime, 'cli'), name)
  const previews = createPreviewTokens(config.APP_SECRET, config.APP_SECRET_PREVIOUS)
  // Each run reads where the trusted modules' entries are: known once they have loaded.
  const threadTasks = options.taskThread
    ? createThreadTasks({ threadUrl: options.taskThread, workerData: () => ({ plugins: runtime.moduleEntries(), packageRoots: [config.MODULE_PACKAGES_DIR] }) })
    : undefined
  // What fails is recorded in the error log (decision 0018; capture.ts).
  const report: ReportError = error => runtime.reportError(error)
  const untrusted = createUntrustedSync(() => runtime, report)

  const runtime: Runtime = {
    config,
    db,
    get ownerDb() {
      return otherDb('DATABASE_OWNER_URL')
    },
    get backupDb() {
      return otherDb('DATABASE_BACKUP_URL')
    },
    async closeOwnerDb() {
      const owner = others.get('DATABASE_OWNER_URL')
      if (!owner) return
      others.delete('DATABASE_OWNER_URL')
      // The backup before migrations holds the owner's handle: made again if ever needed.
      upgradeBackup = undefined
      await owner.$client.end({ timeout: 5 })
    },
    lifecycle: createLifecycle(),
    siteOrigin: site.get,
    siteTimeZone: timeZone.get,
    frontendOrigins: frontends.get,
    adminFrames: frames.get,
    previews,
    ...(threadTasks ? { threadTasks } : {}),
    errorReporter: createErrorReporter(config),
    ...(config.programHost ? { programHost: createHostAdapter(config.programHost) } : {}),
    get redis() {
      // Its connection errors are logged once per outage; the client reconnects on its own.
      redis ??= options.redis ?? createRedisPorts(config.REDIS_URL, { prefix: config.REDIS_PREFIX, onError: redisErrors() })
      return redis
    },
    get auth() {
      auth ??= createTeamAuth({ db, secret: config.APP_SECRET, previousSecrets: config.APP_SECRET_PREVIOUS, baseURL: config.adminUrl, oidc: config.oidc })
      return auth
    },
    get accountAuth() {
      accountAuth ??= createAccountAuth({
        db,
        secret: config.APP_SECRET,
        baseURL: config.accountUrl,
        ...(config.accountCookieDomain ? { cookieDomain: config.accountCookieDomain } : {}),
        siteOrigin: () => runtime.siteOrigin(),
        sendMail: mail => sendAccountMail(baseContext(runtime, 'api'), mail)
      })
      return accountAuth
    },
    get files() {
      files ??= createFilesFor(config)
      return files
    },
    vault,
    get rebuild() {
      // The rebuild lease (decision 0014 point 6): with more than one worker, only its holder's trigger builds the bursts
      // the entries' events ask for. Asked on the worker only, where the events' deliveries run.
      rebuild ??= rebuildTriggerOrLog(() => createRebuildTrigger({ db, debounceMs: config.REBUILD_DEBOUNCE_MS, maxWaitMs: config.REBUILD_MAX_WAIT_MS, context: () => system('rebuild'), lease: { leases: runtime.redis.ports.leases, holder: workerId() } }))
      return rebuild
    },
    get tokenRequests() {
      tokenRequests ??= createTokenRequestLog({ db })
      return tokenRequests
    },
    plugins() {
      // The server packages (decision 0011); in development, module folders from SHADE_DEV_MODULES join them or
      // replace one of the same name.
      plugins ??= loadInstalledAndDevModules(config, db, error => runtime.reportError(error)).then(async ({ list, dirs, atStart: found }) => {
        atStart = found
        // Only the admin role migrates, like core, after the backup; the others wait for its modules' migrations too
        // (decision 0004 point 13.2), not ready meanwhile.
        const migrate = config.MIGRATE_ON_START && config.serveAdmin
        if (!migrate) await waitForMigrations(runtime, { modules: moduleMigrationSources(list, { moduleDirs: dirs }) }, { waitMs: config.SHADE_MIGRATION_WAIT_MS })
        return loadModules(list, { db, migrate, moduleDirs: dirs, ...migrate ? { owner: runtime.ownerDb, backup: runtime.upgradeBackup } : {} })
      }).catch(async (error: unknown) => {
        // Start-up stops here; the log keeps why.
        await runtime.reportError({ source: 'api', scope: 'loading the modules', error })
        throw error
      }).then(async (loaded) => {
        // The modules' roles, kept as their custom roles, by the admin container role (decision 0010).
        if (config.serveAdmin) await syncModuleRoles({ db }, loaded.plugins)
        // Custom roles (decision 0010), once the modules registered their actions.
        await loadCustomRoles({ db })
        // Which switchable modules are off (decision 0003 point 20.5), before anything is served; a stored row naming no
        // module stops the start (later re-reads skip it with a warning).
        await refreshModuleSwitch(db, { atStart: true })
        await runtime.reloadUntrustedModules({ action: 'starting the untrusted modules' })
        return loaded
      })
      return plugins
    },
    get upgradeBackup() {
      // On the role that migrates, as the owner: it reads every row, as the backup role does on the worker.
      upgradeBackup ??= upgradeBackupFor(config, runtime.ownerDb, system('backups.migrate'))
      return upgradeBackup
    },
    reloadUntrustedModules(cause) {
      return untrusted.reload(cause)
    },
    followUntrustedModules(listener) {
      return untrusted.follow(listener)
    },
    async follow() {
      if (followers) return
      followers = await followChanges(runtime, { ...(options.clock ? { clock: options.clock } : {}), forgetAddresses })
      await Promise.all(followers.map(follower => follower.ready))
    },
    loadedPackages() {
      return atStart.loadedPackages
    },
    installedPackages() {
      return atStart.installedPackages
    },
    leftOutPackages() {
      return atStart.leftOutPackages
    },
    revocations() {
      return atStart.revocations
    },
    moduleEntries() {
      return atStart.moduleEntries
    },
    moduleTrust() {
      return atStart.moduleTrust
    },
    async reportError(error) {
      try {
        await recordError(baseContext(runtime, 'api'), error)
      } catch (failure) {
        log.error('could not record an error', { error: failure })
      }
    },
    async close() {
      await Promise.all((followers ?? []).map(follower => follower.stop()))
      await untrusted.close()
      if (rebuild) {
        await rebuild.flush()
        // The next holder claims the rebuild's deliveries at once, not 30 seconds on (a restart, a rolling update).
        await releaseRebuildLease(rebuild)
      }
      if (tokenRequests) await tokenRequests.flush()
      await redis?.close()
      await Promise.all([closeDb(), ...[...others.values()].map(other => other.$client.end({ timeout: 5 }))])
    }
  }
  // The service ports, registered with the kernel at start (RS10f: the kernel's context names no module; core's
  // callers and the module SDK's `ctx` read them from the kernel's registry). The rebuild trigger stays lazy: its
  // lease opens the Redis ports, so the port registered here asks the runtime for the trigger on first use.
  registerServicePorts({
    files: createFilesFor(config),
    rebuild: { request: (reason, actorId) => runtime.rebuild.request(reason, actorId), flush: () => runtime.rebuild.flush() },
    previews,
    ...(config.programHost ? { programHost: createHostAdapter(config.programHost) } : {})
  })
  return runtime
}

function createDbWithClose(config: Config): { db: Database, close: () => Promise<void> } {
  const db = createDb(config.DATABASE_URL, { max: config.DATABASE_POOL_MAX })
  // drizzle's postgres-js client exposes the underlying pool as `$client`.
  return { db, close: () => db.$client.end({ timeout: 5 }) }
}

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
    log.error('Redis failed', { error })
  }
}

/**
 * The rebuild trigger, or — when it cannot be created (a misconfiguration) — one that only logs what would have been
 * rebuilt, so publishing keeps working.
 */
function rebuildTriggerOrLog(create: () => RebuildTrigger): RebuildTrigger {
  try {
    return create()
  } catch (error) {
    reportOnce('rebuild', 'automatic rebuilds are unavailable; publishing continues without rebuilding the site', error)
    return {
      request: reason => log.info(`rebuild requested (not sent): ${reason}`),
      flush: async () => {}
    }
  }
}
