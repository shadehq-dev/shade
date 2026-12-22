import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { signatureOf } from '../../../modules/packages/packages/server/signatures.ts'
import { run } from '../../tools/cli.ts'

const probe = fileURLToPath(new URL('../../../test/testing/fixtures/modules/package-probe', import.meta.url))
const scratch = fileURLToPath(new URL('../../../.data/cli-test', import.meta.url))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

describe('shade-module', () => {
  it('makes a key pair, builds a package and signs it, as a module repository’s CI would', async () => {
    mkdirSync(scratch, { recursive: true })
    const said: string[] = []
    const log = (line: string) => void said.push(line)
    const keyFile = join(scratch, 'signing.pem')

    expect(await run(['keys', '--out', keyFile], {}, log, log)).toBe(0)
    const publicKey = /<name>=(\S+)/.exec(said.join('\n'))![1]!
    // An existing key is never overwritten.
    const pem = readFileSync(keyFile, 'utf8')
    expect(await run(['keys', '--out', keyFile], {}, log, log)).toBe(1)
    expect(said.at(-1)).toMatch(/exists already: shade-module never overwrites a key/)
    expect(readFileSync(keyFile, 'utf8')).toBe(pem)
    // Into a folder that does not exist yet, as `--out dist` in a fresh checkout.
    expect(await run(['build', probe, '--out', join(scratch, 'dist')], {}, log, log)).toBe(0)
    const packageDir = join(scratch, 'dist', 'dev-probe-0.0.1.shade-module')
    // Format 3: build writes a directory (manifest.json + files/<hash>); sign takes the directory.
    expect(existsSync(join(packageDir, 'manifest.json'))).toBe(true)
    // The key from the environment, as CI keeps it.
    expect(await run(['sign', packageDir, '--name', 'rg-digital'], { SHADE_MODULE_SIGNING_KEY: readFileSync(keyFile, 'utf8') }, log, log)).toBe(0)
    const signed = JSON.parse(readFileSync(join(packageDir, 'manifest.json'), 'utf8')) as Record<string, unknown>
    expect(signatureOf(signed, [{ name: 'rg-digital', publicKey }])).toEqual({ status: 'trusted', key: 'rg-digital' })
  })

  it('builds with --release: a direct fetch is an error there and a warning otherwise', async () => {
    const dir = join(scratch, 'direct-release')
    mkdirSync(join(dir, 'server'), { recursive: true })
    writeFileSync(join(dir, 'server', 'now.ts'), 'export const now = async () => (await fetch(\'https://api.weather.example/now\')).json()\n')
    writeFileSync(join(dir, 'module.ts'), [
      'import { defineModule } from \'@shadestack/module-sdk/server\'',
      'import { now } from \'./server/now\'',
      'export const used = [now]',
      'export default defineModule({ name: \'direct-release\', version: \'0.0.1\', shade: \'*\', description: \'Calls out itself\', capabilities: { http: {} },',
      '  server: { routes: [{ method: \'GET\', path: \'/now\', handler: async () => null }] } })',
      ''
    ].join('\n'))
    const said: string[] = []
    const log = (line: string) => void said.push(line)
    expect(await run(['build', dir, '--out', join(scratch, 'direct-dist')], {}, log, log)).toBe(0)
    expect(said.join('\n')).toMatch(/Warning: Module "direct-release" calls out past moduleFetch/)
    said.length = 0
    expect(await run(['build', dir, '--out', join(scratch, 'direct-dist-release'), '--release'], {}, log, log)).toBe(1)
    expect(said.join('\n')).toMatch(/Module "direct-release" calls out past moduleFetch \(server\/now\.ts: fetch\).*release build refuses/)
    expect(existsSync(join(scratch, 'direct-dist-release'))).toBe(false)
  })

  it('starts a new plugin repository', async () => {
    const said: string[] = []
    const log = (line: string) => void said.push(line)
    expect(await run(['init', 'opening-times', '--out', join(scratch, 'new-plugin')], {}, log, log)).toBe(0)
    expect(said.join('\n')).toMatch(/Created .*new-plugin \(\d+ files\)/)
    expect(await run(['init'], {}, log, log)).toBe(1)
    expect(said.join('\n')).toMatch(/init needs the module.s name/)
  })

  it('says how to use it, and what is missing', async () => {
    const said: string[] = []
    const log = (line: string) => void said.push(line)
    expect(await run(['sign', 'x.json'], {}, log, log)).toBe(1)
    expect(said.join('\n')).toMatch(/sign needs a package directory, --name and a key/)
    expect(await run(['nonsense'], {}, log, log)).toBe(1)
    expect(said.join('\n')).toMatch(/Usage:/)
  })
}, 60_000)
