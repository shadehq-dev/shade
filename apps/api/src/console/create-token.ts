/**
 * Makes an API token for a team member from the command line (decision 0010): a frontend's build token, a read or
 * data token, an AI account's MCP token or an automation token, without signing in to the admin. For deploy scripts, CI
 * and local tools such as Shade Desk.
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/create-token.mjs`):
 *   create-token --email <member> --kind build|read|mcp|data|automation --name <label> (--out <file> | --stdout | --json)
 *     [--expires <date>]             when it stops working (ISO 8601); required for automation, else never
 *     [--grant <collection>=read|write …]   data tokens: the collections it may reach
 *     [--action <action> …]          automation tokens: what it may do, of the member's own actions
 *
 * The token is shown once and never again, so it goes where it was asked to: a new file readable by its owner only
 * (`--out`, never over an existing file), stdout (`--stdout`) for a script that captures it, or one JSON object on
 * stdout (`--json`): `{ id, token, prefix, kind, name, member: { id, email }, expiresAt }`, the token only there. Without
 * one of them nothing is made. The log goes to stderr, so stdout holds the token only. The token is made by core's own service with its checks: an MCP token only for an `ai` member, an automation
 * token as the member it belongs to (with the member's own actions and the actions automation may never hold).
 * The installed plugins are loaded first, as `export` loads them, so a plugin's actions and collections can be given.
 * Audited `tokens.manage`, via the console.
 *
 * Exit code: 0 made, 1 refused or failed.
 */
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { eq } from 'drizzle-orm'
import { configureLog, createApiToken, isShadeError, type ServiceContext } from '@shadestack/core/services'
import { createDb } from '@shadestack/core/db'
import { teamMembers } from '@shadestack/core/tables'
import { CreateApiTokenInput, type Actor } from '@shadestack/core/schema'
import { loadConfig } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'
import { CONSOLE_ACTOR, consoleContext } from './context.ts'
import { loadConsolePlugins } from './plugins.ts'

const USAGE = 'usage: create-token --email <member> --kind build|read|mcp|data|automation --name <label> (--out <file> | --stdout | --json) [--expires <date>] [--grant <collection>=read|write] [--action <action>]'

/** The kinds the console makes: core's, without `program` (a program's token comes with its approval). */
const KINDS = CreateApiTokenInput.shape.kind.options

export interface CreateTokenArgs {
  email: string
  kind: (typeof KINDS)[number]
  name: string
  expiresAt: string | null
  grants: Record<string, 'read' | 'write'>
  actions: string[]
  /** Where the token goes: a new file, stdout, or stdout in one JSON object. */
  to: { file: string } | 'stdout' | 'json'
}

/** Parses the arguments; the values are checked again by the service. */
export function parseCreateTokenArgs(argv: string[]): CreateTokenArgs {
  let values
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        email: { type: 'string' },
        kind: { type: 'string' },
        name: { type: 'string' },
        expires: { type: 'string' },
        grant: { type: 'string', multiple: true },
        action: { type: 'string', multiple: true },
        out: { type: 'string' },
        stdout: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false }
      },
      strict: true,
      allowPositionals: false
    }))
  } catch (error) {
    throw new Error(`${(error as Error).message}\n${USAGE}`, { cause: error })
  }
  const email = values.email?.trim()
  const name = values.name?.trim()
  if (!email || !name || !values.kind) throw new Error(`--email, --kind and --name are required\n${USAGE}`)
  const kind = KINDS.find(known => known === values.kind)
  if (!kind) throw new Error(`--kind must be one of ${KINDS.join(', ')}, not "${values.kind}"\n${USAGE}`)
  if ([!!values.out, values.stdout, values.json].filter(Boolean).length !== 1) throw new Error(`Say where the token goes, once: --out <file>, --stdout or --json (it is shown once)\n${USAGE}`)
  let expiresAt: string | null = null
  if (values.expires) {
    const at = new Date(values.expires)
    if (Number.isNaN(at.getTime())) throw new Error(`--expires is not a date: "${values.expires}"`)
    expiresAt = at.toISOString()
  }
  const grants: Record<string, 'read' | 'write'> = {}
  for (const grant of values.grant ?? []) {
    const [collection, access] = grant.split('=')
    if (!collection || (access !== 'read' && access !== 'write')) throw new Error(`--grant is <collection>=read or <collection>=write, not "${grant}"`)
    grants[collection] = access
  }
  return { email, kind, name, expiresAt, grants, actions: values.action ?? [], to: values.out ? { file: values.out } : values.json ? 'json' : 'stdout' }
}

/** A team member as the command needs them: to find the token's owner and, for automation, act as them. */
export interface Member {
  id: string
  email: string
  name: string
  role: Actor['role']
  customRole: string | null
}

export interface CreateTokenDeps {
  /** Loads the plugins; resolves to the names of those that could not be loaded or are on but not installed. */
  plugins: () => Promise<{ leftOut: string[] }>
  member: (email: string) => Promise<Member | null>
  /** Core's `createApiToken`, as `actor`. */
  create: (actor: Actor, input: CreateApiTokenInput) => Promise<{ id: string, raw: string, prefix: string }>
  /** Writes a new file readable by its owner only; throws when it exists. */
  writeSecret: (file: string, text: string) => void
  out: (line: string) => void
  err: (line: string) => void
}

/** Runs the command with its parts given (the tests give their own); returns the exit code. */
export async function runCreateToken(argv: string[], deps: CreateTokenDeps): Promise<number> {
  let args: CreateTokenArgs
  try {
    args = parseCreateTokenArgs(argv)
  } catch (error) {
    deps.err((error as Error).message)
    return 1
  }
  const member = await deps.member(args.email.toLowerCase())
  if (!member) {
    deps.err(`No team member has the email ${args.email}`)
    return 1
  }
  // A plugin's actions and collections exist only once it is loaded; one left out is named, and core's service then
  // refuses what it would have given.
  const { leftOut } = await deps.plugins()
  if (leftOut.length) deps.err(`Not loaded: ${leftOut.join(', ')} (could not be loaded, or switched on but not installed here). The log says why.`)
  // An automation token always acts as the member who makes it (decision 0010 point 14): the console makes it as them.
  // Every other kind is made by the console's admin actor for the member.
  const actor: Actor = args.kind === 'automation'
    ? { id: member.id, role: member.role, name: member.name, ...(member.role === 'editor' && member.customRole ? { customRole: member.customRole } : {}) }
    : CONSOLE_ACTOR
  let made: { id: string, raw: string, prefix: string }
  try {
    made = await deps.create(actor, {
      name: args.name,
      kind: args.kind,
      ...(args.kind === 'automation' ? {} : { teamMemberId: member.id }),
      expiresAt: args.expiresAt,
      grants: args.grants,
      actions: args.actions
    })
  } catch (error) {
    if (!isShadeError(error)) throw error
    deps.err(`${error.code}: ${error.message}`)
    for (const issue of error.issues ?? []) deps.err(`  ${issue.path}: ${issue.message}`)
    return 1
  }
  if (args.to === 'stdout') {
    deps.out(made.raw)
    return 0
  }
  if (args.to === 'json') {
    deps.out(JSON.stringify({ id: made.id, token: made.raw, prefix: made.prefix, kind: args.kind, name: args.name, member: { id: member.id, email: member.email }, expiresAt: args.expiresAt }))
    return 0
  }
  try {
    deps.writeSecret(args.to.file, `${made.raw}\n`)
  } catch (error) {
    // Made but not written: say which token to revoke, by its prefix (never the token itself).
    deps.err(`The ${args.kind} token was made (${made.prefix}…) but could not be written to ${args.to.file}: ${(error as Error).message}. Revoke it in the admin.`)
    return 1
  }
  deps.err(`Wrote a ${args.kind} token for ${member.email} (${made.prefix}…) to ${resolve(args.to.file)}, readable by you only.`)
  return 0
}

/** The command's parts on a real database: core's service, and the token written or printed. */
export function databaseDeps(db: ServiceContext['db'], plugins: CreateTokenDeps['plugins'], print: Pick<CreateTokenDeps, 'out' | 'err'> = { out: line => console.log(line), err: line => console.error(line) }): CreateTokenDeps {
  return {
    plugins,
    member: async (email) => {
      const [row] = await db.select().from(teamMembers).where(eq(teamMembers.email, email))
      return row ? { id: row.id, email: row.email, name: row.name, role: row.role, customRole: row.customRole } : null
    },
    create: async (actor, input) => {
      const { raw, token } = await createApiToken(consoleContext(db, 'create-token', actor), input)
      return { id: token.id, raw, prefix: token.prefix }
    },
    // Readable by its owner only (on Linux and macOS; on Windows its folder's access rules apply), never over a file.
    writeSecret: (file, text) => writeFileSync(file, text, { mode: 0o600, flag: 'wx' }),
    ...print
  }
}

async function main(argv: string[]): Promise<number> {
  loadEnvFiles()
  // The plugins' loading logs; stdout holds the token only.
  configureLog({ write: line => process.stderr.write(`${line}\n`) })
  const config = loadConfig()
  const db = createDb(config.DATABASE_URL, { max: 1 })
  try {
    return await runCreateToken(argv, databaseDeps(db, () => loadConsolePlugins(config, db)))
  } finally {
    await db.$client.end()
  }
}

// Run only when executed directly (the source or the bundled console/create-token.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}
