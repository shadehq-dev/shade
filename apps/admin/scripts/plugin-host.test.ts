import { readFileSync } from 'node:fs'
import { ADMIN_HOST_IMPORTS } from '@shadecms/shade/schema'
import { describe, expect, it } from 'vitest'

/*
 * Installed packages' admin pages are compiled against ADMIN_HOST_IMPORTS (shared/admin-host.ts in core, roadmap 15.3)
 * and read those names from the admin's host (app/plugin-host.ts). A name the host lacks would be undefined in a page.
 */
describe('the admin’s host for plugin pages', () => {
  it('provides exactly the names pages are compiled against', () => {
    const host = readFileSync(new URL('../app/plugin-host.ts', import.meta.url), 'utf8')
    const block = host.slice(host.indexOf('imports: {'), host.indexOf('\n    }\n', host.indexOf('imports: {')))
    const provided = [...block.matchAll(/^\s+(\$?\w+)(?:,|:|$)/gm)].map(match => match[1]).filter(name => name !== 'imports')
    expect(provided.sort()).toEqual([...ADMIN_HOST_IMPORTS].sort())
  })
})
