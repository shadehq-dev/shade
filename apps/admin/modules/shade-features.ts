import type {} from '@nuxtjs/i18n'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { addComponentsDir, addImportsDir, defineNuxtModule, extendPages } from 'nuxt/kit'
import type { NuxtPage } from 'nuxt/schema'

/**
 * Mounts the admin part of every core feature (`shade/features/<name>/admin/`), the way the app's own `app/`
 * folder is mounted (decision 0004):
 * - `pages/`       routes, with Nuxt's file naming (`[id].vue` → `:id`, `index.vue` → the folder's path),
 * - `components/`  auto-imported by file name (no folder prefix),
 * - `composables/` and `utils/` auto-imported,
 * - `locales/`     the feature's admin texts (`en.json`, `nl.json`), keys prefixed with the feature name.
 * Field types' editor components (`shade/fields/<kind>/admin/`, and the blocks field's in `shade/blocks/admin/`) are
 * auto-imported the same way.
 * Plugins' admin parts are mounted by modules/shade-plugins.ts.
 */
export default defineNuxtModule({
  meta: { name: 'shade-features' },
  setup(_options, nuxt) {
    const featuresDir = resolve(nuxt.options.rootDir, '../../shade/features')
    const adminDirs = readdirSync(featuresDir)
      .map(name => join(featuresDir, name, 'admin'))
      .filter(dir => existsSync(dir))
    // Field types keep their editor component in fields/<kind>/admin (decision 0004).
    const fieldsDir = resolve(nuxt.options.rootDir, '../../shade/fields')
    const fieldAdminDirs = readdirSync(fieldsDir)
      .map(name => join(fieldsDir, name, 'admin'))
      .filter(dir => existsSync(dir))
    // The blocks field's editor is the block system's (decision 0005): shade/blocks/admin, mounted like a field type's.
    const blocksAdminDir = resolve(nuxt.options.rootDir, '../../shade/blocks/admin')
    fieldAdminDirs.push(blocksAdminDir)
    // Global, because FieldRenderer resolves them by the name each field type gives (`component`).
    for (const dir of fieldAdminDirs) addComponentsDir({ path: dir, pathPrefix: false, global: true })

    const pages: NuxtPage[] = []
    const localeDirs = adminDirs.map(dir => join(dir, 'locales')).filter(dir => existsSync(dir))
    for (const dir of adminDirs) {
      if (existsSync(join(dir, 'components'))) addComponentsDir({ path: join(dir, 'components'), pathPrefix: false })
      for (const sub of ['composables', 'utils']) {
        if (existsSync(join(dir, sub))) addImportsDir(join(dir, sub))
      }
      if (existsSync(join(dir, 'pages'))) pages.push(...scanPages(join(dir, 'pages')))
    }
    // @nuxtjs/i18n collects these when every module is set up (`modules:done`).
    nuxt.hook('i18n:registerModule', (register) => {
      for (const langDir of localeDirs) register({ langDir, locales: ADMIN_LOCALES.map(code => ({ code, file: `${code}.json` })) })
    })

    extendPages((existing) => {
      for (const page of pages) {
        if (existing.some(other => other.path === page.path)) throw new Error(`[shade-features] two pages claim ${page.path}`)
        existing.push(page)
      }
    })

    // Typecheck feature admin parts together with the app (`nuxt typecheck`).
    nuxt.hook('prepare:types', ({ tsConfig }) => {
      tsConfig.include ??= []
      for (const dir of [...adminDirs, ...fieldAdminDirs]) tsConfig.include.push(join(relative(nuxt.options.buildDir, dir), '**/*'))
    })
  }
})

/** Admin languages (decision 0018). Every locales folder has one file per language. */
export const ADMIN_LOCALES = ['en', 'nl'] as const

/** Nuxt's file-to-route naming for one folder: `collections/[slug]/[id].vue` → `/collections/:slug()/:id()`. */
export function scanPages(root: string): NuxtPage[] {
  const files: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry)
      if (statSync(path).isDirectory()) walk(path)
      else if (entry.endsWith('.vue')) files.push(path)
    }
  }
  walk(root)
  return files.sort().map((file) => {
    const segments = relative(root, file).replace(/\.vue$/, '').split(/[\\/]/)
    if (segments.at(-1) === 'index') segments.pop()
    const path = '/' + segments.map(segment => segment
      .replace(/^\[\.\.\.(\w+)\]$/, ':$1(.*)*')
      .replace(/^\[(\w+)\]$/, ':$1()')).join('/')
    const name = segments.map(segment => segment.replace(/^\[(?:\.\.\.)?(\w+)\]$/, '$1')).join('-') || 'index'
    return { path, name, file }
  })
}
