/**
 * Adds a team member of any role from the command line: an admin or an editor (with a password), or an AI account
 * (decision 0010: no password, it works with an MCP token only; `create-token --kind mcp` makes one). For scripts that
 * set an instance up; `create-admin` stays the interactive way into a fresh instance.
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/create-member.mjs`):
 *   create-member --email you@example.org --name "Your Name" --role admin|editor [--custom-role <key>] [--password-stdin]
 *   create-member --email assistant@example.org --name "Assistant" --role ai [--json]
 *
 * An admin's or editor's password is asked on the terminal (twice, without echo), or read from the first line of stdin
 * with `--password-stdin`; there is no `--password <pw>` flag (it would end up in shell history and the process list).
 * The member is made by core's `createTeamMember` as the console (`CLI` in the audit log), with the API's rules.
 * `--json` prints the member made as one object on stdout, `{ id, email, role }`, for a script; what is refused goes to
 * stderr as without it.
 *
 * Exit code: 0 made, 1 refused or failed.
 */
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createTeamMember, isShadeError } from '@shadestack/core/services'
import { createDb } from '@shadestack/core/db'
import { TeamRole, type CreateTeamMemberInput } from '@shadestack/core/schema'
import { readDatabaseUrl } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'
import { consoleContext } from './context.ts'
import { describeDatabase, promptPassword, readFirstLine } from './terminal.ts'

const USAGE = 'usage: create-member --email <email> --name <name> --role admin|editor|ai [--custom-role <key>] [--password-stdin] [--json]'

export interface CreateMemberArgs {
  email: string
  name: string
  role: TeamRole
  customRole?: string
  passwordStdin: boolean
  /** Print the member made as one JSON object on stdout. */
  json: boolean
}

/** Parses the arguments; the values are checked again by the service. */
export function parseCreateMemberArgs(argv: string[]): CreateMemberArgs {
  let values
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        'email': { type: 'string' },
        'name': { type: 'string' },
        'role': { type: 'string' },
        'custom-role': { type: 'string' },
        'password-stdin': { type: 'boolean', default: false },
        'json': { type: 'boolean', default: false }
      },
      strict: true,
      allowPositionals: false
    }))
  } catch (error) {
    throw new Error(`${(error as Error).message}\n${USAGE}`, { cause: error })
  }
  const email = values.email?.trim()
  const name = values.name?.trim()
  if (!email || !name || !values.role) throw new Error(`--email, --name and --role are required\n${USAGE}`)
  const role = TeamRole.safeParse(values.role)
  if (!role.success) throw new Error(`--role must be one of ${TeamRole.options.join(', ')}, not "${values.role}"\n${USAGE}`)
  const customRole = values['custom-role']?.trim()
  if (customRole && role.data !== 'editor') throw new Error('--custom-role is for editors only')
  // An AI account has no password (decision 0010): it works with an MCP token.
  if (role.data === 'ai' && values['password-stdin']) throw new Error('An AI account has no password; make it an MCP token with create-token --kind mcp')
  return { email, name, role: role.data, ...(customRole ? { customRole } : {}), passwordStdin: values['password-stdin'], json: values.json }
}

export interface CreateMemberDeps {
  /** The password, from stdin (`fromStdin`) or the terminal. */
  password: (fromStdin: boolean) => Promise<string>
  /** Core's `createTeamMember`, as the console. */
  create: (input: CreateTeamMemberInput) => Promise<{ id: string, email: string }>
  out: (line: string) => void
  err: (line: string) => void
}

/** Runs the command with its parts given (the tests give their own); returns the exit code. */
export async function runCreateMember(argv: string[], deps: CreateMemberDeps): Promise<number> {
  let args: CreateMemberArgs
  let password: string | undefined
  try {
    args = parseCreateMemberArgs(argv)
    if (args.role !== 'ai') password = await deps.password(args.passwordStdin)
  } catch (error) {
    deps.err((error as Error).message)
    return 1
  }
  if (password === '') {
    deps.err('The password is empty')
    return 1
  }
  try {
    const member = await deps.create({ email: args.email, name: args.name, role: args.role, ...(args.customRole ? { customRole: args.customRole } : {}), ...(password ? { password } : {}) })
    if (args.json) deps.out(JSON.stringify({ id: member.id, email: member.email, role: args.role }))
    else deps.out(args.role === 'ai'
      ? `Created AI account ${member.email} (${member.id}). Give it an MCP token: create-token --email ${member.email} --kind mcp --name <label> --out <file>`
      : `Created ${args.role} ${member.email} (${member.id}). Sign in with this email and password.`)
    return 0
  } catch (error) {
    if (!isShadeError(error)) throw error
    deps.err(`${error.code}: ${error.message}`)
    for (const issue of error.issues ?? []) deps.err(`  ${issue.path}: ${issue.message}`)
    return 1
  }
}

async function main(argv: string[]): Promise<number> {
  loadEnvFiles()
  const url = readDatabaseUrl()
  if (!url) {
    console.error('DATABASE_URL is not set (see .env.example)')
    return 1
  }
  const db = createDb(url, { max: 1 })
  try {
    return await runCreateMember(argv, {
      password: async (fromStdin) => {
        if (fromStdin) return readFirstLine(process.stdin)
        process.stderr.write(`Create a team member in ${describeDatabase(url)}\n`)
        return promptPassword()
      },
      create: input => createTeamMember(consoleContext(db, 'create-member'), input),
      out: line => console.log(line),
      err: line => console.error(line)
    })
  } finally {
    await db.$client.end()
  }
}

// Run only when executed directly (the source or the bundled console/create-member.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}
