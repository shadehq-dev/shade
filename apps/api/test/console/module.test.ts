import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { checkModuleFolder, runModule, type CheckedModule, type ModuleDeps } from '../../src/console/module.ts'

/* `node console/module.mjs check`: a module under development checked as the loader checks it, every problem at once. */

const devProbe = fileURLToPath(new URL('../../../../shade/test/testing/fixtures/modules/dev-probe', import.meta.url))
const scratch = mkdtempSync(join(tmpdir(), 'shade-module-check-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** A folder whose module.ts default-exports `source`: a plain object, so the folder needs no node_modules. */
const folderWith = (name: string, source: string) => {
  const dir = join(scratch, name)
  mkdirSync(dir)
  writeFileSync(join(dir, 'module.ts'), `export default ${source}\n`)
  return dir
}

describe('checking a plugin folder', () => {
  it('passes a valid plugin', async () => {
    expect(await checkModuleFolder(devProbe)).toEqual({ folder: devProbe, name: 'dev-probe', problems: [] })
  })

  it('lists every problem of its manifest at once', async () => {
    const dir = folderWith('wrong', JSON.stringify({ name: 'Wrong Name', version: '0.0.1', shade: '*', capabilities: { telepathy: {} } }))
    const checked = await checkModuleFolder(dir)
    expect(checked.name).toBe('Wrong Name')
    expect(checked.problems).toEqual(expect.arrayContaining([expect.stringContaining('kebab-case'), expect.stringContaining('telepathy')]))
  })

  it('says why a folder\'s plugin could not be imported', async () => {
    const missing = join(scratch, 'none')
    expect(await checkModuleFolder(missing)).toEqual({ folder: missing, name: null, problems: [expect.stringContaining('No module.ts')] })
  })
})

describe('plugin check', () => {
  const run = async (argv: string[], results: Record<string, CheckedModule>, linked: string[] = []) => {
    const out: string[] = []
    const err: string[] = []
    const deps: ModuleDeps = { linked: () => linked, check: async folder => results[folder]!, out: line => out.push(line), err: line => err.push(line) }
    return { code: await runModule(argv, deps), out, err }
  }
  const good: CheckedModule = { folder: '/modules/good', name: 'good', problems: [] }
  const bad: CheckedModule = { folder: '/modules/bad', name: 'bad', problems: ['capabilities.telepathy is not a capability this SHADE knows'] }

  it('checks the linked plugins when no folder is given, and fails when one has a problem', async () => {
    const { code, out } = await run(['check', '--json'], { '/modules/good': good, '/modules/bad': bad }, ['/modules/good', '/modules/bad'])
    expect(code).toBe(1)
    expect(JSON.parse(out[0]!)).toEqual({ ok: false, plugins: [good, bad] })
  })

  it('prints one line per plugin, and one per problem', async () => {
    const { code, out } = await run(['check'], { '/modules/good': good, '/modules/bad': bad }, ['/modules/good', '/modules/bad'])
    expect(code).toBe(1)
    expect(out).toEqual(['ok       good', 'failed   bad: capabilities.telepathy is not a capability this SHADE knows'])
  })

  it('passes with nothing to check, and refuses another action', async () => {
    expect(await run(['check', '--json'], {})).toMatchObject({ code: 0, out: ['{"ok":true,"plugins":[]}'] })
    expect((await run(['build'], {})).code).toBe(1)
    expect((await run([], {})).code).toBe(1)
  })
})
