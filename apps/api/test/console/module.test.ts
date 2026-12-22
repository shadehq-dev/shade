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

describe('checking a module folder', () => {
  it('passes a valid module', async () => {
    expect(await checkModuleFolder(devProbe)).toEqual({ folder: devProbe, name: 'dev-probe', problems: [] })
  })

  it('lists every problem of its manifest at once', async () => {
    const dir = folderWith('wrong', JSON.stringify({ name: 'Wrong Name', version: '0.0.1', shade: '*', capabilities: { telepathy: {} } }))
    const checked = await checkModuleFolder(dir)
    expect(checked.name).toBe('Wrong Name')
    expect(checked.problems).toEqual(expect.arrayContaining([expect.stringContaining('kebab-case'), expect.stringContaining('telepathy')]))
  })

  it('says why a folder\'s module could not be imported', async () => {
    const missing = join(scratch, 'none')
    expect(await checkModuleFolder(missing)).toEqual({ folder: missing, name: null, problems: [expect.stringContaining('No module.ts')] })
  })
})

describe('module check', () => {
  const run = async (argv: string[], results: Record<string, CheckedModule>, linked: string[] = []) => {
    const out: string[] = []
    const err: string[] = []
    const deps: ModuleDeps = { linked: () => linked, check: async folder => results[folder]!, out: line => out.push(line), err: line => err.push(line) }
    return { code: await runModule(argv, deps), out, err }
  }
  const good: CheckedModule = { folder: '/modules/good', name: 'good', problems: [] }
  const bad: CheckedModule = { folder: '/modules/bad', name: 'bad', problems: ['capabilities.telepathy is not a capability this SHADE knows'] }

  it('checks the linked modules when no folder is given, and fails when one has a problem', async () => {
    const { code, out } = await run(['check', '--json'], { '/modules/good': good, '/modules/bad': bad }, ['/modules/good', '/modules/bad'])
    expect(code).toBe(1)
    expect(JSON.parse(out[0]!)).toEqual({ ok: false, modules: [good, bad] })
  })

  it('prints one line per module, and one per problem', async () => {
    const { code, out } = await run(['check'], { '/modules/good': good, '/modules/bad': bad }, ['/modules/good', '/modules/bad'])
    expect(code).toBe(1)
    expect(out).toEqual(['ok       good', 'failed   bad: capabilities.telepathy is not a capability this SHADE knows'])
  })

  it('passes with nothing to check, and refuses another action', async () => {
    expect(await run(['check', '--json'], {})).toMatchObject({ code: 0, out: ['{"ok":true,"modules":[]}'] })
    expect((await run(['build'], {})).code).toBe(1)
    expect((await run([], {})).code).toBe(1)
  })
})

describe('module install <file> (batch RS6e, offline)', () => {
  const runInstall = async (argv: string[], installed: { name: string, version: string } | Error = { name: 'leaflets', version: '1.2.0' }) => {
    const out: string[] = []
    const err: string[] = []
    const code = await runModule(argv, {
      linked: () => [],
      check: async () => ({ folder: '', name: null, problems: [] }),
      readFile: async () => ({ file: { kind: 'package' }, fileContents: new Map() }),
      install: async (_file: unknown, _fileContents: ReadonlyMap<string, Buffer>) => {
        if (installed instanceof Error) throw installed
        return installed
      },
      out: line => out.push(line),
      err: line => err.push(line)
    })
    return { code, out, err }
  }

  it('installs one package file through the upload’s path, and prints what went on', async () => {
    expect(await runInstall(['install', '/mirror/packages/leaflets-1.2.0.json'])).toEqual({ code: 0, out: ['Installed leaflets@1.2.0. It runs after the next restart.'], err: [] })
    expect(await runInstall(['install', '/mirror/packages/leaflets-1.2.0.json', '--json'])).toEqual({ code: 0, out: ['{"installed":true,"name":"leaflets","version":"1.2.0"}'], err: [] })
  })

  it('refuses the usage without a file or with two, and a package the check refuses', async () => {
    expect((await runInstall(['install'])).code).toBe(1)
    expect((await runInstall(['install', 'a.json', 'b.json'])).code).toBe(1)
    const refused = await runInstall(['install', 'x.json'], new Error('VALIDATION: its hash is on the revocation list'))
    expect(refused.code).toBe(1)
    expect(refused.err[0]).toContain('revocation list')
  })

  it('reports a file that cannot be read or parsed', async () => {
    const out: string[] = []
    const err: string[] = []
    const code = await runModule(['install', 'x.json'], {
      linked: () => [],
      check: async () => ({ folder: '', name: null, problems: [] }),
      readFile: async () => { throw new Error('not JSON') },
      install: async (_file: unknown, _fileContents: ReadonlyMap<string, Buffer>) => ({ name: 'x', version: '1.0.0' }),
      out: line => out.push(line),
      err: line => err.push(line)
    })
    expect(code).toBe(1)
    expect(err[0]).toContain('Could not read')
  })
})
