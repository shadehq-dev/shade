/**
 * Lists, checks and restores SHADE's own backups (decision 0007 point 9.6).
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/restore.mjs`):
 *   node console/restore.mjs list                         the backups in the bucket, newest first
 *   node console/restore.mjs check <backup>               reads every part through: hashes, sizes and every encrypted frame
 *   node console/restore.mjs restore <backup>             restores into the database, which must be empty
 *   node console/restore.mjs restore <backup> --replace   empties the database first, after the instance's name is typed back
 *     --worker-stopped                                    with --replace: go on when Redis cannot be asked about the worker
 *   node console/restore.mjs handover <folder>            copies the latest backup, still encrypted, into a new folder for a client who leaves
 *
 * It reads the same settings as the API (SHADE_BACKUP_URL, SHADE_BACKUP_KEY, the bucket's keys, DATABASE_OWNER_URL, as the
 * restore drops and makes the schema again (decision 0007 point 9), REDIS_URL,
 * STORAGE_LOCAL_ROOT; the target and its keys from the backup-target command's file where the environment does not set
 * them, as the admin and the worker read them), so run it where the API runs, with the API stopped: `--replace` refuses while a worker wrote its
 * heartbeat in the last two minutes (decision 0004 point 14.5), and when Redis cannot be asked, unless `--worker-stopped`
 * says the operator stopped every worker by hand. `pg_restore` and `tar` must be on the path (the
 * image has them).
 *
 * `restore` checks the backup first (a damaged or changed one is refused before anything is emptied or written), then restores
 * the database and, when the backup holds media and the instance stores them locally, the uploads. It then compares what
 * came back with the manifest: the migrations, every table's rows and a sample of private files. Finally it lists the
 * erasures of personal data (`privacy.erase`) the database being replaced held after the backup was taken: they are not in
 * the backup, so an admin does them again, and the person who asked to be forgotten does not come back. Start the API
 * afterwards: it applies any newer migrations. A restore leaves maintenance mode on in the restored database (decision 0004 point 14
 * point 5): the instance starts closed, an admin signs in, redoes the erasures, checks, and switches it off.
 *
 * `handover` downloads the latest backup that opens (its parts and manifest, byte for byte, each checked against the manifest's
 * size and hash on the way) into a new or empty folder, with a README on how to restore it. It prints where the key is and never
 * its value, nor APP_SECRET's (nor APP_SECRET_PREVIOUS's, when set), unless `--show-secrets` is given: hand the key over
 * apart from the folder.
 *
 * When the backup recorded S3 media keys (STORAGE_DRIVER=s3), `restore` also lists the recorded keys the media bucket lacks now:
 * a read-only look at the bucket, nothing in it is written or deleted.
 *
 * Exit code: 0 done, 1 refused or failed, 2 restored but the check found a difference.
 */
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createDb, type Database } from '@shadestack/core/db'
import { checkBackup, createS3Objects, parseBackupKey, log, registerServicePortsFor, switchMaintenanceAsSystem, systemContext, trace, workerHeartbeatFresh, type ServiceContext, emptyDatabase, erasuresSince, isDatabaseEmpty, listBackups, missingMediaKeys, readMediaKeys, restoreBackup, verifyRestored, type RestoredChecks, type RestoreSource } from '@shadestack/core/services'
import type { BackupManifest } from '@shadestack/core/schema'
import { appliedMigrations, extractMediaInto, restoreDatabaseInto, restoreSourceFor } from '../bootstrap/backups.ts'
import { loadRestoreConfig, readBackupKey, type Config } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'
import { createRedisPorts } from '../redis/driver.ts'
import { CACHES_CLEARED, cachesNotCleared, clearModuleCaches } from './caches.ts'
import { tarFileTarget } from './tar-source.ts'

const USAGE = 'usage: restore list | check <backup> | check --from <file> | restore <backup> [--replace [--worker-stopped]] | restore --from <file> [--replace [--worker-stopped]] | handover <folder> [--show-secrets]'

export interface RestoreDeps {
  config: Config
  /** The bucket (`SHADE_BACKUP_URL`); null where none is set, which only `--from` works without. */
  source: RestoreSource | null
  /** A downloaded backup (`--from <file>`, decision 0007 point 10) as a source, opened with `SHADE_BACKUP_KEY`. */
  fromFile: (path: string) => Promise<RestoreSource>
  /** The instance's database, as its owner (`DATABASE_OWNER_URL`). */
  open: () => Database
  /** The migrations a database holds, as the manifest records them (`appliedMigrations`). */
  migrations: RestoredChecks['migrations']
  /** Closes what `open` gave. */
  close: (db: Database) => Promise<void>
  restoreDatabase: (stream: AsyncIterable<Uint8Array>) => Promise<void>
  extractMedia: (stream: AsyncIterable<Uint8Array>) => Promise<void>
  /** The instance's media bucket (STORAGE_DRIVER=s3), to look for the recorded keys that are missing; null with local media. Only listed, never written. */
  mediaBucket: { list: (prefix: string) => Promise<{ key: string }[]> } | null
  /**
   * What a leaving client needs besides the folder; printed only with `--show-secrets`. `appSecretPrevious` is
   * APP_SECRET_PREVIOUS when set (decision 0007 point 12): backups taken before the last rotation need it.
   */
  secrets: { backupKey: string, appSecret: string, appSecretPrevious?: string }
  /** Whether a worker wrote its heartbeat in the last two minutes (the instance runs); null when Redis cannot be asked. */
  workerRunning: () => Promise<boolean | null>
  /** Switches maintenance mode on in the restored database, as the system (decision 0004 point 14.5). */
  switchMaintenanceOn: (db: Database) => Promise<void>
  /** Clears every module's cached values (`clearModuleCaches`); false when Redis cannot be reached. */
  clearCaches: () => Promise<boolean>
  /** Asks a question on the terminal; resolves to the answer. */
  ask: (question: string) => Promise<string>
  out: (line: string) => void
}

/** What a replace asks to be typed back: the instance's address, as its operator knows it. */
export const instanceName = (config: Config): string => new URL(config.apiUrl).host

const megabytes = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`

/** Runs the command; returns the exit code. */
export async function runRestore(argv: string[], deps: RestoreDeps): Promise<number> {
  const { out } = deps
  let parsed: ReturnType<typeof parseArgs<{ options: { 'replace': { type: 'boolean' }, 'worker-stopped': { type: 'boolean' }, 'show-secrets': { type: 'boolean' }, 'from': { type: 'string' } }, allowPositionals: true }>>
  try {
    parsed = parseArgs({ args: argv, options: { 'replace': { type: 'boolean' }, 'worker-stopped': { type: 'boolean' }, 'show-secrets': { type: 'boolean' }, 'from': { type: 'string' } }, allowPositionals: true })
  } catch {
    out(USAGE)
    return 1
  }
  const [command, given, ...extra] = parsed.positionals
  const from = parsed.values.from
  if (extra.length || (parsed.values.replace && command !== 'restore') || (parsed.values['worker-stopped'] && !parsed.values.replace) || (parsed.values['show-secrets'] && command !== 'handover')
    || (from !== undefined && (given !== undefined || (command !== 'check' && command !== 'restore')))) {
    out(USAGE)
    return 1
  }

  // A downloaded backup (decision 0007 point 10.7): the one backup in the file, read as the bucket is.
  let source = deps.source
  let id = given
  if (from !== undefined) {
    try {
      source = await deps.fromFile(from)
      const inFile = await listBackups(source)
      if (inFile.length !== 1) throw new Error(`it holds ${inFile.length} backups, not one`)
      id = inFile[0]!.id
    } catch (error) {
      out(`${from} cannot be read as a downloaded backup, so nothing was changed: ${(error as Error).message}`)
      return 1
    }
  }
  if (!source) {
    out('SHADE_BACKUP_URL is not set: there is no bucket to read backups from. Give a downloaded backup with --from <file>.')
    return 1
  }

  if (command === 'list' && !id) {
    const backups = await listBackups(source)
    if (!backups.length) out('No backups in the bucket.')
    for (const backup of backups) {
      const { manifest } = backup
      out(manifest
        ? `${backup.id}  ${manifest.createdAt}  SHADE ${manifest.shadeVersion}  ${manifest.reason}  ${megabytes(manifest.parts.reduce((total, part) => total + part.bytes, 0))}  ${manifest.parts.map(part => part.name).join('+')}`
        : `${backup.id}  cannot be opened: ${backup.problem}`)
    }
    return 0
  }

  if (command === 'check' && id) {
    try {
      const manifest = await checkBackup(source, id)
      out(`${id} checks out: ${manifest.parts.length} part${manifest.parts.length === 1 ? '' : 's'}, every hash, size and encrypted frame matched.`)
      return 0
    } catch (error) {
      out(`${id} does not check out: ${(error as Error).message}`)
      return 1
    }
  }

  if (command === 'restore' && id) return restore(id, { replace: parsed.values.replace === true, workerStopped: parsed.values['worker-stopped'] === true }, { ...deps, source })
  if (command === 'handover' && id) return handover(id, parsed.values['show-secrets'] === true, { ...deps, source })
  out(USAGE)
  return 1
}

async function restore(id: string, { replace, workerStopped }: { replace: boolean, workerStopped: boolean }, deps: RestoreDeps & { source: RestoreSource }): Promise<number> {
  const { config, source, out } = deps
  const db = deps.open()
  try {
    const empty = await isDatabaseEmpty({ db })
    if (!empty && !replace) {
      out('The database is not empty. Nothing was changed.')
      out('Restore into an empty database, or add --replace to empty this one first (it asks for the instance\'s name).')
      return 1
    }
    // The backup is read through first: a damaged one is found before anything of the database is lost.
    out(`Checking ${id}...`)
    let manifest
    try {
      manifest = await checkBackup(source, id)
    } catch (error) {
      out(`${id} does not check out, so nothing was changed: ${(error as Error).message}`)
      return 1
    }
    // What this database holds of erasures made after the backup, read before it is emptied.
    let erasures: Awaited<ReturnType<typeof erasuresSince>> = []
    if (!empty) {
      // A running instance is never replaced under it (decision 0004 point 14.5).
      const running = await deps.workerRunning()
      if (running) {
        out('A worker wrote its heartbeat in the last two minutes: the instance is running. Nothing was changed.')
        out('Set SHADE_MAINTENANCE=true on the admin and public containers, stop the worker, then restore.')
        return 1
      }
      // Redis that cannot be asked can't say the worker is stopped: only the operator can (--worker-stopped).
      if (running === null && !workerStopped) {
        out('Redis could not be asked whether a worker runs. Nothing was changed.')
        out('Stop every worker, then restore again with --worker-stopped.')
        return 1
      }
      if (running === null) out('Redis could not be asked whether a worker runs; going on, as --worker-stopped says every worker is stopped.')
      const name = instanceName(config)
      const answer = (await deps.ask(`This empties the database and replaces it with ${id} (${manifest.createdAt}). Type ${name} to go on: `)).trim()
      if (answer !== name) {
        out('That is not the instance\'s name. Nothing was changed.')
        return 1
      }
      erasures = await erasuresSince({ db }, new Date(manifest.createdAt)).catch(() => [])
      await emptyDatabase({ db })
    }

    out('Restoring the database...')
    let recordedKeys: Set<string> | null = null
    await restoreBackup(source, id, {
      database: deps.restoreDatabase,
      mediaKeys: async (stream) => {
        recordedKeys = await readMediaKeys(stream)
      },
      ...(manifest.media.driver === 'local' && config.STORAGE_DRIVER === 'local' ? { media: deps.extractMedia } : {})
    }, undefined, { checked: true })
    if (manifest.media.driver === 's3') out('The media were in a bucket, which a backup does not copy: use the bucket as it is (its versioning keeps older versions).')
    else if (config.STORAGE_DRIVER !== 'local') out('The backup holds media from a local volume, and this instance stores them in S3: they were not restored.')

    if (recordedKeys) await reportMissingMedia(recordedKeys, deps)

    const { problems, tables } = await verifyRestored({ db }, manifest, { migrations: deps.migrations })
    // After the comparison (it counts every table's rows): the instance starts closed until an admin opens it.
    await deps.switchMaintenanceOn(db)
    out('Maintenance mode is on in the restored database: only admins can work until one switches it off (Settings, or node console/maintenance.mjs off).')
    // What modules kept in their cache was read from the database that was replaced: none of it may come back.
    out(await deps.clearCaches() ? CACHES_CLEARED : cachesNotCleared('restore'))
    if (problems.length) {
      out('The restore finished, but what came back differs from the backup:')
      for (const problem of problems) out(`  - ${problem}`)
      return 2
    }
    out(`Restored ${id}: ${tables} tables, the migrations and the sample of private files match the backup.`)
    if (erasures.length) {
      out(`${erasures.length} erasure${erasures.length === 1 ? ' was' : 's were'} made after this backup and are not in it. Do ${erasures.length === 1 ? 'it' : 'them'} again before the instance is used:`)
      for (const erasure of erasures) out(`  - ${erasure.at.toISOString()} by ${erasure.by ?? 'unknown'}: ${erasure.summary}`)
    } else if (empty) {
      out('Erasures of personal data made after this backup are not in it. Check your records, and do them again.')
    }
    out('Remove SHADE_MAINTENANCE and start every container now: the admin applies any newer migrations. Sign in as an admin, redo the erasures, check, then switch maintenance mode off.')
    return 0
  } finally {
    await deps.close(db)
  }
}

/** What goes in the README of a handed-over backup: what it is and how to restore it. No secret is in it. */
export function handoverReadme(manifest: BackupManifest): string {
  const names = manifest.parts.map(part => `\`${part.object}\``).join(', ')
  const media = manifest.media.driver === 's3'
    ? '\nThe media of this instance were in an S3 bucket, which a backup does not copy: use that bucket as it is. The backup records the media keys the database pointed at, and `restore` says which of them the bucket lacks.\n'
    : manifest.parts.some(part => part.name === 'media')
      ? '\nThe uploaded media are in `media.tar.enc`: `restore` unpacks them into the instance\'s data volume when it stores media locally.\n'
      : ''
  return `# A backup of a SHADE instance

This folder holds one backup, \`${manifest.id}\`, taken on ${manifest.createdAt} by SHADE ${manifest.shadeVersion} (Postgres ${manifest.postgresVersion}).
Its files are exactly as SHADE stored them, encrypted: ${names} and \`manifest.json.enc\`. Nothing in them can be read without the backup key.

## What you need besides this folder

- **The backup key**, \`SHADE_BACKUP_KEY\`. It is not in this folder. Whoever handed you this folder gives it to you separately.
- **\`APP_SECRET\`** of the old instance. It encrypts the secrets SHADE stores (provider keys and the like), so a restored instance needs the same one. It is not in the backup either.

Keep the two apart from this folder: a copy of the folder together with the key opens everything in it.

## How to restore it

1. Run SHADE's image of version ${manifest.shadeVersion} or newer, and an empty Postgres database (version ${manifest.postgresVersion.split('.')[0]} or newer) with SHADE's three roles: its owner, the role SHADE runs as and the backup role. The deployment template's database makes them on its first start.
2. Put this folder's \`${manifest.id}/\` in an S3-compatible bucket under a prefix of your own, such as \`s3://my-bucket/shade-backups/\`, so the files lie at \`shade-backups/${manifest.id}/\`. Any S3-compatible service will do, RustFS on your own machine included.
3. Give the API's container \`DATABASE_URL\` and \`DATABASE_OWNER_URL\` of the empty database, \`APP_SECRET\` of the old instance and \`SHADE_BACKUP_KEY\`. Then tell it where the bucket is. In the deployment template, run \`node console/backup-target.mjs set --url s3://my-bucket/shade-backups --access-key-id <id>\` in the admin container (add \`--endpoint <address>\` for a service that is not AWS, and \`--no-audit\` while the database is still empty, as it has no audit log yet; it asks for the secret access key). Anywhere else, set \`SHADE_BACKUP_URL=s3://my-bucket/shade-backups\` and the bucket's keys (\`SHADE_BACKUP_S3_ACCESS_KEY_ID\`, \`SHADE_BACKUP_S3_SECRET_ACCESS_KEY\`, and \`SHADE_BACKUP_S3_ENDPOINT\` for a service that is not AWS).
4. With the API stopped, run in its container:

       node console/restore.mjs list
       node console/restore.mjs check ${manifest.id}
       node console/restore.mjs restore ${manifest.id}

5. Start the API. It applies any newer migrations.
${media}
Docs: https://docs.shadehq.dev/run/updating-and-backups
`
}

/**
 * Copies the latest backup that opens into a new or empty folder, for a client who leaves (decision 0007 point 9.9; 0001 point 7):
 * every part and the manifest as they are in the bucket, still encrypted, each part checked against the manifest's size and hash
 * while it is written, and a README on how to restore. It says where the key is; it prints no secret unless `showSecrets`.
 */
async function handover(folder: string, showSecrets: boolean, deps: RestoreDeps & { source: RestoreSource }): Promise<number> {
  const { source, out } = deps
  const manifest = (await listBackups(source)).find(backup => backup.manifest)?.manifest
  if (!manifest) {
    out('There is no backup that opens in the bucket, so there is nothing to hand over.')
    return 1
  }
  const existing = await readdir(folder).catch(() => null)
  if (existing?.length) {
    out(`${folder} is not empty. Nothing was written: give a new or empty folder.`)
    return 1
  }
  const inside = join(folder, manifest.id)
  await mkdir(inside, { recursive: true })
  try {
    out(`Copying ${manifest.id} (${manifest.createdAt}, SHADE ${manifest.shadeVersion}) to ${inside}...`)
    for (const part of manifest.parts) {
      const stream = await source.target.getStream(`${manifest.id}/${part.object}`)
      if (!stream) throw new Error(`${part.object} is not in the bucket`)
      const hash = createHash('sha256')
      let bytes = 0
      async function* counted() {
        for await (const chunk of stream!) {
          hash.update(chunk)
          bytes += chunk.length
          yield chunk
        }
      }
      await pipeline(Readable.from(counted()), createWriteStream(join(inside, part.object)))
      if (bytes !== part.bytes || hash.digest('hex') !== part.sha256) throw new Error(`${part.object} does not match its manifest: it was changed or damaged in the bucket`)
    }
    const stored = await source.target.get(`${manifest.id}/manifest.json.enc`)
    if (!stored) throw new Error('manifest.json.enc is not in the bucket')
    await writeFile(join(inside, 'manifest.json.enc'), stored)
    await writeFile(join(folder, 'README.md'), handoverReadme(manifest))
  } catch (error) {
    // A half copy is not a handover: nothing is left behind.
    await rm(folder, { recursive: true, force: true })
    out(`The handover failed and ${folder} was removed: ${(error as Error).message}`)
    return 1
  }
  out(`Done: ${manifest.parts.length + 1} files and a README.md in ${folder}. They are still encrypted.`)
  out('The key is SHADE_BACKUP_KEY of this instance\'s admin and worker containers: set in their environment, or generated in their secrets-backup volume (/app/secrets/backup/SHADE_BACKUP_KEY). APP_SECRET is beside it (/app/secrets/app/APP_SECRET when generated).')
  out('Hand them over apart from the folder, not in the same message or place. Run again with --show-secrets to print them here.')
  if (showSecrets) {
    out('')
    out(`SHADE_BACKUP_KEY=${deps.secrets.backupKey}`)
    out(`APP_SECRET=${deps.secrets.appSecret}`)
    if (deps.secrets.appSecretPrevious) {
      out(`APP_SECRET_PREVIOUS=${deps.secrets.appSecretPrevious}`)
      out('APP_SECRET_PREVIOUS opens what backups taken before APP_SECRET was last changed hold: set it beside APP_SECRET when restoring one, then run node console/rotate-secrets.mjs.')
    }
  }
  return 0
}

/** Says which media keys the backup recorded that the media bucket does not hold now. A read-only look: nothing in the bucket is changed. */
async function reportMissingMedia(recorded: Set<string>, deps: RestoreDeps): Promise<void> {
  const { mediaBucket, out } = deps
  if (!mediaBucket) {
    out(`The backup recorded ${recorded.size} media keys of an S3 bucket; this instance stores media locally, so they were not looked for.`)
    return
  }
  let missing: string[]
  try {
    missing = missingMediaKeys(recorded, (await mediaBucket.list('media/')).map(object => object.key))
  } catch (error) {
    out(`The media bucket could not be listed, so the ${recorded.size} recorded media keys were not checked: ${(error as Error).message}`)
    return
  }
  if (!missing.length) {
    out(`All ${recorded.size} media keys the backup recorded are in the media bucket.`)
    return
  }
  out(`${missing.length} of the ${recorded.size} media keys the backup recorded are not in the media bucket now (the bucket is the client's: look in its versions, or restore them from its own backup):`)
  for (const key of missing.slice(0, 50)) out(`  - ${key}`)
  if (missing.length > 50) out(`  ... and ${missing.length - 50} more`)
}

/** Reads a line from the terminal. */
async function askOnTerminal(question: string): Promise<string> {
  const lines = createInterface({ input: process.stdin, output: process.stderr })
  try {
    return await lines.question(question)
  } finally {
    lines.close()
  }
}

/** Switches maintenance mode on in the restored database, as the system (`system: restore` in the audit log). */
export async function maintenanceAfterRestore(db: Database): Promise<void> {
  await switchMaintenanceAsSystem(systemContext(consoleContext(db), 'restore'), true)
}

/** A port that refuses on every call: the console writes to a database no container serves yet (RS10f: ports are registered, not fields). */
const unavailablePort = <T>(message: string): T => new Proxy({} as object, {
  get: () => () => {
    throw new Error(message)
  }
}) as T

/** A context on `db` with no storage, rebuild or messages: the console writes to a database no container serves yet. */
function consoleContext(db: Database): ServiceContext {
  return registerServicePortsFor({
    db,
    actor: null,
    via: 'cli',
    log,
    trace
  }, {
    files: unavailablePort('Storage is not available in the console'),
    rebuild: unavailablePort('Rebuild is not available in the console')
  })
}

/** DATABASE_OWNER_URL, which the restore needs: the running role owns nothing and may not make a table. */
function ownerUrl(config: Config): string {
  if (!config.DATABASE_OWNER_URL) throw new Error('DATABASE_OWNER_URL is not set: the restore runs as the database\'s owner (run it in the admin container)')
  return config.DATABASE_OWNER_URL
}

/**
 * The command's dependencies from the config and the backup key. The owner's address is read only when the database
 * is opened or restored into, so `list`, `check` and `handover` run where it is not set (the worker).
 */
export function restoreDepsFor(config: Config, key: string): RestoreDeps {
  const source = restoreSourceFor(config)
  return {
    config,
    source,
    fromFile: async (path) => {
      if (!key) throw new Error('SHADE_BACKUP_KEY is not set: the backup cannot be opened without it')
      return { target: await tarFileTarget(path), key: parseBackupKey(key) }
    },
    // As the database's owner (decision 0007 point 9): the restore drops and makes the schema again.
    open: () => createDb(ownerUrl(config), { max: 2 }),
    migrations: tx => appliedMigrations(tx, config.MIGRATIONS_DIR),
    close: async (db) => {
      await db.$client.end()
    },
    restoreDatabase: stream => restoreDatabaseInto(config, ownerUrl(config))(stream),
    extractMedia: extractMediaInto(config),
    mediaBucket: config.STORAGE_DRIVER === 's3'
      ? createS3Objects({
          owner: 'media',
          bucket: config.STORAGE_S3_BUCKET,
          region: config.STORAGE_S3_REGION,
          ...(config.STORAGE_S3_ENDPOINT ? { endpoint: config.STORAGE_S3_ENDPOINT } : {}),
          accessKeyId: config.STORAGE_S3_ACCESS_KEY_ID,
          secretAccessKey: config.STORAGE_S3_SECRET_ACCESS_KEY,
          forcePathStyle: config.STORAGE_S3_FORCE_PATH_STYLE,
          ...(config.STORAGE_S3_PREFIX ? { prefix: config.STORAGE_S3_PREFIX } : {}),
          publicBaseUrl: config.storageBaseUrl
        })
      : null,
    secrets: {
      backupKey: source ? Buffer.from(source.key).toString('base64') : key,
      appSecret: config.APP_SECRET,
      ...(config.APP_SECRET_PREVIOUS.length ? { appSecretPrevious: config.APP_SECRET_PREVIOUS.join(',') } : {})
    },
    workerRunning: async () => {
      const redis = createRedisPorts(config.REDIS_URL, { name: 'shade-restore' })
      try {
        await redis.ping(5000)
        return await workerHeartbeatFresh(redis.ports.cache)
      } catch {
        return null
      } finally {
        await redis.close().catch(() => {})
      }
    },
    switchMaintenanceOn: maintenanceAfterRestore,
    clearCaches: () => clearModuleCaches(config.REDIS_URL, 'restore'),
    ask: askOnTerminal,
    out: line => console.log(line)
  }
}

export async function main(argv: string[]): Promise<number> {
  loadEnvFiles()
  // With --from only the key is needed (decision 0007 point 10.7): a key without a bucket is not refused here.
  return runRestore(argv, restoreDepsFor(loadRestoreConfig(), readBackupKey() ?? ''))
}

// Run only when executed directly (the source or the bundled console/restore.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}
