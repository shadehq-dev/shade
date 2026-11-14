/**
 * Changes an instance's settings from the command line, for setting an instance up from a script without the admin.
 * Today: the email settings (decision 0010 point 29), SMTP.
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/settings.mjs`):
 *   settings email smtp --host <host> --port <port> [--secure] [--username <user>] --from-name <name>
 *     --from-address <address> [--password-stdin]
 *
 * `--secure` is TLS from the start (port 465); without it the server must offer STARTTLS. The SMTP password is read
 * from the first line of stdin with `--password-stdin`, never from a flag; without it a stored password is kept. It is
 * sealed with APP_SECRET as the admin's form seals it, so the API reads it back. Saved by core's
 * `updateEmailSettings` as the console (`CLI` in the audit log, which names the changed secret, never its value),
 * with its rules: a change that leaves email unusable while user accounts or a plugin need it is refused.
 *
 * Exit code: 0 saved, 1 refused or failed.
 */
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createVault, isShadeError, updateEmailSettings } from '@shadestack/core/services'
import { createDb } from '@shadestack/core/db'
import type { UpdateEmailSettingsInput } from '@shadestack/core/schema'
import { readAppSecret, readDatabaseUrl } from '../config.ts'
import { loadEnvFiles } from '../env-file.ts'
import { consoleContext } from './context.ts'
import { readFirstLine } from './create-admin.ts'

const USAGE = 'usage: settings email smtp --host <host> --port <port> [--secure] [--username <user>] --from-name <name> --from-address <address> [--password-stdin]'

export interface SmtpArgs {
  input: Omit<UpdateEmailSettingsInput, 'smtpPassword' | 'brevoApiKey'>
  passwordStdin: boolean
}

/** Parses `email smtp …`; the values are checked again by the service. */
export function parseSettingsArgs(argv: string[]): SmtpArgs {
  const [area, what, ...rest] = argv
  if (area !== 'email' || what !== 'smtp') throw new Error(USAGE)
  let values
  try {
    ({ values } = parseArgs({
      args: rest,
      options: {
        'host': { type: 'string' },
        'port': { type: 'string' },
        'secure': { type: 'boolean', default: false },
        'username': { type: 'string', default: '' },
        'from-name': { type: 'string' },
        'from-address': { type: 'string' },
        'password-stdin': { type: 'boolean', default: false }
      },
      strict: true,
      allowPositionals: false
    }))
  } catch (error) {
    throw new Error(`${(error as Error).message}\n${USAGE}`, { cause: error })
  }
  const host = values.host?.trim()
  const fromName = values['from-name']?.trim()
  const fromAddress = values['from-address']?.trim()
  if (!host || !values.port || !fromName || !fromAddress) throw new Error(`--host, --port, --from-name and --from-address are required\n${USAGE}`)
  const port = Number(values.port)
  if (!Number.isInteger(port)) throw new Error(`--port is a number, not "${values.port}"`)
  return {
    input: { driver: 'smtp', fromName, fromAddress, smtp: { host, port, secure: values.secure, username: values.username.trim() } },
    passwordStdin: values['password-stdin']
  }
}

export interface SettingsDeps {
  /** The password piped in. */
  password: () => Promise<string>
  /** Core's `updateEmailSettings`, as the console; says whether email can send now. */
  save: (input: UpdateEmailSettingsInput) => Promise<{ configured: boolean }>
  out: (line: string) => void
  err: (line: string) => void
}

/** Runs the command with its parts given (the tests give their own); returns the exit code. */
export async function runSettings(argv: string[], deps: SettingsDeps): Promise<number> {
  let args: SmtpArgs
  let password: string | undefined
  try {
    args = parseSettingsArgs(argv)
    if (args.passwordStdin) password = await deps.password()
  } catch (error) {
    deps.err((error as Error).message)
    return 1
  }
  if (password === '') {
    deps.err('The password is empty')
    return 1
  }
  try {
    const saved = await deps.save({ ...args.input, ...(password ? { smtpPassword: password } : {}) })
    deps.out(`Saved the email settings: SMTP through ${args.input.smtp.host}:${args.input.smtp.port}${saved.configured ? '.' : ', but email is not usable yet (a setting or the password is missing).'}`)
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
  const secret = readAppSecret()
  if (!url || !secret) {
    console.error(`${url ? 'APP_SECRET' : 'DATABASE_URL'} is not set (see .env.example)`)
    return 1
  }
  const db = createDb(url, { max: 1 })
  // The vault the API seals settings' secrets with (bootstrap/runtime.ts).
  const ctx = consoleContext(db, 'settings', undefined, { vault: createVault(secret, 'shade:plugin-settings') })
  try {
    return await runSettings(argv, {
      password: () => readFirstLine(process.stdin),
      save: input => updateEmailSettings(ctx, input),
      out: line => console.log(line),
      err: line => console.error(line)
    })
  } finally {
    await db.$client.end()
  }
}

// Run only when executed directly (the source or the bundled console/settings.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), (error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}
