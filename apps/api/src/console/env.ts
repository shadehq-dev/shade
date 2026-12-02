/**
 * The API's environment variables, for an editor of an env file such as Shade Desk's: what each is, whether it holds a
 * secret and whether the API needs it, and whether a file of them would let the API start. It never prints a value.
 *
 * Usage (from the repository root or apps/api; in the production container: `node console/env.mjs`):
 *   env [--json]
 *   env --check <file> [--json]
 *
 * Without `--check`: one line per variable, or with `--json` one object on stdout: `{ variables: [{ name, description,
 * secret, required }] }`, in the order config.ts declares them. `required`: the API refuses to start without it (in
 * production, for SHADE_API_URL); some others are required only with another set, which `--check` finds.
 *
 * `--check <file>`: the file's `NAME=value` lines, on their own (not the process's environment, nor the development
 * `.env`), go through the same parse the API starts with. One line per problem, or with `--json` `{ ok, problems:
 * [{ name, message }] }`; `name` is null for a problem of the whole file. Any secret value in a message is replaced by
 * `***`. With SHADE_SECRETS_DIR in the file, the instance's secrets it does not set are taken as generated on the first
 * start (decision 0004 point 17), and the report says which were set and which will be generated (`secrets: [{ name,
 * origin }]` in JSON, `origin` `set` or `generated`).
 *
 * Exit code: 0 listed, or the file is valid; 1 the file has problems, cannot be read, or the usage was wrong.
 */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseArgs, parseEnv } from 'node:util'
import { envVariables, readConfig, unsetEmpty } from '../config.ts'
import { newSecret, resolveSecrets, type SecretSource } from '../instance-secrets.ts'
import { hideSecrets, secretsOf } from './secrets.ts'

const USAGE = 'usage: env [--json] | env --check <file> [--json]'

export interface EnvProblem {
  /** The variable, or null for a problem of the whole file. */
  name: string | null
  message: string
}

/** What stops the API from starting with `env`, by variable, with every secret hidden. */
export function envProblems(env: NodeJS.ProcessEnv): EnvProblem[] {
  const read = readConfig(env)
  const problems = 'problems' in read ? [...read.problems] : []
  // A file of variables is the production container's, which runs with NODE_ENV=production: without an address it would
  // refuse to start. Only this check is made for a file that leaves NODE_ENV out; the rest stay as `readConfig` has them.
  const production = env.NODE_ENV === undefined || env.NODE_ENV === 'production'
  if (production && !unsetEmpty(env).SHADE_API_URL && !problems.some(problem => problem.startsWith('SHADE_API_URL: '))) {
    problems.push('SHADE_API_URL: not set. Set it to the address the API answers on (https://admin.example.com), or on Coolify give the router service a domain')
  }
  if (!problems.length) return []
  const secrets = secretsOf(env)
  return problems.map((problem) => {
    const named = /^([A-Z][A-Z0-9_]*): ([\s\S]*)$/.exec(problem)
    return named ? { name: named[1]!, message: hideSecrets(named[2]!, secrets) } : { name: null, message: hideSecrets(problem, secrets) }
  })
}

/**
 * With SHADE_SECRETS_DIR, the secrets `env` does not set, filled with stand-ins as the first start would generate them
 * (never printed), and where each comes from; none without it.
 */
export function fileSecrets(env: NodeJS.ProcessEnv): SecretSource[] {
  return env.SHADE_SECRETS_DIR ? resolveSecrets(env, newSecret) : []
}

export interface EnvDeps {
  readFile: (path: string) => string
  out: (line: string) => void
  err: (line: string) => void
}

/** Runs the command with its parts given (the tests give their own); returns the exit code. */
export function runEnv(argv: string[], deps: EnvDeps): number {
  let values
  try {
    ({ values } = parseArgs({ args: argv, options: { check: { type: 'string' }, json: { type: 'boolean', default: false } }, strict: true, allowPositionals: false }))
  } catch (error) {
    deps.err(`${(error as Error).message}\n${USAGE}`)
    return 1
  }
  if (values.check === undefined) {
    const variables = envVariables()
    if (values.json) deps.out(JSON.stringify({ variables }))
    else for (const each of variables) deps.out(`${each.name}${each.required ? ' (required)' : ''}${each.secret ? ' (secret)' : ''}: ${each.description}`)
    return 0
  }
  let text: string
  try {
    text = deps.readFile(values.check)
  } catch (error) {
    deps.err(`${values.check} cannot be read: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`)
    return 1
  }
  let env: NodeJS.ProcessEnv
  try {
    env = parseEnv(text)
  } catch {
    // The parser's message may quote a line, and a line may hold a secret.
    deps.err(`${values.check} is not a file of NAME=value lines`)
    return 1
  }
  const secrets = fileSecrets(env)
  const problems = envProblems(env)
  if (values.json) {
    deps.out(JSON.stringify({ ok: !problems.length, problems, secrets }))
  } else {
    if (!problems.length) deps.out('The API starts with this file.')
    else for (const { name, message } of problems) deps.out(name ? `${name}: ${message}` : message)
    const named = (origin: SecretSource['origin']) => secrets.filter(source => source.origin === origin).map(source => source.name)
    if (named('generated').length) deps.out(`Not set here, so generated on the first start in SHADE_SECRETS_DIR: ${named('generated').join(', ')}.`)
    if (named('set').length) deps.out(`Set in this file: ${named('set').join(', ')}.`)
  }
  return problems.length ? 1 : 0
}

// Run only when executed directly (the source or the bundled console/env.mjs), not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runEnv(process.argv.slice(2), {
    readFile: path => readFileSync(path, 'utf8'),
    out: line => console.log(line),
    err: line => console.error(line)
  })
}
