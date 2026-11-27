import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../../../', import.meta.url))

function vueFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (['node_modules', '.nuxt', '.output'].includes(entry.name)) return []
    const path = join(dir, entry.name)
    return entry.isDirectory() ? vueFiles(path) : entry.name.endsWith('.vue') ? [path] : []
  })
}

describe('the top bar', () => {
  // Every screen starts with AdminTopBar, so where it is, search, what waits and the site are the same everywhere; a
  // screen with Nuxt UI's navbar of its own would lose them.
  it('is the only place that draws Nuxt UI\'s navbar', () => {
    const dirs = ['apps/admin/app', 'apps/admin/gallery', 'shade/features', 'shade/business', 'shade/test/testing/fixtures/plugins']
    const files = dirs.flatMap(dir => vueFiles(join(root, dir))).map(file => ({ file: relative(root, file).split(sep).join('/'), text: readFileSync(file, 'utf8') }))
    expect(files.filter(({ text }) => text.includes('<AdminTopBar')).length).toBeGreaterThan(20)
    expect(files.filter(({ file, text }) => text.includes('<UDashboardNavbar') && file !== 'apps/admin/app/components/AdminTopBar.vue').map(({ file }) => file)).toEqual([])
  })
})
