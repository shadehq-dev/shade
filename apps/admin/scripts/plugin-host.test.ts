import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FIELD_TYPES } from '@shadestack/core/fields'
import { ADMIN_HOST_COMPONENTS, ADMIN_HOST_IMPORTS } from '@shadestack/core/schema'
import { describe, expect, it } from 'vitest'

/*
 * Installed packages' admin pages are compiled against ADMIN_HOST_IMPORTS (shared/admin-host.ts in core, roadmap 15.3)
 * and read those names from the admin's host (app/plugin-host.ts). A name the host lacks would be undefined in a page.
 * The components they build their forms with (ADMIN_HOST_COMPONENTS, decision 0009) are found by name among the
 * admin's own; a name the admin lacks would render nothing.
 */
const root = fileURLToPath(new URL('../../../', import.meta.url))

/** The names of the .vue files under `dir`, as Nuxt names a component without a folder prefix (`FieldText`). */
function vueNames(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(path => path.endsWith('.vue')).map(path => basename(path, '.vue'))
}

describe('the admin’s host for plugin pages', () => {
  it('provides exactly the names pages are compiled against', () => {
    const host = readFileSync(new URL('../app/plugin-host.ts', import.meta.url), 'utf8')
    const block = host.slice(host.indexOf('imports: {'), host.indexOf('\n    }\n', host.indexOf('imports: {')))
    const provided = [...block.matchAll(/^\s+(\$?\w+)(?:,|:|$)/gm)].map(match => match[1]).filter(name => name !== 'imports')
    expect(provided.sort()).toEqual([...ADMIN_HOST_IMPORTS].sort())
  })

  it('has every component it promises plugins’ forms, among them every field kind’s editor', () => {
    // The admin's own components (app/components, Nuxt's names drop a folder prefix the file repeats: field/FieldForm),
    // the field kinds' editors (shade/fields/<kind>/admin) and the blocks field's (shade/blocks/admin).
    const fieldsDir = join(root, 'shade/fields')
    const known = new Set([
      ...vueNames(join(root, 'apps/admin/app/components')),
      ...readdirSync(fieldsDir, { withFileTypes: true }).filter(entry => entry.isDirectory()).flatMap((entry) => {
        try {
          return vueNames(join(fieldsDir, entry.name, 'admin'))
        } catch {
          return []
        }
      }),
      ...vueNames(join(root, 'shade/blocks/admin'))
    ])
    expect(ADMIN_HOST_COMPONENTS.filter(name => !known.has(name))).toEqual([])
    const editors = new Set(Object.values(FIELD_TYPES).map(type => type.component))
    expect([...editors].filter(name => !(ADMIN_HOST_COMPONENTS as readonly string[]).includes(name))).toEqual([])
    expect(ADMIN_HOST_COMPONENTS).toEqual(expect.arrayContaining(['FieldForm', 'FieldRenderer']))
  })
})
