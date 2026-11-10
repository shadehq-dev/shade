import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { signatureOf } from '../../../features/plugin-manager/server/signatures.ts'
import { run } from '../../tools/cli.ts'

const probe = fileURLToPath(new URL('../../../test/testing/fixtures/plugins/package-probe', import.meta.url))
const scratch = fileURLToPath(new URL('../../../.data/cli-test', import.meta.url))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

describe('shade-plugin', () => {
  it('makes a key pair, builds a package and signs it, as a plugin repository’s CI would', async () => {
    mkdirSync(scratch, { recursive: true })
    const said: string[] = []
    const log = (line: string) => void said.push(line)
    const keyFile = join(scratch, 'signing.pem')

    expect(await run(['keys', '--out', keyFile], {}, log, log)).toBe(0)
    const publicKey = /<name>=(\S+)/.exec(said.join('\n'))![1]!
    // An existing key is never overwritten.
    const pem = readFileSync(keyFile, 'utf8')
    expect(await run(['keys', '--out', keyFile], {}, log, log)).toBe(1)
    expect(said.at(-1)).toMatch(/exists already: shade-plugin never overwrites a key/)
    expect(readFileSync(keyFile, 'utf8')).toBe(pem)
    // Into a folder that does not exist yet, as `--out dist` in a fresh checkout.
    expect(await run(['build', probe, '--out', join(scratch, 'dist')], {}, log, log)).toBe(0)
    const file = join(scratch, 'dist', 'dev-probe-0.0.1.shade-plugin.json')
    // The key from the environment, as CI keeps it.
    expect(await run(['sign', file, '--name', 'rg-digital'], { SHADE_PLUGIN_SIGNING_KEY: readFileSync(keyFile, 'utf8') }, log, log)).toBe(0)

    const signed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    expect(signatureOf(signed, [{ name: 'rg-digital', publicKey }])).toEqual({ status: 'trusted', key: 'rg-digital' })
  })

  it('starts a new plugin repository', async () => {
    const said: string[] = []
    const log = (line: string) => void said.push(line)
    expect(await run(['init', 'opening-times', '--out', join(scratch, 'new-plugin')], {}, log, log)).toBe(0)
    expect(said.join('\n')).toMatch(/Created .*new-plugin \(\d+ files\)/)
    expect(await run(['init'], {}, log, log)).toBe(1)
    expect(said.join('\n')).toMatch(/init needs the plugin.s name/)
  })

  it('says how to use it, and what is missing', async () => {
    const said: string[] = []
    const log = (line: string) => void said.push(line)
    expect(await run(['sign', 'x.json'], {}, log, log)).toBe(1)
    expect(said.join('\n')).toMatch(/sign needs a package, --name and a key/)
    expect(await run(['nonsense'], {}, log, log)).toBe(1)
    expect(said.join('\n')).toMatch(/Usage:/)
  })
}, 60_000)
