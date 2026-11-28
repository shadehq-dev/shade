/**
 * Generates the instance's secrets in SHADE_SECRETS_DIR that are neither set nor there yet (decision 0004 point 17),
 * the database's own passwords included, and exits. deploy/compose.yml runs it once before Postgres and Redis start, so
 * they read their passwords from the same folder as the API. Running it again changes nothing that is there. It prints
 * the names only, never a value. It first removes what a generation stopped halfway left aside, and warns when it
 * generates a database password now: a Postgres that already holds data keeps the password it was first started with.
 *
 * Usage (in the production container: `node console/generate-secrets.mjs`), with SHADE_SECRETS_DIR set.
 *
 * Exit code: 0 every secret is set or in the folder, 1 SHADE_SECRETS_DIR is not set or a secret could not be written.
 */
import { pathToFileURL } from 'node:url'
import { DATABASE_PASSWORDS, readOrCreateSecretFile, readSecretFile, removeLeftovers, resolveSecrets } from '../instance-secrets.ts'

export interface GenerateDeps {
  env: NodeJS.ProcessEnv
  out: (line: string) => void
  err: (line: string) => void
}

/** Runs the command with its parts given (the tests give their own); returns the exit code. */
export function runGenerateSecrets(deps: GenerateDeps): number {
  const dir = deps.env.SHADE_SECRETS_DIR
  if (!dir) {
    deps.err('SHADE_SECRETS_DIR is not set: the folder where the instance keeps the secrets it generates')
    return 1
  }
  const made: string[] = []
  try {
    const leftovers = removeLeftovers(dir)
    if (leftovers.length) deps.out(`Removed what an earlier start left halfway: ${leftovers.join(', ')}.`)
    const sources = resolveSecrets({ ...deps.env }, (secret) => {
      const existing = readSecretFile(dir, secret)
      if (existing !== null) return existing
      made.push(secret.name)
      return readOrCreateSecretFile(dir, secret)
    }, null)
    const set = sources.filter(source => source.origin === 'set').map(source => source.name)
    const kept = sources.filter(source => source.origin === 'generated' && !made.includes(source.name)).map(source => source.name)
    if (made.length) deps.out(`Generated: ${made.join(', ')}.`)
    if (kept.length) deps.out(`Kept from an earlier start: ${kept.join(', ')}.`)
    if (set.length) deps.out(`Set in the environment, so not generated: ${set.join(', ')}.`)
    const database = made.filter(name => DATABASE_PASSWORDS.includes(name))
    if (database.length) deps.err(`Warning: ${database.join(', ')} generated now. If its database already holds data (its volume is older than this folder), it keeps the password it was first started with and refuses the new one: set ${database.join(', ')} to that password, which wins over the file. On a new instance, nothing to do.`)
    return 0
  } catch (error) {
    deps.err((error as Error).message)
    return 1
  }
}

// Run only when executed directly (the source or the bundled console/generate-secrets.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runGenerateSecrets({ env: process.env, out: line => console.log(line), err: line => console.error(line) })
}
