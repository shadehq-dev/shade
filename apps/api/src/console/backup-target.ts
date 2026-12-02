/**
 * Sets where the built-in backups go and the bucket's keys (decision 0007 point 9.1), in the instance's backup secrets
 * folder (decision 0004 point 17: the `secrets-backup` volume, which only the admin and the worker mount), so the public
 * container never holds them, even on a host that gives every container every variable (Coolify).
 *
 * Usage (in the admin container: `node console/backup-target.mjs`):
 *   backup-target show                  where the target comes from, by variable; never a key
 *   backup-target set --url s3://<bucket>[/<prefix>] --access-key-id <id> [--endpoint <https address>] [--region <region>]
 *     [--path-style] [--secret-stdin] [--skip-check] [--no-audit]
 *   backup-target clear [--no-audit]    removes the file: backups stop unless the environment sets a target
 *
 * The secret access key is asked on the terminal without echo, or read from the first line of stdin with
 * `--secret-stdin`; never from a flag, which a shell's history and the process list keep. Before saving, the target is
 * checked with the API's own rules and the bucket asked for its backups (`--skip-check` saves without asking it). The
 * file is written whole, readable by the image's user only (backup-target.ts), and the change is audited as the console
 * (`CLI`) before it is saved: the bucket's address and the service's, never a key. Without the audit log nothing is
 * saved; `--no-audit` saves without it, for recovery only (a restore before the database is up), and says so. A save
 * that fails after the change was recorded is recorded as failed in a second row. A variable set in the environment wins over its line in
 * the file, as with the generated secrets: the command says which do. The admin and the worker read the file when they
 * start, so restart both afterwards.
 *
 * Exit code: 0 done, 1 refused or failed.
 */
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createDb } from '@shadestack/core/db'
import { listBackups, recordBackupTargetChange, type BackupTargetChange, type RestoreSource } from '@shadestack/core/services'
import { backupTargetPath, backupTargetProblem, backupTargetSources, removeBackupTargetFile, resolveBackupTarget, writeBackupTargetFile, type BackupTargetSource, type BackupTargetValues } from '../backup-target.ts'
import { restoreSourceFor } from '../bootstrap/backups.ts'
import { readConfig, readDatabaseUrl, SECRET_ENV_NAME, type Config } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'
import { roleOf } from '../instance-secrets.ts'
import { consoleContext } from './context.ts'
import { hideSecrets, secretsOf } from './secrets.ts'
import { readFirstLine, readHidden } from './terminal.ts'

const USAGE = 'usage: backup-target show | set --url s3://<bucket>[/<prefix>] --access-key-id <id> [--endpoint <url>] [--region <region>] [--path-style] [--secret-stdin] [--skip-check] [--no-audit] | clear [--no-audit]'

export type BackupTargetArgs = { command: 'show' } | { command: 'clear', noAudit: boolean } | { command: 'set', values: BackupTargetValues, secretStdin: boolean, skipCheck: boolean, noAudit: boolean }

/** Parses the arguments; the values are checked again with the API's rules before anything is saved. */
export function parseBackupTargetArgs(argv: string[]): BackupTargetArgs {
  const [command, ...rest] = argv
  if (command === 'show' && !rest.length) return { command }
  if (command === 'clear' && rest.length <= 1 && rest.every(arg => arg === '--no-audit')) return { command, noAudit: rest.length === 1 }
  if (command !== 'set') throw new Error(USAGE)
  let values
  try {
    ({ values } = parseArgs({
      args: rest,
      options: {
        'url': { type: 'string' },
        'access-key-id': { type: 'string' },
        'endpoint': { type: 'string', default: '' },
        'region': { type: 'string', default: '' },
        'path-style': { type: 'boolean', default: false },
        'secret-stdin': { type: 'boolean', default: false },
        'skip-check': { type: 'boolean', default: false },
        'no-audit': { type: 'boolean', default: false }
      },
      strict: true,
      allowPositionals: false
    }))
  } catch (error) {
    throw new Error(`${(error as Error).message}\n${USAGE}`, { cause: error })
  }
  const url = values.url?.trim()
  const keyId = values['access-key-id']?.trim()
  if (!url || !keyId) throw new Error(`--url and --access-key-id are required\n${USAGE}`)
  return {
    command: 'set',
    values: {
      SHADE_BACKUP_URL: url,
      SHADE_BACKUP_S3_ACCESS_KEY_ID: keyId,
      SHADE_BACKUP_S3_ENDPOINT: values.endpoint.trim(),
      SHADE_BACKUP_S3_REGION: values.region.trim(),
      SHADE_BACKUP_S3_FORCE_PATH_STYLE: values['path-style'] ? 'true' : ''
    },
    secretStdin: values['secret-stdin'],
    skipCheck: values['skip-check'],
    noAudit: values['no-audit']
  }
}

export interface BackupTargetDeps {
  env: NodeJS.ProcessEnv
  /** Where this process's target came from at its start (`readEnvFiles`). */
  sources: readonly BackupTargetSource[]
  /** Why the file could not be read at the start, if it could not: `set` and `clear` replace or remove it all the same. */
  problem?: string | null
  /** The secret access key, asked without echo or piped in. */
  secret: (fromStdin: boolean) => Promise<string>
  /** The backups the bucket lists, to check that it answers with these keys. */
  list: (source: RestoreSource) => Promise<number>
  /** Records the change in the audit log as the console. */
  audit: (change: BackupTargetChange) => Promise<void>
  out: (line: string) => void
  err: (line: string) => void
}

/** The environment as it was before the file filled it: what the host sets, which wins over the file. */
function hostEnvironment(env: NodeJS.ProcessEnv, sources: readonly BackupTargetSource[]): NodeJS.ProcessEnv {
  const fromFile = new Set<string>(sources.filter(source => source.origin === 'file').map(source => source.name))
  return Object.fromEntries(Object.entries(env).filter(([name]) => !fromFile.has(name)))
}

const ORIGIN_TEXT = { environment: 'set in the environment', file: 'from the file', unset: 'not set' } as const

/** Runs the command with its parts given (the tests give their own); returns the exit code. */
export async function runBackupTarget(argv: string[], deps: BackupTargetDeps): Promise<number> {
  let args: BackupTargetArgs
  try {
    args = parseBackupTargetArgs(argv)
  } catch (error) {
    deps.err((error as Error).message)
    return 1
  }
  const dir = deps.env.SHADE_SECRETS_DIR
  if (roleOf(deps.env) === 'public') {
    deps.err('The public container reads no backup settings: run this in the admin container.')
    return 1
  }
  if (args.command === 'show') {
    for (const source of deps.sources) {
      const value = deps.env[source.name]
      const shown = source.origin !== 'unset' && value && !SECRET_ENV_NAME.test(source.name) ? `: ${value}` : ''
      deps.out(`${source.name}: ${ORIGIN_TEXT[source.origin]}${shown}`)
    }
    if (dir) deps.out(`The file: ${backupTargetPath(dir)}. A variable set in the environment wins over its line in the file.`)
    if (deps.problem) {
      deps.err(`The file cannot be used: ${deps.problem}`)
      return 1
    }
    return 0
  }
  if (!dir) {
    deps.err('SHADE_SECRETS_DIR is not set, so there is no backup secrets folder: set the target in the environment (SHADE_BACKUP_URL and the bucket\'s keys) instead.')
    return 1
  }
  const host = hostEnvironment(deps.env, deps.sources)
  if (args.command === 'clear') {
    if (!existsSync(backupTargetPath(dir))) {
      deps.out('There is no backup target file: nothing to remove.')
      return 0
    }
    const change: BackupTargetChange = { target: null, endpoint: null }
    if (!await recordedFirst(deps, change, args.noAudit)) return 1
    let removed: boolean
    try {
      removed = removeBackupTargetFile(dir)
    } catch (error) {
      deps.err((error as Error).message)
      await recordFailure(deps, change, args.noAudit)
      return 1
    }
    // Gone meanwhile (another clear): the file is removed all the same, as the audit log says.
    deps.out(removed ? `Removed ${backupTargetPath(dir)}.` : `${backupTargetPath(dir)} was removed meanwhile.`)
    deps.out(host.SHADE_BACKUP_URL ? 'SHADE_BACKUP_URL is still set in the environment, so backups go on there after a restart.' : 'Restart the admin and the worker: backups stop then.')
    return 0
  }
  let secret: string
  try {
    secret = (await deps.secret(args.secretStdin)).trim()
  } catch (error) {
    deps.err((error as Error).message)
    return 1
  }
  if (!secret) {
    deps.err('The secret access key is empty')
    return 1
  }
  const values: BackupTargetValues = { ...args.values, SHADE_BACKUP_S3_SECRET_ACCESS_KEY: secret }
  // What the admin and the worker will start with: the host's variables, then the new file.
  const next = { ...host }
  const sources = resolveBackupTarget(next, values)
  const hidden = [...secretsOf(next), secret]
  const read = readConfig(next)
  if ('problems' in read) {
    for (const problem of read.problems) deps.err(hideSecrets(problem, hidden))
    deps.err('Nothing was saved.')
    return 1
  }
  const config: Config = read.config
  const source = restoreSourceFor(config)
  if (!source) {
    deps.err('The target does not switch backups on: nothing was saved.')
    return 1
  }
  if (!args.skipCheck) {
    try {
      const count = await deps.list(source)
      deps.out(`The bucket answered: ${count} backup${count === 1 ? '' : 's'} in it.`)
    } catch (error) {
      deps.err(`The bucket did not answer with these settings: ${hideSecrets((error as Error).message, hidden)}. Nothing was saved (--skip-check saves without asking it).`)
      return 1
    }
  }
  const change: BackupTargetChange = { target: config.SHADE_BACKUP_URL, endpoint: config.SHADE_BACKUP_S3_ENDPOINT || null }
  if (!await recordedFirst(deps, change, args.noAudit, hidden)) return 1
  try {
    writeBackupTargetFile(dir, values)
  } catch (error) {
    deps.err((error as Error).message)
    await recordFailure(deps, change, args.noAudit)
    return 1
  }
  deps.out(`Saved where backups go (${config.SHADE_BACKUP_URL}) in ${backupTargetPath(dir)}.`)
  const overridden = sources.filter(each => each.origin === 'environment').map(each => each.name)
  if (overridden.length) deps.out(`Set in the environment, which wins over the file: ${overridden.join(', ')}.`)
  deps.out('Restart the admin and the worker so they read it.')
  return 0
}

/**
 * Records the change in the audit log before anything is saved; false (refused, with why) when it cannot be. With
 * `--no-audit` nothing is recorded and a warning says so.
 */
async function recordedFirst(deps: BackupTargetDeps, change: BackupTargetChange, noAudit: boolean, hidden: string[] = []): Promise<boolean> {
  if (noAudit) {
    deps.err('Warning: --no-audit: this change is not recorded in the audit log. Use it for recovery only, when the database is not up.')
    return true
  }
  try {
    await deps.audit(change)
    return true
  } catch (error) {
    deps.err(`The change could not be recorded in the audit log (${hideSecrets((error as Error).message, hidden)}), so nothing was saved. For recovery only, when the database is not up, --no-audit saves without it.`)
    return false
  }
}

/** A save that failed after its change was recorded: a second row says so (a failure to write it is only said). */
async function recordFailure(deps: BackupTargetDeps, change: BackupTargetChange, noAudit: boolean): Promise<void> {
  if (noAudit) return
  try {
    await deps.audit({ ...change, failed: true })
  } catch (error) {
    deps.err(`Warning: the audit log records the change, and the failure could not be added to it (${(error as Error).message}).`)
  }
}

/** The secret access key: from the first line of stdin, or asked on the terminal without echo. */
async function readSecretKey(fromStdin: boolean): Promise<string> {
  if (fromStdin) return readFirstLine(process.stdin)
  if (!process.stdin.isTTY) throw new Error('stdin is not a terminal: pipe the secret access key in with --secret-stdin')
  return readHidden('Secret access key: ')
}

async function main(argv: string[]): Promise<number> {
  // Reads only: a secret not generated yet is not made here. A target file that cannot be used is reported, so that
  // set and clear can replace or remove it.
  loadEnvFiles(process.env, { generate: false, backupTarget: 'report' })
  const url = readDatabaseUrl()
  const db = url ? createDb(url, { max: 1 }) : null
  try {
    return await runBackupTarget(argv, {
      env: process.env,
      sources: backupTargetSources(),
      problem: backupTargetProblem(),
      secret: readSecretKey,
      list: async source => (await listBackups(source)).length,
      audit: async (change) => {
        if (!db) throw new Error('DATABASE_URL is not set')
        await recordBackupTargetChange(consoleContext(db, 'backup-target'), change)
      },
      out: line => console.log(line),
      err: line => console.error(line)
    })
  } finally {
    await db?.$client.end()
  }
}

// Run only when executed directly (the source or the bundled console/backup-target.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}
