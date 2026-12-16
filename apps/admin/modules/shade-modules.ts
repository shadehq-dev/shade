import type {} from '@nuxtjs/i18n'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { addComponentsDir, addImportsDir, addTemplate, addTypeTemplate, defineNuxtModule, extendPages } from 'nuxt/kit'
import type { NuxtPage } from 'nuxt/schema'
import { gatheredList } from './shade-modules/gathered.ts'

/**
 * Mounts the admin part of every core feature (`shade/features/<name>/admin/`, the business layer's
 * `shade/business/<name>/admin/`, decision 0002, and a ported module's `shade/modules/<module>/<part>/admin/`,
 * RS9a), the way the app's own `app/` folder is mounted (decision 0003):
 * - `pages/`       routes, with Nuxt's file naming (`[id].vue` → `:id`, `index.vue` → the folder's path),
 * - `components/`  auto-imported by file name (no folder prefix),
 * - `composables/` and `utils/` auto-imported,
 * - `locales/`     the feature's admin texts (`en.json`, `nl.json`), keys prefixed with the feature name,
 * - `nav.ts`       its sidebar entries (`AdminNavEntry`), gathered in `#build/shade-feature-nav.mjs` for the layout,
 * - `inbox.ts`     its sources of the Inbox (`AdminInboxSource`), gathered in `#build/shade-feature-inbox.mjs`,
 * - `entry-editor.ts` its parts of the entry editor (`EntryEditorPart`), gathered in `#build/shade-entry-editor.mjs`.
 * Field types' editor components (`shade/modules/content/fields/<kind>/admin/`, RS9d) are auto-imported the same way.
 * Modules' admin parts are mounted by modules/shade-installed-modules.ts.
 */
export default defineNuxtModule({
  meta: { name: 'shade-modules' },
  setup(_options, nuxt) {
    const shadeDir = resolve(nuxt.options.rootDir, '../../shade')
    const adminDirs = ['features', 'business'].flatMap((folder) => {
      const partsDir = join(shadeDir, folder)
      return readdirSync(partsDir).map(name => join(partsDir, name, 'admin'))
    }).concat(
      // A ported module's parts, one admin folder each: shade/modules/<module>/<part>/admin (RS9a).
      readdirSync(join(shadeDir, 'modules')).flatMap((module) => {
        const moduleDir = join(shadeDir, 'modules', module)
        return readdirSync(moduleDir).map(part => join(moduleDir, part, 'admin'))
      })
    ).filter(dir => existsSync(dir))
    // Field types keep their editor component in fields/<kind>/admin (decision 0003).
    const fieldsDir = resolve(nuxt.options.rootDir, '../../shade/modules/content/fields')
    const fieldAdminDirs = readdirSync(fieldsDir)
      .map(name => join(fieldsDir, name, 'admin'))
      .filter(dir => existsSync(dir))
    // Global, because FieldRenderer resolves them by the name each field type gives (`component`).
    for (const dir of fieldAdminDirs) addComponentsDir({ path: dir, pathPrefix: false, global: true })

    const pages: NuxtPage[] = []
    // The feature (folder) an admin directory belongs to: its sidebar entries and pages are hidden while it is switched off.
    const featureOf = (dir: string) => basename(dirname(dir))
    const localeDirs = adminDirs.map(dir => join(dir, 'locales')).filter(dir => existsSync(dir))
    for (const dir of adminDirs) {
      if (existsSync(join(dir, 'components'))) addComponentsDir({ path: join(dir, 'components'), pathPrefix: false })
      for (const sub of ['composables', 'utils']) {
        if (existsSync(join(dir, sub))) addImportsDir(join(dir, sub))
      }
      // A page carries its feature too: not found while the feature is off (middleware/auth.global.ts).
      if (existsSync(join(dir, 'pages'))) pages.push(...scanPages(join(dir, 'pages')).map(page => ({ ...page, meta: { ...page.meta, feature: featureOf(dir) } })))
    }
    // Every feature's sidebar entries, in one list.
    // Each feature's file of one kind, with the feature it belongs to.
    const filesNamed = (name: string) => adminDirs.map(dir => join(dir, name)).filter(file => existsSync(file)).map(file => ({ file, feature: featureOf(dirname(file)) }))
    addTemplate({ filename: 'shade-feature-nav.mjs', getContents: () => gatheredList('nav', filesNamed('nav.ts')) })
    addTypeTemplate({
      filename: 'types/shade-feature-nav.d.ts',
      getContents: () => [
        'declare module \'#build/shade-feature-nav.mjs\' {',
        '  export const nav: import(\'~/utils/admin-nav\').AdminNavEntry[]',
        '}',
        ''
      ].join('\n')
    })
    // Every feature's sources of the Inbox, in one list.
    addTemplate({ filename: 'shade-feature-inbox.mjs', getContents: () => gatheredList('inbox', filesNamed('inbox.ts')) })
    addTypeTemplate({
      filename: 'types/shade-feature-inbox.d.ts',
      getContents: () => [
        'declare module \'#build/shade-feature-inbox.mjs\' {',
        '  export const inbox: import(\'~/utils/admin-nav\').AdminInboxSource[]',
        '}',
        ''
      ].join('\n')
    })
    // Every feature's parts of the entry editor, in one list: the editor shows them without importing the features.
    addTemplate({ filename: 'shade-entry-editor.mjs', getContents: () => gatheredList('entryEditorParts', filesNamed('entry-editor.ts')) })
    addTypeTemplate({
      filename: 'types/shade-entry-editor.d.ts',
      getContents: () => [
        'declare module \'#build/shade-entry-editor.mjs\' {',
        '  export const entryEditorParts: import(\'~/utils/entry-editor-parts\').EntryEditorPart[]',
        '}',
        ''
      ].join('\n')
    })
    // @nuxtjs/i18n collects these when every module is set up (`modules:done`).
    nuxt.hook('i18n:registerModule', (register) => {
      for (const langDir of localeDirs) register({ langDir, locales: ADMIN_LOCALES.map(code => ({ code, file: `${code}.json` })) })
    })

    extendPages((existing) => {
      for (const page of pages) {
        if (existing.some(other => other.path === page.path)) throw new Error(`[shade-modules] two pages claim ${page.path}`)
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

/** Admin languages (decision 0017). Every locales folder has one file per language. */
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
