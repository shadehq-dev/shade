/**
 * Creates the first admin (or any admin) from the command line — the way into a fresh instance.
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/create-admin.mjs …`):
 *   pnpm create-admin --email you@example.com --name "Your Name"
 *   echo "$PASSWORD" | node console/create-admin.mjs --email you@example.com --name "You" --password-stdin
 *
 * Without `--password-stdin` the password is prompted twice on the terminal without echo. There is deliberately
 * no `--password <pw>` flag: it would end up in shell history and the process list.
 *
 * Flow: parse the arguments, read DATABASE_URL (`pnpm create-admin` loads ../../.env), then call `createUser` as
 * the synthetic system actor via `cli` — the service validates, hashes and audits. Prints the new user's id and
 * email; on a ShadeError prints `CODE: message` and its issues and exits 1. Always closes the connection.
 */
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createUser, isShadeError, noopHooks, SYSTEM_ACTOR_ID, type ServiceContext } from '@shadecms/shade/core'
import { createDb } from '@shadecms/shade/db'
import { readDatabaseUrl } from '../config'
import { loadEnvFiles } from '../env-file'

const USAGE = 'usage: create-admin --email you@example.com --name "Your Name" [--password-stdin]'

export interface CreateAdminArgs {
  email: string
  name: string
  /** Read the password from the first line of stdin instead of prompting. */
  passwordStdin: boolean
}

/** Parses and minimally checks the CLI arguments; the service validates the values. */
export function parseCreateAdminArgs(argv: string[]): CreateAdminArgs {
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
  const email = values.email?.trim()
  const name = values.name?.trim()
  if (!email || !name) throw new Error(`--email and --name are required\n${USAGE}`)
  return { email, name, passwordStdin: values['password-stdin'] }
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

/** Interactive password prompt (no echo), asked twice and compared. Refuses without a terminal. */
export async function promptPassword(): Promise<string> {
  if (!process.stdin.isTTY) throw new Error('stdin is not a terminal: pipe the password in with --password-stdin')
  const first = await readHidden('Password: ')
  const second = await readHidden('Repeat password: ')
  if (first !== second) throw new Error('Passwords do not match')
  return first
}

const unavailable = (what: string) => () => {
  throw new Error(`${what} is not available in create-admin`)
}

/** Runs the command; returns the exit code. */
export async function main(argv: string[]): Promise<number> {
  let args: CreateAdminArgs
  let password: string
  try {
    args = parseCreateAdminArgs(argv)
    password = args.passwordStdin ? await readFirstLine(process.stdin) : await promptPassword()
  } catch (error) {
    console.error((error as Error).message)
    return 1
  }
  if (!password) {
    console.error('The password is empty')
    return 1
  }

  // SHADE_ENV_FILE on a self-hosted server, the repository's .env in development (env-file.ts).
  loadEnvFiles()
  const url = readDatabaseUrl()
  if (!url) {
    console.error('DATABASE_URL is not set (see .env.example)')
    return 1
  }
  const db = createDb(url, { max: 1 })
  const ctx: ServiceContext = {
    db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'cli',
    get storage(): never {
      return unavailable('Storage')()
    },
    get deploy(): never {
      return unavailable('Deploy')()
    },
    hooks: noopHooks
  }
  try {
    const user = await createUser(ctx, { email: args.email, name: args.name, role: 'admin', password })
    console.log(`Created admin ${user.email} (${user.id})`)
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

// Run only when executed directly (tsx or the bundled console/create-admin.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}
