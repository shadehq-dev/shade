/**
 * Creates the first admin (or any admin) from the command line — the way into a fresh instance.
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/create-admin.mjs`):
 *   pnpm create-admin                                         asks for the email, name and password
 *   pnpm create-admin --email you@example.com --name "Your Name"   asks for the password only
 *   echo "$PASSWORD" | node console/create-admin.mjs --email you@example.com --name "You" --password-stdin
 *
 * On a terminal, what the flags leave out is asked for, and each answer is checked with the same rules as the API
 * (`CreateTeamMemberInput`, `Password`) and asked again until it passes; the password is asked twice without echo, again
 * when the two differ. Without a terminal (or with `--password-stdin`) `--email` and `--name` are required. There
 * is deliberately no `--password <pw>` flag: it would end up in shell history and the process list.
 *
 * Flow: read DATABASE_URL first (`pnpm create-admin` loads ../../.env), so nothing is typed in vain; then the
 * answers; then `createTeamMember` as the synthetic system actor via `cli` — the service validates, hashes and audits.
 * Prints the new user's email and id; on a ShadeError prints `CODE: message` and its issues and exits 1. Always
 * closes the connection.
 */
import { createInterface } from 'node:readline'
import { createInterface as createPrompt } from 'node:readline/promises'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import type * as z from 'zod'
import { createTeamMember, isShadeError, log, trace, noopHooks, SYSTEM_ACTOR_ID, type ServiceContext } from '@shadestack/core/services'
import { createDb } from '@shadestack/core/db'
import { CreateTeamMemberInput, Password } from '@shadestack/core/schema'
import { readDatabaseUrl } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'

const USAGE = 'usage: create-admin [--email you@example.com] [--name "Your Name"] [--password-stdin]'

export interface CreateAdminArgs {
  /** Missing only when it can be asked for (a terminal). */
  email?: string
  name?: string
  /** Read the password from the first line of stdin instead of prompting. */
  passwordStdin: boolean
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
        'password-stdin': { type: 'boolean', default: false }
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
  return { ...(email ? { email } : {}), ...(name ? { name } : {}), passwordStdin }
}

/** Why an answer is refused (the first issue of the API's own rule), or null when it passes. */
export function problemWith(rule: z.ZodType, value: string): string | null {
  const result = rule.safeParse(value)
  return result.success ? null : (result.error.issues[0]?.message ?? 'Not valid')
}

/** Asks on the terminal (visible) until the answer passes the rule. */
async function ask(question: string, rule: z.ZodType): Promise<string> {
  for (;;) {
    const prompt = createPrompt({ input: process.stdin, output: process.stderr })
    const cancelled = new Promise<never>((_, reject) => prompt.once('SIGINT', () => reject(new Error('Cancelled'))))
    try {
      const answer = (await Promise.race([prompt.question(question), cancelled])).trim()
      const problem = problemWith(rule, answer)
      if (!problem) return answer
      process.stderr.write(`  ${problem}\n`)
    } finally {
      prompt.close()
    }
  }
}

/** Reads the first line of a stream (the password piped in with --password-stdin). */
export async function readFirstLine(input: NodeJS.ReadableStream): Promise<string> {
  const lines = createInterface({ input, crlfDelay: Infinity })
  try {
    for await (const line of lines) return line
    return ''
  } finally {
    lines.close()
  }
}

/** Reads one line from the terminal without echoing it. */
function readHidden(prompt: string): Promise<string> {
  const stdin = process.stdin
  process.stderr.write(prompt)
  stdin.setRawMode(true)
  stdin.setEncoding('utf8')
  stdin.resume()
  return new Promise((resolve, reject) => {
    let value = ''
    const finish = () => {
      stdin.off('data', onData)
      stdin.setRawMode(false)
      stdin.pause()
      process.stderr.write('\n')
    }
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n' || char === '\u0004') {
          finish()
          resolve(value)
          return
        }
        if (char === '\u0003') {
          finish()
          reject(new Error('Cancelled'))
          return
        }
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1)
        else value += char
      }
    }
    stdin.on('data', onData)
  })
}

/** Interactive password prompt (no echo): asked until it passes the API's rule and is typed the same twice. */
export async function promptPassword(): Promise<string> {
  if (!process.stdin.isTTY) throw new Error('stdin is not a terminal: pipe the password in with --password-stdin')
  for (;;) {
    const first = await readHidden('Password (at least 12 characters): ')
    const problem = problemWith(Password, first)
    if (problem) {
      process.stderr.write(`  ${problem}\n`)
      continue
    }
    if (await readHidden('Repeat password: ') === first) return first
    process.stderr.write('  The passwords differ; type it again.\n')
  }
}

/** The database as host, port and name, without the credentials: so it is clear where the admin goes. */
export function describeDatabase(url: string): string {
  try {
    const { hostname, port, pathname } = new URL(url)
    return `${hostname}${port ? `:${port}` : ''}${pathname}`
  } catch {
    return 'the database in DATABASE_URL'
  }
}

const unavailable = (what: string) => () => {
  throw new Error(`${what} is not available in create-admin`)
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
  try {
    const args = parseCreateAdminArgs(argv, { interactive: !!process.stdin.isTTY })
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
  const ctx: ServiceContext = {
    db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'cli',
    get files(): never {
      return unavailable('Storage')()
    },
    get rebuild(): never {
      return unavailable('Rebuild')()
    },
    hooks: noopHooks,
    log,
    trace
  }
  try {
    const user = await createTeamMember(ctx, { email, name, role: 'admin', password })
    console.log(`Created admin ${user.email} (${user.id}). Sign in with this email and password.`)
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
