import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PluginPackageFile } from '@shadecms/shade/schema'
import { afterAll, describe, expect, it } from 'vitest'
import { importPluginPackages, unpackPluginPackages } from './plugin-packages'

// A plugin.mjs that imports nothing, so it loads without the module hooks: one visitor route and one public route.
const code = [
  'const handler = async () => null',
  'export default { name: \'wish-list\', version: \'1.0.0\', description: \'Test only\', server: { routes: [',
  '  { method: \'GET\', path: \'/mine\', auth: \'visitor\', handler },',
  '  { method: \'GET\', path: \'/count\', auth: \'public\', rateLimit: { limit: 60, windowMs: 60000, key: \'ip\' }, handler }',
  '] } }'
].join('\n')
const pkg = (version: string, abilities?: PluginPackageFile['abilities']): PluginPackageFile => ({
  format: 2,
  name: 'wish-list',
  version,
  shade: '*',
  description: 'Test only',
  ...(abilities ? { abilities } : {}),
  files: { 'plugin.mjs': code.replace('\'1.0.0\'', `'${version}'`) }
})

const root = mkdtempSync(join(tmpdir(), 'shade-plugin-packages-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('loading installed packages (decisions 0044, 0053)', () => {
  it('refuses a package whose manifest can do more than its signed list of abilities says', async () => {
    const listed = await importPluginPackages(unpackPluginPackages([pkg('1.0.0', { visitorRoutes: ['GET /mine'], publicRoutes: ['GET /count'] })], join(root, 'listed')))
    expect(listed.refused).toEqual([])
    expect(listed.loaded.map(({ plugin }) => plugin.name)).toEqual(['wish-list'])

    // The admin consented to a public route only: the visitor route was never shown, so the package does not load.
    const hiding = await importPluginPackages(unpackPluginPackages([pkg('1.0.1', { publicRoutes: ['GET /count'] })], join(root, 'hiding')))
    expect(hiding.loaded).toEqual([])
    expect(hiding.refused).toEqual([{ name: 'wish-list', version: '1.0.1', reason: 'abilities', detail: expect.stringContaining('visitorRoutes GET /mine') }])

    // A package built before the list existed may do none of it.
    const old = await importPluginPackages(unpackPluginPackages([pkg('1.0.2')], join(root, 'old')))
    expect(old.refused).toEqual([{ name: 'wish-list', version: '1.0.2', reason: 'abilities', detail: expect.stringContaining('visitorRoutes GET /mine; publicRoutes GET /count') }])
  })
})
