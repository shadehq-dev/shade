import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { SHADE_VERSION } from '@shadestack/core/services'
import { SDK_CONTRACT } from '@shadestack/plugin-sdk/contract'
import { lastRelease } from '../../../../shade/plugin-sdk/contract-guards.ts'
import { apiContractOf, CONTRACT_FILE, contractChanges, contractMessage, type ApiContract } from '../http/api-contract.ts'
import { openApiJson } from './openapi.ts'

/**
 * The snapshot of /api/v1's contract, `api-contract.json` (decision 0004 points 15 and 16):
 *   pnpm api:contract                         writes it from today's routes; refuses a breaking change
 *   pnpm api:contract --breaking "<note>"     before SHADE's first release only: writes a breaking change too, the
 *                                             note kept under SHADE's version (and added to the changelog by hand)
 *   pnpm api:contract --check                 compares only, and fails while the snapshot differs (the release script)
 * SHADE is released once its SDK contract gives a version a date (decision 0009); from then on a breaking change comes
 * as /api/v2.
 */
export function main(argv: readonly string[], { file = CONTRACT_FILE, released = lastRelease(SDK_CONTRACT), version = SHADE_VERSION, log = console.info } = {}): void {
  const known = new Set(['--check', '--breaking'])
  for (let i = 0; i < argv.length; i++) {
    if (!known.has(argv[i]!)) throw new Error(`Unknown argument ${argv[i]}: use [--check] or [--breaking "<release note>"]`)
    if (argv[i] === '--breaking') i++
  }
  const at = argv.indexOf('--breaking')
  const note = at >= 0 ? argv[at + 1]?.trim() : undefined
  if (at >= 0 && !note) throw new Error('--breaking needs a release note: what changed and what a client does about it')
  if (at >= 0 && argv.includes('--check')) throw new Error('Give --check or --breaking, not both')

  const snapshot: ApiContract | null = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as ApiContract : null
  const today = apiContractOf(JSON.parse(openApiJson()) as Record<string, unknown>, snapshot?.notes)
  const changes = snapshot ? contractChanges(snapshot, today) : { breaking: [], additive: ['api-contract.json: written for the first time'] }
  const written = `${JSON.stringify(today, null, 2)}\n`

  if (argv.includes('--check')) {
    const message = contractMessage(changes)
    if (message) throw new Error(message)
    if (snapshot && readFileSync(file, 'utf8') !== written) throw new Error('api-contract.json is not as pnpm api:contract writes it: run it')
    log('api-contract.json matches the routes.')
    return
  }
  if (changes.breaking.length) {
    if (released) throw new Error(`${contractMessage(changes, released)!} SHADE ${released} is released: no snapshot update makes this right.`)
    if (!note) throw new Error(contractMessage(changes)!)
    today.notes = { ...today.notes, [version]: [...today.notes[version] ?? [], note] }
  }
  writeFileSync(file, `${JSON.stringify(today, null, 2)}\n`)
  log(changes.breaking.length || changes.additive.length
    ? `api-contract.json written:\n${[...changes.breaking.map(each => `  - breaking: ${each}`), ...changes.additive.map(each => `  - ${each}`)].join('\n')}`
    : 'api-contract.json already matches the routes.')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
