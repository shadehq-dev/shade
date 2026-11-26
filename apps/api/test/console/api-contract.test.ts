import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { main } from '../../src/console/api-contract.ts'
import { openApiJson } from '../../src/console/openapi.ts'
import { apiContractOf, type ApiContract } from '../../src/http/api-contract.ts'

const scratch = mkdtempSync(join(tmpdir(), 'shade-api-contract-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const today = () => apiContractOf(JSON.parse(openApiJson()) as Record<string, unknown>)
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as ApiContract
let n = 0
/** A snapshot file holding `contract`, or none. */
function snapshot(contract?: ApiContract): string {
  const file = join(scratch, `api-contract-${n++}.json`)
  if (contract) writeFileSync(file, `${JSON.stringify(contract, null, 2)}\n`)
  return file
}
/** Today's contract with one more route than the routes have: removing it is breaking. */
function withGoneRoute(): ApiContract {
  const contract = today()
  contract.operations['GET /api/v1/content/gone'] = { auth: 'readToken' }
  return contract
}
const quiet = { released: null, version: '0.1.0', log: () => {} }

describe('pnpm api:contract (decision 0003 point 15)', () => {
  it('writes the snapshot, and --check passes on it and fails on an additive change until it is written', () => {
    const file = snapshot()
    main([], { ...quiet, file })
    expect(read(file)).toEqual(today())
    expect(() => main(['--check'], { ...quiet, file })).not.toThrow()

    const older = today()
    delete older.operations['GET /api/v1/content/site']
    const stale = snapshot(older)
    expect(() => main(['--check'], { ...quiet, file: stale })).toThrow(/GET \/api\/v1\/content\/site: added[\s\S]*pnpm api:contract/)
    main([], { ...quiet, file: stale })
    expect(() => main(['--check'], { ...quiet, file: stale })).not.toThrow()
  })

  it('refuses a breaking change unless taken deliberately with a note, before the first release', () => {
    const file = snapshot(withGoneRoute())
    expect(() => main([], { ...quiet, file })).toThrow(/GET \/api\/v1\/content\/gone: removed[\s\S]*\/api\/v2[\s\S]*--breaking/)
    expect(() => main(['--check'], { ...quiet, file })).toThrow(/breaking/)
    expect(() => main(['--breaking'], { ...quiet, file })).toThrow('--breaking needs a release note')
    expect(read(file).operations).toHaveProperty(['GET /api/v1/content/gone'])

    main(['--breaking', 'GET /api/v1/content/gone is gone: read the site instead.'], { ...quiet, file })
    expect(read(file).operations).not.toHaveProperty(['GET /api/v1/content/gone'])
    expect(read(file).notes).toEqual({ '0.1.0': ['GET /api/v1/content/gone is gone: read the site instead.'] })
    // The notes stay through later writes.
    main(['--check'], { ...quiet, file })
    main([], { ...quiet, file })
    expect(read(file).notes).toEqual({ '0.1.0': ['GET /api/v1/content/gone is gone: read the site instead.'] })
  })

  it('refuses a breaking change after a release, note or not: it comes as /api/v2', () => {
    const file = snapshot(withGoneRoute())
    expect(() => main(['--breaking', 'Gone.'], { ...quiet, released: '0.1.0', file })).toThrow(/since SHADE 0\.1\.0[\s\S]*\/api\/v2[\s\S]*no snapshot update makes this right/)
    expect(read(file).operations).toHaveProperty(['GET /api/v1/content/gone'])
  })

  it('refuses arguments it does not know', () => {
    expect(() => main(['--force'], quiet)).toThrow('Unknown argument --force')
    expect(() => main(['--check', '--breaking', 'x'], quiet)).toThrow('not both')
  })
})
