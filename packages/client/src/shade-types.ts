import { writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { collectionTypes } from './types.ts'

/*
 * `shade-types` (KA17, decision 0004 point 16): writes a frontend's collection types from an instance. It reads the
 * instance's OpenAPI document with a read token, which describes the published data of each collection with a public
 * API the token may read, and writes them as `ShadeCollections` (`collectionTypes`) for `createShadeClient<ShadeCollections>(…)`.
 *
 *   shade-types --url <the instance's API address> --token <read token> [--out <file>]
 *
 * The address and token may come from SHADE_API_URL and SHADE_TOKEN instead. Without --out the types are printed.
 */

const USAGE = 'Usage: shade-types --url <address> --token <read token> [--out <file>] (or SHADE_API_URL and SHADE_TOKEN)'

/** What the command reaches outside itself: replaced in tests. */
export interface ShadeTypesDeps {
  fetch: (url: string, init: RequestInit) => Promise<Response>
  writeFile: (file: string, text: string) => Promise<void>
  out: (text: string) => void
  error: (text: string) => void
}

const nodeDeps: ShadeTypesDeps = {
  fetch: (url, init) => fetch(url, init),
  writeFile: (file, text) => writeFile(file, text),
  out: text => process.stdout.write(`${text}\n`),
  error: text => process.stderr.write(`${text}\n`)
}

/** Runs the command; the exit code: 0 when the types were written, 1 otherwise, with the reason on `error`. */
export async function run(argv: readonly string[], env: Record<string, string | undefined>, deps: ShadeTypesDeps = nodeDeps): Promise<number> {
  let values: { url?: string | undefined, token?: string | undefined, out?: string | undefined, help?: boolean | undefined }
  try {
    values = parseArgs({ args: [...argv], options: { url: { type: 'string' }, token: { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean' } } }).values
  } catch (error) {
    deps.error(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`)
    return 1
  }
  if (values.help) {
    deps.out(USAGE)
    return 0
  }
  const url = values.url ?? env.SHADE_API_URL
  const token = values.token ?? env.SHADE_TOKEN
  if (!url) return fail(deps, 'Give the instance\'s API address (--url or SHADE_API_URL).')
  if (!token) return fail(deps, 'Give a read token (--token or SHADE_TOKEN): without one the instance describes no collection.')

  const address = `${url.replace(/\/+$/, '')}/api/v1/openapi.json`
  let response: Response
  try {
    response = await deps.fetch(address, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } })
  } catch (error) {
    return fail(deps, `Could not reach ${address}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { message?: string } } | null
    return fail(deps, `${address} answered ${response.status}${body?.error?.message ? `: ${body.error.message}` : ''}`)
  }

  let written: { slugs: string[], source: string }
  try {
    written = collectionTypes(await response.json())
  } catch (error) {
    return fail(deps, error instanceof Error ? error.message : String(error))
  }
  if (!values.out) {
    deps.out(written.source)
    return 0
  }
  await deps.writeFile(values.out, written.source)
  const count = written.slugs.length
  deps.out(`Wrote the types of ${count} collection${count === 1 ? '' : 's'} to ${values.out}: ${written.slugs.join(', ')}.`)
  return 0
}

function fail(deps: ShadeTypesDeps, message: string): number {
  deps.error(message)
  return 1
}
