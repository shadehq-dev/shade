import { existsSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { addComponentsDir, defineNuxtModule, extendPages } from 'nuxt/kit'
import { ADMIN_LOCALES, scanPages } from './shade-features.ts'

/**
 * The component gallery (plan admin-patterns, AP0): one page, `/gallery`, showing the Nuxt UI parts the admin uses and
 * every admin pattern, in the theme, so a restyle is looked at in one place first.
 *
 * It is a development tool: its page, components, patterns and texts live in `apps/admin/gallery/` and are mounted
 * only while the dev server runs, when `nuxt typecheck` prepares the types, or when a build is asked for it with
 * `SHADE_ADMIN_GALLERY=1` (the e2e build, for the screenshot spec). A production build never mounts the folder, so
 * nothing of it is in the output (the folder is outside `app/`, which Nuxt scans by itself).
 */
export default defineNuxtModule({
  meta: { name: 'shade-gallery' },
  setup(_options, nuxt) {
    const on = nuxt.options.dev || nuxt.options._prepare || process.env.SHADE_ADMIN_GALLERY === '1'
    if (!on) return
    const dir = resolve(nuxt.options.rootDir, 'gallery')
    if (!existsSync(dir)) return

    addComponentsDir({ path: join(dir, 'components'), pathPrefix: false })
    const langDir = join(dir, 'locales')
    nuxt.hook('i18n:registerModule', (register) => {
      register({ langDir, locales: ADMIN_LOCALES.map(code => ({ code, file: `${code}.json` })) })
    })
    extendPages((pages) => {
      pages.push(...scanPages(join(dir, 'pages')))
    })
    nuxt.hook('prepare:types', ({ tsConfig }) => {
      tsConfig.include ??= []
      tsConfig.include.push(join(relative(nuxt.options.buildDir, dir), '**/*'))
    })
  }
})
