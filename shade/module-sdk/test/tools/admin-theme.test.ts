import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/*
 * admin-theme.css is a copy of the admin's design tokens (Nuxt UI's theme, as `nuxt prepare` generates it at
 * install), so a package compiled by the SDK gets the classes the admin would give it. A Nuxt UI update that changes
 * them fails here: copy the new `@theme default inline` block into admin-theme.css.
 */
const declarations = (css: string, block: RegExp) => (css.match(block)?.[1] ?? '').split('\n').map(line => line.trim()).filter(Boolean)

describe('the SDK’s copy of the admin theme', () => {
  it('has every Nuxt UI token the admin has', () => {
    const admin = readFileSync(new URL('../../../../apps/admin/.nuxt/ui.css', import.meta.url), 'utf8')
    const sdk = readFileSync(new URL('../../tools/admin-theme.css', import.meta.url), 'utf8')
    const expected = declarations(admin, /@theme default inline \{([\s\S]*?)\n\}/)
    expect(expected.length).toBeGreaterThan(50)
    expect(declarations(sdk, /@theme reference inline \{([\s\S]*?)\n\}/)).toEqual(expected)
  })

  it('has the admin’s fonts', () => {
    const theme = readFileSync(new URL('../../../../apps/admin/app/assets/css/shade-theme.css', import.meta.url), 'utf8')
    const sdk = readFileSync(new URL('../../tools/admin-theme.css', import.meta.url), 'utf8')
    const fonts = theme.match(/--font-[a-z]+: [^;]+;/g) ?? []
    expect(fonts).toHaveLength(2)
    for (const font of fonts) expect(sdk).toContain(font)
  })
})
