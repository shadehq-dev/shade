/**
 * Creates the first admin (or any admin) from the command line — the way into a fresh instance.
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/create-admin.mjs`):
 *   pnpm create-admin                                         asks for the email, name and password
 *   pnpm create-admin --email you@example.com --name "Your Name"   asks for the password only
 *   echo "$PASSWORD" | node console/create-admin.mjs --email you@example.com --name "You" --password-stdin [--json]
 *
 * On a terminal, what the flags leave out is asked for, and each answer is checked with the same rules as the API
 * (`CreateTeamMemberInput`, `Password`) and asked again until it passes; the password is asked twice without echo, again
 * when the two differ. Without a terminal (or with `--password-stdin`) `--email` and `--name` are required. There
 * is deliberately no `--password <pw>` flag: it would end up in shell history and the process list.
 *
 * Flow: read DATABASE_URL first (`pnpm create-admin` loads ../../.env), so nothing is typed in vain; then the
 * answers; then `createTeamMember` as the synthetic system actor via `cli` — the service validates, hashes and audits.
 * Prints the new user's email and id, or with `--json` one object on stdout, `{ id, email, role }`, for a script; on a
 * ShadeError prints `CODE: message` and its issues on stderr and exits 1. Always closes the connection.
 */
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createTeamMember, isShadeError } from '@shadestack/core/services'
import { createDb } from '@shadestack/core/db'
import { CreateTeamMemberInput } from '@shadestack/core/schema'
import { readDatabaseUrl } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'
import { consoleContext } from './context.ts'
import { ask, describeDatabase, promptPassword, readFirstLine } from './terminal.ts'

const USAGE = 'usage: create-admin [--email you@example.com] [--name "Your Name"] [--password-stdin] [--json]'

export interface CreateAdminArgs {
  /** Missing only when it can be asked for (a terminal). */
  email?: string
  name?: string
  /** Read the password from the first line of stdin instead of prompting. */
  passwordStdin: boolean
  /** Print the admin made as one JSON object on stdout. */
  json: boolean
}

/**
 * Parses the CLI arguments. `interactive` (a terminal, no `--password-stdin`): a missing email or name is asked for
 * later; otherwise both are required. The values themselves are checked when asked, and by the service.
 */
export function parseCreateAdminArgs(argv: string[], { interactive = false } = {}): CreateAdminArgs {
  let values
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        'email': { type: 'string' },
        'name': { type: 'string' },
        'password-stdin': { type: 'boolean', default: false },
        'json': { type: 'boolean', default: false }
      },
      strict: true,
      allowPositionals: false
    }))
  } catch (error) {
    throw new Error(`${(error as Error).message}\n${USAGE}`, { cause: error })
  }
  const email = values.email?.trim() || undefined
  const name = values.name?.trim() || undefined
  const passwordStdin = values['password-stdin']
  if ((!email || !name) && (!interactive || passwordStdin)) throw new Error(`--email and --name are required without a terminal\n${USAGE}`)
  return { ...(email ? { email } : {}), ...(name ? { name } : {}), passwordStdin, json: values.json }
}

/** Runs the command; returns the exit code. */
export async function main(argv: string[]): Promise<number> {
  // SHADE_ENV_FILE on a self-hosted server, the repository's .env in development (env-file.ts). Read first, so
  // nothing is typed before it is clear there is a database to write to.
  loadEnvFiles()
  const url = readDatabaseUrl()
  if (!url) {
    console.error('DATABASE_URL is not set (see .env.example)')
    return 1
  }

  let email: string
  let name: string
  let password: string
  let json: boolean
  try {
    const args = parseCreateAdminArgs(argv, { interactive: !!process.stdin.isTTY })
    json = args.json
    if (!args.passwordStdin) process.stderr.write(`Create an admin in ${describeDatabase(url)}\n`)
    email = args.email ?? await ask('Email: ', CreateTeamMemberInput.shape.email)
    name = args.name ?? await ask('Name: ', CreateTeamMemberInput.shape.name)
    password = args.passwordStdin ? await readFirstLine(process.stdin) : await promptPassword()
  } catch (error) {
    console.error((error as Error).message)
    return 1
  }
  if (!password) {
    console.error('The password is empty')
    return 1
  }

  const db = createDb(url, { max: 1 })
  const ctx = consoleContext(db, 'create-admin')
  try {
    const user = await createTeamMember(ctx, { email, name, role: 'admin', password })
    console.log(json
      ? JSON.stringify({ id: user.id, email: user.email, role: 'admin' })
      : `Created admin ${user.email} (${user.id}). Sign in with this email and password.`)
    return 0
  } catch (error) {
    if (!isShadeError(error)) throw error
    console.error(`${error.code}: ${error.message}`)
    for (const issue of error.issues ?? []) console.error(`  ${issue.path}: ${issue.message}`)
    return 1
  } finally {
    await db.$client.end()
  }
}

// Run only when executed directly (the source or the bundled console/create-admin.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}
