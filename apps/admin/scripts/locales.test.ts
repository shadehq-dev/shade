import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ADMIN_LOCALES } from '../modules/shade-features'

const root = fileURLToPath(new URL('../../../', import.meta.url))

/** Every folder of admin texts: the app's own, each feature's and each module's. */
function localeDirs(): string[] {
  const dirs = [join(root, 'apps/admin/i18n/locales')]
  for (const feature of readdirSync(join(root, 'shade/features'))) dirs.push(join(root, 'shade/features', feature, 'admin/locales'))
  for (const plugin of readdirSync(join(root, 'shade/plugins'))) dirs.push(join(root, 'shade/plugins', plugin, 'admin/locales'))
  return dirs.filter(dir => existsSync(dir))
}

function keys(value: unknown, prefix = ''): string[] {
  if (typeof value === 'string') return [prefix]
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => keys(child, prefix ? `${prefix}.${key}` : key))
}

/** Folders whose .vue/.ts files use admin texts: the app, every feature's admin part, every module's admin. */
function sourceDirs(): string[] {
  const dirs = [join(root, 'apps/admin/app')]
  for (const feature of readdirSync(join(root, 'shade/features'))) dirs.push(join(root, 'shade/features', feature, 'admin'))
  for (const plugin of readdirSync(join(root, 'shade/plugins'))) dirs.push(join(root, 'shade/plugins', plugin, 'admin'))
  for (const field of readdirSync(join(root, 'shade/fields'))) dirs.push(join(root, 'shade/fields', field, 'admin'))
  return dirs.filter(dir => existsSync(dir))
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'locales' ? [] : sourceFiles(path)
    return /\.(vue|ts)$/.test(entry.name) ? [path] : []
  })
}

describe('admin texts', () => {
  it('every key used in the admin code exists in English', () => {
    const known = new Set(localeDirs().flatMap(dir => keys(JSON.parse(readFileSync(join(dir, 'en.json'), 'utf8')))))
    const missing: string[] = []
    for (const file of sourceDirs().flatMap(sourceFiles)) {
      // Literal keys only: t('a.b'), $t('a.b'), te('a.b'); keys built at runtime are not checked here.
      for (const match of readFileSync(file, 'utf8').matchAll(/\$?\bt[ec]?\(\s*'([\w.-]+)'/g)) {
        if (!known.has(match[1]!) && ![...known].some(key => key.startsWith(`${match[1]}.`))) missing.push(`${file.slice(root.length)}: ${match[1]}`)
      }
    }
    expect(missing).toEqual([])
  })

  for (const dir of localeDirs()) {
    const name = dir.slice(root.length).replaceAll('\\', '/')
    it(`${name} has the same keys in every language, all filled in`, () => {
      const [first, ...rest] = ADMIN_LOCALES.map(code => JSON.parse(readFileSync(join(dir, `${code}.json`), 'utf8')) as unknown)
      const expected = keys(first).sort()
      for (const messages of rest) expect(keys(messages).sort()).toEqual(expected)
      for (const messages of [first, ...rest]) {
        const empty = keys(messages).filter(key => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], messages) === '')
        expect(empty).toEqual([])
        // vue-i18n reads `@` as a linked message and `|` as plural forms: a literal @ must be written {'@'}.
        const unescaped = keys(messages).filter((key) => {
          const text = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], messages)
          return typeof text === 'string' && /@/.test(text.replaceAll('{\'@\'}', ''))
        })
        expect(unescaped).toEqual([])
      }
    })
  }
})
