import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/*
 * What the image is built from uses no package of the frontend kit (decision 0016 point 12.6): of SHADE's own packages,
 * the API, the admin, core and the module SDK depend only on core, the module SDK and svg. The kit (client, render, tree
 * and the rest) is shade-frontend's; kit code reaches an instance only bundled inside a module's signed package.
 */
const IMAGE_PACKAGES = ['apps/api', 'apps/admin', 'shade', 'shade/module-sdk']
const ALLOWED = ['@shadestack/core', '@shadestack/module-sdk', '@shadestack/svg']

interface Manifest { name: string, dependencies?: Record<string, string>, devDependencies?: Record<string, string>, peerDependencies?: Record<string, string>, optionalDependencies?: Record<string, string> }

const manifest = (folder: string) => JSON.parse(readFileSync(new URL(`../../${folder}/package.json`, import.meta.url), 'utf8')) as Manifest

/** The `@shadestack/*` packages a manifest names, in any kind of dependency, other than the allowed ones and itself. */
function kitDependencies({ name, dependencies, devDependencies, peerDependencies, optionalDependencies }: Manifest): string[] {
  const named = Object.keys({ ...dependencies, ...devDependencies, ...peerDependencies, ...optionalDependencies })
  return named.filter(each => each.startsWith('@shadestack/') && each !== name && !ALLOWED.includes(each)).sort()
}

describe('the packages the image is built from', () => {
  it.each(IMAGE_PACKAGES)('%s depends on no package of the frontend kit', (folder) => {
    expect(kitDependencies(manifest(folder))).toEqual([])
  })

  it('finds a kit package in every kind of dependency', () => {
    expect(kitDependencies({
      name: '@shadestack/api',
      dependencies: { '@shadestack/core': 'workspace:*', '@shadestack/render': 'workspace:*' },
      devDependencies: { '@shadestack/tree': '^0.1.0' },
      peerDependencies: { '@shadestack/client': '^0.1.0' },
      optionalDependencies: { '@shadestack/svg': 'workspace:*', 'zod': '^4.0.0' }
    })).toEqual(['@shadestack/client', '@shadestack/render', '@shadestack/tree'])
  })
})
